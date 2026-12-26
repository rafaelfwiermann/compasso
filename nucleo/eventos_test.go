package main

// O pedido de abrir que vai ao app pelo /api/eventos (eventos.go), quando o servidor não consegue ler o que mandar.

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestAbrirSemComando(t *testing.T) {
	rel := &relogioFake{} // o prazo do olá não vence sozinho: a falha tem de vir do pedido
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })
	b.semFila()
	prox := b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	e := b.reg(r.WS)
	noLog := func(trecho string) {
		t.Helper()
		if ls := strings.Join(regOk(lerLog(b.projeto, "", true, 0))(t), "\n"); !strings.Contains(ls, `"acao":"abrir"`) || !strings.Contains(ls, trecho) {
			t.Fatal(ls)
		}
	}
	const motivo = "não abriu: o compasso não conseguiu ler o que precisava para abrir o terminal dele. Delegue de novo se ainda precisar"
	abrindo := func(pedido string) (string, RegAgente) {
		t.Helper()
		id := b.delegar(orq, pedido)
		prox("abrir")
		return id, b.ate(r.WS, id, "abrindo")
	}

	id, a := abrindo("Sem o comando")
	if err := os.Remove(filepath.Join(regOk(e.dirAgente(a))(t), "comando.json")); err != nil {
		t.Fatal(err)
	}
	b.n.publicar(Evento{Tipo: "abrir", WS: r.WS, Agente: a.ID})
	if ev := prox("falhou"); ev.Agente != a.ID {
		t.Fatalf("%+v", ev)
	}
	b.confereTask(r.WS, id, "sem_entrega", a.Codigo()+" "+motivo)
	noLog("comando.json")

	// nem o agente se deixa ler: o app não recebe um pedido pela metade, e a falha é gravada quando o banco deixar
	id, a = abrindo("Agente ilegível")
	regOk(e.reg.db.Exec("UPDATE agente SET pid = 'x' WHERE id = ?", a.ID))(t)
	b.n.publicar(Evento{Tipo: "abrir", WS: r.WS, Agente: a.ID})
	rel.armou(t, esperasFim[0])
	noLog(`"id":2`)
	regOk(e.reg.db.Exec("UPDATE agente SET pid = NULL WHERE id = ?", a.ID))(t)
	rel.vencer(b.n, func(d time.Duration) bool { return d == esperasFim[0] })
	if ev := prox("falhou"); ev.Agente != a.ID {
		t.Fatalf("%+v", ev)
	}
	b.confereTask(r.WS, id, "sem_entrega", a.Codigo()+" "+motivo)
}

// A cópia da conversa que desiste antes de começar também vai para o log.
func TestCopiaQueDesisteVaiParaOLog(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	e := b.reg(r.WS)
	a := regOk(e.reg.Agente(r.Agente))(t)
	a.MissaoID = 999 // a pasta dele não se acha
	b.n.copiar(e, a)
	if ls := strings.Join(regOk(lerLog(b.projeto, "", true, 0))(t), "\n"); !strings.Contains(ls, `"acao":"copiar"`) {
		t.Fatal(ls)
	}
}
