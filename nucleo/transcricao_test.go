package main

import (
	"bufio"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func escrever(t *testing.T, arq, texto string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(arq), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(arq, []byte(texto), 0o644); err != nil {
		t.Fatal(err)
	}
}

func conteudo(t *testing.T, arq string) string {
	t.Helper()
	b, err := os.ReadFile(arq)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestTranscricaoCopiaPastaESoCresce(t *testing.T) {
	orig, dest := t.TempDir(), filepath.Join(t.TempDir(), "sessoes")
	jsonl := filepath.Join(orig, "abc.jsonl")
	sub := filepath.Join("abc", "subagents", "a.jsonl")
	escrever(t, jsonl, "um\n")
	escrever(t, filepath.Join(orig, sub), "sub\n")
	escrever(t, filepath.Join(orig, "abc", "tool-results", "r.txt"), "res")

	copiar := func(quero string) {
		t.Helper()
		if err := copiarTranscricao(jsonl, dest); err != nil {
			t.Fatal(err)
		}
		if got := conteudo(t, filepath.Join(dest, "abc.jsonl")); got != quero {
			t.Fatalf("cópia %q, quero %q", got, quero)
		}
	}
	copiar("um\n")
	if conteudo(t, filepath.Join(dest, sub)) != "sub\n" || conteudo(t, filepath.Join(dest, "abc", "tool-results", "r.txt")) != "res" {
		t.Fatal("pasta da sessão não copiada")
	}
	escrever(t, jsonl, "um\ndois\n")
	copiar("um\ndois\n")
	escrever(t, jsonl, "x\n") // menor, mesmo sendo mais nova: a cópia fica
	copiar("um\ndois\n")
	if tmps, _ := filepath.Glob(filepath.Join(dest, "*.tmp")); len(tmps) != 0 {
		t.Fatal("sobrou temporário:", tmps)
	}
	if copiarTranscricao(filepath.Join(orig, "nao-ha.jsonl"), dest) == nil {
		t.Fatal("origem inexistente deveria falhar")
	}
}

// TestTranscricaoEscritor é o "outro processo": abre o arquivo em escrita, avisa e segura até o stdin fechar.
func TestTranscricaoEscritor(t *testing.T) {
	arq := os.Getenv("NUCLEO_TESTE_ESCREVE")
	if arq == "" {
		t.Skip("só como processo auxiliar")
	}
	f, err := os.OpenFile(arq, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := f.WriteString("linha\n"); err != nil {
		t.Fatal(err)
	}
	os.Stdout.WriteString("pronto\n")
	_, _ = io.Copy(io.Discard, os.Stdin)
}

func TestTranscricaoComArquivoAbertoEmEscrita(t *testing.T) {
	jsonl, dest := filepath.Join(t.TempDir(), "abc.jsonl"), t.TempDir()
	c := exec.Command(os.Args[0], "-test.run=^TestTranscricaoEscritor$")
	c.Env = append(os.Environ(), "NUCLEO_TESTE_ESCREVE="+jsonl)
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
	if l, err := bufio.NewReader(saida).ReadString('\n'); l != "pronto\n" {
		t.Fatal("escritor não abriu:", l, err)
	}
	if err := copiarTranscricao(jsonl, dest); err != nil {
		t.Fatal(err)
	}
	if got := conteudo(t, filepath.Join(dest, "abc.jsonl")); got != "linha\n" {
		t.Fatalf("cópia %q", got)
	}
}

func TestTranscricaoRenameBloqueadoPorLeitor(t *testing.T) {
	jsonl, dest := filepath.Join(t.TempDir(), "abc.jsonl"), t.TempDir()
	copia := filepath.Join(dest, "abc.jsonl")
	escrever(t, copia, "um\n")
	escrever(t, jsonl, "um\ndois\n")
	f, err := os.Open(copia)
	if err != nil {
		t.Fatal(err)
	}
	time.AfterFunc(50*time.Millisecond, func() { f.Close() })
	if err := copiarTranscricao(jsonl, dest); err != nil {
		t.Fatal(err)
	}
	if got := conteudo(t, copia); got != "um\ndois\n" {
		t.Fatalf("cópia %q", got)
	}
}
