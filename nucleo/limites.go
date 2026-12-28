package main

// Quanto já se usou das 5 horas e da semana em cada IA, lido pelos comandos oficiais dela, sem gastar tokens. Aqui: o que
// quem usa recebe, quando ler de novo e como o programa é achado e aberto. O que cada um devolve está em limites_<ia>.go.
// Nada da saída crua é guardado nem vai para o log: só o que os tipos abaixo dizem e, na falha, o motivo (motivoNoLog).

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	usoClaude      = "claude"
	usoCodex       = "codex"
	usoAntigravity = "antigravity"

	naoLida = "Não lida" // nenhuma leitura desde que o servidor subiu

	janela5h     = "5 horas"
	janelaSemana = "semana"

	usoFolga       = 5 * time.Minute  // passado o intervalo entre leituras e mais isto, o número é velho
	usoDepoisVolta = time.Minute      // a janela que voltou é lida de novo depois disto
	usoPiso        = 30 * time.Second // entre leituras pedidas da mesma IA: clique repetido não abre programa em série
	usoPulo        = time.Minute      // entre dois tiques: mais que isto, o computador dormiu
)

var recuoUso = []time.Duration{10 * time.Minute, 20 * time.Minute, time.Hour} // depois de cada falha seguida

// JanelaUso: um limite da conta.
type JanelaUso struct {
	Nome  string    `json:"nome"`            // janela5h, janelaSemana ou a duração ("3 dias")
	Grupo string    `json:"grupo,omitempty"` // modelo ou grupo de modelos a que se limita; "" = a conta toda
	Usado float64   `json:"usado"`           // % já usado
	Volta time.Time `json:"volta,omitzero"`  // zero = o programa não disse
}

// UsoIA: a última leitura de uma IA.
type UsoIA struct {
	IA         string      `json:"ia"`
	Conta      string      `json:"conta,omitempty"` // o id; "" = a do programa
	Janelas    []JanelaUso `json:"janelas,omitempty"`
	UsoPago    *bool       `json:"usoPago,omitempty"` // uso extra pago ligado; nil = não se sabe
	Quando     time.Time   `json:"quando,omitzero"`   // de quando são os números
	Velha      bool        `json:"velha,omitempty"`   // não valem como o uso de agora
	SemLeitura string      `json:"semLeitura,omitempty"`
	Ausente    bool        `json:"ausente,omitempty"` // o programa não está neste computador
}

// dadosUso: o que se aproveita do que o programa devolveu.
type dadosUso struct {
	janelas []JanelaUso
	usoPago *bool
}

// Para o código; o que quem usa lê sai de fraseSemLeitura.
var (
	errSemPrograma = errors.New("não está instalado (não achei o programa)")
	errSemLogin    = errors.New("não está conectado: entre na conta pelo próprio programa")
	errSemConsulta = errors.New("não conseguiu consultar o limite (sem internet?)")
	errFormato     = errors.New("não informou o limite: confira o login e a internet; se estiverem certos, o programa mudou")
	errSemPasta    = errors.New("não achou a pasta desta conta")
	errGastou      = errors.New("gastou tokens na leitura: o compasso não lê mais esta IA até ser reiniciado")
)

// nomeDeFora: nome de modelo ou grupo que veio do programa; fora disto (um e-mail, um id comprido) não entra.
var reNomeDeFora = regexp.MustCompile(`^[\p{L}\p{N} ._()-]{1,40}$`)

func nomeDeFora(s string) string {
	if reNomeDeFora.MatchString(s) {
		return s
	}
	return ""
}

// ---------- o que se sabe e quando ler ----------

