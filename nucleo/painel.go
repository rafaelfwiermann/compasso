package main

// Adaptador do Windows Terminal (docs/arquitetura-v2.md, seções 5 e 6): o Abridor dos agentes com terminal "wt" e o
// arrumador, a única goroutine que divide painéis, escreve <dados>\wt\paineis-M<n>.json e ajusta o layout. Ele anda
// pelos eventos do servidor (Assinar) e, com ajuste pendente, pela troca da janela da frente: não há vigia nem laço.

import (
	"errors"
	"fmt"
	"math"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

// Layout da aba: orquestrador = painel 0 (metade esquerda, nunca muda); os workers formam a árvore da metade direita.
// Alvo: até 4 workers, uma coluna de alturas iguais; de 5 a 8, as linhas se dividem em duas subcolunas.
// O wt 1.25 só divide painéis folha pela linha de comando: o worker novo divide a maior folha (empate: a última, para a
// coluna ser a cadeia W1/(W2/(W3...)), em que toda divisão tem um painel para focar). Depois de abrir ou fechar,
// layout() mede os painéis e corrige cada divisão com a tecla resizePane do wt (Alt+Shift+seta), como o Igualar-Paineis.
type no struct {
	ID  string `json:"id,omitempty"`  // folha: id da task
	Dir string `json:"dir,omitempty"` // nó: H = B abaixo de A; V = B à direita de A
	A   *no    `json:"a,omitempty"`
	B   *no    `json:"b,omitempty"`
}

type folha struct {
	ID   string
	W, H float64 // fração da metade direita no layout alvo
}

// conta: linhas (dir H) ou colunas (dir V) da subárvore no layout alvo; somam na mesma direção, a maior vale na outra.
func conta(n *no, dir string) float64 {
	if n.ID != "" {
		return 1
	}
	a, b := conta(n.A, dir), conta(n.B, dir)
	if n.Dir == dir {
		return a + b
	}
	return max(a, b)
}

// fracaoA: quanto do nó o 1º filho ocupa no alvo (linhas iguais, subcolunas iguais).
func fracaoA(n *no) float64 {
	a, b := conta(n.A, n.Dir), conta(n.B, n.Dir)
	return a / (a + b)
}

func folhas(n *no) []folha {
	var out []folha
	var anda func(n *no, w, h float64)
	anda = func(n *no, w, h float64) {
		switch {
		case n == nil:
		case n.ID != "":
			out = append(out, folha{n.ID, w, h})
		case n.Dir == "V":
			f := fracaoA(n)
			anda(n.A, w*f, h)
			anda(n.B, w*(1-f), h)
		default:
			f := fracaoA(n)
			anda(n.A, w, h*f)
			anda(n.B, w, h*(1-f))
		}
	}
	anda(n, 1, 1)
	return out
}

// escolher: quantos "nextInOrder" a partir do orquestrador até o painel a dividir, a direção e o id dele.
func escolher(raiz *no) (k int, dir, alvo string) {
	fs := folhas(raiz)
	if len(fs) == 0 {
		return 0, "V", "" // 1º worker: divide o orquestrador ao meio
	}
	m := 0
	for i, f := range fs {
		if f.W*f.H >= fs[m].W*fs[m].H-1e-9 {
			m = i
		}
	}
	dir = "H"
	if fs[m].H <= 0.25+1e-9 {
		dir = "V"
	}
	return m + 1, dir, fs[m].ID
}

func inserir(raiz *no, alvo, id, dir string) *no {
	if raiz == nil {
		return &no{ID: id}
	}
	if raiz.ID != "" {
		if raiz.ID == alvo {
			return &no{Dir: dir, A: raiz, B: &no{ID: id}}
		}
		return raiz
	}
	return &no{Dir: raiz.Dir, A: inserir(raiz.A, alvo, id, dir), B: inserir(raiz.B, alvo, id, dir)}
}

// remover: como o wt, o irmão herda o espaço do painel fechado.
func remover(raiz *no, id string) *no {
	return podar(raiz, func(x string) bool { return x != id })
}

func podar(n *no, fica func(string) bool) *no {
	if n == nil {
		return nil
	}
	if n.ID != "" {
		if fica(n.ID) {
			return n
		}
		return nil
	}
	a, b := podar(n.A, fica), podar(n.B, fica)
	switch {
	case a == nil:
		return b
	case b == nil:
		return a
	}
	return &no{Dir: n.Dir, A: a, B: b}
}

// ---- redimensionar ----

// Tam: linhas e colunas visíveis do console de um painel.
type Tam struct{ L, C int }

// passo: focar o painel K (nextInOrder a partir do orquestrador) e dar Vezes toques de Alt+Shift+Seta.
type passo struct {
	K     int
	Seta  string // down | up | right | left
	Vezes int
}

// medida: tamanho medido da subárvore na direção dir (soma na mesma direção, a maior na outra).
func medida(n *no, dir string, tam map[string]Tam) float64 {
	if n.ID != "" {
		if dir == "H" {
			return float64(tam[n.ID].L)
		}
		return float64(tam[n.ID].C)
	}
	a, b := medida(n.A, dir, tam), medida(n.B, dir, tam)
	if n.Dir == dir {
		return a + b
	}
	return max(a, b)
}

// alca: folha cuja divisão mais próxima na direção dir é a do nó pai (o resizePane do wt move essa divisão).
func alca(n *no, dir string) *no {
	if n.ID != "" {
		return n
	}
	if n.Dir == dir {
		return nil
	}
	if f := alca(n.A, dir); f != nil {
		return f
	}
	return alca(n.B, dir)
}

// passos: para cada divisão, os toques que levam a fração medida do 1º filho à do alvo. O wt move 5% do nó por toque,
// e para baixo ou para a direita o 1º filho cresce. A proporção de cada nó é relativa, então uma medição basta.
func passos(raiz *no, tam map[string]Tam) []passo {
	idx := map[string]int{}
	for i, f := range folhas(raiz) {
		idx[f.ID] = i + 1
	}
	var out []passo
	var anda func(x *no)
	anda = func(x *no) {
		if x == nil || x.ID != "" {
			return
		}
		h := alca(x.A, x.Dir)
		if h == nil {
			h = alca(x.B, x.Dir)
		}
		a, b := medida(x.A, x.Dir, tam), medida(x.B, x.Dir, tam)
		if h != nil && a+b > 0 {
			v := int(math.Round((fracaoA(x) - a/(a+b)) / 0.05))
			seta := map[string][2]string{"H": {"down", "up"}, "V": {"right", "left"}}[x.Dir]
			switch {
			case v > 0:
				out = append(out, passo{idx[h.ID], seta[0], v})
			case v < 0:
				out = append(out, passo{idx[h.ID], seta[1], -v})
			}
		}
		anda(x.A)
		anda(x.B)
	}
	anda(raiz)
	return out
}

// ---- abridor ----

// AbridorWT: o Abridor do servidor (n.Abridor = NovoAbridorWT(n)). O lançador usa o mesmo Abrir para o orquestrador.
// Os campos são as pontas com o Windows (o teste troca).
type AbridorWT struct {
	AbrirWT func(args []string) error // roda o wt.exe
	Medir   func(pids []int) ([]Tam, error)
	Janela  func(pids map[uint32]bool) uintptr
	Ajustar func(jan string, h uintptr, ids []string, ps []passo) error
	Assenta time.Duration // o wt leva um instante para refazer os painéis: só se mede depois disto

	n           *Nucleo
	pedidos     chan pedidoWT
	mudou       chan struct{}         // a janela da frente trocou
	ouvirFrente func(chan<- struct{}) // ligado no 1º ajuste pendente
}

type pedidoWT struct {
	c   Comando
	ab  Abertura
	fim chan error
}

// chaveWT: uma árvore de painéis por janela de missão.
type chaveWT struct {
	ws     string
	missao int64
}

// arvoreWT: paineis-M<n>.json. Orq é o dono da aba (o painel 0); os ajudantes de um orquestrador anterior ficaram na
// aba dele e não entram.
type arvoreWT struct {
	Orq  int64 `json:"orq"`
	Raiz *no   `json:"raiz"`
}

var errParado = errors.New("o servidor está saindo")

// NovoAbridorWT já assina os eventos e põe o arrumador a rodar até o n.Soltar/n.Parar.
func NovoAbridorWT(n *Nucleo) *AbridorWT {
	a := &AbridorWT{AbrirWT: abrirWT, Medir: medirPaineis, Janela: janelaDe, Ajustar: ajustarWT, Assenta: 700 * time.Millisecond,
		n: n, pedidos: make(chan pedidoWT), mudou: make(chan struct{}, 1), ouvirFrente: aoMudarFrente}
	eventos, sair := n.Assinar()
	n.fundo(func() { a.arrumador(eventos, sair) })
	return a
}

// Abrir: o orquestrador ganha uma aba na janela da missão (quem chama pode ser outro processo, o lançador); o ajudante,
// um painel dela, pelo arrumador.
func (a *AbridorWT) Abrir(c Comando, ab Abertura) error {
	if ab.Agente.Papel == "orquestrador" {
		ps1, err := a.gravarPS1("abrir.ps1", c, ab)
		if err != nil {
			return err
		}
		return a.AbrirWT(append([]string{"-w", janelaMissao(ab.Slug, ab.Missao), "new-tab", "-d", ab.Projeto,
			"--title", ab.Agente.SessaoNome, "--suppressApplicationTitle"}, psArgs(ps1)...))
	}
	p := pedidoWT{c, ab, make(chan error, 1)}
	select {
	case a.pedidos <- p:
	case <-a.n.ctx.Done():
		return errParado
	}
	select {
	case err := <-p.fim:
		return err
	case <-a.n.ctx.Done():
		return errParado
	}
}

func (a *AbridorWT) arrumador(eventos <-chan Evento, sair func()) {
	defer func() { sair() }()
	vistas, sujas, pendentes := map[chaveWT]bool{}, map[chaveWT]bool{}, map[chaveWT]bool{}
	var hora <-chan time.Time
	marcar := func(ks map[chaveWT]bool, espera time.Duration) {
		for k := range ks {
			sujas[k] = true
		}
		if len(sujas) > 0 {
			hora = time.After(espera)
		}
	}
	for {
		select {
		case <-a.n.ctx.Done():
			return
		case p := <-a.pedidos:
			vistas[chaveWT{p.ab.WS, p.ab.Agente.MissaoID}] = true
			p.fim <- a.dividir(p.c, p.ab)
		case ev, ok := <-eventos:
			if !ok { // ficou para trás: assina de novo e relê o registro de tudo o que já viu
				eventos, sair = a.n.Assinar()
				marcar(vistas, a.Assenta)
				continue
			}
			mexidas := map[chaveWT]bool{}
			for k := range pendentes { // qualquer evento é ocasião de tentar o que ficou para depois
				mexidas[k] = true
			}
			if k, ok := a.janelaDoEvento(ev); ok {
				vistas[k], mexidas[k] = true, true
			}
			if len(mexidas) > 0 {
				marcar(mexidas, a.Assenta)
			}
		case <-a.mudou:
			if len(pendentes) > 0 {
				marcar(pendentes, a.Assenta+time.Second) // quem acabou de clicar ainda não está parado há 1 s
			}
		case <-hora:
			for k := range sujas {
				if !a.arrumar(k) {
					delete(pendentes, k)
					continue
				}
				pendentes[k] = true
				if a.ouvirFrente != nil {
					a.ouvirFrente(a.mudou)
					a.ouvirFrente = nil
				}
			}
			clear(sujas)
		}
	}
}

// janelaDoEvento: a janela cujos painéis o evento mudou.
func (a *AbridorWT) janelaDoEvento(ev Evento) (chaveWT, bool) {
	if ev.Tipo != "vivo" && ev.Tipo != "encerrado" && ev.Tipo != "falhou" {
		return chaveWT{}, false
	}
	e, err := a.n.espacoID(ev.WS)
	if err != nil {
		return chaveWT{}, false
	}
	ag, err := e.reg.Agente(ev.Agente)
	return chaveWT{ev.WS, ag.MissaoID}, err == nil && ag.Terminal == "wt"
}

// lerArvore devolve a árvore da missão já sem quem não está mais de pé, e os agentes dela por sessao_nome (o id das
// folhas e o título do painel).
func (a *AbridorWT) lerArvore(e *espaco, missao int64) (arq string, t arvoreWT, de map[string]RegAgente, err error) {
	m, err := e.reg.Missao(missao)
	if err != nil {
		return "", t, nil, err
	}
	ags, err := e.reg.Agentes(missao)
	if err != nil {
		return "", t, nil, err
	}
	de = map[string]RegAgente{}
	for _, ag := range ags {
		de[ag.SessaoNome] = ag
	}
	arq = filepath.Join(e.dir, "wt", fmt.Sprintf("paineis-M%d.json", m.Num))
	if lerJSON(arq, &t) != nil { // sem arquivo ou ilegível: o layout é melhor esforço
		t = arvoreWT{}
	}
	antes := folhas(t.Raiz)
	t.Raiz = podar(t.Raiz, func(id string) bool { return de[id].Estado == "abrindo" || de[id].Estado == "vivo" })
	for _, f := range antes {
		if x := de[f.ID]; x.Estado != "abrindo" && x.Estado != "vivo" {
			logPainel(e.Caminho, "fechado", codigoTask(e, x), x.PID, "", len(folhas(t.Raiz)))
		}
	}
	return arq, t, de, nil
}

func codigoTask(e *espaco, a RegAgente) string {
	t, _ := e.reg.Task(a.TaskID)
	return t.Codigo
}

// janelaDaArvore: a janela do wt com o orquestrador e os painéis dele.
func (a *AbridorWT) janelaDaArvore(t arvoreWT, de map[string]RegAgente) uintptr {
	pids := map[uint32]bool{}
	for _, ag := range de {
		if ag.Estado == "vivo" && (ag.ID == t.Orq || ag.PaiID == t.Orq) {
			pids[uint32(ag.PID)] = true
		}
	}
	return a.Janela(pids)
}

// dividir abre o painel do ajudante. Só o arrumador chama.
// shortcut: assume a aba do orquestrador ativa na janela e só com os painéis do núcleo.
func (a *AbridorWT) dividir(c Comando, ab Abertura) error {
	e, err := a.n.espacoID(ab.WS)
	if err != nil {
		return err
	}
	arq, t, de, err := a.lerArvore(e, ab.Agente.MissaoID)
	if err != nil {
		return err
	}
	if t.Orq != ab.Agente.PaiID {
		t = arvoreWT{Orq: ab.Agente.PaiID}
	}
	ps1, err := a.gravarPS1("run.ps1", c, ab)
	if err != nil {
		return err
	}
	var ids []string
	for _, f := range folhas(t.Raiz) {
		ids = append(ids, f.ID)
	}
	nosso, nome := a.janelaDaArvore(t, de), ab.Agente.SessaoNome
	k, dir, alvo := escolher(t.Raiz)
	args := argsWT(k, painelPorTitulo(titulo(nosso), ids), dir, janelaMissao(ab.Slug, ab.Missao), ab.Projeto, nome, ps1)
	antes := frente()
	if err := a.AbrirWT(args); err != nil {
		return fmt.Errorf("wt: %w", err)
	}
	// o split traz a janela da missão para a frente (medido no wt 1.25): se o dono estava em outra, ela volta
	if nosso != 0 && antes != 0 && antes != nosso {
		devolverQuandoTomar(antes, nosso, nome, 3*time.Second)
	}
	t.Raiz = inserir(t.Raiz, alvo, nome, dir)
	logPainel(e.Caminho, "aberto", codigoTask(e, ab.Agente), 0, dir, len(folhas(t.Raiz)))
	if err := gravarJSON(arq, t); err != nil { // o painel já abriu: não é "não abriu"
		a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "erro": err.Error()})
	}
	return nil
}

