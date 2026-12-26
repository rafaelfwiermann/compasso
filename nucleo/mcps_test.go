package main

// Os MCPs do ajudante (mcps.go), sem o Claude Code. Com ele de verdade: mcps_real_test.go. Nomes e segredos inventados.

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const segredoMCP = "senha-inventada-4471" // vai em comando, argumento, endereço e ambiente: não pode sair

func umMCP() map[string]any {
	return map[string]any{"command": "t-prog-" + segredoMCP, "args": []string{segredoMCP}, "url": "http://x/" + segredoMCP,
		"env": map[string]string{"CHAVE": segredoMCP}}
}

func mcpsJSON(nomes ...string) map[string]any {
	m := map[string]any{}
	for _, n := range nomes {
		m[n] = umMCP()
	}
	return map[string]any{"mcpServers": m}
}

func porJSON(t *testing.T, arq string, v any) {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	escrever(t, arq, string(b))
}

// porPlugin instala um plugin de mentira em cfg e devolve a pasta dele.
func porPlugin(t *testing.T, cfg, nome string, manifesto map[string]any) string {
	t.Helper()
	dir := filepath.Join(cfg, "plugins", "cache", "t-loja", nome, "1.0.0")
	if manifesto == nil {
		manifesto = map[string]any{}
	}
	manifesto["name"] = nome
	porJSON(t, filepath.Join(dir, ".claude-plugin", "plugin.json"), manifesto)
	return dir
}

// semOsDestaMaquina: a pasta temporária fica dentro da do usuário, e o .mcp.json dele não pode entrar nos testes.
func semOsDestaMaquina(casa, pastaConfig, projeto, pasta string) ([]mcpAchado, error) {
	achados, err := mcpsDoClaude(casa, pastaConfig, projeto, pasta)
	return slices.DeleteFunc(achados, func(a mcpAchado) bool { return a.Origem == mcpDeAcima && !strings.HasPrefix(a.Nome, "t-") }), err
}

// meusMCPs tira os .mcp.json que o computador do teste tiver nas pastas acima da temporária (nomes sem "t-").
func meusMCPs(achados []mcpAchado) (s []string) {
	for _, a := range achados {
		s = append(s, fmt.Sprintf("%s %s %v", a.Nome, a.Origem, a.Sempre))
	}
	return s
}

