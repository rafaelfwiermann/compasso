package main

// O agente do Claude de um membro de time (--agent): qual arquivo o Claude Code vai usar, o que o topo dele diz e se ele deixa o
// membro receber a task e entregar. Medido na 2.1.358 (agentes_claude_real_test.go): o --agent troca as instruções da sessão pelas
// do arquivo e só dá as ferramentas das listas dele; o desligado no compasso, ele abre assim mesmo; e o apagado, ao retomar a
// conversa, volta calado e com todas as ferramentas. Por isso a conferência se repete a cada abertura.

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"go.yaml.in/yaml/v3"
)

// reAgente: o name do arquivo, como ele vai na linha de comando. Sem aspas nem outros sinais: o PowerShell e o wt os perdem.
var reAgente = regexp.MustCompile(`^[\p{L}\p{N}_][\p{L}\p{M}\p{N} _.:-]{0,99}$`)

const comoSeEscreveOAgente = "use o name do arquivo dele: letras, números, espaço, _ . : e -, sem aspas, em até 100"

type agenteClaude struct {
	nome, arquivo, origem string
	plugin                bool // de um: o Claude ignora os hooks e os mcpServers dele
	soTools               bool // tem a linha tools; sem ela, o agente usa todas
	tools, nega           []string
	mcps                  []string // os que o arquivo traz e abre
	hooks, inicial        bool
	skills                bool // as do arquivo, que o --agent não carrega
}

// recusaAgente: o motivo, que vai inteiro ao aviso de quem não abriu (pasta_ajudante.go).
type recusaAgente struct{ error }

func (r recusaAgente) Unwrap() error { return r.error }

func (n *Nucleo) pastaDoClaude() string {
	return cmp.Or(os.Getenv("CLAUDE_CONFIG_DIR"), filepath.Join(n.Casa, ".claude"))
}

// conferirAgente: o arquivo que o --agent vai usar neste projeto, se ele serve a um membro com estas skills e estes mcps.
func (n *Nucleo) conferirAgente(projeto, nome string, skills, mcps []string) (a agenteClaude, err error) {
	if !reAgente.MatchString(nome) {
		return a, fmt.Errorf("agente %q: %s", curto(nome), comoSeEscreveOAgente)
	}
	if liga, tem := escolhasDoClaude(n.config(), projeto)[extraAgent+":"+nome]; tem && !liga {
		return a, fmt.Errorf("o agente %q está desligado no compasso: ligue em Skills e MCPs, ou tire o agente do membro", nome)
	}
	if strings.Contains(nome, ":") { // o name de um arquivo seu ou do projeto não pode ter
		a, err = n.agenteDePlugin(projeto, nome)
	} else {
		a, err = n.agenteDasPastas(projeto, nome)
	}
	if err != nil {
		return a, err
	}
	if meu := n.nomeMCP(); slices.Contains(a.mcps, meu) {
		return a, fmt.Errorf("o agente %q traz um MCP próprio chamado %s, o nome do MCP do compasso: ele tomaria o lugar, e o membro falaria com outro programa. No arquivo %s, mude esse nome em mcpServers",
			nome, meu, a.arquivo)
	}
	por, tirar := a.falta(n.nomeMCP(), mcps, len(skills) > 0)
	var mude []string
	if len(por) > 0 {
		mude = append(mude, "na linha tools, acrescente "+strings.Join(por, ", "))
	}
	if len(tirar) > 0 {
		mude = append(mude, "na linha disallowedTools, tire "+strings.Join(tirar, ", "))
	}
	if len(mude) > 0 {
		return a, fmt.Errorf("o agente %q não deixa o membro usar o que ele precisa para receber a task e trabalhar. No arquivo %s: %s",
			nome, a.arquivo, strings.Join(mude, "; "))
	}
	return a, nil
}

// foraDoNome: o que o Claude troca por "_" no nome de um servidor ao escrever mcp__servidor__ferramenta.
var foraDoNome = regexp.MustCompile(`[^A-Za-z0-9_-]`)

