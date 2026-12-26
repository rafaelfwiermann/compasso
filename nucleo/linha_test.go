package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// cenaLinha: a pasta da pessoa e a do projeto, com espaço e acento, e um servidor que guarda o que chega.
type cenaLinha struct {
	t               *testing.T
	pessoa, projeto string
	srv             *httptest.Server
	chegou          []string
	cod             int
}

func novaCenaLinha(t *testing.T) *cenaLinha {
	if acharGitBash() == "" {
		t.Skip("sem Git Bash a linha não é posta")
	}
	base := t.TempDir()
	c := &cenaLinha{t: t, pessoa: filepath.Join(base, "João da Silva", ".claude"), projeto: filepath.Join(base, "Loja ação"), cod: 204}
	c.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		c.chegou = append(c.chegou, r.Header.Get(HeaderChave)+" "+string(b))
		w.WriteHeader(c.cod)
	}))
	t.Cleanup(c.srv.Close)
	t.Setenv("USERPROFILE", filepath.Dir(c.pessoa))
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	t.Setenv("CLAUDE_PROJECT_DIR", c.projeto)
	t.Setenv("CLAUDE_PID", "1")
	t.Setenv(envChave, "a-do-agente")
	return c
}

func (c *cenaLinha) grava(arq, texto string) {
	c.t.Helper()
	if err := os.MkdirAll(filepath.Dir(arq), 0o755); err != nil {
		c.t.Fatal(err)
	}
	if err := os.WriteFile(arq, []byte(texto), 0o644); err != nil {
		c.t.Fatal(err)
	}
}

func (c *cenaLinha) roda(url, entrada string) (saida, erros string, cod int) {
	var s, e bytes.Buffer
	cod = linhaDeStatus(url, strings.NewReader(entrada), &s, &e)
	return s.String(), e.String(), cod
}

func entradaLinha(usado float64) string {
	return fmt.Sprintf(`{"session_id":"s","transcript_path":"C:\\conversa","rate_limits":{"five_hour":{"used_percentage":%v,"resets_at":1893500000}}}`, usado)
}

func TestLinhaMandaSoOQueMudou(t *testing.T) {
	c := novaCenaLinha(t)
	passo := func(quando, entrada string, total int) {
		t.Helper()
		if s, e, cod := c.roda(c.srv.URL, entrada); s != "" || e != "" || cod != 0 {
			t.Fatalf("%s: quem não tem linha viu %q %q %d", quando, s, e, cod)
		}
		if len(c.chegou) != total {
			t.Fatalf("%s: %d pedidos, quero %d: %q", quando, len(c.chegou), total, c.chegou)
		}
	}
	passo("antes da primeira resposta", `{"session_id":"s"}`, 0)
	passo("resposta", entradaLinha(30), 1)
	if quer := `a-do-agente {"five_hour":{"used_percentage":30,"resets_at":1893500000}}`; c.chegou[0] != quer {
		t.Fatalf("mandou %s", c.chegou[0])
	}
	passo("redesenhou sem mudar", entradaLinha(30), 1)
	passo("mudou", entradaLinha(31), 2)
	t.Setenv("CLAUDE_PID", "2")
	passo("outro Claude", entradaLinha(31), 3)

	// recusado não conta como mandado
	c.cod = 401
	for range 2 {
		if _, e, cod := c.roda(c.srv.URL, entradaLinha(32)); !strings.Contains(e, "401") || cod != 0 {
			t.Fatal(e, cod)
		}
	}
	if len(c.chegou) != 5 {
		t.Fatal("não tentou de novo:", c.chegou)
	}
	if _, e, _ := c.roda(c.srv.URL, `{"segredo da conversa`); strings.Contains(e, "segredo") || e == "" {
		t.Fatalf("entrada estranha: %q", e)
	}
}

// O avulso não tem chave de agente: usa a do servidor daquela porta.
func TestLinhaDoAvulsoUsaAChaveDoServidor(t *testing.T) {
	c := novaCenaLinha(t)
	t.Setenv(envChave, "")
	var porta int
	_, _ = fmt.Sscanf(c.srv.URL, "http://127.0.0.1:%d", &porta)
	c.grava(arqChave(dirUsuario(), porta), "a-do-servidor")
	if _, e, _ := c.roda(c.srv.URL, entradaLinha(30)); e != "" || len(c.chegou) != 1 || !strings.HasPrefix(c.chegou[0], "a-do-servidor ") {
		t.Fatal(e, c.chegou)
	}
}

