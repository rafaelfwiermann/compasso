package main

// Recarga do canal dev (docs/arquitetura-v2.md, 7): o servidor velho abre o exe que o dev.ps1 trocou como filho e sai sem
// matar os agentes; o novo espera a porta, readota pelo registro (Iniciar) e grava o evento "recarga" com o tempo.

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"syscall"
	"time"
)

// envRecarga: "<UnixNano do pedido> <pid do velho> <porta>", do servidor velho para o novo.
const envRecarga = "COMPASSO_RECARGA"

var (
	veioDe       struct{ t0, pid int64 } // no servidor novo: de qual recarga ele nasceu (zero = nenhuma)
	recarregando sync.Map                // *Nucleo que está saindo por recarga
)

// init espera o velho soltar a porta antes de o main tentar escutar.
func init() {
	v := os.Getenv(envRecarga)
	if v == "" {
		return
	}
	_ = os.Unsetenv(envRecarga) // os agentes que este servidor abrir não herdam
	var porta int
	if _, err := fmt.Sscan(v, &veioDe.t0, &veioDe.pid, &porta); err != nil {
		return
	}
	for fim := time.Now().Add(2 * time.Second); time.Now().Before(fim); time.Sleep(50 * time.Millisecond) {
		if ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", porta)); err == nil {
			ln.Close()
			return
		}
	}
}

// recarregar: POST /interno/recarregar. 503 = o servidor já está saindo.
func (n *Nucleo) recarregar(w http.ResponseWriter, _ *http.Request) {
	t0 := time.Now()
	v := n.vida
	v.mu.Lock()
	saindo := v.saiu
	v.saiu = true // daqui em diante ninguém entra, e o prazo de ocioso não dispara
	v.mu.Unlock()
	if saindo {
		http.Error(w, "servidor saindo", http.StatusServiceUnavailable)
		return
	}
	// sem breakaway: no modo app o filho fica no job do app
	c := exec.Command(n.Exe, "serve", "-porta", strconv.Itoa(n.Porta))
	c.Dir, c.Stdout, c.Stderr = n.dados(n.Casa), os.Stdout, os.Stderr
	c.Env = append(os.Environ(), fmt.Sprintf("%s=%d %d %d", envRecarga, t0.UnixNano(), os.Getpid(), n.Porta))
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	if err := c.Start(); err != nil {
		v.mu.Lock()
		v.saiu, v.arme = false, nil
		v.mu.Unlock()
		v.Sair("") // rearma o prazo que possa ter se perdido
		n.evento(n.Casa, map[string]any{"ev": "recarga", "erro": err.Error()})
		responder(w, nil, err)
		return
	}
	pid := c.Process.Pid
	_ = c.Process.Release()
	recarregando.Store(n, true)
	responder(w, map[string]any{"pid": pid, "exe": n.Exe}, nil)
	go v.sair() // o Shutdown do serve espera esta resposta sair
}

// recarregou roda no fim do Iniciar: a porta já escuta e os vivos já foram readotados.
func (n *Nucleo) recarregou() {
	if veioDe.t0 == 0 {
		return
	}
	n.evento(n.Casa, map[string]any{"ev": "recarga", "ms": time.Since(time.Unix(0, veioDe.t0)).Milliseconds(),
		"pid": os.Getpid(), "pid_velho": veioDe.pid})
	veioDe.t0 = 0
}
