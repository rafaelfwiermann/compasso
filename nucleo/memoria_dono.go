package main

// Descobre, só lendo os arquivos do Claude Code, se a pessoa já usa o ai-memory: aí o compasso não liga o dele,
// porque as duas memórias gravariam em dobro.

import (
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf16"
)

type servidorMCP struct {
	Command string
	Args    []string
	URL     string
}

// claudeLido: o que interessa de um settings*.json, .claude.json ou .mcp.json. O resto do arquivo é ignorado.
type claudeLido struct {
	Hooks map[string][]struct {
		Hooks []struct {
			Command string
			Args    []string
		}
	}
	EnabledPlugins map[string]any
	MCPServers     map[string]servidorMCP
	Projects       map[string]struct{ MCPServers map[string]servidorMCP }
}

type arquivoClaude struct {
	nome string // como aparece para o dono
	claudeLido
}

// memoriaDoDono diz se o Claude Code da pessoa já usa o ai-memory no projeto, e o motivo para a tela. pastaConfig é o
// CLAUDE_CONFIG_DIR ("" se não definida). Arquivo que não existe não conta; ilegível ou estragado é erro, e com erro
// o compasso não deve ligar a memória dele.
func memoriaDoDono(casa, pastaConfig, projeto string) (usa bool, motivo string, err error) {
	pastaClaude, claudeJSON := arquivosDoClaude(casa, pastaConfig)
	// a ordem importa para o plugin: o último arquivo que fala dele vale
	var arqs []arquivoClaude
	for _, f := range []struct{ nome, caminho string }{
		{"settings.json do seu Claude", filepath.Join(pastaClaude, "settings.json")},
		{`.claude\settings.json do projeto`, filepath.Join(projeto, ".claude", "settings.json")},
		{`.claude\settings.local.json do projeto`, filepath.Join(projeto, ".claude", "settings.local.json")},
		{".claude.json", claudeJSON},
		{".mcp.json do projeto", filepath.Join(projeto, ".mcp.json")},
	} {
		a := arquivoClaude{nome: f.nome}
		existe, err := lerDoClaude(f.nome, f.caminho, &a.claudeLido)
		if err != nil {
			return false, "", err
		}
		if existe {
			arqs = append(arqs, a)
		}
	}
	usa, motivo = decidirMemoria(arqs, projeto)
	return usa, motivo, nil
}

// arquivosDoClaude: a pasta de configuração do Claude Code e o .claude.json dele.
func arquivosDoClaude(casa, pastaConfig string) (pasta, claudeJSON string) {
	if pastaConfig != "" {
		return pastaConfig, filepath.Join(pastaConfig, ".claude.json")
	}
	return filepath.Join(casa, ".claude"), filepath.Join(casa, ".claude.json")
}

// lerDoClaude lê um JSON do Claude Code. O que não existe não é erro; nome é como o arquivo aparece para o dono.
func lerDoClaude(nome, caminho string, v any) (existe bool, err error) {
	err = lerJSON(caminho, v)
	switch leitura := (*os.PathError)(nil); {
	case errors.Is(err, os.ErrNotExist):
		return false, nil
	case errors.As(err, &leitura):
		return false, fmt.Errorf("não consegui ler %s: %w", nome, err)
	case err != nil: // o erro do json não vai junto: ele repete pedaços do arquivo, que pode ter chave
		return false, fmt.Errorf("não entendi %s: não é um JSON válido no formato do Claude Code", nome)
	}
	return true, nil
}

// ehMemoria: este servidor MCP é o ai-memory?
func ehMemoria(nome string, s servidorMCP) bool {
	return s.URL != "" && strings.EqualFold(nome, "ai-memory") ||
		s.Command != "" && chamaAiMemory(append([]string{s.Command}, s.Args...))
}

// decidirMemoria: basta um sinal. Hooks, depois o plugin, depois o servidor MCP.
func decidirMemoria(arqs []arquivoClaude, projeto string) (bool, string) {
	for _, a := range arqs {
		for _, grupos := range a.Hooks {
			for _, g := range grupos {
				for _, h := range g.Hooks {
					// com args, o command é o programa (caminho com espaço e tudo); sem, é uma linha de shell
					if h.Args != nil && chamaAiMemory(append([]string{h.Command}, h.Args...)) ||
						h.Args == nil && linhaChamaAiMemory(h.Command) {
						return true, "hooks do ai-memory em " + a.nome
					}
				}
			}
		}
	}
	plugin := ""
	for _, a := range arqs {
		if v, fala := a.EnabledPlugins["ai-memory@ai-memory"]; fala {
			plugin = a.nome
			if v == false {
				plugin = ""
			}
		}
	}
	if plugin != "" {
		return true, "plugin ai-memory ligado em " + plugin
	}
	for _, a := range arqs {
		grupos := []map[string]servidorMCP{a.MCPServers}
		for pasta, p := range a.Projects {
			if strings.EqualFold(filepath.Clean(pasta), filepath.Clean(projeto)) {
				grupos = append(grupos, p.MCPServers)
			}
		}
		for _, servidores := range grupos {
			for nome, s := range servidores {
				if ehMemoria(nome, s) {
					return true, "servidor MCP do ai-memory em " + a.nome
				}
			}
		}
	}
	return false, ""
}

