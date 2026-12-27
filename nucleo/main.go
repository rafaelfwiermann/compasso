// nucleo: servidor MCP do compasso (HTTP em localhost, um processo por canal e por máquina) e os comandos do dono.
// O build sem -ldflags é o canal dev (porta 7778, .compasso\dev\, MCP compasso-dev); o stable sai com
// -ldflags "-X main.canal=stable" (porta 7777, .compasso\, MCP compasso).
//
//	nucleo                     (dois cliques) seletor de pasta, depois o de missão, e abre o orquestrador
//	nucleo orquestrador        [-projeto .] [-missao <nome ou M<n>>] [-do-zero] [-porta N] [-imprimir]
//	nucleo subir               [-porta N]  sobe o serve em segundo plano, sem janela, se não estiver rodando
//	nucleo serve               [-porta N]
//	nucleo app                 [-porta N] [-app <pasta>]  o app Electron, na Home (a lista de projetos)
//	                           [-projeto <pasta>] [-missao <nome ou M<n>>] [-do-zero]  direto num projeto
//	                           (-projeto= : o último projeto usado)
//	                           [-recarga]  quem mexe no código: não segura os arquivos do app (segurar.go), a tela atualiza ao salvar
//	                           (pelo atalho que o compasso cria: sempre na Home, veja atalho.go)
//	                           (por atalho: sem janela de console, saída em app.log e erro numa caixa de mensagem)
//	nucleo instalar            [-projeto .] [-porta N] [-wt <settings.json> | -sem-wt] [-sem-skill] [-atalho <pasta> | -atalho ""] [-atalho-app] [-iniciar-com-windows]
//	nucleo log                 [-projeto .] [-task <id>] [-erros] [-n 50]  últimas linhas dos eventos do projeto
//	nucleo hook <url>          (hook SessionStart) repassa o JSON do stdin ao servidor e escreve o que ele responder
//	nucleo hook-codex          (hooks do ajudante em Codex) repassa o stdin ao servidor e nega git commit e push
//	nucleo aguardar <url>      (hook Stop) espera um aviso; com aviso, escreve no stderr e sai com 2
//	nucleo linha <url>         (linha de status) manda ao servidor os limites que vieram no stdin e roda a linha da pessoa
//	nucleo medir <pid>...      (interno) linhas e colunas do console de cada pid
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

