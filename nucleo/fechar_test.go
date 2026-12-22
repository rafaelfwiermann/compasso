package main

// POST /api/ajudante/fechar: o dono fecha um ajudante pela tela.

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

const doDono = " foi fechado pelo dono antes de entregar: não refaça sem falar com ele"

// pendentes: os avisos que o orquestrador ainda não recebeu.
func (b *bancada) pendentes(ws string, orq int64) (textos []string) {
	b.t.Helper()
	ms, err := b.reg(ws).reg.Pendentes(orq)
	if err != nil {
		b.t.Fatal(err)
	}
	for _, m := range ms {
		textos = append(textos, m.Texto)
	}
	return textos
}

// fecha pede o fechamento e confere o estado devolvido.
func (b *bancada) fecha(ws string, agente int64, estado string) {
	b.t.Helper()
	cod, corpo := b.post("/api/ajudante/fechar", map[string]any{"ws": ws, "agente": agente})
	if quer := fmt.Sprintf(`{"agente":%d,"estado":"%s"}`, agente, estado); cod != 200 || strings.TrimSpace(corpo) != quer {
		b.t.Fatalf("fechar: %d %s, quero %s", cod, corpo, quer)
	}
}

func (b *bancada) confereTask(ws, codigo, estado, motivo string) {
	b.t.Helper()
	if tk, err := b.reg(ws).reg.TaskPorCodigo(codigo); err != nil || tk.Estado != estado || tk.Motivo != motivo {
		b.t.Fatalf("task %s: %q (%q) %v, quero %q (%q)", codigo, tk.Estado, tk.Motivo, err, estado, motivo)
	}
}

