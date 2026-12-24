package main

// O servidor de ponta a ponta: o fluxo pelas ferramentas, o app e a espera de avisos.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestDuploCliqueCancelarNaoAbreNada(t *testing.T) {
	antE, antA := escolherPasta, abrirJanela
	defer func() { escolherPasta, abrirJanela = antE, antA }()
	escolherPasta = func(string) (string, error) { return "", nil }
	abrirJanela = func([]string) error { t.Fatal("abriu janela ao cancelar"); return nil }
	if err := duploClique("nucleo.exe", 1); err != nil {
		t.Fatal(err)
	}
}

func TestPartir(t *testing.T) {
	for linha, quer := range map[string][]string{
		cliPadrao["claude"]:                             {"claude", "--model", "{modelo}", "--effort", "{effort}", "--dangerously-skip-permissions", "-n", "worker-{id}", "{prompt}"},
		`& 'C:\Arquivos de Programas\claude.exe' -x ""`: {`C:\Arquivos de Programas\claude.exe`, "-x", ""},
	} {
		if got, err := partir(linha); err != nil || !slices.Equal(got, quer) {
			t.Errorf("%s: %q %v", linha, got, err)
		}
	}
	for _, ruim := range []string{"", "&", "claude 'x"} {
		if got, err := partir(ruim); err == nil {
			t.Errorf("%q deveria falhar: %q", ruim, got)
		}
	}
	if !ehClaude(`C:\bin\Claude.EXE`) || !ehClaude("claude") || ehClaude("codex") || ehClaude("claudex") {
		t.Error("ehClaude")
	}
	for _, r := range []string{"Bash(git push *)", "Bash(git commit)", "PowerShell(git push)", "PowerShell(git commit *)"} {
		if !strings.Contains(negadasClaude, r) {
			t.Errorf("sem %s", r)
		}
	}
}

type hookComando struct {
	Command string
	Args    []string
}