// arrumar: a árvore da janela em dia com o registro e as divisões no lugar. true = o ajuste ficou pendente.
func (a *AbridorWT) arrumar(k chaveWT) bool {
	e, err := a.n.espacoID(k.ws)
	if err != nil {
		return false
	}
	arq, t, de, err := a.lerArvore(e, k.missao)
	if err != nil || t.Orq == 0 {
		return false
	}
	na := map[string]bool{}
	for _, f := range folhas(t.Raiz) {
		na[f.ID] = true
	}
	// shortcut: o olá que chega depois do prazo volta à árvore no lugar que escolher() daria, não no que o wt dividiu
	for nome, ag := range de {
		if ag.Estado == "vivo" && ag.PaiID == t.Orq && ag.Terminal == "wt" && !na[nome] {
			_, dir, alvo := escolher(t.Raiz)
			t.Raiz = inserir(t.Raiz, alvo, nome, dir)
		}
	}
	if err := gravarJSON(arq, t); err != nil {
		a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "erro": err.Error()})
	}
	fs := folhas(t.Raiz)
	orqVivo := false
	for _, x := range de {
		orqVivo = orqVivo || (x.ID == t.Orq && x.Estado == "vivo")
	}
	if len(fs) < 2 || !orqVivo { // sem o painel do orquestrador a contagem do nextInOrder muda
		return false
	}
	ids, pids := make([]string, len(fs)), make([]int, len(fs))
	for i, f := range fs {
		if ids[i], pids[i] = f.ID, de[f.ID].PID; pids[i] == 0 {
			return false // ainda sem olá: o "vivo" dele chama de novo
		}
	}
	falha := func(msg string) bool {
		a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "erro": msg})
		return false
	}
	ts, err := a.Medir(pids)
	if err != nil || len(ts) != len(fs) || slices.ContainsFunc(ts, func(x Tam) bool { return x.L <= 0 || x.C <= 0 }) {
		return falha(fmt.Sprintf("não consegui medir os painéis (%v); nada mexido", err))
	}
	tam := map[string]Tam{}
	for i, f := range fs {
		tam[f.ID] = ts[i]
	}
	ps := passos(t.Raiz, tam)
	if len(ps) == 0 {
		return false
	}
	m, err := e.reg.Missao(k.missao)
	if err != nil {
		return falha(err.Error())
	}
	switch err := a.Ajustar(janelaMissao(e.Slug, m.Num), a.janelaDaArvore(t, de), ids, ps); {
	case errors.Is(err, errPendente):
		return true
	case err != nil:
		return falha(err.Error())
	}
	a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "ajustes": len(ps)})
	return false
}

