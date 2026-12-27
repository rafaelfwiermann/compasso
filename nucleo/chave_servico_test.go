package main

// A chave de um serviço de fora não sai por lugar nenhum: nem na resposta, nem no log do Go, nem em arquivo.

import (
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// gravadoSem lê o que está gravado nas pastas, reprova o arquivo que tiver um dos proibidos e devolve tudo junto.
func gravadoSem(t *testing.T, proibidos []string, pastas ...string) string {
	t.Helper()
	var tudo strings.Builder
	vistos := 0
	for _, pasta := range pastas {
		err := filepath.WalkDir(pasta, func(arq string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			b, err := os.ReadFile(arq)
			if err != nil {
				return nil // travado por quem o usa: banco aberto
			}
			vistos++
			tudo.Write(b)
			for _, x := range proibidos {
				if strings.Contains(string(b), x) {
					t.Errorf("%s tem %q", arq, x)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if vistos < 5 {
		t.Fatal("não achei os arquivos para conferir:", vistos)
	}
	return tudo.String()
}

// logGuardado junta o que o Go escreve no log, de qualquer goroutine.
type logGuardado struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *logGuardado) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

// escutarLog passa a juntar o log do Go, e devolve o que já saiu.
func escutarLog(t *testing.T) func() string {
	var escrito logGuardado
	antes := log.Writer()
	log.SetOutput(&escrito)
	t.Cleanup(func() { log.SetOutput(antes) })
	return func() string {
		escrito.mu.Lock()
		defer escrito.mu.Unlock()
		return escrito.b.String()
	}
}

// ecoaCru responde os bytes do molde, com o Authorization de quem chamou.
func ecoaCru(t *testing.T, molde string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body) // sem ler tudo, fechar derrubaria a conexão antes de o cliente ler
		conn, buf, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		fmt.Fprintf(buf, molde, r.Header.Get("Authorization"))
		_ = buf.Flush()
		_, _ = io.Copy(io.Discard, conn) // até o cliente fechar: o que ele ia pôr no log, já pôs
	}
}

// Respostas malformadas que repetem o Authorization: o texto de erro do Go, e o que ele escreve no log sozinho, citam pedaços
// delas. Serviço novo com chave entra com uma linha.
func TestChaveNaoVazaPelaRede(t *testing.T) {
	moldes := []struct{ nome, resposta string }{
		{"cabeçalho ruim", "HTTP/1.1 200 OK\r\nCabecalho ruim %s\r\n\r\n"},
		{"codificação que não existe", "HTTP/1.1 200 OK\r\nTransfer-Encoding: %s\r\n\r\n"},
		{"bytes a mais depois da resposta", "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}HTTP/1.1 200 %s\r\n\r\n"},
	}
	for servico, montar := range map[string]func(*testing.T) (b *bancada, responde func(http.HandlerFunc), usar func() string){
		"decisor": func(t *testing.T) (*bancada, func(http.HandlerFunc), func() string) {
			c := novaCenaDecisor(t, linhasTeste(), "typesafe")
			return c.bancada, func(f http.HandlerFunc) {
					c.jev.mu.Lock()
					defer c.jev.mu.Unlock()
					c.jev.responde = func(w http.ResponseWriter, r *http.Request, _ string, _ int) { f(w, r) }
				}, func() string {
					_, testar := c.post("/api/decisor/chave/testar", map[string]any{"servico": "typesafe"})
					return c.falha(c.comTask(nil)) + testar
				}
		},
		"voz": func(t *testing.T) (*bancada, func(http.HandlerFunc), func() string) {
			c := novaCenaVoz(t)
			return c.bancada, c.groq.passaA, func() string {
				return c.falar(fala(3000, audioTeste)) + c.ok("/api/voz/chave/testar", nil)
			}
		},
	} {
		t.Run(servico, func(t *testing.T) {
			b, responde, usar := montar(t)
			logado := escutarLog(t)
			for _, m := range moldes {
				responde(ecoaCru(t, m.resposta))
				if x := usar(); strings.Contains(x, miolo) {
					t.Errorf("%s: a chave saiu na resposta: %s", m.nome, x)
				}
				if x := logado(); strings.Contains(x, miolo) {
					t.Fatalf("%s: a chave saiu no log do Go: %s", m.nome, x)
				}
			}
			gravadoSem(t, []string{miolo}, b.n.Casa, b.projeto)
		})
	}
}
