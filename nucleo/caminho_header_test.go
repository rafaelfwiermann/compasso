package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

// latin1 é o que o Claude Code põe no header de um .mcp.json com o caminho cru.
func latin1(t *testing.T, s string) string {
	t.Helper()
	var b []byte
	for _, r := range s {
		if r > 0xff {
			t.Fatalf("%q não cabe em latin1", s)
		}
		b = append(b, byte(r))
	}
	return string(b)
}

func TestCaminhoNoHeader(t *testing.T) {
	for _, p := range []string{
		`C:\x\meu proj`, `C:\x\100% pronto`, `C:\x\a%C3b`, `C:\x\pct:`, `\\servidor\pasta`,
		`C:\Users\João\Ação`, `C:\x\ação 100% pronto`, `C:\x\é%C3`, `C:\x\文 Ж ł`, `C:\x\ação `,
	} {
		v := caminhoNoHeader(p)
		ascii := strings.IndexFunc(v, func(r rune) bool { return r >= utf8.RuneSelf || r < ' ' }) < 0
		if !ascii || strings.HasSuffix(v, " ") && strings.HasPrefix(v, prefixoPct) {
			t.Errorf("caminhoNoHeader(%q) = %q: não vai inteiro num header", p, v)
		}
		if soASCII := utf8.RuneCountInString(p) == len(p); soASCII != (v == p) {
			t.Errorf("caminhoNoHeader(%q) = %q: só caminho com caractere fora do ASCII muda", p, v)
		}
		for formato, chega := range map[string]string{"o de agora": v, "o antigo em UTF-8": p} {
			if got, err := caminhoDoHeader(chega); err != nil || got != p {
				t.Errorf("%s: caminhoDoHeader(%q) = %q, %v; quero %q", formato, chega, got, err, p)
			}
		}
	}
	for _, p := range []string{`C:\Users\João\Ação`, `C:\x\ação 100% pronto`, `C:\x\é%C3`, `C:\x\ação `} {
		if got, err := caminhoDoHeader(latin1(t, p)); err != nil || got != p {
			t.Errorf("o antigo em latin1: caminhoDoHeader(%q) = %q, %v; quero %q", latin1(t, p), got, err, p)
		}
	}
	if _, err := caminhoDoHeader(prefixoPct + "%zz"); err == nil {
		t.Error("codificação estragada tem de dar erro")
	}
}

// Um projeto com acento instalado antes: o servidor o entende como está, e o instalar o regrava uma vez só.
func TestProjetoComAcentoJaInstalado(t *testing.T) {
	_, _, wt := perfilFalso(t)
	for nome, regrava := range map[string]bool{"João Ação 100% pronto": true, "meu proj 100% pronto": false} {
		projeto := filepath.Join(t.TempDir(), nome)
		mcpArq := filepath.Join(projeto, ".mcp.json")
		antigo := entradaMCP(projeto, 7778)
		antigo["headers"].(map[string]string)[HeaderProjeto] = projeto
		if err := gravarJSON(mcpArq, map[string]any{"mcpServers": map[string]any{nomeServidor(): antigo}}); err != nil {
			t.Fatal(err)
		}
		antes := lerArq(t, mcpArq)
		if instalado(projeto, 7778) == regrava {
			t.Fatalf("%s: instalado() = %v antes de regravar", nome, !regrava)
		}
		if regrava {
			if _, err := instalar(optsInstalar{Projeto: projeto, Porta: 7778, Exe: `C:\x\nucleo.exe`, WT: wt}); err != nil {
				t.Fatal(err)
			}
		}
		depois := lerArq(t, mcpArq)
		if !instalado(projeto, 7778) || (antes != depois) != regrava || strings.Contains(depois, "Ação\",") {
			t.Fatalf("%s: antes %s\ndepois %s", nome, antes, depois)
		}
	}
}

// Os três formatos, por HTTP até o quem, abrem o mesmo projeto.
func TestQuemComAcentoNoHeader(t *testing.T) {
	casa := t.TempDir()
	projeto := filepath.Join(t.TempDir(), "João Ação 100% pronto")
	if err := os.MkdirAll(projeto, 0o755); err != nil {
		t.Fatal(err)
	}
	b := novaBancada(t, casa, projeto, nil)
	for _, v := range []string{caminhoNoHeader(projeto), projeto, latin1(t, projeto)} {
		h := http.Header{}
		h.Set(HeaderProjeto, v)
		c, err := b.n.quem(h, "")
		if err != nil || c.e.Caminho != projeto {
			t.Fatalf("header %q: %v", v, err)
		}
		deve(t, conectar(t, b.srv.URL, v, ""), "c-status", nil, "sessão sem agente")
	}
}
