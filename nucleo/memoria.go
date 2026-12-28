package main

// O ai-memory que vem com o compasso: o servidor o abre com pasta e porta próprias, vigia, reabre se cair, cria cada
// projeto antes do uso e o fecha no fim. Quem já usa o ai-memory por conta própria continua só com o dele
// (memoria_dono.go), e aqui nada é aberto.

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

//go:embed memoria-versao.json
var memoriaVersaoJSON []byte

const (
	memoriaOlhaACada   = 100 * time.Millisecond // enquanto abre
	memoriaSobeEm      = time.Minute            // sem responder por este tempo, conta como queda
	memoriaReabreEm    = 5 * time.Second
	memoriaReaberturas = 5
	memoriaFirme       = 10 * time.Minute // funcionou por este tempo: a conta de quedas recomeça
)

// situacaoMemoria: Modo é "nossa", "do_dono", "desligada" ou "parada"; Motivo é o texto para a tela.
type situacaoMemoria struct {
	Modo   string `json:"modo"`
	Motivo string `json:"motivo"`
}

// vistaMemoria: o que os outros enxergam, trocado inteiro para ninguém esperar pela trava.
type vistaMemoria struct {
	situacaoMemoria
	porta    int
	assentou chan struct{} // só enquanto abre: fecha quando a abertura termina, bem ou mal
}

type memoriaVersao struct {
	Versao string `json:"versao"`
	SHA    string `json:"sha256_exe"`
}

// memoria: uma por servidor. Os métodos com maiúscula são para as outras peças.
type memoria struct {
	exe, dados string
	casa       string // da pessoa: onde procurar o ai-memory dela
	versao     memoriaVersao
	depois     func(time.Duration, func()) (parar func())
	agora      func() time.Time
	evento     func(map[string]any)
	ctx        context.Context // acaba quando o servidor começa a sair
	permitida  func() bool     // a configuração deixa, e o servidor não está saindo

	vista   atomic.Pointer[vistaMemoria]
	uso     sync.RWMutex // só com Try. Dividido por quem liga um agente ou copia; trocar a pasta (memoria_dados.go) o quer inteiro
	plugins sync.Mutex   // dois agentes podem abrir ao mesmo tempo, e as pastas das skills são as mesmas (memoria_ligar.go)

	copiando   sync.Mutex // uma cópia por vez
	avisoCopia atomic.Pointer[string]

	trava    sync.Mutex // abrir, vigiar e parar, um por vez; pode demorar segundos. Protege os campos abaixo
	ligada   bool
	porta    int // a preferida; depois de abrir, a em uso
	proc     *procHandle
	saiu     chan struct{} // fecha quando o proc termina
	vez      int           // muda a cada passo; o aviso ou o relógio de uma vez antiga não vale mais
	desarmar func()
	abriuEm  time.Time
	prontaEm time.Time // zero: ainda não respondeu
	quedas   int
}

func (n *Nucleo) novaMemoria() *memoria {
	m := &memoria{
		exe:   filepath.Join(filepath.Dir(n.Exe), "memoria", "ai-memory.exe"),
		dados: filepath.Join(n.dados(n.Casa), "memoria"),
		casa:  n.Casa,
		// junto com a do servidor (7779 no stable, 7780 no dev): um segundo compasso, aberto com -porta, não toma a do primeiro
		porta: n.Porta + 2, depois: n.Depois, agora: time.Now, desarmar: func() {},
		evento: func(ev map[string]any) { ev["ev"] = "memoria"; n.evento(n.Casa, ev) },
		ctx:    n.ctx, permitida: func() bool { return n.ctx.Err() == nil && n.config().MemoriaLigada },
	}
	_ = json.Unmarshal(memoriaVersaoJSON, &m.versao) // embutido no build; sem o sha nenhum exe confere
	m.mostrar("desligada", "", false)
	return m
}

func (m *memoria) mostrar(modo, motivo string, abrindo bool) {
	v := &vistaMemoria{situacaoMemoria: situacaoMemoria{modo, motivo}, porta: m.porta}
	if abrindo {
		v.assentou = make(chan struct{})
	}
	if velha := m.vista.Swap(v); velha != nil && velha.assentou != nil {
		close(velha.assentou)
	}
}

// ---------- o que as outras peças chamam ----------