// falta diz o que acrescentar em tools e o que tirar de disallowedTools. O ToolSearch entra porque sem ele o primeiro pedido ao
// modelo sai antes de o MCP do compasso conectar, e nada faz o membro esperar.
func (a agenteClaude) falta(compasso string, mcps []string, skills bool) (por, tirar []string) {
	tem := func(vale func(string) bool) bool {
		return !a.soTools || slices.ContainsFunc(a.tools, func(t string) bool { return t == "*" || vale(t) })
	}
	nega := func(nomes ...string) {
		for _, x := range a.nega {
			if slices.Contains(nomes, x) && !slices.Contains(tirar, x) {
				tirar = append(tirar, x)
			}
		}
	}
	servidor := "mcp__" + compasso
	duas := []string{servidor + "__c-my-task", servidor + "__c-deliver"}
	inteiro := func(t string) bool { return t == servidor || t == servidor+"__*" }
	if !tem(inteiro) && !(tem(func(t string) bool { return t == duas[0] }) && tem(func(t string) bool { return t == duas[1] })) {
		por = append(por, servidor)
	}
	nega("mcp__*", servidor, servidor+"__*", duas[0], duas[1])
	outras := []string{"ToolSearch"}
	if skills {
		outras = append(outras, "Skill")
	}
	for _, f := range outras {
		if !tem(func(t string) bool { return t == f }) {
			por = append(por, f)
		}
		nega(f)
	}
	for _, m := range mcps {
		s := "mcp__" + foraDoNome.ReplaceAllString(m, "_")
		if !tem(func(t string) bool { return t == s || strings.HasPrefix(t, s+"__") }) {
			por = append(por, s)
		}
		nega("mcp__*", s, s+"__*")
	}
	return por, tirar
}

// agenteDasPastas procura na ordem em que o Claude Code prefere um nome repetido: a do projeto, a sua e as de cima do projeto,
// até a raiz do git dele.
func (n *Nucleo) agenteDasPastas(projeto, nome string) (agenteClaude, error) {
	dela := func(dir string) string { return filepath.Join(dir, ".claude", "agents") }
	pessoa := filepath.Join(n.pastaDoClaude(), "agents")
	pastas := [][2]string{{dela(projeto), "do projeto"}, {pessoa, "seu"}}
	for dir := projeto; ; {
		acima := filepath.Dir(dir)
		if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil || acima == dir || chavePasta(acima) == chavePasta(n.Casa) {
			break
		}
		dir = acima
		pastas = append(pastas, [2]string{dela(dir), "do projeto"})
	}
	for _, p := range pastas {
		achados, err := agentesEm(p[0], "", nome)
		switch {
		case err != nil:
			return agenteClaude{}, err
		case len(achados) > 1:
			return agenteClaude{}, fmt.Errorf("há dois agentes chamados %q, e não dá para saber qual o Claude usa: %s e %s. Mude o name de um deles", nome, achados[0].arquivo, achados[1].arquivo)
		case len(achados) == 1:
			achados[0].origem = p[1]
			return achados[0], nil
		}
	}
	return agenteClaude{}, fmt.Errorf("não há agente %q do Claude para este projeto: procurei o name nos arquivos de %s e de %s (o de plugin se chama plugin:nome). "+
		"Confira o nome, com as mesmas maiúsculas, ou deixe agente vazio. Os que vêm dentro do Claude Code não valem aqui: sem agente o membro já é o Claude",
		nome, dela(projeto), pessoa)
}

