package main

// Lado do dono (docs/arquitetura-v2.md, 5 passo 1): subir o servidor, instalar o projeto, escolher a missão e abrir o
// orquestrador pela API. Quem escreve nos bancos é o servidor; aqui só se fala com ele por HTTP.

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf16"

	"golang.org/x/sys/windows"
)

//go:embed orquestrador.md
var orqMD string

//go:embed skills/planejar/SKILL.md
var planejarMD string

// cópia de app/recursos/icone.ico (o go:embed não alcança fora do módulo)
//
//go:embed icone.ico
var icone []byte

// canal: o build sem -ldflags é o dev. Só o script de instalação do stable passa -ldflags "-X main.canal=stable".
var canal = "dev"

func portaPadrao() int {
	if canal == "stable" {
		return 7777
	}
	return 7778
}

// nomeServidor: o nome do MCP no .mcp.json ("compasso" ou "compasso-dev").
func nomeServidor() string { return (&Nucleo{Canal: canal}).nomeMCP() }

// dirUsuario: %USERPROFILE%\.compasso[\dev] (serve.log e o último projeto aberto).
func dirUsuario() string {
	h, _ := os.UserHomeDir()
	return (&Nucleo{Canal: canal}).dados(h)
}

type config struct {
	Ultimo string `json:"ultimo,omitempty"`
}

// nome próprio: o .compasso do usuário também guarda restos do harness antigo
const arqLancador = "lancador.json"

func arqUltimo() string { return filepath.Join(dirUsuario(), arqLancador) }

// ultimoProjeto: a pasta aberta por último, pelo app ou pelo modo terminal ("" = nenhuma).
func ultimoProjeto() string {
	var c config
	if err := lerJSON(arqUltimo(), &c); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("%s ilegível: %v", arqUltimo(), err)
	}
	return c.Ultimo
}

// textoOrq: o prompt do orquestrador. A skill planejar não vai aqui: ele a carrega do plugin (gravarPlugin). fila = a fila
// de ajudantes está ligada; decisor = ele escolhe a linha da tabela (decisor.go); contas = há mais de uma numa IA; memoria = o Modo dela para este agente, e
// projeto, o nome dele lá. Das linhas marcadas, ficam as do caso.
func textoOrq(exe string, fila, decisor, navegador, contas bool, memoria, projeto string) string {
	com := memoria == "nossa" || memoria == "do_dono"
	marcas := map[string]bool{"{{COM_FILA}}": fila, "{{SEM_FILA}}": !fila, "{{COM_DECISOR}}": decisor, "{{SEM_DECISOR}}": !decisor, "{{COM_NAVEGADOR}}": navegador, "{{COM_CONTAS}}": contas,
		"{{COM_MEMORIA}}": com, "{{SEM_MEMORIA}}": !com, "{{MEMORIA_NOSSA}}": memoria == "nossa", "{{MEMORIA_DO_DONO}}": memoria == "do_dono"}
	var md strings.Builder
linhas:
	for linha := range strings.Lines(orqMD) {
		for marca, fica := range marcas {
			if resto, tem := strings.CutPrefix(linha, marca); tem {
				if !fica {
					continue linhas
				}
				linha = resto
				break
			}
		}
		md.WriteString(linha)
	}
	return strings.NewReplacer("{{NUCLEO}}", q(exe), "{{MCP}}", nomeServidor(), "{{PROJETO_MEMORIA}}", projeto).Replace(md.String())
}

// ---- servidor ----

