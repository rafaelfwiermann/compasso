package main

import (
	"bytes"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestComandoApp(t *testing.T) {
	projeto, app := t.TempDir(), t.TempDir()
	p := pedidoApp{Projeto: projeto, App: app, Missao: "M1", DoZero: true}
	if _, err := comandoApp(`C:\n.exe`, 17977, p); err == nil || !strings.Contains(err.Error(), "npm run build") {
		t.Fatalf("app sem build: %v", err)
	}
	for _, f := range []string{`node_modules\electron\dist\electron.exe`, `dist\main\index.js`} {
		f = filepath.Join(app, f)
		if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(f, nil, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("ELECTRON_RUN_AS_NODE", "1")
	c, err := comandoApp(`C:\n.exe`, 17977, p)
	if err != nil {
		t.Fatal(err)
	}
	quer := []string{app, "--nucleo", `C:\n.exe`, "--porta", "17977", "--chave", arqChave(dirUsuario(), 17977), "--pasta", projeto, "--missao", "M1", "--do-zero"}
	if !slices.Equal(c.Args[1:], quer) {
		t.Fatalf("args: %q", c.Args[1:])
	}
	env := strings.Join(c.Env, "\n")
	if strings.Contains(env, "ELECTRON_RUN_AS_NODE") || !slices.Contains(c.Env, "NUCLEO_MODO=app") {
		t.Fatal("env do electron errado")
	}
}

func TestDirApp(t *testing.T) {
	for _, onde := range []string{`nucleo\bin\nucleo.exe`, `nucleo\nucleo.exe`, `nucleo.exe`} {
		repo := filepath.Join(t.TempDir(), "João da Silva", "meu compasso")
		app := filepath.Join(repo, "app")
		escreverArq(t, filepath.Join(app, "package.json"), "{}")
		if got, err := dirApp(filepath.Join(repo, onde)); err != nil || got != app {
			t.Errorf("exe em %s: %q %v", onde, got, err)
		}
	}
	// sem app: o erro diz onde procurou e o que fazer, também pelo "nucleo app" sem -app
	repo := filepath.Join(t.TempDir(), "sem app")
	exe := filepath.Join(repo, "nucleo", "bin", "nucleo.exe")
	_, err := comandoApp(exe, 17977, pedidoApp{Projeto: t.TempDir()})
	if err == nil || !strings.Contains(err.Error(), filepath.Join(repo, "app")) || !strings.Contains(err.Error(), "-app <pasta do app>") {
		t.Fatal("sem app:", err)
	}
	// achado, mas sem compilar: segue para o aviso de sempre, apontando a pasta certa
	escreverArq(t, filepath.Join(repo, "app", "package.json"), "{}")
	if _, err := comandoApp(exe, 17977, pedidoApp{Projeto: t.TempDir()}); err == nil || !strings.Contains(err.Error(), "em "+filepath.Join(repo, "app")+" rode npm install") {
		t.Fatal("sem build:", err)
	}
}

// pacoteFalso: a pasta do programa instalado, sem package.json nem node_modules. Devolve ela e o nucleo.exe de dentro.
func pacoteFalso(t *testing.T) (dir, exe string) {
	t.Helper()
	dir = filepath.Join(t.TempDir(), "João da Silva", "Meus Programas", "Compasso")
	exe = filepath.Join(dir, "resources", "nucleo", "nucleo.exe")
	escreverArq(t, filepath.Join(dir, "Compasso.exe"), "")
	escreverArq(t, exe, "")
	return dir, exe
}

func TestComandoAppInstalado(t *testing.T) {
	dir, exe := pacoteFalso(t)
	projeto := t.TempDir()
	quer := []string{filepath.Join(dir, "Compasso.exe"), "--nucleo", exe, "--porta", "17977", "--chave", arqChave(dirUsuario(), 17977), "--pasta", projeto, "--missao", "M1"}
	for nome, app := range map[string]string{"achado pelo nucleo.exe": "", "por -app": dir} {
		c, err := comandoApp(exe, 17977, pedidoApp{Projeto: projeto, App: app, Missao: "M1"})
		if err != nil || !slices.Equal(c.Args, quer) || c.Path != quer[0] || !slices.Contains(c.Env, "NUCLEO_MODO=app") {
			t.Errorf("%s: %v %+v", nome, err, c)
		}
	}
}

// Sem projeto e com o último apagado: abre na tela de boas-vindas, sem --pasta, e nada é gravado.
func TestAppSemProjeto(t *testing.T) {
	perfilFalso(t)
	dir, exe := pacoteFalso(t)
	porta := portaLivre(t)
	base := []string{filepath.Join(dir, "Compasso.exe"), "--nucleo", exe, "--porta", strconv.Itoa(porta), "--chave", arqChave(dirUsuario(), porta)}
	if c, err := prepararApp(exe, porta, pedidoApp{}); err != nil || !slices.Equal(c.Args, base) {
		t.Fatal(c, err)
	}
	if _, err := os.Stat(arqUltimo()); err == nil {
		t.Error("gravou um último projeto que não existe")
	}
	sumida := filepath.Join(t.TempDir(), "João", "a apagada")
	if err := gravarJSON(arqUltimo(), config{Ultimo: sumida}); err != nil {
		t.Fatal(err)
	}
	if c, err := prepararApp(exe, porta, pedidoApp{}); err != nil || !slices.Equal(c.Args, append(base, "--sumida", sumida)) {
		t.Fatal(c, err)
	}
	ocupada, _ := outroPrograma(t)
	if _, err := prepararApp(exe, ocupada, pedidoApp{}); err == nil || !strings.Contains(err.Error(), "ocupada por outro programa") {
		t.Fatal("porta ocupada:", err)
	}
}

// A pasta que não aceita gravar dá erro e não vira o último projeto; escolhida outra, com acento e espaço, vira.
func TestPrepararProjeto(t *testing.T) {
	_, projeto, _ := perfilFalso(t)
	porta := portaLivre(t)
	if err := prepararProjeto(`C:\n.exe`, porta, filepath.Join(projeto, "não há")); err == nil || !strings.Contains(err.Error(), "não existe") {
		t.Fatal("pasta que não existe:", err)
	}
	ruim := filepath.Join(projeto, "ruim")
	escreverArq(t, filepath.Join(ruim, ".mcp.json"), "{")
	if err := prepararProjeto(`C:\n.exe`, porta, ruim); err == nil || !strings.Contains(err.Error(), "escolha outra") || ultimoProjeto() != "" {
		t.Fatal("registro que falhou:", err, ultimoProjeto())
	}
	boa := filepath.Join(projeto, "Ação nova")
	if err := os.MkdirAll(boa, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := prepararProjeto(`C:\n.exe`, porta, boa); err != nil || ultimoProjeto() != boa || !instalado(boa, porta) {
		t.Fatal(err, ultimoProjeto())
	}
}

// O app que abre guarda o projeto, e a próxima abertura sem projeto usa ele. Com a porta de outro programa, nada é gravado.
func TestAppUltimoProjeto(t *testing.T) {
	_, projeto, _ := perfilFalso(t)
	_, exe := pacoteFalso(t)
	ocupada, _ := outroPrograma(t)
	if _, err := prepararApp(exe, ocupada, pedidoApp{Projeto: projeto}); err == nil || !strings.Contains(err.Error(), "ocupada por outro programa") {
		t.Fatal("porta ocupada:", err)
	}
	if ultimoProjeto() != "" || instalado(projeto, ocupada) {
		t.Fatal("gravou com a porta de outro programa")
	}
	livre := portaLivre(t)
	for _, p := range []pedidoApp{{Projeto: projeto}, {}} {
		c, err := prepararApp(exe, livre, p)
		if err != nil || c == nil || c.Args[len(c.Args)-1] != projeto {
			t.Fatalf("pedido %+v: %v %v", p, c, err)
		}
	}
	if ultimoProjeto() != projeto || !instalado(projeto, livre) {
		t.Fatal("não guardou o projeto aberto")
	}
}

// -do-zero entrou no lugar do -retomar, que ainda é aceito e não faz nada.
func TestOpcaoDoZero(t *testing.T) {
	for arg, quer := range map[string]bool{"-do-zero": true, "-retomar": false} {
		fs := flag.NewFlagSet("app", flag.ContinueOnError)
		doZero := opcaoDoZero(fs)
		if err := fs.Parse([]string{arg}); err != nil || *doZero != quer {
			t.Fatal(arg, *doZero, err)
		}
	}
}

// O próprio binário de teste faz o "nucleo app" e o Electron: o que o Electron deixa vivo morre quando o app sai.
func TestRodarApp(t *testing.T) {
	eu := func(papel string) *exec.Cmd {
		c := exec.Command(os.Args[0], "-test.run=^TestRodarApp$")
		c.Env = append(os.Environ(), "NUCLEO_TESTE_APP="+papel)
		return c
	}
	switch os.Getenv("NUCLEO_TESTE_APP") {
	case "app":
		if err := rodarApp(eu("electron")); err != nil {
			fmt.Println(err)
			_, _ = os.Stdin.Read(make([]byte, 1)) // a caixa de erro: o processo segue de pé
			os.Exit(1)
		}
		os.Exit(0)
	case "electron":
		neto := exec.Command(os.Args[0])
		neto.Env = append(os.Environ(), "NUCLEO_TESTE_DORME=1")
		if err := neto.Start(); err != nil {
			os.Exit(1)
		}
		fmt.Printf("neto=%d\n", neto.Process.Pid)
		_, _ = fmt.Scanln() // o teste segura o neto antes de o "Electron" sair
		if os.Getenv("NUCLEO_TESTE_CAI") != "" {
			time.Sleep(time.Second) // a entrada é NUL: sem isto o teste pode não achar o neto vivo
			os.Exit(1)
		}
		os.Exit(0)
	}
	app := eu("app")
	entrada, err := app.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	saida, err := app.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	app.Env = append(app.Env, "NUCLEO_TESTE_DORME=")
	if err := app.Start(); err != nil {
		t.Fatal(err)
	}
	defer app.Process.Kill()
	var b bytes.Buffer
	pedaco := make([]byte, 256)
	re := regexp.MustCompile(`neto=(\d+)\r?\n`)
	for !re.Match(b.Bytes()) {
		n, err := saida.Read(pedaco)
		b.Write(pedaco[:n])
		if err != nil {
			t.Fatalf("sem o pid do neto: %v %s", err, b.String())
		}
	}
	pid, _ := strconv.Atoi(string(re.FindSubmatch(b.Bytes())[1]))
	neto := segurar(t, pid)
	entrada.Close()
	if err := app.Wait(); err != nil {
		t.Fatalf("app: %v %s", err, b.String())
	}
	if !morreu(neto, pacienciaMs) {
		t.Fatal("o neto sobreviveu à saída do app")
	}

	// o Electron cai: o neto morre com o app ainda de pé na caixa de erro
	app = eu("app")
	app.Env = append(app.Env, "NUCLEO_TESTE_DORME=", "NUCLEO_TESTE_CAI=1")
	entrada, _ = app.StdinPipe()
	saida, _ = app.StdoutPipe()
	if err := app.Start(); err != nil {
		t.Fatal(err)
	}
	defer app.Process.Kill()
	b.Reset()
	ler := func(re *regexp.Regexp) {
		t.Helper()
		for !re.Match(b.Bytes()) {
			n, err := saida.Read(pedaco)
			b.Write(pedaco[:n])
			if err != nil {
				t.Fatalf("saída do app: %v %s", err, b.String())
			}
		}
	}
	ler(re)
	pid, _ = strconv.Atoi(string(re.FindSubmatch(b.Bytes())[1]))
	neto = segurar(t, pid)
	ler(regexp.MustCompile(`exit status 1`))
	if !morreu(neto, pacienciaMs) {
		t.Fatal("o neto sobreviveu à queda do Electron")
	}
	entrada.Close()
	if err := app.Wait(); err == nil {
		t.Fatal("o app devia sair com erro")
	}
}

// O próprio binário de teste, com console só dele e com o console de quem o chamou.
func TestConsoleSoMeu(t *testing.T) {
	if os.Getenv("NUCLEO_TESTE_CONSOLE") != "" {
		fmt.Printf("so=%t\n", consoleSoMeu())
		os.Exit(0)
	}
	roda := func(flags uint32) string {
		c := exec.Command(os.Args[0], "-test.run=^TestConsoleSoMeu$")
		c.Env = append(os.Environ(), "NUCLEO_TESTE_CONSOLE=1")
		c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: flags}
		out, err := c.Output()
		if err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(string(out))
	}
	if s := roda(0x08000000); s != "so=true" { // CREATE_NO_WINDOW: console novo, como o do atalho
		t.Fatalf("console novo: %s", s)
	}
	if consoleSoMeu() {
		t.Skip("o go test está sozinho no console: não há terminal para herdar")
	}
	if s := roda(0); s != "so=false" {
		t.Fatalf("console herdado: %s", s)
	}
}

func TestTextoErro(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "app.log")
	velho := "abertura anterior\n"
	if err := os.WriteFile(arq, []byte(velho+strings.Repeat("x", 3000)+"ja ha um app aberto\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	s := textoErro(errors.New("exit status 1"), arq, int64(len(velho)))
	if !strings.HasPrefix(s, "exit status 1") || !strings.Contains(s, "ja ha um app aberto") || strings.Contains(s, "anterior") || len(s) > 1700 {
		t.Fatalf("texto: %d %q", len(s), s)
	}
	if s := textoErro(errors.New("falta x"), filepath.Join(t.TempDir(), "nao-existe"), 99); !strings.HasPrefix(s, "falta x\n\nLog: ") {
		t.Fatalf("sem log: %q", s)
	}
}
