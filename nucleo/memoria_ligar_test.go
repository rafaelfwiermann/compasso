package main

// A memória ligada aos agentes, com o ai-memory de mentira do memoria_test.go.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"
)

// bancadaMemoria: a bancada com o programa de mentira no lugar do ai-memory e a pasta do projeto difícil.
func bancadaMemoria(t *testing.T, ajustar func(*Nucleo)) *bancada {
	t.Helper()
	t.Setenv("MEMORIA_FALSA", "1")
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	casa, projeto := t.TempDir(), filepath.Join(t.TempDir(), "Aplicação da loja 文")
	if err := os.MkdirAll(projeto, 0o755); err != nil {
		t.Fatal(err)
	}
	exe, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	var n *Nucleo
	t.Cleanup(func() { // a bancada para como na recarga, que deixa a memória aberta
		if a, viva := n.mem.deixadaAberta(); viva {
			if p, err := os.FindProcess(a.PID); err == nil {
				_ = p.Kill()
				_, _ = p.Wait()
			}
		}
	})
	return novaBancada(t, casa, projeto, func(x *Nucleo) {
		n = x
		n.Exe = filepath.Join(casa, "programa", "nucleo.exe")
		n.EsperaMemoria = 30 * time.Second // nenhum teste depende de máquina livre
		n.mem = n.novaMemoria()
		escrever(t, n.mem.exe, string(exe))
		soma := sha256.Sum256(exe)
		n.mem.versao.SHA, n.mem.porta = hex.EncodeToString(soma[:]), portaLivre(t)
		if ajustar != nil {
			ajustar(n)
		}
	})
}

func (b *bancada) memoria(metodo, rota string) (s struct{ Modo, Motivo, Pasta string }) {
	b.t.Helper()
	req, _ := http.NewRequest(metodo, b.srv.URL+rota, nil)
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	corpo, _ := io.ReadAll(r.Body)
	if err := json.Unmarshal(corpo, &s); err != nil || r.StatusCode != 200 || strings.Contains(string(corpo), tokenFalso) {
		b.t.Fatal(r.StatusCode, string(corpo), err)
	}
	return s
}

// comandoDo: o que o abridor recebeu para o ajudante.
func (b *bancada) comandoDo(id int64) Comando {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.cmds[slices.IndexFunc(b.abs, func(a Abertura) bool { return a.Agente.ID == id })]
}

type settingsLidos struct {
	Hooks       map[string][]struct{ Hooks []map[string]any }
	Permissions struct{ Allow, Deny []string }
}

