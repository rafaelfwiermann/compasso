package main

// Quantas consultas ao banco custa ler a missão inteira: o número não pode crescer com as tasks e os ajudantes.

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"path/filepath"
	"sync/atomic"
	"testing"
)

// bancoContado abre o banco com o mesmo driver do servidor e conta as consultas.
type bancoContado struct {
	d   driver.Driver
	arq string
	n   atomic.Int64
}

func (b *bancoContado) Driver() driver.Driver { return b.d }

func (b *bancoContado) Connect(context.Context) (driver.Conn, error) {
	c, err := b.d.Open(b.arq)
	return conexaoContada{c, &b.n}, err
}

type conexaoContada struct {
	driver.Conn
	n *atomic.Int64
}

func (c conexaoContada) QueryContext(ctx context.Context, q string, args []driver.NamedValue) (driver.Rows, error) {
	c.n.Add(1)
	return c.Conn.(driver.QueryerContext).QueryContext(ctx, q, args)
}

func TestConsultasNaoCrescemComAsTasks(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	e := b.reg(r.WS)
	o := regOk(e.reg.Agente(r.Agente))(t)
	m := regOk(e.reg.Missao(o.MissaoID))(t)
	contado := &bancoContado{d: e.reg.db.Driver(), arq: filepath.Join(e.dir, "compasso.db")}
	db := sql.OpenDB(contado)
	defer db.Close()
	db.SetMaxOpenConns(1)
	lido := &espaco{RegWorkspace: e.RegWorkspace, reg: &Registro{db}, dir: e.dir}

	leituras := []struct {
		nome string
		ler  func() error
	}{
		{"c-status", func() error { _, err := b.n.status(chamador{e: lido, m: m, a: o}, argsStatus{}); return err }},
		{"c-status com as concluídas", func() error {
			_, err := b.n.status(chamador{e: lido, m: m, a: o}, argsStatus{Concluidas: true})
			return err
		}},
		{"árvore", func() error { _, err := b.n.arvore(lido); return err }},
		{"missao.md", func() error { return lido.gravarMissaoMD(m.ID) }},
		{"abertura do orquestrador", func() error { _, err := b.n.briefing(lido, m, o, nil, "", "desligada"); return err }},
	}
	medir := func() (ns []int64) {
		t.Helper()
		for range 5 {
			for _, estado := range []string{"done", "blocked"} {
				_, a := regAjudante(t, e.reg, o)
				regOk(e.reg.Ola(a.ID, 1, 1))(t)
				regOk(e.reg.Entregar(a.ID, estado, "ok"))(t)
				regOk(e.reg.Encerrar(a.ID, "saiu", nil))(t)
			}
		}
		for _, l := range leituras {
			antes := contado.n.Load()
			if err := l.ler(); err != nil {
				t.Fatal(l.nome, err)
			}
			ns = append(ns, contado.n.Load()-antes)
		}
		return ns
	}
	dez, vinte := medir(), medir()
	for i, l := range leituras {
		t.Logf("%s: %d consultas", l.nome, vinte[i])
		if dez[i] == 0 || vinte[i] != dez[i] {
			t.Errorf("%s: de 10 para 20 tasks, as consultas foram de %d para %d", l.nome, dez[i], vinte[i])
		}
	}
}
