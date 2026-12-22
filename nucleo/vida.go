package main

import (
	"sync"
	"syscall"
	"time"
)

// Vida: a conta dos agentes vivos (orquestradores, ajudantes e a conexão do app). Quando a conta chega a zero, arma
// um timer de Espera; se alguém entra antes, desarma; se o timer acaba, chama sair uma única vez.
// A conta é um conjunto de chaves (ex.: "<projeto>|A3", "app"): o fim avisado duas vezes não desconta dois.
type Vida struct {
	Espera time.Duration
	// Depois: o relógio (o teste troca por um fake); devolve a função que desarma.
	Depois func(d time.Duration, f func()) (parar func())

	sair  func()
	mu    sync.Mutex
	vivos map[string]bool
	arme  *arme // timer armado; nil = desarmado
	saiu  bool
}

type arme struct{ parar func() }

func NovaVida(espera time.Duration, sair func()) *Vida {
	return &Vida{Espera: espera, sair: sair, vivos: map[string]bool{},
		Depois: func(d time.Duration, f func()) func() {
			t := time.AfterFunc(d, f)
			return func() { t.Stop() }
		}}
}

// Entrar: conta a chave e desarma o timer. false = o prazo já venceu e o servidor está saindo.
func (v *Vida) Entrar(chave string) bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.saiu {
		return false
	}
	v.vivos[chave] = true
	if v.arme != nil {
		v.arme.parar()
		v.arme = nil
	}
	return true
}

// Sair: desconta a chave. Com a conta zerada arma o timer, mesmo se a chave não estava na conta: assim o servidor
// que sobe e não readota ninguém usa Sair("") para começar a contar o prazo.
func (v *Vida) Sair(chave string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	delete(v.vivos, chave)
	if v.saiu || v.arme != nil || len(v.vivos) > 0 {
		return
	}
	a := &arme{}
	v.arme = a
	a.parar = v.Depois(v.Espera, func() { v.vencer(a) })
}

// vencer: o timer que perdeu a corrida para um Entrar já não é o arme atual e não faz nada.
func (v *Vida) vencer(a *arme) {
	v.mu.Lock()
	vale := v.arme == a && !v.saiu
	v.saiu = v.saiu || vale
	v.mu.Unlock()
	if vale {
		v.sair()
	}
}

// inicioProc: hora de criação do processo (FILETIME) se ele está vivo; 0 se morreu.
func inicioProc(pid int) uint64 {
	h, err := syscall.OpenProcess(0x1000, false, uint32(pid)) // PROCESS_QUERY_LIMITED_INFORMATION
	if err != nil {
		return 0
	}
	defer syscall.CloseHandle(h)
	var code uint32
	if syscall.GetExitCodeProcess(h, &code) != nil || code != 259 { // STILL_ACTIVE
		return 0
	}
	var c, e, k, u syscall.Filetime
	if syscall.GetProcessTimes(h, &c, &e, &k, &u) != nil {
		return 0
	}
	return uint64(c.HighDateTime)<<32 | uint64(c.LowDateTime)
}
