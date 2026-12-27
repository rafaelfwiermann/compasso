package main

// Nenhum teste abre o claude, o codex ou o agy desta máquina sem pedir: na frente do PATH ficam três de mentira (o próprio
// binário de teste com esses nomes), que anotam como foram chamados, e a bateria reprova dizendo qual. O teste que precisa do
// de verdade pede com iasDaMaquina.

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const (
	envGuarda   = "NUCLEO_TESTE_GUARDA" // a pasta dos de mentira; os processos que o teste abre herdam e não montam outra
	pastaGuarda = "guarda-ia-"          // o de mentira se reconhece pela pasta, mesmo aberto sem variável nenhuma
	arqChamadas = "chamadas.txt"
)

// antesDaGuarda: o que iasDaMaquina devolve ao teste, lido antes de o TestMain mexer.
var antesDaGuarda = map[string]string{"PATH": os.Getenv("PATH"), "COMPASSO_APP_CLAUDE": os.Getenv("COMPASSO_APP_CLAUDE")}

// Variável de pacote, e não init: roda antes de todos os init(), e há um que faz o binário chamado claude.exe virar outra coisa.
var _ = serDeMentira()

// serDeMentira: chamado como um dos de mentira, anota e sai com erro.
func serDeMentira() bool {
	eu, err := os.Executable()
	if err != nil || !strings.HasPrefix(filepath.Base(filepath.Dir(eu)), pastaGuarda) {
		return false
	}
	aqui, _ := os.Getwd()
	f, err := os.OpenFile(filepath.Join(filepath.Dir(filepath.Dir(eu)), arqChamadas), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err == nil {
		_, _ = fmt.Fprintf(f, "%s %.300q em %s\n", filepath.Base(eu), os.Args[1:], aqui)
		_ = f.Close()
	}
	os.Exit(1)
	return true
}

func chamadasNaGuarda(pasta string) string {
	b, _ := os.ReadFile(filepath.Join(pasta, arqChamadas))
	return string(b)
}

// comGuarda roda a bateria com os de mentira no lugar dos da máquina.
func comGuarda(rodar func() int) int {
	if os.Getenv(envGuarda) != "" {
		return rodar()
	}
	pasta, err := os.MkdirTemp("", pastaGuarda+"*")
	if err == nil {
		defer os.RemoveAll(pasta)
		err = montarGuarda(pasta)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "guarda das IAs:", err)
		return 1
	}
	codigo := rodar()
	if x := chamadasNaGuarda(pasta); x != "" {
		fmt.Printf("FAIL: a bateria abriu uma IA desta máquina sem pedir (guarda_ia_test.go):\n%s", x)
		return 1
	}
	return codigo
}

func montarGuarda(pasta string) error {
	var caminho []string
	for _, ia := range []string{"claude", "codex", "agy"} {
		dir := filepath.Join(pasta, pastaGuarda+ia) // uma pasta para cada: o semCodex tira a do codex, e só ela
		if err := ligarTeste(filepath.Join(dir, ia+".exe")); err != nil {
			return err
		}
		caminho = append(caminho, dir)
	}
	// o codex.cmd do npm vale mais que um codex.exe de qualquer lugar do PATH: a pasta dele sai
	for _, p := range filepath.SplitList(os.Getenv("PATH")) {
		if !temCodex(p) {
			caminho = append(caminho, p)
		}
	}
	// shortcut: o teste que troca o PATH inteiro ainda acharia o agy de %LOCALAPPDATA%; se um deles passar a ler IA, trocar a
	// variável também. O claude do perfil fica coberto pelo COMPASSO_APP_CLAUDE.
	for v, x := range map[string]string{"PATH": strings.Join(caminho, string(os.PathListSeparator)),
		"COMPASSO_APP_CLAUDE": filepath.Join(caminho[0], "claude.exe"), envGuarda: pasta} {
		if err := os.Setenv(v, x); err != nil {
			return err
		}
	}
	return nil
}

// vigiarIAs reprova o teste durante o qual um de mentira foi chamado: o TestMain sozinho não diz qual foi.
func vigiarIAs(t *testing.T) {
	pasta := os.Getenv(envGuarda)
	antes := len(chamadasNaGuarda(pasta))
	t.Cleanup(func() {
		if x := chamadasNaGuarda(pasta); len(x) > antes {
			t.Errorf("o teste abriu uma IA desta máquina sem pedir:\n%s", x[antes:])
		}
	})
}

// iasDaMaquina é o pedido às claras: devolve ao teste o claude, o codex e o agy de verdade. Só para os que ficam atrás das
// variáveis *_REAL.
func iasDaMaquina(t *testing.T) {
	t.Helper()
	for v, x := range antesDaGuarda {
		t.Setenv(v, x)
	}
}

func TestGuardaDasIAs(t *testing.T) {
	guarda := os.Getenv(envGuarda)
	for ia, achado := range map[string]string{"claude": acharClaudeUso(), "codex": acharCodexUso(), "agy": acharAgyUso()} {
		if quer := filepath.Join(guarda, pastaGuarda+ia, ia+".exe"); achado != quer {
			t.Errorf("%s: o servidor acharia %q, e não o de mentira %q", ia, achado, quer)
		}
	}
	// o de mentira anota e sai com erro: aqui numa pasta à parte, para não reprovar a bateria
	aParte := t.TempDir()
	exe := filepath.Join(aParte, pastaGuarda+"claude", "claude.exe")
	if err := ligarTeste(exe); err != nil {
		t.Fatal(err)
	}
	if err := exec.Command(exe, "--version").Run(); err == nil {
		t.Fatal("o de mentira saiu sem erro")
	}
	if x := chamadasNaGuarda(aParte); !strings.HasPrefix(x, `claude.exe ["--version"] em `) {
		t.Fatalf("anotou %q", x)
	}
}