// ---- wt ----

// janelaMissao: a janela do wt da missão (wt -w <nome> cria ou reusa). O slug do workspace já traz o "-dev" do canal.
func janelaMissao(slug string, missao int) string {
	return fmt.Sprintf("compasso-%s-M%d", slug, missao)
}

// focoArgs: foca o painel k da aba (0 = orquestrador; "focus-pane -t" não serve: o id do wt é o de criação).
func focoArgs(jan string, k int) []string {
	a := []string{"-w", jan, "move-focus", "first"}
	for range k {
		a = append(a, ";", "move-focus", "nextInOrder")
	}
	return a
}

func psArgs(ps1 string) []string {
	return []string{"powershell.exe", "-NoLogo", "-ExecutionPolicy", "Bypass", "-File", ps1}
}

// argsWT: foca o painel k, divide ao meio e devolve o foco ao painel volta (aquele em que o dono estava).
func argsWT(k, volta int, dir, jan, projeto, titulo, ps1 string) []string {
	a := append(focoArgs(jan, k), ";", "split-pane", "-"+dir, "-s", "0.5", "-p", "worker", "-d", projeto,
		"--title", titulo, "--suppressApplicationTitle")
	a = append(append(a, psArgs(ps1)...), ";", "move-focus", "first")
	for range focoDepois(volta, k) {
		a = append(a, ";", "move-focus", "nextInOrder")
	}
	return a
}