// Ponta a ponta: prepare → delegate → olá → deliver → aguardar → result → close → fim, com a identidade pelos headers (a chave: chave_test.go).
func TestFluxoHTTP(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Missao: "Limpeza do núcleo", Objetivo: "Deixar limpo."})
	slugWS := slug(filepath.Base(b.projeto), "projeto") + "-dev"
	if r.SessaoNome != "orq-"+slugWS+"-M1-O1" || r.Missao != 1 || r.Comando.Exe != "claude" || r.Comando.Cwd != b.projeto {
		t.Fatalf("orquestrador: %+v", r)
	}
	if md, _ := os.ReadFile(filepath.Join(r.Dir, "prompt.md")); !strings.Contains(string(md), "Você é O1 da missão M1 (Limpeza do núcleo)") || !strings.Contains(string(md), "Deixar limpo.") {
		t.Fatal("prompt.md:\n", string(md))
	}
	st, _ := os.ReadFile(filepath.Join(r.Dir, "settings.json"))
	for _, x := range []string{`"asyncRewake": true`, `"timeout": 604800`, `"command": "C:\\pasta x\\nucleo.exe"`, `"enabledMcpjsonServers"`, `"type": "http"`} {
		if !strings.Contains(strings.ReplaceAll(string(st), `\u0026`, "&"), x) {
			t.Fatalf("settings.json sem %s:\n%s", x, st)
		}
	}
	// sem shell: o exe sozinho em command e o subcomando e a URL inteiros em args
	var sh struct {
		Hooks map[string][]struct{ Hooks []hookComando }
	}
	if err := lerJSON(filepath.Join(r.Dir, "settings.json"), &sh); err != nil {
		t.Fatal(err)
	}
	for ev, quer := range map[string][2]string{"SessionStart": {"hook", "/interno/sessao"}, "Stop": {"aguardar", "/interno/aguardar"}} {
		h := sh.Hooks[ev][0].Hooks[0]
		if h.Command != b.n.Exe || len(h.Args) != 2 || h.Args[0] != quer[0] || !strings.HasPrefix(h.Args[1], b.n.url()+quer[1]+"?ws="+r.WS+"&agente=") {
			t.Fatalf("hook %s: %+v", ev, h)
		}
	}
	if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto, Missao: "m1"}); cod != 409 || !strings.Contains(corpo, "já tem O1 vivo") {
		t.Fatal("2º orquestrador na missão:", cod, corpo)
	}

	deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Resumir o README"}, "## Critérios de pronto")
	id := "001-resumir-readme"
	args := map[string]any{"id": id, "task": "Resumir o README.", "cli": "codex", "modelo": "haiku", "effort": "low"}
	recusa(t, orq, "c-delegate", args, "clis.json")
	args["cli"] = "claude"
	deve(t, orq, "c-delegate", args, "A1 abrindo para "+id)
	aj1 := b.ate(r.WS, id, "vivo")
	recusa(t, orq, "c-delegate", args, "já tem A1 vivo")

	b.mu.Lock()
	cmd, ab := b.cmds[0], b.abs[0]
	b.mu.Unlock()
	linha := strings.Join(cmd.Args, " ")
	if cmd.Args[0] != "--session-id" || cmd.Args[len(cmd.Args)-1] != negadasClaude || !strings.Contains(linha, "-n aj-"+slugWS+"-M1-A1 Voce e o A1") ||
		!strings.Contains(linha, "--model haiku --effort low") || strings.Contains(linha, `"`) || !slices.Contains(cmd.Env, fmt.Sprintf("COMPASSO_AGENTE=%d", aj1.ID)) || !slices.Contains(cmd.Env, "COMPASSO_WS="+r.WS) {
		t.Fatalf("comando do ajudante: %q %q", cmd.Args, cmd.Env)
	}
	if ab.Dir != filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1") {
		t.Fatal(ab.Dir)
	}

	aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(aj1.ID))
	if txt := deve(t, aj, "c-my-task", nil, "Resumir o README."); !strings.Contains(txt, "O1 · A1") || !strings.Contains(txt, "não mande SendMessage") {
		t.Fatal(txt)
	}
	recusa(t, aj, "c-my-task", map[string]any{"id": "002-outra"}, "da task "+id)
	recusa(t, aj, "c-close", map[string]any{"id": id}, "ferramenta de orquestrador")
	recusa(t, orq, "c-deliver", map[string]any{"estado": "done", "resumo": "x"}, "ferramenta de ajudante")
	recusa(t, orq, "c-result", map[string]any{"id": id}, "sem essa entrega")
	recusa(t, aj, "c-deliver", map[string]any{"estado": "ok", "resumo": "x"}, "use done")

	// sessão do Claude Code pelos hooks; a transcrição é copiada na entrega
	trans := filepath.Join(t.TempDir(), "s-1.jsonl")
	escrever(t, trans, "linha 1\n")
	hook := fmt.Sprintf("%s/interno/sessao?ws=%s&agente=%d", b.srv.URL, r.WS, aj1.ID)
	corpo, _ := json.Marshal(map[string]string{"hook_event_name": "SessionStart", "session_id": "s-1", "transcript_path": trans, "source": "startup"})
	t.Setenv("CLAUDE_CODE_MESSAGING_SOCKET", `\\.\pipe\teste`)
	if err := hookCliente(hook, bytes.NewReader(corpo)); err != nil {
		t.Fatal(err)
	}

	chegou := make(chan string, 1)
	go func() { chegou <- b.aviso(r.WS, r.Agente) }()
	select {
	case x := <-chegou:
		t.Fatal("aguardar voltou sem aviso:", x)
	case <-time.After(100 * time.Millisecond):
	}
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "README resumido.", "detalhes": "README.md:1"}, "Entregue (done)")
	if x := <-chegou; !strings.Contains(x, "[orq:001] done — README resumido.") || !strings.Contains(x, `c-result("`+id+`")`) {
		t.Fatal("aviso:", x)
	}
	if txt := deve(t, orq, "c-status", nil, "entrega não lida: "+id); strings.Contains(txt, "Avisos do compasso") {
		t.Fatal("o aviso já entregue voltou:", txt)
	}
	deve(t, aj, "c-deliver", map[string]any{"id": "001", "estado": "blocked", "resumo": "Falta a chave."}, "Entregue (blocked)")
	deve(t, orq, "c-status", nil, "[orq:001] blocked — Falta a chave.") // sem aguardar: o aviso vem na próxima c-*
	deve(t, orq, "c-result", map[string]any{"id": "001", "n": 1}, "README.md:1")
	deve(t, orq, "c-result", map[string]any{"id": id}, "## Status: blocked")
	deve(t, orq, "c-rename", map[string]any{"alvo": "a1", "nome": "o do README"}, "M1 Limpeza do núcleo · O1 · A1 o do README")
	recusa(t, orq, "c-rename", map[string]any{"alvo": "A9", "nome": "x"}, "não existe")

	escrever(t, trans, "linha 1\nlinha 2\n")
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A1")
	fim := b.ate(r.WS, id, "encerrado")
	if fim.MotivoFim != "c-close" || fim.Inbox != `\\.\pipe\teste` {
		t.Fatalf("fim: %+v", fim)
	}
	copia := filepath.Join(ab.Dir, "sessoes", "s-1.jsonl")
	for limite := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if x, _ := os.ReadFile(copia); string(x) == "linha 1\nlinha 2\n" {
			break
		} else if time.Now().After(limite) {
			erros, _ := lerLog(b.projeto, id, true, 3)
			t.Fatalf("cópia final da transcrição: %q\n%s", x, strings.Join(erros, "\n"))
		}
	}
	respArv, err := http.Get(b.srv.URL + "/api/arvore?ws=" + r.WS)
	if err != nil {
		t.Fatal(err)
	}
	defer respArv.Body.Close()
	var arv arvore
	if err := json.NewDecoder(respArv.Body).Decode(&arv); err != nil {
		t.Fatal(err)
	}
	for _, a := range arv.Missoes[0].Agentes { // só o ajudante fechado
		if a.FechamentoPedido != (a.ID == aj1.ID) {
			t.Fatalf("fechamento_pedido: %+v", a)
		}
	}
	recusa(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "tarde"}, errForaDoCompasso.Error())
	if x := b.aviso(r.WS, aj1.ID); x != "" {
		t.Fatal("o aguardar de agente encerrado deveria sair calado:", x)
	}

	// re-delegar: ajudante novo, a task anterior guardada
	args["task"] = "Resumir de novo."
	deve(t, orq, "c-delegate", args, "A2 abrindo")
	b.ate(r.WS, id, "vivo")
	if x, _ := os.ReadFile(filepath.Join(filepath.Dir(ab.Dir), "task-1.md")); string(x) != "Resumir o README." {
		t.Fatalf("task-1.md: %q", x)
	}

	// conta de vivos: sai só depois do último
	saiu := make(chan struct{})
	b.n.vida.sair = func() { close(saiu) }
	b.n.vida.Espera = 50 * time.Millisecond
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A2")
	b.ate(r.WS, id, "encerrado")
	if encerrou(saiu, 200*time.Millisecond) {
		t.Fatal("saiu com o orquestrador vivo")
	}
	b.matar(r.Agente)
	if !encerrou(saiu, 5*time.Second) {
		t.Fatal("não saiu sem ninguém vivo")
	}
}