func TestMemoriaLigadaNosAgentes(t *testing.T) {
	b := bancadaMemoria(t, nil)
	r, orq := b.orq(pedidoOrq{Modelo: "opus"})
	id := b.delegar(orq, "Contar linhas")
	aj := b.ate(r.WS, id, "vivo")
	m, dirAj := b.n.mem, filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1")
	const projeto = "aplicacao-loja-dev"
	url := fmt.Sprintf("http://127.0.0.1:%d", m.vista.Load().porta)
	do := b.comandoDo(aj.ID)
	for _, x := range []struct {
		papel, dir string
		cmd        Comando
		skills     string
		ponte      string
		env        []string
	}{
		{"orquestrador", r.Dir, Comando(r.Comando), "ai-memory-durable-pages ai-memory-handoff ai-memory-learning-maintenance ai-memory-messaging ai-memory-retrieval",
			"", []string{"AI_MEMORY_LINEAGE=M1"}},
		{"ajudante", dirAj, do, "ai-memory-retrieval", " --profile core", nil},
	} {
		mcp, plugin := filepath.Join(x.dir, "memoria-mcp.json"), filepath.Join(m.dados, "plugins", m.versao.Versao, x.papel)
		// a memória vem na frente; dali em diante é o comando de sempre
		if !slices.Equal(x.cmd.Args[:5], []string{"--mcp-config", mcp, "--plugin-dir", plugin, "--session-id"}) {
			t.Fatalf("%s: %q", x.papel, x.cmd.Args)
		}
		if !slices.Equal(x.cmd.Env[4:], append([]string{"AI_MEMORY_HOME=" + filepath.Join(m.dados, "projetos", projeto)}, x.env...)) {
			t.Fatalf("%s: %q", x.papel, x.cmd.Env)
		}
		var cfg struct{ McpServers map[string]servidorMCP }
		if err := lerJSON(mcp, &cfg); err != nil || cfg.McpServers["ai-memory"].Command != m.exe || strings.Join(cfg.McpServers["ai-memory"].Args, " ") !=
			"--data-dir "+m.dados+" mcp-bridge --no-session-id --server-url "+url+x.ponte {
			t.Fatal(x.papel, err, cfg)
		}
		es, err := os.ReadDir(filepath.Join(plugin, "skills"))
		var tem []string
		for _, e := range es {
			tem = append(tem, e.Name())
		}
		if err != nil || strings.Join(tem, " ") != x.skills {
			t.Fatal(x.papel, err, tem)
		}
		var s settingsLidos
		if err := lerJSON(filepath.Join(x.dir, "settings.json"), &s); err != nil {
			t.Fatal(err)
		}
		escreve := memoriaMCP + "write_page"
		if !slices.Contains(s.Permissions.Allow, memoriaMCP+"query") || slices.Contains(s.Permissions.Allow, escreve) != (x.papel == "orquestrador") ||
			slices.Contains(s.Permissions.Deny, escreve) != (x.papel == "ajudante") || slices.Contains(s.Permissions.Deny, "ListAgents") != (x.papel == "ajudante") {
			t.Fatalf("%s: %+v", x.papel, s.Permissions)
		}
		for _, f := range []string{"handoff_accept", "message_pop"} { // o recado se gasta: o ajudante não pode pegá-lo
			if slices.Contains(s.Permissions.Deny, memoriaMCP+f) != (x.papel == "ajudante") || slices.Contains(s.Permissions.Allow, memoriaMCP+f) != (x.papel == "orquestrador") {
				t.Fatalf("%s: %s: %+v", x.papel, f, s.Permissions)
			}
		}
		// os hooks da memória: só no orquestrador, e nenhum de ferramenta
		tem = nil
		for ev, gs := range s.Hooks {
			for _, g := range gs {
				for _, h := range g.Hooks {
					if h["command"] != m.exe {
						continue
					}
					args := strings.Fields(strings.TrimPrefix(fmt.Sprint(h["args"]), "[--data-dir "+m.dados+" hook --event "))
					tem = append(tem, fmt.Sprint(ev, "=", args[0], " async=", h["async"] == true))
					if strings.Join(args[1:], " ") != "--agent claude-code --server-url "+url+"]" {
						t.Fatalf("%s: %+v", ev, h)
					}
				}
			}
		}
		slices.Sort(tem)
		var quer []string
		if x.papel == "orquestrador" {
			quer = []string{"Interrupt=stop async=true", "PreCompact=pre-compact async=true", "SessionStart=session-start async=false", "Stop=stop async=true",
				"StopFailure=stop async=true", "SubagentStart=subagent-start async=true", "SubagentStop=subagent-stop async=true", "UserPromptSubmit=user-prompt-submit async=false"}
		}
		if !slices.Equal(tem, quer) {
			t.Fatalf("%s: %q", x.papel, tem)
		}
		for _, arq := range []string{"settings.json", "memoria-mcp.json"} {
			if strings.Contains(conteudo(t, filepath.Join(x.dir, arq)), tokenFalso) {
				t.Fatal("token em", arq)
			}
		}
	}
	if md := conteudo(t, filepath.Join(r.Dir, "prompt.md")); !strings.Contains(md, "`workspace=\"default\"` e `project=\""+projeto+"\"`") {
		t.Fatal(md)
	}
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(aj.ID)), "c-my-task", nil, `project="`+projeto+`"`)

	// o /clear encerra a conversa velha; o fim do processo, a atual. O ajudante não tem conversa gravada
	avisos := func() string {
		x, _ := os.ReadFile(filepath.Join(m.dados, "avisos.txt"))
		return string(x)
	}
	trans := b.sessao(r.WS, r.Agente, "s-1", "startup")
	if cod, corpo := b.post(fmt.Sprintf("/interno/sessao?ws=%s&agente=%d", r.WS, r.Agente),
		map[string]string{"hook_event_name": "SessionEnd", "session_id": "s-1", "transcript_path": trans, "reason": "clear"}); cod != http.StatusNoContent {
		t.Fatal(cod, corpo)
	}
	aviso := func(sessao string) string {
		p, _ := json.Marshal(map[string]string{"cwd": b.projeto, "hook_event_name": "SessionEnd", "reason": "other", "session_id": sessao})
		return "session-end " + projeto + " " + string(p) + "\n"
	}
	ate(t, "avisar o /clear", func() bool { return avisos() == aviso("s-1") })
	b.sessao(r.WS, r.Agente, "s-2", "clear")
	b.sessao(r.WS, aj.ID, "aj-1", "startup")
	b.encerrar(r.WS, aj.ID)
	b.encerrar(r.WS, r.Agente)
	ate(t, "avisar o fim", func() bool { return avisos() == aviso("s-1")+aviso("s-2") })

	// o app espera o aviso antes de fechar
	b.app()
	r, _ = b.orq(pedidoOrq{Terminal: "app"})
	b.sessao(r.WS, r.Agente, "s-2", "resume")
	if cod, corpo := b.post("/interno/encerrar", nil); cod != 200 || strings.Count(avisos(), aviso("s-2")) != 2 {
		t.Fatal(cod, corpo, avisos())
	}
}