// agenteDePlugin: quem diz se o plugin está ligado e onde ele está é o Claude (a lista de Skills e MCPs); o arquivo é lido aqui.
func (n *Nucleo) agenteDePlugin(projeto, nome string) (agenteClaude, error) {
	lista := n.extras(projeto, false, validadeExtras)
	i := slices.IndexFunc(lista.Itens, func(it ItemExtra) bool { return it.Tipo == extraAgent && it.Nome == nome })
	if i < 0 {
		porque := cmp.Or(lista.Erros[parteSkills], lista.Erros[partePlugins])
		if porque != "" {
			porque = " A lista do Claude veio com erro: " + porque
		}
		return agenteClaude{}, fmt.Errorf("o Claude não tem o agente %q aqui: confira se o plugin está instalado e ligado, ou deixe agente vazio.%s", nome, porque)
	}
	it := lista.Itens[i]
	if !it.Ligado {
		return agenteClaude{}, fmt.Errorf("o agente %q está desligado: %s Ligue em Skills e MCPs, ou tire o agente do membro", nome, it.Preso)
	}
	n.travaExtras.Lock()
	plugins := n.fatos[chavePasta(projeto)].do.plugins
	n.travaExtras.Unlock()
	for _, p := range plugins {
		raiz := cmp.Or(p.ReadFromFolder, p.InstallPath) // o instalado de uma pasta é lido dela
		if p.ID != it.Plugin || !p.valeEm(projeto) || !filepath.IsAbs(raiz) {
			continue
		}
		prefixo := nomeSemLoja(p.ID) + ":"
		var manifesto struct{ Agents any }
		if b, err := os.ReadFile(filepath.Join(raiz, ".claude-plugin", "plugin.json")); err == nil {
			if err := json.Unmarshal(b, &manifesto); err != nil {
				return agenteClaude{}, fmt.Errorf("o plugin.json de %s não se lê: %w", p.ID, err)
			}
		}
		for _, onde := range append([]string{"agents"}, textos(manifesto.Agents)...) {
			onde = filepath.Clean(filepath.FromSlash(onde))
			if !filepath.IsLocal(onde) {
				continue
			}
			achados, err := agentesEm(filepath.Join(raiz, onde), prefixo, nome)
			if err != nil {
				return agenteClaude{}, err
			}
			if len(achados) > 0 {
				a := achados[0]
				a.plugin, a.origem = true, "do plugin "+nomeSemLoja(p.ID)
				a.mcps, a.hooks = nil, false
				return a, nil
			}
		}
	}
	return agenteClaude{}, fmt.Errorf("o Claude tem o agente %q, mas não achei o arquivo dele no plugin %s para conferir as ferramentas: use outro agente, ou deixe vazio", nome, nomeSemLoja(it.Plugin))
}

// agentesEm lê os .md de uma pasta, com as subpastas, ou um arquivo só, e devolve os que se chamam nome. prefixo: "plugin:", em
// que a subpasta entra no nome e o arquivo sem name vale pelo dele; vazio: os seus e os do projeto, que pedem name e description.
func agentesEm(raiz, prefixo, nome string) (achados []agenteClaude, err error) {
	base, inicio := raiz, "."
	if strings.HasSuffix(strings.ToLower(raiz), ".md") {
		base, inicio = filepath.Dir(raiz), filepath.Base(raiz)
	}
	err = fs.WalkDir(os.DirFS(base), inicio, func(rel string, d fs.DirEntry, err error) error {
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil || d.IsDir() || !strings.EqualFold(path.Ext(rel), ".md") {
			return err
		}
		arquivo := filepath.Join(base, filepath.FromSlash(rel))
		b, err := lerComeco(arquivo)
		if err != nil {
			return err
		}
		topo, erroTopo := topoDoAgente(b)
		if erroTopo != nil {
			if nomeCru(b) == strings.TrimPrefix(nome, prefixo) {
				return fmt.Errorf("não consegui ler o topo do arquivo %s: %w. Conserte-o", arquivo, erroTopo)
			}
			return nil // outro agente estragado não impede este
		}
		do, _ := topo["name"].(string)
		if prefixo != "" {
			if do == "" {
				do = strings.TrimSuffix(path.Base(rel), path.Ext(rel))
			}
			sub := ""
			if dir := path.Dir(rel); dir != "." {
				sub = strings.ReplaceAll(dir, "/", ":") + ":"
			}
			do = prefixo + sub + do
		} else if frase, _ := topo["description"].(string); frase == "" {
			return nil
		}
		if do != nome {
			return nil
		}
		a := agenteClaude{nome: nome, arquivo: arquivo, nega: ferramentas(topo["disallowedTools"]), mcps: mcpsDoTopo(topo["mcpServers"]),
			hooks: topo["hooks"] != nil, inicial: topo["initialPrompt"] != nil, skills: topo["skills"] != nil}
		if v, tem := topo["tools"]; tem { // vazia, é nenhuma ferramenta
			a.soTools, a.tools = true, ferramentas(v)
		}
		achados = append(achados, a)
		return nil
	})
	if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}
	return achados, err
}

// lerComeco: o topo está no começo, e um arquivo enorme não é lido inteiro.
func lerComeco(arquivo string) ([]byte, error) {
	f, err := os.Open(arquivo)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, 256<<10))
}