func TestLinhaDaPessoaContinuaIgual(t *testing.T) {
	c := novaCenaLinha(t)
	bash := acharGitBash()
	// como no PowerShell: o bash e o cat não estão no PATH
	t.Setenv("CLAUDE_CODE_GIT_BASH_PATH", bash)
	t.Setenv("PATH", filepath.Join(os.Getenv("SystemRoot"), "System32", "Wbem"))
	linha := func(comando string) string {
		b, _ := json.Marshal(map[string]any{"statusLine": map[string]any{"type": "command", "command": comando, "padding": 2}})
		return string(b)
	}
	pessoa, projeto, local := filepath.Join(c.pessoa, "settings.json"), filepath.Join(c.projeto, ".claude", "settings.json"), filepath.Join(c.projeto, ".claude", "settings.local.json")
	script := filepath.Join(c.pessoa, "minha linha é.sh")
	c.grava(script, "cat\nprintf 'ação\\t\\033[31m📁\\r\\n\\n'\necho aviso >&2\nexit 7\n")
	entrada := entradaLinha(30)
	confere := func(quando, quer string, querCod int) {
		t.Helper()
		// de um servidor fora do ar também
		for _, url := range []string{c.srv.URL, "http://127.0.0.1:1/x"} {
			if s, _, cod := c.roda(url, entrada); s != quer || cod != querCod {
				t.Fatalf("%s: %q %d, quero %q %d", quando, s, cod, quer, querCod)
			}
		}
	}
	c.grava(pessoa, "\ufeff"+linha("'"+filepath.ToSlash(bash)+"' '"+filepath.ToSlash(script)+"'"))
	confere("a da pessoa", entrada+"ação\t\033[31m📁\r\n\n", 7)
	c.grava(projeto, linha("echo projeto"))
	confere("a do projeto vence", "projeto\n", 0)
	c.grava(local, linha("echo local"))
	confere("a local vence", "local\n", 0)
	c.grava(local, `{"statusLine":{"padding":3}}`)
	confere("local sem comando", "projeto\n", 0)
	c.grava(local, linha(""))
	confere("local que a desliga", "", 0)
	c.grava(local, "{ quebrado")
	confere("local ilegível", "projeto\n", 0)

	// outra pasta de configuração
	outra := filepath.Join(c.projeto, "outra")
	c.grava(filepath.Join(outra, "settings.json"), linha("echo outra"))
	t.Setenv("CLAUDE_CONFIG_DIR", outra)
	t.Setenv("CLAUDE_PROJECT_DIR", outra)
	confere("CLAUDE_CONFIG_DIR", "outra\n", 0)
}

// Servidor que aceita e não responde: a linha da pessoa sai inteira, sem esperar por ele. O recado é o mesmo se ela acaba
// antes ou depois do prazo do envio, que é o que muda com a máquina ocupada.
func TestLinhaComServidorTravado(t *testing.T) {
	c := novaCenaLinha(t)
	solta := make(chan struct{})
	travado := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-solta }))
	defer travado.Close()
	defer close(solta)
	for _, linha := range []string{"echo oi", "sleep 1.2; echo oi"} {
		c.grava(filepath.Join(c.pessoa, "settings.json"), `{"statusLine":{"type":"command","command":"`+linha+`"}}`)
		if s, e, cod := c.roda(travado.URL, entradaLinha(30)); s != "oi\n" || cod != 0 || !strings.Contains(e, "não respondeu a tempo") {
			t.Fatalf("%s: %q %q %d", linha, s, e, cod)
		}
	}
}

// O comando do settings.json, passado pelo bash como o Claude Code passa, chega inteiro ao programa.
func TestComandoLinhaPeloBash(t *testing.T) {
	c := novaCenaLinha(t)
	n := NovoNucleo()
	n.Exe = filepath.Join(c.projeto, `d'água $HOME`, "eco.exe")
	eu, _ := os.Executable()
	b, err := os.ReadFile(eu)
	if err != nil {
		t.Fatal(err)
	}
	c.grava(n.Exe, string(b))
	cmd := exec.Command(acharGitBash(), "-c", n.comandoLinha("/interno/uso?ws=a-b&agente=2&ab=$x"))
	cmd.Env = append(os.Environ(), "COMPASSO_TESTE_ECO=1")
	cmd.WaitDelay = time.Second
	if saida, err := cmd.Output(); err != nil || string(saida) != "linha|"+n.url()+"/interno/uso?ws=a-b&agente=2&ab=$x" {
		t.Fatalf("%q %v", saida, err)
	}
}

func TestSemGitBashNaoPoeALinha(t *testing.T) {
	for _, v := range []string{"PATH", "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA", "CLAUDE_CODE_GIT_BASH_PATH"} {
		t.Setenv(v, "")
	}
	n := NovoNucleo()
	if c := n.comandoLinha("/x"); c != "" {
		t.Fatal("abriria um PowerShell a cada resposta:", c)
	}
	// num Git fora do lugar de sempre, pelo PATH
	git := filepath.Join(t.TempDir(), "Meu Git")
	for _, f := range []string{"cmd/git.exe", "bin/bash.exe"} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(git, f)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(git, f), nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", filepath.Join(git, "cmd"))
	if acharGitBash() != filepath.Join(git, "bin", "bash.exe") {
		t.Fatal("não achou:", acharGitBash())
	}
}