// LeitorLimites guarda a última leitura de cada conta (contas_limites.go: "claude" é a do programa, "claude-2-7f3a" uma das outras) e
// sabe quais venceram. Não lê sozinho: quem chama Ler é limites_ligar.go.
type LeitorLimites struct {
	agora     func() time.Time
	rodar     func(ctx context.Context, conta string) (dadosUso, error)
	instalado func(ia string) bool
	permitida func() bool          // conferida com a leitura já ao alcance do Interromper: desligar nunca chega tarde
	intervalo func() time.Duration // o em vigor entre leituras
	espacar   func() bool          // com número vivo chegando, a leitura completa pode esperar mais
	outras    func() []string      // as contas que há além das dos programas
	emUso     func() []string      // as contas dos agentes: das outras, só estas se leem sem ninguém pedir
	ctx       context.Context
	parar     context.CancelFunc
	mu        sync.Mutex            // o mapa abaixo; com ela na mão não se pega outra
	ias       map[string]*estadoUso // por conta; a do programa nasce com o leitor
	tique     time.Time             // o último visto por Tique, que é o único a mexer nele
}

type estadoUso struct {
	fila sync.Mutex // uma leitura por vez

	mu      sync.Mutex // os campos abaixo
	dados   dadosUso
	quando  time.Time
	vivas   map[string]vivaUso // por nome da janela; só as mais novas do que dados (limites_vivos.go)
	erro    error
	falhas  int       // seguidas
	proxima time.Time // o fim do recuo; zero = sem falha
	tentou  time.Time // o fim da última leitura, boa ou não
	pedida  bool      // o dono pediu agora: não espera o intervalo nem o recuo
	// da leitura em andamento (ou da última, e aí não faz nada)
	cancelar context.CancelFunc
}

// vence: quando ler de novo. Só com o mu na mão e fora do errGastou.
func (e *estadoUso) vence(intervalo time.Duration, espacar bool) time.Time {
	switch {
	case e.pedida || e.quando.IsZero() && e.proxima.IsZero():
		return time.Time{}
	case !e.proxima.IsZero():
		return e.proxima
	}
	v := e.quando.Add(intervalo)
	if viva := e.ultimaViva(); espacar && viva.After(e.quando) && !e.cheia() {
		v = e.quando.Add(min(viva.Sub(e.quando)+intervalo, max(intervalo, usoSemAgente)))
	}
	for _, j := range e.dados.janelas {
		// a volta que esta leitura já viu passar não conta: o programa que repete a hora antiga seria lido sem parar
		if x := j.Volta.Add(usoDepoisVolta); !j.Volta.IsZero() && x.After(e.quando) && x.Before(v) {
			v = x
		}
	}
	return v
}

func NovoLeitorLimites() *LeitorLimites {
	ctx, parar := context.WithCancel(context.Background())
	l := &LeitorLimites{agora: time.Now, rodar: rodarLeitura, ctx: ctx, parar: parar, ias: map[string]*estadoUso{},
		instalado: func(ia string) bool { return programasUso[ia].achar() != "" },
		permitida: func() bool { return true }, intervalo: func() time.Duration { return usoSemAgente },
		espacar: func() bool { return true },
		outras:  func() []string { return nil }, emUso: func() []string { return nil }}
	for ia := range programasUso {
		l.ias[ia] = &estadoUso{}
	}
	return l
}

