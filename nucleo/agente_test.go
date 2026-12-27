package main

// A vida dos agentes: morte sem entrega, abridor lento, readoção, olá atrasado e a árvore de processos.

import (
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// TestAncoraHelper não é teste: a âncora que, depois do olá, deixa um neto órfão (o processo do meio sai).
func TestAncoraHelper(t *testing.T) {
	arq := os.Getenv("ANCORA_ARQ")
	abrir := func(modo string) *exec.Cmd {
		c := exec.Command(os.Args[0], "-test.run=^TestAncoraHelper$")
		c.Env = append(os.Environ(), "ANCORA_HELPER="+modo)
		return c
	}
	switch os.Getenv("ANCORA_HELPER") {
	case "ancora":
		for fim := time.Now().Add(time.Minute); time.Now().Before(fim); time.Sleep(20 * time.Millisecond) {
			if _, err := os.Stat(arq + ".ja"); err == nil {
				_ = abrir("meio").Run()
				time.Sleep(time.Until(fim))
			}
		}
		os.Exit(0)
	case "casca": // roda um comando como a CLI: por um shell
		for fim := time.Now().Add(time.Minute); time.Now().Before(fim); time.Sleep(20 * time.Millisecond) {
			if _, err := os.Stat(arq + ".ja"); err == nil {
				linha := strings.Split(os.Getenv("ANCORA_CASCA"), "\n")
				c := exec.Command(linha[0], linha[1:]...)
				c.Env = append(os.Environ(), "ANCORA_HELPER=folha")
				_ = c.Run()
				time.Sleep(time.Until(fim))
			}
		}
		os.Exit(0)
	case "folha":
		_ = os.WriteFile(arq+".tmp", []byte(strconv.Itoa(os.Getpid())), 0o600)
		_ = os.Rename(arq+".tmp", arq)
		time.Sleep(time.Minute)
		os.Exit(0)
	case "meio":
		c := abrir("neto")
		if c.Start() == nil {
			_ = os.WriteFile(arq+".tmp", []byte(strconv.Itoa(c.Process.Pid)), 0o600)
			_ = os.Rename(arq+".tmp", arq)
		}
		if os.Getenv("ANCORA_FICA") != "" { // o do meio fica: é o filho vivo da âncora
			_ = os.WriteFile(arq+".filho", []byte(strconv.Itoa(os.Getpid())), 0o600)
			time.Sleep(time.Minute)
		}
		os.Exit(0)
	case "neto":
		time.Sleep(time.Minute)
		os.Exit(0)
	}
}

func TestMorteSemEntrega(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	id := b.delegar(orq, "Morrer")
	a := b.ate(r.WS, id, "vivo")
	b.matar(a.ID)
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:001] sem_entrega — A1 saiu (código 1) sem c-deliver") {
		t.Fatal(x)
	}
	recusa(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "x"}, errForaDoCompasso.Error())
	recusa(t, orq, "c-result", map[string]any{"id": id}, "sem_entrega")

	b.mu.Lock()
	b.recusa, b.demora = errors.New("wt não existe"), 200*time.Millisecond // senão o aviso já vem na resposta do c-delegate
	b.mu.Unlock()
	id = b.delegar(orq, "Não abrir")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:002] sem_entrega — A2 não abriu: o terminal dele não chegou a abrir. Delegue de novo se ainda precisar") {
		t.Fatal(x)
	}
	b.ate(r.WS, id, "falhou")

	// o orquestrador morre: o aviso espera ele voltar, com o briefing novo
	b.mu.Lock()
	b.recusa = nil
	b.mu.Unlock()
	id = b.delegar(orq, "Sobreviver")
	a = b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, r.Agente, "orq-1", "startup")
	b.encerrar(r.WS, r.Agente)
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "Sozinho."}, "Entregue")
	recusa(t, orq, "c-prepare-task", map[string]any{"pedido": "x"}, errForaDoCompasso.Error())
	recusa(t, orq, "c-status", nil, errForaDoCompasso.Error()) // nem gasta o aviso do próximo
	r2, _ := b.orq(pedidoOrq{})
	if r2.Comando.Args[0] != "--resume" || r2.Comando.Args[1] != "orq-1" || !strings.HasPrefix(r2.Comando.Args[len(r2.Comando.Args)-1], "Voce e o O1") {
		t.Fatalf("retomar com aviso pendente: %q", r2.Comando.Args)
	}
	if md, _ := os.ReadFile(filepath.Join(r2.Dir, "prompt.md")); r2.Agente != r.Agente || r2.Codigo != "O1" || !strings.Contains(string(md), id+": entrega 1, done") {
		t.Fatal(r2.Codigo, string(md))
	}
	if x := b.aviso(r2.WS, r2.Agente); !strings.Contains(x, "[orq:003] done — Sozinho.") {
		t.Fatal(x)
	}
}

