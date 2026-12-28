package main

// A lista e o ligar e desligar de skills, agents, plugins e MCPs (extras*.go), sem o Claude Code. Com ele de verdade:
// extras_real_test.go. Nomes e segredos inventados.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func semClaude(context.Context, []string, string, map[string]any) doClaude { return doClaude{} }

// extrasDeMentira: um item de cada tipo e origem, como o Claude conta.
func extrasDeMentira(plugin string) doClaude {
	return doClaude{
		skills: []itemClaude{
			{Nome: "t-ata", Descricao: "Resume a ata.", Fonte: "userSettings", Tokens: 24},
			{Nome: "t-publicar", Fonte: "projectSettings", Tokens: 9},
			{Nome: "t-ajuda:saudar", Fonte: "plugin", Plugin: "t-ajuda@t-loja", Tokens: 8},
			{Nome: "dataviz", Fonte: "built-in", Tokens: 482},
			{Nome: "init", Fonte: "built-in", Tokens: 22},
		},
		agents: []itemClaude{
			{Nome: "t-revisor", Fonte: "userSettings", Tokens: 100},
			{Nome: "t-testador", Fonte: "projectSettings"},
			{Nome: "t-ajuda:pintor", Fonte: "plugin", Plugin: "t-ajuda@t-loja", Tokens: 40},
			{Nome: "Explore"},
		},
		plugins: []pluginClaude{
			{ID: "t-ajuda@t-loja", Scope: "user", Enabled: true, InstallPath: plugin},
			{ID: "t-parado@t-loja", Scope: "user"},
			{ID: "t-quebrado@t-loja", Scope: "user", Enabled: true,
				Errors: []string{`Manifest parse error (in C:\Users\alguem\x\plugin.json)`, "falhou com senha: abc123"}},
			{ID: "t-de-outro@t-loja", Scope: "project", ProjectPath: `C:\outro-projeto`, Enabled: true},
		},
	}
}

type cenaExtras struct {
	cenaTabela
	cfg    string
	do     doClaude
	leu    int
	pasta  string
	ajuste map[string]any
}

func novaCenaExtras(t *testing.T) *cenaExtras {
	t.Helper()
	c := &cenaExtras{cenaTabela: novaCenaTabela(t, Tabela{})}
	c.cfg = filepath.Join(c.n.Casa, ".claude")
	plugin := porPlugin(t, c.cfg, "t-ajuda", map[string]any{"description": "Plugin de teste"})
	porJSON(t, filepath.Join(plugin, ".mcp.json"), mcpsJSON("t-tinta"))
	porJSON(t, filepath.Join(c.cfg, "plugins", "installed_plugins.json"),
		map[string]any{"plugins": map[string]any{"t-ajuda@t-loja": []any{map[string]any{"installPath": plugin}}}})
	porJSON(t, filepath.Join(c.n.Casa, ".claude.json"), mcpsJSON("t-notas", "t-outro"))
	porSkill(t, c.cfg, "t-ata")
	escrever(t, filepath.Join(c.cfg, "skills", "t-ata", "SKILL.md"), "---\nname: t-ata\n---\n")
	mcp := filepath.Join(c.projeto, ".mcp.json")
	doCompasso := map[string]any{}
	_ = lerJSON(mcp, &doCompasso)
	servidores, _ := doCompasso["mcpServers"].(map[string]any)
	if servidores == nil {
		servidores = map[string]any{}
	}
	servidores["t-do-projeto"] = umMCP()
	porJSON(t, mcp, map[string]any{"mcpServers": servidores})
	c.do = extrasDeMentira(plugin)
	c.n.LerExtras = func(_ context.Context, _ []string, pasta string, ajustes map[string]any) doClaude {
		c.leu, c.pasta, c.ajuste = c.leu+1, pasta, ajustes
		return c.do
	}
	return c
}

func (c *cenaExtras) lista(consulta string) respostaExtras {
	c.t.Helper()
	resp, err := http.Get(c.srv.URL + "/api/extras?" + consulta)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var r respostaExtras
	if err := json.Unmarshal(b, &r); err != nil || resp.StatusCode != 200 {
		c.t.Fatal(resp.StatusCode, string(b))
	}
	return r
}

func achar(t *testing.T, r respostaExtras, tipo, nome string) ItemExtra {
	t.Helper()
	for _, x := range r.Itens {
		if x.Tipo == tipo && x.Nome == nome {
			return x
		}
	}
	t.Fatalf("não veio %s %q: %+v", tipo, nome, r.Itens)
	return ItemExtra{}
}