// estado de uma conta; nil = não há essa conta, ou ela foi tirada.
func (l *LeitorLimites) estado(conta string) *estadoUso {
	doPrograma := slices.Contains(iasConhecidas, conta)
	if !doPrograma && !slices.Contains(l.outras(), conta) {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ias[conta] == nil && !doPrograma {
		l.ias[conta] = &estadoUso{}
	}
	return l.ias[conta]
}

func (l *LeitorLimites) estados() []*estadoUso {
	l.mu.Lock()
	defer l.mu.Unlock()
	return slices.Collect(maps.Values(l.ias))
}

// deSempre: as que se leem sem ninguém pedir, na ordem de ler (a de mostrar é do dono, ias_ordem).
func (l *LeitorLimites) deSempre() []string {
	outras := l.outras()
	if len(outras) > 0 {
		emUso := l.emUso()
		outras = slices.DeleteFunc(outras, func(conta string) bool { return !slices.Contains(emUso, conta) })
	}
	return slices.Concat(iasConhecidas, outras)
}

// vencidas: as contas que está na hora de ler, na ordem, das IAs instaladas; soPedidas deixa só as que o dono pediu.
func (l *LeitorLimites) vencidas(soPedidas bool) (contas []string) {
	intervalo, espacar, agora, sempre := l.intervalo(), l.espacar(), l.agora(), l.deSempre()
	for _, conta := range slices.Concat(iasConhecidas, l.outras()) {
		e := l.estado(conta)
		if e == nil { // tirada agora
			continue
		}
		e.mu.Lock()
		ler := !errors.Is(e.erro, errGastou) && (e.pedida || !soPedidas && slices.Contains(sempre, conta)) && !agora.Before(e.vence(intervalo, espacar))
		e.mu.Unlock()
		if ia, _ := separarConta(conta); ler && l.instalado(ia) {
			contas = append(contas, conta)
		}
	}
	return contas
}

// Pedir marca a conta para ser lida já, furando o recuo. false = lida há menos do que o piso, ou não se lê mais.
func (l *LeitorLimites) Pedir(conta string) bool {
	ia, _ := separarConta(conta)
	e := l.estado(conta)
	if e == nil || !l.instalado(ia) {
		return false
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if errors.Is(e.erro, errGastou) || l.agora().Before(e.tentou.Add(usoPiso)) {
		return false
	}
	e.pedida = true
	return true
}

// Tique percebe o computador acordando (o relógio pulou) e encurta o recuo: quem falhou tenta de novo depois do piso, que
// dá tempo de a internet voltar, e o recuo recomeça do primeiro.
func (l *LeitorLimites) Tique() {
	agora := l.agora().Round(0) // só o relógio de parede: o monotônico pode não contar o tempo dormindo
	antes := l.tique
	l.tique = agora
	if antes.IsZero() || agora.Sub(antes) <= usoPulo {
		return
	}
	for _, e := range l.estados() {
		e.mu.Lock()
		if !e.proxima.IsZero() {
			e.proxima, e.falhas = agora.Add(usoPiso), 0
		}
		e.mu.Unlock()
	}
}

// Interromper encerra a leitura em andamento, sem contar como falha, e esquece as pedidas. Não espera.
func (l *LeitorLimites) Interromper() {
	for _, e := range l.estados() {
		e.mu.Lock()
		e.pedida = false
		if e.cancelar != nil {
			e.cancelar()
		}
		e.mu.Unlock()
	}
}

// Ler roda o programa da IA na conta (leva segundos) e devolve o que se sabe. Com uma leitura dela em andamento, ou dentro do
// recuo de uma falha (a não ser que o dono tenha pedido), devolve na hora o que já se sabe, sem rodar.
func (l *LeitorLimites) Ler(conta string) UsoIA {
	ia, _ := separarConta(conta)
	e := l.estado(conta)
	if e == nil || !e.fila.TryLock() {
		return l.Ultima(conta)
	}
	defer e.fila.Unlock()
	ctx, cancelar := context.WithTimeout(l.ctx, programasUso[ia].prazo)
	defer cancelar()
	e.mu.Lock()
	e.cancelar = cancelar
	pular := errors.Is(e.erro, errGastou) || l.agora().Before(e.proxima) && !e.pedida || l.ctx.Err() != nil
	e.mu.Unlock()
	if pular || !l.permitida() {
		return l.Ultima(conta)
	}

	comecou := l.agora()
	d, err := l.rodar(ctx, conta)
	e.mu.Lock()
	e.tentou, e.pedida = l.agora(), false
	if errors.Is(err, context.Canceled) { // parando ou desligada no meio: não é falha da IA
		e.mu.Unlock()
		return l.Ultima(conta)
	}
	anotarNoLog(conta, e.erro, err)
	e.erro = err
	if err == nil {
		e.dados, e.quando, e.falhas, e.proxima = d, l.agora(), 0, time.Time{}
		e.soltarVivas(comecou)
	} else {
		e.proxima = l.agora().Add(recuoUso[min(e.falhas, len(recuoUso)-1)])
		e.falhas++
	}
	e.mu.Unlock()
	return l.Ultima(conta)
}

// anotarNoLog: uma linha quando a leitura começa a falhar, quando o motivo muda e quando volta; repetição não entra.
func anotarNoLog(conta string, antes, agora error) {
	ia, id := separarConta(conta)
	nome := programasUso[ia].nome
	if id != "" { // o nome que o dono deu não vai para o log
		nome += " (" + id + ")"
	}
	switch {
	case agora == nil:
		if antes != nil {
			log.Printf("limite do %s: voltei a ler", nome)
		}
	case antes == nil || motivoNoLog(antes) != motivoNoLog(agora):
		log.Printf("limite do %s: não consegui ler: %s", nome, motivoNoLog(agora))
	}
}

// motivoNoLog: só texto nosso ou do Windows. O erro de abrir leva o caminho do programa, que tem o nome da pessoa.
func motivoNoLog(err error) string {
	for _, e := range []error{errSemPrograma, errSemLogin, errSemConsulta, errFormato, errSemPasta, errGastou} {
		if errors.Is(err, e) {
			return e.Error()
		}
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "passou do prazo"
	}
	var doWindows syscall.Errno
	if errors.As(err, &doWindows) {
		return "não abriu o programa: " + doWindows.Error()
	}
	return "não abriu o programa"
}

// Ultima devolve o que se sabe, com o número vivo, sem rodar nada. Janela que já voltou some: o número de antes não vale mais.
func (l *LeitorLimites) Ultima(conta string) UsoIA { return l.ver(conta, true) }

// Lida: só a leitura completa, para quem precisa da prova dela (limite_volta.go).
func (l *LeitorLimites) Lida(conta string) UsoIA { return l.ver(conta, false) }

func (l *LeitorLimites) ver(conta string, comVivas bool) UsoIA {
	ia, id := separarConta(conta)
	u := UsoIA{IA: ia, Conta: id}
	e := l.estado(conta)
	if e == nil {
		u.SemLeitura = "IA desconhecida"
		return u
	}
	if !l.instalado(ia) {
		u.Ausente, u.SemLeitura = true, programasUso[ia].nome+" "+errSemPrograma.Error()
		return u
	}
	intervalo := l.intervalo()
	velho := intervalo + usoFolga
	e.mu.Lock()
	defer e.mu.Unlock()
	agora := l.agora()
	janelas, quando, erro := e.dados.janelas, e.quando, e.erro
	if viva := e.ultimaViva(); comVivas && !viva.IsZero() {
		fresca := agora.Sub(viva) <= velho
		janelas = e.comVivas(fresca && agora.Sub(e.quando) > max(intervalo, usoSemAgente)+usoFolga)
		if viva.After(quando) {
			quando = viva
		}
		if fresca && viva.After(e.tentou) { // a leitura falhou, mas há número de agora
			erro = nil
		}
	}
	u.UsoPago, u.Quando = e.dados.usoPago, quando
	u.Velha = !quando.IsZero() && (erro != nil || agora.Sub(quando) > velho)
	for _, j := range janelas {
		if !j.Volta.IsZero() && !j.Volta.After(agora) {
			u.Velha = true
			continue
		}
		u.Janelas = append(u.Janelas, j)
	}
	switch {
	case erro != nil:
		u.SemLeitura = fraseSemLeitura(programasUso[ia].nome, erro)
	case quando.IsZero():
		u.SemLeitura = naoLida
	case len(u.Janelas) == 0:
		u.SemLeitura = "O limite renovou. Lendo de novo em breve"
	}
	return u
}

// fraseSemLeitura: por que não há leitura, sem ponto no fim (a tela põe).
func fraseSemLeitura(nome string, err error) string {
	switch {
	case errors.Is(err, errFormato):
		return "Sem leitura"
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, errSemConsulta):
		return "Sem resposta. Tento de novo sozinho"
	case errors.Is(err, errSemLogin):
		return "Sem login. Entre na conta da sua assinatura: chave paga do Windows não é usada"
	case errors.Is(err, errGastou):
		return "Parei de ler: a leitura gastou tokens. Volta ao reabrir o compasso"
	}
	return nome + " " + err.Error()
}

// Parar encerra as leituras em andamento (e o que elas abriram) e espera acabarem. Depois dele, Ler não roda mais nada.
func (l *LeitorLimites) Parar() {
	l.parar()
	for _, e := range l.estados() {
		e.fila.Lock()
		e.fila.Unlock() //nolint:staticcheck // só esperar a leitura em andamento
	}
}

// ---------- o programa ----------

type programaUso struct {
	nome  string
	prazo time.Duration
	achar func() string
	args  []string
	fala  func(entrada io.WriteCloser, saida io.Reader) (dadosUso, error)
}

var programasUso = map[string]programaUso{
	usoClaude:      {"Claude Code", time.Minute, acharClaudeUso, argsUsoClaude, soLer(lerUsoClaude)},
	usoCodex:       {"Codex", 30 * time.Second, acharCodexUso, argsUsoCodex, falarCodex},
	usoAntigravity: {"Antigravity", 30 * time.Second, acharAgyUso, argsUsoAntigravity, soLer(lerUsoAntigravity)},
}

// soLer: para o programa que não recebe nada; a entrada fechada evita que ele espere por ela.
func soLer(ler func(io.Reader) (dadosUso, error)) func(io.WriteCloser, io.Reader) (dadosUso, error) {
	return func(entrada io.WriteCloser, saida io.Reader) (dadosUso, error) {
		_ = entrada.Close()
		return ler(saida)
	}
}

// rodarLeitura lê a conta do programa.
func rodarLeitura(ctx context.Context, ia string) (dadosUso, error) {
	return rodarLeituraNa(ctx, ia, "", nil)
}

// rodarLeituraNa lê a conta desta pasta; envDela é o que faz o programa abrir nela, e vai depois do envLeitura, que o tiraria.
func rodarLeituraNa(ctx context.Context, ia, pasta string, envDela []string) (dadosUso, error) {
	p := programasUso[ia]
	exe := p.achar()
	if exe == "" {
		return dadosUso{}, errSemPrograma
	}
	args := p.args
	if ia == usoClaude {
		casa, err := os.UserHomeDir()
		if err == nil {
			dela, _ := arquivosDoClaude(casa, pasta)
			args, err = argsLimitesClaude(dela)
		}
		if err != nil {
			return dadosUso{}, fmt.Errorf("não abriu: %w", err)
		}
	}
	// pasta neutra: nenhum CLAUDE.md, hook ou MCP de projeto
	return conversar(ctx, exe, args, append(envLeitura(os.Environ()), envDela...), os.TempDir(), p.fala)
}

// conversar abre o programa num job próprio, entrega a entrada e a saída dele a fala e, na volta (ou quando ctx acaba),
// encerra tudo o que ele abriu. O erro dele não é lido.
func conversar(ctx context.Context, exe string, args, env []string, dir string,
	fala func(io.WriteCloser, io.Reader) (dadosUso, error)) (dadosUso, error) {
	var nada dadosUso
	job, err := NovoJob()
	if err != nil {
		return nada, fmt.Errorf("não abriu: %w", err)
	}
	var uma sync.Once
	matar := func() { uma.Do(func() { _ = job.Fechar() }) }
	defer matar()

	c := exec.Command(exe, args...)
	c.Env, c.Dir, c.WaitDelay = env, dir, time.Second
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	saida, escrita := io.Pipe()
	c.Stdout = escrita
	entrada, err := c.StdinPipe()
	if err != nil {
		return nada, fmt.Errorf("não abriu: %w", err)
	}
	if err := c.Start(); err != nil {
		return nada, fmt.Errorf("não abriu: %w", err)
	}
	// shortcut: o que o programa abrir antes de entrar no job escapa; se acontecer, criá-lo suspenso
	if err := job.Por(c.Process.Pid); err != nil {
		_ = c.Process.Kill()
		_ = saida.Close()
		_ = c.Wait()
		return nada, fmt.Errorf("não abriu: %w", err)
	}
	fim := make(chan struct{})
	go func() {
		_ = c.Wait()
		_ = escrita.Close()
		close(fim)
	}()
	defer context.AfterFunc(ctx, matar)()

	d, err := fala(entrada, saida)
	_ = entrada.Close()
	if err == nil { // deu certo: um instante para sair sozinho e terminar de gravar as coisas dele
		go func() { _, _ = io.Copy(io.Discard, saida) }()
		select {
		case <-fim:
		case <-time.After(2 * time.Second):
		}
	}
	_ = saida.Close()
	matar()
	<-fim
	if err != nil && !errors.Is(err, errGastou) && ctx.Err() != nil { // o gasto não pode virar "prazo"
		return nada, ctx.Err()
	}
	return d, err
}

// reForaDoAmbiente: além do que cobra (cobranca.go), a leitura não precisa de segredo nenhum nem do que liga o programa a
// outra sessão, ao compasso ou à memória.
var reForaDoAmbiente = regexp.MustCompile(`(?i)^(ANTHROPIC|OPENAI|AZURE_OPENAI|GEMINI|CLAUDE|COMPASSO|AI_MEMORY|AI_AGENT|HARNESS_HOME|ELECTRON_)` +
	`|API_?KEY|TOKEN|SECRET|^GOOGLE_APPLICATION_CREDENTIALS$`)

func envLeitura(base []string) []string {
	env := slices.DeleteFunc(slices.Clone(base), func(v string) bool {
		nome, _, _ := strings.Cut(v, "=")
		return reCobranca.MatchString(nome) || reForaDoAmbiente.MatchString(nome)
	})
	// sem isto cada leitura solta um atualizador em segundo plano, que o job mataria no meio
	return append(env, "DISABLE_AUTOUPDATER=1", "AGY_CLI_DISABLE_AUTO_UPDATE=1")
}

// ---------- achar o programa ----------

// A mesma ordem de app\src\main\claude.ts (Claude) e avulsos.ts (Codex e Antigravity): mudou lá, mude aqui. Só serve .exe,
// porque abrir um .cmd passa por um shell.

func soExe(f string) string {
	st, err := os.Stat(f)
	if err != nil || st.IsDir() || !strings.EqualFold(filepath.Ext(f), ".exe") {
		return ""
	}
	return f
}

// noPathUso: o primeiro arquivo com um dos nomes, pasta a pasta do PATH.
func noPathUso(nomes ...string) string {
	for _, pasta := range filepath.SplitList(os.Getenv("PATH")) {
		pasta = strings.Trim(strings.TrimSpace(pasta), `"`)
		if !filepath.IsAbs(pasta) { // relativa dependeria da pasta atual, onde pode haver um programa plantado
			continue
		}
		for _, n := range nomes {
			if st, err := os.Stat(filepath.Join(pasta, n)); err == nil && !st.IsDir() {
				return filepath.Join(pasta, n)
			}
		}
	}
	return ""
}

func emPasta(variavel, resto string) string {
	if base := os.Getenv(variavel); base != "" {
		return soExe(filepath.Join(base, filepath.FromSlash(resto)))
	}
	return ""
}

// doNpm: o .exe nativo que fica ao lado do .cmd que o npm instala.
func doNpm(cmd, exe string) string {
	if cmd == "" {
		return ""
	}
	return soExe(filepath.Join(filepath.Dir(cmd), filepath.FromSlash(exe)))
}

func acharClaudeUso() string {
	if fixo := os.Getenv("COMPASSO_APP_CLAUDE"); fixo != "" {
		return soExe(fixo)
	}
	if f := noPathUso("claude.exe", "claude.cmd", "claude.bat"); f != "" {
		if exe := soExe(f); exe != "" {
			return exe
		}
		return doNpm(f, "node_modules/@anthropic-ai/claude-code/bin/claude.exe")
	}
	const winget = "Microsoft/WinGet/"
	for _, f := range []string{
		emPasta("USERPROFILE", ".local/bin/claude.exe"),
		emPasta("LOCALAPPDATA", winget+"Links/claude.exe"),
		emPasta("LOCALAPPDATA", winget+"Packages/Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe/claude.exe"),
	} {
		if f != "" {
			return f
		}
	}
	return ""
}

func acharCodexUso() string {
	// shortcut: só x64; em Windows ARM, o pacote é codex-win32-arm64
	const nativo = "node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
	if exe := doNpm(noPathUso("codex.cmd"), nativo); exe != "" {
		return exe
	}
	return soExe(noPathUso("codex.exe"))
}

func acharAgyUso() string {
	if exe := soExe(noPathUso("agy.exe")); exe != "" {
		return exe
	}
	return emPasta("LOCALAPPDATA", "agy/bin/agy.exe")
}
