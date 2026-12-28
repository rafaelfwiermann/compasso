package main

// Com o Claude Code de verdade, contra uma API de mentira: a lista bate com o que há, e o que se desliga some do pedido à
// API (MCP: o programa nem nasce) no orquestrador, no ajudante e no avulso, e volta ao ligar. Rode ao atualizar o Claude,
// uns 2 min:
//
//	$env:COMPASSO_CLAUDE_REAL='1'; go test -count=1 -v -run TestExtrasNoClaudeReal .
//
// Configuração, projeto e nomes são inventados e temporários; nada sai para a conta de ninguém.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// mcpsDaMaquina: os dos .mcp.json deste computador, nas pastas acima da temporária. Vão como negados: nenhum teste os abre.
func mcpsDaMaquina(t *testing.T, projeto string) (nomes []string) {
	t.Helper()
	for _, dir := range atePorCima(projeto)[1:] {
		var l claudeLido
		if _, err := lerDoClaude(".mcp.json", filepath.Join(dir, ".mcp.json"), &l); err != nil {
			t.Fatal(err)
		}
		for nome := range l.MCPServers {
			nomes = append(nomes, nome)
		}
	}
	return nomes
}

func TestExtrasNoClaudeReal(t *testing.T) {
	if os.Getenv("COMPASSO_CLAUDE_REAL") != "1" {
		t.Skip("só com COMPASSO_CLAUDE_REAL=1")
	}
	iasDaMaquina(t)
	claude := acharClaudeUso()
	if claude == "" {
		t.Fatal("não achei o claude.exe")
	}
	t.Setenv("COMPASSO_APP_CLAUDE", claude)

	var trava sync.Mutex
	var pedidos []string // os corpos dos pedidos com ferramentas
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		corpo, _ := io.ReadAll(r.Body)
		var p struct {
			Tools []any
		}
		if json.Unmarshal(corpo, &p) == nil && strings.HasSuffix(r.URL.Path, "/messages") && len(p.Tools) > 3 {
			trava.Lock()
			pedidos = append(pedidos, string(corpo))
			trava.Unlock()
		}
		r.Body = io.NopCloser(bytes.NewReader(corpo))
		apiDeMentira(w, r)
	}))
	defer api.Close()

	casa, nasceu := t.TempDir(), t.TempDir()
	cfg := filepath.Join(casa, ".claude")
	t.Setenv("USERPROFILE", casa) // sem CLAUDE_CONFIG_DIR, como os terminais
	t.Setenv("HOME", casa)
	projeto, _ := repositorio(t)

	porJSON(t, filepath.Join(cfg, "settings.json"), map[string]any{"skipDangerousModePermissionPrompt": true,
		"enableAllProjectMcpServers": true, "disabledMcpjsonServers": mcpsDaMaquina(t, projeto),
		// pelo arquivo, e não pelo ambiente: é o que chega também a quem a lista abre, que limpa o ambiente
		"env": map[string]string{"ANTHROPIC_BASE_URL": api.URL, "ANTHROPIC_AUTH_TOKEN": "prova",
			"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "DISABLE_AUTOUPDATER": "1", "DISABLE_TELEMETRY": "1"}})
	mcp := func(nome string) map[string]any {
		return map[string]any{"command": os.Args[0], "args": []string{nome}, "env": map[string]string{envMCPDeMentira: nome, envMCPNasceu: nasceu}}
	}
	porJSON(t, filepath.Join(casa, ".claude.json"), map[string]any{"hasCompletedOnboarding": true, "mcpServers": map[string]any{"t-notas": mcp("t-notas")},
		"projects": map[string]any{filepath.ToSlash(projeto): map[string]any{"hasTrustDialogAccepted": true}}})
	skill := func(pasta, nome, frase string) {
		escrever(t, filepath.Join(pasta, "skills", nome, "SKILL.md"), "---\nname: "+nome+"\ndescription: "+frase+"\n---\nCorpo.\n")
	}
	agent := func(pasta, nome, frase string) {
		escrever(t, filepath.Join(pasta, "agents", nome+".md"), "---\nname: "+nome+"\ndescription: "+frase+"\n---\nCorpo.\n")
	}
	skill(cfg, "t-revisão-ata", "MARCA-skill-pessoa")
	skill(filepath.Join(projeto, ".claude"), "t-publicar", "MARCA-skill-projeto")
	agent(cfg, "t-revisor", "MARCA-agent-pessoa")
	agent(filepath.Join(projeto, ".claude"), "t-testador", "MARCA-agent-projeto")
	for i := range 60 {
		skill(cfg, fmt.Sprintf("t-habilidade-ção-%02d", i), "Faz uma coisa inventada, com acentuação.")
	}

	rodar := func(pasta string, args ...string) {
		t.Helper()
		ctx, cancelar := context.WithTimeout(context.Background(), paciencia)
		defer cancelar()
		var env []string
		for _, v := range os.Environ() {
			nome, _, _ := strings.Cut(strings.ToUpper(v), "=")
			if !slices.ContainsFunc([]string{"CLAUDE", "ANTHROPIC", "COMPASSO", "AI_MEMORY", "MCP_", "ENABLE_TOOL"}, func(p string) bool { return strings.HasPrefix(nome, p) }) {
				env = append(env, v)
			}
		}
		c := exec.CommandContext(ctx, claude, args...)
		c.Dir, c.Env, c.Stdin, c.WaitDelay = pasta, env, strings.NewReader(""), 5*time.Second
		if saida, err := c.CombinedOutput(); err != nil {
			t.Fatalf("claude %q: %v\n%s", args, err, saida)
		}
	}
	loja := t.TempDir()
	plugin := filepath.Join(loja, "plugins", "t-ajuda")
	porJSON(t, filepath.Join(loja, ".claude-plugin", "marketplace.json"), map[string]any{"name": "t-loja", "owner": map[string]string{"name": "teste"},
		"plugins": []any{map[string]string{"name": "t-ajuda", "source": "./plugins/t-ajuda", "description": "teste"}}})
	porJSON(t, filepath.Join(plugin, ".claude-plugin", "plugin.json"), map[string]string{"name": "t-ajuda", "version": "1.0.0", "description": "Plugin inventado"})
	porJSON(t, filepath.Join(plugin, ".mcp.json"), map[string]any{"mcpServers": map[string]any{"t-tinta": mcp("t-tinta")}})
	skill(plugin, "t-saudar", "MARCA-skill-plugin")
	agent(plugin, "t-pintor", "MARCA-agent-plugin")
	rodar(projeto, "plugin", "marketplace", "add", loja)
	rodar(projeto, "plugin", "install", "t-ajuda@t-loja")

	b := novaBancada(t, casa, projeto, nil)
	b.n.LerMCPs, b.n.LerExtras = mcpsDoClaude, lerExtrasDoClaude
	b.semFila()
	if cod, corpo := b.mudar(fmt.Sprintf(`{"arquivo_manda":{%q:true}}`, projeto)); cod != 200 { // senão a API de mentira é recusada
		t.Fatal(cod, corpo)
	}
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := b.delegar(orq, "Olhar")
	ajudante := b.ate(r.WS, id, "vivo")
	// o .mcp.json com o compasso aponta para a porta do canal, onde pode haver um de verdade: fica só o do teste
	porJSON(t, filepath.Join(projeto, ".mcp.json"), map[string]any{"mcpServers": map[string]any{"t-do-projeto": mcp("t-do-projeto")}})
	pessoais := []string{filepath.Join(cfg, "settings.json"), filepath.Join(projeto, ".mcp.json")}
	antes := map[string]string{}
	for _, arq := range pessoais {
		antes[arq] = string(regOk(os.ReadFile(arq))(t))
	}

	cena := &cenaExtras{cenaTabela: cenaTabela{b, r, orq}}
	inicio := time.Now()
	lista := cena.lista("atualizar=1&ws=" + r.WS)
	t.Logf("leitura: %s, %d itens", time.Since(inicio).Round(10*time.Millisecond), len(lista.Itens))
	if len(lista.Erros) != 0 {
		t.Fatal(lista.Erros)
	}
	habilidades := 0
	for _, x := range lista.Itens {
		if x.Tipo == extraSkill && strings.HasPrefix(x.Nome, "t-habilidade-ção-") {
			habilidades++
		}
	}
	if habilidades != 60 {
		t.Error("habilidades:", habilidades)
	}
	for _, q := range []struct{ tipo, nome, origem string }{
		{"skill", "t-revisão-ata", "pessoa"}, {"skill", "t-publicar", "projeto"}, {"skill", "t-ajuda:t-saudar", "plugin"}, {"skill", "dataviz", "claude"},
		{"agent", "t-revisor", "pessoa"}, {"agent", "t-testador", "projeto"}, {"agent", "t-ajuda:t-pintor", "plugin"}, {"agent", "Explore", "claude"},
		{"plugin", "t-ajuda@t-loja", "pessoa"}, {"mcp", "t-notas", "pessoa"}, {"mcp", "t-do-projeto", "projeto"}, {"mcp", "plugin:t-ajuda:t-tinta", "plugin"},
	} {
		x := achar(t, lista, q.tipo, q.nome)
		if x.Origem != q.origem || !x.Ligado {
			t.Errorf("%s %s: %+v", q.tipo, q.nome, x)
		}
		if q.tipo != "mcp" && x.Descricao == "" {
			t.Errorf("%s %s sem descrição", q.tipo, q.nome)
		}
		if q.tipo == "skill" && x.Tokens == 0 {
			t.Errorf("%s %s sem tamanho", q.tipo, q.nome)
		}
	}
	// os da pessoa que o ajudante não leva por padrão vão em todos
	for _, nome := range []string{"t-notas", "plugin:t-ajuda:t-tinta"} {
		if cod, corpo := cena.mudar(map[string]any{"tipo": "mcp", "nome": nome, "todo_ajudante": true}); cod != 200 {
			t.Fatal(cod, corpo)
		}
	}

	// cada sessão, com o settings.json que o compasso faz para ela, sem os hooks
	e := regOk(b.n.espaco(projeto))(t)
	sessoes := []struct {
		nome     string
		semAgent bool
		settings func() map[string]any
	}{
		{"orquestrador", true, func() map[string]any { return b.n.settings(e, regOk(e.reg.Agente(r.Agente))(t), false) }},
		{"ajudante", false, func() map[string]any { return b.n.settings(e, ajudante, false) }},
		{"avulso", false, func() map[string]any {
			_, a, _ := b.avulso(nil)
			return a.Settings
		}},
	}
	nasceram := func() (s []string) {
		es := regOk(os.ReadDir(nasceu))(t)
		for _, x := range es {
			s = append(s, x.Name())
			_ = os.Remove(filepath.Join(nasceu, x.Name()))
		}
		return s
	}
	marcas := []string{"MARCA-skill-pessoa", "MARCA-skill-projeto", "MARCA-skill-plugin", "MARCA-agent-pessoa", "MARCA-agent-projeto",
		"MARCA-agent-plugin", "- dataviz", "- Explore:"}
	mcps := []string{"t-do-projeto", "t-notas", "t-tinta"}
	confere := func(fase string, ligado bool) {
		t.Helper()
		for _, s := range sessoes {
			ajustes := s.settings()
			delete(ajustes, "hooks")
			delete(ajustes, "statusLine")
			arq := filepath.Join(t.TempDir(), "settings.json")
			porJSON(t, arq, ajustes)
			trava.Lock()
			pedidos = nil
			trava.Unlock()
			nasceram()
			rodar(projeto, "-p", "oi", "--model", "opus", "--settings", arq)
			trava.Lock()
			corpo := strings.Join(pedidos, "\n")
			trava.Unlock()
			if corpo == "" {
				t.Fatal(s.nome, ": nenhum pedido à API")
			}
			for _, m := range marcas {
				quer := ligado && !(s.semAgent && (strings.Contains(m, "agent") || m == "- Explore:"))
				if tem := strings.Contains(corpo, m); tem != quer {
					t.Errorf("%s, %s: %q no pedido = %v, quero %v", fase, s.nome, m, tem, quer)
				}
			}
			var quer []string
			if ligado {
				quer = mcps
			}
			got := nasceram()
			slices.Sort(got)
			if !slices.Equal(got, quer) {
				t.Errorf("%s, %s: nasceram %q, quero %q", fase, s.nome, got, quer)
			}
		}
	}
	mudarTudo := func(ligado bool) {
		t.Helper()
		lista := [][2]string{{"skill", "t-revisão-ata"}, {"skill", "t-publicar"}, {"skill", "dataviz"}, {"agent", "t-revisor"}, {"agent", "t-testador"},
			{"agent", "t-ajuda:t-pintor"}, {"agent", "Explore"}, {"mcp", "t-notas"}, {"mcp", "t-do-projeto"}, {"mcp", "plugin:t-ajuda:t-tinta"},
			{"plugin", "t-ajuda@t-loja"}} // por último, porque prende o que veio dele
		if ligado {
			slices.Reverse(lista)
		}
		for _, x := range lista {
			if cod, corpo := cena.mudar(map[string]any{"tipo": x[0], "nome": x[1], "ligado": ligado}); cod != 200 {
				t.Fatal(x, cod, corpo)
			}
		}
	}

	confere("de início", true)
	mudarTudo(false)
	confere("desligado", false)
	// o plugin sozinho: leva a skill, o agent e o MCP dele
	mudarTudo(true)
	confere("ligado de novo", true)
	if cod, corpo := cena.mudar(map[string]any{"tipo": "plugin", "nome": "t-ajuda@t-loja", "ligado": false}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	marcas, mcps = []string{"MARCA-skill-plugin", "MARCA-agent-plugin"}, nil
	sessoes = sessoes[1:2]
	ajustes := sessoes[0].settings
	sessoes[0].settings = func() map[string]any {
		s := ajustes()
		s["deniedMcpServers"] = []map[string]string{{"serverName": "t-notas"}, {"serverName": "t-do-projeto"}}
		return s
	}
	confere("sem o plugin", false)

	for arq, texto := range antes {
		if agora := string(regOk(os.ReadFile(arq))(t)); arq != filepath.Join(cfg, "settings.json") && agora != texto {
			t.Error("mudou", arq)
		}
	}
	if agora := string(regOk(os.ReadFile(filepath.Join(cfg, "settings.json")))(t)); strings.Contains(agora, "skillOverrides") || strings.Contains(agora, "deniedMcpServers") {
		t.Error("a escolha foi parar no settings.json da pessoa:", agora)
	}

	// o settings.json da pessoa estragado: a lista vem, com o aviso
	escrever(t, filepath.Join(cfg, "settings.json"), `{`)
	lista = cena.lista("atualizar=1&ws=" + r.WS)
	t.Log("com o settings.json estragado:", lista.Erros)
	if !strings.Contains(lista.Erros[parteSkills], "settings.json") {
		t.Error(lista.Erros)
	}
	achar(t, lista, "skill", "t-revisão-ata")
}