var (
	// "NOME=valor" antes do programa (sh) ou "$env:NOME=valor" (PowerShell)
	atribuicao = regexp.MustCompile(`^(?:\$env:)?([A-Za-z_]\w*)=`)
	// os scripts que o ai-memory instala no lugar do programa
	scriptDoAiMemory = regexp.MustCompile(`(?i)(^|/)\.?ai-memory/(.*/)?hooks/claude-code/[^/]+\.(sh|ps1)$`)
)

// chamaAiMemory: as palavras de um comando (o programa e os argumentos) rodam o ai-memory? Só o programa conta, não o
// texto: "echo ai-memory" e uma pasta chamada ai-memory ficam de fora.
func chamaAiMemory(palavras []string) bool {
	for len(palavras) > 0 {
		if m := atribuicao.FindStringSubmatch(palavras[0]); m != nil {
			// todo hook por script do ai-memory define o endereço dele antes de chamar o script
			if strings.EqualFold(m[1], "AI_MEMORY_HOOK_URL") {
				return true
			}
		} else if !slices.Contains([]string{"exec", "env", "then", "do", "call", "nohup"}, palavras[0]) {
			break
		}
		palavras = palavras[1:]
	}
	if len(palavras) == 0 {
		return false
	}
	programa := strings.ReplaceAll(palavras[0], `\`, "/")
	nome := strings.ToLower(path.Base(programa))
	for _, ext := range []string{".exe", ".cmd", ".bat", ".ps1"} {
		nome = strings.TrimSuffix(nome, ext)
	}
	if nome == "ai-memory" || scriptDoAiMemory.MatchString(programa) {
		return true
	}
	sh, ps := nome == "bash" || nome == "sh", nome == "powershell" || nome == "pwsh"
	if !sh && !ps && nome != "cmd" {
		return false
	}
	for i := 1; i < len(palavras); i++ {
		a, resto := strings.ToLower(palavras[i]), palavras[i+1:]
		switch {
		case slices.Contains([]string{"-c", "-lc", "-command", "/c"}, a) && len(resto) > 0:
			if sh || len(resto) == 1 {
				return linhaChamaAiMemory(resto[0])
			}
			return chamaAiMemory(resto)
		case ps && slices.Contains([]string{"-e", "-ec", "-enc", "-encodedcommand"}, a) && len(resto) > 0:
			return linhaChamaAiMemory(decodificarPowerShell(resto[0]))
		case strings.HasSuffix(a, ".sh") || strings.HasSuffix(a, ".ps1"):
			return chamaAiMemory(palavras[i:])
		}
	}
	return false
}

func linhaChamaAiMemory(linha string) bool {
	return slices.ContainsFunc(comandosDaLinha(linha), chamaAiMemory)
}

// comandosDaLinha separa uma linha de shell em comandos e palavras, respeitando aspas. A barra invertida fica, porque é
// caminho do Windows; só antes de aspas ela escapa.
func comandosDaLinha(linha string) (comandos [][]string) {
	var comando []string
	var palavra strings.Builder
	var aspas rune
	aberta := false
	fecharPalavra := func() {
		if aberta {
			comando = append(comando, palavra.String())
			palavra.Reset()
			aberta = false
		}
	}
	fecharComando := func() {
		fecharPalavra()
		if comando != nil {
			comandos = append(comandos, comando)
			comando = nil
		}
	}
	r := []rune(linha)
	for i := 0; i < len(r); i++ {
		switch c := r[i]; {
		case c == '\\' && aspas != '\'' && i+1 < len(r) && (r[i+1] == '"' || r[i+1] == '\''):
			i++
			palavra.WriteRune(r[i])
			aberta = true
		case aspas != 0:
			if c == aspas {
				aspas = 0
			} else {
				palavra.WriteRune(c)
			}
		case c == '"' || c == '\'':
			aspas, aberta = c, true
		case c == ' ' || c == '\t' || c == '\r':
			fecharPalavra()
		case strings.ContainsRune(";&|\n", c):
			fecharComando()
		default:
			palavra.WriteRune(c)
			aberta = true
		}
	}
	fecharComando()
	return comandos
}

// decodificarPowerShell: o -EncodedCommand é base64 de UTF-16; o que não for vira "".
func decodificarPowerShell(s string) string {
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return ""
	}
	u := make([]uint16, len(b)/2)
	for i := range u {
		u[i] = binary.LittleEndian.Uint16(b[2*i:])
	}
	return string(utf16.Decode(u))
}