func main() {
	exe, err := os.Executable()
	if err != nil {
		log.Fatal(err)
	}
	if canal != "stable" {
		canalLog = canal
	}
	if len(os.Args) < 2 {
		if err := duploClique(exe, portaPadrao()); err != nil {
			fmt.Fprintln(os.Stderr, "erro:", err)
			fmt.Print("Enter para sair.")
			_, _ = fmt.Scanln()
			os.Exit(1)
		}
		return
	}
	fs := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	porta := fs.Int("porta", portaPadrao(), "porta HTTP em 127.0.0.1")
	projeto := fs.String("projeto", ".", "raiz do projeto")
	switch os.Args[1] {
	case "serve":
		_ = fs.Parse(os.Args[2:])
		n := novoServidor(*porta, exe)
		ln, err := n.ouvir()
		if err != nil {
			log.Fatal(err)
		}
		if os.Getenv("NUCLEO_MODO") == "app" { // o "nucleo app" marca; o "subir" do app e dos hooks herda
			n.Modo = "app"
		}
		log.Printf("nucleo (%s): MCP em http://%s/mcp", canal, ln.Addr())
		if err := servir(n, ln); err != nil {
			log.Fatal(err)
		}
	case "hook":
		if len(os.Args) != 3 {
			log.Fatal("uso: nucleo hook <url>")
		}
		if err := hookCliente(os.Args[2], os.Stdin, os.Stdout); err != nil {
			log.Fatal(err)
		}
	case "hook-codex":
		if err := hookDoCodex(os.Stdin, os.Stdout); err != nil {
			log.Fatal(err)
		}
	case "aguardar":
		if len(os.Args) != 3 {
			log.Fatal("uso: nucleo aguardar <url>")
		}
		aviso, err := aguardar(context.Background(), exe, os.Args[2])
		if err != nil {
			log.Fatal(err)
		}
		if aviso != "" { // 2 = o asyncRewake acorda a sessão com o stderr
			fmt.Fprint(os.Stderr, aviso)
			os.Exit(2)
		}
	case "linha":
		if len(os.Args) != 3 {
			log.Fatal("uso: nucleo linha <url>")
		}
		os.Exit(linhaDeStatus(os.Args[2], os.Stdin, os.Stdout, os.Stderr))
	case "log":
		task := fs.String("task", "", "só os eventos desta task")
		erros := fs.Bool("erros", false, "só os eventos com erro (ok:false ou erro não vazio)")
		qtd := fs.Int("n", 50, "quantas linhas")
		_ = fs.Parse(os.Args[2:])
		raiz, _ := filepath.Abs(*projeto)
		ls, err := lerLog(raiz, *task, *erros, *qtd)
		if err != nil {
			log.Fatal(err)
		}
		for _, l := range ls {
			fmt.Println(l)
		}
	case "subir":
		_ = fs.Parse(os.Args[2:])
		saida(subir(exe, *porta))
	case "orquestrador":
		missao := fs.String("missao", "", "M<n>, o nome de uma missão ou um nome novo (sem ela, abre o seletor)")
		doZero := opcaoDoZero(fs)
		imprimir := fs.Bool("imprimir", false, "não abre o wt nem o seletor: imprime a linha para outro terminal rodar")
		_ = fs.Parse(os.Args[2:])
		saida(orquestrador(exe, *porta, pedidoOrq{Projeto: *projeto, Missao: *missao, DoZero: *doZero}, *imprimir))
	case "app":
		args := semProjetoDoAtalho(atalhoDeOrigem(), os.Args[2:])
		logArq := os.Getenv(envLogApp)
		_ = os.Unsetenv(envLogApp) // o Electron e os agentes não herdam
		if logArq == "" && consoleSoMeu() {
			err := relancarSemJanela(exe, append([]string{"app"}, args...), filepath.Join(dirUsuario(), "app.log"))
			if err == nil {
				return
			}
			log.Print("abrindo com a janela de console: ", err)
		}
		var desde int64 // o que já estava no log antes desta abertura
		if logArq != "" {
			if st, err := os.Stat(logArq); err == nil {
				desde = st.Size()
			}
			fs.Init("app", flag.ContinueOnError) // opção errada no atalho também vai para a caixa
		}
		p, err := lerPedidoApp(fs, projeto, args)
		if err == nil {
			err = abrirApp(exe, *porta, p)
		}
		if err != nil {
			texto := ""
			if logArq != "" { // lido antes do log.Print, para o erro não aparecer duas vezes
				texto = textoErro(err, logArq, desde)
			}
			log.Print(err)
			if texto != "" {
				caixaErro(texto)
			}
			os.Exit(1)
		}
	case "preparar": // o app chama quando a pessoa escolhe a pasta na tela de boas-vindas
		_ = fs.Parse(os.Args[2:])
		if err := prepararProjeto(exe, *porta, *projeto); err != nil {
			fmt.Fprintln(os.Stderr, err) // vai para a tela: sem a data do log
			os.Exit(1)
		}
	case "instalar":
		wt := fs.String("wt", wtPadrao(), "settings.json do Windows Terminal")
		semWT := fs.Bool("sem-wt", false, "não mexe no Windows Terminal")
		fs.Bool("sem-skill", false, "sem efeito: o instalar não grava mais skill")
		atalho := fs.String("atalho", desktopPadrao(), "pasta do atalho 'Orquestrador' (abre o seletor de pasta; vazio: nenhum)")
		atalhoApp := fs.Bool("atalho-app", false, "o atalho abre o app neste projeto, em vez do modo terminal; não mexe no Windows Terminal")
		comWindows := fs.Bool("iniciar-com-windows", false, "atalho do 'nucleo subir' na pasta Inicializar do Windows")
		_ = fs.Parse(os.Args[2:])
		saida(instalar(optsInstalar{Projeto: *projeto, Porta: *porta, Exe: exe, WT: *wt, SemWT: *semWT, Atalho: *atalho, AtalhoApp: *atalhoApp, ComWindows: *comWindows}))
	case "medir":
		for _, a := range os.Args[2:] {
			pid, _ := strconv.Atoi(a)
			t := medirConsole(pid)
			fmt.Println(t.L, t.C)
		}
	case "arquivar", "desarquivar": // nucleo arquivar|desarquivar [-projeto .] -missao <nome ou M<n>> [-porta N]
		missao := fs.String("missao", "", "M<n> ou o nome da missão")
		_ = fs.Parse(os.Args[2:])
		saida(arquivarPelaLinha(exe, *porta, *projeto, *missao, os.Args[1] == "arquivar"))
	default:
		fmt.Fprintln(os.Stderr, "uso: nucleo [orquestrador|app|subir|serve|instalar|log|arquivar|desarquivar] [opções]  (nucleo <comando> -h)")
		os.Exit(2)
	}
}