// Sem a memória do compasso, o comando é o de sempre, o agente abre no prazo e os textos não a citam.
func TestMemoriaForaDoComando(t *testing.T) {
	for nome, c := range map[string]struct {
		ajustar  func(*testing.T, *Nucleo)
		modo     string
		noMotivo string
	}{
		"do dono": {func(t *testing.T, n *Nucleo) {
			escrever(t, filepath.Join(n.Casa, ".claude", "settings.json"), `{"enabledPlugins":{"ai-memory@ai-memory":true}}`)
		}, "do_dono", "plugin"},
		"do dono, com a do compasso desligada": {func(t *testing.T, n *Nucleo) {
			escrever(t, filepath.Join(n.Casa, ".claude", "settings.json"), `{"enabledPlugins":{"ai-memory@ai-memory":true}}`)
			escrever(t, n.arqConfig(), `{"memoria_ligada":false}`)
		}, "do_dono", "plugin"},
		"desligada": {func(t *testing.T, n *Nucleo) { escrever(t, n.arqConfig(), `{"memoria_ligada":false}`) }, "desligada", ""},
		"sem exe": {func(t *testing.T, n *Nucleo) {
			if err := os.Remove(n.mem.exe); err != nil {
				t.Fatal(err)
			}
		}, "parada", "falta o programa"},
		"sha errado": {func(_ *testing.T, n *Nucleo) { n.mem.versao.SHA = strings.Repeat("0", 64) }, "parada", "sha256 diferente"},
		"caida":      {func(t *testing.T, n *Nucleo) { escrever(t, filepath.Join(n.mem.dados, "cai"), "") }, "parada", "fechou sozinha"},
		"lenta": {func(t *testing.T, n *Nucleo) {
			escrever(t, filepath.Join(n.mem.dados, "mudo"), "")
			n.EsperaMemoria = 300 * time.Millisecond
		}, "parada", "abrindo"},
	} {
		t.Run(nome, func(t *testing.T) {
			b := bancadaMemoria(t, func(n *Nucleo) { c.ajustar(t, n) })
			r, orq := b.orq(pedidoOrq{})
			id := b.delegar(orq, "Contar linhas")
			aj := b.ate(r.WS, id, "vivo")
			dirAj := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1")
			quem := func(a int64) []string {
				return []string{"COMPASSO_URL=" + b.n.url(), "COMPASSO_WS=" + r.WS, fmt.Sprintf("COMPASSO_AGENTE=%d", a), semTelaCheia}
			}
			co, ca := Comando(r.Comando), b.comandoDo(aj.ID)
			querO := []string{"--session-id", co.Args[1], "--settings", filepath.Join(r.Dir, "settings.json"), "--dangerously-skip-permissions",
				"--plugin-dir", filepath.Join(b.n.Casa, ".compasso", "dev", "plugin"), "-n", r.SessaoNome, "--append-system-prompt-file", filepath.Join(r.Dir, "prompt.md"),
				"Voce e o O1 da missao M1. Chame c-status e diga ao dono, em poucas linhas, onde a missao esta. Depois espere."}
			querA := []string{"--session-id", ca.Args[1], "--settings", filepath.Join(dirAj, "settings.json"), "--model", "haiku", "--effort", "low",
				"--dangerously-skip-permissions", "-n", aj.SessaoNome, "Voce e o A1, ajudante da missao M1 no compasso (task " + id +
					"). Chame a ferramenta c-my-task do MCP compasso-dev e siga o que ela devolver. Ao terminar, chame c-deliver.", "--disallowedTools", negadasClaude}
			if !slices.Equal(co.Args, querO) || !slices.Equal(co.Env, quem(r.Agente)) {
				t.Fatalf("orquestrador: %q %q", co.Args, co.Env)
			}
			if !slices.Equal(ca.Args, querA) || !slices.Equal(ca.Env, quem(aj.ID)) {
				t.Fatalf("ajudante: %q %q", ca.Args, ca.Env)
			}
			for _, d := range []string{r.Dir, dirAj} {
				if _, err := os.Stat(filepath.Join(d, "memoria-mcp.json")); err == nil || strings.Contains(conteudo(t, filepath.Join(d, "settings.json")), "ai-memory") {
					t.Fatal("sobrou memória em", d)
				}
			}
			md := conteudo(t, filepath.Join(r.Dir, "prompt.md"))
			if strings.Contains(md, "memory_") != (c.modo == "do_dono") || strings.Contains(md, `workspace="default"`) {
				t.Fatal(md)
			}
			if txt := deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(aj.ID)), "c-my-task", nil, "# "+id); strings.Contains(txt, "memory_") {
				t.Fatal(txt)
			}
			if s := b.memoria("GET", "/api/memoria?ws="+r.WS); s.Modo != c.modo || !strings.Contains(s.Motivo, c.noMotivo) || (s.Pasta == "") != (c.modo == "do_dono") {
				t.Fatalf("%+v", s)
			}
		})
	}
}

