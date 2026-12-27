package main

// "nucleo app" (docs/arquitetura-v2.md, seção 5): este processo entra num job KILL_ON_JOB_CLOSE e abre o Electron. O app
// sobe o servidor e os ptys, que herdam o job; quando o Electron sai, este processo sai junto, o último handle do job
// fecha e o Windows mata o que sobrou.

import (
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"unsafe"
)

type pedidoApp struct {
	Projeto, Missao string // Projeto vazio: o último usado; sem nenhum, a tela de boas-vindas
	Home            bool   // abre na lista de projetos, sem nenhum: ninguém passou -projeto
	Sumida          string // a pasta do último projeto, se ela não existe mais: a tela de boas-vindas diz qual era
	App             string // pasta do app: a do código-fonte (app\) ou a do programa instalado
	DoZero          bool
	Recarga         bool // de quem mexe no código: sem a trava (segurar.go), e a tela atualiza ao salvar
}

// exeInstalado: o programa que o instalador põe na pasta, no lugar do electron.exe (productName do electron-builder.json).
const exeInstalado = "Compasso.exe"

func appInstalado(dir string) bool {
	_, err := os.Stat(filepath.Join(dir, exeInstalado))
	return err == nil
}

// dirApp acha o app. Instalado, o nucleo.exe fica em resources\nucleo\. No código-fonte, acha o app\ a partir da pasta do exe: ao lado dela (nucleo\ e app\, como no stable), dois níveis acima
// (nucleo\bin\, o dev) ou dentro dela.
func dirApp(exe string) (string, error) {
	if d := filepath.Join(filepath.Dir(exe), `..\..`); appInstalado(d) {
		return d, nil
	}
	var vistas []string
	for _, rel := range []string{`..\app`, `..\..\app`, `app`} {
		d := filepath.Join(filepath.Dir(exe), rel)
		if _, err := os.Stat(filepath.Join(d, "package.json")); err == nil {
			return d, nil
		}
		vistas = append(vistas, d)
	}
	return "", fmt.Errorf("não achei o app (a pasta com o package.json). Procurei em: %s. Deixe o nucleo.exe em nucleo\\bin do repositório, ou abra com nucleo app -app <pasta do app>", strings.Join(vistas, "; "))
}

// pastaProjeto: o caminho inteiro da pasta, que tem de existir e não ser a do usuário.
func pastaProjeto(p string) (string, error) {
	pasta, err := filepath.Abs(p)
	if err != nil {
		return "", err
	}
	if st, err := os.Stat(pasta); err != nil || !st.IsDir() {
		return "", fmt.Errorf("pasta do projeto não existe: %s", pasta)
	}
	if casa, err := os.UserHomeDir(); err == nil && mesmaPasta(pasta, casa) {
		return "", errPastaDoUsuario
	}
	return pasta, nil
}

// comandoApp confere as pastas e monta a linha do Electron, ou a do programa instalado, que já traz o app dentro. Com
// --home, o app abre na lista de projetos; sem ela e sem --pasta, na tela de boas-vindas (app\src\main\primeira.ts).
func comandoApp(exe string, porta int, p pedidoApp) (*exec.Cmd, error) {
	var projeto []string
	if p.Home {
		projeto = []string{"--home"}
	} else if p.Projeto != "" {
		pasta, err := pastaProjeto(p.Projeto)
		if err != nil {
			return nil, err
		}
		projeto = []string{"--pasta", pasta}
	} else if p.Sumida != "" {
		projeto = []string{"--sumida", p.Sumida}
	}
	var err error
	if p.App == "" {
		if p.App, err = dirApp(exe); err != nil {
			return nil, err
		}
	}
	app, err := filepath.Abs(p.App)
	if err != nil {
		return nil, err
	}
	electron, args := filepath.Join(app, exeInstalado), []string(nil)
	if !appInstalado(app) {
		electron, args = filepath.Join(app, "node_modules", "electron", "dist", "electron.exe"), []string{app}
		for _, f := range []string{electron, filepath.Join(app, "dist", "main", "index.js")} {
			if _, err := os.Stat(f); err != nil {
				return nil, fmt.Errorf("falta %s: em %s rode npm install, npm run electron:baixar e npm run build (ou passe -app <pasta>)", f, app)
			}
		}
	}
	args = append(append(args, "--nucleo", exe, "--porta", strconv.Itoa(porta), "--chave", arqChave(dirUsuario(), porta)), projeto...)
	if p.Missao != "" {
		args = append(args, "--missao", p.Missao)
	}
	if p.DoZero {
		args = append(args, "--do-zero")
	}
	if p.Recarga {
		args = append(args, argRecarga)
	}
	c := exec.Command(electron, args...)
	// ELECTRON_RUN_AS_NODE herdado (terminal de um editor) faria o electron.exe virar node
	c.Env = append(slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(strings.ToUpper(v), "ELECTRON_RUN_AS_NODE=")
	}), "NUCLEO_MODO=app")
	return c, nil
}

