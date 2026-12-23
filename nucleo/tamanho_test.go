package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Tamanho dos arquivos (CLAUDE.md, "Onde cada coisa mora").
func TestTamanhoDosArquivos(t *testing.T) {
	const limite = 800
	arqs, err := filepath.Glob("*.go")
	if err != nil || len(arqs) == 0 {
		t.Fatal(arqs, err)
	}
	for _, a := range arqs {
		if strings.HasSuffix(a, "_test.go") {
			continue
		}
		b, err := os.ReadFile(a)
		if err != nil {
			t.Fatal(err)
		}
		if n := bytes.Count(b, []byte("\n")); n > limite {
			t.Errorf("%s tem %d linhas, o limite é %d: separe um assunto em outro arquivo", a, n, limite)
		}
	}
}
