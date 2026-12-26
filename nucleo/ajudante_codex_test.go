package main

// O ajudante em Codex, com um codex.exe de mentira (codex_falso_test.go): quando abre, com que argumentos, cada recusa, a guarda
// do git e o que o Claude faz e ele ainda não. Com o Codex de verdade: codex_real_test.go.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type cenaAjCodex struct {
	*bancada
	r      respostaOrq
	orqS   *mcp.ClientSession
	codex  func(codexFeito)
	evento func(string) eventoJSON
	rel    *relogioFake
}

func novaCenaAjCodex(t *testing.T, terminal string) *cenaAjCodex {
	t.Helper()
	t.Setenv("CODEX_HOME", "")
	trocar := instalarCodexFalso(t, codexBom)
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })
	b.semFila()
	b.config(`{"ajudante_codex":true}`)
	c := &cenaAjCodex{bancada: b, codex: trocar, evento: b.app(), rel: rel}
	c.r, c.orqS = b.orq(pedidoOrq{Terminal: terminal})
	return c
}

func (c *cenaAjCodex) task() string {
	c.t.Helper()
	return strings.Fields(deve(c.t, c.orqS, "c-prepare-task", map[string]any{"pedido": "Contar linhas"}, "id: "))[1]
}

func pedidoCodex(id string, mais map[string]any) map[string]any {
	p := map[string]any{"id": id, "task": "# " + id, "cli": "codex", "modelo": "gpt-9", "effort": "low"}
	for k, v := range mais {
		p[k] = v
	}
	return p
}

// abrir delega, faz o papel do app e devolve o ajudante vivo com a sessão MCP dele.
func (c *cenaAjCodex) abrir() (string, RegAgente, *comandoJSON, *mcp.ClientSession) {
	c.t.Helper()
	id := c.task()
	deve(c.t, c.orqS, "c-delegate", pedidoCodex(id, nil), "abrindo para "+id+" (codex/gpt-9/low)")
	ev := c.evento("abrir")
	if cod, corpo := c.ola(c.r.WS, ev.Agente, c.processo(ev.Agente)); cod != 200 {
		c.t.Fatal(cod, corpo)
	}
	return id, c.ate(c.r.WS, id, "vivo"), ev.Comando, conectar(c.t, c.srv.URL, c.projeto, fmt.Sprint(ev.Agente))
}

func doEnv(env []string, nome string) string {
	for _, v := range env {
		if x, ok := strings.CutPrefix(v, nome+"="); ok {
			return x
		}
	}
	return ""
}

// hook roda o hook-codex como o Codex o rodaria, com o ambiente do comando que abriu o ajudante.
func (c *cenaAjCodex) hook(aj RegAgente, env []string, corpo map[string]any) string {
	c.t.Helper()
	c.t.Setenv("COMPASSO_URL", c.srv.URL)
	c.t.Setenv(envDoHookCodex, doEnv(env, envDoHookCodex))
	c.t.Setenv(envChave, c.chave(c.r.WS, fmt.Sprint(aj.ID))) // a bancada trocou a do comando ao conectar
	b, _ := json.Marshal(corpo)
	var saida bytes.Buffer
	if err := hookDoCodex(bytes.NewReader(b), &saida); err != nil {
		c.t.Fatal(corpo, err)
	}
	return saida.String()
}

func (c *cenaAjCodex) avisos() string {
	c.t.Helper()
	return regOk(c.reg(c.r.WS).avisos(c.r.Agente, "resposta"))(c.t)
}

func TestAjudanteEmCodexDesligadoDeFabrica(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	c.config(`{"ajudante_codex":false}`)
	if configPadrao.AjudanteCodex || configSegura().AjudanteCodex {
		t.Fatal("veio ligado")
	}
	id := strings.Fields(deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "CLIs: claude. "))[1]
	recusa(t, c.orqS, "c-delegate", pedidoCodex(id, nil), "Os ajudantes em Codex estão desligados no compasso. Para ligar: Configurações, Ajudantes, Ajudantes em Codex")
	c.config(`{"ajudante_codex":true}`)
	deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "CLIs: claude, codex. ")
	c.config(`{"codex_ligado":false}`)
	recusa(t, c.orqS, "c-delegate", pedidoCodex(id, nil), "O Codex está desligado no compasso")
	if cod, x := c.mudar(`{"ajudante_codex":"sim"}`); cod != 400 || !strings.HasPrefix(x, "ajudante_codex: esperava true ou false") {
		t.Fatal(cod, x)
	}
}