func q(s string) string { return strings.ReplaceAll(s, "'", "''") }

func (a *AbridorWT) gravarPS1(nome string, c Comando, ab Abertura) (string, error) {
	u, err := url.Parse(ab.URL)
	if err != nil {
		return "", err
	}
	arq := filepath.Join(ab.Dir, nome)
	if err := os.MkdirAll(ab.Dir, 0o755); err != nil {
		return "", err
	}
	return arq, os.WriteFile(arq, []byte(scriptPS1(c, ab, a.n.Exe, u.Port())), 0o644)
}

// scriptPS1: a âncora do agente. Limpa o ambiente de sessão herdado, manda o olá e só com o 200 abre a CLI (é no olá que
// o ajudante entra no job). Servidor fora (ou saindo, 503): "nucleo subir" e de novo; qualquer outra recusa (400, 404,
// 409, 410) sai sem abrir. Os argumentos vão citados um a um; aspas duplas dentro deles o PowerShell 5 perde.
func scriptPS1(c Comando, ab Abertura, exe, porta string) string {
	var b strings.Builder
	b.WriteString("\uFEFFGet-ChildItem env: | Where-Object { $_.Name -match '^(CLAUDE|COMPASSO)|^NO_COLOR$' } | " +
		"ForEach-Object { Remove-Item -LiteralPath \"env:$($_.Name)\" }\r\n")
	for _, v := range c.Env {
		nome, valor, _ := strings.Cut(v, "=")
		fmt.Fprintf(&b, "Set-Item -LiteralPath 'env:%s' -Value '%s'\r\n", q(nome), q(valor))
	}
	fmt.Fprintf(&b, "Set-Location -LiteralPath '%s'\r\n", q(c.Cwd))
	fmt.Fprintf(&b, `$ola = '{"ws":"%s","agente":%d,"pid":' + $PID + '}'
$vivo = $false
for ($i = 0; $i -lt 30 -and -not $vivo; $i++) {
  try {
    $null = Invoke-WebRequest -UseBasicParsing -Method Post -Uri '%s/interno/ola' -ContentType 'application/json' -Body $ola -TimeoutSec 30
    $vivo = $true
  } catch {
    $cod = 0
    if ($_.Exception.Response) { $cod = [int]$_.Exception.Response.StatusCode }
    if ($cod -ne 0 -and $cod -ne 503) { Write-Host "compasso: olá recusado ($cod), a CLI não vai abrir. $_"; exit 1 }
    & '%s' subir -porta %s
    Start-Sleep -Seconds 1
  }
}
if (-not $vivo) { Write-Host 'compasso: o servidor não respondeu, a CLI não vai abrir.'; exit 1 }
$global:LASTEXITCODE = 1
`, q(ab.WS), ab.Agente.ID, q(ab.URL), q(exe), porta)
	b.WriteString("& '" + q(c.Exe) + "'")
	for _, x := range c.Args {
		b.WriteString(" '" + q(x) + "'")
	}
	b.WriteString("\r\nexit $LASTEXITCODE\r\n")
	return b.String()
}