func (c *cenaExtras) mudar(corpo map[string]any) (int, string) {
	c.t.Helper()
	p := map[string]any{"ws": c.r.WS}
	for k, v := range corpo {
		p[k] = v
	}
	return c.post("/api/extras", p)
}

func (c *cenaExtras) desligar(tipo, nome string) {
	c.t.Helper()
	if cod, corpo := c.mudar(map[string]any{"tipo": tipo, "nome": nome, "ligado": false}); cod != 200 {
		c.t.Fatal(cod, corpo)
	}
}

type ajustesDaSessao struct {
	SkillOverrides   map[string]string
	Permissions      struct{ Deny []string }
	EnabledPlugins   map[string]bool
	DeniedMcpServers []struct{ ServerName string }
}

func (a ajustesDaSessao) mcps() (s []string) {
	for _, m := range a.DeniedMcpServers {
		if strings.HasPrefix(m.ServerName, "t-") || strings.HasPrefix(m.ServerName, "plugin:t-") {
			s = append(s, m.ServerName)
		}
	}
	slices.Sort(s)
	return s
}

func (c *cenaExtras) doAjudante(a RegAgente) (s ajustesDaSessao) {
	c.t.Helper()
	dir, err := c.reg(c.r.WS).dirAgente(a)
	if err == nil {
		err = lerJSON(filepath.Join(dir, "settings.json"), &s)
	}
	if err != nil {
		c.t.Fatal(err)
	}
	return s
}