// rodarApp põe este processo num job e espera o Electron. O job não é fechado aqui de propósito: o Fechar mataria este
// processo; o handle fecha quando ele sai. Electron que saiu com erro (morto à força): o resto do job morre já, porque
// este processo ainda fica de pé na caixa de erro até o dono clicar.
func rodarApp(c *exec.Cmd) error {
	j, err := NovoJob()
	if err != nil {
		return err
	}
	// antes de abrir o Electron: o que já estivesse aberto ficaria fora do job
	if err := j.Por(os.Getpid()); err != nil {
		return errors.Join(err, j.Fechar())
	}
	c.Stdout, c.Stderr = os.Stdout, os.Stderr
	err = c.Run()
	if err != nil {
		j.MatarOutros()
	}
	return err
}

// ---- sem janela de console ----

// envLogApp: o arquivo de log, passado ao "nucleo app" relançado sem janela. Vazio: aberto de um terminal.
const envLogApp = "NUCLEO_APP_LOG"

var (
	pNoConsole = kernel32.NewProc("GetConsoleProcessList")
	pCaixa     = user32.NewProc("MessageBoxW")
)

// consoleSoMeu: ninguém mais no console, ou seja, o Windows o criou para este processo (atalho, dois cliques). Aberto de
// um terminal, o shell também está nele.
func consoleSoMeu() bool {
	var pids [2]uint32
	n, _, _ := pNoConsole.Call(uintptr(unsafe.Pointer(&pids[0])), uintptr(len(pids)))
	return n < 2
}

// relancarSemJanela abre o exe de novo com um console oculto, que os filhos herdam (nenhum abre janela), e a saída no log.
// Quem chama sai em seguida, e a janela preta fecha com ele. Não é FreeConsole: sem console nenhum, o que o Electron
// abrisse sem windowsHide ganharia janela própria.
func relancarSemJanela(exe string, args []string, logArq string) error {
	if err := os.MkdirAll(filepath.Dir(logArq), 0o755); err != nil {
		return err
	}
	lf, err := os.OpenFile(logArq, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer lf.Close()
	c := exec.Command(exe, args...)
	c.Env, c.Stdout, c.Stderr = append(os.Environ(), envLogApp+"="+logArq), lf, lf
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	if err := c.Start(); err != nil {
		return err
	}
	return c.Process.Release()
}

// textoErro: o erro e o fim do que foi para o log desde o byte "desde" (é lá que o Electron diz por que saiu).
func textoErro(err error, logArq string, desde int64) string {
	b, _ := os.ReadFile(logArq)
	b = b[min(max(desde, 0), int64(len(b))):]
	b = b[max(len(b)-1500, 0):]
	s := err.Error()
	if t := strings.TrimSpace(strings.ToValidUTF8(string(b), "")); t != "" {
		s += "\n\n" + t
	}
	return s + "\n\nLog: " + logArq
}

// caixaErro: a caixa de erro do Windows; só volta quando o dono a fecha.
func caixaErro(texto string) {
	t, _ := syscall.UTF16PtrFromString(strings.ReplaceAll(texto, "\x00", ""))
	titulo, _ := syscall.UTF16PtrFromString("compasso")
	pCaixa.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(titulo)), 0x10|0x10000) // ICONERROR, SETFOREGROUND
}