// subir: sobe "nucleo serve" em segundo plano, sem janela, se ninguém escuta na porta. Porta de outro programa: erro.
func subir(exe string, porta int) (string, error) {
	if vivo, err := servidorNoAr(porta); err != nil {
		return "", err
	} else if vivo {
		return fmt.Sprintf("servidor já rodando em 127.0.0.1:%d", porta), nil
	}
	if err := os.MkdirAll(dirUsuario(), 0o755); err != nil {
		return "", err
	}
	logArq := filepath.Join(dirUsuario(), "serve.log")
	lf, err := os.OpenFile(logArq, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return "", err
	}
	defer lf.Close()
	pai := paiForaDoAgente() // chamado de dentro de um agente, o servidor não pode acabar com ele
	if pai != 0 {
		defer syscall.CloseHandle(pai)
	}
	iniciar := func(flags uint32) error {
		c := exec.Command(exe, "serve", "-porta", strconv.Itoa(porta))
		c.Dir, c.Stdout, c.Stderr = dirUsuario(), lf, lf
		// quem sobe o servidor pode ser um agente, e a chave dele não é do servidor
		c.Env = slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(strings.ToUpper(v), envChave+"=") })
		c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: flags, ParentProcess: pai}
		if err := c.Start(); err != nil {
			return err
		}
		return c.Process.Release()
	}
	// CREATE_NO_WINDOW: console oculto, que os filhos (taskkill, medir) herdam sem piscar.
	// CREATE_BREAKAWAY_FROM_JOB: não morre com o job de quem chamou; se o job não deixa, sobe sem ele.
	if err := iniciar(0x08000000 | 0x01000000); err != nil {
		if err := iniciar(0x08000000); err != nil {
			return "", err
		}
	}
	for fim := time.Now().Add(5 * time.Second); time.Now().Before(fim); time.Sleep(100 * time.Millisecond) {
		if vivo, err := servidorNoAr(porta); err != nil {
			return "", err
		} else if vivo {
			return fmt.Sprintf("servidor iniciado em segundo plano em 127.0.0.1:%d (log: %s)", porta, logArq), nil
		}
	}
	return "", fmt.Errorf("o servidor não respondeu na porta %d em 5 s (veja %s)", porta, logArq)
}

// api chama o servidor local. O prazo é folgado: a 1ª abertura de um projeto migra o .nucleo e readota os agentes.
func api(porta int, metodo, rota string, corpo, saida any) error {
	var j []byte
	if corpo != nil {
		var err error
		if j, err = json.Marshal(corpo); err != nil {
			return err
		}
	}
	mandar := func(chave string) (*http.Response, error) {
		req, err := http.NewRequest(metodo, fmt.Sprintf("http://127.0.0.1:%d%s", porta, rota), bytes.NewReader(j))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(HeaderChave, chave)
		return (&http.Client{Timeout: 2 * time.Minute}).Do(req)
	}
	chave := lerChave(porta)
	resp, err := mandar(chave)
	if err == nil && resp.StatusCode == http.StatusUnauthorized {
		// o servidor que está subindo já aceita a ligação antes de trocar a chave: a que se leu pode ser a da partida anterior
		if nova := lerChave(porta); nova != chave {
			resp.Body.Close()
			resp, err = mandar(nova)
		}
	}
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		txt, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
		var e struct{ Erro string }
		switch {
		case json.Unmarshal(txt, &e) == nil && e.Erro != "":
			return errors.New(e.Erro)
		case resp.StatusCode == http.StatusNotFound:
			return fmt.Errorf("quem escuta na porta %d não tem %s: é um servidor antigo, feche-o e tente de novo", porta, rota)
		}
		return fmt.Errorf("%s: %s", resp.Status, strings.TrimSpace(string(txt)))
	}
	return json.NewDecoder(resp.Body).Decode(saida)
}

// ---- orquestrador ----

// instalado: o .mcp.json do projeto tem a entrada deste canal.
func instalado(p string, porta int) bool {
	var cfg struct {
		MCPServers map[string]struct {
			URL     string            `json:"url"`
			Headers map[string]string `json:"headers"`
		} `json:"mcpServers"`
	}
	if lerJSON(filepath.Join(p, ".mcp.json"), &cfg) != nil {
		return false
	}
	s := cfg.MCPServers[nomeServidor()]
	quer := entradaMCP(p, porta)
	if s.URL != quer["url"] {
		return false
	}
	for k, v := range quer["headers"].(map[string]string) {
		if s.Headers[k] != v {
			return false
		}
	}
	return true
}