// opcaoDoZero: -do-zero. O -retomar antigo ainda é aceito, sem efeito, para um atalho que o traga continuar abrindo.
func opcaoDoZero(fs *flag.FlagSet) *bool {
	fs.Bool("retomar", false, "sem efeito: continuar a conversa é o padrão")
	return fs.Bool("do-zero", false, "reabre o orquestrador com a memória limpa, em vez de continuar a conversa dele")
}

// novoServidor: o Nucleo do "serve" deste canal. Só o stable migra o .nucleo: o dev moveria a pasta que o stable usa.
func novoServidor(porta int, exe string) *Nucleo {
	n := NovoNucleo()
	n.Canal, n.Porta, n.Exe, n.Modo = canal, porta, exe, "wt"
	n.Abridor = novoAbridor(n, abrirJanela)
	if canal == "stable" {
		n.AoAbrir = func(projeto string, reg *Registro) error {
			_, err := migrar(projeto, reg)
			return err
		}
	}
	return n
}

// servir atende em ln até o servidor ficar sem agente vivo por Ociosa.
func servir(n *Nucleo, ln net.Listener) error {
	srv := &http.Server{Handler: n.Handler()}
	srv.RegisterOnShutdown(n.Soltar)
	fim := make(chan error, 2)
	// com a porta já escutando: quem chega durante a reconciliação espera na fila em vez de subir outro servidor
	if err := n.Iniciar(func() { fim <- nil }); err != nil {
		ln.Close()
		n.Parar("erro")
		return err
	}
	go func() { fim <- srv.Serve(ln) }()
	err := <-fim
	motivo := "ocioso"
	if err != nil {
		motivo = "erro"
	}
	ctx, cancelar := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancelar()
	_ = srv.Shutdown(ctx)
	_ = srv.Close() // o listen do MCP nunca acaba sozinho
	n.Parar(motivo)
	return err
}

// aguardar: o "nucleo aguardar". Servidor fora do ar: sobe outro na porta da própria url.
func aguardar(ctx context.Context, exe, endereco string) (string, error) {
	u, err := url.Parse(endereco)
	if err != nil {
		return "", err
	}
	porta, err := strconv.Atoi(u.Port())
	if err != nil {
		return "", fmt.Errorf("url sem porta: %q", endereco)
	}
	return aguardarCliente(ctx, endereco, func() error {
		_, err := subir(exe, porta)
		return err
	})
}

func saida(msg string, err error) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(msg)
}

