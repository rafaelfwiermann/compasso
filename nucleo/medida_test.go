package main

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"
)

// leitor devolve o que o teste puser.
type leitor struct {
	a   Amostra
	err error
}

func (l *leitor) ler() (Amostra, error) { return l.a, l.err }

func TestMedidaJanela(t *testing.T) {
	l := &leitor{a: Amostra{Livre: 5 * gb, Total: 16 * gb}}
	n := NovoNucleo()
	n.Casa, n.Medir = t.TempDir(), l.ler
	passo := func(uso uint64) { // mais 5 s com o processador em uso%
		l.a.Tudo += 100
		l.a.Parado += 100 - uso
		n.medir()
	}
	for range leiturasJanela - 1 {
		passo(100)
	}
	if m := n.medida(); m.TemMedia || m.Processador != 0 || m.Livre != 5*gb || m.Total != 16*gb || m.Erro != nil {
		t.Fatal("menos de 1 min:", m)
	}
	passo(100)
	if m := n.medida(); !m.TemMedia || m.Processador != 100 {
		t.Fatal("1 min:", m)
	}
	// a leitura velha sai da janela: metade em 100%, metade em 20%
	for range (leiturasJanela - 1) / 2 {
		passo(20)
	}
	if m := n.medida(); m.Processador != 60 {
		t.Fatal("média:", m)
	}
	for range leiturasJanela {
		passo(20)
	}
	if m := n.medida(); m.Processador != 20 || len(n.medidor.janela) != leiturasJanela {
		t.Fatal("janela:", m, len(n.medidor.janela))
	}

	// a falha aparece na medida, vai uma vez para o log, e a média recomeça
	l.err = errors.New("sem acesso")
	n.medir()
	n.medir()
	if m := n.medida(); m.Erro == nil {
		t.Fatal("falha:", m)
	}
	b, err := os.ReadFile(arqLog(n.Casa, time.Now()))
	if err != nil || strings.Count(string(b), `"ev":"medida"`) != 1 {
		t.Fatal(err, string(b))
	}
	l.err = nil
	passo(20)
	if m := n.medida(); m.Erro != nil || m.TemMedia {
		t.Fatal("depois da falha:", m)
	}
}

// O laço lê a cada tique e acaba com o servidor.
func TestMedidaLaco(t *testing.T) {
	ctx, cancelar := context.WithCancel(context.Background())
	lidas := make(chan struct{})
	n := NovoNucleo()
	n.ctx = ctx
	n.Medir = func() (Amostra, error) { lidas <- struct{}{}; return Amostra{}, nil }
	tique, fim := make(chan time.Time), make(chan struct{})
	go func() { n.lacoMedida(tique); close(fim) }()
	for range 2 {
		tique <- time.Time{}
		<-lidas
	}
	cancelar()
	<-fim
}

// Iniciar já deixa uma leitura feita.
func TestMedidaComecaComOServidor(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Medir = folgada })
	if m := b.n.medida(); m.Total != 16*gb || m.Livre != 12*gb {
		t.Fatal(m)
	}
}

// A leitura de verdade responde com números possíveis.
func TestLerWindows(t *testing.T) {
	a, err := lerWindows()
	if err != nil || a.Total == 0 || a.Livre > a.Total || a.Tudo == 0 || a.Parado > a.Tudo {
		t.Fatal(a, err)
	}
}

func BenchmarkLerWindows(b *testing.B) {
	for b.Loop() {
		_, _ = lerWindows()
	}
}