func TestDonoFechaAjudante(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	evento := b.app()
	id := b.delegar(orq, "Contar linhas")
	a := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, a.ID, "aj-1", "startup")
	e := b.reg(r.WS)

	for agente, quer := range map[int64]string{r.Agente: "409 O1 é um orquestrador", 999: "404 "} {
		cod, corpo := b.post("/api/ajudante/fechar", map[string]any{"ws": r.WS, "agente": agente})
		if got := fmt.Sprint(cod, " ", corpo); !strings.HasPrefix(got, quer[:4]) || !strings.Contains(got, quer[4:]) || strings.Contains(got, "transição") {
			t.Fatalf("quero %q: %s", quer, got)
		}
	}

	// vivo, sem entrega
	velha := b.n.abertura(e, a.ID)
	b.fecha(r.WS, a.ID, "vivo")
	b.espera(r.WS, a.ID, "encerrado")
	if ev := evento("encerrado"); ev.Agente != a.ID {
		t.Fatalf("%+v", ev)
	}
	x, err := e.reg.Agente(a.ID)
	if err != nil || x.MotivoFim != "c-close" || x.FecharEm == "" {
		t.Fatalf("%+v %v", x, err)
	}
	b.confereTask(r.WS, id, "sem_entrega", "A1"+doDono)
	aviso := []string{"[orq:001] sem_entrega — A1" + doDono}
	if got := b.pendentes(r.WS, r.Agente); !slices.Equal(got, aviso) {
		t.Fatalf("avisos: %q", got)
	}

	// repetido: só o painel
	b.fecha(r.WS, a.ID, "encerrado")
	if ev := evento("encerrado"); ev.Agente != a.ID {
		t.Fatalf("%+v", ev)
	}
	if got := b.pendentes(r.WS, r.Agente); !slices.Equal(got, aviso) {
		t.Fatalf("aviso repetido: %q", got)
	}

	// reaberto em seguida: o fim atrasado da abertura velha não o derruba, e ela não lhe passa o "foi o dono"
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": a.ID}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	evento("abrir")
	if cod, corpo := b.ola(r.WS, a.ID, b.processo(a.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	um := 1
	b.n.fim(e, a.ID, velha, "saiu", &um)
	b.espera(r.WS, a.ID, "vivo")
	b.encerrar(r.WS, a.ID)
	b.espera(r.WS, a.ID, "encerrado")
	b.confereTask(r.WS, id, "sem_entrega", "A1 saiu (código 1) sem c-deliver")
}

func TestDonoFechaEntregueAntigoEAbrindo(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	evento := b.app()
	id := b.delegar(orq, "Contar linhas")
	a1 := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, a1.ID, "aj-1", "startup")
	e := b.reg(r.WS)

	// já entregue: nada muda na task e não há aviso novo
	aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a1.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	deve(t, orq, "c-result", map[string]any{"id": id}, "10 linhas")
	b.fecha(r.WS, a1.ID, "vivo")
	b.espera(r.WS, a1.ID, "encerrado")
	b.confereTask(r.WS, id, "done", "")
	if got := b.pendentes(r.WS, r.Agente); len(got) != 0 {
		t.Fatalf("avisos: %q", got)
	}

	// antigo reaberto: fecha só ele
	deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "A2 abrindo")
	a2 := b.ate(r.WS, id, "vivo")
	b.encerrar(r.WS, a2.ID)
	b.espera(r.WS, a2.ID, "encerrado")
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": a1.ID}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	evento("abrir")
	if cod, corpo := b.ola(r.WS, a1.ID, b.processo(a1.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	antes, _ := e.reg.TaskPorCodigo(id)
	avisos := b.pendentes(r.WS, r.Agente)
	b.fecha(r.WS, a1.ID, "vivo")
	b.espera(r.WS, a1.ID, "encerrado")
	b.confereTask(r.WS, id, antes.Estado, antes.Motivo)
	if x, err := e.reg.Agente(a2.ID); err != nil || x.FecharEm != "" {
		t.Fatalf("o A2 foi mexido: %+v %v", x, err)
	}
	if got := b.pendentes(r.WS, r.Agente); !slices.Equal(got, avisos) {
		t.Fatalf("aviso novo: %q", got)
	}

	// abrindo: cancela a abertura, e o olá atrasado é morto
	b.mu.Lock()
	b.semOla = true
	b.mu.Unlock()
	id2 := b.delegar(orq, "Demorar")
	a3 := b.ate(r.WS, id2, "abrindo")
	b.fecha(r.WS, a3.ID, "falhou")
	for evento("falhou").Agente != a3.ID {
	}
	b.confereTask(r.WS, id2, "sem_entrega", "A3"+doDono)
	if got := b.pendentes(r.WS, r.Agente); !slices.Contains(got, "[orq:002] sem_entrega — A3"+doDono) {
		t.Fatalf("avisos: %q", got)
	}
	if cod, corpo := b.ola(r.WS, a3.ID, b.processo(a3.ID)); cod != 410 {
		t.Fatal(cod, corpo)
	}
	b.fecha(r.WS, a3.ID, "encerrado") // o olá atrasado o deixou "encerrado"/"duplicado"

	// o c-close continua com os textos de antes
	id3 := b.delegar(orq, "Abrindo")
	a4 := b.ate(r.WS, id3, "abrindo")
	deve(t, orq, "c-close", map[string]any{"id": id3}, "fechando A4")
	b.confereTask(r.WS, id3, "sem_entrega", "A4 não abriu (c-close)")
	// o abridor do A4 pode rodar atrasado: se o olá voltasse antes dele, ele mandaria o olá de um agente fechado
	ate(t, "o abridor receber o A4", func() bool {
		b.mu.Lock()
		defer b.mu.Unlock()
		return slices.ContainsFunc(b.abs, func(a Abertura) bool { return a.Agente.ID == a4.ID })
	})
	b.mu.Lock()
	b.semOla = false
	b.mu.Unlock()
	id4 := b.delegar(orq, "Vivo")
	a5 := b.ate(r.WS, id4, "vivo")
	deve(t, orq, "c-close", map[string]any{"id": id4}, "fechando A5")
	b.espera(r.WS, a5.ID, "encerrado")
	b.confereTask(r.WS, id4, "sem_entrega", "A5 foi fechado (c-close) (código 1) sem c-deliver")
}