const perfilWorker = `{"name": "worker", "guid": "{4e75636c-656f-4000-8000-776f726b6572}", "commandline": "powershell.exe -NoLogo", "closeOnExit": "always", "hidden": true}`

type optsInstalar struct {
	Projeto, Exe, WT, Atalho string
	Porta                    int
	SemWT, ComWindows        bool
	AtalhoApp                bool // o atalho de Atalho abre o app, não o modo terminal
}

// entradaMCP: o servidor no .mcp.json. O Claude Code expande ${VAR:-} com o ambiente de quem abriu a sessão.
func entradaMCP(projeto string, porta int) map[string]any {
	return map[string]any{"type": "http", "url": fmt.Sprintf("http://127.0.0.1:%d/mcp", porta),
		"headers": map[string]string{HeaderProjeto: caminhoNoHeader(projeto), HeaderAgente: "${COMPASSO_AGENTE:-}", HeaderWS: "${COMPASSO_WS:-}", HeaderChave: chaveNoMCP}}
}

const chaveNoMCP = "${" + envChave + ":-}"

var muMCP sync.Mutex // dois agentes podem abrir ao mesmo tempo

// mandarChaveNoMCP acerta o .mcp.json gravado por uma versão que não tinha chave: sem o header, o agente que vai abrir ficaria
// sem ferramentas. Projeto sem a entrada deste servidor fica como está.
func mandarChaveNoMCP(projeto string) error {
	muMCP.Lock()
	defer muMCP.Unlock()
	arq := filepath.Join(projeto, ".mcp.json")
	cfg := map[string]any{}
	if err := lerJSON(arq, &cfg); errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return fmt.Errorf("%s ilegível: %w", arq, err)
	}
	srvs, _ := cfg["mcpServers"].(map[string]any)
	srv, _ := srvs[nomeServidor()].(map[string]any)
	h, _ := srv["headers"].(map[string]any)
	if h == nil || h[HeaderChave] == chaveNoMCP {
		return nil
	}
	h[HeaderChave] = chaveNoMCP
	return gravarMCP(arq, cfg)
}

var errMCPSoLeitura = errors.New("está somente leitura, e o compasso precisa gravar nele. Se o projeto é SVN, trave o arquivo (svn lock); senão, desmarque \"Somente leitura\" nas propriedades dele. Depois tente de novo")

// gravarMCP grava o .mcp.json, que pode estar no controle de versão: igual ao do disco, fica como está. O só leitura o compasso
// não tira: no SVN, é o que protege o lock de outra pessoa.
func gravarMCP(arq string, cfg map[string]any) error {
	atual := map[string]any{}
	if lerJSON(arq, &atual) == nil {
		a, errA := json.Marshal(atual)
		b, errB := json.Marshal(cfg)
		if errA == nil && errB == nil && bytes.Equal(a, b) {
			return nil
		}
	}
	if st, err := os.Stat(arq); err == nil && st.Mode().Perm()&0o200 == 0 {
		return fmt.Errorf("o arquivo %s %w", arq, errMCPSoLeitura)
	}
	return gravarJSON(arq, cfg)
}

