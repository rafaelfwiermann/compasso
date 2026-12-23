package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func (b *bancada) arquivar(ws, missao string, arquivar bool) (int, string) {
	return b.post("/api/missao/arquivar", map[string]any{"ws": ws, "missao": missao, "arquivar": arquivar})
}

// hook manda ao servidor o que o hook do agente mandaria nesta abertura.
func (b *bancada) hook(ws string, agente int64, h sinalHook) {
	b.t.Helper()
	e := b.reg(ws)
	a, err := e.reg.Agente(agente)
	if err != nil {
		b.t.Fatal(err)
	}
	v := b.n.abertura(e, agente)
	b.n.trava.Lock()
	marca := v.marca
	b.n.trava.Unlock()
	b.n.sinal(e, a, marca, h)
}

func (b *bancada) missao(ws string, num int) RegMissao {
	b.t.Helper()
	ms, err := b.reg(ws).reg.Missoes()
	if err != nil || len(ms) < num {
		b.t.Fatal(ms, err)
	}
	return ms[num-1]
}

// fotoDoProjeto: cada linha de cada tabela e cada arquivo do .compasso, fora o banco em si, o log e a hora da cópia da
// conversa (o servidor que sobe copia de novo).
func (b *bancada) fotoDoProjeto(ws string) string {
	b.t.Helper()
	e := b.reg(ws)
	var s strings.Builder
	tabelas, err := regLinhas(e.reg.db, func(x *string) []any { return []any{x} }, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
	if err != nil {
		b.t.Fatal(err)
	}
	for _, t := range tabelas {
		rows, err := e.reg.db.Query("SELECT * FROM " + t + " ORDER BY rowid")
		if err != nil {
			b.t.Fatal(err)
		}
		cols, _ := rows.Columns()
		for rows.Next() {
			vs := make([]any, len(cols))
			for i := range vs {
				vs[i] = new(any)
			}
			if err := rows.Scan(vs...); err != nil {
				b.t.Fatal(err)
			}
			s.WriteString(t)
			for i, v := range vs {
				if cols[i] == "copiada_em" {
					continue
				}
				fmt.Fprintf(&s, " %s=%v", cols[i], *v.(*any))
			}
			s.WriteString("\n")
		}
		if err := rows.Err(); err != nil {
			b.t.Fatal(err)
		}
		rows.Close()
	}
	err = filepath.WalkDir(e.dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), "compasso.db") || strings.HasPrefix(d.Name(), "eventos-") {
			return err
		}
		txt, err := os.ReadFile(p)
		fmt.Fprintf(&s, "arquivo %s: %x\n", p, txt)
		return err
	})
	if err != nil {
		b.t.Fatal(err)
	}
	return s.String()
}