var (
	reValorSolto = regexp.MustCompile(`(?m)^([A-Za-z_][A-Za-z0-9_ -]*):[ \t]+([^"'\[{|>\s#].*)$`)
	reNomeCru    = regexp.MustCompile(`(?m)^name:[ \t]*["']?(.*?)["']?[ \t\r]*$`)
)

// topoDoAgente lê o que fica entre as linhas "---". O Claude Code aceita valor com ":" solto, comum na descrição, e aqui também.
func topoDoAgente(b []byte) (map[string]any, error) {
	s := strings.ReplaceAll(strings.TrimPrefix(string(b), "\ufeff"), "\r\n", "\n")
	resto, ok := strings.CutPrefix(s, "---\n")
	if !ok {
		return nil, nil
	}
	topo, _, ok := strings.Cut(resto, "\n---")
	if !ok {
		return nil, nil
	}
	var m map[string]any
	if err := yaml.Unmarshal([]byte(topo), &m); err != nil {
		citado := reValorSolto.ReplaceAllStringFunc(topo, func(linha string) string {
			p := reValorSolto.FindStringSubmatch(linha)
			return p[1] + ": '" + strings.ReplaceAll(p[2], "'", "''") + "'"
		})
		m = nil
		if yaml.Unmarshal([]byte(citado), &m) != nil {
			return nil, err
		}
	}
	return m, nil
}

func nomeCru(b []byte) string {
	if p := reNomeCru.FindSubmatch(b); p != nil {
		return string(p[1])
	}
	return ""
}

// textos: um texto ou uma lista deles.
func textos(v any) (s []string) {
	switch x := v.(type) {
	case string:
		return []string{x}
	case []any:
		for _, item := range x {
			if t, ok := item.(string); ok {
				s = append(s, t)
			}
		}
	}
	return s
}

var reFerramenta = regexp.MustCompile(`[^,\s(]+(\([^)]*\))?`)

// ferramentas: a lista de tools ou disallowedTools, separada por vírgula, espaço ou em linhas; o que vem entre parênteses sai.
func ferramentas(v any) (s []string) {
	for _, texto := range textos(v) {
		for _, f := range reFerramenta.FindAllString(texto, -1) {
			nome, _, _ := strings.Cut(f, "(")
			s = append(s, nome)
		}
	}
	return s
}

// mcpsDoTopo: os nomes dos servidores definidos no arquivo; o item que é só um texto aponta um que já existe.
func mcpsDoTopo(v any) (s []string) {
	itens, ok := v.([]any)
	if !ok {
		itens = []any{v}
	}
	for _, item := range itens {
		if m, ok := item.(map[string]any); ok {
			for nome := range m {
				s = append(s, nome)
			}
		}
	}
	slices.Sort(s)
	return s
}

// paraODono é a linha do agente na proposta do time: de onde ele vem e o que muda em quem o usa.
func (a agenteClaude) paraODono() string {
	s := fmt.Sprintf("agente %q, %s (%s): troca as instruções do membro; modelo e esforço são os do time.", a.nome, a.origem, a.arquivo)
	if a.soTools {
		s += " Só usa: " + umaLinha(strings.Join(a.tools, ", "), 200) + "."
	}
	if a.hooks {
		s += " Traz hooks próprios, que rodam comandos neste computador."
	}
	if len(a.mcps) > 0 {
		s += " Abre MCPs próprios: " + umaLinha(strings.Join(a.mcps, ", "), 120) + "."
	}
	if a.inicial {
		s += " O initialPrompt dele entra antes do pedido, e de novo quando a conversa é retomada."
	}
	if a.skills {
		s += " As skills do arquivo dele não são carregadas: ponha em skills do membro."
	}
	return s
}

// agenteDoAjudante: o --agent com que ele nasceu ("" = nenhum), conferido de novo, porque o arquivo pode ter mudado.
func (n *Nucleo) agenteDoAjudante(projeto, dirAjudante string) (string, error) {
	g, err := lerEscolha(dirAjudante)
	if err != nil {
		return "", recusaAgente{fmt.Errorf("não consegui ler o escolha.json dele, que diz o agente: %w", err)}
	}
	if g.Agente == "" {
		return "", nil
	}
	if _, err := n.conferirAgente(projeto, g.Agente, g.Skills, g.MCPs); err != nil {
		return "", recusaAgente{err}
	}
	return g.Agente, nil
}