// lerPedidoApp lê as opções do "nucleo app" que fs ainda não tem. Sem -projeto é a Home; -projeto= , vazio, continua sendo o
// último usado. projeto é a opção que quem chama já declarou em fs.
func lerPedidoApp(fs *flag.FlagSet, projeto *string, args []string) (pedidoApp, error) {
	missao := fs.String("missao", "", "M<n>, o nome de uma missão ou um nome novo (sem ela, a última usada); pede -projeto")
	doZero := opcaoDoZero(fs)
	recarga := fs.Bool("recarga", false, "para quem mexe no código: não protege os arquivos do app, e a tela atualiza ao salvar")
	dir := fs.String("app", "", "pasta do app Electron ou do programa instalado (vazio: procura perto do nucleo.exe)")
	if err := fs.Parse(args); err != nil {
		return pedidoApp{}, err
	}
	p := pedidoApp{Projeto: *projeto, Missao: *missao, App: *dir, DoZero: *doZero, Recarga: *recarga, Home: true}
	fs.Visit(func(f *flag.Flag) { p.Home = p.Home && f.Name != "projeto" })
	if p.Home {
		if p.Missao != "" || p.DoZero {
			return p, errors.New("-missao e -do-zero são de um projeto: diga qual com -projeto <pasta> (-projeto . é a pasta de agora)")
		}
		p.Projeto = ""
	}
	return p, nil
}

// abrirApp: o "nucleo app". O orquestrador, quem pede é o próprio app (POST /api/orquestrador, terminal=app).
func abrirApp(exe string, porta int, p pedidoApp) error {
	c, err := prepararApp(exe, porta, p)
	if err != nil {
		return err
	}
	// solta assim que o app sai, antes da caixa de erro: um atualizador desfazendo não espera o clique
	defer segurarApp(exe, c)()
	return rodarApp(c)
}

// prepararApp confere tudo, registra o projeto e devolve o que abrir. Sem projeto anterior, ou com a pasta dele apagada,
// é a tela de boas-vindas, que chama o "nucleo preparar" depois que a pessoa escolhe a pasta.
func prepararApp(exe string, porta int, p pedidoApp) (*exec.Cmd, error) {
	if p.Projeto == "" && !p.Home {
		p.Projeto = ultimoProjeto()
		if st, err := os.Stat(p.Projeto); err != nil || !st.IsDir() {
			p.Projeto, p.Sumida = "", p.Projeto
		}
	}
	c, err := comandoApp(exe, porta, p)
	if err != nil {
		return nil, err
	}
	// antes da janela: com a porta de outro programa, nada abriria
	if _, err := servidorNoAr(porta); err != nil {
		return nil, err
	}
	if p.Projeto != "" {
		err = prepararProjeto(exe, porta, p.Projeto)
	}
	return c, err
}

// erroPreparar: a frase é para o dono; a causa, técnica, vai junto no terminal e no log.
type erroPreparar struct {
	pasta string
	causa error
}

func (e *erroPreparar) frase() string {
	return fmt.Sprintf("Não consegui preparar a pasta %s. Confira se você pode criar arquivos nela, ou escolha outra.", e.pasta)
}
func (e *erroPreparar) Error() string { return fmt.Sprintf("%s (%v)", e.frase(), e.causa) }
func (e *erroPreparar) Unwrap() error { return e.causa }

// instalarSeFalta registra o MCP na pasta que ainda não o tem; na que tem, não grava nada.
func instalarSeFalta(exe string, porta int, pasta string) error {
	if instalado(pasta, porta) {
		return nil
	}
	if _, err := instalar(optsInstalar{Projeto: pasta, Porta: porta, Exe: exe, SemWT: true}); err != nil {
		if errors.Is(err, errMCPSoLeitura) { // o recado já diz o arquivo e o que fazer
			return err
		}
		return &erroPreparar{pasta, err}
	}
	fmt.Println("MCP " + nomeServidor() + " registrado em " + pasta)
	return nil
}

// prepararProjeto: o "nucleo preparar". Registra o MCP na pasta e a guarda como o último projeto.
func prepararProjeto(exe string, porta int, projeto string) error {
	pasta, err := pastaProjeto(projeto)
	if err != nil {
		return err
	}
	if _, err := servidorNoAr(porta); err != nil {
		return err
	}
	if err := instalarSeFalta(exe, porta, pasta); err != nil {
		return err
	}
	// depois do registro: a pasta que não aceitou gravar não vira o projeto que abre sozinho da próxima vez
	if err := gravarJSON(arqUltimo(), config{Ultimo: pasta}); err != nil {
		log.Print("não guardei o último projeto: ", err) // abre do mesmo jeito
	}
	return nil
}
