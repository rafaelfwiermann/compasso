package main

import (
	"bufio"
	"bytes"
	"flag"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// O que o app aberto lê, e o que tem de continuar solto, a partir da pasta do repositório.
var (
	presosDeTeste = []string{
		`nucleo\bin\nucleo.exe`,
		`nucleo\bin\memoria\ai-memory.exe`,
		`app\dist\main\index.js`,
		`app\node_modules\electron\dist\electron.exe`,
		`app\node_modules\node-pty\lib\index.js`,
		`app\node_modules\node-pty-nativo\prebuilds\win32-x64\conpty.node`,
		`app\node_modules\@xterm\xterm\lib\xterm.js`,
	}
	soltosDeTeste = []string{`app\package.json`, `app\recursos\icone.ico`, `app\src\main\index.ts`, `app\node_modules\eslint\index.js`}
)

func repoDeTeste(t *testing.T) string {
	repo := filepath.Join(t.TempDir(), "repositório do João")
	for _, rel := range append(append([]string{}, presosDeTeste...), soltosDeTeste...) {
		f := filepath.Join(repo, rel)
		if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(f, []byte("a"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return repo
}

// linhaDoApp: a linha que o "nucleo app" abriria, com as opções dadas.
func linhaDoApp(t *testing.T, repo string, opcoes ...string) *exec.Cmd {
	t.Helper()
	fs := flag.NewFlagSet("app", flag.ContinueOnError)
	p, err := lerPedidoApp(fs, fs.String("projeto", "", ""), opcoes)
	if err != nil {
		t.Fatal(err)
	}
	p.App = filepath.Join(repo, "app")
	c, err := comandoApp(filepath.Join(repo, `nucleo\bin\nucleo.exe`), 17977, p)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// presoDeTeste confere que o arquivo se lê, mas não se regrava, não se renomeia nem se apaga.
func presoDeTeste(t *testing.T, f string) {
	t.Helper()
	if _, err := os.ReadFile(f); err != nil {
		t.Errorf("devia dar para ler %s: %v", f, err)
	}
	if err := os.WriteFile(f, []byte("b"), 0o644); err == nil {
		t.Errorf("regravou %s", f)
	}
	if err := os.Rename(f, f+".velho"); err == nil {
		t.Errorf("renomeou %s", f)
	}
	if err := os.Remove(f); err == nil {
		t.Errorf("apagou %s", f)
	}
}

func soltoDeTeste(t *testing.T, f string) {
	t.Helper()
	if err := os.WriteFile(f, []byte("b"), 0o644); err != nil {
		t.Errorf("não regravou: %v", err)
	}
	if err := os.Rename(f, f+".velho"); err != nil {
		t.Errorf("não renomeou: %v", err)
	}
	if err := os.Rename(f+".velho", f); err != nil {
		t.Errorf("não voltou: %v", err)
	}
	if err := os.Remove(f); err != nil {
		t.Errorf("não apagou: %v", err)
	}
}

func TestSegurarApp(t *testing.T) {
	repo := repoDeTeste(t)
	exe := filepath.Join(repo, `nucleo\bin\nucleo.exe`)
	soltar := segurarApp(exe, linhaDoApp(t, repo))
	outro := segurarApp(exe, linhaDoApp(t, repo)) // o segundo app da pasta, em outra porta
	outro()
	for _, rel := range presosDeTeste {
		presoDeTeste(t, filepath.Join(repo, rel))
	}
	for _, d := range []string{"app", `app\node_modules`, "nucleo"} {
		if err := os.Rename(filepath.Join(repo, d), filepath.Join(repo, d+".velho")); err == nil {
			t.Errorf("renomeou a pasta %s", d)
		}
	}
	for _, rel := range soltosDeTeste {
		soltoDeTeste(t, filepath.Join(repo, rel))
	}
	soltar()
	for _, rel := range presosDeTeste {
		soltoDeTeste(t, filepath.Join(repo, rel))
	}
}

func TestSegurarAppNaoSegura(t *testing.T) {
	for nome, linha := range map[string]func(string) *exec.Cmd{
		"com -recarga": func(repo string) *exec.Cmd { return linhaDoApp(t, repo, "-recarga") },
		"instalado":    func(repo string) *exec.Cmd { return exec.Command(filepath.Join(repo, "app", exeInstalado)) },
	} {
		t.Run(nome, func(t *testing.T) {
			repo := repoDeTeste(t)
			defer segurarApp(filepath.Join(repo, `nucleo\bin\nucleo.exe`), linha(repo))()
			for _, rel := range presosDeTeste {
				soltoDeTeste(t, filepath.Join(repo, rel))
			}
		})
	}
}

// Um arquivo que outro programa está gravando não dá para segurar: vai para o log, e os outros ficam presos.
func TestSegurarAppComArquivoEmUso(t *testing.T) {
	repo := repoDeTeste(t)
	f, err := os.OpenFile(filepath.Join(repo, `app\dist\main\index.js`), os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var b bytes.Buffer
	antes := log.Writer()
	log.SetOutput(&b)
	defer log.SetOutput(antes)
	defer segurarApp(filepath.Join(repo, `nucleo\bin\nucleo.exe`), linhaDoApp(t, repo))()
	if s := b.String(); !strings.Contains(s, "não consegui proteger 1 arquivo(s)") || !strings.Contains(s, f.Name()) {
		t.Errorf("log: %q", s)
	}
	presoDeTeste(t, filepath.Join(repo, `app\node_modules\electron\dist\electron.exe`))
}

// Morto à força, solta tudo, mesmo com um processo que ele abriu ainda de pé (o servidor, um ajudante, um terminal).
func TestSegurarAppMorto(t *testing.T) {
	if repo := os.Getenv("NUCLEO_TESTE_SEGURA"); repo != "" {
		segurarApp(filepath.Join(repo, `nucleo\bin\nucleo.exe`), linhaDoApp(t, repo))
		neto := exec.Command(os.Args[0])
		neto.Env = append(os.Environ(), "NUCLEO_TESTE_DORME=1")
		if err := neto.Start(); err != nil {
			os.Exit(1)
		}
		fmt.Printf("neto=%d\n", neto.Process.Pid)
		time.Sleep(time.Minute) // o teste mata antes
		os.Exit(1)
	}
	repo := repoDeTeste(t)
	c := exec.Command(os.Args[0], "-test.run=^TestSegurarAppMorto$")
	c.Env = append(os.Environ(), "NUCLEO_TESTE_SEGURA="+repo)
	saida, err := c.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Start(); err != nil {
		t.Fatal(err)
	}
	defer c.Process.Kill()
	linha, err := bufio.NewReader(saida).ReadString('\n')
	if err != nil {
		t.Fatal(linha, err)
	}
	pid, err := strconv.Atoi(strings.TrimPrefix(strings.TrimSpace(linha), "neto="))
	if err != nil {
		t.Fatal(linha, err)
	}
	neto := segurar(t, pid)
	for _, rel := range presosDeTeste {
		presoDeTeste(t, filepath.Join(repo, rel))
	}
	if err := c.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = c.Wait()
	for _, rel := range presosDeTeste {
		soltoDeTeste(t, filepath.Join(repo, rel))
	}
	if morreu(neto, 0) {
		t.Fatal("o neto já tinha saído: a prova não valeu")
	}
}
