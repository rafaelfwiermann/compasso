package main

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// donoDoJob: papéis do binário de teste (ver TestMain). "pai": espera uma linha (já dentro do job), abre o neto e
// escreve o pid dele. "dono": faz o papel do "nucleo app" (cria um job, entra nele e abre um filho).
func donoDoJob(papel string) {
	if papel == "dono" {
		j, err := NovoJob()
		if err == nil {
			err = j.Por(os.Getpid())
		}
		if err != nil {
			fmt.Println(err)
			return
		}
	} else if _, err := bufio.NewReader(os.Stdin).ReadString('\n'); err != nil {
		return
	}
	c := exec.Command(os.Args[0])
	c.Env = append(os.Environ(), "NUCLEO_TESTE_JOB=", "NUCLEO_TESTE_DORME=1")
	if err := c.Start(); err != nil {
		fmt.Println(err)
		return
	}
	fmt.Println(c.Process.Pid)
	time.Sleep(time.Minute)
}

func abrirPapel(t *testing.T, papel string) (*exec.Cmd, io.Writer, *bufio.Reader) {
	c := exec.Command(os.Args[0])
	c.Env = append(os.Environ(), "NUCLEO_TESTE_JOB="+papel)
	in, _ := c.StdinPipe()
	out, _ := c.StdoutPipe()
	if err := c.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Process.Kill(); _ = c.Wait() })
	return c, in, bufio.NewReader(out)
}

// segurar: handle do processo, para esperar o fim dele sem confundir com PID reaproveitado; mata se sobrar.
func segurar(t *testing.T, pid int) syscall.Handle {
	h, err := syscall.OpenProcess(syscall.SYNCHRONIZE|syscall.PROCESS_TERMINATE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = syscall.TerminateProcess(h, 1); _ = syscall.CloseHandle(h) })
	return h
}

func lerNeto(t *testing.T, r *bufio.Reader) syscall.Handle {
	l, err := r.ReadString('\n')
	pid, errNum := strconv.Atoi(strings.TrimSpace(l))
	if err != nil || errNum != nil {
		t.Fatalf("papel não devolveu o pid: %q %v", l, err)
	}
	return segurar(t, pid)
}

func morreu(h syscall.Handle, ms uint32) bool {
	r, _ := syscall.WaitForSingleObject(h, ms)
	return r == syscall.WAIT_OBJECT_0
}

// 2 jobs em sequência no mesmo processo = job aninhado: fechar o de dentro já mata filho e neto.
func TestJobFecharMataFilhoENeto(t *testing.T) {
	fora, err := NovoJob()
	if err != nil {
		t.Fatal(err)
	}
	defer fora.Fechar()
	dentro, err := NovoJob()
	if err != nil {
		t.Fatal(err)
	}
	defer dentro.Fechar()
	c, in, out := abrirPapel(t, "pai")
	filho := segurar(t, c.Process.Pid)
	for _, j := range []*Job{fora, dentro} {
		if err := j.Por(c.Process.Pid); err != nil {
			t.Fatal(err)
		}
	}
	fmt.Fprintln(in)
	neto := lerNeto(t, out)
	if morreu(filho, 0) || morreu(neto, 0) {
		t.Fatal("morreu antes de fechar o job")
	}
	if err := dentro.Fechar(); err != nil {
		t.Fatal(err)
	}
	if !morreu(filho, pacienciaMs) || !morreu(neto, pacienciaMs) {
		t.Fatal("filho ou neto sobreviveu ao job fechado")
	}
}

// O caso do "nucleo app": o dono está no próprio job e morre; o Windows mata o que ele abriu.
func TestJobDonoMorreMataFilho(t *testing.T) {
	c, _, out := abrirPapel(t, "dono")
	filho := lerNeto(t, out)
	if morreu(filho, 0) {
		t.Fatal("filho morreu antes do dono")
	}
	if err := c.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if !morreu(filho, pacienciaMs) {
		t.Fatal("filho sobreviveu ao dono do job")
	}
}
