package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Tamanho dos arquivos (CLAUDE.md, "Onde cada coisa mora"). Quem já passava do limite tem teto próprio: só baixa, e sai
// daqui quando couber no limite.
func TestTamanhoDosArquivos(t *testing.T) {
	const limite = 800
	tetos := map[string]int{"interno.go": 1900, "nucleo.go": 1300, "registro.go": 1100, "painel.go": 900}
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
		if n, max := bytes.Count(b, []byte("\n")), max(limite, tetos[a]); n > max {
			t.Errorf("%s tem %d linhas, o limite é %d: separe um assunto em outro arquivo", a, n, max)
		}
	}
}
