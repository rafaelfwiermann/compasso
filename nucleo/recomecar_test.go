package main

// Recomeçar a sessão: o mesmo agente, a mesma conversa e a mesma task, sem aviso falso ao orquestrador.

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// cenaApp: um ajudante aberto no app, com a pergunta inicial já feita.
func cenaApp(t *testing.T) (c cenaParado, evento func(string) eventoJSON) {
	t.Helper()
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Tolerancia, n.Depois = toleranciaTeste, rel.depois })
	evento = b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	c = cenaParado{b: b, r: r, orq: orq, id: b.delegar(orq, "Contar linhas"), rel: rel}
	ev := evento("abrir")
	if cod, corpo := b.ola(r.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	c.a = b.ate(r.WS, c.id, "vivo")
	b.sessao(r.WS, c.a.ID, "aj-1", "startup")
	c.hooks = hooksDe(b, c.settingsAjudante())
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "Voce e o A1. " + chamadaInicial + " do MCP compasso-dev."})
	return c, evento
}

func (c cenaParado) recomecar(id int64) (int, string) {
	return c.b.post("/api/agente/recomecar", map[string]any{"ws": c.r.WS, "agente": id})
}

// voltar recomeça o ajudante e faz o que o app e o Claude Code fazem; devolve os argumentos com que ele abriu.
func (c *cenaParado) voltar(evento func(string) eventoJSON) []string {
	c.b.t.Helper()
	c.b.mu.Lock()
	velho := c.b.proc[c.a.ID]
	c.b.mu.Unlock()
	if cod, corpo := c.recomecar(c.a.ID); cod != 200 || !strings.Contains(corpo, `"abrindo"`) {
		c.b.t.Fatal(cod, corpo)
	}
	_ = velho.Wait() // morto pelo servidor: sem isto o teste não acaba
	if ev := evento("encerrado"); ev.Agente != c.a.ID {
		c.b.t.Fatalf("%+v", ev)
	}
	ev := evento("abrir")
	if ev.Agente != c.a.ID || ev.Missao != 1 || ev.Comando == nil {
		c.b.t.Fatalf("%+v", ev)
	}
	if cod, corpo := c.b.ola(c.r.WS, c.a.ID, c.b.processo(c.a.ID)); cod != 200 {
		c.b.t.Fatal(cod, corpo)
	}
	c.b.sessao(c.r.WS, c.a.ID, "aj-1", "resume")
	c.hooks = hooksDe(c.b, c.settingsAjudante())
	return ev.Comando.Args
}

// quieto: o fim do processo velho já foi tratado, e nada chegou ao orquestrador.
func (c cenaParado) quieto(estadoTask string) {
	c.b.t.Helper()
	c.b.n.fila.Wait()
	if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 0 {
		c.b.t.Fatalf("aviso falso: %q", p)
	}
	e := c.b.reg(c.r.WS)
	tk, _ := e.reg.TaskPorCodigo(c.id)
	a, _ := e.reg.Agente(c.a.ID)
	if tk.Estado != estadoTask || a.Estado != "vivo" || a.MotivoFim != "" || a.FecharEm != "" {
		c.b.t.Fatalf("task %s, agente %+v", tk.Estado, a)
	}
}

func TestRecomecarAjudanteSegueDonoDaTask(t *testing.T) {
	c, evento := cenaApp(t)
	args := c.voltar(evento)
	if args[0] != "--resume" || args[1] != "aj-1" || !slices.ContainsFunc(args, func(s string) bool {
		return strings.Contains(s, "recomecou a sua sessao") && strings.Contains(s, chamadaInicial)
	}) {
		t.Fatalf("%q", args)
	}
	c.quieto("delegada")
	if e := c.b.reg(c.r.WS); e.reaberto(c.b.ate(c.r.WS, c.id, "vivo")) {
		t.Fatal("recomeçado não é reaberto: o orquestrador deixaria de mandar nele")
	}

	// segue com os avisos de sempre: parou sem entregar, o orquestrador sabe
	c.disparar("UserPromptSubmit", map[string]any{"prompt": args[slices.IndexFunc(args, func(s string) bool { return strings.Contains(s, chamadaInicial) })]})
	c.disparar("Stop", fundo())
	if txt := c.avisos(); !strings.Contains(txt, "A1 parou sem entregar") {
		t.Fatalf("%q", txt)
	}
	// duas vezes seguidas, e a entrega é dele
	c.voltar(evento)
	c.quieto("delegada")
	aj := conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	deve(t, c.orq, "c-result", map[string]any{"id": c.id}, "10 linhas")

	// já entregou: volta calado, e a task fica como está
	if _, err := c.b.reg(c.r.WS).avisos(c.r.Agente, "resposta"); err != nil {
		t.Fatal(err)
	}
	if args := c.voltar(evento); slices.ContainsFunc(args, func(s string) bool { return strings.Contains(s, chamadaInicial) }) {
		t.Fatalf("%q", args)
	}
	c.quieto("done")
}