// Ligar abre a memória se ainda não está ligada. Não abre nada quando a pessoa já usa o ai-memory neste projeto ou a desligou nas
// Configurações. pastaConfig, aqui e nas outras, é a pasta da conta do Claude ("" = a do programa): é nela que se vê se a pessoa já
// usa o dela. Demora até uns segundos (confere o exe, prepara a pasta): chame no trabalho de fundo.
func (m *memoria) Ligar(pastaConfig, projeto string) situacaoMemoria {
	if e, fora := m.doDono(pastaConfig, projeto); fora {
		return e
	}
	m.trava.Lock()
	if !m.ligada && m.permitida() { // com a trava: depois do Desligar ninguém a reabre
		m.ligada, m.quedas = true, 0
		m.abrir()
	}
	m.trava.Unlock()
	return m.vista.Load().situacaoMemoria
}

// Retomar, ao subir o servidor: volta a cuidar da memória que o anterior deixou aberta, na recarga ou por ter caído.
func (m *memoria) Retomar() {
	m.trava.Lock()
	defer m.trava.Unlock()
	_, viva := m.deixadaAberta()
	if m.proc == nil && !viva { // mesmo com a memória desligada, o que o dono mandou apagar termina de sair
		if err := m.terminarTroca(); err != nil {
			m.evento(map[string]any{"acao": "troca", "erro": err.Error()})
		}
	}
	if viva && !m.ligada {
		m.ligada, m.quedas = true, 0
		m.abrir()
	}
}

// Desligar fecha a memória se a configuração ainda manda: o dono pode ter ligado de novo antes de isto rodar.
func (m *memoria) Desligar() {
	m.trava.Lock()
	defer m.trava.Unlock()
	if m.ctx.Err() == nil && !m.permitida() { // saindo, quem decide é o Parar: a recarga não fecha
		m.parar(false)
	}
}

// esperar a abertura em curso terminar, bem ou mal, até o ctx acabar.
func (m *memoria) esperar(ctx context.Context) {
	if v := m.vista.Load(); v.assentou != nil {
		select {
		case <-v.assentou:
		case <-ctx.Done():
		}
	}
}

// Estado para a tela e para decidir se liga um agente. "nossa" só sai com a memória respondendo agora: com ela muda, o
// hook de início seguraria o agente por 5 s.
func (m *memoria) Estado(pastaConfig, projeto string) situacaoMemoria {
	if e, fora := m.doDono(pastaConfig, projeto); fora {
		return e
	}
	v := m.vista.Load()
	if v.Modo == "nossa" && !memoriaResponde(v.porta) {
		return situacaoMemoria{"parada", "a memória não respondeu agora"}
	}
	return v.situacaoMemoria
}

// Preparar deixa tudo pronto para abrir um agente do projeto: liga a memória, espera ela responder (até o ctx acabar) e
// cria o projeto nela. pasta é o AI_MEMORY_HOME do agente. Só ligue a memória ao agente com Modo "nossa"; nos outros
// casos o agente abre sem ela.
func (m *memoria) Preparar(ctx context.Context, pastaConfig, projeto, slug string) (pasta string, e situacaoMemoria) {
	if e = m.Ligar(pastaConfig, projeto); e.Modo == "do_dono" {
		return "", e
	}
	m.esperar(ctx)
	if e = m.Estado(pastaConfig, projeto); e.Modo != "nossa" {
		return "", e
	}
	pasta, err := m.criarProjeto(ctx, slug)
	if err != nil {
		m.evento(map[string]any{"acao": "projeto", "projeto": slug, "erro": err.Error()})
		return "", situacaoMemoria{"parada", err.Error()}
	}
	return pasta, e
}

// Ponte: o servidor MCP do agente, aberto com AI_MEMORY_HOME na pasta que o Preparar devolveu. O --no-session-id é o que
// impede a mistura de projetos: com ele vale a pasta de onde a ponte abriu. Sem ele, a sessão que não teve o início
// capturado lê e escreve no último projeto usado por qualquer agente, mesmo com o projeto dela já criado. O orquestrador
// tem todas as ferramentas; os outros, as 12 do dia a dia.
func (m *memoria) Ponte(papel string) []string {
	p := []string{m.exe, "--data-dir", m.dados, "mcp-bridge", "--no-session-id", "--server-url", m.url()}
	if papel != "orquestrador" {
		p = append(p, "--profile", "core")
	}
	return p
}

