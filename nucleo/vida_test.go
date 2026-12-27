package main

import (
	"fmt"
	"log"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// TestMain: o binário de teste também faz o papel de processo que dorme até ser morto, e o de dono de job.
func TestMain(m *testing.M) {
	if os.Getenv("NUCLEO_TESTE_DORME") == "1" {
		time.Sleep(time.Minute)
		return
	}
	if pids := os.Getenv("NUCLEO_TESTE_JOB"); pids != "" {
		donoDoJob(pids)
		return
	}
	if nome := os.Getenv(envMCPDeMentira); nome != "" { // mcps_real_test.go
		mcpDeMentira(nome)
		return
	}
	if pasta := os.Getenv(envAmbiente); pasta != "" { // contas_test.go
		anotarAmbiente(pasta)
		return
	}
	if ehCodex(os.Args[0]) { // codex_falso_test.go
		rodarCodexFalso()
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "hook-codex" { // codex_real_test.go
		if err := hookDoCodex(os.Stdin, os.Stdout); err != nil {
			log.Fatal(err)
		}
		return
	}
	if os.Getenv("COMPASSO_TESTE_ECO") == "1" { // linha_test.go
		fmt.Print(strings.Join(os.Args[1:], "|"))
		return
	}
	if saida := os.Getenv("NUCLEO_TESTE_ATALHO"); saida != "" { // atalho_test.go
		_ = gravarAtomico(saida, strings.Join(semProjetoDoAtalho(atalhoDeOrigem(), os.Args[2:]), "|"))
		return
	}
	// rodado de dentro de um agente, o teste herdaria o endereço e a chave do compasso aberto, e falaria com ele
	if os.Getenv("PAINEL_CLI") == "" { // o filho do painel_foco_test.go recebe as dele
		for _, v := range []string{"COMPASSO_URL", envChave, "COMPASSO_WS", "COMPASSO_AGENTE"} {
			_ = os.Unsetenv(v)
		}
	}
	os.Exit(comGuarda(m.Run)) // guarda_ia_test.go
}

func encerrou(sai chan struct{}, d time.Duration) bool {
	select {
	case <-sai:
		return true
	case <-time.After(d):
		return false
	}
}

// relogioFake: guarda os timers armados; vencer(i) dispara o i-ésimo mesmo que desarmado (a corrida real).
type relogioFake struct {
	mu     sync.Mutex
	ds     []time.Duration
	fs     []func()
	parado []bool
	espera time.Duration
}

func vidaFake() (*Vida, *relogioFake, *int) {
	r, saidas := &relogioFake{}, new(int)
	v := NovaVida(30*time.Second, func() { *saidas++ })
	v.Depois = r.depois
	return v, r, saidas
}

func (r *relogioFake) depois(d time.Duration, f func()) func() {
	r.mu.Lock()
	defer r.mu.Unlock()
	i := len(r.fs)
	r.fs, r.parado, r.ds, r.espera = append(r.fs, f), append(r.parado, false), append(r.ds, d), d
	return func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.parado[i] = true
	}
}

// vencerAte dispara, uma vez, os prazos armados de até max e espera o trabalho de fundo que eles soltaram.
func (r *relogioFake) vencerAte(n *Nucleo, max time.Duration) {
	r.vencer(n, func(d time.Duration) bool { return d <= max })
}

func (r *relogioFake) vencer(n *Nucleo, vale func(time.Duration) bool) {
	r.soltar(vale)
	n.fila.Wait()
}

// vivos: quantos prazos ainda podem vencer.
func (r *relogioFake) vivos(vale func(time.Duration) bool) (n int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i, d := range r.ds {
		if vale(d) && !r.parado[i] {
			n++
		}
	}
	return n
}

// armou espera haver um prazo de d à espera de vencer.
func (r *relogioFake) armou(t *testing.T, d time.Duration) {
	t.Helper()
	for fim := time.Now().Add(paciencia); time.Now().Before(fim); time.Sleep(time.Millisecond) {
		r.mu.Lock()
		for i := range r.ds {
			if r.ds[i] == d && !r.parado[i] {
				r.mu.Unlock()
				return
			}
		}
		r.mu.Unlock()
	}
	t.Fatal("ninguém armou o prazo de", d)
}

// armados: os prazos de d que há agora, vencidos ou não, para disparar depois de outros nascerem.
func (r *relogioFake) armados(d time.Duration) (fs []func()) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i, f := range r.fs {
		if r.ds[i] == d {
			fs = append(fs, f)
		}
	}
	return fs
}

// soltar dispara os prazos sem esperar o trabalho de fundo.
func (r *relogioFake) soltar(vale func(time.Duration) bool) {
	r.mu.Lock()
	var fs []func()
	for i, f := range r.fs {
		if !r.parado[i] && vale(r.ds[i]) {
			fs, r.parado[i] = append(fs, f), true
		}
	}
	r.mu.Unlock()
	for _, f := range fs {
		f()
	}
}

func TestVidaSaiQuandoZeraEVence(t *testing.T) {
	v, r, saidas := vidaFake()
	v.Entrar("O1")
	v.Entrar("A2")
	v.Sair("O1")
	v.Sair("O1") // fim repetido não desconta o A2
	if len(r.fs) != 0 {
		t.Fatal("armou com ajudante vivo")
	}
	v.Sair("A2")
	v.Sair("A2")
	if len(r.fs) != 1 || r.espera != 30*time.Second || *saidas != 0 {
		t.Fatalf("esperava 1 timer de 30 s sem sair: %d %v %d", len(r.fs), r.espera, *saidas)
	}
	r.fs[0]()
	r.fs[0]()
	if *saidas != 1 {
		t.Fatalf("saídas = %d, queria 1", *saidas)
	}
	if v.Entrar("O3") {
		t.Fatal("Entrar depois de vencido deve devolver false")
	}
}

func TestVidaNaoSaiSeVoltaAntes(t *testing.T) {
	v, r, saidas := vidaFake()
	v.Sair("") // servidor sem ninguém
	v.Entrar("O1")
	if len(r.parado) != 1 || !r.parado[0] {
		t.Fatal("Entrar não desarmou o timer")
	}
	r.fs[0]() // venceu ao mesmo tempo em que o O1 entrou
	v.Sair("O1")
	r.fs[0]() // o timer velho não vale pelo novo
	if *saidas != 0 || len(r.fs) != 2 {
		t.Fatalf("saídas %d, timers %d", *saidas, len(r.fs))
	}
	r.fs[1]()
	if *saidas != 1 {
		t.Fatal("o timer novo deveria encerrar")
	}
}

func TestVidaRelogioReal(t *testing.T) {
	sai := make(chan struct{})
	v := NovaVida(20*time.Millisecond, func() { close(sai) })
	v.Sair("")
	if !encerrou(sai, paciencia) {
		t.Fatal("o timer real não venceu")
	}
}
