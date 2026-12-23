package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

// Comando: o que abrir (o mesmo para o run.ps1 no wt e para o pty do app). Env nil herda o ambiente.
type Comando struct {
	Exe  string
	Args []string
	Env  []string
	Cwd  string
}

// Evento: mudança avisada entre as peças do servidor. WS é o id do workspace.
type Evento struct {
	Tipo   string
	WS     string
	Agente int64
	chave  string // no "abrir": a do agente. Só em memória, a caminho do app
}

var (
	procCriarEvento = kernel32.NewProc("CreateEventW")
	procSinalizar   = kernel32.NewProc("SetEvent")
	procEsperarUm   = kernel32.NewProc("WaitForMultipleObjects")
)

// procHandle: um processo com o handle segurado. Enquanto o handle está aberto o Windows não reaproveita o PID.
type procHandle struct {
	pid    uint32
	inicio uint64 // FILETIME de criação

	mu      sync.Mutex
	h       syscall.Handle // 0 depois do fim ou do fechar
	cancela syscall.Handle // evento que solta a espera sem avisar o fim
}

func (p *procHandle) PID() int       { return int(p.pid) }
func (p *procHandle) Inicio() uint64 { return p.inicio }

// procAbrir inicia o comando e chama fim(código de saída) numa goroutine quando o processo termina (pode ser antes de
// procAbrir devolver).
func procAbrir(c Comando, fim func(codigo int)) (*procHandle, error) {
	cmd := exec.Command(c.Exe, c.Args...)
	cmd.Env, cmd.Dir = c.Env, c.Cwd
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	// o os.Process ainda segura o processo, então o pid é dele até o Release
	p, err := procAdotar(cmd.Process.Pid, 0, time.Time{}, fim)
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, err
	}
	_ = cmd.Process.Release()
	return p, nil
}

// procAdotar segura o handle de um processo que já existe. inicio != 0 tem de bater com a hora de criação dele
// (reconciliação); 0 aceita a que o Windows disser (o olá só traz o pid). depoisDe não zero recusa processo criado
// antes: o pid do olá já foi reaproveitado, ou é de outro.
func procAdotar(pid int, inicio uint64, depoisDe time.Time, fim func(codigo int)) (*procHandle, error) {
	// SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE
	h, err := syscall.OpenProcess(0x100000|0x1000|0x0001, false, uint32(pid))
	if err != nil {
		return nil, fmt.Errorf("abrir o processo %d: %w", pid, err)
	}
	criado, err := procCriacao(h)
	switch {
	case err != nil:
	case inicio != 0 && criado != inicio:
		err = fmt.Errorf("o pid %d é de outro processo (hora de criação diferente)", pid)
	case !depoisDe.IsZero() && procHora(criado).Before(depoisDe):
		err = fmt.Errorf("o pid %d foi criado antes de %s", pid, depoisDe.Format(time.RFC3339Nano))
	}
	var cancela uintptr
	if err == nil {
		var e error
		if cancela, _, e = procCriarEvento.Call(0, 1, 0, 0); cancela == 0 {
			err = e
		}
	}
	if err != nil {
		syscall.CloseHandle(h)
		return nil, err
	}
	p := &procHandle{pid: uint32(pid), inicio: criado, h: h, cancela: syscall.Handle(cancela)}
	go p.esperar([2]syscall.Handle{h, p.cancela}, fim)
	return p, nil
}

// esperar é o único que fecha os handles: fechar um handle com espera em cima dele é indefinido no Windows.
func (p *procHandle) esperar(hs [2]syscall.Handle, fim func(int)) {
	r, _, err := procEsperarUm.Call(2, uintptr(unsafe.Pointer(&hs[0])), 0, syscall.INFINITE)
	codigo := uint32(0)
	terminou := r == 0 // hs[0] sinalizado
	if terminou && syscall.GetExitCodeProcess(hs[0], &codigo) != nil {
		codigo = ^uint32(0)
	}
	p.mu.Lock()
	cancelado := p.h == 0
	p.h = 0
	syscall.CloseHandle(hs[0])
	syscall.CloseHandle(hs[1])
	p.mu.Unlock()
	switch {
	case cancelado:
	case terminou:
		fim(int(codigo))
	default:
		fmt.Fprintf(os.Stderr, "nucleo: a espera do processo %d falhou: %v\n", p.pid, err)
	}
}

// Fechar solta o handle sem matar; o fim não é mais avisado.
func (p *procHandle) Fechar() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.h != 0 {
		p.h = 0
		procSinalizar.Call(uintptr(p.cancela))
	}
}

// Matar derruba o processo e os descendentes (código de saída 1); o fim chega pelo callback. Depois do fim ou do
// Fechar não faz nada.
// shortcut: acha os filhos pelo pid do pai; neto cujo pai intermediário já tinha saído escapa. Se aparecer, usar um
// job object por agente (cuidado: barra o CREATE_BREAKAWAY_FROM_JOB do "nucleo subir").
func (p *procHandle) Matar() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.h == 0 {
		return nil
	}
	err := procTerminar(p.h) // o pai primeiro, para não criar mais filhos
	mortos := map[uint32]uint64{p.pid: p.inicio}
	var abertos []syscall.Handle // seguram os pids até o fim da varredura
	defer func() {
		for _, h := range abertos {
			syscall.CloseHandle(h)
		}
	}()
	for achou := true; achou; {
		achou = false
		snap, e := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
		if e != nil {
			return errors.Join(err, e)
		}
		var it syscall.ProcessEntry32
		it.Size = uint32(unsafe.Sizeof(it))
		for e = syscall.Process32First(snap, &it); e == nil; e = syscall.Process32Next(snap, &it) {
			pai, ok := mortos[it.ParentProcessID]
			if _, ja := mortos[it.ProcessID]; !ok || ja {
				continue
			}
			h, e := syscall.OpenProcess(0x100000|0x1000|0x0001, false, it.ProcessID)
			if e != nil {
				continue // já saiu
			}
			abertos = append(abertos, h)
			criado, e := procCriacao(h)
			if e != nil || criado < pai { // filho de um dono antigo do mesmo pid
				continue
			}
			mortos[it.ProcessID], achou = criado, true
			err = errors.Join(err, procTerminar(h))
		}
		syscall.CloseHandle(snap)
	}
	return err
}

// procTerminar: erro em processo que já saiu não é erro.
func procTerminar(h syscall.Handle) error {
	err := syscall.TerminateProcess(h, 1)
	if err != nil {
		if r, _ := syscall.WaitForSingleObject(h, 100); r == syscall.WAIT_OBJECT_0 {
			return nil
		}
	}
	return err
}

func procCriacao(h syscall.Handle) (uint64, error) {
	var c, e, k, u syscall.Filetime
	if err := syscall.GetProcessTimes(h, &c, &e, &k, &u); err != nil {
		return 0, err
	}
	return uint64(c.HighDateTime)<<32 | uint64(c.LowDateTime), nil
}

func procHora(ft uint64) time.Time {
	f := syscall.Filetime{LowDateTime: uint32(ft), HighDateTime: uint32(ft >> 32)}
	return time.Unix(0, f.Nanoseconds())
}