// Quem já tinha a pasta das skills de um compasso anterior, com menos skills, ganha as que faltam.
func TestMemoriaCompletaAsSkills(t *testing.T) {
	c := novaCenaMemoria(t)
	dir, err := c.m.plugin(context.Background(), "orquestrador")
	if err != nil {
		t.Fatal(err)
	}
	nova := filepath.Join(dir, "skills", "ai-memory-handoff")
	if err := os.RemoveAll(nova); err != nil {
		t.Fatal(err)
	}
	if _, err := c.m.plugin(context.Background(), "orquestrador"); err != nil {
		t.Fatal(err)
	}
	conteudo(t, filepath.Join(nova, "SKILL.md"))
}

func TestMemoriaTextos(t *testing.T) {
	for modo, quer := range map[string][5]bool{ // cita a memória, cita o projeto, manda para o plano, ensina o recado, proíbe mexer nele
		"nossa": {true, true, false, true, false}, "do_dono": {true, false, false, false, true}, "desligada": {2: true}, "parada": {2: true},
	} {
		p := textoOrq(`C:\x\nucleo.exe`, false, false, false, modo, "loja-dev")
		tem := [5]bool{strings.Contains(p, "ai-memory") && strings.Contains(p, "`memory_query`") && strings.Contains(p, "Nunca grave senha"),
			strings.Contains(p, `project="loja-dev"`), strings.Contains(p, "escreva no plano da frente e diga ao dono"),
			strings.Contains(p, "`memory_handoff_accept`"), strings.Contains(p, "Não aceite nem cancele o handoff")}
		if tem != quer || strings.Contains(p, "{{") || strings.Contains(p, "\n\n\n") || strings.Contains(p, "memory") != quer[0] {
			t.Errorf("%s: %v\n%s", modo, tem, p)
		}
	}
	if strings.Contains(planejarMD, "memory") { // é um arquivo só para todos os projetos: quem fala dela é o prompt
		t.Error("a skill planejar cita a memória")
	}
}

