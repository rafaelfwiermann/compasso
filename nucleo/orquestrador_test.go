package main

// Abrir e reabrir o orquestrador.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// O orquestrador encerrado volta como ele mesmo: --resume com todas as opções, calado se não há o que tratar.
func TestReabrirOrquestrador(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{Modelo: "opus", Effort: "high"})
	trans := b.sessao(r.WS, r.Agente, "s-1", "startup")
	b.encerrar(r.WS, r.Agente)

	r2, orq := b.orq(pedidoOrq{})
	quer := []string{"--resume", "s-1", "--settings", filepath.Join(r.Dir, "settings.json"), "--system-prompt-snapshot", "off", "--dangerously-skip-permissions",
		"--plugin-dir", filepath.Join(b.n.Casa, ".compasso", "dev", "plugin"), "-n", r.SessaoNome, "--append-system-prompt-file", filepath.Join(r.Dir, "prompt.md"), "--model", "opus", "--effort", "high"}
	if r2.Agente != r.Agente || r2.Codigo != "O1" || r2.Dir != r.Dir || !slices.Equal(r2.Comando.Args, quer) {
		t.Fatalf("reaberto: %+v", r2)
	}
	// sem pergunta não há Stop: quem espera os avisos é o SessionStart, e o aviso chega
	var st struct {
		Hooks map[string][]struct{ Hooks []hookComando }
	}
	if err := lerJSON(quer[3], &st); err != nil || len(st.Hooks["Stop"]) != 1 || len(st.Hooks["SessionStart"]) != 2 ||
		!slices.Contains(st.Hooks["SessionStart"][1].Hooks[0].Args, "aguardar") {
		t.Fatalf("settings.json calado: %v %+v", err, st)
	}
	if md := conteudo(t, filepath.Join(r.Dir, "prompt.md")); !strings.Contains(md, "Esta conversa foi reaberta") || strings.Contains(md, "Conversas anteriores") {
		t.Fatal(md)
	}
	if a := b.arvore(r.WS).Missoes[0].Agentes[0]; !a.Reaberto || a.Anterior {
		t.Fatalf("árvore: %+v", a)
	}
	b.sessao(r.WS, r.Agente, "s-1", "compact")
	if a := b.arvore(r.WS).Missoes[0].Agentes[0]; !a.Reaberto {
		t.Fatal("o /compact não desfaz o reaberto")
	}

	// com ajudante vivo, volta com pergunta e com o Stop de sempre
	aj := b.delegar(orq, "Seguir")
	b.ate(r.WS, aj, "vivo")
	b.encerrar(r.WS, r.Agente)
	r3, _ := b.orq(pedidoOrq{})
	if x := r3.Comando.Args[len(r3.Comando.Args)-1]; !strings.Contains(x, "foi reaberta") {
		t.Fatalf("com ajudante vivo: %q", r3.Comando.Args)
	}
	st.Hooks = nil
	if err := lerJSON(quer[3], &st); err != nil || len(st.Hooks["SessionStart"]) != 1 {
		t.Fatalf("settings.json com pergunta: %v %+v", err, st)
	}

	// do_zero: o mesmo agente, conversa nova, e a antiga fica só como histórico
	b.encerrar(r.WS, r.Agente)
	r4, _ := b.orq(pedidoOrq{DoZero: true})
	linha := strings.Join(r4.Comando.Args, " ")
	if r4.Agente != r.Agente || r4.Comando.Args[0] != "--session-id" || r4.Comando.Args[1] == "s-1" || strings.Contains(linha, "snapshot") ||
		!strings.Contains(linha, "Voce e o O1") || !strings.Contains(linha, "--model opus --effort high") {
		t.Fatalf("do zero: %+v", r4)
	}
	if md := conteudo(t, filepath.Join(r.Dir, "prompt.md")); !strings.Contains(md, "Conversas anteriores") || !strings.Contains(md, "s-1.jsonl") {
		t.Fatal(md)
	}
	b.sessao(r.WS, r.Agente, "s-2", "startup")
	b.encerrar(r.WS, r.Agente)

	// transcrição apagada: a cópia volta ao lugar; sem cópia, recusa e o orquestrador fica como estava
	trans = strings.Replace(trans, "s-1", "s-2", 1)
	copia := filepath.Join(r.Dir, "sessoes", "s-2.jsonl")
	if err := os.Remove(trans); err != nil {
		t.Fatal(err)
	}
	if r5, _ := b.orq(pedidoOrq{}); r5.Comando.Args[1] != "s-2" || conteudo(t, trans) != "conversa s-2\n" {
		t.Fatalf("cópia devolvida: %+v", r5)
	}
	b.encerrar(r.WS, r.Agente)
	if err := errors.Join(os.Remove(trans), os.Remove(copia)); err != nil {
		t.Fatal(err)
	}
	if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto}); cod != 409 || !strings.Contains(corpo, "a conversa do O1 não existe mais") ||
		!strings.Contains(corpo, "-do-zero") || strings.Contains(corpo, "transição") {
		t.Fatal(cod, corpo)
	}
	b.espera(r.WS, r.Agente, "encerrado")
	// o app de hoje ainda manda "retomar"
	if cod, corpo := b.post("/api/orquestrador", map[string]any{"projeto": b.projeto, "retomar": true, "do_zero": true}); cod != 200 {
		t.Fatal(cod, corpo)
	}
}