// abrirJanela troca o "abrir o wt" do abridor; nil = o de verdade (só o teste preenche).
var abrirJanela func(args []string) error

// novoAbridor: o adaptador do Windows Terminal (painel.go), o mesmo no serve e no lançador.
func novoAbridor(n *Nucleo, wt func([]string) error) Abridor {
	a := NovoAbridorWT(n)
	if wt != nil {
		a.AbrirWT = wt
	}
	return a
}

// orquestrador: o comando que os dois cliques e a interface chamam. Sobe o servidor, instala o projeto se faltar,
// pergunta a missão se não veio, cria o O<n> pela API e abre o terminal dele.
// imprimir: não abre nada nem pergunta; devolve a linha para outro terminal rodar (a interface).
func orquestrador(exe string, porta int, p pedidoOrq, imprimir bool) (string, error) {
	pasta, err := pastaProjeto(p.Projeto)
	if err != nil {
		return "", err
	}
	p.Projeto, p.Terminal = pasta, "wt"
	var msgs []string
	m, err := subir(exe, porta)
	if err != nil {
		return "", err
	}
	msgs = append(msgs, m)
	if !instalado(pasta, porta) {
		o := optsInstalar{Projeto: pasta, Porta: porta, Exe: exe, WT: wtPadrao()}
		if canal == "stable" { // o dev não põe atalho sozinho na área de trabalho
			o.Atalho = desktopPadrao()
		}
		m, err := instalar(o)
		if err != nil {
			return "", err
		}
		msgs = append(msgs, m)
	}
	_ = gravarJSON(arqUltimo(), config{Ultimo: pasta})

	if p.Missao == "" && !imprimir {
		var a arvore
		if err := api(porta, "GET", "/api/arvore?projeto="+url.QueryEscape(pasta), nil, &a); err != nil {
			return "", err
		}
		var itens []string
		for _, x := range a.Missoes {
			if x.Estado == "ativa" {
				itens = append(itens, x.Codigo+" · "+strings.Join(strings.Fields(x.Nome), " "))
			}
		}
		if p.Missao, err = escolherMissao(itens); err != nil {
			return "", err
		}
		if p.Missao == "" {
			return strings.Join(append(msgs, "nenhuma missão escolhida: nada aberto"), "\n"), nil
		}
		// o dono pode ter demorado mais que o prazo ocioso do servidor
		if _, err := subir(exe, porta); err != nil {
			return "", err
		}
	}
	var r respostaOrq
	if err := api(porta, "POST", "/api/orquestrador", p, &r); err != nil {
		return "", err
	}
	cmd := Comando(r.Comando)
	ab := Abertura{Agente: RegAgente{ID: r.Agente, Papel: "orquestrador", SessaoNome: r.SessaoNome}, WS: r.WS, Slug: r.Slug,
		Projeto: pasta, Missao: r.Missao, Dir: r.Dir, URL: fmt.Sprintf("http://127.0.0.1:%d", porta)}
	n := NovoNucleo()
	n.Canal, n.Porta, n.Exe = canal, porta, exe
	defer n.Soltar() // o arrumador do abridor não tem o que fazer aqui
	wt, args := abrirJanela, []string(nil)
	if imprimir { // o abridor grava o abrir.ps1 e, em vez de abrir o wt, só guarda o que passaria a ele
		wt = func(x []string) error { args = x; return nil }
	}
	if err := novoAbridor(n, wt).Abrir(cmd, ab); err != nil {
		return "", err
	}
	if imprimir {
		return linhaPowerShell(args)
	}
	return strings.Join(append(msgs, "orquestrador aberto: "+r.Nome), "\n"), nil
}