func TestMemoriaConfiguracaoETela(t *testing.T) {
	b := bancadaMemoria(t, nil)
	if s := b.memoria("GET", "/api/memoria"); s.Modo != "parada" || !strings.Contains(s.Motivo, "ainda não foi aberta") || s.Pasta != b.n.mem.dados {
		t.Fatalf("%+v", s)
	}
	r, _ := b.orq(pedidoOrq{})
	rota := "/api/memoria?ws=" + r.WS
	pid := func() int {
		a, viva := b.n.mem.deixadaAberta()
		if !viva {
			t.Fatal("a memória não está aberta")
		}
		return a.PID
	}
	um := pid()
	if s := b.memoria("GET", rota); s.Modo != "nossa" || s.Motivo != "" {
		t.Fatalf("%+v", s)
	}
	b.memoria("POST", "/api/memoria/tentar?ws="+r.WS) // funcionando, o botão não mexe nela
	if pid() != um {
		t.Fatal("trocou a memória que funcionava")
	}

	// viva e muda: o botão a troca
	mudo := filepath.Join(b.n.mem.dados, "mudo")
	escrever(t, mudo, "")
	if s := b.memoria("GET", rota); s.Modo != "parada" {
		t.Fatalf("%+v", s)
	}
	b.n.EsperaMemoria = 100 * time.Millisecond
	if s := b.memoria("POST", "/api/memoria/tentar?ws="+r.WS); s.Modo != "parada" {
		t.Fatalf("%+v", s)
	}
	b.n.EsperaMemoria = 30 * time.Second
	if err := os.Remove(mudo); err != nil {
		t.Fatal(err)
	}
	ate(t, "voltar", func() bool { return b.memoria("GET", rota).Modo == "nossa" })
	dois := pid()
	if dois == um || inicioProc(um) != 0 {
		t.Fatal("a muda ficou:", um, dois)
	}

	// desligar fecha, e nada a reabre; ligar abre na hora
	b.mudar(`{"memoria_ligada":false}`)
	ate(t, "fechar", func() bool { return inicioProc(dois) == 0 })
	if s := b.memoria("POST", "/api/memoria/tentar?ws="+r.WS); s.Modo != "desligada" {
		t.Fatalf("%+v", s)
	}
	b.mudar(`{"memoria_ligada":true}`)
	ate(t, "abrir de novo", func() bool { return b.memoria("GET", rota).Modo == "nossa" })
	tres := pid()

	// recarga: a memória segue, e o servidor novo cuida dela; ao sair de verdade, fecha
	b.parar()
	if inicioProc(tres) == 0 {
		t.Fatal("a recarga fechou a memória")
	}
	novo := NovoNucleo()
	novo.Casa, novo.Exe, novo.Medir, novo.Leitura = b.n.Casa, b.n.Exe, folgada, time.Hour
	novo.mem = novo.novaMemoria()
	novo.mem.versao = b.n.mem.versao
	if err := novo.Iniciar(func() {}); err != nil {
		t.Fatal(err)
	}
	ate(t, "readotar", func() bool { return novo.mem.Estado(b.projeto).Modo == "nossa" })
	if x, _ := novo.mem.deixadaAberta(); x.PID != tres {
		t.Fatal("abriu outra:", x.PID, tres)
	}
	novo.Parar("ocioso")
	if inicioProc(tres) != 0 {
		t.Fatal("a memória ficou aberta depois do servidor")
	}
}