func abrirWT(args []string) error { return exec.Command("wt.exe", args...).Start() }

// ---- Win32: medir o console de um painel e teclar no wt ----

var (
	kernel32       = syscall.NewLazyDLL("kernel32.dll")
	pFreeConsole   = kernel32.NewProc("FreeConsole")
	pAttachConsole = kernel32.NewProc("AttachConsole")
	pCSBI          = kernel32.NewProc("GetConsoleScreenBufferInfo")
	user32         = syscall.NewLazyDLL("user32.dll")
	pFrente        = user32.NewProc("GetForegroundWindow")
	pPorNaFrente   = user32.NewProc("SetForegroundWindow")
	pClasse        = user32.NewProc("GetClassNameW")
	pAchar         = user32.NewProc("FindWindowExW")
	pDonoThread    = user32.NewProc("GetWindowThreadProcessId")
	pJanelaDe      = user32.NewProc("GetWindow")
	pTexto         = user32.NewProc("GetWindowTextW")
	pEntrada       = user32.NewProc("SendInput")
	pUltimaEntrada = user32.NewProc("GetLastInputInfo")
	pTick          = kernel32.NewProc("GetTickCount")
)

// medirConsole: linhas e colunas visíveis do console do pid (no wt, o tamanho do painel). Troca o console deste
// processo: só roda no "nucleo medir", um processo à parte.
func medirConsole(pid int) Tam {
	pFreeConsole.Call()
	if r, _, _ := pAttachConsole.Call(uintptr(pid)); r == 0 {
		return Tam{}
	}
	defer pFreeConsole.Call()
	nome, _ := syscall.UTF16PtrFromString("CONOUT$")
	h, err := syscall.CreateFile(nome, syscall.GENERIC_READ|syscall.GENERIC_WRITE, syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		return Tam{}
	}
	defer syscall.CloseHandle(h)
	var i struct{ sx, sy, cx, cy, attr, l, t, r, b, mx, my int16 }
	if r, _, _ := pCSBI.Call(uintptr(h), uintptr(unsafe.Pointer(&i))); r == 0 {
		return Tam{}
	}
	return Tam{L: int(i.b-i.t) + 1, C: int(i.r-i.l) + 1}
}

