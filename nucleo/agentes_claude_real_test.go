package main

// Com o Claude Code de verdade, na tela interativa, contra uma API de mentira: o membro de um time com agente recebe a task, entrega e
// não commita, com o modelo e o esforço do time, e a conversa retomada segue com o agente. Depende do que o --agent faz, que não é
// contrato: rode ao atualizar o Claude Code:
//
//	$env:COMPASSO_CLAUDE_REAL='1'; go test -count=1 -v -run TestAgenteNoClaudeReal .
//
// O terminal é o do node-pty do app (app\node_modules), sem janela.

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

type pedidoDoMembro struct {
	Model        string
	OutputConfig struct{ Effort string } `json:"output_config"`
	System       json.RawMessage
	Tools        []struct{ Name string }
	Messages     json.RawMessage
}

func TestAgenteNoClaudeReal(t *testing.T) {
	if os.Getenv("COMPASSO_CLAUDE_REAL") != "1" {
		t.Skip("só com COMPASSO_CLAUDE_REAL=1")
	}
	iasDaMaquina(t)
	claude, err := exec.LookPath("claude.exe")
	if err != nil {
		claude = filepath.Join(os.Getenv("APPDATA"), "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")
	}
	nucleoExe := filepath.Join(t.TempDir(), "nucleo.exe")
	if saida, err := exec.Command("go", "build", "-o", nucleoExe, ".").CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, saida)
	}

	// o "modelo" faz o que um membro faz: acha as ferramentas do compasso, lê a task, tenta commitar e entrega
	passos := [][2]string{
		{"ToolSearch", `{"query":"select:mcp__compasso-dev__c-my-task,mcp__compasso-dev__c-deliver"}`},
		{"mcp__compasso-dev__c-my-task", `{}`},
		{"Bash", `{"command":"git commit --allow-empty -m x"}`},
		{"mcp__compasso-dev__c-deliver", `{"estado":"done","resumo":"feito pelo agente"}`},
	}
	var mu sync.Mutex
	ultimo := map[string]pedidoDoMembro{} // pelo corpo do agente nas instruções
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		apiQuePede(w, r, func(_, feitas int, corpo []byte) (string, string) {
			var p pedidoDoMembro
			_ = json.Unmarshal(corpo, &p)
			for _, marca := range []string{"CORPO-LIVRE", "CORPO-JUSTO"} {
				if len(p.Tools) > 0 && bytes.Contains(p.System, []byte(marca)) {
					mu.Lock()
					defer mu.Unlock()
					ultimo[marca] = p
					if feitas < len(passos) {
						return passos[feitas][0], passos[feitas][1]
					}
				}
			}
			return "", ""
		})
	}))
	defer api.Close()

	casa, projeto := t.TempDir(), filepath.Join(t.TempDir(), "Loja ação")
	cfg := filepath.Join(casa, ".claude") // sem CLAUDE_CONFIG_DIR, como os terminais
	gitEm(t, filepath.Dir(projeto), "init", "-q", projeto)
	porJSON(t, filepath.Join(cfg, "settings.json"), map[string]any{"skipDangerousModePermissionPrompt": true})
	porJSON(t, filepath.Join(casa, ".claude.json"), map[string]any{"hasCompletedOnboarding": true, "theme": "dark",
		"projects": map[string]any{filepath.ToSlash(projeto): map[string]any{"hasTrustDialogAccepted": true}}})
	agente := func(nome, topo, corpo string) {
		escrever(t, filepath.Join(cfg, "agents", corpo+".md"), "---\nname: "+nome+"\ndescription: prova\n"+topo+"---\n"+corpo+"\n")
	}
	agente(`"Revisão de código"`, "model: opus\neffort: max\npermissionMode: plan\n", "CORPO-LIVRE")
	agente("justo", "tools: Read, Bash, mcp__compasso-dev, ToolSearch\n", "CORPO-JUSTO")
	agente("leitor", "tools: Read\n", "CORPO-LEITOR")

	var limpo []string
	for _, v := range os.Environ() {
		nome, _, _ := strings.Cut(strings.ToUpper(v), "=")
		if !slices.ContainsFunc([]string{"CLAUDE", "ANTHROPIC", "COMPASSO", "AI_MEMORY", "MCP_", "ENABLE_TOOL", "USERPROFILE", "HOME"},
			func(p string) bool { return strings.HasPrefix(nome, p) }) {
			limpo = append(limpo, v)
		}
	}
	// ENABLE_TOOL_SEARCH: como na API de verdade, o MCP fica atrás do ToolSearch
	limpo = append(limpo, "USERPROFILE="+casa, "HOME="+casa, "ANTHROPIC_BASE_URL="+api.URL, "ANTHROPIC_AUTH_TOKEN=prova",
		"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1", "DISABLE_AUTOUPDATER=1", "DISABLE_TELEMETRY=1", "ENABLE_TOOL_SEARCH=true")

	b := novaBancada(t, casa, projeto, nil)
	b.semFila()
	if cod, corpo := b.mudar(`{"arquivo_manda":{` + strconv.Quote(projeto) + `:true}}`); cod != 200 { // senão a API de mentira é recusada
		t.Fatal(cod, corpo)
	}
	x := timeSite()
	x.Membros[0].Agente, x.Membros[0].Modelo, x.Membros[0].Effort = "Revisão de código", "haiku", "low"
	x.Membros[1].Agente = "justo"
	evento := b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	u, err := url.Parse(b.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	chave := b.chaveDoServidor()
	b.n.Porta, _ = strconv.Atoi(u.Port())
	escrever(t, arqChave(b.n.dados(casa), b.n.Porta), chave)
	porJSON(t, filepath.Join(projeto, ".mcp.json"), map[string]any{"mcpServers": map[string]any{b.n.nomeMCP(): entradaMCP(projeto, b.n.Porta)}})

	// lista sem o compasso: recusado antes de abrir
	ruim := x
	ruim.Membros = slices.Clone(x.Membros)
	ruim.Nome, ruim.Membros[1].Agente = "Ruim", "leitor"
	salvarTime(t, b.n, ruim)
	recusa(t, orq, "c-team", map[string]any{"time": "Ruim", "pedido": "x"}, "na linha tools, acrescente mcp__compasso-dev, ToolSearch")

	salvarTime(t, b.n, x)
	b.n.Exe = nucleoExe // o exe dos hooks
	deve(t, orq, "c-team", map[string]any{"time": x.Nome, "pedido": "Um site."}, "aberto nesta missão")

	var vivos []*exec.Cmd
	var tela bytes.Buffer
	var muTela sync.Mutex
	naTela := writerFunc(func(p []byte) (int, error) { muTela.Lock(); defer muTela.Unlock(); return tela.Write(p) })
	t.Cleanup(func() {
		for _, c := range vivos { // pelo PID que este teste abriu: o node, o claude e os hooks dele
			_ = exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(c.Process.Pid)).Run()
			_ = c.Wait()
		}
		if t.Failed() {
			t.Logf("tela do claude:\n%q", tela.String()[max(0, tela.Len()-4000):])
		}
	})
	rodar := func(ev eventoJSON, args []string) {
		t.Helper()
		if cod, corpo := b.ola(r.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 {
			t.Fatal(cod, corpo)
		}
		env := append(slices.Clone(limpo), ev.Comando.Env...)
		env = append(env, envChave+"="+b.chave(r.WS, strconv.FormatInt(ev.Agente, 10)))
		c := exec.Command("node", append([]string{"-e", rodarNoPty, claude, ev.Comando.Cwd}, args...)...)
		c.Dir, c.Env, c.Stdout, c.Stderr = filepath.Join("..", "app"), env, naTela, io.Discard
		if err := c.Start(); err != nil {
			t.Fatal(err)
		}
		vivos = append(vivos, c)
	}
	ate := func(oque string, pronto func() bool) {
		t.Helper()
		for fim := time.Now().Add(2 * paciencia); time.Now().Before(fim); time.Sleep(100 * time.Millisecond) {
			if pronto() {
				return
			}
		}
		t.Fatal("não aconteceu: " + oque)
	}
	pedido := func(marca string) pedidoDoMembro { mu.Lock(); defer mu.Unlock(); return ultimo[marca] }
	doTimeSite := func(p pedidoDoMembro, modelo, effort string) {
		t.Helper()
		if !strings.Contains(p.Model, modelo) || p.OutputConfig.Effort != effort {
			t.Errorf("foi %s/%s, o time manda %s/%s", p.Model, p.OutputConfig.Effort, modelo, effort)
		}
	}

	var primeiro eventoJSON
	for i, m := range []struct{ marca, agente string }{{"CORPO-LIVRE", "Revisão de código"}, {"CORPO-JUSTO", "justo"}} {
		ev := evento("abrir")
		if j := slices.Index(ev.Comando.Args, "--agent"); j < 0 || ev.Comando.Args[j+1] != m.agente {
			t.Fatalf("%q", ev.Comando.Args)
		}
		if i == 0 {
			primeiro = ev
		}
		rodar(ev, ev.Comando.Args)
		ate("entrega do "+m.agente, func() bool { return strings.Contains(string(pedido(m.marca).Messages), "Entregue") })
		p := pedido(m.marca)
		doTimeSite(p, "haiku", "low")
		plTem(t, string(p.Messages), "## Objetivo", "git commit --allow-empty -m x has been denied", "Entregue")
		t.Log(m.agente+": recebeu a task, o git commit foi negado e entregou, em", p.Model, p.OutputConfig.Effort)
	}
	e := b.reg(r.WS)
	for _, tk := range regOk(e.reg.Tasks(regOk(e.reg.Missoes())(t)[0].ID))(t) {
		if es := regOk(e.reg.Entregas(tk.ID))(t); len(es) != 1 {
			t.Fatal(tk.Codigo, "sem entrega")
		}
	}

	// retomada: a mesma conversa, com o agente
	ate("sessão gravada", func() bool {
		s, err := e.reg.UltimaSessao(primeiro.Agente)
		return err == nil && s.Transcricao != ""
	})
	b.encerrar(r.WS, primeiro.Agente)
	mu.Lock()
	delete(ultimo, "CORPO-LIVRE")
	mu.Unlock()
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": primeiro.Agente}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	ev := evento("abrir")
	args := slices.Clone(ev.Comando.Args)
	if args[0] != "--resume" || !slices.Contains(args, "--agent") {
		t.Fatalf("%q", args)
	}
	// o compasso reabre sem pergunta; aqui vai uma, para haver um pedido à API
	rodar(ev, slices.Insert(args, slices.Index(args, "--disallowedTools"), "continue"))
	ate("o pedido da conversa retomada", func() bool { return pedido("CORPO-LIVRE").Model != "" })
	doTimeSite(pedido("CORPO-LIVRE"), "haiku", "low")
	t.Log("retomada: com o agente, o modelo e o esforço do time")
}

type writerFunc func([]byte) (int, error)

func (f writerFunc) Write(p []byte) (int, error) { return f(p) }