func TestCodexQueNaoServeERecusado(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	id := c.task()
	com := func(f func(*codexFeito)) codexFeito { x := codexBom; f(&x); return x }
	for nome, x := range map[string]struct {
		feito codexFeito
		mais  map[string]any
		quer  string
	}{
		"sem login":    {com(func(f *codexFeito) { f.Conta = `{"account":null}` }), nil, "o Codex não está conectado"},
		"chave de API": {com(func(f *codexFeito) { f.Conta = `{"account":{"type":"apiKey"}}` }), nil, `não está com o login do ChatGPT (está com "apiKey")`},
		"crédito":      {com(func(f *codexFeito) { f.Limite = strings.Replace(limiteSemPago, "false", "true", 1) }), nil, "a conta do ChatGPT tem créditos pagos"},
		"crédito sem fim": {com(func(f *codexFeito) {
			f.Limite = strings.Replace(limiteSemPago, `"unlimited":false`, `"unlimited":true`, 1)
		}), nil, "tem créditos pagos"},
		"não diz o crédito": {com(func(f *codexFeito) {
			f.Limite = `{"rateLimits":{"primary":{"usedPercent":1,"windowDurationMins":300}}}`
		}), nil, "não disse se a conta tem créditos pagos"},
		"não sabe o limite":   {com(func(f *codexFeito) { f.Limite = "" }), nil, "a versão instalada do Codex não respondeu"},
		"não sabe a conta":    {com(func(f *codexFeito) { f.Conta = "" }), nil, "a versão instalada do Codex não respondeu"},
		"não sabe os modelos": {com(func(f *codexFeito) { f.Modelos = "" }), nil, "a versão instalada do Codex não respondeu"},
		"sem um hook":         {com(func(f *codexFeito) { f.SemHook = "PreToolUse" }), nil, "não aceitou os hooks do compasso (PreToolUse)"},
		"modelo com troca":    {codexBom, map[string]any{"modelo": "gpt-1"}, "o modelo gpt-1 abre com um aviso para trocar pelo gpt-9"},
		"modelo que não há":   {codexBom, map[string]any{"modelo": "opus"}, `o modelo "opus" não está na lista do Codex. Use gpt-9`},
		"effort que não há":   {codexBom, map[string]any{"effort": "high"}, `o gpt-9 não tem o effort "high". Use low, ultra`},
	} {
		c.codex(x.feito)
		txt, erro := chamar(t, c.orqS, "c-delegate", pedidoCodex(id, x.mais))
		if !erro || !strings.Contains(txt, "o ajudante em Codex não abre: ") || !strings.Contains(txt, x.quer) || strings.Contains(txt, "alguem@") {
			t.Errorf("%s: erro=%v %s", nome, erro, txt)
		}
	}
	c.codex(codexBom)
	c.config(fmt.Sprintf(`{"arquivo_manda":{%q:true}}`, c.projeto))
	recusa(t, c.orqS, "c-delegate", pedidoCodex(id, nil), "o dono liberou a chave ou o endereço")
	c.config(fmt.Sprintf(`{"arquivo_manda":{%q:false}}`, c.projeto))
	toml := filepath.Join(c.projeto, ".codex", "config.toml")
	escrever(t, toml, "forced_login_method = \"api\"\n")
	recusa(t, c.orqS, "c-delegate", pedidoCodex(id, nil), "apagaria o seu login do ChatGPT")
	escrever(t, toml, "")
	semCodex(t)
	recusa(t, c.orqS, "c-delegate", pedidoCodex(id, nil), "não achei o Codex neste computador")
	if as := regOk(c.reg(c.r.WS).reg.Agentes(1))(t); len(as) != 1 {
		t.Fatalf("a recusa criou um ajudante: %+v", as)
	}
}

func TestCodexSoNoTerminalDoApp(t *testing.T) {
	c := novaCenaAjCodex(t, "wt")
	recusa(t, c.orqS, "c-delegate", pedidoCodex(c.task(), nil), "só abre no terminal do app")
}

