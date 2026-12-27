package main

import (
	"bufio"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// outroPrograma: o binário de teste copiado com outro nome aceita conexões numa porta e nunca responde.
func outroPrograma(t *testing.T) (porta, pid int) {
	t.Helper()
	eu, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(t.TempDir(), "outro programa.exe")
	if err := os.WriteFile(exe, eu, 0o755); err != nil {
		t.Fatal(err)
	}
	c := exec.Command(exe, "-test.run=^TestPortaDeOutroPrograma$")
	c.Env = append(os.Environ(), "NUCLEO_TESTE_ESCUTA=1")
	entrada, err := c.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	saida, err := c.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { entrada.Close(); _ = c.Wait() })
	if _, err := fmt.Fscanf(bufio.NewReader(saida), "porta=%d\n", &porta); err != nil {
		t.Fatal("sem a porta do outro programa:", err)
	}
	return porta, c.Process.Pid
}

func TestPortaDeOutroPrograma(t *testing.T) {
	if os.Getenv("NUCLEO_TESTE_ESCUTA") != "" {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			os.Exit(1)
		}
		fmt.Printf("porta=%d\n", ln.Addr().(*net.TCPAddr).Port)
		_, _ = os.Stdin.Read(make([]byte, 1)) // até o teste fechar a entrada
		os.Exit(0)
	}
	perfilFalso(t)
	porta, pid := outroPrograma(t)
	quer := fmt.Sprintf("A porta %d, que o compasso usa, está ocupada por outro programa: outro programa.exe (PID %d).", porta, pid)
	if vivo, err := servidorNoAr(porta); vivo || err == nil || !strings.HasPrefix(err.Error(), quer) {
		t.Fatal(vivo, err)
	}
	if _, err := subir(`C:\nao-existe\nucleo.exe`, porta); err == nil || !strings.HasPrefix(err.Error(), quer) {
		t.Fatal("o subir tomou a porta por sua:", err)
	}

	// a nossa, mesmo antes de atender: o binário de teste se chama nucleo.test.exe
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	minha := ln.Addr().(*net.TCPAddr).Port
	if vivo, err := servidorNoAr(minha); !vivo || err != nil {
		t.Fatal("porta do próprio nucleo:", vivo, err)
	}
	ln.Close()
	if vivo, err := servidorNoAr(minha); vivo || err != nil {
		t.Fatal("porta livre:", vivo, err)
	}
}

// Com o computador ocupado a conexão pode não sair no prazo, e isso não quer dizer porta livre.
func TestPortaComPrazoVencido(t *testing.T) {
	antes := prazoConexao
	t.Cleanup(func() { prazoConexao = antes })
	prazoConexao = -1 // já nasce vencido
	porta, _ := outroPrograma(t)
	if vivo, err := servidorNoAr(porta); vivo || err == nil || !strings.Contains(err.Error(), "ocupada por outro programa") {
		t.Fatal("porta de outro programa:", vivo, err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	minha := ln.Addr().(*net.TCPAddr).Port
	if vivo, err := servidorNoAr(minha); !vivo || err != nil {
		t.Fatal("porta do próprio nucleo:", vivo, err)
	}
	ln.Close()
	if vivo, err := servidorNoAr(minha); vivo || err != nil {
		t.Fatal("porta livre:", vivo, err)
	}
}
