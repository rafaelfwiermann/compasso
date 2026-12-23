package main

import (
	"sync/atomic"
	"testing"
)

// Trabalho novo chegando enquanto alguém espera: com o sync.WaitGroup, isto dá panic.
func TestTrabalhoFundoRecebeEnquantoEspera(t *testing.T) {
	var f trabalhoFundo
	var feitos atomic.Int32
	chegando := make(chan struct{})
	go func() {
		defer close(chegando)
		for range 20000 {
			f.Go(func() { feitos.Add(1) })
		}
	}()
	for esperando := true; esperando; {
		select {
		case <-chegando:
			esperando = false
		default:
		}
		f.Wait()
	}
	if n := feitos.Load(); n != 20000 {
		t.Fatalf("o Wait voltou com %d de 20000 feitos", n)
	}
}
