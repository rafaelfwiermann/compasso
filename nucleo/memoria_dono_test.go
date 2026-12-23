package main

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestChamaAiMemory(t *testing.T) {
	enc := func(s string) string {
		var b []byte
		for _, u := range utf16.Encode([]rune(s)) {
			b = binary.LittleEndian.AppendUint16(b, u)
		}
		return "powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand " + base64.StdEncoding.EncodeToString(b)
	}
	for _, linha := range []string{
		`ai-memory hook --event stop`,
		`"C:\Program Files\José\ai-memory\ai-memory.exe" hook --event stop`,
		`'C:/Meus Programas/AI-Memory.EXE' hook`,
		`& "C:\a b\ai-memory.cmd" hook`,
		`RUST_LOG=off /usr/local/bin/ai-memory hook`,
		`cd /x && ai-memory hook`,
		`cmd /c ai-memory hook`,
		`bash -c 'AI_MEMORY_HOOK_URL=http://127.0.0.1:49374 '\''//?/C:/a/ai-memory/hooks/claude-code/stop.sh'\'''`,
		`AI_MEMORY_HOOK_URL=http://x:1 '\\?\C:\a\ai-memory\hooks\claude-code\stop.sh'`,
		`bash "/home/a b/.ai-memory/hooks/claude-code/stop.sh"`,
		`powershell -NoProfile -File "C:\a\ai-memory\hooks\claude-code\stop.ps1"`,
		enc(`$ProgressPreference='SilentlyContinue'; $env:AI_MEMORY_HOOK_URL='http://x:1'; & 'C:\a\stop.ps1'`),
	} {
		if !linhaChamaAiMemory(linha) {
			t.Error("devia reconhecer:", linha)
		}
	}
	for _, linha := range []string{
		``,
		`echo ai-memory`,
		`echo "rodando; ai-memory hook"`,
		`echo AI_MEMORY_HOOK_URL=x`,
		`command -v ai-memory`,
		`node C:/dev/ai-memory/lint.js`,
		`bash C:/dev/ai-memory/scripts/lint.sh`,
		`bash outro.sh --pasta /x/ai-memory`,
		`bash -c 'echo ai-memory'`,
		`C:\dev\ai-memory\node_modules\.bin\eslint.cmd .`,
		`ai-memory-outro hook`,
		enc(`Write-Output 'ai-memory'`),
		`powershell -EncodedCommand nao-e-base64`,
	} {
		if linhaChamaAiMemory(linha) {
			t.Error("não devia reconhecer:", linha)
		}
	}
}

