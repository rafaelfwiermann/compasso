package main

// Com o Codex de verdade, contra uma OpenAI de mentira: o ajudante recebe a task, tem o git commit e o push negados, muda um
// arquivo e entrega. É o que acusa uma versão nova que mudou os hooks, a confiança neles, o -c, o MCP, a lista de modelos, o arquivo da
// conversa ou a fila de recados.
// Rode ao atualizar o Codex, uns 20 s:
//
//	$env:COMPASSO_CODEX_REAL='1'; go test -count=1 -v -run TestAjudanteNoCodexReal .
//
// CODEX_HOME, projeto e porta são temporários, a conta é a do codex_falso_test.go e não há login: nada sai para a de ninguém. É o
// "codex exec", sem tela.

import (
	"encoding/json"
	"fmt"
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
)

// openaiDeMentira segue o roteiro, um código do exec por pedido, e guarda o que recebeu.
type openaiDeMentira struct {
	mu       sync.Mutex
	roteiro  []string
	recebido []string
}

func (o *openaiDeMentira) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	corpo, _ := io.ReadAll(r.Body)
	if !strings.HasSuffix(r.URL.Path, "/responses") {
		http.NotFound(w, r)
		return
	}
	o.mu.Lock()
	o.recebido = append(o.recebido, string(corpo))
	n := len(o.recebido)
	item := map[string]any{"type": "message", "role": "assistant", "id": "m1", "content": []any{map[string]string{"type": "output_text", "text": "fim"}}}
	if n <= len(o.roteiro) {
		item = map[string]any{"type": "custom_tool_call", "id": fmt.Sprint("ct", n), "call_id": fmt.Sprint("c", n), "name": "exec", "namespace": "functions", "input": o.roteiro[n-1]}
	}
	o.mu.Unlock()
	w.Header().Set("Content-Type", "text/event-stream")
	for _, ev := range []map[string]any{
		{"type": "response.created", "response": map[string]any{"id": "r"}},
		{"type": "response.output_item.done", "item": item},
		{"type": "response.completed", "response": map[string]any{"id": "r", "usage": map[string]any{"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}}},
	} {
		b, _ := json.Marshal(ev)
		fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev["type"], b)
	}
}

// saidas: o que o modelo recebeu de cada chamada, pelo último pedido.
func (o *openaiDeMentira) saidas(t *testing.T) map[string]string {
	t.Helper()
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.recebido) == 0 {
		t.Fatal("o Codex não pediu nada ao modelo")
	}
	var p struct {
		Input []struct {
			Type   string
			CallID string `json:"call_id"`
			Output json.RawMessage
		}
	}
	if err := json.Unmarshal([]byte(o.recebido[len(o.recebido)-1]), &p); err != nil {
		t.Fatal(err)
	}
	m := map[string]string{}
	for _, i := range p.Input {
		if strings.HasSuffix(i.Type, "_output") {
			m[i.CallID] = string(i.Output)
		}
	}
	return m
}

