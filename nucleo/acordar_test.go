package main

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Quem foi acordado por um aviso já gastou o aguardar: se o turno acaba em erro, o StopFailure tem de armar outro.
func TestHookQueAcordaOOrquestrador(t *testing.T) {
	c := novaCenaParado(t)
	st := conteudo(t, filepath.Join(c.r.Dir, "settings.json"))
	var s struct {
		Hooks map[string][]struct{ Hooks []hookComando }
	}
	if err := lerJSON(filepath.Join(c.r.Dir, "settings.json"), &s); err != nil {
		t.Fatal(err)
	}
	for _, ev := range []string{"Stop", "StopFailure"} {
		h := s.Hooks[ev][0].Hooks[0]
		if len(h.Args) != 2 || h.Args[0] != "aguardar" || !strings.Contains(h.Args[1], rotaAguardar) {
			t.Errorf("%s não acorda o orquestrador: %+v", ev, h)
		}
	}
	if n := strings.Count(st, `"asyncRewake": true`); n != 2 {
		t.Error(n, "hooks acordam")
	}
}

// armadas: quantas olhadas de limite já foram marcadas no relógio falso.
func (c cenaParado) armadas() (n int) {
	c.rel.mu.Lock()
	defer c.rel.mu.Unlock()
	for _, d := range c.rel.ds {
		if d == olharLimiteCada {
			n++
		}
	}
	return n
}

// aguardarOrq: o aguardar do orquestrador; o aviso sai no canal.
func (c cenaParado) aguardarOrq() <-chan string {
	ctx, cancelar := context.WithCancel(context.Background())
	c.b.t.Cleanup(cancelar)
	veio, url := make(chan string, 1), c.b.urlAguardar(c.r.WS, c.r.Agente)
	go func() {
		txt, _ := aguardarCliente(ctx, url, func() error { return nil })
		veio <- txt
	}()
	return veio
}

// seguro espera o aguardar olhar o aviso pendente e segurar: ele marca outra olhada em vez de levar.
func (c cenaParado) seguro(veio <-chan string, antes int) {
	c.b.t.Helper()
	for fim := time.Now().Add(10 * time.Second); c.armadas() == antes; time.Sleep(time.Millisecond) {
		select {
		case x := <-veio:
			c.b.t.Fatalf("acordou no limite: %q", x)
		default:
		}
		if time.Now().After(fim) {
			c.b.t.Fatal("o aguardar não segurou o aviso")
		}
	}
	if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 1 {
		c.b.t.Fatal("pendentes:", p)
	}
}

func (c cenaParado) entregar() {
	c.b.t.Helper()
	aj := conectar(c.b.t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
	deve(c.b.t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "RESUMO"}, "Entregue")
}

// No limite, o aviso espera: acordar só gastaria um pedido recusado. Vale também no servidor que acabou de subir, e o
// aviso sai uma vez quando o Claude Code volta.
func TestLimiteSeguraOAvisoDoOrquestrador(t *testing.T) {
	c := novaCenaParado(t)
	orq := hooksDe(c.b, filepath.Join(c.r.Dir, "settings.json"))
	volta := time.Now().Add(time.Hour)
	escrever(t, c.b.sessao(c.r.WS, c.r.Agente, "orq-1", "startup"),
		regCota(volta.Unix(), time.Now())+"\n"+regTela(telaArmada, time.Now())+"\n")
	disparar(c.b, orq, "StopFailure", map[string]any{"error": rateLimitErro})
	c.entregar()

	antes := c.armadas()
	c.seguro(c.aguardarOrq(), antes)

	c = c.reiniciar()
	antes = c.armadas()
	veio := c.aguardarOrq()
	c.seguro(veio, antes)

	disparar(c.b, hooksDe(c.b, filepath.Join(c.r.Dir, "settings.json")), "UserPromptSubmit",
		map[string]any{"prompt": "Your claude.ai usage limit has reset. Continue the task you were working on when the limit was reached."})
	for fim := time.Now().Add(10 * time.Second); ; {
		c.olhar()
		select {
		case x := <-veio:
			if !strings.Contains(x, "RESUMO") || len(c.b.pendentes(c.r.WS, c.r.Agente)) != 0 {
				t.Fatalf("aviso: %q", x)
			}
			return
		case <-time.After(10 * time.Millisecond):
		}
		if time.Now().After(fim) {
			t.Fatal("o limite voltou e o aviso não saiu")
		}
	}
}

// Erro que não é o limite não segura: o aviso novo acorda.
func TestErroNaoSeguraOAvisoDoOrquestrador(t *testing.T) {
	c := novaCenaParado(t)
	disparar(c.b, hooksDe(c.b, filepath.Join(c.r.Dir, "settings.json")), "StopFailure", map[string]any{"error": "server_error"})
	c.entregar()
	if x := vem(t, c.aguardarOrq()); !strings.Contains(x, "RESUMO") {
		t.Fatalf("aviso: %q", x)
	}
}

func TestLimiteSegura(t *testing.T) {
	agora := time.Now()
	for nome, x := range map[string]struct {
		l    limiteAgente
		quer bool
	}{
		"sem limite":                   {limiteAgente{}, false},
		"continua sozinho, sem a hora": {limiteAgente{situacao: limiteEsperando, sozinho: true}, true},
		"sozinho, a hora já passou":    {limiteAgente{situacao: limiteEsperando, sozinho: true, volta: agora.Add(-time.Minute)}, true},
		"desligada, antes da hora":     {limiteAgente{situacao: limiteEsperando, volta: agora.Add(time.Minute)}, true},
		"cancelada, depois da hora":    {limiteAgente{situacao: limiteCancelada, volta: agora.Add(-time.Minute)}, false},
		"desligada, hora não lida":     {limiteAgente{situacao: limiteEsperando, desde: agora}, true},
		"desligada, hora que não vem":  {limiteAgente{situacao: limiteEsperando, desde: agora.Add(-time.Minute)}, false},
		"desistiu, sem a hora":         {limiteAgente{situacao: limiteParou}, false},
		"falta o Enter":                {limiteAgente{situacao: limiteEnter, volta: agora.Add(-time.Hour)}, false},
	} {
		if got := x.l.segura(agora); got != x.quer {
			t.Errorf("%s: %t", nome, got)
		}
	}
}
