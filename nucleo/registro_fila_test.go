package main

import (
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

func regEsperando(t *testing.T, r *Registro, o RegAgente) (RegTask, RegAgente) {
	t.Helper()
	tk := regOk(r.CriarTask(o.MissaoID, o.ID, "esperar a vez"))(t)
	return tk, regOk(r.EntrarNaFila(regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t).ID))(t)
}

func regCodigosFila(t *testing.T, r *Registro) (cs []string) {
	t.Helper()
	for _, a := range regOk(r.Fila())(t) {
		cs = append(cs, fmt.Sprintf("M%d%s", a.MissaoID, a.Codigo()))
	}
	return cs
}

func TestFilaOrdemEContagem(t *testing.T) {
	r, m, o := regTeste(t)
	regAjudante(t, r, o) // A1 abre direto: não espera
	tk, a2 := regEsperando(t, r, o)
	m2 := regOk(r.CriarMissao("Outra", ""))(t)
	o2 := regOk(r.CriarOrquestrador(m2.ID, regNovoTeste))(t)
	regEsperando(t, r, o2)
	regEsperando(t, r, o)
	if !a2.NaFila() || a2.Estado != "abrindo" || a2.FilaEm != a2.CriadoEm {
		t.Fatalf("na fila: %+v", a2)
	}
	regQuer(t, r, tk.ID, "delegada")
	// o relógio do Windows andou para trás: a ordem de chegada não muda
	regOk(r.db.Exec("UPDATE agente SET fila_em = '2030-01-01T00:00:00-03:00' WHERE id = ?", a2.ID))(t)
	if got := regCodigosFila(t, r); !reflect.DeepEqual(got, []string{"M1A2", "M2A1", "M1A3"}) {
		t.Fatalf("fila: %v", got)
	}
	for missao, quer := range map[int64]int{0: 3, m.ID: 2, m2.ID: 1} {
		if n := regOk(r.ContarFila(missao))(t); n != quer {
			t.Fatalf("missão %d: %d na fila, quero %d", missao, n, quer)
		}
	}
	if _, err := r.Delegar(tk.ID, o.ID, regNovoTeste); err == nil || !strings.Contains(err.Error(), "já tem A2") {
		t.Fatalf("delegou de novo quem está na fila: %v", err)
	}
}

func TestFilaSairParaAbrir(t *testing.T) {
	r, _, o := regTeste(t)
	tk, a := regEsperando(t, r, o)
	regOk(r.db.Exec("UPDATE agente SET fila_em = 'antes', criado_em = 'antes' WHERE id = ?", a.ID))(t)
	a = regOk(r.AbrirDaFila(a.ID))(t)
	if a.NaFila() || a.FilaEm != "" || a.Estado != "abrindo" || a.CriadoEm == "antes" {
		t.Fatalf("saiu para abrir: %+v", a)
	}
	regQuer(t, r, tk.ID, "delegada")
	_, err := r.AbrirDaFila(a.ID)
	regInvalida(t, err)
	_, err = r.TirarDaFila(a.ID, "c-close", "tarde")
	regInvalida(t, err)
	if f := regCodigosFila(t, r); len(f) != 0 {
		t.Fatalf("fila: %v", f)
	}
	regOk(r.Ola(a.ID, 10, 1))(t) // daqui em diante, um ajudante como os outros
	_, err = r.EntrarNaFila(a.ID)
	regInvalida(t, err)
	regOk(r.Entregar(a.ID, "done", "ok"))(t)
	regQuer(t, r, tk.ID, "done")
}