// Duas missões vivas: cada aviso no seu orquestrador; sem nome, abre a última usada, mesmo que ainda esteja abrindo.
func TestDuasMissoes(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r1, o1 := b.orq(pedidoOrq{Missao: "Uma"})
	b.sessao(r1.WS, r1.Agente, "m1", "startup")
	r2, o2 := b.orq(pedidoOrq{Missao: "Duas"})
	b.sessao(r2.WS, r2.Agente, "m2", "startup")
	if r1.Missao != 1 || r2.Missao != 2 || r2.Codigo != "O1" {
		t.Fatalf("%+v %+v", r1, r2)
	}
	t1, t2 := b.delegar(o1, "Da uma"), b.delegar(o2, "Da duas")
	a1, a2 := b.ate(r1.WS, t1, "vivo"), b.ate(r1.WS, t2, "vivo")
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a2.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "fim da duas"}, "Entregue")
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a1.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "fim da uma"}, "Entregue")
	if x, y := b.aviso(r1.WS, r1.Agente), b.aviso(r2.WS, r2.Agente); !strings.Contains(x, "fim da uma") || strings.Contains(x, "duas") ||
		!strings.Contains(y, "fim da duas") || strings.Contains(y, "uma") {
		t.Fatalf("avisos trocados:\n%s\n%s", x, y)
	}
	b.encerrar(r1.WS, r1.Agente)
	b.encerrar(r2.WS, r2.Agente)

	sem := func() (r respostaOrq, cod int, corpo string) {
		cod, corpo = b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto})
		_ = json.Unmarshal([]byte(corpo), &r)
		return r, cod, corpo
	}
	time.Sleep(5 * time.Millisecond) // a hora da sessão é gravada em milissegundos
	if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto, Missao: "M1"}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if _, cod, corpo := sem(); cod != 409 || !strings.Contains(corpo, "a M1 já tem O1 vivo") { // abrindo, sem olá
		t.Fatal("a última usada é a M1, ainda abrindo:", cod, corpo)
	}
	if cod, corpo := b.ola(r1.WS, r1.Agente, b.processo(r1.Agente)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	b.encerrar(r1.WS, r1.Agente)
	if r, cod, corpo := sem(); cod != 200 || r.Missao != 1 {
		t.Fatal("a última usada é a M1:", cod, corpo)
	}
}