func TestMemoriaDoDono(t *testing.T) {
	const (
		usuario = "casa/.claude/settings.json"
		doProj  = "projeto/.claude/settings.json"
		local   = "projeto/.claude/settings.local.json"
		global  = "casa/.claude.json"
		mcp     = "projeto/.mcp.json"
		config  = "config/settings.json"

		ligado    = `{"enabledPlugins":{"ai-memory@ai-memory":true,"outro@x":["^1.0"]}}`
		desligado = `{"enabledPlugins":{"ai-memory@ai-memory":false}}`
		servidor  = `{"mcpServers":{"ai-memory":{"type":"http","url":"http://127.0.0.1:49374/mcp"}}}`
	)
	texto := func(v any) string {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	hook := func(h map[string]any) string {
		return texto(map[string]any{"hooks": map[string]any{"Stop": []any{map[string]any{"hooks": []any{h}}}}})
	}
	exe := `C:\Meus Programas\José\ai-memory.exe`
	nativo := hook(map[string]any{"type": "command", "command": exe, "args": []string{"hook", "--event", "stop"}})

	for _, c := range []struct {
		nome     string
		arquivos map[string]string // caminho a partir da raiz temporária; {projeto} no texto vira a pasta do projeto
		comDir   bool              // CLAUDE_CONFIG_DIR = raiz/config
		motivo   string            // "" = não usa
		erro     string
	}{
		{nome: "nada"},
		{nome: "arquivos sem sinal", arquivos: map[string]string{usuario: `{}`, global: `{"numStartups":3,"projects":{}}`,
			mcp: `{"mcpServers":{"compasso":{"type":"http","url":"http://x"},"outro":{"command":"y"}}}`}},
		{nome: "hooks do usuário, caminho com espaço e acento", arquivos: map[string]string{usuario: nativo},
			motivo: "hooks do ai-memory em settings.json do seu Claude"},
		{nome: "hooks do projeto", arquivos: map[string]string{doProj: hook(map[string]any{"command": "ai-memory hook"})},
			motivo: `hooks do ai-memory em .claude\settings.json do projeto`},
		{nome: "hooks locais do projeto", arquivos: map[string]string{local: nativo},
			motivo: `hooks do ai-memory em .claude\settings.local.json do projeto`},
		{nome: "citação em echo", arquivos: map[string]string{usuario: hook(map[string]any{"command": "echo ai-memory"}),
			doProj: hook(map[string]any{"command": "echo", "args": []string{"ai-memory"}})}},
		{nome: "plugin ligado", arquivos: map[string]string{usuario: ligado},
			motivo: "plugin ai-memory ligado em settings.json do seu Claude"},
		{nome: "plugin desligado", arquivos: map[string]string{usuario: desligado}},
		{nome: "plugin desligado no projeto", arquivos: map[string]string{usuario: ligado, local: desligado}},
		{nome: "MCP global", arquivos: map[string]string{global: servidor},
			motivo: "servidor MCP do ai-memory em .claude.json"},
		{nome: "MCP global por programa", arquivos: map[string]string{global: texto(map[string]any{"mcpServers": map[string]any{
			"memoria": map[string]any{"command": "cmd", "args": []string{"/c", exe, "mcp"}}}})},
			motivo: "servidor MCP do ai-memory em .claude.json"},
		{nome: "MCP da entrada do projeto", arquivos: map[string]string{global: `{"projects":{"{projeto}":` + servidor + `}}`},
			motivo: "servidor MCP do ai-memory em .claude.json"},
		{nome: "MCP de outro projeto", arquivos: map[string]string{global: `{"projects":{"C:/outro":` + servidor + `}}`}},
		{nome: "MCP do .mcp.json", arquivos: map[string]string{mcp: servidor},
			motivo: "servidor MCP do ai-memory em .mcp.json do projeto"},
		{nome: "CLAUDE_CONFIG_DIR: settings", comDir: true, arquivos: map[string]string{config: nativo},
			motivo: "hooks do ai-memory em settings.json do seu Claude"},
		{nome: "CLAUDE_CONFIG_DIR: .claude.json", comDir: true, arquivos: map[string]string{"config/.claude.json": servidor},
			motivo: "servidor MCP do ai-memory em .claude.json"},
		{nome: "CLAUDE_CONFIG_DIR ignora o ~", comDir: true, arquivos: map[string]string{usuario: nativo, global: servidor}},
		{nome: "com BOM", arquivos: map[string]string{usuario: "\ufeff" + nativo},
			motivo: "hooks do ai-memory em settings.json do seu Claude"},
		{nome: "JSON estragado", arquivos: map[string]string{usuario: nativo, mcp: `{"segredo-123": x`},
			erro: ".mcp.json do projeto"},
	} {
		t.Run(c.nome, func(t *testing.T) {
			raiz := filepath.Join(t.TempDir(), "João da Silva")
			casa, projeto := filepath.Join(raiz, "casa"), filepath.Join(raiz, "projeto")
			for arq, conteudo := range c.arquivos {
				conteudo = strings.ReplaceAll(conteudo, "{projeto}", filepath.ToSlash(projeto))
				escreverArq(t, filepath.Join(raiz, filepath.FromSlash(arq)), conteudo)
			}
			dir := ""
			if c.comDir {
				dir = filepath.Join(raiz, "config")
			}
			usa, motivo, err := memoriaDoDono(casa, dir, projeto)
			if c.erro != "" {
				if usa || err == nil || !strings.Contains(err.Error(), c.erro) || strings.Contains(err.Error(), "segredo") {
					t.Fatal(usa, motivo, err)
				}
				return
			}
			if err != nil || usa != (c.motivo != "") || motivo != c.motivo {
				t.Fatalf("usa=%v motivo=%q err=%v, quer %q", usa, motivo, err, c.motivo)
			}
		})
	}
}

// Ilegível (aqui, uma pasta no lugar do arquivo) é erro, diferente de ausente.
func TestMemoriaDoDonoIlegivel(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	escreverArq(t, filepath.Join(projeto, ".mcp.json", "x"), "")
	usa, _, err := memoriaDoDono(casa, "", projeto)
	if usa || err == nil || !strings.Contains(err.Error(), ".mcp.json do projeto") {
		t.Fatal(usa, err)
	}
}