// url vai em tudo o que o agente roda do programa: sem ela, uma AI_MEMORY_SERVER_URL herdada do computador levaria os
// pedidos e o token a outro endereço.
func (m *memoria) url() string { return fmt.Sprintf("http://127.0.0.1:%d", m.vista.Load().porta) }

// TentarDeNovo: o botão da tela. Só age com a memória ligada e fechada, ou aberta sem responder.
func (m *memoria) TentarDeNovo() {
	m.trava.Lock()
	defer m.trava.Unlock()
	if !m.ligada || m.proc != nil && (m.prontaEm.IsZero() || memoriaResponde(m.porta)) {
		return
	}
	m.passo() // este fim não é queda
	m.matar()
	m.quedas = 0
	m.abrir()
}

// Parar fecha a memória pelo PID. Na recarga só a solta: o servidor novo a readota. Um Ligar depois abre de novo.
func (m *memoria) Parar(recarga bool) {
	m.trava.Lock()
	defer m.trava.Unlock()
	m.parar(recarga)
}

func (m *memoria) parar(recarga bool) {
	m.passo()
	if recarga && m.proc != nil {
		m.proc.Fechar()
		m.proc = nil
	}
	m.matar()
	m.ligada = false
	m.mostrar("desligada", "", false)
}

// doDono: com o ai-memory da pessoa, ou sem conseguir saber, a memória do compasso não entra neste projeto.
func (m *memoria) doDono(pastaConfig, projeto string) (e situacaoMemoria, fora bool) {
	usa, motivo, err := memoriaDoDono(m.casa, pastaConfig, projeto)
	if err != nil {
		return situacaoMemoria{"parada", err.Error()}, true
	}
	return situacaoMemoria{"do_dono", motivo}, usa
}

// ---------- abrir e vigiar (com a trava) ----------

// passo começa uma vez nova: o relógio e os avisos das anteriores deixam de valer.
func (m *memoria) passo() {
	m.desarmar()
	m.desarmar = func() {}
	m.vez++
}

// naVez arma f para daqui a d, se até lá nada mudar.
func (m *memoria) naVez(d time.Duration, f func()) {
	vez := m.vez
	m.desarmar = m.depois(d, func() {
		m.trava.Lock()
		defer m.trava.Unlock()
		if vez == m.vez {
			f()
		}
	})
}

func (m *memoria) abrir() {
	m.passo()
	m.mostrar("parada", "a memória está abrindo", true)
	acao := "readotou"
	if !m.readotar() {
		acao = "abriu"
		// o que falha antes de o programa rodar não se conserta sozinho: fica parada, sem repetir
		if err := m.subir(); err != nil {
			m.evento(map[string]any{"acao": "abrir", "erro": err.Error()})
			m.mostrar("parada", err.Error(), false)
			return
		}
	}
	m.evento(map[string]any{"acao": acao, "pid": m.proc.PID(), "porta": m.porta, "versao": m.versao.Versao})
	m.abriuEm, m.prontaEm = m.agora(), time.Time{}
	m.naVez(0, m.olhar)
}

// olhar espera a memória responder.
// shortcut: o /healthz não diz de quem é a resposta. Se outro programa tomar a porta entre a escolha e a abertura, a
// memória parece pronta até o nosso sair com erro (uns 2 s) e reabrir em outra porta. Se incomodar, conferir o dono da
// porta com GetExtendedTcpTable.
func (m *memoria) olhar() {
	switch {
	case memoriaResponde(m.porta):
		m.prontaEm = m.agora()
		m.mostrar("nossa", "", false)
	case m.agora().Sub(m.abriuEm) >= memoriaSobeEm:
		m.matar()
		m.caiu(fmt.Sprintf("a memória abriu, mas não respondeu em %d segundos", int(memoriaSobeEm.Seconds())))
	default:
		m.naVez(memoriaOlhaACada, m.olhar)
	}
}