// Banco de antes da reabertura, com dois orquestradores na M1 e horas em segundos: o O1 é histórico, o O2 reabre.
func TestBancoAnteriorDoisOrquestradores(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	trans := filepath.Join(casa, ".claude", "projects", "p", "s-2.jsonl")
	escrever(t, trans, "conversa\n")
	reg, err := abrirRegistro(filepath.Join(projeto, ".compasso", "dev", "compasso.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := reg.db.Exec(`INSERT INTO missao (id, num, nome, criada_em) VALUES (1, 1, 'Primeira missão', '2026-12-20T09:00:00-03:00');
		INSERT INTO agente (id, missao_id, papel, num, sessao_nome, terminal, cli, estado, motivo_fim, criado_em, vivo_em, fim_em) VALUES
			(1, 1, 'orquestrador', 1, 'orq-p-dev-M1-O1', 'app', 'claude', 'encerrado', 'app', '2026-12-20T09:00:00-03:00', '2026-12-20T09:00:02-03:00', '2026-12-20T18:00:00-03:00'),
			(2, 1, 'orquestrador', 2, 'orq-p-dev-M1-O2', 'app', 'claude', 'encerrado', 'app', '2026-12-21T09:00:00-03:00', '2026-12-21T09:00:02-03:00', '2026-12-21T18:00:00-03:00');
		INSERT INTO sessao (agente_id, session_id, origem, transcricao, aberta_em) VALUES
			(1, 's-1', 'startup', 'C:\nao\existe\s-1.jsonl', '2026-12-20T09:00:00-03:00'), (2, 's-2', 'startup', ?, '2026-12-21T09:00:00-03:00');`, trans); err != nil {
		t.Fatal(err)
	}
	if err := reg.Fechar(); err != nil {
		t.Fatal(err)
	}

	b := novaBancada(t, casa, projeto, nil)
	e, err := b.n.espaco(projeto)
	if err != nil {
		t.Fatal(err)
	}
	if as := b.arvore(e.ID).Missoes[0].Agentes; len(as) != 2 || !as[0].Anterior || as[1].Anterior || as[0].Reaberto || as[1].Reaberto {
		t.Fatalf("%+v", as)
	}
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": e.ID, "agente": 1}); cod != 409 ||
		!strings.Contains(corpo, "O1 é um orquestrador anterior da M1 e não reabre; o atual é o O2") {
		t.Fatal(cod, corpo)
	}
	if r, _ := b.orq(pedidoOrq{Terminal: "app"}); r.Codigo != "O2" || r.Comando.Args[1] != "s-2" {
		t.Fatalf("%+v", r)
	}
	if as := b.arvore(e.ID).Missoes[0].Agentes; len(as) != 2 || !as[1].Reaberto {
		t.Fatalf("%+v", as)
	}
}

// Missão nova com objetivo: o orquestrador começa sozinho; sem objetivo, só diz onde está.
func TestOrquestradorComecaPeloObjetivo(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	ultimo := func(p pedidoOrq) string {
		r, _ := b.orq(p)
		return r.Comando.Args[len(r.Comando.Args)-1]
	}
	if x := ultimo(pedidoOrq{Missao: "Login", Objetivo: "Arrumar o login"}); !strings.Contains(x, "comece a atender o Objetivo") {
		t.Fatalf("com objetivo: %q", x)
	}
	if x := ultimo(pedidoOrq{Missao: "Vazia"}); !strings.Contains(x, "Depois espere") {
		t.Fatalf("sem objetivo: %q", x)
	}
}

// A última usada não é a de número maior nem só a aberta por último: task pedida e fala do dono também são uso. O que os
// ajudantes fazem sozinhos não conta, e a arquivada fica de fora.
func TestUltimaUsada(t *testing.T) {
	const antes, depois = "2026-12-20T09:00:00-03:00", "2026-12-20T18:00:00-03:00"
	for nome, c := range map[string]struct {
		sql  string
		quer int
	}{
		"sem mais nada, a aberta por último": {"", 2},
		"reaberta depois":                    {"UPDATE sessao SET aberta_em = '" + depois + "' WHERE agente_id = 1", 1},
		"task pedida depois": {`INSERT INTO task (num, codigo, missao_id, pedido, estado, criada_em, atualizada_em)
			VALUES (1, '001-x', 1, 'x', 'delegada', '` + depois + "', '" + depois + "')", 1},
		"task antiga entregue depois": {`INSERT INTO task (num, codigo, missao_id, pedido, estado, criada_em, atualizada_em)
			VALUES (1, '001-x', 1, 'x', 'done', '` + antes + "', '" + depois + "')", 2},
		"o dono falou depois": {`INSERT INTO pergunta (missao_id, num, texto, criada_em, dono_falou_em)
			VALUES (1, 1, 'x', '` + antes + "', '" + depois + "')", 1},
		"a mais nova arquivada": {"UPDATE missao SET estado = 'arquivada' WHERE id = 2", 1},
		"todas arquivadas":      {"UPDATE missao SET estado = 'arquivada'", 0},
	} {
		t.Run(nome, func(t *testing.T) {
			reg, err := abrirRegistro(filepath.Join(t.TempDir(), "compasso.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer reg.Fechar()
			if _, err := reg.db.Exec(`INSERT INTO missao (id, num, nome, criada_em) VALUES (1, 1, 'Uma', '` + antes + `'), (2, 2, 'Duas', '` + antes + `');
				INSERT INTO agente (id, missao_id, papel, num, sessao_nome, terminal, estado, criado_em) VALUES
					(1, 1, 'orquestrador', 1, 'o-1', 'app', 'encerrado', '` + antes + `'), (2, 2, 'orquestrador', 1, 'o-2', 'app', 'encerrado', '` + antes + `');
				INSERT INTO sessao (agente_id, session_id, origem, transcricao, aberta_em) VALUES
					(1, 's-1', 'startup', 'x', '` + antes + `'), (2, 's-2', 'startup', 'x', '2026-12-20T12:00:00-03:00');` + c.sql); err != nil {
				t.Fatal(err)
			}
			ms, err := reg.Missoes()
			if err != nil {
				t.Fatal(err)
			}
			if m, err := (&espaco{reg: reg}).ultimaUsada(ms); err != nil || m.Num != c.quer {
				t.Fatalf("deu M%d, queria M%d (%v)", m.Num, c.quer, err)
			}
		})
	}
}

// O c-status e a abertura do orquestrador passam por aqui: com o dobro de tasks e ajudantes o trabalho dobra, e não quadruplica.
func TestTarefasNaoCrescemAoQuadrado(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	e := b.reg(r.WS)
	o := regOk(e.reg.Agente(r.Agente))(t)
	mede := func(quantas int) float64 {
		t.Helper()
		for range quantas {
			tk, a := regAjudante(t, e.reg, o)
			regOk(e.reg.PedirFechar(a.ID))(t)
			if _, err := e.reg.db.Exec("UPDATE task SET estado = 'done' WHERE id = ?", tk.ID); err != nil {
				t.Fatal(err)
			}
		}
		ts, as := regOk(e.reg.Tasks(o.MissaoID))(t), regOk(e.reg.Agentes(o.MissaoID))(t)
		return testing.AllocsPerRun(3, func() {
			if _, feitas, _ := e.tarefas(RegMissao{ID: o.MissaoID, Num: 1}, ts, as, false); feitas != len(ts) {
				t.Error(feitas)
			}
		})
	}
	um, dois := mede(30), mede(30)
	if dois > 2.5*um {
		t.Fatalf("de 30 para 60 tasks, as alocações foram de %.0f para %.0f", um, dois)
	}
}

// A árvore e o missao.md leem as entregas da missão de uma vez, e mostram a última de cada task.
func TestUltimaEntregaDeCadaTask(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	e := b.reg(r.WS)
	o := regOk(e.reg.Agente(r.Agente))(t)
	m := regOk(e.reg.Missao(o.MissaoID))(t)
	const quantas = 40
	for range quantas {
		_, a := regAjudante(t, e.reg, o)
		regOk(e.reg.Ola(a.ID, 1, 1))(t)
		regOk(e.reg.Entregar(a.ID, "blocked", "a primeira"))(t)
		regOk(e.reg.Entregar(a.ID, "done", "a segunda"))(t)
		regOk(e.reg.Encerrar(a.ID, "saiu", nil))(t)
	}
	regOk(e.reg.CriarTask(m.ID, o.ID, "sem entrega"))(t)
	ts := regOk(b.n.arvore(e))(t).Missoes[0].Tasks
	if x := ts[0]; len(ts) != quantas+1 || x.Resumo != "a segunda" || x.EntregueEm == "" || ts[quantas].EntregueEm != "" {
		t.Fatalf("%+v ... %+v", x, ts[quantas])
	}
	if err := e.gravarMissaoMD(m.ID); err != nil {
		t.Fatal(err)
	}
	if md := conteudo(t, filepath.Join(e.dirMissao(m), "missao.md")); strings.Count(md, "entrega-2.md") != quantas || strings.Contains(md, "entrega-1.md") {
		t.Fatal(md)
	}
	e.reg.Soltar()
	for nome, le := range map[string]func() error{
		"árvore":    func() error { _, err := b.n.arvore(e); return err },
		"missao.md": func() error { return e.gravarMissaoMD(m.ID) },
	} {
		antes := e.reg.db.Stats().MaxIdleClosed // solto, é uma conexão fechada por consulta
		if err := le(); err != nil {
			t.Fatal(nome, err)
		}
		if n := e.reg.db.Stats().MaxIdleClosed - antes; n == 0 || n >= quantas {
			t.Errorf("%s: %d consultas para %d tasks: voltou a consulta por task?", nome, n, quantas)
		}
	}
}

// O ajudante da task é o que está de pé, mesmo sendo um antigo que o dono reabriu; sem nenhum, o último.
func TestAjudanteDaTaskNoStatus(t *testing.T) {
	r, _, o := regTeste(t)
	tk, a1 := regAjudante(t, r, o)
	regOk(r.PedirFechar(a1.ID))(t)
	a2 := regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t)
	regOk(r.PedirFechar(a2.ID))(t)
	if a := ajudanteAtual(regOk(r.Agentes(0))(t), tk.ID); a.ID != a2.ID {
		t.Fatalf("sem nenhum de pé: %+v", a)
	}
	regOk(r.Reabrir(a1.ID, "app"))(t)
	if a := ajudanteAtual(regOk(r.Agentes(0))(t), tk.ID); a.ID != a1.ID {
		t.Fatalf("reaberto: %+v", a)
	}
}