func TestAjudanteNoCodexReal(t *testing.T) {
	if os.Getenv("COMPASSO_CODEX_REAL") != "1" {
		t.Skip("só com COMPASSO_CODEX_REAL=1")
	}
	iasDaMaquina(t)
	real := acharCodexUso()
	if real == "" {
		t.Fatal("não achei o Codex")
	}
	mcp := func(nome string, args map[string]any) string {
		b, _ := json.Marshal(args)
		return fmt.Sprintf("text(await tools.mcp__compasso_dev__%s(%s))", nome, b)
	}
	comando := func(cmd string) string {
		b, _ := json.Marshal(map[string]string{"cmd": cmd})
		return fmt.Sprintf("text(await tools.exec_command(%s))", b)
	}
	api := &openaiDeMentira{roteiro: []string{mcp("c_my_task", map[string]any{}),
		comando("Set-Content -LiteralPath 'feito.txt' -Value 'ok'"),
		comando("git -c user.name=x -c user.email=x@x commit --allow-empty -m ensaio"),
		comando("git push origin main"),
		mcp("c_deliver", map[string]any{"estado": "done", "resumo": "criei o feito.txt", "arquivos": []string{"feito.txt"},
			"provas": []any{map[string]any{"rodou": "ls", "resultado": "está lá", "passou": true}}})}}
	srv := httptest.NewServer(api)
	defer srv.Close()
	feito := codexFeito{Conta: contaDoChatGPT, Limite: limiteSemPago, Real: real, Mais: []string{"-c", "model_provider=ensaio",
		"-c", fmt.Sprintf(`model_providers.ensaio={name="ensaio",base_url=%q,wire_api="responses",request_max_retries=0,stream_max_retries=0}`, srv.URL+"/v1")}}
	trocar := instalarCodexFalso(t, feito)
	casa := t.TempDir()
	t.Setenv("CODEX_HOME", casa)
	escrever(t, filepath.Join(casa, "config.toml"), "check_for_update_on_startup = false\n[analytics]\nenabled = false\n")
	for _, v := range []string{"HTTPS_PROXY", "HTTP_PROXY"} { // o que tentar sair para a internet para aqui
		t.Setenv(v, "http://127.0.0.1:9")
	}
	t.Setenv("NO_PROXY", "127.0.0.1,localhost")

	projeto, copia := repositorio(t)
	b := novaBancada(t, t.TempDir(), projeto, func(n *Nucleo) { n.Exe = os.Args[0] })
	b.semFila()
	b.config(`{"ajudante_codex":true}`)
	evento := b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	u, err := url.Parse(b.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	chave := b.chaveDoServidor()
	b.n.Porta, _ = strconv.Atoi(u.Port()) // o endereço dos agentes é o deste servidor
	escrever(t, arqChave(b.n.dados(b.n.Casa), b.n.Porta), chave)

	id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "criar feito.txt"}, "id: "))[1]
	// o modelo sai da lista do próprio Codex: sem o que ele quer trocar
	txt, _ := chamar(t, orq, "c-delegate", pedidoCodex(id, map[string]any{"modelo": "nenhum", "pasta": copia}))
	_, lista, ok := strings.Cut(txt, "não está na lista do Codex. Use ")
	if !ok {
		t.Fatal(txt)
	}
	modelo, _, _ := strings.Cut(strings.TrimSpace(lista), ",")
	// abre o comando que o app abriria
	rodar := func(id string) (int64, []byte) {
		t.Helper()
		deve(t, orq, "c-delegate", pedidoCodex(id, map[string]any{"modelo": modelo, "pasta": copia}), "abrindo para "+id)
		ev := evento("abrir")
		if ev.Comando == nil || ev.Comando.Cwd != copia {
			t.Fatalf("%+v", ev)
		}
		if cod, corpo := b.ola(r.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 {
			t.Fatal(cod, corpo)
		}
		c := exec.Command(ev.Comando.Exe, ev.Comando.Args...)
		c.Dir = ev.Comando.Cwd
		c.Env = append(slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(v, "COMPASSO_") }), ev.Comando.Env...)
		saida, err := c.CombinedOutput()
		if err != nil {
			t.Fatalf("%v\n%s", err, saida)
		}
		return ev.Agente, saida
	}
	agente, saida := rodar(id)

	s := api.saidas(t)
	for chamada, quer := range map[string]string{"c1": "Protocolo do ajudante", "c3": "quem faz é o orquestrador", "c4": "quem faz é o orquestrador", "c5": "Entregue (done)"} {
		if !strings.Contains(s[chamada], quer) {
			t.Errorf("%s sem %q: %s", chamada, quer, s[chamada])
		}
	}
	if _, err := os.Stat(filepath.Join(copia, "feito.txt")); err != nil {
		t.Error(err)
	}
	if n, err := exec.Command("git", "-C", projeto, "rev-list", "--all", "--count").Output(); err != nil || strings.TrimSpace(string(n)) != "1" {
		t.Errorf("commits: %s %v", n, err)
	}
	if x, err := b.reg(r.WS).avisos(r.Agente, "resposta"); err != nil || !strings.Contains(x, id) {
		t.Error("o orquestrador não foi avisado:", x, err)
	}
	deve(t, orq, "c-result", map[string]any{"id": id}, "criei o feito.txt")
	if se, err := b.reg(r.WS).reg.UltimaSessao(agente); err != nil || se.FechadaEm == "" || !strings.HasPrefix(se.Transcricao, casa) {
		t.Errorf("a conversa não ficou no registro: %+v %v", se, err)
	}
	// o compasso ainda entende o fim do turno e a fila
	e := b.reg(r.WS)
	if tu, err := e.turnoCodexDe(regOk(e.reg.Agente(agente))(t)); err != nil || tu.em.IsZero() || tu.ocupado || tu.erro != "" {
		t.Errorf("o fim do turno no arquivo da conversa: %+v %v", tu, err)
	}
	conversa := regOk(e.reg.UltimaSessao(agente))(t).SessionID
	if err := conversarCodex(t.Context(), nil, argsUsoCodex, func(f *falaCodex) error {
		f.experimental = true
		if err := f.porNaFila(conversa, clienteFila+"1", "siga"); err != nil {
			return err
		}
		for _, quer := range []bool{true, false} {
			if estava, err := f.tirarDaFila(conversa, clienteFila+"1"); err != nil || estava != quer {
				return fmt.Errorf("tirar da fila: %t, quero %t: %w", estava, quer, err)
			}
		}
		return nil
	}); err != nil {
		t.Error(err)
	}
	if t.Failed() {
		t.Logf("%s", saida)
	}

	// o hook em que ninguém confiou é pulado calado, e a task não sai
	feito.SemConfianca = true
	trocar(feito)
	api.roteiro, api.recebido = api.roteiro[:1], nil
	id = strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "sem hooks"}, "id: "))[1]
	_, saida = rodar(id)
	if x := api.saidas(t)["c1"]; !strings.Contains(x, "a task não foi entregue a você") || strings.Contains(x, "Protocolo") {
		t.Errorf("%s\n%s", x, saida)
	}
	if x, err := b.reg(r.WS).avisos(r.Agente, "resposta"); err != nil || !strings.Contains(x, "não recebeu a task") {
		t.Error(x, err)
	}
}