// O servidor caiu com a memória aberta e o dono a desligou nesse meio tempo: o próximo a fecha.
func TestMemoriaDesligadaFechaAQueSobrou(t *testing.T) {
	b := bancadaMemoria(t, nil)
	b.orq(pedidoOrq{})
	a, viva := b.n.mem.deixadaAberta()
	if !viva {
		t.Fatal("não abriu")
	}
	b.parar()
	escrever(t, b.n.arqConfig(), `{"memoria_ligada":false}`)
	novo := NovoNucleo()
	novo.Casa, novo.Exe, novo.Medir, novo.Leitura = b.n.Casa, b.n.Exe, folgada, time.Hour
	if err := novo.Iniciar(func() {}); err != nil {
		t.Fatal(err)
	}
	defer novo.Parar("ocioso")
	ate(t, "fechar a que sobrou", func() bool { return inicioProc(a.PID) == 0 })
}

// O nome curto é também o do projeto na memória: tirado da lista, continua sendo dele.
func TestMemoriaNaoPassaParaOutraPasta(t *testing.T) {
	b := bancadaMemoria(t, nil)
	raiz := t.TempDir()
	pasta := func(onde string) string {
		p := filepath.Join(raiz, onde, "loja")
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
		return p
	}
	// memoria: onde fica a do orquestrador que abre na pasta; no fim, o projeto sai da lista
	memoria := func(p string, lugar int64) string {
		t.Helper()
		r, _ := b.orqEm(p, lugar)
		i := slices.IndexFunc(r.Comando.Env, func(v string) bool { return strings.HasPrefix(v, "AI_MEMORY_HOME=") })
		if i < 0 {
			t.Fatalf("abriu sem a memória: %q", r.Comando.Env)
		}
		b.pede("fechar", pedidoProjeto{WS: r.WS}, 200, `"encerrados":1`)
		b.pede("esquecer", pedidoProjeto{WS: r.WS}, 200, r.WS)
		return r.Comando.Env[i]
	}
	um, dois := pasta("um"), pasta("dois")
	primeira := memoria(um, 1)
	if !strings.HasSuffix(primeira, `\loja-dev`) {
		t.Fatal(primeira)
	}
	segunda := memoria(dois, 2)
	if segunda == primeira {
		t.Fatalf("a outra pasta pegou a memória da primeira: %s", segunda)
	}
	// de volta à lista, cada uma com a sua
	if v := memoria(um, 3); v != primeira {
		t.Fatalf("a primeira voltou com %s", v)
	}
	if v := memoria(dois, 4); v != segunda {
		t.Fatalf("a segunda voltou com %s", v)
	}
}

// Sem conseguir ler o settings.json de um agente aberto, não se sabe se ele usa a memória: apagar e restaurar esperam.
func TestMemoriaNaDuvidaNaoTroca(t *testing.T) {
	b := bancadaMemoria(t, nil)
	r, _ := b.orq(pedidoOrq{})
	pedir := func(rota string, corpo map[string]any, trecho string) {
		t.Helper()
		if cod, txt, _ := b.dadosMemoria("/api/memoria/"+rota, corpo); cod != 409 || !strings.Contains(txt, trecho) {
			t.Fatal(rota, cod, txt)
		}
	}
	tudo := map[string]any{"tudo": true, "confirma": confirmaTudo}
	(&cenaMemoria{t: t, n: b.n, m: b.n.mem}).linha("x") // sem nada guardado não há cópia
	if err := b.n.mem.Copiar(false); err != nil {
		t.Fatal(err)
	}
	copia := regOk(b.n.mem.listarCopias())(t)[0].Nome
	nome := regOk(syscall.UTF16PtrFromString(filepath.Join(r.Dir, "settings.json")))(t)
	preso := regOk(syscall.CreateFile(nome, syscall.GENERIC_READ, 0, nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0))(t)
	const duvida = "não consegui ver se "
	pedir("apagar", tudo, duvida+r.SessaoNome)
	pedir("restaurar", map[string]any{"copia": copia, "confirma": copia}, duvida+r.SessaoNome)
	if err := syscall.CloseHandle(preso); err != nil {
		t.Fatal(err)
	}
	if ls := strings.Join(regOk(lerLog(b.projeto, "", true, 0))(t), "\n"); !strings.Contains(ls, `"acao":"usa_a_memoria"`) {
		t.Fatal(ls)
	}
	pedir("apagar", tudo, "feche antes")
	if !existe(b.n.mem.banco()) {
		t.Fatal("mexeu na memória")
	}
}
