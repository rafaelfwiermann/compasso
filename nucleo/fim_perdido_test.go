package main

// O fim de um agente que não chegou ao registro: o servidor caiu no meio do c-close, ou o banco recusou a escrita.

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

// O servidor cai entre gravar o c-close e matar: o que sobe mata.
func TestCloseNoMeioDoReinicio(t *testing.T) {
	c := novaCenaParado(t)
	if _, err := c.b.reg(c.r.WS).reg.PedirFechar(c.a.ID); err != nil {
		t.Fatal(err)
	}
	c = c.reiniciar()
	if a := c.b.espera(c.r.WS, c.a.ID, "encerrado"); a.MotivoFim != "c-close" || inicioProc(a.PID) == uint64(a.InicioProc) {
		t.Fatalf("%+v", a)
	}
}

// recusar faz o banco recusar, na hora, toda mudança de estado de agente; volta a aceitar com a função devolvida.
func (c cenaParado) recusar() (aceitar func()) {
	c.b.t.Helper()
	db := c.b.reg(c.r.WS).reg.db
	exec := func(q string) {
		c.b.t.Helper()
		if _, err := db.Exec(q); err != nil {
			c.b.t.Fatal(err)
		}
	}
	exec("CREATE TRIGGER cheio BEFORE UPDATE OF estado ON agente BEGIN SELECT RAISE(ABORT, 'disco cheio'); END")
	return func() { c.b.t.Helper(); exec("DROP TRIGGER cheio") }
}

// morrer mata o processo com o banco recusando, e espera o servidor tratar.
func (c cenaParado) morrer() {
	c.b.t.Helper()
	c.b.matar(c.a.ID)
	c.rel.armou(c.b.t, esperasFim[0])
}

// tentativas vence as esperas que houver e diz quantas eram.
func (c cenaParado) tentativas() (n int) {
	for i := range 2 * len(esperasFim) { // mais do que ele tenta
		c.rel.vencer(c.b.n, func(d time.Duration) bool {
			vale := slices.Contains(esperasFim, d)
			if vale {
				n = i + 1
			}
			return vale
		})
	}
	return n
}

func (c cenaParado) presa() {
	c.b.t.Helper()
	deve(c.b.t, c.orq, "c-status", nil, "A1 claude/haiku/low vivo há ")
	deve(c.b.t, c.orq, "c-status", nil, fimSemGravar)
	c.recusado("A1 está vivo no registro, " + fimSemGravar)
}

func TestFimQueOBancoRecusou(t *testing.T) {
	t.Run("tenta de novo sozinho", func(t *testing.T) {
		c := novaCenaParado(t)
		aceitar := c.recusar()
		c.morrer()
		c.presa()
		aceitar()
		c.tentativas()
		if a := c.b.espera(c.r.WS, c.a.ID, "encerrado"); a.MotivoFim != "saiu" || a.CodigoSaida == nil {
			t.Fatalf("%+v", a)
		}
		if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 1 || !strings.Contains(p[0], "A1 saiu (código 1) sem c-deliver") {
			t.Fatalf("%q", p)
		}
	})
	t.Run("desiste, conta, e o c-close resolve", func(t *testing.T) {
		c := novaCenaParado(t)
		aceitar := c.recusar()
		c.morrer()
		if n := c.tentativas(); n != len(esperasFim) {
			t.Fatal(n, "tentativas")
		}
		ls, err := lerLog(c.b.projeto, "", true, 50)
		if n := strings.Count(fmt.Sprint(ls), "disco cheio"); err != nil || n != len(esperasFim)+1 {
			t.Fatal(n, "linhas no log", err)
		}
		c.presa()
		aceitar()
		deve(t, c.orq, "c-close", map[string]any{"id": c.id}, "fechando A1")
		c.b.espera(c.r.WS, c.a.ID, "encerrado")
		deve(t, c.orq, "c-delegate", map[string]any{"id": c.id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo")
		c.b.ate(c.r.WS, c.id, "vivo")
	})
}

// O prazo de abertura venceu com o banco recusando: a falha é gravada depois, e a task não fica num ajudante "abrindo".
func TestFalhaAoAbrirQueOBancoRecusou(t *testing.T) {
	c := novaCenaParado(t, `{"fila_ligada":false}`)
	c.b.mu.Lock()
	c.b.semOla = true
	c.b.mu.Unlock()
	id := c.b.delegar(c.orq, "A que não abre")
	a := c.b.ate(c.r.WS, id, "abrindo")
	aceitar := c.recusar()
	c.rel.vencer(c.b.n, func(d time.Duration) bool { return d == c.b.n.Prazo })
	c.rel.armou(t, esperasFim[0])
	if x := c.b.reg1(c.r.WS, a.ID); x.Estado != "abrindo" {
		t.Fatalf("%+v", x)
	}
	aceitar()
	c.tentativas()
	if x := c.b.reg1(c.r.WS, a.ID); x.Estado != "falhou" || x.MotivoFim != "prazo" {
		t.Fatalf("%+v", x)
	}
	if p := fmt.Sprint(c.b.pendentes(c.r.WS, c.r.Agente)); !strings.Contains(p, a.Codigo()) {
		t.Fatal("o orquestrador não foi avisado:", p)
	}
}