// Missão com tudo o que uma acumula: arquivar e desarquivar não muda nada, nem com o servidor reiniciado no meio, e o
// aviso que ninguém leu chega quando o orquestrador reabre.
func TestArquivarEDesarquivarDevolveTudo(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	b := novaBancada(t, casa, projeto, nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{Missao: "Uma", Objetivo: "Fazer tudo."})
	b.sessao(r.WS, r.Agente, "o1", "startup")
	deve(t, orq, "c-plan", map[string]any{"nome": "Frente", "plano": "O plano.", "etapas": []any{map[string]any{"nome": "Primeira"}}}, "F1")
	deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Fica preparada"}, "id: ")
	id := b.delegar(orq, "Entregar")
	a1 := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, a1.ID, "a1", "startup")
	deve(t, conectar(t, b.srv.URL, projeto, fmt.Sprint(a1.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "pronto"}, "Entregue")
	b.encerrar(r.WS, a1.ID)
	b.encerrar(r.WS, r.Agente)
	escrever(t, filepath.Join(b.reg(r.WS).dirMissao(b.missao(r.WS, 1)), "prints", "tela.png"), "png")
	antes := b.fotoDoProjeto(r.WS)

	if cod, corpo := b.arquivar(r.WS, "uma", true); cod != 200 || !strings.Contains(corpo, `"missao":"M1","estado":"arquivada"`) {
		t.Fatal(cod, corpo)
	}
	if m := b.missao(r.WS, 1); m.Estado != "arquivada" || m.ArquivadaEm == "" {
		t.Fatalf("%+v", m)
	}
	if cod, corpo := b.arquivar(r.WS, "M1", true); cod != 409 || !strings.Contains(corpo, "já está arquivada") {
		t.Fatal(cod, corpo)
	}
	b.parar()
	b = novaBancada(t, casa, projeto, nil)
	cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: projeto})
	if cod != 409 || !strings.Contains(corpo, "todas as missões deste projeto estão arquivadas") {
		t.Fatal("a última missão arquivada não reabre nem vira outra:", cod, corpo)
	}
	if ms, err := b.reg(r.WS).reg.Missoes(); err != nil || len(ms) != 1 || ms[0].Estado != "arquivada" {
		t.Fatal(ms, err)
	}
	if cod, corpo := b.arquivar(r.WS, "M1", false); cod != 200 || !strings.Contains(corpo, `"estado":"ativa"`) {
		t.Fatal(cod, corpo)
	}
	if depois := b.fotoDoProjeto(r.WS); depois != antes {
		t.Fatalf("mudou:\n--- antes\n%s--- depois\n%s", antes, depois)
	}
	volta, _ := b.orq(pedidoOrq{Missao: "M1"})
	if args := strings.Join(volta.Comando.Args, " "); volta.Agente != r.Agente || !strings.Contains(args, "--resume o1") {
		t.Fatal("não reabriu com a conversa:", volta.Agente, args)
	}
	if aviso := b.aviso(r.WS, r.Agente); !strings.Contains(aviso, "pronto") {
		t.Fatal("o aviso pendente se perdeu:", aviso)
	}
}

func TestArquivarFechaOOrquestradorParado(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	b.sessao(r.WS, r.Agente, "o1", "startup")
	b.hook(r.WS, r.Agente, sinalHook{Evento: "Stop"})
	if cod, corpo := b.arquivar(r.WS, "M1", true); cod != 200 {
		t.Fatal(cod, corpo)
	}
	// sem esperar: a resposta só volta com o fim gravado
	e := b.reg(r.WS)
	a, err := e.reg.Agente(r.Agente)
	if err != nil || a.Estado != "encerrado" || a.MotivoFim != "c-close" || a.FecharEm == "" {
		t.Fatalf("%+v %v", a, err)
	}
	b.encerrar(r.WS, r.Agente) // o processo já morreu: só espera a cópia da conversa
	b.mu.Lock()
	proc := b.proc[r.Agente]
	b.mu.Unlock()
	if inicioProc(proc.Process.Pid) != 0 {
		t.Fatal("o processo segue de pé")
	}
}