// O app: pedido de abrir pelo SSE, e o encerrar do before-quit.
func TestApp(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	if a := b.ate(r.WS, b.delegar(orq, "Sem app"), "falhou"); a.MotivoFim != "nao_abriu" {
		t.Fatalf("%+v", a)
	}
	resp, err := http.Get(b.srv.URL + "/api/eventos")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	linhas := bufio.NewScanner(resp.Body)
	linhas.Scan() // ": conectado"
	id := b.delegar(orq, "Com app")
	var ev eventoJSON
	for linhas.Scan() {
		if j, ok := strings.CutPrefix(linhas.Text(), "data: "); ok {
			ev = eventoJSON{}
			if err := json.Unmarshal([]byte(j), &ev); err != nil {
				t.Fatal(err)
			}
			if ev.Tipo == "abrir" {
				break
			}
		}
	}
	if ev.Comando == nil || ev.Comando.Exe != "claude" || !strings.HasSuffix(ev.SessaoNome, "-M1-A2") {
		t.Fatalf("evento abrir: %+v", ev)
	}
	if cod, corpo := b.ola(ev.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 {
		t.Fatal(corpo)
	}
	if cod, corpo := b.post("/interno/encerrar", nil); cod != 200 || !strings.Contains(corpo, `"encerrados":2`) {
		t.Fatal(cod, corpo)
	}
	if a := b.ate(r.WS, id, "encerrado"); a.MotivoFim != "app" {
		t.Fatalf("%+v", a)
	}
	var arv arvore
	resp2, err := http.Get(b.srv.URL + "/api/arvore?ws=" + r.WS)
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if err := json.NewDecoder(resp2.Body).Decode(&arv); err != nil || len(arv.Missoes) != 1 || len(arv.Missoes[0].Agentes) != 3 || arv.Missoes[0].Tasks[1].Estado != "sem_entrega" {
		t.Fatalf("%v %+v", err, arv)
	}
	if cod, corpo := b.post("/api/renomear", map[string]string{"ws": r.WS, "alvo": "M1", "nome": "Nova"}); cod != 200 || !strings.Contains(corpo, "M1 Nova") {
		t.Fatal(cod, corpo)
	}

	// página de navegador não fala com a API
	req, _ := http.NewRequest("POST", b.srv.URL+"/interno/encerrar", nil)
	req.Header.Set("Origin", "http://exemplo.com")
	if x, err := http.DefaultClient.Do(req); err != nil || x.StatusCode != http.StatusForbidden {
		t.Fatal("Origin deveria ser recusado:", x, err)
	}
}

// aguardarCliente: insiste no 503 e no 204, sai calado no 410; um aguardar novo tira o velho.
func TestAguardarCliente(t *testing.T) {
	respostas := []int{503, 204, 200}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		cod := 410
		if len(respostas) > 0 {
			cod, respostas = respostas[0], respostas[1:]
		}
		w.WriteHeader(cod)
		if cod == 200 {
			_, _ = io.WriteString(w, "aviso")
		}
	}))
	defer s.Close()
	for _, quer := range []string{"aviso", ""} {
		if x, err := aguardarCliente(context.Background(), s.URL, nil); err != nil || x != quer {
			t.Fatalf("%q %v, quero %q", x, err, quer)
		}
	}

	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	velho := make(chan string, 1)
	go func() { velho <- b.aviso(r.WS, r.Agente) }()
	time.Sleep(100 * time.Millisecond)
	go func() { _, _ = http.Get(b.urlAguardar(r.WS, r.Agente)) }()
	select {
	case x := <-velho:
		if x != "" {
			t.Fatal(x)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("o aguardar velho não saiu")
	}
}

// Erro do servidor (o banco preso, o disco cheio) não acaba com a espera do orquestrador; também não a repete para sempre.
func TestAguardarClienteInsisteNoErro(t *testing.T) {
	passoAguardar = time.Millisecond
	defer func() { passoAguardar = time.Second }()
	pedidos, erros := 0, maxErrosAguardar-1
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if pedidos++; pedidos <= erros {
			http.Error(w, "database is locked", http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, "aviso")
	}))
	defer s.Close()
	nada := func() error { return nil }
	if x, err := aguardarCliente(context.Background(), s.URL, nada); err != nil || x != "aviso" {
		t.Fatalf("%q %v", x, err)
	}
	pedidos, erros = 0, 1000
	if x, err := aguardarCliente(context.Background(), s.URL, nada); err == nil || x != "" || pedidos != maxErrosAguardar || !strings.Contains(err.Error(), "database is locked") {
		t.Fatalf("%d pedidos, %q %v", pedidos, x, err)
	}
}