func TestFilaSairSemAbrir(t *testing.T) {
	r, _, o := regTeste(t)
	for _, motivo := range []string{"c-close", "app", "sumiu"} {
		tk, a := regEsperando(t, r, o)
		if _, err := r.TirarDaFila(a.ID, "prazo", "x"); err == nil || !regOk(r.Agente(a.ID))(t).NaFila() {
			t.Fatalf("motivo inválido: %v", err)
		}
		aviso := a.Codigo() + " saiu (" + motivo + ")"
		a = regOk(r.TirarDaFila(a.ID, motivo, aviso))(t)
		if a.Estado != "falhou" || a.MotivoFim != motivo || a.FecharEm == "" || a.FimEm == "" || a.NaFila() {
			t.Fatalf("%s: %+v", motivo, a)
		}
		if x := regOk(r.Task(tk.ID))(t); x.Estado != "sem_entrega" || x.Motivo != aviso {
			t.Fatalf("task: %+v", x)
		}
		if ms := regOk(r.Pendentes(o.ID))(t); ms[len(ms)-1].Tipo != "falhou_abrir" || !strings.Contains(ms[len(ms)-1].Texto, aviso) {
			t.Fatalf("aviso: %+v", ms)
		}
		avisos := len(regOk(r.Pendentes(o.ID))(t))
		_, err := r.TirarDaFila(a.ID, motivo, aviso)
		regInvalida(t, err)
		_, err = r.AbrirDaFila(a.ID)
		regInvalida(t, err)
		if n := len(regOk(r.Pendentes(o.ID))(t)); n != avisos {
			t.Fatalf("sair duas vezes avisou de novo: %d, eram %d", n, avisos)
		}
		// reaberto, abre direto: não volta para a fila
		if a = regOk(r.Reabrir(a.ID, "app"))(t); a.NaFila() || a.FilaEm != "" {
			t.Fatalf("reaberto: %+v", a)
		}
		regOk(r.Falhou(a.ID, "prazo"))(t)
		regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t) // a task pode ser delegada de novo
	}
	if _, err := r.TirarDaFila(999, "app", "x"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("agente que não existe: %v", err)
	}
}

// Quatro saídas ao mesmo tempo, por duas conexões: uma só vale, e o estado final é o dela.
func TestFilaSaidasAoMesmoTempo(t *testing.T) {
	p := filepath.Join(t.TempDir(), "compasso.db")
	r1, r2 := regOk(abrirRegistro(p))(t), regOk(abrirRegistro(p))(t)
	t.Cleanup(func() { r1.Fechar(); r2.Fechar() })
	m := regOk(r1.CriarMissao("Limpeza", ""))(t)
	o := regOk(r1.CriarOrquestrador(m.ID, regNovoTeste))(t)
	for range 25 {
		tk, a := regEsperando(t, r1, o)
		saidas := []func() (RegAgente, error){
			func() (RegAgente, error) { return r1.AbrirDaFila(a.ID) },
			func() (RegAgente, error) { return r2.AbrirDaFila(a.ID) },
			func() (RegAgente, error) { return r1.TirarDaFila(a.ID, "c-close", "saiu") },
			func() (RegAgente, error) { return r2.TirarDaFila(a.ID, "app", "saiu") },
		}
		ficou, erros := make([]RegAgente, len(saidas)), make([]error, len(saidas))
		largada, fim := make(chan struct{}), sync.WaitGroup{}
		for i, f := range saidas {
			fim.Go(func() { <-largada; ficou[i], erros[i] = f() })
		}
		close(largada)
		fim.Wait()
		valeu := -1
		for i, err := range erros {
			switch {
			case err == nil && valeu >= 0:
				t.Fatalf("valeram a %d e a %d", valeu, i)
			case err == nil:
				valeu = i
			default:
				regInvalida(t, err)
			}
		}
		if valeu < 0 {
			t.Fatal("nenhuma valeu")
		}
		if x := regOk(r1.Agente(a.ID))(t); !reflect.DeepEqual(x, ficou[valeu]) || x.NaFila() {
			t.Fatalf("ficou %+v, quem valeu devolveu %+v", x, ficou[valeu])
		}
		regQuer(t, r1, tk.ID, map[bool]string{true: "delegada", false: "sem_entrega"}[valeu < 2])
	}
}