func TestArquivarRecusaDizendoQuem(t *testing.T) {
	c := novaCenaFila(t, "wt")
	_, a1 := c.abrir("Trabalha")
	c.medida(30, 10)
	_, a2 := c.entrar("Espera")
	c.hook(c.r.WS, c.r.Agente, sinalHook{Evento: "UserPromptSubmit", Prompt: "oi"})
	quer := func(trecho string) {
		t.Helper()
		if cod, corpo := c.arquivar(c.r.WS, "M1", true); cod != 409 || !strings.Contains(corpo, trecho) {
			t.Fatalf("%d %s, quero %q", cod, corpo, trecho)
		}
		if m := c.missao(c.r.WS, 1); m.Estado != "ativa" {
			t.Fatal("arquivou mesmo recusando")
		}
		if o, _ := c.reg(c.r.WS).reg.Agente(c.r.Agente); o.Estado != "vivo" {
			t.Fatal("fechou o orquestrador mesmo recusando")
		}
	}
	quer("não dá para arquivar a M1: O1 trabalhando, A1 aberto, A2 na fila. Feche ou espere, e arquive de novo")

	c.hook(c.r.WS, c.r.Agente, sinalHook{Evento: "PreToolUse", Ferramenta: "AskUserQuestion", ID: "p1",
		Entrada: json.RawMessage(`{"questions":[{"question":"Qual cor?"}]}`)})
	quer("O1 com uma pergunta aberta na tela")
	c.hook(c.r.WS, c.r.Agente, sinalHook{Evento: "Stop"})

	c.hook(c.r.WS, a1.ID, sinalHook{Evento: "StopFailure", Erro: "rate_limit"})
	quer("A1 esperando o limite, A2 na fila")

	c.mu.Lock()
	c.semOla = true
	c.mu.Unlock()
	if cod, corpo := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": a2.ID}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	quer("A2 abrindo")

	for corpo, trecho := range map[string]string{
		`{"ws":"` + c.r.WS + `","missao":"M1"}`:                  "diga arquivar",
		`{"ws":"` + c.r.WS + `","missao":"M9","arquivar":true}`:  "não existe",
		`{"ws":"` + c.r.WS + `","missao":"","arquivar":true}`:    "não existe",
		`{"ws":"` + c.r.WS + `","missao":"M1","arquivar":false}`: "não está arquivada",
		`{"ws":"outro","missao":"M1","arquivar":true}`:           "workspace",
	} {
		resp, err := http.Post(c.srv.URL+"/api/missao/arquivar", "application/json", strings.NewReader(corpo))
		if err != nil {
			t.Fatal(err)
		}
		x, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode == 200 || !strings.Contains(string(x), trecho) {
			t.Errorf("%s: %d %s", corpo, resp.StatusCode, x)
		}
	}
}

func TestMissaoArquivadaFicaDeFora(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r1, o1 := b.orq(pedidoOrq{Missao: "Velha"})
	id := b.delegar(o1, "Antiga")
	a1 := b.ate(r1.WS, id, "vivo")
	b.sessao(r1.WS, a1.ID, "a1", "startup")
	b.encerrar(r1.WS, a1.ID)
	b.mu.Lock()
	b.recusa = errors.New("sem terminal")
	b.mu.Unlock()
	a2 := b.ate(r1.WS, b.delegar(o1, "Nem abriu"), "falhou")
	b.mu.Lock()
	b.recusa = nil
	b.mu.Unlock()
	r2, o2 := b.orq(pedidoOrq{Missao: "Nova"})
	if cod, corpo := b.arquivar(r1.WS, "M1", true); cod != 200 {
		t.Fatal(cod, corpo)
	}

	for _, p := range []pedidoOrq{{Missao: "M1"}, {Missao: "velha"}, {Missao: "M1", DoZero: true}} {
		p.Projeto = b.projeto
		if cod, corpo := b.post("/api/orquestrador", p); cod != 409 || !strings.Contains(corpo, "a M1 está arquivada: desarquive antes") {
			t.Fatal(p, cod, corpo)
		}
	}
	for _, id := range []int64{a1.ID, r1.Agente} {
		if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r1.WS, "agente": id}); cod != 409 || !strings.Contains(corpo, "desarquive antes") {
			t.Fatal(id, cod, corpo)
		}
	}
	// o registro é a última trava, para quem chegar por outro caminho
	e := b.reg(r1.WS)
	novo := RegNovoAgente{Slug: e.Slug, Terminal: "app", CLI: "claude"}
	tk, _ := e.reg.TaskPorCodigo(id)
	for nome, f := range map[string]func() (RegAgente, error){
		"delegar":      func() (RegAgente, error) { return e.reg.Delegar(tk.ID, r1.Agente, novo) },
		"reabrir":      func() (RegAgente, error) { return e.reg.Reabrir(a1.ID, "app") },
		"orquestrador": func() (RegAgente, error) { return e.reg.AbrirOrquestrador(a1.MissaoID, novo) },
	} {
		if _, err := f(); !errors.Is(err, ErrRegTransicao) || !strings.Contains(err.Error(), "arquivada") {
			t.Error(nome, err)
		}
	}
	// o olá atrasado de quem não abriu a tempo é morto, sem aviso
	if cod, corpo := b.ola(r1.WS, a2.ID, b.processo(a2.ID)); cod != http.StatusGone {
		t.Fatal(cod, corpo)
	}

	for _, s := range []string{
		deve(t, o2, "c-status", map[string]any{"todas": true}, "M2 Nova"),
		deve(t, conectar(t, b.srv.URL, b.projeto, ""), "c-status", nil, "M2 Nova"),
	} {
		if strings.Contains(s, "M1 Velha") {
			t.Fatal("c-status mostra a arquivada:\n", s)
		}
	}
	b.encerrar(r2.WS, r2.Agente)
	if r, _ := b.orq(pedidoOrq{}); r.Missao != 2 {
		t.Fatal("a última usada é a M2:", r.Missao)
	}

	// a árvore traz todas; só a arquivada tem o campo
	resp, err := http.Get(b.srv.URL + "/api/arvore?projeto=" + url.QueryEscape(b.projeto))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var v struct{ Missoes []map[string]any }
	if err := json.NewDecoder(resp.Body).Decode(&v); err != nil || len(v.Missoes) != 2 {
		t.Fatal(v, err)
	}
	if v.Missoes[0]["estado"] != "arquivada" || v.Missoes[0]["arquivada_em"] == nil || len(v.Missoes[0]["tasks"].([]any)) != 2 {
		t.Fatal(v.Missoes[0])
	}
	if _, tem := v.Missoes[1]["arquivada_em"]; tem || v.Missoes[1]["estado"] != "ativa" {
		t.Fatal(v.Missoes[1])
	}
}