// medirPaineis roda "nucleo medir <pid>..." (o console do servidor não muda).
func medirPaineis(pids []int) ([]Tam, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	args := []string{"medir"}
	for _, p := range pids {
		args = append(args, strconv.Itoa(p))
	}
	out, err := exec.Command(exe, args...).Output()
	if err != nil {
		return nil, err
	}
	var ts []Tam
	for _, l := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		var t Tam
		if _, err := fmt.Sscan(l, &t.L, &t.C); err != nil {
			return nil, fmt.Errorf("medir: %q", l)
		}
		ts = append(ts, t)
	}
	return ts, nil
}

func frente() uintptr { h, _, _ := pFrente.Call(); return h }

func ehWT(h uintptr) bool {
	b := make([]uint16, 64)
	n, _, _ := pClasse.Call(h, uintptr(unsafe.Pointer(&b[0])), 64)
	return h != 0 && syscall.UTF16ToString(b[:n]) == "CASCADIA_HOSTING_WINDOW_CLASS"
}

// ---- foco: o núcleo nunca tira o dono de onde ele está ----
// Medido no wt 1.25: todo "wt -w <janela que existe> ..." (move-focus, split-pane) traz a janela para a frente, e as
// teclas Alt+Shift+seta só valem com ela na frente. Por isso o reajuste só tecla quando o dono já está na janela do
// núcleo e parado (senão fica pendente e o arrumador o faz quando ele chegar), o split devolve a janela de antes no
// instante em que o wt a toma, e o painel ativo volta a ser o de antes (o título da janela do wt é o do painel ativo).