func TestMCPsDoClaude(t *testing.T) {
	raiz := t.TempDir()
	casa, projeto := filepath.Join(raiz, "João da Silva"), filepath.Join(raiz, "acima", "meu proj")
	copia := filepath.Join(projeto, ".compasso", "cópia")
	cfg := filepath.Join(casa, ".claude")
	escrever(t, filepath.Join(projeto, ".git", "HEAD"), "x")
	escrever(t, filepath.Join(copia, ".git"), "gitdir: x")
	porJSON(t, filepath.Join(raiz, "acima", ".mcp.json"), mcpsJSON("t-de-cima", "t-nos-dois"))
	porJSON(t, filepath.Join(projeto, ".mcp.json"), mcpsJSON("t-do-projeto", "t-nos-dois"))

	pessoa := mcpsJSON("t-notas", "t com espaço.e ação", "t-do-projeto")
	m := pessoa["mcpServers"].(map[string]any)
	m["t-memo"] = map[string]any{"command": `C:\x y\ai-memory.exe`, "args": []string{"mcp"}} // a memória dela, com outro nome
	m["ai-memory"] = map[string]any{"type": "http", "url": "http://x/mcp"}
	pessoa["projects"] = map[string]any{
		filepath.ToSlash(projeto):              mcpsJSON("t-so-aqui"),
		filepath.ToSlash(raiz + `\outro`):      mcpsJSON("t-de-outro"),
		filepath.ToSlash(projeto) + "-vizinho": mcpsJSON("t-do-vizinho"),
	}
	porJSON(t, filepath.Join(casa, ".claude.json"), pessoa)

	// plugins: instalado, desligado, só de outro projeto, desligado pelo projeto e sincronizado do claude.ai
	tinta := porPlugin(t, cfg, "t-tinta", map[string]any{"mcpServers": []any{"./mais.json", map[string]any{"t-no-manifesto": umMCP()}}})
	porJSON(t, filepath.Join(tinta, ".mcp.json"), mcpsJSON("t-cor"))
	porJSON(t, filepath.Join(tinta, "mais.json"), map[string]any{"t-solto": umMCP()}) // sem o "mcpServers" por fora
	instalado := func(dir, projeto string) []any {
		return []any{map[string]any{"installPath": dir, "projectPath": projeto}}
	}
	plugins := map[string]any{"t-tinta@t-loja": instalado(tinta, "")}
	for nome, de := range map[string]string{"t-desligado": "", "t-alheio": raiz + `\outro`, "t-no-projeto": ""} {
		dir := porPlugin(t, cfg, nome, nil)
		porJSON(t, filepath.Join(dir, ".mcp.json"), mcpsJSON("x"))
		plugins[nome+"@t-loja"] = instalado(dir, de)
	}
	porJSON(t, filepath.Join(cfg, "plugins", "installed_plugins.json"), map[string]any{"version": 2, "plugins": plugins})
	porJSON(t, filepath.Join(cfg, "settings.json"), map[string]any{"enabledPlugins": map[string]any{"t-desligado@t-loja": false,
		"t-no-projeto@t-loja": true, "t-sinc-fora@synced": false}})
	porJSON(t, filepath.Join(projeto, ".claude", "settings.local.json"), map[string]any{"enabledPlugins": map[string]any{"t-no-projeto@t-loja": false}})
	for _, nome := range []string{"t-sinc", "t-sinc-fora"} {
		dir := filepath.Join(cfg, "plugins", "synced", "conta", nome)
		porJSON(t, filepath.Join(dir, ".claude-plugin", "plugin.json"), map[string]any{"name": nome})
		porJSON(t, filepath.Join(dir, ".mcp.json"), mcpsJSON("y"))
	}

	quero := []string{"ai-memory pessoa true", "plugin:t-sinc:y plugin false", "plugin:t-tinta:t-cor plugin false",
		"plugin:t-tinta:t-no-manifesto plugin false", "plugin:t-tinta:t-solto plugin false", "t com espaço.e ação pessoa false",
		"t-de-cima acima false", "t-do-projeto projeto true", "t-memo pessoa true", "t-nos-dois projeto true", "t-notas pessoa false",
		"t-so-aqui pessoa-aqui false"}
	// na pasta do projeto e na cópia de trabalho, o mesmo
	for _, pasta := range []string{projeto, copia} {
		achados, err := semOsDestaMaquina(casa, "", projeto, pasta)
		if err != nil {
			t.Fatal(err)
		}
		if got := meusMCPs(achados); !slices.Equal(got, quero) {
			t.Errorf("em %s:\n%q\nquero\n%q", pasta, got, quero)
		}
		if b, _ := json.Marshal(achados); strings.Contains(string(b), segredoMCP) {
			t.Error("saiu um valor de configuração:", string(b))
		}
	}

	// arquivo estragado: erro, sem repetir o que está nele
	escrever(t, filepath.Join(casa, ".claude.json"), `{"mcpServers": {"x": "`+segredoMCP+`"`)
	if _, err := mcpsDoClaude(casa, "", projeto, projeto); err == nil || strings.Contains(err.Error(), segredoMCP) {
		t.Error("quero um erro sem o conteúdo:", err)
	}
}