// linhaPowerShell: a linha "powershell.exe ... -File <Dir>\abrir.ps1" do fim dos argumentos do wt.
func linhaPowerShell(args []string) (string, error) {
	for i, x := range args {
		if strings.EqualFold(x, "powershell.exe") {
			linha := make([]string, 0, len(args)-i)
			for _, v := range args[i:] {
				linha = append(linha, syscall.EscapeArg(v))
			}
			return strings.Join(linha, " "), nil
		}
	}
	return "", fmt.Errorf("o abridor não montou uma linha de powershell: %q", args)
}

// ---- seletores ----

// dialogo roda um script do PowerShell e devolve, em UTF-8, o que ele puser em $r ("" = cancelou).
var dialogo = func(script string, env ...string) (string, error) {
	cmd := exec.Command("powershell", "-NoProfile", "-STA", "-Command", `Add-Type -AssemblyName System.Windows.Forms; `+
		`[System.Windows.Forms.Application]::EnableVisualStyles(); $r = ''; `+script+
		`; $b = [Text.Encoding]::UTF8.GetBytes([string]$r); [Console]::OpenStandardOutput().Write($b, 0, $b.Length)`)
	cmd.Env = append(os.Environ(), env...)
	out, err := cmd.Output()
	return strings.TrimSpace(string(out)), err
}

// escolherPasta: seletor de pasta nativo do Windows, posicionado em ini. "" = cancelou.
// shortcut: FolderBrowserDialog clássico (árvore), não o IFileOpenDialog moderno; trocar se o dono reclamar.
var escolherPasta = func(ini string) (string, error) {
	return dialogo(`$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Pasta do projeto'; $d.SelectedPath = $env:NUCLEO_INI; `+
		`$f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; `+
		`if ($d.ShowDialog($f) -eq 'OK') { $r = $d.SelectedPath }`, "NUCLEO_INI="+ini)
}

// listaMissoes: a lista das missões mais "Nova missão…", que pede o nome. A última missão já vem marcada.
const listaMissoes = `$f = New-Object System.Windows.Forms.Form; $f.Text = 'Missão'; $f.TopMost = $true; $f.StartPosition = 'CenterScreen'; ` +
	`$f.ClientSize = New-Object System.Drawing.Size(420, 300); $f.MinimizeBox = $false; $f.MaximizeBox = $false; ` +
	`$l = New-Object System.Windows.Forms.ListBox; $l.Dock = 'Fill'; $l.IntegralHeight = $false; ` +
	`foreach ($i in ($env:NUCLEO_MISSOES -split [char]10)) { if ($i) { [void]$l.Items.Add($i) } }; ` +
	`$n = $l.Items.Add('Nova missão…'); $l.SelectedIndex = [Math]::Max(0, $n - 1); ` +
	`$p = New-Object System.Windows.Forms.FlowLayoutPanel; $p.Dock = 'Bottom'; $p.FlowDirection = 'RightToLeft'; $p.Height = 40; ` +
	`$c = New-Object System.Windows.Forms.Button; $c.Text = 'Cancelar'; $c.DialogResult = 'Cancel'; ` +
	`$o = New-Object System.Windows.Forms.Button; $o.Text = 'Abrir'; $o.DialogResult = 'OK'; ` +
	`$p.Controls.AddRange(@($c, $o)); $f.Controls.Add($l); $f.Controls.Add($p); $f.AcceptButton = $o; $f.CancelButton = $c; ` +
	`$l.add_DoubleClick({ $f.DialogResult = 'OK' }); ` +
	`if ($f.ShowDialog() -eq 'OK') { ` +
	`if ($l.SelectedIndex -eq $n) { Add-Type -AssemblyName Microsoft.VisualBasic; $r = [Microsoft.VisualBasic.Interaction]::InputBox('Nome da missão nova', 'Missão') } ` +
	`else { $r = ([string]$l.SelectedItem).Split(' ')[0] } }`