var errPendente = errors.New("pendente: o dono não está na janela do núcleo")

var (
	pGanchoEvento = user32.NewProc("SetWinEventHook")
	pMensagem     = user32.NewProc("GetMessageW")
)

// aoMudarFrente avisa em sinal a cada troca da janela da frente (evento do Windows). O gancho vive até o processo sair;
// o Windows entrega o aviso à thread que o pôs, por isso ela fica presa no GetMessage.
func aoMudarFrente(sinal chan<- struct{}) {
	go func() {
		runtime.LockOSThread()
		cb := syscall.NewCallback(func(_, _, _, _, _, _, _ uintptr) uintptr {
			select {
			case sinal <- struct{}{}:
			default:
			}
			return 0
		})
		if h, _, _ := pGanchoEvento.Call(3, 3, 0, cb, 0, 0, 0); h == 0 { // EVENT_SYSTEM_FOREGROUND, fora do processo alvo
			return
		}
		var msg [64]byte // MSG
		for {
			if r, _, _ := pMensagem.Call(uintptr(unsafe.Pointer(&msg[0])), 0, 0, 0); int32(r) <= 0 {
				return
			}
		}
	}()
}

// pronto: a janela do núcleo na frente (posta lá pelo dono) e 1 s sem tecla nem mouse, para não misturar com o que ele digita.
func pronto(h uintptr) bool { return h != 0 && frente() == h && ocioso() >= time.Second }

// janelaDe: cada painel do wt tem uma PseudoConsoleWindow do pid do shell, cujo dono é a janela do wt (medido no 1.25).
func janelaDe(pids map[uint32]bool) uintptr {
	if len(pids) == 0 {
		return 0
	}
	classe, _ := syscall.UTF16PtrFromString("PseudoConsoleWindow")
	for w := uintptr(0); ; {
		w, _, _ = pAchar.Call(0, w, uintptr(unsafe.Pointer(classe)), 0)
		if w == 0 {
			return 0
		}
		var pid uint32
		pDonoThread.Call(w, uintptr(unsafe.Pointer(&pid)))
		if pids[pid] {
			if dono, _, _ := pJanelaDe.Call(w, 4); ehWT(dono) { // GW_OWNER
				return dono
			}
		}
	}
}

func titulo(h uintptr) string {
	if h == 0 {
		return ""
	}
	b := make([]uint16, 256)
	n, _, _ := pTexto.Call(h, uintptr(unsafe.Pointer(&b[0])), 256)
	return syscall.UTF16ToString(b[:n])
}

// painelPorTitulo: o painel ativo pelo título da janela: o worker de mesmo id (1..n) ou o orquestrador (0).
func painelPorTitulo(t string, ids []string) int {
	return slices.Index(ids, t) + 1
}

// focoDepois: onde fica o painel p depois que o worker novo entra logo após o painel k.
func focoDepois(p, k int) int {
	if p > k {
		return p + 1
	}
	return p
}

// devolverQuandoTomar: o wt toma a frente no summon e de novo a cada painel que foca (medido). Devolve a janela de
// antes a cada tomada, no mesmo instante (evento, não espera fixa), até o commandline acabar: o painel novo (título id)
// ganhou o foco e o perdeu para o painel de volta. limite é a rede para um wt que não mostre o título.
// Se o dono trocou de programa por conta própria nesse meio-tempo, não mexe mais.
func devolverQuandoTomar(antes, nosso uintptr, id string, limite time.Duration) {
	viuNovo := false
	for fim := time.Now().Add(limite); time.Now().Before(fim); time.Sleep(time.Millisecond) {
		if h := frente(); h != antes && h != 0 {
			if nosso == 0 && ehWT(h) {
				nosso = h
			}
			if h != nosso {
				return
			}
			porNaFrente(antes)
			for t := time.Now(); frente() == nosso && time.Since(t) < 100*time.Millisecond; { // a troca é assíncrona: um Alt por tomada
				time.Sleep(time.Millisecond)
			}
		}
		if t := titulo(nosso); t == id {
			viuNovo = true
		} else if viuNovo && t != "" {
			return
		}
	}

}