func (m *memoria) caiu(motivo string) {
	m.passo()
	m.proc = nil
	if !m.prontaEm.IsZero() && m.agora().Sub(m.prontaEm) >= memoriaFirme {
		m.quedas = 0
	}
	m.prontaEm = time.Time{}
	m.quedas++
	motivo += ". Detalhes em " + m.arqSaida()
	if m.quedas > memoriaReaberturas {
		m.mostrar("parada", fmt.Sprintf("%s. Já reabri %d vezes e parei de tentar", motivo, memoriaReaberturas), false)
	} else {
		m.mostrar("parada", motivo+". Vai reabrir em instantes", false)
		m.naVez(memoriaReabreEm, m.abrir)
	}
	m.evento(map[string]any{"acao": "caiu", "quedas": m.quedas, "erro": motivo})
}

func (m *memoria) matar() {
	if m.proc == nil {
		return
	}
	if err := m.proc.Matar(); err != nil {
		m.evento(map[string]any{"acao": "fechar", "pid": m.proc.PID(), "erro": err.Error()})
	}
	select { // o Windows ainda solta a porta e os arquivos
	case <-m.saiu:
	case <-time.After(5 * time.Second):
	}
	m.proc = nil
}

// adotar segura o processo desta vez e o vigia.
func (m *memoria) adotar(pid int, inicio uint64) error {
	vez, saiu := m.vez, make(chan struct{})
	p, err := procAdotar(pid, inicio, time.Time{}, func(codigo int) {
		close(saiu)
		m.trava.Lock()
		defer m.trava.Unlock()
		if vez == m.vez {
			m.caiu(fmt.Sprintf("a memória fechou sozinha (código %d)", codigo))
		}
	})
	if err != nil {
		return err
	}
	m.proc, m.saiu = p, saiu
	return nil
}

// memoriaAberta: o servidor.json, por onde o servidor novo acha a memória que o velho deixou aberta.
type memoriaAberta struct {
	PID    int    `json:"pid"`
	Inicio uint64 `json:"inicio"` // hora de criação do processo: o PID sozinho pode já ser de outro
	Porta  int    `json:"porta"`
	Versao string `json:"versao"`
}

func (m *memoria) arqAberta() string { return filepath.Join(m.dados, "servidor.json") }

// deixadaAberta: a memória do servidor.json, se o processo ainda é ele.
func (m *memoria) deixadaAberta() (a memoriaAberta, viva bool) {
	// inicioProc é 0 para o que já terminou: com alguém segurando o handle, o procAdotar ainda aceitaria o morto
	viva = lerJSON(m.arqAberta(), &a) == nil && a.Inicio != 0 && inicioProc(a.PID) == a.Inicio
	return a, viva
}

// readotar: true se a memória já estava aberta. Uma de outra versão é fechada, para abrir a certa.
func (m *memoria) readotar() bool {
	a, viva := m.deixadaAberta()
	if !viva || m.adotar(a.PID, a.Inicio) != nil {
		return false
	}
	if a.Versao != m.versao.Versao {
		m.passo() // este fim não é queda
		m.matar()
		return false
	}
	m.porta = a.Porta
	return true
}

func (m *memoria) subir() error {
	if err := m.conferirExe(); err != nil {
		return err
	}
	if err := m.terminarTroca(); err != nil {
		return err
	}
	// antes de outra versão do programa mexer no banco: a velha não abre o que a nova já converteu. Falhou, abre assim mesmo
	var antes memoriaAberta
	if lerJSON(m.arqAberta(), &antes) == nil && antes.Versao != m.versao.Versao {
		_ = m.copiar(false, true) // o erro foi para o log e para a tela
	}
	porta, err := portaMemoria(m.porta)
	if err != nil {
		return fmt.Errorf("não achei porta livre para a memória: %w", err)
	}
	m.porta = porta
	if err := m.gravarConfig(); err != nil {
		return err
	}
	saida, err := m.abrirSaida()
	if err != nil {
		return fmt.Errorf("não consegui gravar na pasta da memória: %w", err)
	}
	defer saida.Close()
	c := m.comando(context.Background(), m.dados, saida, "serve", "--transport", "http")
	if err := c.Start(); err != nil {
		return fmt.Errorf("o Windows não abriu o programa da memória: %w", err)
	}
	// até o Release o pid é dele
	defer c.Process.Release()
	if err := m.adotar(c.Process.Pid, 0); err != nil {
		_ = c.Process.Kill()
		return fmt.Errorf("não consegui vigiar o programa da memória: %w", err)
	}
	if err := gravarJSON(m.arqAberta(), memoriaAberta{m.proc.PID(), m.proc.Inicio(), porta, m.versao.Versao}); err != nil {
		m.passo()
		m.matar() // sem o registro, a recarga a deixaria solta e a próxima não abriria
		return fmt.Errorf("não consegui gravar na pasta da memória: %w", err)
	}
	return nil
}

