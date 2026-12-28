package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// init: copiado como claude.exe, o binário de teste só anota o que recebeu (o nome da variável não pode começar por
// CLAUDE nem COMPASSO: o abrir.ps1 as apaga).
func init() {
	if arq := os.Getenv("FALSO_CLI"); arq != "" && strings.EqualFold(filepath.Base(os.Args[0]), "claude.exe") {
		b, _ := json.Marshal(append([]string{os.Getenv("COMPASSO_AGENTE")}, os.Args[1:]...))
		_ = os.WriteFile(arq, b, 0o644)
		os.Exit(0)
	}
}

// perfilFalso: pasta de usuário e do Windows em temporários. Nada do perfil real é lido nem escrito.
func perfilFalso(t *testing.T) (home, projeto, wt string) {
	t.Helper()
	home = filepath.Join(t.TempDir(), "João da Silva")
	t.Setenv("USERPROFILE", home)
	t.Setenv("HOME", home)
	t.Setenv("APPDATA", filepath.Join(home, "AppData", "Roaming"))
	t.Setenv("LOCALAPPDATA", filepath.Join(home, "AppData", "Local"))
	trocarPastaConhecida(t, "", errors.New("perfil falso")) // a pasta conhecida não segue o USERPROFILE: seria a real
	projeto = filepath.Join(t.TempDir(), "meu proj")
	if err := os.MkdirAll(projeto, 0o755); err != nil {
		t.Fatal(err)
	}
	wt = wtPadrao()
	escreverArq(t, wt, `{"profiles":{"list":[]}}`)
	return home, projeto, wt
}

func escreverArq(t *testing.T, arq, texto string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(arq), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(arq, []byte(texto), 0o644); err != nil {
		t.Fatal(err)
	}
}