func convertido(t *testing.T, v any) (s ajustesDaSessao) {
	t.Helper()
	b, err := json.Marshal(v)
	if err == nil {
		err = json.Unmarshal(b, &s)
	}
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestListaDeExtras(t *testing.T) {
	c := novaCenaExtras(t)
	r := c.lista("ws=" + c.r.WS)
	if len(r.Erros) != 0 || c.pasta != c.projeto || c.ajuste["disableAllHooks"] != true || c.ajuste["apiKeyHelper"] != "" {
		t.Fatalf("%v %q %v", r.Erros, c.pasta, c.ajuste)
	}
	for _, q := range []struct{ tipo, nome, origem string }{
		{"skill", "t-ata", "pessoa"}, {"skill", "t-publicar", "projeto"}, {"skill", "t-ajuda:saudar", "plugin"}, {"skill", "dataviz", "claude"},
		{"skill", "compasso-dev:planejar", "compasso"}, {"agent", "t-revisor", "pessoa"}, {"agent", "t-testador", "projeto"},
		{"agent", "t-ajuda:pintor", "plugin"}, {"agent", "Explore", "claude"}, {"plugin", "t-ajuda@t-loja", "pessoa"}, {"plugin", "compasso-dev", "compasso"},
		{"mcp", "t-notas", "pessoa"}, {"mcp", "t-do-projeto", "projeto"}, {"mcp", "plugin:t-ajuda:t-tinta", "plugin"}, {"mcp", "compasso-dev", "compasso"},
		{"mcp", "ai-memory", "compasso"},
	} {
		if x := achar(t, r, q.tipo, q.nome); x.Origem != q.origem || !x.Ligado && q.nome != "t-parado@t-loja" {
			t.Errorf("%s %s: %+v", q.tipo, q.nome, x)
		}
	}
	if x := achar(t, r, "skill", "t-ajuda:saudar"); !strings.Contains(x.Preso, "junto com o plugin t-ajuda.") || x.Plugin != "t-ajuda@t-loja" {
		t.Errorf("%+v", x)
	}
	if x := achar(t, r, "plugin", "t-ajuda@t-loja"); x.Descricao != "Plugin de teste" || x.Tokens != 48 || x.Preso != "" {
		t.Errorf("%+v", x)
	}
	if x := achar(t, r, "plugin", "t-parado@t-loja"); x.Ligado || !x.DesligadoNoClaude {
		t.Errorf("%+v", x)
	}
	if x := achar(t, r, "plugin", "t-quebrado@t-loja"); !strings.Contains(x.Erro, "Manifest parse error") || strings.Contains(x.Erro, "alguem") || strings.Contains(x.Erro, "abc123") {
		t.Errorf("%+v", x)
	}
	if slices.ContainsFunc(r.Itens, func(x ItemExtra) bool { return x.Nome == "t-de-outro@t-loja" }) {
		t.Error("veio o plugin instalado só para outro projeto")
	}
	if !achar(t, r, "skill", "init").ForaDoAjudante || !achar(t, r, "mcp", "t-do-projeto").TodoAjudante || achar(t, r, "mcp", "t-notas").TodoAjudante {
		t.Error("o que o ajudante leva:", r.Itens)
	}
	// nada do que é configuração de MCP sai na resposta (umMCP, mcps_test.go)
	b, _ := json.Marshal(r)
	for _, segredo := range []string{"inventad", "segredo-"} {
		if strings.Contains(strings.ToLower(string(b)), segredo) {
			t.Error("saiu", segredo)
		}
	}
	// guardada: só o atualizar lê de novo
	c.lista("ws=" + c.r.WS)
	if c.leu != 1 {
		t.Fatal("leu", c.leu)
	}
	c.lista("atualizar=1&ws=" + c.r.WS)
	if c.leu != 2 {
		t.Fatal("leu", c.leu)
	}
	// sem projeto, numa pasta neutra, e sem os MCPs do projeto
	semProjeto := c.lista("")
	if c.pasta != os.TempDir() || slices.ContainsFunc(semProjeto.Itens, func(x ItemExtra) bool { return x.Nome == "t-do-projeto" }) {
		t.Fatal(c.pasta, semProjeto.Itens)
	}
}

func TestDesligarValeNasTresSessoes(t *testing.T) {
	c := novaCenaExtras(t)
	for _, x := range [][2]string{{"skill", "t-ata"}, {"skill", "t-publicar"}, {"agent", "t-revisor"}, {"agent", "t-ajuda:pintor"},
		{"mcp", "t-notas"}, {"mcp", "t-do-projeto"}, {"plugin", "t-ajuda@t-loja"}} {
		c.desligar(x[0], x[1])
	}
	// o que é da pessoa vale em todos os projetos; o do projeto, só nele
	cfg := c.n.config().ClaudeExtras
	aqui := cfg[chavePasta(c.projeto)]
	if len(cfg) != 2 || len(cfg[""]) != 5 || len(aqui) != 2 || aqui["skill:t-publicar"] || aqui["mcp:t-do-projeto"] {
		t.Fatalf("%+v", cfg)
	}
	r := c.lista("ws=" + c.r.WS)
	for _, x := range [][2]string{{"skill", "t-ata"}, {"skill", "t-ajuda:saudar"}, {"agent", "t-ajuda:pintor"}, {"mcp", "plugin:t-ajuda:t-tinta"}} {
		if achar(t, r, x[0], x[1]).Ligado {
			t.Error("segue ligado:", x)
		}
	}

	confere := func(quem string, s ajustesDaSessao, comAgents bool) {
		t.Helper()
		if s.SkillOverrides["t-ata"] != "off" || s.SkillOverrides["t-publicar"] != "off" {
			t.Error(quem, "skills", s.SkillOverrides)
		}
		if comAgents && (!slices.Contains(s.Permissions.Deny, "Agent(t-revisor)") || !slices.Contains(s.Permissions.Deny, "Agent(t-ajuda:pintor)")) {
			t.Error(quem, "agents", s.Permissions.Deny)
		}
		if v, fala := s.EnabledPlugins["t-ajuda@t-loja"]; !fala || v {
			t.Error(quem, "plugins", s.EnabledPlugins)
		}
		if got := s.mcps(); !slices.Contains(got, "t-notas") || !slices.Contains(got, "t-do-projeto") {
			t.Error(quem, "mcps", got)
		}
	}
	e := regOk(c.n.espaco(c.projeto))(t)
	orq := regOk(e.reg.Agente(c.r.Agente))(t)
	so := convertido(t, c.n.settings(e, orq, false))
	confere("orquestrador", so, true)
	if !slices.Contains(so.Permissions.Deny, "Agent") {
		t.Error("o orquestrador nasce sem agents", so.Permissions.Deny)
	}
	_, a := c.delegar(map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low"})
	aj := c.doAjudante(a)
	confere("ajudante", aj, true)
	if !slices.Contains(aj.Permissions.Deny, "ScheduleWakeup") || aj.SkillOverrides["init"] != "off" || !slices.Equal(aj.mcps(), []string{"plugin:t-ajuda:t-tinta", "t-do-projeto", "t-notas", "t-outro"}) {
		t.Error("o que o compasso já desligava sumiu", aj.Permissions.Deny, aj.SkillOverrides, aj.mcps())
	}
	_, av, corpo := c.avulso(nil)
	if av.Settings == nil {
		t.Fatal(corpo)
	}
	confere("avulso", convertido(t, av.Settings), true)

	// ligar de volta desfaz
	for _, x := range [][2]string{{"skill", "t-ata"}, {"skill", "t-publicar"}, {"agent", "t-revisor"}, {"agent", "t-ajuda:pintor"},
		{"mcp", "t-notas"}, {"mcp", "t-do-projeto"}, {"plugin", "t-ajuda@t-loja"}} {
		if x[1] == "t-ajuda:pintor" { // preso enquanto o plugin está desligado
			if cod, corpo := c.mudar(map[string]any{"tipo": x[0], "nome": x[1], "ligado": true}); cod != 409 || !strings.Contains(corpo, "junto com o plugin") {
				t.Fatal(cod, corpo)
			}
			continue
		}
		if cod, corpo := c.mudar(map[string]any{"tipo": x[0], "nome": x[1], "ligado": true}); cod != 200 {
			t.Fatal(x, cod, corpo)
		}
	}
	c.mudar(map[string]any{"tipo": "agent", "nome": "t-ajuda:pintor", "ligado": true})
	if cfg := c.n.config().ClaudeExtras; len(cfg) != 0 {
		t.Fatalf("%+v", cfg)
	}
	s := convertido(t, c.n.settings(e, orq, false))
	if len(s.SkillOverrides) != 0 || len(s.EnabledPlugins) != 0 || len(s.DeniedMcpServers) != 0 || !slices.Equal(s.Permissions.Deny, []string{"Agent"}) {
		t.Fatalf("%+v", s)
	}
}

func TestSkillDaDelegacaoAbreMesmoDesligada(t *testing.T) {
	c := novaCenaExtras(t)
	c.desligar("skill", "t-ata")
	c.desligar("plugin", "t-ajuda@t-loja")
	porSkill(t, c.cfg, "t-ata")
	escrever(t, filepath.Join(c.cfg, "plugins", "cache", "t-loja", "t-ajuda", "1.0.0", "skills", "saudar", "SKILL.md"), "x")
	_, a := c.delegar(map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low", "skills": []string{"t-ata", "t-ajuda:saudar"}})
	s := c.doAjudante(a)
	if _, fala := s.EnabledPlugins["t-ajuda@t-loja"]; fala || s.SkillOverrides["t-ata"] != "on" || s.SkillOverrides["init"] != "off" {
		t.Fatalf("%+v", s)
	}
}

func TestMCPEmTodoAjudanteEDesligado(t *testing.T) {
	c := novaCenaExtras(t)
	if cod, corpo := c.mudar(map[string]any{"tipo": "mcp", "nome": "t-notas", "todo_ajudante": true}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	c.desligar("mcp", "t-outro")
	recusa(t, c.orq, "c-delegate", c.pedir(map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low", "mcps": []string{"t-outro"}}),
		`o dono desligou o MCP "t-outro"`)
	txt := deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "x"}, "id: ")
	if _, linha, _ := strings.Cut(txt, "pedir em mcps: "); strings.Contains(strings.SplitN(linha, "\n", 2)[0], "t-notas") || strings.Contains(strings.SplitN(linha, "\n", 2)[0], "t-outro") {
		t.Error("linha do c-prepare-task:", linha)
	}
	_, a := c.delegar(map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low"})
	if got := c.doAjudante(a).mcps(); !slices.Equal(got, []string{"plugin:t-ajuda:t-tinta", "t-outro"}) {
		t.Fatal(got)
	}
	// com o ajudante enxuto desligado, o desligado aqui continua fora
	if cod, corpo := c.bancada.mudar(`{"ajudante_mcps_enxutos":false}`); cod != 200 {
		t.Fatal(cod, corpo)
	}
	_, b := c.delegar(map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low"})
	if got := c.doAjudante(b).mcps(); !slices.Equal(got, []string{"t-outro"}) {
		t.Fatal(got)
	}
	if x := achar(t, c.lista("ws="+c.r.WS), "mcp", "t-notas"); !x.TodoAjudante || !strings.Contains(x.TodoAjudantePreso, "enxuto está desligado") {
		t.Errorf("%+v", x)
	}
}

func TestPluginDesligadoNoClaudeLigaAqui(t *testing.T) {
	c := novaCenaExtras(t)
	if cod, corpo := c.mudar(map[string]any{"tipo": "plugin", "nome": "t-parado@t-loja", "ligado": true}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	// lê de novo, já com ele ligado, para as skills dele aparecerem
	if ligados, _ := c.ajuste["enabledPlugins"].(map[string]bool); c.leu != 2 || !ligados["t-parado@t-loja"] {
		t.Fatal(c.leu, c.ajuste)
	}
	_, av, _ := c.avulso(nil)
	if !convertido(t, av.Settings).EnabledPlugins["t-parado@t-loja"] {
		t.Fatal(av.Settings)
	}
}

func TestExtrasRecusa(t *testing.T) {
	c := novaCenaExtras(t)
	for _, x := range []struct {
		corpo map[string]any
		cod   int
		diz   string
	}{
		{map[string]any{"tipo": "mcp", "nome": "compasso-dev", "ligado": false}, 409, "precisa dele"},
		{map[string]any{"tipo": "mcp", "nome": "ai-memory", "ligado": false}, 409, "memória"},
		{map[string]any{"tipo": "skill", "nome": "compasso-dev:planejar", "ligado": false}, 409, "precisa dele"},
		{map[string]any{"tipo": "plugin", "nome": "compasso-dev", "ligado": false}, 409, "precisa dele"},
		{map[string]any{"tipo": "skill", "nome": "t-ajuda:saudar", "ligado": false}, 409, "junto com o plugin"},
		{map[string]any{"tipo": "mcp", "nome": "t-do-projeto", "todo_ajudante": false}, 409, "do projeto"},
		{map[string]any{"tipo": "skill", "nome": "t-nao-ha", "ligado": false}, 400, "não achei"},
		{map[string]any{"tipo": "skill", "nome": "t-ata"}, 400, "diga ligado"},
		{map[string]any{"tipo": "skill", "nome": "t-ata", "todo_ajudante": true}, 400, "diga ligado"},
		{map[string]any{"ws": "nao-ha", "tipo": "skill", "nome": "t-ata", "ligado": false}, 404, "erro"},
	} {
		if cod, corpo := c.mudar(x.corpo); cod != x.cod || !strings.Contains(corpo, x.diz) {
			t.Error(x.corpo, cod, corpo)
		}
	}
	for _, corpo := range []string{`{"claude_extras":{}}`, `{"claude_extras":null}`} {
		if cod, resp := c.bancada.mudar(corpo); cod != 400 {
			t.Error(corpo, cod, resp)
		}
	}
	// o arquivo mudado à mão: o que não é do formato não vale, e o que é do compasso nunca se desliga
	for _, ruim := range []string{`[]`, `{"relativo":{"skill:a":false}}`, `{"":{"outra:a":false}}`, `{"":{"skill:":false}}`, `{"":{"skill:a":null}}`,
		`{"":{"agent:a)":false}}`, `{"":{"skill:a\nb":false}}`} {
		var m map[string]map[string]bool
		if escolhasExtras(&m, "claude_extras", json.RawMessage(ruim)) == nil {
			t.Error("aceitou", ruim)
		}
	}
	s := map[string]any{}
	somarExtras(s, map[string]bool{"mcp:compasso": false, "mcp:ai-memory": false, "plugin:compasso-dev": false,
		"skill:compasso-dev:planejar": false}, "compasso-dev", nil)
	if len(s) != 0 {
		t.Error(s)
	}
}

func TestExtrasComFalhas(t *testing.T) {
	c := novaCenaExtras(t)
	// cada parte falha sozinha
	c.do.plugins, c.do.erroPlugins = nil, errors.New(`não abriu: C:\Users\alguem\claude.exe com token=abc123`)
	r := c.lista("ws=" + c.r.WS)
	achar(t, r, "skill", "t-ata")
	if e := r.Erros["plugins"]; e == "" || strings.Contains(e, "alguem") || strings.Contains(e, "abc123") || r.Erros["skills"] != "" {
		t.Fatal(r.Erros)
	}
	c.do = extrasDeMentira("")
	escrever(t, filepath.Join(c.cfg, "settings.json"), `{"env":{"X":"segredo-inventado"`)
	r = c.lista("atualizar=1&ws=" + c.r.WS)
	if !strings.Contains(r.Erros["skills"], "settings.json") || !strings.Contains(r.Erros["mcps"], "settings.json") || strings.Contains(fmt.Sprint(r.Erros), "segredo-inventado") {
		t.Fatal(r.Erros)
	}
	achar(t, r, "skill", "t-ata")
	// com o .claude.json estragado o programa nem é aberto
	escrever(t, filepath.Join(c.cfg, "settings.json"), `{}`)
	escrever(t, filepath.Join(c.n.Casa, ".claude.json"), `{`)
	antes := c.leu
	r = c.lista("atualizar=1&ws=" + c.r.WS)
	if c.leu != antes || !strings.Contains(r.Erros["skills"], ".claude.json") || !strings.Contains(r.Erros["plugins"], ".claude.json") {
		t.Fatal(c.leu, r.Erros)
	}
	achar(t, r, "mcp", "compasso-dev")
	escrever(t, filepath.Join(c.n.Casa, ".claude.json"), `{}`)
	if cod, corpo := c.bancada.mudar(`{"claude_ligado":false}`); cod != 200 {
		t.Fatal(cod, corpo)
	}
	r = c.lista("atualizar=1&ws=" + c.r.WS)
	if c.leu != antes || !strings.Contains(r.Erros["skills"], "desligado no compasso") {
		t.Fatal(c.leu, r.Erros)
	}
}

// O programa que não responde aos tamanhos: as skills da pessoa, do projeto e de plugin e os agents saem assim mesmo.
func TestFalarExtras(t *testing.T) {
	inicio := `{"commands":[{"name":"t-ata","description":"Resume (user)","source":"user","descriptionEnding":" (user)"},` +
		`{"name":"compact","description":"x"},{"name":"t-ajuda:saudar","description":"(t-ajuda) Saúda"}],` +
		`"agents":[{"name":"Explore","description":"procura"},{"name":"t-revisor","description":"revisa"}]}`
	uso := `{"skills":{"skillFrontmatter":[{"name":"t-ata","source":"userSettings","tokens":24}]},"agents":[{"agentType":"t-revisor","source":"userSettings","tokens":9}]}`
	falar := func(prazo time.Duration, respostas ...string) ([]itemClaude, []itemClaude, error) {
		pedidos, entrada := io.Pipe()
		saida, escrita := io.Pipe()
		defer entrada.Close()
		defer escrita.Close()
		go func() {
			linhas := json.NewDecoder(pedidos)
			for _, r := range respostas {
				var p struct {
					ID string `json:"request_id"`
				}
				if linhas.Decode(&p) != nil {
					return
				}
				fmt.Fprintf(escrita, `{"type":"system"}`+"\n"+`{"type":"control_response","response":{"subtype":"success","request_id":%q,"response":%s}}`+"\n", p.ID, r)
			}
			var mais any
			for linhas.Decode(&mais) == nil { // ouve e não responde
			}
		}()
		return falarExtras(t.Context(), entrada, saida, prazo)
	}
	skills, agents, err := falar(time.Minute, inicio, uso)
	if err != nil || len(skills) != 1 || skills[0] != (itemClaude{"t-ata", "Resume", "userSettings", "", 24}) || len(agents) != 2 || agents[1].Tokens != 9 {
		t.Fatal(skills, agents, err)
	}
	skills, agents, err = falar(time.Millisecond, inicio)
	if err == nil || len(skills) != 2 || skills[0].Fonte != "userSettings" || skills[1].Fonte != "plugin" || len(agents) != 2 {
		t.Fatal(skills, agents, err)
	}
}

func TestLerExtrasSemClaudeOuLento(t *testing.T) {
	t.Setenv("COMPASSO_APP_CLAUDE", filepath.Join(t.TempDir(), "nao-ha.exe"))
	d := lerExtrasDoClaude(t.Context(), nil, t.TempDir(), nil)
	if d.erroSkills == nil || d.erroPlugins == nil || !strings.Contains(d.erroSkills.Error(), "não achei o Claude Code") {
		t.Fatal(d.erroSkills, d.erroPlugins)
	}
	// um programa que só dorme (TestMain): o prazo corta as duas partes
	t.Setenv("COMPASSO_APP_CLAUDE", os.Args[0])
	t.Setenv("NUCLEO_TESTE_DORME", "1")
	ctx, cancelar := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancelar()
	d = lerExtrasDoClaude(ctx, nil, t.TempDir(), nil)
	for _, err := range []error{d.erroSkills, d.erroPlugins} {
		if err == nil || !strings.Contains(err.Error(), "demorou demais") {
			t.Fatal(err)
		}
	}
}
