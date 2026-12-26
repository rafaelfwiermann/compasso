package main

// Medida do computador para a fila de ajudantes: memória física livre e processador na média de 1 minuto.
// O servidor lê a cada 5 s e confere a fila em seguida; a regra que usa a medida fica em fila.go. O prazo das perguntas
// (pergunta.go) é conferido no mesmo passo.

import (
	"fmt"
	"math"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

const (
	leituraCada    = 5 * time.Second
	leiturasJanela = int(time.Minute/leituraCada) + 1 // a 1ª e a última ficam a 1 min
)

// Amostra é uma leitura crua: memória em bytes e os contadores de processador, que só crescem.
type Amostra struct {
	Livre, Total uint64
	Parado, Tudo uint64 // tempo ocioso e tempo total, somados os processadores
}

// Medida é o que a regra da fila olha.
type Medida struct {
	Livre, Total uint64 // bytes de memória física
	Processador  int    // média de 1 min, em %
	TemMedia     bool   // false: ainda não há 1 min de leituras, e Processador não vale
	Erro         error  // a última leitura falhou, e o resto não vale
}

type medidor struct {
	trava  sync.Mutex
	janela []Amostra
	erro   error
}

var (
	pMemoria = kernel32.NewProc("GlobalMemoryStatusEx")
	pTempos  = kernel32.NewProc("GetSystemTimes")
)

// estadoMemoria: MEMORYSTATUSEX; o resto é arquivo de paginação e espaço virtual.
type estadoMemoria struct {
	Tamanho, Carga uint32
	Total, Livre   uint64
	_              [5]uint64
}

func lerWindows() (Amostra, error) {
	m := estadoMemoria{Tamanho: uint32(unsafe.Sizeof(estadoMemoria{}))}
	if ok, _, err := pMemoria.Call(uintptr(unsafe.Pointer(&m))); ok == 0 {
		return Amostra{}, fmt.Errorf("GlobalMemoryStatusEx: %w", err)
	}
	var parado, nucleo, usuario syscall.Filetime
	if ok, _, err := pTempos.Call(uintptr(unsafe.Pointer(&parado)), uintptr(unsafe.Pointer(&nucleo)),
		uintptr(unsafe.Pointer(&usuario))); ok == 0 {
		return Amostra{}, fmt.Errorf("GetSystemTimes: %w", err)
	}
	n := func(f syscall.Filetime) uint64 { return uint64(f.HighDateTime)<<32 | uint64(f.LowDateTime) }
	// o tempo de kernel já inclui o ocioso
	return Amostra{Livre: m.Livre, Total: m.Total, Parado: n(parado), Tudo: n(nucleo) + n(usuario)}, nil
}

// medir faz uma leitura e a guarda. A falha vai para o log uma vez, até a leitura voltar.
func (n *Nucleo) medir() {
	a, err := n.Medir()
	m := &n.medidor
	m.trava.Lock()
	nova := err != nil && m.erro == nil
	m.erro = err
	if err != nil {
		m.janela = nil // a média recomeça: não mistura com o que veio antes do buraco
	} else {
		m.janela = append(m.janela, a)
		m.janela = m.janela[max(0, len(m.janela)-leiturasJanela):]
	}
	m.trava.Unlock()
	if nova {
		n.evento(n.Casa, map[string]any{"ev": "medida", "erro": err.Error()})
	}
}

// medida é o retrato das leituras guardadas. Antes da 1ª (só antes do Iniciar) vem zerado.
func (n *Nucleo) medida() Medida {
	m := &n.medidor
	m.trava.Lock()
	defer m.trava.Unlock()
	if m.erro != nil || len(m.janela) == 0 {
		return Medida{Erro: m.erro}
	}
	velha, nova := m.janela[0], m.janela[len(m.janela)-1]
	r := Medida{Livre: nova.Livre, Total: nova.Total, TemMedia: len(m.janela) == leiturasJanela}
	if tudo := nova.Tudo - velha.Tudo; r.TemMedia && tudo > 0 {
		r.Processador = int(math.Round(100 * (1 - float64(nova.Parado-velha.Parado)/float64(tudo))))
	}
	return r
}

// comecarMedida lê e confere a fila já, e segue até o Soltar ou o Parar. Fora do fundo(): o n.fila é do trabalho que acaba,
// e quem espera por ele nunca voltaria.
func (n *Nucleo) comecarMedida() {
	n.medir()
	n.conferirFila()
	n.conferirPerguntas()
	go func() {
		t := time.NewTicker(n.Leitura)
		defer t.Stop()
		n.lacoMedida(t.C)
	}()
}

func (n *Nucleo) lacoMedida(tique <-chan time.Time) {
	for {
		select {
		case <-n.ctx.Done():
			return
		case <-tique:
			n.medir()
			// no fundo, para o Parar esperar por ela, e uma por vez: com a máquina cheia, uma pode passar de 5 s
			pronto := make(chan struct{})
			n.fundo(func() { defer close(pronto); n.conferirFila(); n.conferirPerguntas(); n.soltarVazios() })
			select {
			case <-pronto:
			case <-n.ctx.Done():
				return
			}
		}
	}
}