func TestComandoDoAjudanteEmCodex(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	id, aj, cmd, _ := c.abrir()
	if !ehCodex(cmd.Exe) || !filepath.IsAbs(cmd.Exe) || cmd.Cwd != c.projeto {
		t.Fatal(cmd.Exe, cmd.Cwd)
	}
	a := cmd.Args
	for _, quer := range []string{"--no-daemon", "--dangerously-bypass-approvals-and-sandbox", `service_tier="default"`, "agents.enabled=false",
		"check_for_update_on_startup=false", "notice.hide_rate_limit_model_nudge=true", "model_reasoning_effort=low"} {
		if !slices.Contains(a, quer) {
			t.Errorf("falta %s em %q", quer, a)
		}
	}
	if x := confiarNaPasta(`C:\Loja ÇÃO`); x != `projects={"C:\\Loja ÇÃO"={trust_level="trusted"},"c:\\loja ÇÃo"={trust_level="trusted"},"c:\\loja ção"={trust_level="trusted"}}` ||
		!slices.Contains(a, confiarNaPasta(c.projeto)) {
		t.Error(x)
	}
	if i := slices.Index(a, "-m"); a[i+1] != "gpt-9" || !strings.HasPrefix(a[len(a)-1], "Voce e o A1, ajudante da missao M1 no compasso (task "+id+").") {
		t.Fatalf("%q", a)
	}
	tudo := strings.Join(a, "\n")
	for _, ev := range eventosCodex {
		if !strings.Contains(tudo, `"C:\\\u003csession-flags\u003e\\config.toml:`+ev+`:0:0"={trusted_hash="sha256:`+ev+`"}`) {
			t.Error("não confia no hook", ev)
		}
	}
	// só nos nossos, e nenhum segredo nem o agente na linha de comando
	chave, quem := doEnv(cmd.Env, envChave), doEnv(cmd.Env, envDoHookCodex)
	if strings.Contains(tudo, "sha256:dela") || chave == "" || strings.Contains(tudo, chave) || strings.Contains(tudo, "ab=") {
		t.Fatal(tudo)
	}
	if v := c.n.abertura(c.reg(c.r.WS), aj.ID); quem != fmt.Sprintf("ws=%s&agente=%d&ab=%s", c.r.WS, aj.ID, v.marca) {
		t.Fatal(quem)
	}
	c.config(`{"codex_rapido":true,"codex_permissao":"perguntar"}`) // a permissão da página é a do avulso
	if _, _, cmd, _ = c.abrir(); !slices.Contains(cmd.Args, `service_tier="fast"`) || !slices.Contains(cmd.Args, "--dangerously-bypass-approvals-and-sandbox") ||
		slices.Contains(cmd.Args, "read-only") {
		t.Fatalf("%q", cmd.Args)
	}
	// o que é do Claude não vai, e quem delega fica sabendo
	escrever(t, filepath.Join(c.n.Casa, ".claude", "skills", "jev", "SKILL.md"), "x")
	deve(t, c.orqS, "c-delegate", pedidoCodex(c.task(), map[string]any{"skills": []string{"jev"}}), "As skills e os mcps pedidos são do Claude e não vão")
}

