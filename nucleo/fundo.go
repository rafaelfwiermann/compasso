package main

// O trabalho de fundo do servidor: conta o que está rodando e deixa esperar tudo acabar.

import "sync"

// trabalhoFundo: como o sync.WaitGroup, mas aceita trabalho novo com alguém no Wait. O WaitGroup dá panic nisso, e com o
// servidor de pé (os testes esperam assim) um pedido ou o fim de um processo pode chegar a qualquer hora.
type trabalhoFundo struct {
	mu     sync.Mutex
	n      int
	acabou chan struct{} // só com alguém esperando; fecha quando não sobra nada
}

func (f *trabalhoFundo) Go(g func()) {
	f.mu.Lock()
	f.n++
	f.mu.Unlock()
	go func() {
		defer f.fim()
		g()
	}()
}

func (f *trabalhoFundo) fim() {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.n--; f.n == 0 && f.acabou != nil {
		close(f.acabou)
		f.acabou = nil
	}
}

// Wait volta quando não há nada rodando, mesmo que logo depois chegue mais.
func (f *trabalhoFundo) Wait() {
	f.mu.Lock()
	if f.n == 0 {
		f.mu.Unlock()
		return
	}
	if f.acabou == nil {
		f.acabou = make(chan struct{})
	}
	acabou := f.acabou
	f.mu.Unlock()
	<-acabou
}