func TestArquivarPelaLinhaDeComando(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	b.encerrar(r.WS, r.Agente)
	u, _ := url.Parse(b.srv.URL)
	porta, _ := strconv.Atoi(u.Port())
	for _, c := range []struct {
		missao   string
		arquivar bool
		quer     string
	}{{"M1", true, "M1 arquivada"}, {"M1", false, "M1 ativa"}} {
		if got, err := arquivarPelaLinha("nao-usado.exe", porta, b.projeto, c.missao, c.arquivar); err != nil || got != c.quer {
			t.Fatal(got, err)
		}
	}
	if _, err := arquivarPelaLinha("x", porta, b.projeto, " ", true); err == nil {
		t.Fatal("sem missão tem de recusar")
	}
}

// Duas missões na árvore principal: o c-delegate avisa e delega assim mesmo.
func TestDelegarAvisaDeArquivoEmUso(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r1, o1 := b.orq(pedidoOrq{Missao: "Uma"})
	_, o2 := b.orq(pedidoOrq{Missao: "Duas"})
	pedir := func(missao int, onde string) (string, string) {
		orq := o1
		if missao == 2 {
			orq = o2
		}
		id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Mexer"}, "id: "))[1]
		return id, deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "# T\n\n## Onde mexer\n" + onde + "\n",
			"cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo para "+id)
	}
	primeira, txt := pedir(1, "- `nucleo\\http.go`")
	if strings.Contains(txt, "Atenção") {
		t.Fatal("aviso sem ninguém:", txt)
	}
	if _, txt := pedir(1, "- `nucleo\\http.go`"); strings.Contains(txt, "Atenção") {
		t.Fatal("a mesma missão não se avisa:", txt)
	}
	_, txt = pedir(2, "- "+filepath.Join(b.projeto, "nucleo", "http.go"))
	quer := "Atenção: a M1 (Uma) está mexendo nos mesmos arquivos, na task " + primeira + `: nucleo\http.go.`
	if !strings.Contains(txt, quer) || !strings.Contains(txt, "Deleguei assim mesmo") {
		t.Fatalf("quero %q em:\n%s", quer, txt)
	}
	// entregue, já não está em andamento
	a := b.ate(r1.WS, primeira, "vivo")
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
	if _, txt := pedir(2, "- `nucleo/http.go`"); strings.Contains(txt, primeira) {
		t.Fatal(txt)
	}
}
