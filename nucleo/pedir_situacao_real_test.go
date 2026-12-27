package main

// Com o Claude Code de verdade, na tela interativa, contra uma API de mentira: aberto sem o primeiro pedido (pedir_situacao
// desligada), o orquestrador não gasta nada e mesmo assim acorda com o aviso que chega, com o que chega depois e com o que
// ficou pendente enquanto esteve fechado. Depende de o Claude Code acordar pelo hook do SessionStart: rode ao atualizá-lo:
//
//	$env:COMPASSO_CLAUDE_REAL='1'; go test -count=1 -v -run TestOrquestradorCaladoNoClaudeReal .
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
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const rodarNoPty = `const [exe, cwd, ...args] = process.argv.slice(1)
const t = require('node-pty').spawn(exe, args, { cols: 120, rows: 40, cwd, env: process.env })
t.onData(d => process.stdout.write(d))
t.onExit(() => process.exit(0))`

func TestOrquestradorCaladoNoClaudeReal(t *testing.T) {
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

	// os pedidos do agente (os de lado, sem ferramentas, não contam); a resposta é sempre um "ok" que encerra o turno
	pedidos := make(chan string, 64)
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		corpo, _ := io.ReadAll(r.Body)
		var p map[string]any
		if json.Unmarshal(corpo, &p) == nil && strings.HasSuffix(r.URL.Path, "/messages") {
			if ferramentas, _ := p["tools"].([]any); len(ferramentas) > 3 {
				m, _ := json.Marshal(p["messages"])
				pedidos <- string(m)
			}
			delete(p, "tools")
			corpo, _ = json.Marshal(p)
		}
		r.Body = io.NopCloser(bytes.NewReader(corpo))
		apiDeMentira(w, r)
	}))
	defer api.Close()

	cfg, casa, projeto := t.TempDir(), t.TempDir(), t.TempDir()
	porJSON(t, filepath.Join(cfg, "settings.json"), map[string]any{"skipDangerousModePermissionPrompt": true})
	porJSON(t, filepath.Join(cfg, ".claude.json"), map[string]any{"hasCompletedOnboarding": true, "theme": "dark",
		"projects": map[string]any{filepath.ToSlash(projeto): map[string]any{"hasTrustDialogAccepted": true}}})
	var limpo []string
	for _, v := range os.Environ() {
		nome, _, _ := strings.Cut(strings.ToUpper(v), "=")
		if !slices.ContainsFunc([]string{"CLAUDE", "ANTHROPIC", "COMPASSO", "AI_MEMORY", "MCP_", "ENABLE_TOOL", "USERPROFILE", "HOME"},
			func(p string) bool { return strings.HasPrefix(nome, p) }) {
			limpo = append(limpo, v)
		}
	}
	// USERPROFILE temporário: um hook que suba um servidor escreve ali, nunca no da pessoa
	limpo = append(limpo, "USERPROFILE="+casa, "HOME="+casa, "CLAUDE_CONFIG_DIR="+cfg, "ANTHROPIC_BASE_URL="+api.URL, "ANTHROPIC_AUTH_TOKEN=prova",
		"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1", "DISABLE_AUTOUPDATER=1", "DISABLE_TELEMETRY=1")

	b := novaBancada(t, casa, projeto, nil)
	b.semFila()
	b.config(`{"pedir_situacao":false}`)
	if cod, corpo := b.mudar(`{"arquivo_manda":{` + strconv.Quote(projeto) + `:true}}`); cod != 200 { // senão a API de mentira é recusada
		t.Fatal(cod, corpo)
	}
	u, err := url.Parse(b.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	chave := b.chaveDoServidor()
	b.n.Porta, _ = strconv.Atoi(u.Port())
	escrever(t, arqChave(b.n.dados(casa), b.n.Porta), chave)
	exeDeMentira := b.n.Exe

	var tela bytes.Buffer
	var vivo *exec.Cmd
	fechar := func() {
		if vivo != nil { // pelo PID que este teste abriu: a árvore é o node, o claude e os hooks dele
			_ = exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(vivo.Process.Pid)).Run()
			_ = vivo.Wait()
			vivo = nil
		}
	}
	// antes de o servidor do teste fechar (a ordem do Cleanup é a inversa)
	t.Cleanup(func() {
		fechar()
		if t.Failed() {
			t.Logf("tela do claude:\n%q", tela.String()[max(0, tela.Len()-4000):])
		}
	})

	var r respostaOrq
	var orq *mcp.ClientSession
	abrir := func() {
		t.Helper()
		b.n.Exe = nucleoExe // o exe dos hooks
		r, orq = b.orq(pedidoOrq{Objetivo: "Um objetivo", Missao: "Loja"})
		b.n.Exe = exeDeMentira
	}
	encerrar := func() { // como o b.encerrar, sem exigir conversa gravada
		t.Helper()
		fechar()
		b.n.firmar(b.n.abertura(b.reg(r.WS), r.Agente))
		b.matar(r.Agente)
		b.espera(r.WS, r.Agente, "encerrado")
		b.n.fila.Wait()
	}
	rodar := func() {
		t.Helper()
		env := append(slices.Clone(limpo), r.Comando.Env...)
		env = append(env, envChave+"="+b.chave(r.WS, strconv.FormatInt(r.Agente, 10))) // a bancada troca a do comando ao conectar
		vivo = exec.Command("node", append([]string{"-e", rodarNoPty, claude, r.Comando.Cwd}, r.Comando.Args...)...)
		vivo.Dir, vivo.Env, vivo.Stdout, vivo.Stderr = filepath.Join("..", "app"), env, &tela, &tela
		if err := vivo.Start(); err != nil {
			t.Fatal(err)
		}
	}
	chegou := func(oque string, quer ...string) string {
		t.Helper()
		select {
		case m := <-pedidos:
			for _, x := range quer {
				if strings.Count(m, x) != 1 {
					t.Fatalf("%s: %q aparece %d vez(es) em:\n%s", oque, x, strings.Count(m, x), m)
				}
			}
			t.Log(oque + ": chegou")
			return m
		case <-time.After(paciencia):
			t.Fatal(oque, ": o claude não pediu nada")
		}
		return ""
	}
	parado := func(oque string) {
		t.Helper()
		select {
		case m := <-pedidos:
			t.Fatalf("%s: gastou sem aviso:\n%s", oque, m)
		case <-time.After(5 * time.Second):
		}
	}
	// quem espera o aviso é o hook que o claude abriu: sem ele, nada acorda a sessão
	esperando := func() {
		t.Helper()
		e := b.reg(r.WS)
		for fim := time.Now().Add(paciencia); time.Now().Before(fim); time.Sleep(50 * time.Millisecond) {
			b.n.trava.Lock()
			_, ok := b.n.esperas[e.chave(r.Agente)]
			b.n.trava.Unlock()
			if ok {
				return
			}
		}
		t.Fatal("o hook que espera o aviso não chegou ao servidor")
	}

	abrir()
	if slices.ContainsFunc(r.Comando.Args, func(a string) bool { return strings.HasPrefix(a, "Voce e o O1") }) {
		t.Fatal("abriu pedindo:", r.Comando.Args)
	}
	sessao := r.Comando.Args[1]
	rodar()
	esperando()
	parado("conversa nova")
	gravada, _ := filepath.Glob(filepath.Join(cfg, "projects", "*", sessao+".jsonl"))
	t.Log("conversa nova sem fala, gravada pelo Claude:", len(gravada))

	// fechado sem ninguém falar: abre de novo, sem "a conversa não existe mais"
	encerrar()
	abrir()
	rodar()
	esperando()
	parado("reaberto sem conversa")

	entregar := func(pedido string) {
		t.Helper()
		id := b.delegar(orq, pedido)
		aj := b.ate(r.WS, id, "vivo")
		deve(t, conectar(t, b.srv.URL, b.projeto, strconv.FormatInt(aj.ID, 10)), "c-deliver",
			map[string]any{"estado": "done", "resumo": "pronto " + pedido}, "Entregue")
	}
	entregar("um")
	chegou("entrega com o orquestrador aberto e sem nenhuma fala", "Aviso do compasso", "[orq:001] done")
	parado("depois da primeira")
	esperando()
	entregar("dois")
	chegou("segunda entrega", "[orq:002] done")
	parado("depois da segunda")

	// entrega com ele fechado: chega ao reabrir a mesma conversa, ainda sem pedido
	outra := r.Comando.Args[1]
	id := b.delegar(orq, "três")
	aj := b.ate(r.WS, id, "vivo")
	ajS := conectar(t, b.srv.URL, b.projeto, strconv.FormatInt(aj.ID, 10))
	encerrar()
	deve(t, ajS, "c-deliver", map[string]any{"estado": "done", "resumo": "pronto três"}, "Entregue")
	abrir()
	if r.Comando.Args[0] != "--resume" || r.Comando.Args[1] != outra {
		t.Fatal("não retomou:", r.Comando.Args)
	}
	rodar()
	chegou("entrega feita com ele fechado", "[orq:003] done")
	parado("depois da pendente")
}