// Do c-prepare-task ao c-my-task, na pasta do projeto e na cópia, ao reabrir, com a opção desligada e sem conseguir ler.
func TestAjudanteLevaSoOsMCPsQueUsa(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	porJSON(t, filepath.Join(c.n.Casa, ".claude.json"), mcpsJSON("t-notas", "t-outro"))
	mcp := filepath.Join(c.projeto, ".mcp.json")
	var doCompasso map[string]any
	if err := lerJSON(mcp, &doCompasso); err != nil {
		doCompasso = map[string]any{"mcpServers": map[string]any{}}
	}
	doCompasso["mcpServers"].(map[string]any)["t-do-projeto"] = umMCP()
	porJSON(t, mcp, doCompasso)

	txt := deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "x"}, "MCPs que o ajudante só leva se você pedir em mcps: ")
	_, linha, _ := strings.Cut(txt, "pedir em mcps: ")
	linha, _, _ = strings.Cut(linha, "\n")
	if !strings.Contains(linha, "t-notas") || !strings.Contains(linha, "t-outro") || strings.Contains(linha, "t-do-projeto") {
		t.Fatal("linha do c-prepare-task:", linha)
	}

	quem := map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low"}
	com := func(mcps ...string) map[string]any {
		return map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low", "mcps": mcps}
	}
	recusa(t, c.orq, "c-delegate", c.pedir(com("t-nao-existe")), `não há MCP "t-nao-existe". Os que você pode pedir: `)

	negados := func(a RegAgente) (s []string) {
		t.Helper()
		dir, err := c.reg(c.r.WS).dirAgente(a)
		if err != nil {
			t.Fatal(err)
		}
		var x struct{ DeniedMcpServers []struct{ ServerName string } }
		if err := lerJSON(filepath.Join(dir, "settings.json"), &x); err != nil {
			t.Fatal(err)
		}
		for _, n := range x.DeniedMcpServers {
			if strings.HasPrefix(n.ServerName, "t-") {
				s = append(s, n.ServerName)
			}
		}
		return s
	}

	_, a1 := c.delegar(quem)
	if got := negados(a1); !slices.Equal(got, []string{"t-notas", "t-outro"}) {
		t.Fatal("de fábrica:", got)
	}
	if _, existe := c.guardada(a1); existe {
		t.Error("sem pedido não há o que guardar")
	}
	if md := c.minhaTask(a1); !strings.Contains(md, "- Ficaram de fora desta sessão os MCPs ") || !strings.Contains(md, "t-notas, t-outro") {
		t.Error("c-my-task:", md)
	}

	_, a2 := c.delegar(com("T-NOTAS", " t-do-projeto "))
	if got := negados(a2); !slices.Equal(got, []string{"t-outro"}) {
		t.Fatal("pedido:", got)
	}
	g, _ := c.guardada(a2)
	if !slices.Equal(g.MCPs, []string{"t-do-projeto", "t-notas"}) {
		t.Fatalf("escolha.json: %q", g.MCPs)
	}
	dir, _ := c.reg(c.r.WS).dirAgente(a2)
	for _, arq := range []string{"escolha.json", "settings.json"} {
		if strings.Contains(conteudo(t, filepath.Join(dir, arq)), segredoMCP) {
			t.Error("valor de configuração em", arq)
		}
	}

	// reaberto: a mesma escolha
	c.sessao(c.r.WS, a2.ID, "aj-mcp", "startup")
	deve(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(a2.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
	c.encerrar(c.r.WS, a2.ID)
	c.espera(c.r.WS, a2.ID, "encerrado")
	porJSON(t, filepath.Join(dir, "settings.json"), map[string]any{}) // o que vale é o da abertura nova
	evento := c.app()
	if cod, corpo := c.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": a2.ID}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	evento("abrir")
	if got := negados(a2); !slices.Equal(got, []string{"t-outro"}) {
		t.Fatal("reaberto:", got)
	}

	// desligada: abre com todos, e nada se diz
	if cod, corpo := c.mudar(`{"ajudante_mcps_enxutos":false}`); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if txt := deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "); strings.Contains(txt, "MCPs") {
		t.Error("desligada, o c-prepare-task não fala de MCPs:", txt)
	}
	_, a3 := c.delegar(quem)
	if got := negados(a3); got != nil {
		t.Fatal("desligada:", got)
	}
	if md := c.minhaTask(a3); strings.Contains(md, "Ficaram de fora") {
		t.Error(md)
	}

	// sem conseguir ler: abre como antes, e o log diz por quê sem o conteúdo
	if cod, corpo := c.mudar(`{"ajudante_mcps_enxutos":true}`); cod != 200 {
		t.Fatal(cod, corpo)
	}
	escrever(t, filepath.Join(c.n.Casa, ".claude.json"), `{"mcpServers": "`+segredoMCP+`"`)
	_, a4 := c.delegar(com("t-notas"))
	if got := negados(a4); got != nil {
		t.Fatal("sem ler:", got)
	}
	logs, _ := filepath.Glob(filepath.Join(dirLog(c.projeto), "*.jsonl"))
	log := ""
	for _, arq := range logs {
		log += conteudo(t, arq)
	}
	if !strings.Contains(log, `"acao":"nao_leu"`) || strings.Contains(log, segredoMCP) {
		t.Error("log:", log)
	}
}

// Na cópia de trabalho vale o mesmo, com o que a pessoa pôs só neste projeto.
func TestAjudanteNaCopiaLevaSoOsMCPsQueUsa(t *testing.T) {
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	projeto, copia := repositorio(t)
	b := novaBancada(t, t.TempDir(), projeto, nil)
	b.semFila()
	porJSON(t, filepath.Join(b.n.Casa, ".claude.json"), map[string]any{"mcpServers": map[string]any{"t-notas": umMCP()},
		"projects": map[string]any{filepath.ToSlash(projeto): mcpsJSON("t-so-aqui")}})
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "x"}, "t-so-aqui"))[1]
	deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low", "pasta": copia,
		"mcps": []string{"t-so-aqui"}}, "abrindo para")
	a := b.ate(r.WS, id, "vivo")
	dir, err := b.reg(r.WS).dirAgente(a)
	if err != nil {
		t.Fatal(err)
	}
	s := conteudo(t, filepath.Join(dir, "settings.json"))
	if !strings.Contains(s, `"serverName": "t-notas"`) || strings.Contains(s, "t-so-aqui") {
		t.Fatal(s)
	}
}
