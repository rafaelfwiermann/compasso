package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

// TestProcHelper não é teste: é o processo filho dos testes abaixo (o próprio binário de teste).
func TestProcHelper(t *testing.T) {
	switch os.Getenv("PROC_HELPER") {
	case "sair":
		os.Exit(7)
	case "pai": // abre um neto e grava o pid dele
		cmd := exec.Command(os.Args[0], "-test.run=^TestProcHelper$")
		cmd.Env = append(os.Environ(), "PROC_HELPER=dormir")
		if err := cmd.Start(); err != nil {
			os.Exit(1)
		}
		arq := os.Getenv("PROC_ARQ")
		_ = os.WriteFile(arq+".tmp", []byte(strconv.Itoa(cmd.Process.Pid)), 0o600)
		_ = os.Rename(arq+".tmp", arq)
		time.Sleep(time.Minute) // com prazo: nada sobra se o teste falhar
		os.Exit(0)
	case "dormir":
		time.Sleep(time.Minute)
		os.Exit(0)
	}
}

func procTeste(modo string, env ...string) Comando {
	return Comando{Exe: os.Args[0], Args: []string{"-test.run=^TestProcHelper$"}, Env: append(append(os.Environ(), "PROC_HELPER="+modo), env...)}
}

func procFim() (chan int, func(int)) {
	c := make(chan int, 1)
	return c, func(codigo int) { c <- codigo }
}

func procEsperar(t *testing.T, c chan int) int {
	t.Helper()
	select {
	case codigo := <-c:
		return codigo
	case <-time.After(10 * time.Second):
		t.Fatal("o fim do processo não chegou")
		return 0
	}
}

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

func TestProcFimComCodigo(t *testing.T) {
	c, fim := procFim()
	p, err := procAbrir(procTeste("sair"), fim)
	if err != nil {
		t.Fatal(err)
	}
	if codigo := procEsperar(t, c); codigo != 7 {
		t.Fatalf("código %d, quero 7", codigo)
	}
	if err := p.Matar(); err != nil {
		t.Fatalf("matar depois do fim: %v", err)
	}
	p.Fechar()
}

func TestProcAdotar(t *testing.T) {
	c, fim := procFim()
	antes := time.Now().Add(-time.Second)
	p, err := procAbrir(procTeste("dormir"), fim)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Matar()
	if p.Inicio() != inicioProc(p.PID()) {
		t.Fatal("hora de criação diferente da do inicioProc")
	}
	if _, err := procAdotar(p.PID(), p.Inicio()+1, time.Time{}, fim); err == nil {
		t.Fatal("adotou com hora diferente")
	}
	if _, err := procAdotar(p.PID(), 0, time.Now().Add(time.Second), fim); err == nil {
		t.Fatal("adotou processo anterior ao limite")
	}
	c2, fim2 := procFim()
	q, err := procAdotar(p.PID(), p.Inicio(), antes, fim2)
	if err != nil {
		t.Fatal(err)
	}
	if err := q.Matar(); err != nil {
		t.Fatal(err)
	}
	if a, b := procEsperar(t, c), procEsperar(t, c2); a != 1 || b != 1 {
		t.Fatalf("códigos %d e %d, quero 1", a, b)
	}
}

func TestProcMatarArvore(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "neto")
	c, fim := procFim()
	p, err := procAbrir(procTeste("pai", "PROC_ARQ="+arq), fim)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Matar()
	var neto int
	for prazo := time.Now().Add(10 * time.Second); neto == 0; time.Sleep(20 * time.Millisecond) {
		b, _ := os.ReadFile(arq)
		if neto, _ = strconv.Atoi(string(b)); neto == 0 && time.Now().After(prazo) {
			t.Fatal("o neto não abriu")
		}
	}
	cn, fimNeto := procFim()
	n, err := procAdotar(neto, 0, time.Time{}, fimNeto)
	if err != nil {
		t.Fatal(err)
	}
	defer n.Matar()
	if err := p.Matar(); err != nil {
		t.Fatal(err)
	}
	procEsperar(t, c)
	procEsperar(t, cn)
	for _, pid := range []int{p.PID(), neto} {
		if inicioProc(pid) != 0 {
			t.Fatal(fmt.Sprint("sobrou vivo: ", pid))
		}
	}
}

func TestProcFechar(t *testing.T) {
	c, fim := procFim()
	p, err := procAbrir(procTeste("dormir"), fim)
	if err != nil {
		t.Fatal(err)
	}
	c2, fim2 := procFim()
	q, err := procAdotar(p.PID(), p.Inicio(), time.Time{}, fim2)
	if err != nil {
		t.Fatal(err)
	}
	p.Fechar()
	p.Fechar()
	if inicioProc(q.PID()) == 0 {
		t.Fatal("Fechar matou o processo")
	}
	if err := q.Matar(); err != nil {
		t.Fatal(err)
	}
	procEsperar(t, c2)
	select {
	case <-c:
		t.Fatal("avisou o fim depois do Fechar")
	case <-time.After(200 * time.Millisecond):
	}
}