// escolherMissao devolve "M<n>", o nome de uma missão nova ou "" (cancelou). itens: "M1 · nome".
var escolherMissao = func(itens []string) (string, error) {
	return dialogo(listaMissoes, "NUCLEO_MISSOES="+strings.Join(itens, "\n"))
}

// duploClique: nucleo.exe sem argumentos. Seletor de pasta (no último projeto usado) e depois o de missão; cancelar
// qualquer um não abre nada.
func duploClique(exe string, porta int) error {
	p, err := escolherPasta(ultimoProjeto())
	if err != nil {
		return err
	}
	if p == "" {
		return nil
	}
	msg, err := orquestrador(exe, porta, pedidoOrq{Projeto: p}, false)
	if err == nil {
		fmt.Println(msg)
	}
	return err
}

// ---- skill do orquestrador ----

var muPlugin sync.Mutex // duas missões podem abrir ao mesmo tempo, e os arquivos são os mesmos

// gravarPlugin grava a skill planejar como plugin na pasta de dados do canal e devolve a pasta, para o --plugin-dir: ela
// existe só na sessão do orquestrador, como <nomeMCP>:planejar, sem instalar nada em ~\.claude.
func (n *Nucleo) gravarPlugin(projeto string) (string, error) {
	muPlugin.Lock()
	defer muPlugin.Unlock()
	dir := filepath.Join(n.dados(n.Casa), "plugin")
	if err := gravarJSON(filepath.Join(dir, ".claude-plugin", "plugin.json"), map[string]any{"name": n.nomeMCP()}); err != nil {
		return "", err
	}
	// a versão anterior gravava a triagem na mesma pasta, e o --plugin-dir carregaria as duas
	if err := os.RemoveAll(filepath.Join(dir, "skills", "triagem")); err != nil {
		return "", err
	}
	sk := filepath.Join(dir, "skills", "planejar", "SKILL.md")
	if err := os.MkdirAll(filepath.Dir(sk), 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(sk, []byte(strings.ReplaceAll(planejarMD, "{{MCP}}", n.nomeMCP())), 0o644); err != nil {
		return "", err
	}
	if n.Canal == "stable" { // só o stable instalava; o dev continua sem tocar em ~\.claude
		n.removerSkillAntiga(projeto)
	}
	return dir, nil
}

// arqSkill: onde as versões antigas instalavam a triagem.
func arqSkill(casa string) string {
	return filepath.Join(casa, ".claude", "skills", "triagem", "SKILL.md")
}

// marcaSkill: a triagem foi gravada pelo compasso. Sem ela, é de outro dono.
const marcaSkill = "<!-- gravada pelo compasso -->"

// shaSkillAntiga: a triagem como era instalada. Fixo, para continuar valendo quando o texto da skill mudar.
const shaSkillAntiga = "c632cd18c6a77a13eeacae3b35e786291ffc82be08b996e161fd1336bea0fc22"

// removerSkillAntiga apaga a triagem instalada por versões antigas, só se ninguém a mudou. Falhar não impede abrir.
func (n *Nucleo) removerSkillAntiga(projeto string) {
	arq := arqSkill(n.Casa)
	b, err := os.ReadFile(arq)
	if err != nil || !bytes.Contains(b, []byte(marcaSkill)) {
		return
	}
	ev := map[string]any{"ev": "skill", "acao": "antiga_removida", "arquivo": arq}
	if fmt.Sprintf("%x", sha256.Sum256(bytes.ReplaceAll(b, []byte("\r\n"), []byte("\n")))) != shaSkillAntiga {
		ev["acao"], ev["aviso"] = "antiga_mantida", "a triagem instalada pelo compasso foi mudada: não apaguei"
	} else if err := os.Remove(arq); err != nil {
		ev["acao"], ev["erro"] = "antiga_mantida", err.Error()
	} else {
		_ = os.Remove(filepath.Dir(arq)) // só sai se ficou vazia
	}
	n.evento(projeto, ev)
}

// aprovarMCP: põe o servidor do canal em enabledMcpjsonServers do .claude\settings.local.json (sem a pergunta de aprovação).
func aprovarMCP(p string) (string, error) {
	nome := nomeServidor()
	arq, cfg, aprovado, err := aprovacaoMCP(p)
	if err != nil {
		return "", err
	}
	if aprovado {
		return "MCP " + nome + " já aprovado em " + arq, nil
	}
	lista, _ := cfg[campoAprovados].([]any)
	cfg[campoAprovados] = append(lista, nome)
	return "MCP " + nome + " aprovado em " + arq, gravarJSON(arq, cfg)
}

const campoAprovados = "enabledMcpjsonServers"

// aprovacaoMCP só lê: o arquivo, o que há nele e se o servidor do canal já está aprovado.
func aprovacaoMCP(p string) (arq string, cfg map[string]any, aprovado bool, err error) {
	arq, cfg = filepath.Join(p, ".claude", "settings.local.json"), map[string]any{}
	if err := lerJSON(arq, &cfg); err != nil && !errors.Is(err, os.ErrNotExist) {
		return arq, nil, false, fmt.Errorf("%s ilegível: %w", arq, err)
	}
	lista, _ := cfg[campoAprovados].([]any)
	return arq, cfg, slices.Contains(lista, any(nomeServidor())), nil
}

// criarAtalho: .lnk pelo WScript.Shell (EncodedCommand: sem problema de aspas). estilo 7 = minimizado.
// O ícone é gravado ao lado do alvo (o nucleo.exe); se não der, o atalho sai assim mesmo.
func criarAtalho(lnk, alvo, args, dir string, estilo int) error {
	ps := fmt.Sprintf(`$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%s'); $s.TargetPath='%s'; $s.Arguments='%s'; $s.WorkingDirectory='%s'; $s.WindowStyle=%d`,
		q(lnk), q(alvo), q(args), q(dir), estilo)
	ico := filepath.Join(filepath.Dir(alvo), "compasso.ico")
	if os.WriteFile(ico, icone, 0o644) == nil {
		ps += fmt.Sprintf(`; $s.IconLocation='%s,0'`, q(ico))
	}
	ps += `; $s.Save()`
	u := utf16.Encode([]rune(ps))
	b := make([]byte, 2*len(u))
	for i, c := range u {
		b[2*i], b[2*i+1] = byte(c), byte(c>>8)
	}
	if out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", base64.StdEncoding.EncodeToString(b)).CombinedOutput(); err != nil {
		return fmt.Errorf("atalho %s: %v %s", lnk, err, out)
	}
	return nil
}

// wtPadrao: o settings.json do Windows Terminal (loja, Preview ou sem pacote); sem nenhum, o da loja.
func wtPadrao() string {
	local := os.Getenv("LOCALAPPDATA")
	loja := filepath.Join(local, `Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json`)
	for _, c := range []string{loja,
		filepath.Join(local, `Packages\Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe\LocalState\settings.json`),
		filepath.Join(local, `Microsoft\Windows Terminal\settings.json`)} {
		if _, err := os.Stat(c); err == nil {
			return c
		}
	}
	return loja
}

// pastaConhecida: onde o Windows diz que a Área de Trabalho está (pode ser no OneDrive). Variável para o teste trocar.
var pastaConhecida = func() (string, error) { return windows.KnownFolderPath(windows.FOLDERID_Desktop, 0) }

func desktopPadrao() string {
	if p, err := pastaConhecida(); err == nil && p != "" {
		return p
	}
	h, _ := os.UserHomeDir()
	return filepath.Join(h, "Desktop")
}

func startupPadrao() string {
	return filepath.Join(os.Getenv("APPDATA"), `Microsoft\Windows\Start Menu\Programs\Startup`)
}
