package main

// O layout dos painéis e os textos do PowerShell, sem abrir terminal.

import (
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// Layout: 1-4 empilham em cadeia (a última divide), 5-8 abrem a 2ª subcoluna de baixo para cima; fechar dá o espaço ao irmão.
func TestLayout(t *testing.T) {
	var raiz *no
	type passo struct {
		k   int
		dir string
	}
	want := []passo{{0, "V"}, {1, "H"}, {2, "H"}, {3, "H"}, {4, "V"}, {3, "V"}, {2, "V"}, {1, "V"}}
	for i, w := range want {
		k, dir, alvo := escolher(raiz)
		if k != w.k || dir != w.dir {
			t.Fatalf("worker %d: k=%d dir=%s, quero %v", i+1, k, dir, w)
		}
		raiz = inserir(raiz, alvo, string(rune('a'+i)), dir)
		if i == 2 {
			for _, f := range folhas(raiz) {
				if math.Abs(f.H-1.0/3) > 1e-9 {
					t.Fatalf("3 workers: alvo em terços: %+v", folhas(raiz))
				}
			}
		}
	}
	for _, f := range folhas(raiz) {
		if f.W != 0.5 || f.H != 0.25 {
			t.Fatalf("8 workers devem ficar 2x4 iguais: %+v", folhas(raiz))
		}
	}
	raiz = podar(raiz, func(id string) bool { return id != "e" }) // 'e' dividia a linha de 'd': 'd' volta à largura toda
	fs := folhas(raiz)
	if len(fs) != 7 || fs[len(fs)-1].ID != "d" || fs[len(fs)-1].W != 1 {
		t.Fatalf("depois de fechar: %+v", fs)
	}
}

func TestPassos(t *testing.T) {
	H := func(a, b *no) *no { return &no{Dir: "H", A: a, B: b} }
	V := func(a, b *no) *no { return &no{Dir: "V", A: a, B: b} }
	f := func(id string) *no { return &no{ID: id} }
	casos := []struct {
		nome string
		raiz *no
		tam  map[string]Tam
		want string
	}{
		// 3 workers recém-abertos: 1/2, 1/4, 1/4 → a 1ª divisão sobe 3 toques (1/2 → 1/3), a 2ª já está certa
		{"3 abertos", H(f("a"), H(f("b"), f("c"))), map[string]Tam{"a": {20, 80}, "b": {10, 80}, "c": {10, 80}}, "[{1 up 3}]"},
		{"3 iguais", H(f("a"), H(f("b"), f("c"))), map[string]Tam{"a": {13, 80}, "b": {13, 80}, "c": {14, 80}}, "[]"},
		// fechou o 2º de 3 iguais: o 3º herdou o espaço → a divisão desce 3 toques (1/3 → 1/2)
		{"fechou 1", H(f("a"), f("c")), map[string]Tam{"a": {13, 80}, "c": {27, 80}}, "[{1 down 3}]"},
		// linha dividida desigual: o nó V se ajusta focando 'd'; a divisão H acima dela se alcança por 'd' também
		{"subcoluna", H(f("a"), H(f("b"), H(f("c"), V(f("d"), f("e"))))), map[string]Tam{"a": {10, 80}, "b": {10, 80}, "c": {10, 80}, "d": {10, 30}, "e": {10, 50}}, "[{4 right 3}]"},
		{"V no 1º filho", H(V(f("a"), f("b")), f("c")), map[string]Tam{"a": {10, 40}, "b": {10, 40}, "c": {30, 80}}, "[{1 down 5}]"},
	}
	for _, c := range casos {
		if got := fmt.Sprint(passos(c.raiz, c.tam)); got != c.want {
			t.Errorf("%s: %s, quero %s", c.nome, got, c.want)
		}
	}
}

// validarPS1: o arquivo tem de passar no parser do PowerShell (aspas e here-string).
func validarPS1(t *testing.T, arq string) {
	t.Helper()
	chk := `$e=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$e); if ($e) { $e | % Message; exit 1 }`
	if out, err := exec.Command("powershell.exe", "-NoProfile", "-Command", "& {"+chk+"} '"+q(arq)+"'").CombinedOutput(); err != nil {
		t.Fatalf("%s inválido: %v %s", arq, err, out)
	}
}

func TestPerfilWT(t *testing.T) {
	arqWT := filepath.Join(t.TempDir(), "settings.json")
	_ = os.WriteFile(arqWT, []byte(`{"profiles":{"list":[{"name":"PowerShell","guid":"{1}"}]},"initialCols":120}`), 0o644)
	if msg, err := perfilWT(arqWT); err != nil || !strings.Contains(msg, "criado") {
		t.Fatal(msg, err)
	}
	b, _ := os.ReadFile(arqWT)
	if !strings.Contains(string(b), `"closeOnExit": "always"`) || !strings.Contains(string(b), `"initialCols": 120`) {
		t.Fatal(string(b))
	}
	if msg, _ := perfilWT(arqWT); !strings.Contains(msg, "já existe") {
		t.Fatal(msg)
	}
	_ = os.WriteFile(arqWT, []byte("{ // comentário\n}"), 0o644)
	if _, err := perfilWT(arqWT); err == nil {
		t.Fatal("JSON com comentário não pode ser regravado")
	}
}