// Parado à espera do dono, que falava com ele: volta calado e não vira "parou sem entregar".
func TestRecomecarNoMeioDaConversaComODono(t *testing.T) {
	c, evento := cenaApp(t)
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "o que você acha?"})
	c.disparar("Stop", fundo())
	if args := c.voltar(evento); slices.ContainsFunc(args, func(s string) bool { return strings.Contains(s, chamadaInicial) }) {
		t.Fatalf("%q", args)
	}
	c.disparar("Stop", fundo())
	if txt := c.avisos(); txt != "" {
		t.Fatalf("%q", txt)
	}
}

// Quem foi reaberto pelo dono continua reaberto; quem não abre de novo é avisado, porque aí é verdade.
func TestRecomecarReabertoEFalha(t *testing.T) {
	c, evento := cenaApp(t)
	c.b.encerrar(c.r.WS, c.a.ID)
	evento("encerrado")
	c = c.reabrirNoApp(evento)
	c.voltar(evento)
	e := c.b.reg(c.r.WS)
	a, _ := e.reg.Agente(c.a.ID)
	if !e.reaberto(a) {
		t.Fatal("deixou de ser reaberto")
	}
	if _, err := e.avisos(c.r.Agente, "resposta"); err != nil { // o de quando caiu de verdade
		t.Fatal(err)
	}
	if cod, corpo := c.recomecar(c.a.ID); cod != 200 {
		t.Fatal(cod, corpo)
	}
	c.b.n.falhou(e, c.a.ID, c.b.n.abertura(e, c.a.ID), "prazo")
	if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 1 || !strings.Contains(p[0], "A1 não abriu: não ficou pronto a tempo. Delegue de novo se ainda precisar") {
		t.Fatalf("%q", p)
	}
}

func (c cenaParado) reabrirNoApp(evento func(string) eventoJSON) cenaParado {
	c.b.t.Helper()
	if cod, corpo := c.b.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": c.a.ID}); cod != 200 {
		c.b.t.Fatal(cod, corpo)
	}
	evento("abrir")
	if cod, corpo := c.b.ola(c.r.WS, c.a.ID, c.b.processo(c.a.ID)); cod != 200 {
		c.b.t.Fatal(cod, corpo)
	}
	c.b.sessao(c.r.WS, c.a.ID, "aj-1", "resume")
	return c
}

// O que não dá para retomar não é fechado.
func TestRecomecarRecusaSemFechar(t *testing.T) {
	c, _ := cenaApp(t)
	recusado := func(id int64, texto string) {
		t.Helper()
		if cod, corpo := c.recomecar(id); cod != 409 || !strings.Contains(corpo, texto) || strings.Contains(corpo, "transição") {
			t.Fatalf("quero 409 com %q: %d %s", texto, cod, corpo)
		}
		if a, _ := c.b.reg(c.r.WS).reg.Agente(id); a.Estado != "vivo" {
			t.Fatal("foi fechado:", a.Estado)
		}
	}
	recusado(c.r.Agente, "O1 ainda não tem conversa para retomar")
	trans := c.b.sessao(c.r.WS, c.a.ID, "aj-1", "startup")
	guardada := conteudo(t, trans)
	if err := os.Remove(trans); err != nil { // o Claude Code só grava o arquivo na primeira mensagem
		t.Fatal(err)
	}
	recusado(c.a.ID, "A1 ainda não tem conversa para retomar")
	escrever(t, trans, guardada)
	c.b.encerrar(c.r.WS, c.a.ID)
	if cod, corpo := c.recomecar(c.a.ID); cod != 409 || !strings.Contains(corpo, "A1 não está aberto") {
		t.Fatal(cod, corpo)
	}

	fora := novaCenaParado(t) // Windows Terminal, sem app
	c = fora
	recusado(fora.a.ID, "fora do app")
}

func TestRecomecarOrquestrador(t *testing.T) {
	c, evento := cenaApp(t)
	c.b.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	c.b.mu.Lock()
	velho := c.b.proc[c.r.Agente]
	c.b.mu.Unlock()
	if cod, corpo := c.recomecar(c.r.Agente); cod != 200 || !strings.Contains(corpo, `"encerrado"`) {
		t.Fatal(cod, corpo)
	}
	_ = velho.Wait()
	if ev := evento("encerrado"); ev.Agente != c.r.Agente {
		t.Fatalf("%+v", ev)
	}
	c.b.n.fila.Wait()
	var orq *mcp.ClientSession
	r := c.r
	if r, orq = c.b.orq(pedidoOrq{Terminal: "app", Missao: "M1"}); r.Agente != c.r.Agente || !slices.Equal(r.Comando.Args[:2], []string{"--resume", "orq-1"}) {
		t.Fatalf("%+v", r)
	}
	if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 0 {
		t.Fatalf("%q", p)
	}
	deve(t, orq, "c-status", nil, "A1") // o ajudante nem soube
	if a, _ := c.b.reg(c.r.WS).reg.Agente(c.a.ID); a.Estado != "vivo" {
		t.Fatal(a.Estado)
	}
}