// A guarda não provada: sem task, um aviso só, e com ela a task vem com o protocolo do Codex.
func TestTaskSoComAGuardaDoGit(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	id, aj, cmd, s := c.abrir()
	trans := filepath.Join(t.TempDir(), "rollout-1.jsonl")
	escrever(t, trans, "{}\n")
	sinal := func(ev string, mais map[string]any) string {
		corpo := map[string]any{"hook_event_name": ev, "session_id": "s-1", "transcript_path": trans}
		for k, v := range mais {
			corpo[k] = v
		}
		return c.hook(aj, cmd.Env, corpo)
	}
	// os outros hooks não provam o que nega o commit
	sinal("SessionStart", map[string]any{"source": "startup"})
	sinal("UserPromptSubmit", map[string]any{"prompt": cmd.Args[len(cmd.Args)-1]})
	recusa(t, s, "c-my-task", nil, "a task não foi entregue a você")
	recusa(t, s, "c-my-task", nil, "a task não foi entregue a você")
	aviso := c.avisos()
	if strings.Count(aviso, "os hooks do compasso não rodaram no Codex dele") != 1 || !strings.Contains(aviso, "Chame c-close e delegue de novo em outra cli") {
		t.Fatal(aviso)
	}
	if x := sinal("PreToolUse", map[string]any{"tool_name": "mcp__compasso_dev__c_my_task", "tool_input": map[string]any{}}); x != "" {
		t.Fatal(x)
	}
	if p := c.n.pendente(c.reg(c.r.WS), aj); p.desde != "" {
		t.Fatalf("a guarda virou pergunta ao dono: %+v", p)
	}
	txt := deve(t, s, "c-my-task", nil, "# "+id)
	for _, quer := range []string{"leia o CLAUDE.md e o AGENTS.md", "git commit e git push são negados", "entregue blocked com a pergunta"} {
		if !strings.Contains(txt, quer) {
			t.Errorf("falta %q", quer)
		}
	}
	for _, claude := range []string{"SendMessage", "$(...)", "Reaberto", "%!"} {
		if strings.Contains(txt, claude) {
			t.Errorf("cita %q:\n%s", claude, txt)
		}
	}
	deve(t, s, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	deve(t, c.orqS, "c-result", map[string]any{"id": id}, "10 linhas")
}

// O Codex parado numa pergunta da abertura não manda hook nenhum nem chama o c-my-task.
func TestCodexQueAbreENaoComeca(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	venceu := func() string {
		c.rel.vencer(c.n, func(d time.Duration) bool { return d == c.n.Tolerancia })
		return c.avisos()
	}
	_, aj, cmd, _ := c.abrir()
	if x := venceu(); strings.Count(x, "A1 abriu no Codex, mas não começou") != 1 || !strings.Contains(x, "olhar o terminal dele, ou c-close") {
		t.Fatal(x)
	}
	c.encerrar(c.r.WS, aj.ID)
	c.avisos()
	_, aj, cmd, _ = c.abrir()
	trans := filepath.Join(t.TempDir(), "rollout-2.jsonl")
	escrever(t, trans, "{}\n")
	c.hook(aj, cmd.Env, map[string]any{"hook_event_name": "SessionStart", "session_id": "s-2", "transcript_path": trans, "source": "startup"})
	if x := venceu(); strings.Contains(x, "não começou") {
		t.Fatal(x)
	}
}

func TestCodexParadoEOQueEleAindaNaoFaz(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	id, aj, cmd, _ := c.abrir()
	trans := filepath.Join(t.TempDir(), "rollout-1.jsonl")
	escrever(t, trans, "{}\n")
	corpo := func(ev string) map[string]any {
		return map[string]any{"hook_event_name": ev, "session_id": "s-1", "transcript_path": trans, "prompt": cmd.Args[len(cmd.Args)-1], "source": "startup"}
	}
	for _, ev := range []string{"SessionStart", "UserPromptSubmit", "Stop"} {
		c.hook(aj, cmd.Env, corpo(ev))
	}
	c.rel.vencer(c.n, func(d time.Duration) bool { return d == c.n.Tolerancia })
	c.n.fila.Wait()
	if x := c.avisos(); !strings.Contains(x, "parou sem entregar ("+motivoStop+"). Para ele seguir, "+falarComDono+", ou c-close") || strings.Contains(x, "c-continue") {
		t.Fatal(x)
	}
	recusa(t, c.orqS, "c-continue", map[string]any{"id": id}, "não usa o Claude Code: "+falarComDono+", ou c-close e delegue de novo")
	agente := map[string]any{"ws": c.r.WS, "agente": aj.ID}
	if cod, x := c.post("/api/agente/recomecar", agente); cod != 409 || !strings.Contains(x, "só o claude volta a uma conversa") {
		t.Fatal(cod, x)
	}
	c.espera(c.r.WS, aj.ID, "vivo")
	c.encerrar(c.r.WS, aj.ID)
	if cod, x := c.post("/api/ajudante/reabrir", agente); cod != 409 || !strings.Contains(x, "só o claude volta a uma conversa") {
		t.Fatal(cod, x)
	}
}

// O que mudou entre o c-delegate e a abertura: o aviso diz por quê.
func TestCodexQueDeixouDeServirNaFila(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	id, aj, _, _ := c.abrir()
	e := c.reg(c.r.WS)
	c.n.falhou(e, aj.ID, c.n.abertura(e, aj.ID), porRecusa+"x") // já abriu: não faz nada
	m, tk := regOk(e.reg.Missao(1))(t), regOk(e.reg.TaskPorCodigo(id))(t)
	partes := regOk(moldeDe(e.dir, "codex"))(t)
	for quer, muda := range map[string]func(){
		"a conta do ChatGPT tem créditos pagos, e o Codex os gasta sozinho depois do limite": func() {
			f := codexBom
			f.Limite = strings.Replace(limiteSemPago, "false", "true", 1)
			c.codex(f)
		},
		"Os ajudantes em Codex estão desligados no compasso": func() { c.config(`{"ajudante_codex":false}`) },
	} {
		muda()
		_, err := c.n.comandoAjudante(e, tk, c.n.aberturaDe(e, m, aj, t.TempDir()), partes, retomada{})
		if err == nil || !strings.Contains(regNaoAbriu(aj, motivoDeNaoAbrir(err)), "A1 não abriu: "+quer) {
			t.Fatal(err)
		}
		c.codex(codexBom)
		c.config(`{"ajudante_codex":true}`)
	}
}

// O servidor que sobe com o ajudante já vivo reconhece a chave e a marca dele, que não tem settings.json.
func TestCodexDepoisDeReiniciarOServidor(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	_, aj, _, _ := c.abrir()
	marca, chave := c.n.abertura(c.reg(c.r.WS), aj.ID).marca, c.chave(c.r.WS, fmt.Sprint(aj.ID))
	c.parar()
	b := novaBancada(t, c.n.Casa, c.projeto, nil)
	e := b.reg(c.r.WS)
	if v := b.n.abertura(e, aj.ID); v.marca != marca || !confere(chave, v.acesso.Resumo) {
		t.Fatalf("marca %q, quero %q; acesso %+v", v.marca, marca, v.acesso)
	}
	if _, _, err := e.lerParadaLimite(aj, time.Now()); err != nil { // ele não tem settings.json
		t.Fatal(err)
	}
}

func TestGuardaDoGit(t *testing.T) {
	entrada := func(cmd any) json.RawMessage { b, _ := json.Marshal(map[string]any{"command": cmd}); return b }
	for _, nega := range []any{"git commit -m x", "git push", "git  push origin main", "git.exe commit", `& "C:\Program Files\Git\cmd\git.exe" commit -m x`,
		"git -c user.name=x -c user.email=x@x commit --allow-empty", `git -c user.name="a b" commit`, `git -C "C:\a b" push`, "git --git-dir=.git --work-tree . commit",
		"git --git-dir .git push", "git --no-pager commit", "cd x; git commit", "cd x && git push", `cmd /c "git push"`, "bash -lc 'git commit -m x'",
		"GIT COMMIT", "git add -A\ngit commit -m x", "git commit-tree abc", "git push;", []string{"git", "commit"}, []string{"cmd", "/c", "git push"}} {
		if negarNoCodex(sinalHook{Ferramenta: "Bash", Entrada: entrada(nega)}) != negaGit {
			t.Error("deixou passar:", nega)
		}
	}
	for _, deixa := range []string{"git status", "git log --grep commit", "git show HEAD", "git stash push", "git diff -- commit.go", "git commit-graph write",
		"git log --oneline -- push.go", "git config commit.gpgsign", "echo oi", "legit commit", "git help; echo push", "git add ."} {
		if x := negarNoCodex(sinalHook{Ferramenta: "Bash", Entrada: entrada(deixa)}); x != "" {
			t.Error("negou:", deixa)
		}
	}
	// o texto de um arquivo e as ferramentas de MCP
	for _, f := range []string{"apply_patch", "mcp__compasso_dev__c_deliver"} {
		if negarNoCodex(sinalHook{Ferramenta: f, Entrada: entrada("+rode git commit -m x")}) != "" {
			t.Error("negou", f)
		}
	}
	if negarNoCodex(sinalHook{Ferramenta: "request_user_input_async", Entrada: entrada("")}) != negaPergunta || negarNoCodex(sinalHook{Ferramenta: "Bash"}) != negaSemLer {
		t.Error("deixou passar a pergunta ou o que não deu para ler")
	}
}

// Nega sem servidor nenhum, sem erro (com erro o Codex ignoraria a resposta), e só com letras que o PowerShell não troca.
func TestGuardaValeComOServidorFora(t *testing.T) {
	t.Setenv("COMPASSO_URL", "http://127.0.0.1:1")
	for _, x := range []struct{ entrada, motivo string }{
		{`{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"git push"}}`, negaGit}, {`lixo`, negaSemLer},
	} {
		var saida bytes.Buffer
		if err := hookDoCodex(strings.NewReader(x.entrada), &saida); err != nil {
			t.Fatal(err)
		}
		var r struct {
			HookSpecificOutput struct{ HookEventName, PermissionDecision, PermissionDecisionReason string }
		}
		if err := json.Unmarshal(saida.Bytes(), &r); err != nil {
			t.Fatal(err, saida.String())
		}
		h := r.HookSpecificOutput
		if h.HookEventName != "PreToolUse" || h.PermissionDecision != "deny" || h.PermissionDecisionReason != x.motivo ||
			strings.ContainsFunc(saida.String(), func(r rune) bool { return r > 0x7f }) {
			t.Fatal(saida.String())
		}
	}
	if err := hookDoCodex(strings.NewReader(`{"hook_event_name":"Stop"}`), os.Stderr); err == nil {
		t.Fatal("o servidor fora não deu erro")
	}
}