// Abridor preso: c-delegate volta sem esperar por ele, e não há limite de ajudantes.
func TestDezAjudantesAbridorLento(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{})
	b.preso = make(chan struct{})
	var ids []string
	for i := range 10 {
		id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": fmt.Sprint("tarefa ", i)}, "id: "))[1]
		deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo")
		b.mu.Lock()
		abriram := len(b.abs) // o abridor só registra depois de solto
		b.mu.Unlock()
		if abriram != 0 {
			t.Fatalf("c-delegate %d esperou o abridor", i+1)
		}
		ids = append(ids, id)
	}
	close(b.preso)
	for _, id := range ids {
		b.ate(r.WS, id, "vivo")
	}
	if vivos, _ := b.reg(r.WS).reg.AgentesVivos(); len(vivos) != 11 {
		t.Fatalf("%d vivos, quero 10 ajudantes e o orquestrador", len(vivos))
	}
}

// Um Nucleo novo no mesmo banco readota quem está vivo, e dá por sumido quem morreu no meio-tempo.
func TestReadota(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	b := novaBancada(t, casa, projeto, nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{})
	vivo, morto := b.delegar(orq, "Continuar"), b.delegar(orq, "Sumir")
	aVivo, aMorto := b.ate(r.WS, vivo, "vivo"), b.ate(r.WS, morto, "vivo")
	b.parar()
	// o servidor velho, ou um antivírus, pode ainda segurar o processo que morreu: o Windows deixa abri-lo como se vivesse
	preso := regOk(syscall.OpenProcess(syscall.SYNCHRONIZE, false, uint32(aMorto.PID)))(t)
	defer syscall.CloseHandle(preso)
	b.matar(aMorto.ID)
	_ = b.proc[aMorto.ID].Wait()

	aberturas := 0
	b2 := novaBancada(t, casa, projeto, func(n *Nucleo) { n.AoAbrir = func(string, *Registro) error { aberturas++; return nil } })
	if x := b2.ate(r.WS, vivo, "vivo"); x.PID != aVivo.PID {
		t.Fatalf("readotou outro: %+v", x)
	}
	if x := b2.ate(r.WS, morto, "encerrado"); x.MotivoFim != "sumiu" {
		t.Fatalf("sumido: %+v", x)
	}
	if x := b2.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:002] sem_entrega — A2 sumiu") {
		t.Fatal(x)
	}
	orq2 := conectar(t, b2.srv.URL, projeto, fmt.Sprint(r.Agente))
	deve(t, orq2, "c-status", nil, vivo+" | delegada")
	if aberturas != 1 {
		t.Fatal("AoAbrir rodou", aberturas, "vezes")
	}
	deve(t, orq2, "c-close", map[string]any{"id": vivo}, "fechando A1") // o handle readotado mata
	if x := b2.ate(r.WS, vivo, "encerrado"); x.MotivoFim != "c-close" {
		t.Fatalf("%+v", x)
	}
	if abertos, _ := b2.n.global.ServidoresAbertos(); len(abertos) != 1 {
		t.Fatalf("servidores sem fim: %+v", abertos)
	}
}