func instalar(o optsInstalar) (string, error) {
	p, err := pastaProjeto(o.Projeto)
	if err != nil {
		return "", err
	}
	var msgs []string
	// .mcp.json do projeto: mantém os outros servidores (inclusive o do outro canal), troca só o deste
	mcpArq := filepath.Join(p, ".mcp.json")
	cfg := map[string]any{}
	if err := lerJSON(mcpArq, &cfg); err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("%s ilegível: %w", mcpArq, err)
	}
	srv, _ := cfg["mcpServers"].(map[string]any)
	if srv == nil {
		srv = map[string]any{}
	}
	srv[nomeServidor()] = entradaMCP(p, o.Porta)
	cfg["mcpServers"] = srv
	if err := gravarMCP(mcpArq, cfg); err != nil {
		return "", err
	}
	msgs = append(msgs, "MCP "+nomeServidor()+" registrado em "+mcpArq)
	m, err := aprovarMCP(p)
	if err != nil {
		return "", err
	}
	msgs = append(msgs, m)
	// o clis.json não é gravado aqui: o servidor o cria no 1º uso, depois de migrar o do .nucleo
	sufixo := strings.TrimPrefix(nomeServidor(), "compasso") // "" ou "-dev": um canal não sobrescreve o atalho do outro
	if o.Atalho != "" {
		nome, args, dir := "Orquestrador"+sufixo, "", filepath.Dir(o.Exe) // sem argumentos: abre os seletores
		if o.AtalhoApp {
			if _, err := dirApp(o.Exe); err != nil { // não cria um atalho que não abriria
				return "", err
			}
			nome, dir = nomeAtalhoApp(), p
			args = "app -projeto " + syscall.EscapeArg(p) + " -porta " + strconv.Itoa(o.Porta)
		}
		lnk := filepath.Join(o.Atalho, nome+".lnk")
		if st, err := os.Stat(o.Atalho); err != nil || !st.IsDir() {
			msgs = append(msgs, "atalho não criado: a pasta "+o.Atalho+" não existe (use -atalho <pasta>)")
		} else if err := criarAtalho(lnk, o.Exe, args, dir, 7); err != nil {
			return "", err
		} else {
			msgs = append(msgs, "atalho em "+lnk)
		}
	}
	if o.ComWindows {
		lnk := filepath.Join(startupPadrao(), "nucleo"+sufixo+" subir.lnk")
		if err := criarAtalho(lnk, o.Exe, "subir -porta "+strconv.Itoa(o.Porta), filepath.Dir(o.Exe), 7); err != nil {
			return "", err
		}
		msgs = append(msgs, "servidor inicia com o Windows ("+lnk+"; apague o atalho para desligar)")
	}
	if o.AtalhoApp { // o app não usa o Windows Terminal
		return strings.Join(msgs, "\n"), nil
	}
	if o.SemWT {
		return strings.Join(append(msgs, "Windows Terminal não alterado. Crie à mão o perfil: "+perfilWorker), "\n"), nil
	}
	// o perfil é conforto (fecha o painel do ajudante): sem ele o projeto fica instalado do mesmo jeito
	m, err = perfilWT(o.WT)
	if err != nil {
		m = fmt.Sprintf("AVISO: não criei o perfil 'worker' no Windows Terminal (%v). Crie à mão, em profiles.list do %s: %s", err, o.WT, perfilWorker)
	}
	return strings.Join(append(msgs, m), "\n"), nil
}

// perfilWT cria o perfil "worker" (closeOnExit: always) se faltar, com backup antes. JSON com comentários: não mexe.
func perfilWT(caminho string) (string, error) {
	b, err := os.ReadFile(caminho)
	if err != nil {
		return "", err
	}
	var cfg map[string]any
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	if err := d.Decode(&cfg); err != nil {
		return "", fmt.Errorf("settings.json do wt não é JSON puro (%v): não alterei", err)
	}
	prof, _ := cfg["profiles"].(map[string]any)
	lista, ok := prof["list"].([]any)
	if !ok {
		return "", errors.New("settings.json do wt sem profiles.list: não alterei")
	}
	for _, x := range lista {
		if m, _ := x.(map[string]any); m["name"] == "worker" {
			return "perfil 'worker' já existe no Windows Terminal", nil
		}
	}
	var novo map[string]any
	_ = json.Unmarshal([]byte(perfilWorker), &novo)
	prof["list"] = append(lista, novo)
	bak := caminho + ".bak-" + time.Now().Format("20060102-150405")
	if err := os.WriteFile(bak, b, 0o644); err != nil {
		return "", err
	}
	if err := gravarJSON(caminho, cfg); err != nil {
		return "", err
	}
	return "perfil 'worker' criado no Windows Terminal (backup: " + bak + ")", nil
}