// ---------- programa, porta e configuração ----------

func (m *memoria) conferirExe() error {
	f, err := os.Open(m.exe)
	if errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("falta o programa da memória: %s. Reinstale o compasso (no repositório, rode memoria.ps1)", m.exe)
	}
	if err != nil {
		return fmt.Errorf("não consegui ler o programa da memória: %w", err)
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return fmt.Errorf("não consegui ler o programa da memória: %w", err)
	}
	if !strings.EqualFold(hex.EncodeToString(h.Sum(nil)), m.versao.SHA) {
		return fmt.Errorf("o programa da memória não é o ai-memory %s oficial (sha256 diferente): %s. Reinstale o compasso (no repositório, rode memoria.ps1)", m.versao.Versao, m.exe)
	}
	return nil
}

// portaMemoria: a preferida, ou outra se estiver ocupada.
func portaMemoria(preferida int) (int, error) {
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", preferida))
	if err != nil {
		if ln, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return 0, err
		}
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}

var clienteMemoria = &http.Client{Timeout: time.Second}

func memoriaResponde(porta int) bool {
	r, err := clienteMemoria.Get(fmt.Sprintf("http://127.0.0.1:%d/healthz", porta))
	if err != nil {
		return false
	}
	defer r.Body.Close()
	_, _ = io.Copy(io.Discard, r.Body)
	return r.StatusCode == http.StatusOK
}

// memoriaConfig: %d é a porta; o hook e a ponte dos agentes a leem daqui. O que não está aqui fica no padrão do programa. As
// diferenças: nada de modelo baixado sem avisar; nem de conversa antiga importada, que traria o que as ferramentas mostraram;
// e o recado entre conversas é só anunciado, porque quem o recebe o gasta, e o escrito à mão vale para o projeto inteiro: iria
// para a primeira missão que abrisse. No extra_patterns, o que o filtro do programa não conhece: senha escrita em português (o
// "e" sem acento só vale antes de algo com número, senão "trocar a senha e o email" sumiria) e o que chega como se fosse um pedido
// do dono, mas traz a resposta de um subagente: o aviso de tarefa em segundo plano (a etiqueta fica, que é por ela que o
// programa sabe que não é um pedido) e a mensagem de outro agente.
const memoriaConfig = `# Gravado pelo compasso a cada abertura: mudanças feitas aqui se perdem.
bind = "127.0.0.1:%d"
embedding_provider = "none"
backfill_on_start = false

[handoff]
claim_on_session_start = false

[sanitize]
extra_patterns = [
  '(?s)<task-id>.*?(?:</task-notification>|\z)',
  '(?s)<(?:agent|teammate|cross-session)-message\b.*?(?:</(?:agent|teammate|cross-session)-message>|\z)',
  '(?i)senha\w*[^\n]{0,40}?(?:\bé\b|=|:)[\s:="]*[^\s"]+',
  '(?i)senha\w*[^\n]{0,40}?\be\s+"?[^\s"]*\d[^\s"]*',
]

[auth]
%s
`

// gravarConfig: o config.toml curto, com o [auth] que o "init" do programa criou (é lá que ele diz em que arquivo guardou
// o token; o compasso não lê o token nem o passa a ninguém).
func (m *memoria) gravarConfig() error {
	arq := filepath.Join(m.dados, "config.toml")
	auth, err := lerAuth(arq)
	if err == nil && auth == "" { // primeira vez, ou um init que não terminou
		ctx, cancelar := context.WithTimeout(m.ctx, memoriaSobeEm)
		defer cancelar()
		if err := os.MkdirAll(m.dados, 0o755); err != nil {
			return fmt.Errorf("não consegui criar a pasta da memória: %w", err)
		}
		if err := m.rodar(ctx, m.dados, "init", "--force"); err != nil {
			return fmt.Errorf("o ai-memory não preparou a pasta dele (%w). Detalhes em %s", err, m.arqSaida())
		}
		if auth, err = lerAuth(arq); err == nil && auth == "" {
			err = errors.New("falta a parte [auth]")
		}
	}
	if err == nil {
		err = gravarAtomico(arq, fmt.Sprintf(memoriaConfig, m.porta, auth))
	}
	if err != nil {
		return fmt.Errorf("configuração da memória (%s): %w", arq, err)
	}
	return nil
}