// porNaFrente: põe h na frente. O Windows só libera o SetForegroundWindow de quem não está na frente depois de um Alt
// (AttachThreadInput não basta no Windows 11, medido). O Alt sintético entra antes da troca, então vai para o wt
// (a frente naquele instante), que não faz nada com um Alt sozinho, e não para o programa do dono.
func porNaFrente(h uintptr) {
	if r, _, _ := pPorNaFrente.Call(h); r == 0 || frente() != h {
		enviar([]entrada{{tipo: 1, vk: 0x12}, {tipo: 1, vk: 0x12, flags: 2}})
		pPorNaFrente.Call(h)
	}
}

func ultimaEntrada() uint32 {
	i := struct{ tam, hora uint32 }{tam: 8}
	pUltimaEntrada.Call(uintptr(unsafe.Pointer(&i)))
	return i.hora
}

func ocioso() time.Duration {
	t, _, _ := pTick.Call()
	return time.Duration(uint32(t)-ultimaEntrada()) * time.Millisecond
}

// entrada: o INPUT do SendInput para teclado (40 bytes em 64 bits: o MOUSEINPUT da union é o maior).
type entrada struct {
	tipo  uint32
	_     uint32
	vk    uint16
	scan  uint16
	flags uint32
	hora  uint32
	_     uint32
	extra uintptr
	_     [8]byte
}

// toques: Alt+Shift+<seta> n vezes (as setas são teclas estendidas: flag 1; soltar: flag 2).
func toques(vk uint16, n int) []entrada {
	var es []entrada
	k := func(v uint16, f uint32) { es = append(es, entrada{tipo: 1, vk: v, flags: f}) }
	for range n {
		k(0x12, 0)
		k(0x10, 0)
		k(vk, 1)
		k(vk, 3)
		k(0x10, 2)
		k(0x12, 2)
	}
	return es
}

// enviar: um SendInput só; o Windows não intercala com teclas do dono no meio da sequência.
func enviar(es []entrada) {
	if len(es) > 0 {
		pEntrada.Call(uintptr(len(es)), uintptr(unsafe.Pointer(&es[0])), unsafe.Sizeof(es[0]))
	}
}

// focar: leva o foco ao painel k e espera o título da janela mostrar que ele é o ativo (evento, não tempo fixo).
func focar(jan string, h uintptr, ids []string, agora *int, k int) error {
	if *agora == k {
		return nil
	}
	if err := exec.Command("wt.exe", focoArgs(jan, k)...).Run(); err != nil {
		return fmt.Errorf("wt: %w", err)
	}
	for fim := time.Now().Add(2 * time.Second); time.Now().Before(fim); time.Sleep(10 * time.Millisecond) {
		if painelPorTitulo(titulo(h), ids) == k {
			*agora = k
			return nil
		}
	}
	return errors.New("o wt não mostrou o painel focado no título da janela; painéis não ajustados")
}

// ajustarWT: só com a janela do núcleo já na frente e o dono parado (senão errPendente: o arrumador refaz quando ele
// chegar). Foca cada painel, tecla, e devolve o foco ao painel em que o dono estava. Se ele mexer no meio, para.
func ajustarWT(jan string, h uintptr, ids []string, ps []passo) error {
	if h == 0 {
		return errors.New("não achei a janela do núcleo no Windows Terminal; painéis não ajustados")
	}
	if !pronto(h) {
		return errPendente
	}
	vk := map[string]uint16{"left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28}
	volta := painelPorTitulo(titulo(h), ids)
	agora := volta
	defer func() { _ = focar(jan, h, ids, &agora, volta) }()
	marca := ultimaEntrada()
	for _, p := range ps {
		if err := focar(jan, h, ids, &agora, p.K); err != nil {
			return err
		}
		if frente() != h || ultimaEntrada() != marca {
			return errPendente // o dono voltou a mexer: paro, devolvo o painel e termino quando ele parar
		}
		enviar(toques(vk[p.Seta], p.Vezes))
		marca = ultimaEntrada()
	}
	return nil
}