func lerArq(t *testing.T, arq string) string {
	t.Helper()
	b, err := os.ReadFile(arq)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func noCanal(t *testing.T, c string) {
	antes := canal
	canal = c
	t.Cleanup(func() { canal = antes })
}

func TestInstalarDev(t *testing.T) {
	home, projeto, wt := perfilFalso(t)
	if canal != "dev" || portaPadrao() != 7778 || dirUsuario() != filepath.Join(home, ".compasso", "dev") {
		t.Fatal("o build sem -ldflags tem de ser o dev:", canal, portaPadrao(), dirUsuario())
	}
	escreverArq(t, filepath.Join(projeto, ".mcp.json"), `{"mcpServers":{"compasso":{"type":"http","url":"http://x"},"outro":{"command":"y"}}}`)
	arqLocal := filepath.Join(projeto, ".claude", "settings.local.json")
	escreverArq(t, arqLocal, `{"permissions":{"allow":["Bash(ls)"]},"enabledMcpjsonServers":["compasso"]}`)
	if instalado(projeto, 7778) {
		t.Fatal("ainda não instalou")
	}
	if _, err := instalar(optsInstalar{Projeto: projeto, Porta: 7778, Exe: `C:\x\nucleo.exe`, WT: wt}); err != nil {
		t.Fatal(err)
	}
	var cfg struct {
		MCPServers map[string]struct {
			Type, URL string
			Headers   map[string]string
		}
	}
	if err := lerJSON(filepath.Join(projeto, ".mcp.json"), &cfg); err != nil {
		t.Fatal(err)
	}
	s := cfg.MCPServers["compasso-dev"]
	quer := map[string]string{"X-Nucleo-Projeto": projeto, "X-Compasso-Agente": "${COMPASSO_AGENTE:-}", "X-Compasso-WS": "${COMPASSO_WS:-}",
		"X-Compasso-Chave": "${COMPASSO_CHAVE:-}"}
	if s.Type != "http" || s.URL != "http://127.0.0.1:7778/mcp" || len(s.Headers) != len(quer) {
		t.Fatalf("compasso-dev: %+v", s)
	}
	for k, v := range quer {
		if s.Headers[k] != v {
			t.Errorf("header %s = %q, quero %q", k, s.Headers[k], v)
		}
	}
	if len(cfg.MCPServers) != 3 || cfg.MCPServers["compasso"].URL != "http://x" {
		t.Fatal("os outros servidores têm de ficar:", cfg.MCPServers)
	}
	if st := lerArq(t, arqLocal); !strings.Contains(st, `"compasso-dev"`) || !strings.Contains(st, `"compasso"`) || !strings.Contains(st, "Bash(ls)") {
		t.Fatal("settings.local.json:", st)
	}
	if !instalado(projeto, 7778) || instalado(projeto, 7779) {
		t.Fatal("instalado() não bate com o .mcp.json")
	}
	if _, err := os.Stat(filepath.Join(home, ".claude")); err == nil {
		t.Fatal("o canal dev não grava nada em ~\\.claude")
	}
	if !strings.Contains(lerArq(t, wt), `"name": "worker"`) {
		t.Fatal("perfil worker no wt falso")
	}
}

// O atalho aponta para o .ico gravado ao lado do alvo; sem conseguir gravar, o atalho sai assim mesmo.
func TestAtalhoComIcone(t *testing.T) {
	dir := t.TempDir()
	exe, lnk := filepath.Join(dir, "nucleo.exe"), filepath.Join(dir, "a.lnk")
	local := func(lnk string) string {
		out, err := exec.Command("powershell.exe", "-NoProfile", "-Command",
			"(New-Object -ComObject WScript.Shell).CreateShortcut('"+q(lnk)+"').IconLocation").Output()
		if err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(string(out))
	}
	if err := criarAtalho(lnk, exe, "", dir, 7); err != nil {
		t.Fatal(err)
	}
	ico := filepath.Join(dir, "compasso.ico")
	if got := local(lnk); !strings.HasSuffix(strings.ToLower(got), `\compasso.ico,0`) || lerArq(t, ico) != string(icone) {
		t.Fatal("IconLocation:", got)
	}
	outro, lnk2 := t.TempDir(), filepath.Join(dir, "b.lnk")
	if err := os.Mkdir(filepath.Join(outro, "compasso.ico"), 0o755); err != nil { // impede a gravação
		t.Fatal(err)
	}
	if err := criarAtalho(lnk2, filepath.Join(outro, "nucleo.exe"), "", outro, 7); err != nil {
		t.Fatal(err)
	}
	if got := local(lnk2); got != ",0" {
		t.Fatal("sem .ico, o atalho fica com o ícone do alvo:", got)
	}
}

func trocarPastaConhecida(t *testing.T, pasta string, err error) {
	antes := pastaConhecida
	pastaConhecida = func() (string, error) { return pasta, err }
	t.Cleanup(func() { pastaConhecida = antes })
}

// A Área de Trabalho redirecionada (OneDrive) vem do Windows; sem resposta, a do perfil.
func TestDesktopPadrao(t *testing.T) {
	home, _, _ := perfilFalso(t)
	reserva := filepath.Join(home, "Desktop")
	nuvem := filepath.Join(home, "OneDrive - Empresa", "Área de Trabalho")
	for _, c := range []struct {
		pasta string
		err   error
		quer  string
	}{{nuvem, nil, nuvem}, {"", nil, reserva}, {nuvem, errors.New("x"), reserva}} {
		trocarPastaConhecida(t, c.pasta, c.err)
		if got := desktopPadrao(); got != c.quer {
			t.Errorf("desktopPadrao(%q, %v) = %q, quero %q", c.pasta, c.err, got, c.quer)
		}
	}
}

// -atalho-app: o .lnk abre o app no projeto, sai no lugar do atalho do modo terminal e o Windows Terminal fica como está.
func TestAtalhoDoApp(t *testing.T) {
	_, projeto, wt := perfilFalso(t)
	repo, desktop := filepath.Join(t.TempDir(), "João repo"), t.TempDir()
	exe := filepath.Join(repo, "nucleo", "bin", "nucleo.exe")
	escreverArq(t, exe, "")
	o := optsInstalar{Projeto: projeto, Porta: 17977, Exe: exe, WT: wt, Atalho: desktop, AtalhoApp: true}
	lnk := filepath.Join(desktop, "Compasso dev.lnk")
	if _, err := instalar(o); err == nil || !strings.Contains(err.Error(), "-app <pasta do app>") {
		t.Fatal("sem o app, não há atalho:", err)
	}
	if _, err := os.Stat(lnk); err == nil {
		t.Fatal("criou um atalho que não abriria")
	}
	escreverArq(t, filepath.Join(repo, "app", "package.json"), "{}")
	msg, err := instalar(o)
	if err != nil || !strings.Contains(msg, lnk) || strings.Contains(msg, "Windows Terminal") {
		t.Fatal(msg, err)
	}
	r, err := dialogo(`$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); `+
		`$r = $s.TargetPath, $s.Arguments, $s.WorkingDirectory, $s.IconLocation -join [char]10`, "LNK="+lnk)
	lido := strings.Split(r, "\n")
	if err != nil || len(lido) != 4 {
		t.Fatal(r, err)
	}
	mesmo := func(a, b string) bool { // o Windows pode devolver o caminho longo de um 8.3
		x, errX := os.Stat(a)
		y, errY := os.Stat(b)
		return errX == nil && errY == nil && os.SameFile(x, y)
	}
	if !mesmo(lido[0], exe) {
		t.Error("alvo:", lido[0])
	}
	if quer := `app -projeto "` + projeto + `" -porta 17977`; lido[1] != quer {
		t.Errorf("argumentos: %q, quero %q", lido[1], quer)
	}
	if !mesmo(lido[2], projeto) {
		t.Error("pasta inicial:", lido[2])
	}
	if ico, ok := strings.CutSuffix(lido[3], ",0"); !ok || !mesmo(ico, filepath.Join(filepath.Dir(exe), "compasso.ico")) {
		t.Error("ícone:", lido[3])
	}
	if ls, _ := filepath.Glob(filepath.Join(desktop, "*.lnk")); len(ls) != 1 {
		t.Error("só o atalho do app:", ls)
	}
	if lerArq(t, wt) != `{"profiles":{"list":[]}}` || !instalado(projeto, 17977) {
		t.Error("o wt não muda e o projeto fica instalado")
	}
}

// P7: settings.json do wt com comentário, ou ausente, vira aviso; o projeto fica instalado.
func TestInstalarWTQuebrado(t *testing.T) {
	_, projeto, wt := perfilFalso(t)
	escreverArq(t, wt, "{ // comentário\n}")
	for _, caminho := range []string{wt, filepath.Join(t.TempDir(), "nao-existe.json")} {
		msg, err := instalar(optsInstalar{Projeto: projeto, Porta: 7778, WT: caminho})
		if err != nil || !strings.Contains(msg, "AVISO") || !instalado(projeto, 7778) {
			t.Fatal(msg, err)
		}
	}
}

func TestWTPadrao(t *testing.T) {
	local := t.TempDir()
	t.Setenv("LOCALAPPDATA", local)
	loja := filepath.Join(local, `Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json`)
	if wtPadrao() != loja {
		t.Fatal("sem nenhum, o da loja:", wtPadrao())
	}
	for _, c := range []string{ // do de menor para o de maior preferência
		filepath.Join(local, `Microsoft\Windows Terminal\settings.json`),
		filepath.Join(local, `Packages\Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe\LocalState\settings.json`),
		loja,
	} {
		escreverArq(t, c, "{}")
		if wtPadrao() != c {
			t.Fatalf("wtPadrao = %s, quero %s", wtPadrao(), c)
		}
	}
}

func TestPromptSemSkill(t *testing.T) {
	for c, mcp := range map[string]string{"stable": "compasso", "dev": "compasso-dev"} {
		noCanal(t, c)
		for _, fila := range []bool{false, true} {
			p := textoOrq(`C:\x\nucleo.exe`, fila, false, false, false, "desligada", "proj")
			if strings.Contains(p, "# Planejar com o dono") || strings.Contains(p, "{{") || !strings.Contains(p, "`"+mcp+":planejar`") ||
				!strings.Contains(p, "mcp__"+mcp+"__c-*") || !strings.Contains(p, `C:\x\nucleo.exe' subir`) {
				t.Fatal("prompt do "+c+":", p)
			}
			// só com a fila ligada ele deixa de medir a memória por conta própria
			if strings.Contains(p, "FreePhysicalMemory") == fila || strings.Contains(p, "entra numa fila e abre sozinho") != fila {
				t.Fatal("fila", fila, "no prompt do "+c+":", p)
			}
		}
	}
	// o fluxo antigo saiu dos textos
	for nome, texto := range map[string]string{"orquestrador.md": orqMD, "SKILL.md": planejarMD, "modelo-task.md": modeloTask} {
		for _, velho := range []string{"SendMessage", "orquestrador=", "limite de 8", "Máximo de 8", "[orq:"} {
			if strings.Contains(texto, velho) {
				t.Errorf("%s ainda cita %q", nome, velho)
			}
		}
	}
}

// Os textos só podem citar ferramenta que o servidor tem, e nenhuma {{marca}} pode sobrar no que o agente lê.
func TestTextosCitamSoFerramentasQueExistem(t *testing.T) {
	ctx := context.Background()
	doServidor, doCliente := mcp.NewInMemoryTransports()
	if _, err := NovoNucleo().servidorMCP(true).Connect(ctx, doServidor, nil); err != nil {
		t.Fatal(err)
	}
	s, err := mcp.NewClient(&mcp.Implementation{Name: "teste", Version: "t"}, nil).Connect(ctx, doCliente, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	lista, err := s.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	existe := map[string]bool{}
	for _, f := range lista.Tools {
		existe[f.Name] = true
	}

	home, projeto, _ := perfilFalso(t)
	n := NovoNucleo()
	n.Casa = home
	plugin, err := n.gravarPlugin(projeto)
	if err != nil {
		t.Fatal(err)
	}
	textos := map[string]string{
		"orquestrador.md": textoOrq(`C:\x\nucleo.exe`, false, false, false, false, "nossa", "proj") + textoOrq(`C:\x\nucleo.exe`, true, true, true, true, "parada", "proj"),
		"SKILL.md":        lerArq(t, filepath.Join(plugin, "skills", "planejar", "SKILL.md")),
		"modelo-task.md":  strings.ReplaceAll(modeloTask, "{{ID}}", "001"),
	}
	citada := regexp.MustCompile(`\bc-[a-z]+(-[a-z]+)*`)
	for nome, texto := range textos {
		if strings.Contains(texto, "{{") {
			t.Errorf("%s tem {{marca}} sem trocar", nome)
		}
		for _, f := range citada.FindAllString(texto, -1) {
			if !existe[f] {
				t.Errorf("%s cita %s, que o servidor não tem", nome, f)
			}
		}
	}
}

// A triagem que versões antigas instalavam em ~\.claude\skills: igual sai, mudada fica com aviso, ausente não nasce.
func TestSkillAntiga(t *testing.T) {
	antiga := strings.ReplaceAll(lerArq(t, filepath.Join("testdata", "triagem-antiga.md")), "\r\n", "\n")
	for _, c := range []struct {
		nome, canal, antes string // antes "" = sem o arquivo
		fica               bool
		log                string
	}{
		{"igual", "stable", antiga, false, "antiga_removida"},
		{"igual com CRLF", "stable", strings.ReplaceAll(antiga, "\n", "\r\n"), false, "antiga_removida"},
		{"mudada", "stable", antiga + "minha linha\n", true, "antiga_mantida"},
		{"de outro dono", "stable", "---\nname: triagem\n---\nminha", true, ""},
		{"ausente", "stable", "", false, ""},
		{"o dev não toca", "dev", antiga, true, ""},
	} {
		t.Run(c.nome, func(t *testing.T) {
			home, projeto, _ := perfilFalso(t)
			n := NovoNucleo()
			n.Canal, n.Casa = c.canal, home
			// a triagem que a versão anterior gravou no plugin sai nos dois canais
			velhaNoPlugin := filepath.Join(n.dados(home), "plugin", "skills", "triagem")
			escreverArq(t, filepath.Join(velhaNoPlugin, "SKILL.md"), antiga)
			arq := arqSkill(home)
			if c.antes != "" {
				escreverArq(t, arq, c.antes)
			}
			if _, err := n.gravarPlugin(projeto); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(velhaNoPlugin); !os.IsNotExist(err) {
				t.Fatal("o plugin ficaria com as duas skills:", err)
			}
			b, err := os.ReadFile(arq)
			if (err == nil) != c.fica || (c.fica && string(b) != c.antes) {
				t.Fatalf("arquivo: existe=%v %q", err == nil, b)
			}
			if c.antes == "" {
				if _, err := os.Stat(filepath.Join(home, ".claude")); err == nil {
					t.Fatal("sem a skill antiga, nada é criado em ~\\.claude")
				}
			}
			ls, _ := filepath.Glob(filepath.Join(projeto, ".compasso", "eventos-*.jsonl"))
			log := ""
			for _, l := range ls {
				log += lerArq(t, l)
			}
			if (c.log == "" && strings.Contains(log, `"skill"`)) || !strings.Contains(log, c.log) {
				t.Fatal("log:", log)
			}
		})
	}
}

// O script do seletor roda de verdade, sem mostrar a janela: o ShowDialog e a caixa do nome são trocados.
func TestSeletorDeMissao(t *testing.T) {
	roda := func(missoes string) string {
		s := strings.Replace(listaMissoes, "$f.ShowDialog()", "'OK'", 1)
		s = strings.Replace(s, "[Microsoft.VisualBasic.Interaction]::InputBox('Nome da missão nova', 'Missão')", "'Relatório de março'", 1)
		if strings.Count(s, "ShowDialog") != 0 || !strings.Contains(s, "março") {
			t.Fatal("o teste não achou os pontos de troca no script")
		}
		r, err := dialogo(s, "NUCLEO_MISSOES="+missoes)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	if r := roda("M1 · Limpeza\nM2 · Gestão"); r != "M2" {
		t.Errorf("a última missão vem marcada: %q", r)
	}
	if r := roda(""); r != "Relatório de março" {
		t.Errorf("sem missão, só 'Nova missão…', e o nome volta com acento: %q", r)
	}
}

// Ponta a ponta sem wt nem claude: servidor do canal dev, lançador, abrir.ps1 de verdade no PowerShell e um claude falso.
func TestOrquestradorPontaAPonta(t *testing.T) {
	home, projeto, _ := perfilFalso(t)
	bin := t.TempDir()
	claude := filepath.Join(bin, "claude.exe")
	elo(t, claude)
	recebido := filepath.Join(bin, "recebido.json")
	t.Setenv("FALSO_CLI", recebido)
	escreverArq(t, filepath.Join(projeto, ".compasso", "dev", "clis.json"), `{"claude":"'`+strings.ReplaceAll(claude, `\`, `\\`)+`'"}`)

	var janelas [][]string
	var n *Nucleo
	abrirJanela = func(a []string) error {
		// com a máquina ocupada o PowerShell leva mais que os 5 s do ocioso para dar o olá, e o servidor sairia no meio
		n.vida.Entrar("teste")
		defer n.vida.Sair("teste")
		janelas = append(janelas, a)
		i := slices.Index(a, "powershell.exe")
		out, err := exec.Command(a[i], a[i+1:]...).CombinedOutput()
		if err != nil {
			t.Errorf("abrir.ps1: %v %s", err, out)
		}
		return nil
	}
	antesPasta, antesMissao := escolherPasta, escolherMissao
	t.Cleanup(func() { abrirJanela, escolherPasta, escolherMissao = nil, antesPasta, antesMissao })
	escolherMissao = func([]string) (string, error) { t.Error("com -missao não há seletor"); return "", nil }

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	porta := ln.Addr().(*net.TCPAddr).Port
	exe := `C:\pasta do nucleo\nucleo.exe`
	n = novoServidor(porta, exe)
	n.Ociosa, n.Prazo = 5*time.Second, 2*time.Second
	if n.Canal != "dev" || n.AoAbrir != nil || n.Abridor == nil {
		t.Fatal("o dev não migra o .nucleo e tem abridor")
	}
	fim := make(chan error, 1)
	go func() { fim <- servir(n, ln) }()
	t.Cleanup(func() { n.Parar("erro") })

	msg, err := orquestrador(exe, porta, pedidoOrq{Projeto: projeto, Missao: "Fechar caixa"}, false)
	if err != nil || !strings.Contains(msg, "orquestrador aberto") || len(janelas) != 1 {
		t.Fatal(msg, err, janelas)
	}
	if a := strings.Join(janelas[0], " "); !strings.HasPrefix(a, "-w compasso-meu-proj-dev-M1 new-tab -d "+projeto) {
		t.Fatal("wt:", a)
	}
	var args []string
	if err := json.Unmarshal([]byte(lerArq(t, recebido)), &args); err != nil {
		t.Fatal(err)
	}
	depois := func(opcao string) string {
		i := slices.Index(args, opcao)
		if i < 0 || i+1 >= len(args) {
			t.Fatalf("sem %s em %q", opcao, args)
		}
		return args[i+1]
	}
	dir := filepath.Join(projeto, ".compasso", "dev", "missoes", "M1", "O1")
	if args[0] == "" || depois("--settings") != filepath.Join(dir, "settings.json") || depois("--session-id") == "" ||
		depois("-n") != "orq-meu-proj-dev-M1-O1" || depois("--append-system-prompt-file") != filepath.Join(dir, "prompt.md") ||
		!strings.HasPrefix(args[len(args)-1], "Voce e o O1 da missao M1. Chame c-status") {
		t.Fatalf("o claude recebeu: %q", args)
	}
	// o caminho do plugin, com espaço e acento, atravessa o abrir.ps1 inteiro e aponta para a skill gravada
	plugin := filepath.Join(home, ".compasso", "dev", "plugin")
	if depois("--plugin-dir") != plugin || !strings.Contains(lerArq(t, filepath.Join(plugin, ".claude-plugin", "plugin.json")), `"compasso-dev"`) {
		t.Fatalf("--plugin-dir: %q", args)
	}
	if sk := lerArq(t, filepath.Join(plugin, "skills", "planejar", "SKILL.md")); !strings.HasPrefix(sk, "---") || !strings.Contains(sk, "MCP `compasso-dev`") || strings.Contains(sk, "{{") {
		t.Fatal("skill do plugin:", sk)
	}
	if md := lerArq(t, filepath.Join(dir, "prompt.md")); !strings.Contains(md, "mcp__compasso-dev__c-*") || !strings.Contains(md, "Fechar caixa") {
		t.Fatal("prompt.md:", md)
	}

	// o olá chegou (o O1 ficou vivo) e o fim do processo o encerrou
	estado := func() (s []string) {
		var a arvore
		if err := api(porta, "GET", "/api/arvore?projeto="+strings.ReplaceAll(projeto, " ", "%20"), nil, &a); err != nil {
			t.Fatal(err)
		}
		for _, x := range a.Missoes[0].Agentes {
			s = append(s, x.Codigo+" "+x.Estado+" "+x.Motivo)
		}
		return s
	}
	for ate := time.Now().Add(paciencia); !slices.Equal(estado(), []string{"O1 encerrado saiu"}); time.Sleep(50 * time.Millisecond) {
		if time.Now().After(ate) {
			t.Fatal("agentes:", estado())
		}
	}

	// dois cliques: pasta, depois a lista das missões; cancelar não abre nada
	var itens []string
	escolherPasta = func(ini string) (string, error) {
		if ini != projeto {
			t.Error("o seletor de pasta começa no último projeto:", ini)
		}
		return projeto, nil
	}
	escolherMissao = func(x []string) (string, error) { itens = x; return "", nil }
	if err := duploClique(exe, porta); err != nil || !slices.Equal(itens, []string{"M1 · Fechar caixa"}) || len(janelas) != 1 {
		t.Fatal(err, itens, len(janelas))
	}

	// -imprimir: não pergunta nem abre, devolve a linha
	escolherMissao = func([]string) (string, error) { t.Error("-imprimir não pergunta"); return "", nil }
	abrirJanela = func([]string) error { t.Error("-imprimir não abre"); return nil }
	linha, err := orquestrador(exe, porta, pedidoOrq{Projeto: projeto}, true)
	ps1 := filepath.Join(projeto, ".compasso", "dev", "missoes", "M1", "O1", "abrir.ps1") // reabre o mesmo
	if err != nil || linha != `powershell.exe -NoLogo -ExecutionPolicy Bypass -File "`+ps1+`"` {
		t.Fatal(linha, err)
	}
	validarPS1(t, ps1)

	select { // o O1 reaberto nunca dá olá: vence o prazo, depois o ocioso
	case err := <-fim:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(paciencia):
		t.Fatal("o servidor não saiu ocioso")
	}
	for _, c := range []string{filepath.Join(home, ".compasso", "dev", "compasso.db"), filepath.Join(projeto, ".compasso", "dev", "compasso.db")} {
		if _, err := os.Stat(c); err != nil {
			t.Error("dados do canal dev:", err)
		}
	}
	for _, c := range []string{filepath.Join(home, ".claude"), filepath.Join(home, ".compasso", "compasso.db"), filepath.Join(projeto, ".compasso", "compasso.db")} {
		if _, err := os.Stat(c); err == nil {
			t.Error("o dev não pode escrever em", c)
		}
	}
}