// Sem olá no prazo → falhou; o olá que chega depois de a task ter outro ajudante é morto.
func TestOlaAtrasado(t *testing.T) {
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })
	r, orq := b.orq(pedidoOrq{})
	b.mu.Lock()
	b.semOla = true
	b.mu.Unlock()
	// o agente guarda a hora sem os milissegundos: este processo só é "mais velho" 1 s depois de nascer
	time.Sleep(time.Until(procHora(inicioProc(os.Getpid())).Add(time.Second)))
	id := b.delegar(orq, "Demorar")
	rel.vencerAte(b.n, b.n.Prazo) // o do orquestrador, já vivo, não faz nada
	velho := b.ate(r.WS, id, "falhou")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "A1 não abriu: não ficou pronto a tempo. Delegue de novo se ainda precisar") {
		t.Fatal(x)
	}
	if cod, corpo := b.ola(r.WS, velho.ID, os.Getpid()); cod != 400 {
		t.Fatal("processo mais velho que o agente deveria ser recusado:", cod, corpo)
	}
	b.mu.Lock()
	b.semOla = false
	b.mu.Unlock()
	deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "A2 abrindo")
	novo := b.ate(r.WS, id, "vivo")
	if cod, corpo := b.ola(r.WS, novo.ID, novo.PID); cod != 200 {
		t.Fatal("olá repetido:", cod, corpo)
	}
	if cod, corpo := b.ola(r.WS, velho.ID, b.processo(velho.ID)); cod != http.StatusGone {
		t.Fatal("olá atrasado:", cod, corpo)
	}
	morto := make(chan struct{})
	go func() { _ = b.proc[velho.ID].Wait(); close(morto) }()
	if !encerrou(morto, paciencia) {
		t.Fatal("o processo duplicado continua vivo")
	}
	b.ate(r.WS, id, "vivo")
}

// O c-close pega também o neto cujo pai já saiu.
func TestCloseMataNetoOrfao(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	arq := filepath.Join(t.TempDir(), "neto")
	b.env = []string{"PROC_HELPER=", "ANCORA_HELPER=ancora", "ANCORA_ARQ=" + arq}
	id := b.delegar(orq, "Deixar neto")
	b.ate(r.WS, id, "vivo")
	escrever(t, arq+".ja", "")
	pid := 0
	for fim := time.Now().Add(paciencia); pid == 0 && time.Now().Before(fim); time.Sleep(10 * time.Millisecond) {
		x, _ := os.ReadFile(arq)
		pid, _ = strconv.Atoi(string(x))
	}
	morreu := make(chan struct{})
	neto, err := procAdotar(pid, 0, time.Time{}, func(int) { close(morreu) })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = neto.Matar() })
	time.Sleep(200 * time.Millisecond) // o do meio sai
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando")
	if !encerrou(morreu, paciencia) {
		t.Fatal("o neto órfão sobreviveu ao c-close")
	}
}

// Âncora que morre sozinha leva o job junto (filho e neto); a recarga solta o job sem matar ninguém.
func TestAncoraMortaLevaOJob(t *testing.T) {
	for _, recarga := range []bool{false, true} {
		b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
		r, orq := b.orq(pedidoOrq{})
		arq := filepath.Join(t.TempDir(), "neto")
		b.env = []string{"PROC_HELPER=", "ANCORA_HELPER=ancora", "ANCORA_ARQ=" + arq, "ANCORA_FICA=1"}
		id := b.delegar(orq, "Ter filho e neto")
		a := b.ate(r.WS, id, "vivo")
		escrever(t, arq+".ja", "")
		var morreram []chan struct{}
		for _, f := range []string{arq, arq + ".filho"} {
			pid := 0
			for fim := time.Now().Add(paciencia); pid == 0 && time.Now().Before(fim); time.Sleep(10 * time.Millisecond) {
				x, _ := os.ReadFile(f)
				pid, _ = strconv.Atoi(string(x))
			}
			morreu := make(chan struct{})
			p, err := procAdotar(pid, 0, time.Time{}, func(int) { close(morreu) })
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = p.Matar() })
			morreram = append(morreram, morreu)
		}
		if recarga {
			b.parar()
		} else {
			b.matar(a.ID)
		}
		for i, m := range morreram {
			quem := []string{"neto", "filho"}[i]
			if recarga && encerrou(m, 500*time.Millisecond) {
				t.Fatalf("a recarga matou o %s", quem)
			}
			if !recarga && !encerrou(m, paciencia) {
				t.Errorf("o %s sobreviveu à âncora morta", quem)
			}
		}
	}
}