// lerAuth: as linhas do [auth], sem comentários. "" se não há arquivo ou se falta onde está o token.
func lerAuth(arq string) (string, error) {
	b, err := os.ReadFile(arq)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	var auth []string
	dentro, token := false, false
	for l := range strings.Lines(string(b)) {
		l = strings.TrimSpace(l)
		switch {
		case strings.HasPrefix(l, "["):
			dentro = l == "[auth]"
		case dentro && l != "" && !strings.HasPrefix(l, "#"):
			auth = append(auth, l)
			token = token || strings.HasPrefix(l, "bearer_token_file")
		}
	}
	if !token {
		return "", nil
	}
	return strings.Join(auth, "\n"), nil
}

// ---------- rodar o programa ----------

// comando: sem janela, com a pasta do compasso e sem nenhuma AI_MEMORY_* da pessoa, que apontaria para a memória dela.
func (m *memoria) comando(ctx context.Context, cwd string, saida io.Writer, args ...string) *exec.Cmd {
	c := exec.CommandContext(ctx, m.exe, append([]string{"--data-dir", m.dados}, args...)...)
	c.Dir, c.Stdout, c.Stderr = cwd, saida, saida
	c.Env = append(slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(strings.ToUpper(v), "AI_MEMORY_")
	}), "AI_MEMORY_NO_VERSION_CHECK=1")
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	return c
}

// rodar um comando curto do programa e esperar. O que ele escreve vai só para o arquivo de saída, nunca para o erro.
func (m *memoria) rodar(ctx context.Context, cwd string, args ...string) error {
	saida, err := m.abrirSaida()
	if err != nil {
		return err
	}
	defer saida.Close()
	return m.comando(ctx, cwd, saida, args...).Run()
}

func (m *memoria) arqSaida() string { return filepath.Join(m.dados, "saida.log") }

// abrirSaida: o que o programa escreve na tela. Erro ao abrir só aparece ali, não no log dele.
func (m *memoria) abrirSaida() (*os.File, error) {
	modo := os.O_CREATE | os.O_WRONLY | os.O_APPEND
	if st, err := os.Stat(m.arqSaida()); err == nil && st.Size() > 1<<20 {
		modo |= os.O_TRUNC
	}
	return os.OpenFile(m.arqSaida(), modo, 0o600)
}

// ---------- projetos ----------

var slugValido = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

// criarProjeto grava a pasta que diz ao agente qual é o projeto dele e o cria na memória. Sem criar antes, a primeira
// consulta de um projeto novo volta com erro.
func (m *memoria) criarProjeto(ctx context.Context, slug string) (string, error) {
	if !slugValido.MatchString(slug) {
		return "", fmt.Errorf("nome de projeto que a memória não aceita: %q", slug)
	}
	pasta := filepath.Join(m.dados, "projetos", slug)
	arq, marca := filepath.Join(pasta, ".ai-memory.toml"), fmt.Sprintf("workspace = \"default\"\nproject = %q\n", slug)
	if b, err := os.ReadFile(arq); err != nil || !bytes.Equal(b, []byte(marca)) {
		if err := gravarAtomico(arq, marca); err != nil {
			return "", fmt.Errorf("não consegui gravar o projeto na pasta da memória: %w", err)
		}
	}
	// na pasta do projeto, para o programa achar esta marca e não uma da pessoa mais acima
	pagina := []string{"--workspace", "default", "--project", slug, "--path", "_slots/projeto.md"}
	if m.rodar(ctx, pasta, append([]string{"read-page"}, pagina...)...) == nil {
		return pasta, nil // já existe; não regrava, que alguém pode ter escrito nela
	}
	if err := m.rodar(ctx, pasta, append([]string{"write-page", "--body", "# " + slug + "\n\nProjeto criado pelo compasso."}, pagina...)...); err != nil {
		return "", fmt.Errorf("a memória não criou o projeto %s (%w). Detalhes em %s", slug, err, m.arqSaida())
	}
	return pasta, nil
}
