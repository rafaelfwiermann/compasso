package main

// Servidor da v2 (docs/arquitetura-v2.md, seções 5 e 6): ferramentas c-* sobre o registro. O estado mora no SQLite; em
// memória só ficam os handles dos processos, quem está esperando aviso e a conta de vivos, refeitos ao subir (Iniciar).
// Nada lento (abrir terminal, matar, copiar) roda numa ferramenta nem com trava na mão. A API HTTP está em interno.go.

import (
	"cmp"
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// O .mcp.json do projeto manda estes headers: a raiz do projeto e, por ${COMPASSO_AGENTE:-} e ${COMPASSO_WS:-}, quem é a
// sessão. HeaderWS é opcional; quando vem, impede que um claude aberto por um agente em outro projeto passe por um agente de lá.
const (
	HeaderProjeto = "X-Nucleo-Projeto"
	HeaderAgente  = "X-Compasso-Agente"
	HeaderWS      = "X-Compasso-WS"
)

//go:embed modelo-task.md
var modeloTask string

// cliPadrao: molde do claude, partido em argumentos por partir(). "worker-{id}" vira o nome da sessão (o texto é o mesmo
// do núcleo antigo, para o clis.json migrado valer).
var cliPadrao = map[string]string{
	"claude": "claude --model {modelo} --effort {effort} --dangerously-skip-permissions -n worker-{id} {prompt}",
}

var (
	reID    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
	reToken = regexp.MustCompile(`^[A-Za-z0-9._\[\]-]{1,40}$`)
	// o que o --model do claude aceita (code.claude.com/docs/en/model-config): apelidos e ids completos, com [1m] opcional
	reModelo = regexp.MustCompile(`^(haiku|sonnet|opus|fable|best|opusplan|default|claude-[a-z0-9.-]{1,60})(\[1m\])?$`)
	esforcos = []string{"low", "medium", "high", "xhigh", "max"} // o --effort do claude só avisa e ignora os outros
)

// chamadaInicial vai na pergunta inicial do ajudante: é como o UserPromptSubmit dela se distingue de uma mensagem do dono.
const chamadaInicial = "Chame a ferramenta c-my-task"

// Abertura: de quem é o comando que o abridor recebe.
type Abertura struct {
	Agente  RegAgente
	WS      string // id do workspace
	Slug    string // do workspace, já com o "-dev" do canal
	Projeto string
	Missao  int    // M<n>
	Dir     string // pasta do agente (run.ps1, settings.json, sessoes\)
	URL     string // http://127.0.0.1:<porta>, para o olá
}

// Abridor abre o terminal do agente. Pode demorar: roda numa goroutine própria. Comando.Env traz só o que acrescentar ao
// ambiente. Erro = não abriu (o orquestrador é avisado); sucesso não diz que o agente está vivo, quem diz é o olá.
type Abridor interface {
	Abrir(Comando, Abertura) error
}

// Nucleo: preencha os campos entre NovoNucleo e Iniciar.
type Nucleo struct {
	Canal   string // "stable" ou "dev": separa os dados, os nomes de sessão e o nome do MCP
	Casa    string // pasta do usuário; o banco global fica em <Casa>\.compasso
	Porta   int
	Exe     string  // o nucleo.exe que os hooks chamam
	Modo    string  // "wt" ou "app": só vai para a tabela servidor
	Abridor Abridor // terminal "wt"; o "app" recebe o pedido pelo /api/eventos
	// AoAbrir roda na 1ª vez que um projeto é aberto neste processo, antes de qualquer uso (a migração entra aqui).
	AoAbrir     func(projeto string, reg *Registro) error
	Prazo       time.Duration // sem olá por este tempo, o agente falhou
	EsperaAviso time.Duration // quanto o /interno/aguardar segura um pedido
	Ociosa      time.Duration // sem agente vivo por este tempo, o servidor sai
	Tolerancia  time.Duration // ajudante parado sem entregar por este tempo: o orquestrador é avisado

	global   *RegistroGlobal
	servID   int64
	vida     *Vida
	ctx      context.Context // acaba no Soltar
	cancelar context.CancelFunc
	fila     sync.WaitGroup // trabalho de fundo; o Parar espera

	travaConfig sync.Mutex // ler e gravar o config.json: um de cada vez

	// Depois: o relógio dos prazos do olá e do parado (o teste troca); devolve a função que desarma.
	Depois func(d time.Duration, f func()) (parar func())

	trava      sync.Mutex // só em volta dos mapas abaixo, nunca de I/O
	parado     bool
	abertos    map[string]*abrindoEspaco // caminho em minúsculas
	porID      map[string]*espaco
	processos  map[string]*processo   // chave do agente
	copias     map[string]*sync.Mutex // chave do agente
	esperas    map[string]*espera     // chave do agente
	assinantes map[chan Evento]struct{}
	vendoApp   int                        // conexões abertas no /api/eventos
	aberturas  map[string]*aberturaAgente // chave do agente: a atual
	nAberturas int
}

func NovoNucleo() *Nucleo {
	casa, _ := os.UserHomeDir()
	exe, _ := os.Executable()
	ctx, cancelar := context.WithCancel(context.Background())
	return &Nucleo{Canal: "dev", Casa: casa, Porta: 7778, Exe: exe, Modo: "wt",
		Prazo: time.Minute, EsperaAviso: 10 * time.Minute, Ociosa: 30 * time.Second, Tolerancia: 2 * time.Minute,
		ctx: ctx, cancelar: cancelar,
		Depois: func(d time.Duration, f func()) func() {
			t := time.AfterFunc(d, f)
			return func() { t.Stop() }
		},
		abertos: map[string]*abrindoEspaco{}, porID: map[string]*espaco{}, processos: map[string]*processo{},
		aberturas: map[string]*aberturaAgente{}, copias: map[string]*sync.Mutex{}, esperas: map[string]*espera{}, assinantes: map[chan Evento]struct{}{}}
}

// dados: <base>\.compasso, ou a pasta dev dentro dela.
func (n *Nucleo) dados(base string) string {
	if n.Canal == "stable" {
		return filepath.Join(base, ".compasso")
	}
	return filepath.Join(base, ".compasso", n.Canal)
}

func (n *Nucleo) nomeMCP() string {
	if n.Canal == "stable" {
		return "compasso"
	}
	return "compasso-" + n.Canal
}

func (n *Nucleo) url() string { return fmt.Sprintf("http://127.0.0.1:%d", n.Porta) }

// evento grava no log do projeto. O log.go ainda não separa os canais: o dev marca a linha.
func (n *Nucleo) evento(base string, ev map[string]any) {
	if n.Canal != "stable" {
		ev["canal"] = n.Canal
	}
	gravarLog(base, ev)
}

// fundo roda f numa goroutine que o Parar espera; depois do Parar não roda.
func (n *Nucleo) fundo(f func()) {
	n.trava.Lock()
	defer n.trava.Unlock()
	if !n.parado {
		n.fila.Go(f)
	}
}

// ---------- espaço: um projeto aberto ----------

type espaco struct {
	RegWorkspace
	reg *Registro
	dir string // <projeto>\.compasso[\dev]
	// em volta de cada mudança de estado de agente no registro, para ela valer só na abertura a que pertence
	transicao sync.Mutex
	nomes     sync.Mutex // ler os nomes de missão e gravar um: um de cada vez
}

type abrindoEspaco struct {
	uma sync.Once
	e   *espaco
	err error
}

func (e *espaco) chave(agente int64) string { return e.ID + "|" + strconv.FormatInt(agente, 10) }

func (e *espaco) dirMissao(m RegMissao) string {
	return filepath.Join(e.dir, "missoes", fmt.Sprintf("M%d", m.Num))
}

func (e *espaco) dirTask(m RegMissao, t RegTask) string {
	return filepath.Join(e.dirMissao(m), "tasks", t.Codigo)
}

func (e *espaco) dirAgente(a RegAgente) (string, error) {
	m, err := e.reg.Missao(a.MissaoID)
	if err != nil {
		return "", err
	}
	if a.TaskID == 0 {
		return filepath.Join(e.dirMissao(m), a.Codigo()), nil
	}
	t, err := e.reg.Task(a.TaskID)
	if err != nil {
		return "", err
	}
	return filepath.Join(e.dirTask(m, t), a.Codigo()), nil
}

// espaco abre o projeto da pasta (uma vez por processo) e readota os agentes vivos dele.
func (n *Nucleo) espaco(pasta string) (*espaco, error) {
	if pasta == "" {
		return nil, errors.New("sem projeto: o .mcp.json tem de mandar o header " + HeaderProjeto)
	}
	p, err := filepath.Abs(pasta)
	if err != nil {
		return nil, err
	}
	return n.abrirEspaco(p, func(reg *Registro) (RegWorkspace, error) { return n.global.AbrirWorkspace(p, reg) })
}

func (n *Nucleo) abrirEspaco(pasta string, registrar func(*Registro) (RegWorkspace, error)) (*espaco, error) {
	if n.global == nil {
		return nil, errors.New("servidor ainda não iniciado")
	}
	k := strings.ToLower(filepath.Clean(pasta))
	n.trava.Lock()
	ab := n.abertos[k]
	if ab == nil {
		ab = &abrindoEspaco{}
		n.abertos[k] = ab
	}
	n.trava.Unlock()
	ab.uma.Do(func() { ab.e, ab.err = n.carregar(pasta, registrar) })
	if ab.err != nil { // a próxima chamada tenta de novo
		n.trava.Lock()
		if n.abertos[k] == ab {
			delete(n.abertos, k)
		}
		n.trava.Unlock()
	}
	return ab.e, ab.err
}

func (n *Nucleo) carregar(pasta string, registrar func(*Registro) (RegWorkspace, error)) (*espaco, error) {
	if st, err := os.Stat(pasta); err != nil || !st.IsDir() {
		return nil, fmt.Errorf("pasta do projeto não existe: %s", pasta)
	}
	reg, err := abrirRegistro(filepath.Join(n.dados(pasta), "compasso.db"))
	if err != nil {
		return nil, err
	}
	w, err := registrar(reg)
	if err == nil && n.AoAbrir != nil {
		err = n.AoAbrir(pasta, reg)
	}
	if err != nil {
		reg.Fechar()
		return nil, err
	}
	if n.Canal != "stable" { // os dois canais numeram desde M1-O1: sem isso o nome de sessão se repetiria
		w.Slug += "-" + n.Canal
	}
	e := &espaco{RegWorkspace: w, reg: reg, dir: n.dados(pasta)}
	if err := n.reconciliar(e); err != nil {
		reg.Fechar()
		return nil, err
	}
	n.trava.Lock()
	n.porID[e.ID] = e
	n.trava.Unlock()
	return e, nil
}

func (n *Nucleo) espacoID(id string) (*espaco, error) {
	n.trava.Lock()
	e := n.porID[id]
	n.trava.Unlock()
	if e != nil {
		return e, nil
	}
	if n.global == nil {
		return nil, errors.New("servidor ainda não iniciado")
	}
	todos, err := n.global.Workspaces(time.Time{})
	if err != nil {
		return nil, err
	}
	for _, w := range todos {
		if w.ID == id {
			return n.espaco(w.Caminho)
		}
	}
	return nil, fmt.Errorf("workspace %q: %w", id, sql.ErrNoRows)
}

// ---------- quem chama ----------

// chamador: a sessão que chamou a ferramenta. a.ID 0 = sessão sem agente (aberta à mão).
type chamador struct {
	e *espaco
	a RegAgente
	m RegMissao
}

func (n *Nucleo) quem(h http.Header, padrao string) (c chamador, err error) {
	p := h.Get(HeaderProjeto)
	if p == "" {
		p = padrao
	}
	if c.e, err = n.espaco(p); err != nil {
		return c, err
	}
	id := strings.TrimSpace(h.Get(HeaderAgente))
	if ws := h.Get(HeaderWS); id == "" || (ws != "" && ws != c.e.ID) {
		return c, nil
	}
	num, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		return c, fmt.Errorf("header %s inválido: %q", HeaderAgente, id)
	}
	if c.a, err = c.e.reg.Agente(num); err != nil {
		return c, err
	}
	c.m, err = c.e.reg.Missao(c.a.MissaoID)
	return c, err
}

func (c chamador) cabecalho() string {
	if c.a.ID == 0 {
		return c.e.Nome + " · sessão sem agente (só leitura)"
	}
	s, err := c.e.reg.NomeLegivel(c.e.Nome, c.a.ID)
	if err != nil {
		return c.a.SessaoNome
	}
	return s
}

// pode confere o papel. A leitura do c-status e do c-my-task vale até para agente encerrado.
func (c chamador) pode(papel string) error {
	switch {
	case papel == "":
		return nil
	case c.a.ID == 0:
		return errors.New("esta sessão não foi aberta pelo compasso: abra pelo `nucleo orquestrador` ou pelo app (aqui só o c-status funciona)")
	case c.a.Papel != papel:
		return fmt.Errorf("ferramenta de %s, e você é %s (%s)", papel, c.a.Codigo(), c.a.Papel)
	case papel == "orquestrador" && c.a.Estado != "vivo" && c.a.Estado != "abrindo":
		return fmt.Errorf("%s está %s: reabra pelo app ou pelo `nucleo orquestrador`", c.a.Codigo(), c.a.Estado)
	}
	return nil
}

// task acha pelo código (005-slug) ou pelo número (005), só na missão de quem chama.
func (c chamador) task(id string) (RegTask, error) {
	ts, err := c.e.reg.Tasks(c.m.ID)
	if err != nil {
		return RegTask{}, err
	}
	num, e := strconv.Atoi(id)
	for _, t := range ts {
		if t.Codigo == id || (e == nil && t.Num == num) {
			return t, nil
		}
	}
	return RegTask{}, fmt.Errorf("a M%d não tem a task %q (chame c-prepare-task antes)", c.m.Num, id)
}

// minha: a task do ajudante; id é opcional e só serve para pegar engano.
func (c chamador) minha(id string) (RegTask, error) {
	t, err := c.e.reg.Task(c.a.TaskID)
	if err != nil {
		return t, err
	}
	if num, e := strconv.Atoi(id); id != "" && id != t.Codigo && (e != nil || num != t.Num) {
		return t, fmt.Errorf("você é %s, da task %s, não da %q", c.a.Codigo(), t.Codigo, id)
	}
	return t, nil
}

// ---------- ferramentas ----------

type argsPreparar struct {
	Pedido string `json:"pedido" jsonschema:"o pedido do dono, em uma ou poucas frases"`
}
type argsDelegar struct {
	ID     string `json:"id" jsonschema:"id devolvido por c-prepare-task"`
	Task   string `json:"task" jsonschema:"o task.md completo, no modelo devolvido por c-prepare-task"`
	CLI    string `json:"cli" jsonschema:"chave do clis.json (ex.: claude)"`
	Modelo string `json:"modelo" jsonschema:"ex.: haiku, sonnet, opus"`
	Effort string `json:"effort" jsonschema:"low, medium, high, xhigh ou max"`
	Etapa  string `json:"etapa,omitempty" jsonschema:"F3.2: a etapa a que a task pertence; vazio: avulsa ou, se redelegada, a mesma"`
}
type argsID struct {
	ID string `json:"id" jsonschema:"id da task (005-slug ou só 005)"`
}
type argsMinha struct {
	ID string `json:"id,omitempty" jsonschema:"opcional: o servidor já sabe a sua task"`
}
type argsResultado struct {
	ID       string `json:"id" jsonschema:"id da task (005-slug ou só 005)"`
	N        int    `json:"n,omitempty" jsonschema:"número da entrega; sem ele, a última"`
	Completo bool   `json:"completo,omitempty" jsonschema:"true: a entrega inteira; sem ele, a longa vem cortada"`
}
type argsEntregar struct {
	ID       string `json:"id,omitempty" jsonschema:"opcional: o servidor já sabe a sua task"`
	Estado   string `json:"estado" jsonschema:"done, blocked ou failed"`
	Resumo   string `json:"resumo" jsonschema:"3-6 linhas: o que foi feito e o resultado; em blocked, a pergunta"`
	Detalhes string `json:"detalhes,omitempty" jsonschema:"entregáveis, arquivo:linha, riscos"`
	RegProva
}
type argsStatus struct {
	Todas      bool   `json:"todas,omitempty" jsonschema:"true: as tasks de todas as missões do projeto"`
	Concluidas bool   `json:"concluidas,omitempty" jsonschema:"true: lista também as tasks concluídas (done)"`
	Frente     string `json:"frente,omitempty" jsonschema:"F3: só essa frente, inteira"`
}
type argsRenomear struct {
	Alvo string `json:"alvo" jsonschema:"M1, O2, A3 ou o número da task (005)"`
	Nome string `json:"nome" jsonschema:"o nome novo, em uma linha"`
}

func (n *Nucleo) preparar(c chamador, a argsPreparar) (string, error) {
	if strings.TrimSpace(a.Pedido) == "" {
		return "", errors.New("pedido vazio")
	}
	moldes, err := lerCLIs(c.e.dir)
	if err != nil {
		return "", err
	}
	t, err := c.e.reg.CriarTask(c.m.ID, c.a.ID, a.Pedido)
	if err != nil {
		return "", err
	}
	n.atualizarMissao(c.e, c.m.ID)
	return fmt.Sprintf("id: %s\n\nEscreva a task no modelo abaixo (troque cada parêntese pelo conteúdo; caminhos completos) e chame "+
		"c-delegate(id, task, cli, modelo, effort; etapa, se for de uma frente). CLIs: %s. Não há limite de ajudantes.\n\n%s",
		t.Codigo, nomesCLI(moldes), strings.ReplaceAll(modeloTask, "{{ID}}", t.Codigo)), nil
}

func nomesCLI(moldes map[string]string) string {
	return strings.Join(slices.Sorted(maps.Keys(moldes)), ", ")
}

func (n *Nucleo) delegar(c chamador, a argsDelegar) (string, error) {
	if strings.TrimSpace(a.Task) == "" {
		return "", errors.New("task vazia")
	}
	t, err := c.task(a.ID)
	if err != nil {
		return "", err
	}
	moldes, err := lerCLIs(c.e.dir)
	if err != nil {
		return "", err
	}
	molde, ok := moldes[a.CLI]
	if !ok {
		return "", fmt.Errorf("cli %q não está no clis.json. Use: %s", a.CLI, nomesCLI(moldes))
	}
	partes, err := partir(molde)
	if err != nil {
		return "", fmt.Errorf("clis.json, %q: %w", a.CLI, err)
	}
	switch claude := ehClaude(partes[0]); {
	case claude && !reModelo.MatchString(a.Modelo):
		return "", fmt.Errorf("modelo %q não existe. Use haiku, sonnet, opus, fable, best, opusplan ou default (com [1m] no fim, se quiser), ou um id completo claude-...", a.Modelo)
	case claude && !slices.Contains(esforcos, a.Effort):
		return "", fmt.Errorf("effort %q não existe. Use %s", a.Effort, strings.Join(esforcos, ", "))
	case !reToken.MatchString(a.Modelo) || !reToken.MatchString(a.Effort):
		return "", fmt.Errorf("modelo %q ou effort %q inválido", a.Modelo, a.Effort)
	}
	et, err := c.e.etapaDaTask(c.m, t, a.Etapa)
	if err != nil {
		return "", err
	}
	abrir := n.abrirNoApp
	if c.a.Terminal == "wt" {
		if n.Abridor == nil {
			return "", errors.New("este servidor não tem abridor de terminal wt")
		}
		abrir = n.Abridor.Abrir
	}
	aj, v, err := n.abrirAgente(c.e, func() (RegAgente, error) {
		return c.e.reg.Delegar(t.ID, c.a.ID, RegNovoAgente{Slug: c.e.Slug, Terminal: c.a.Terminal, CLI: a.CLI, Modelo: a.Modelo, Effort: a.Effort})
	})
	if err != nil {
		return "", err
	}
	var cmd Comando
	ab := n.aberturaDe(c.e, c.m, aj, filepath.Join(c.e.dirTask(c.m, t), aj.Codigo()))
	if et.ID != t.EtapaID { // só com a delegação aceita: recusada, a task fica onde estava
		err = c.e.reg.LigarTask(t.ID, et.ID)
	}
	if err == nil {
		err = gravarTask(c.e.dirTask(c.m, t), a.Task)
	}
	n.atualizarMissao(c.e, c.m.ID)
	if err == nil {
		cmd, err = n.comandoAjudante(c.e, t, ab, partes, "")
	}
	if err != nil {
		n.falhou(c.e, aj.ID, v, "nao_abriu")
		return "", err
	}
	n.fundo(func() {
		if err := abrir(cmd, ab); err != nil {
			n.evento(c.e.Caminho, map[string]any{"ev": "agente", "acao": "nao_abriu", "agente": aj.SessaoNome, "task": t.Codigo, "erro": err.Error()})
			n.falhou(c.e, aj.ID, v, "nao_abriu")
		}
	})
	return fmt.Sprintf("%s abrindo para %s (%s/%s/%s). O aviso da entrega chega sozinho: não fique consultando.",
		aj.Codigo(), t.Codigo, a.CLI, a.Modelo, a.Effort), nil
}

// reabrirAjudante continua a conversa de um ajudante encerrado, no app: mesmo agente, modelo e effort, sem pergunta
// inicial e sem tocar no task.md. Tudo é conferido antes de o registro mudar, porque reabrir mexe também na task.
func (n *Nucleo) reabrirAjudante(e *espaco, id int64) (RegAgente, error) {
	aj, err := e.reg.Agente(id)
	if err != nil {
		return aj, err
	}
	m, err := e.reg.Missao(aj.MissaoID)
	if err != nil {
		return aj, err
	}
	as, err := e.reg.Agentes(m.ID)
	if err != nil {
		return aj, err
	}
	switch atual := orqAtual(as); {
	case aj.Papel == "orquestrador" && aj.ID != atual.ID:
		return aj, recusado("%s é um orquestrador anterior da M%d e não reabre; o atual é o %s", aj.Codigo(), m.Num, atual.Codigo())
	case aj.Papel == "orquestrador":
		return aj, recusado("%s é o orquestrador da M%d: reabra a missão, não o ajudante", aj.Codigo(), m.Num)
	case aj.Estado != "encerrado" && aj.Estado != "falhou":
		return aj, recusado("%s já está aberto", aj.Codigo())
	}
	if i := slices.IndexFunc(as, func(x RegAgente) bool {
		return x.TaskID == aj.TaskID && (x.Estado == "vivo" || x.Estado == "abrindo")
	}); i >= 0 {
		return aj, recusado("a task está com o %s", as[i].Codigo())
	}
	t, err := e.reg.Task(aj.TaskID)
	if err != nil {
		return aj, err
	}
	moldes, err := lerCLIs(e.dir)
	if err != nil {
		return aj, err
	}
	partes, err := partir(moldes[aj.CLI])
	if err != nil || !ehClaude(partes[0]) {
		return aj, recusado("%s usa a CLI %q, e só o claude volta a uma conversa", aj.Codigo(), aj.CLI)
	}
	retomar, err := e.sessaoParaRetomar(aj)
	if errors.Is(err, sql.ErrNoRows) {
		return aj, recusado("%s não tem conversa gravada para continuar", aj.Codigo())
	} else if err != nil {
		return aj, err
	}
	if err := n.semApp(); err != nil {
		return aj, err
	}
	aj, v, err := n.abrirAgente(e, func() (RegAgente, error) { return e.reg.Reabrir(id, "app") })
	if err != nil {
		return aj, err
	}
	ab := n.aberturaDe(e, m, aj, filepath.Join(e.dirTask(m, t), aj.Codigo()))
	cmd, err := n.comandoAjudante(e, t, ab, partes, retomar)
	if err == nil {
		err = n.abrirNoApp(cmd, ab)
	}
	if err != nil {
		n.falhou(e, id, v, "nao_abriu")
	}
	return aj, err
}

// gravarTask grava o task.md; o anterior vira task-<n>.md.
func gravarTask(dirT, texto string) error {
	if err := os.MkdirAll(dirT, 0o755); err != nil {
		return err
	}
	arq := filepath.Join(dirT, "task.md")
	if _, err := os.Stat(arq); err == nil {
		velho := ""
		for i := 1; ; i++ {
			velho = filepath.Join(dirT, fmt.Sprintf("task-%d.md", i))
			if _, err := os.Stat(velho); errors.Is(err, os.ErrNotExist) {
				break
			}
		}
		if err := os.Rename(arq, velho); err != nil {
			return err
		}
	}
	return os.WriteFile(arq, []byte(texto), 0o644)
}

// comandoAjudante grava o settings.json e monta o comando pelo molde do clis.json. retomar = session_id a continuar; aí
// o molde vai sem a pergunta inicial.
func (n *Nucleo) comandoAjudante(e *espaco, t RegTask, ab Abertura, partes []string, retomar string) (Comando, error) {
	aj := ab.Agente
	if err := os.MkdirAll(ab.Dir, 0o755); err != nil {
		return Comando{}, err
	}
	// sem aspas duplas: o PowerShell 5 as perde ao passar o argumento a um programa
	prompt := fmt.Sprintf("Voce e o %s, ajudante da missao M%d no compasso (task %s). "+chamadaInicial+" do MCP %s e siga o que ela devolver. "+
		"Ao terminar, chame c-deliver.", aj.Codigo(), ab.Missao, t.Codigo, n.nomeMCP())
	troca := strings.NewReplacer("worker-{id}", aj.SessaoNome, "{sessao}", aj.SessaoNome, "{modelo}", aj.Modelo, "{effort}", aj.Effort,
		"{id}", t.Codigo, "{prompt}", prompt)
	var args []string
	for _, p := range partes {
		if retomar == "" || !strings.Contains(p, "{prompt}") {
			args = append(args, troca.Replace(p))
		}
	}
	exe, args := args[0], args[1:]
	if ehClaude(exe) {
		opcoes, err := n.sessaoClaude(e, ab, retomar, false)
		if err != nil {
			return Comando{}, err
		}
		args = comBloqueio(append(opcoes, args...))
	}
	return n.comando(e, aj, exe, args), nil
}

func (n *Nucleo) aberturaDe(e *espaco, m RegMissao, a RegAgente, dir string) Abertura {
	return Abertura{Agente: a, WS: e.ID, Slug: e.Slug, Projeto: e.Caminho, Missao: m.Num, Dir: dir, URL: n.url()}
}

func (n *Nucleo) comando(e *espaco, a RegAgente, exe string, args []string) Comando {
	return Comando{Exe: exe, Args: args, Cwd: e.Caminho,
		Env: []string{"COMPASSO_URL=" + n.url(), "COMPASSO_WS=" + e.ID, "COMPASSO_AGENTE=" + strconv.FormatInt(a.ID, 10)}}
}

// sessaoClaude grava o settings.json (hooks) e a linha da sessão, e devolve as opções do claude. retomar = session_id a continuar.
func (n *Nucleo) sessaoClaude(e *espaco, ab Abertura, retomar string, calado bool) ([]string, error) {
	arq := filepath.Join(ab.Dir, "settings.json")
	if err := gravarJSON(arq, n.settings(e, ab.Agente, calado)); err != nil {
		return nil, err
	}
	s := RegSessao{AgenteID: ab.Agente.ID, SessionID: retomar, Origem: "resume"}
	opcao := "--resume"
	if retomar == "" {
		s.SessionID, s.Origem, opcao = uuid.NewString(), "startup", "--session-id"
	}
	// Transcricao vazia = o SessionStart ainda não chegou
	if err := e.reg.AbrirSessao(s); err != nil {
		return nil, err
	}
	return []string{opcao, s.SessionID, "--settings", arq}, nil
}

func (n *Nucleo) minhaTask(c chamador, a argsMinha) (string, error) {
	t, err := c.minha(a.ID)
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(filepath.Join(c.e.dirTask(c.m, t), "task.md"))
	if err != nil {
		return "", err
	}
	return c.cabecalho() + "\n\n" + fmt.Sprintf(`# Protocolo do ajudante (task %s)
- Faça o que a task pede, do jeito mais direto; decida sozinho os detalhes.
- Cuidado: não apague nem reescreva o que a task não pede; nada de git commit/push nem SVN de escrita; não mexa em .compasso\.
- Mexeu em código: rode o build e os testes que existirem.
- Só pare (estado blocked) se faltar dado ou decisão que só o dono tem; diga o que precisa.
- No fim: c-deliver(estado done|blocked|failed, resumo do que foi feito, detalhes). O compasso avisa o orquestrador; não mande SendMessage.
- Mudou arquivo? No c-deliver, preencha também arquivos, provas (cada coisa que rodou ou olhou, o que deu e se passou; a que falhou também entra) e nao_conferi (o que ficou sem conferir e por quê).
- Reaberto depois de entregar: converse com o dono e só chame c-deliver de novo se o resultado mudar.
- Não feche a janela: o orquestrador fecha.

`, t.Codigo) + string(b), nil
}

func (n *Nucleo) entregar(c chamador, a argsEntregar) (string, error) {
	if a.Estado != "done" && a.Estado != "blocked" && a.Estado != "failed" {
		return "", fmt.Errorf("estado %q: use done, blocked ou failed", a.Estado)
	}
	a.Resumo = strings.TrimSpace(a.Resumo)
	if a.Resumo == "" {
		return "", errors.New("resumo vazio")
	}
	t, err := c.minha(a.ID)
	if err != nil {
		return "", err
	}
	dir := filepath.Join(c.e.dirTask(c.m, t), c.a.Codigo())
	prova, err := pedirProva(dir, a.Estado, a.RegProva.limpa())
	if err != nil {
		return "", err
	}
	ent, err := c.e.reg.Entregar(c.a.ID, a.Estado, a.Resumo, prova)
	if err != nil {
		return "", err
	}
	md := fmt.Sprintf("# Resultado — %s\n## Status: %s\n## Resumo\n%s\n%s## Detalhes\n%s\n", t.Codigo, a.Estado, a.Resumo, secaoProva(ent.Prova), strings.TrimSpace(a.Detalhes))
	err = os.WriteFile(arqEntrega(c, t, ent.N), []byte(md), 0o644)
	n.evento(c.e.Caminho, map[string]any{"ev": "aviso", "task": t.Codigo, "estado": a.Estado, "agente": c.a.SessaoNome, "n": ent.N})
	n.publicar(Evento{Tipo: "entrega", WS: c.e.ID, Agente: c.a.ID})
	n.avisar(c.e, c.m.ID) // depois do arquivo, que o c-result vai ler
	n.fundo(func() { n.copiar(c.e, c.a) })
	if err != nil {
		return "", fmt.Errorf("a entrega %d ficou só com o resumo, o arquivo não foi gravado (chame c-deliver de novo): %w", ent.N, err)
	}
	return fmt.Sprintf("Entregue (%s). O orquestrador é avisado pelo compasso. Não feche a janela.", a.Estado), nil
}

func arqEntrega(c chamador, t RegTask, n int) string {
	return filepath.Join(c.e.dirTask(c.m, t), fmt.Sprintf("entrega-%d.md", n))
}

func (n *Nucleo) resultado(c chamador, a argsResultado) (string, error) {
	t, err := c.task(a.ID)
	if err != nil {
		return "", err
	}
	ent, err := c.e.reg.LerEntrega(t.ID, a.N, c.a.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("%s sem essa entrega: %s", t.Codigo, c.e.linhaTask(t))
	}
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(arqEntrega(c, t, ent.N))
	if err != nil {
		return fmt.Sprintf("# Resultado — %s\n## Status: %s\n## Resumo\n%s\n%s(arquivo da entrega ilegível: %v)\n", t.Codigo, ent.Estado, ent.Resumo, secaoProva(ent.Prova), err), nil
	}
	md := string(b)
	fim := corteResultado(md, cmp.Or(secaoProva(ent.Prova), ent.Resumo))
	if a.Completo || fim == len(md) {
		return md, nil
	}
	qual := ""
	if a.N != 0 {
		qual = fmt.Sprintf(", n: %d", a.N)
	}
	return fmt.Sprintf("%s\n\n[cortado: faltam %d de %d caracteres. Para ver tudo: c-result(%q%s, completo: true) ou o arquivo %s]\n",
		strings.TrimRight(md[:fim], "\r\n"), utf8.RuneCountInString(md[fim:]), utf8.RuneCountInString(md), t.Codigo, qual, arqEntrega(c, t, ent.N)), nil
}

// maxResultado (bytes): o quanto da entrega o c-result mostra sem completo; na M1 a mediana é 3,4 mil.
const maxResultado = 6000

// corteResultado diz até onde mostrar: no fim de uma linha quando há uma perto, sem partir caractere e nunca antes do
// fim de inteiro (a prova ou, sem ela, o resumo). Sobrando pouco, mostra tudo.
func corteResultado(md, inteiro string) int {
	fim := maxResultado
	if i := strings.Index(md, inteiro); i >= 0 {
		fim = max(fim, i+len(inteiro))
	}
	if len(md) <= fim+500 {
		return len(md)
	}
	if i := strings.LastIndexByte(md[:fim], '\n'); i >= fim-500 {
		return i
	}
	for !utf8.RuneStart(md[fim]) {
		fim--
	}
	return fim
}

func (n *Nucleo) fechar(c chamador, a argsID) (string, error) {
	t, err := c.task(a.ID)
	if err != nil {
		return "", err
	}
	// o atual é o último criado: um anterior que o dono reabriu e está de pé não é morto
	aj, err := c.e.reg.AjudanteDaTask(t.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("%s nunca foi delegada", t.Codigo)
	} else if err != nil {
		return "", err
	}
	aj, depois, err := n.pedirFechamento(c.e, aj.ID, false)
	if err != nil {
		return "", err
	}
	abertos, err := n.fecharAnteriores(c.e, t, aj.ID)
	if err != nil {
		return "", err
	}
	msg := fmt.Sprintf("fechando %s (task %s: %s).", aj.Codigo(), t.Codigo, t.Estado)
	if depois.Estado != "vivo" && aj.Estado != "abrindo" {
		msg = fmt.Sprintf("%s já estava encerrado; o painel dele sai do app (task %s: %s).", aj.Codigo(), t.Codigo, t.Estado)
	}
	for _, x := range abertos {
		msg += fmt.Sprintf(" %s segue aberto (reaberto pelo dono): não fechei.", x)
	}
	return msg, nil
}

// pedirFechamento fecha um agente: vivo tem a árvore morta, abrindo tem a abertura cancelada e o que já acabou só perde o
// painel. dono = o pedido veio da tela: muda só o texto do aviso. Devolve o agente como estava e como ficou.
func (n *Nucleo) pedirFechamento(e *espaco, id int64, dono bool) (antes, depois RegAgente, err error) {
	v := n.abertura(e, id)
	depois, err = n.mudar(e, id, v, func() (RegAgente, error) {
		var err error
		if antes, err = e.reg.Agente(id); err != nil {
			return antes, err
		}
		depois, err := e.reg.pedirFechar(id, dono)
		if err != nil {
			return depois, err
		}
		v.dono = v.dono || dono
		switch {
		case depois.Estado == "vivo":
		case antes.Estado == "abrindo": // virou falhou agora; um olá atrasado é morto
			n.acabouDeAbrir(e, depois, v)
		default: // já tinha acabado: o evento faz o app reler a árvore e tirar o painel
			n.publicar(Evento{Tipo: depois.Estado, WS: e.ID, Agente: id})
		}
		return depois, nil
	})
	if err == nil && depois.Estado == "vivo" {
		n.fundo(func() { n.matar(e, antes, v) })
	}
	return antes, depois, err
}

// fecharPeloDono é o botão de fechar do app: só o ajudante clicado, mesmo que não seja o atual da task.
func (n *Nucleo) fecharPeloDono(e *espaco, id int64) (RegAgente, error) {
	a, err := e.reg.Agente(id)
	if err != nil {
		return a, err
	}
	if a.Papel != "ajudante" {
		return a, recusado("%s é um orquestrador: por aqui só se fecha ajudante", a.Codigo())
	}
	_, a, err = n.pedirFechamento(e, id, true)
	return a, err
}

// fecharAnteriores pede o fechamento dos ajudantes já encerrados que o atual substituiu, para o app tirar os painéis.
// Devolve os que estão de pé, que ficam como estão.
func (n *Nucleo) fecharAnteriores(e *espaco, t RegTask, atual int64) (abertos []string, err error) {
	as, err := e.reg.Agentes(t.MissaoID)
	if err != nil {
		return nil, err
	}
	for _, x := range as {
		if x.TaskID != t.ID || x.ID == atual {
			continue
		}
		// o estado é relido com a trava: o dono pode reabri-lo agora, e PedirFechar derrubaria a abertura
		if _, err := n.mudar(e, x.ID, n.abertura(e, x.ID), func() (RegAgente, error) {
			a, err := e.reg.Agente(x.ID)
			if err != nil {
				return a, err
			}
			if a.Estado == "vivo" || a.Estado == "abrindo" {
				abertos = append(abertos, a.Codigo())
				return a, nil
			}
			if a, err = e.reg.PedirFechar(a.ID); err == nil {
				n.publicar(Evento{Tipo: a.Estado, WS: e.ID, Agente: a.ID})
			}
			return a, err
		}); err != nil {
			return abertos, err
		}
	}
	return abertos, nil
}

func (n *Nucleo) status(c chamador, a argsStatus) (string, error) {
	if a.Frente != "" && c.m.ID != 0 {
		txt, err := c.e.frenteInteira(c.m, a.Frente)
		return c.cabecalho() + "\n\n" + txt, err
	}
	missoes := []RegMissao{c.m}
	if a.Todas || c.a.ID == 0 {
		var err error
		if missoes, err = c.e.reg.Missoes(); err != nil {
			return "", err
		}
	}
	var b strings.Builder
	b.WriteString(c.cabecalho() + "\n")
	for _, m := range missoes {
		ts, err := c.e.reg.Tasks(m.ID)
		if err != nil {
			return "", err
		}
		linhas, feitas, abertos := c.e.tarefas(ts, a.Concluidas)
		tasks, porID := map[int64]string{}, map[int64]RegTask{}
		for _, t := range ts {
			tasks[t.ID], porID[t.ID] = " (task "+t.Codigo+")", t
		}
		as, err := c.e.reg.Agentes(m.ID)
		if err != nil {
			return "", err
		}
		var det strings.Builder
		esperando, parados := 0, 0
		for _, x := range as {
			if p := n.pendente(c.e, x); p.desde != "" {
				esperando++
				fmt.Fprintf(&det, "esperando o dono: %s%s há %s, na tela dele: %s\n", x.Codigo(), tasks[x.TaskID], idade(p.desde), umaLinha(p.pergunta, 200))
			}
			if motivo, desde := n.paradoAgora(c.e, x); motivo != "" && porID[x.TaskID].Estado == "delegada" {
				parados++
				fmt.Fprintf(&det, "parado sem entregar: %s%s há %s (%s)\n", x.Codigo(), tasks[x.TaskID], idade(desde), motivo)
			}
		}
		nao, err := c.e.reg.EntregasNaoLidas(m.ID)
		if err != nil {
			return "", err
		}
		for _, ent := range nao {
			if t, ok := porID[ent.TaskID]; ok {
				fmt.Fprintf(&det, "entrega não lida: %s nº %d (%s)\n", t.Codigo, ent.N, ent.Estado)
			}
		}
		abertas := len(ts) - feitas
		fmt.Fprintf(&b, "\nM%d %s — %d task(s): %d não concluída(s) · %d entrega(s) não lida(s) · %d esperando o dono · %d parado(s) · %d concluída(s)",
			m.Num, m.Nome, len(ts), abertas, len(nao), esperando, parados, feitas)
		if feitas > 0 && !a.Concluidas {
			b.WriteString(" (c-status com concluidas: true lista)")
		}
		frentes, err := c.e.resumoFrentes(m)
		if err != nil {
			return "", err
		}
		b.WriteString("\n" + frentes)
		for _, l := range linhas {
			b.WriteString(l + "\n")
		}
		if len(abertos) > 0 {
			b.WriteString("concluídas com ajudante aberto: " + strings.Join(abertos, ", ") + "\n")
		}
		b.WriteString(det.String())
	}
	return b.String(), nil
}

// tarefas: as linhas das tasks, sem as concluídas (done) a não ser que peçam; quantas são e, das que ficaram de fora,
// quais ainda têm o ajudante aberto (falta o c-close).
func (e *espaco) tarefas(ts []RegTask, concluidas bool) (linhas []string, feitas int, abertos []string) {
	for _, t := range ts {
		if t.Estado == "done" {
			feitas++
			if !concluidas {
				if a, err := e.ajudante(t); err == nil && (a.Estado == "vivo" || a.Estado == "abrindo") {
					x := a.Codigo() + " (task " + t.Codigo
					if e.reaberto(a) {
						x += ", reaberto"
					}
					abertos = append(abertos, x+")")
				}
				continue
			}
		}
		linhas = append(linhas, e.linhaTask(t))
	}
	return linhas, feitas, abertos
}

// ajudante da task: o que está de pé (pode ser um antigo, reaberto) ou o último. sql.ErrNoRows = nunca foi delegada.
func (e *espaco) ajudante(t RegTask) (RegAgente, error) {
	as, err := e.reg.Agentes(t.MissaoID)
	if err != nil {
		return RegAgente{}, err
	}
	for _, a := range as {
		if a.TaskID == t.ID && (a.Estado == "vivo" || a.Estado == "abrindo") {
			return a, nil
		}
	}
	return e.reg.AjudanteDaTask(t.ID)
}

func (e *espaco) linhaTask(t RegTask) string {
	s := t.Codigo + " | " + t.Estado
	if t.Motivo != "" {
		s += " (" + t.Motivo + ")"
	}
	if a, err := e.ajudante(t); err == nil {
		s += fmt.Sprintf(" | %s %s/%s/%s %s", a.Codigo(), a.CLI, a.Modelo, a.Effort, a.Estado)
		if e.reaberto(a) {
			s += " (reaberto)"
		}
		switch a.Estado {
		case "vivo":
			s += " há " + idade(a.VivoEm) + e.semSessao(a)
		case "abrindo":
			s += " há " + idade(a.CriadoEm)
		}
	}
	nome := t.Nome
	if nome == "" {
		nome = strings.Join(strings.Fields(t.Pedido), " ")
	}
	return s + " | " + nome
}

// semSessao avisa do terminal aberto em que nenhuma sessão do Claude Code está de pé.
func (e *espaco) semSessao(a RegAgente) string {
	ss, err := e.reg.Sessoes(a.ID)
	if vivo, _ := time.Parse(time.RFC3339, a.VivoEm); err != nil || len(ss) == 0 || time.Since(vivo) < time.Minute {
		return ""
	}
	if slices.ContainsFunc(ss, func(s RegSessao) bool { return s.Transcricao != "" && s.FechadaEm == "" }) {
		return ""
	}
	return ", sem sessão do Claude"
}

func idade(ts string) string {
	t, err := time.Parse(time.RFC3339, ts)
	if err != nil {
		return "?"
	}
	switch d := time.Since(t); {
	case d < time.Minute:
		return fmt.Sprintf("%d s", int(d.Seconds()))
	case d < 2*time.Hour:
		return fmt.Sprintf("%d min", int(d.Minutes()))
	default:
		return fmt.Sprintf("%d h", int(d.Hours()))
	}
}

var reAlvo = regexp.MustCompile(`^([MOA]?)([0-9]+)$`)

// renomear muda só o nome legível. O e A são contados por missão: valem na missão m.
func (n *Nucleo) renomear(e *espaco, m RegMissao, a argsRenomear) (string, error) {
	nome := strings.Join(strings.Fields(a.Nome), " ")
	if nome == "" || len([]rune(nome)) > 80 {
		return "", errors.New("nome vazio ou com mais de 80 letras")
	}
	alvo := reAlvo.FindStringSubmatch(strings.ToUpper(strings.TrimSpace(a.Alvo)))
	if alvo == nil {
		return "", fmt.Errorf("alvo %q: use M1, O2, A3 ou o número da task (005)", a.Alvo)
	}
	num, _ := strconv.Atoi(alvo[2])
	novo := ""
	switch alvo[1] {
	case "M":
		e.nomes.Lock()
		defer e.nomes.Unlock()
		ms, err := e.reg.Missoes()
		if err != nil {
			return "", err
		}
		for _, x := range ms {
			if x.Num == num {
				if err := e.renomearMissao(x, ms, nome); err != nil {
					return "", err
				}
				m = x
				novo = fmt.Sprintf("%s · M%d %s", e.Nome, num, nome)
			}
		}
	case "":
		ts, err := e.reg.Tasks(0)
		if err != nil {
			return "", err
		}
		for _, x := range ts {
			if x.Num == num {
				if err := e.reg.RenomearTask(x.ID, nome); err != nil {
					return "", err
				}
				m.ID = x.MissaoID
				novo = x.Codigo + " · " + nome
			}
		}
	default:
		if m.ID == 0 {
			return "", fmt.Errorf("diga a missão de %s", a.Alvo)
		}
		as, err := e.reg.Agentes(m.ID)
		if err != nil {
			return "", err
		}
		for _, x := range as {
			if x.Codigo() == alvo[0] {
				if err := e.reg.RenomearAgente(x.ID, nome); err != nil {
					return "", err
				}
				if novo, err = e.reg.NomeLegivel(e.Nome, x.ID); err != nil {
					return "", err
				}
			}
		}
	}
	if novo == "" {
		return "", fmt.Errorf("%s não existe", a.Alvo)
	}
	n.atualizarMissao(e, m.ID)
	n.publicar(Evento{Tipo: "renomeado", WS: e.ID})
	return novo, nil
}

// avisos: as mensagens pendentes do orquestrador, já marcadas como entregues.
func (e *espaco) avisos(agente int64, via string) (string, error) {
	ms, err := e.reg.EntregarMensagens(agente, via)
	var b strings.Builder
	for _, m := range ms {
		b.WriteString("⚠ " + m.Texto)
		if t, err := e.reg.Task(m.TaskID); err == nil && m.Tipo == "entrega" {
			fmt.Fprintf(&b, "\n  → leia com c-result(%q)", t.Codigo)
		}
		b.WriteString("\n")
	}
	return b.String(), err
}

// ---------- servidor MCP ----------

// servidorMCP: um só para todos os projetos e sessões; quem chama vem nos headers de cada pedido.
func (n *Nucleo) servidorMCP(padrao string) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: n.nomeMCP(), Version: "2"}, nil)
	ferramenta(n, s, padrao, "c-prepare-task", "orquestrador", "Orquestrador: cria a task e devolve o id e o modelo de task.md para você escrever.", n.preparar)
	ferramenta(n, s, padrao, "c-delegate", "orquestrador", "Orquestrador: grava o task.md e abre um ajudante novo para a task; volta na hora e o aviso da entrega chega sozinho.", n.delegar)
	ferramenta(n, s, padrao, "c-my-task", "ajudante", "Ajudante: devolve a sua task e o protocolo curto.", n.minhaTask)
	ferramenta(n, s, padrao, "c-deliver", "ajudante", "Ajudante: entrega a task, com a prova se mudou arquivo; o compasso avisa o orquestrador.", n.entregar)
	ferramenta(n, s, padrao, "c-plan", "orquestrador", "Orquestrador: cria ou muda uma frente (um assunto do dono), com as etapas e o texto do plano.", n.planejar)
	ferramenta(n, s, padrao, "c-step", "orquestrador", "Orquestrador: dá uma etapa como feita, cancela ou reabre.", n.passo)
	ferramenta(n, s, padrao, "c-result", "orquestrador", "Orquestrador: lê a entrega da task e a prova; a longa vem cortada.", n.resultado)
	ferramenta(n, s, padrao, "c-close", "orquestrador", "Orquestrador: fecha o ajudante da task (mata a árvore do processo).", n.fechar)
	ferramenta(n, s, padrao, "c-status", "", "A missão agora: frentes, tasks não concluídas com o ajudante de cada uma, quem espera o dono, quem parou sem entregar, entregas não lidas e avisos.", n.status)
	ferramenta(n, s, padrao, "c-rename", "orquestrador", "Orquestrador: muda o nome legível de uma missão (M1), orquestrador (O2), ajudante (A3) ou task (005).",
		func(c chamador, a argsRenomear) (string, error) { return n.renomear(c.e, c.m, a) })
	return s
}

// ferramenta: ponto único da identidade, do log (evento "tool") e dos avisos no fim da resposta ao orquestrador.
func ferramenta[A any](n *Nucleo, s *mcp.Server, padrao, nome, papel, desc string, f func(chamador, A) (string, error)) {
	mcp.AddTool(s, &mcp.Tool{Name: nome, Description: desc},
		func(_ context.Context, req *mcp.CallToolRequest, a A) (*mcp.CallToolResult, any, error) {
			t0 := time.Now()
			var h http.Header
			if req.Extra != nil {
				h = req.Extra.Header
			}
			c, err := n.quem(h, padrao)
			if c.e == nil { // sem projeto não há onde registrar
				return nil, nil, err
			}
			txt := ""
			if err == nil {
				err = c.pode(papel)
			}
			if err == nil {
				txt, err = f(c, a)
			}
			args, id := argsParaLog(a)
			ev := map[string]any{"ev": "tool", "tool": nome, "ms": time.Since(t0).Milliseconds(), "ok": err == nil}
			if len(args) > 0 {
				ev["args"] = args
			}
			if c.a.ID != 0 {
				ev["agente"] = c.a.SessaoNome
				if t, e := c.task(id); c.a.TaskID == 0 && e == nil {
					id = t.Codigo
				} else if t, e := c.e.reg.Task(c.a.TaskID); e == nil {
					id = t.Codigo
				}
			}
			if id != "" {
				ev["task"] = id
			}
			if err != nil {
				ev["erro"] = err.Error()
			}
			n.evento(c.e.Caminho, ev)
			if err != nil {
				return nil, nil, err
			}
			if c.pode("orquestrador") == nil { // o encerrado não gasta os avisos do sucessor
				if av, e := c.e.avisos(c.a.ID, "resposta"); e == nil && av != "" {
					txt = strings.TrimRight(txt, "\n") + "\n\nAvisos do compasso:\n" + av
				}
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: txt}}}, nil, nil
		})
}

// ---------- moldes e arquivos ----------

// dirNucleo: a pasta do núcleo antigo, que a migração e o log ainda leem.
func dirNucleo(projeto string) string { return filepath.Join(projeto, ".nucleo") }

// lerCLIs lê o clis.json da pasta; sem o arquivo, grava o padrão (o dono edita para trocar o molde).
func lerCLIs(dir string) (map[string]string, error) {
	c := map[string]string{}
	caminho := filepath.Join(dir, "clis.json")
	err := lerJSON(caminho, &c)
	if errors.Is(err, os.ErrNotExist) {
		return cliPadrao, gravarJSON(caminho, cliPadrao)
	}
	if err != nil {
		return nil, fmt.Errorf("clis.json ilegível: %w", err)
	}
	return c, nil
}

// partir separa o molde em argumentos: espaço divide, aspas simples ou duplas juntam, barra invertida é literal.
// Um "&" na frente (a linha já foi PowerShell) sai.
func partir(linha string) ([]string, error) {
	var out []string
	var b strings.Builder
	var aspas rune
	tem := false
	for _, r := range linha + " " {
		switch {
		case aspas != 0 && r == aspas:
			aspas = 0
		case aspas != 0:
			b.WriteRune(r)
		case r == '\'' || r == '"':
			aspas, tem = r, true
		case r == ' ' || r == '\t':
			if tem {
				out = append(out, b.String())
			}
			b.Reset()
			tem = false
		default:
			b.WriteRune(r)
			tem = true
		}
	}
	if aspas != 0 {
		return nil, errors.New("aspas sem par no molde")
	}
	if len(out) > 0 && out[0] == "&" {
		out = out[1:]
	}
	if len(out) == 0 {
		return nil, errors.New("molde vazio")
	}
	return out, nil
}

func ehClaude(exe string) bool {
	nome := strings.ToLower(filepath.Base(exe))
	return strings.TrimSuffix(nome, filepath.Ext(nome)) == "claude"
}

// negadasClaude: o ajudante não commita nem dá push. A regra de deny vale mesmo com --dangerously-skip-permissions.
// shortcut: casa só o comando começando por "git commit|push" (git -C x push, sh -c "git push" passam); upgrade: hook PreToolUse.
const negadasClaude = "Bash(git commit),Bash(git commit *),Bash(git push),Bash(git push *)," +
	"PowerShell(git commit),PowerShell(git commit *),PowerShell(git push),PowerShell(git push *)"

// comBloqueio: no fim, depois do prompt (a opção aceita vários valores e engoliria o prompt se viesse antes).
func comBloqueio(args []string) []string { return append(args, "--disallowedTools", negadasClaude) }

func agora() string { return time.Now().Format(time.RFC3339) }

func lerJSON(caminho string, v any) error {
	b, err := os.ReadFile(caminho)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func gravarJSON(caminho string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(caminho), 0o755); err != nil {
		return err
	}
	tmp := caminho + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, caminho)
}

var semAcento = strings.NewReplacer("á", "a", "à", "a", "â", "a", "ã", "a", "é", "e", "ê", "e", "í", "i", "ó", "o", "ô", "o", "õ", "o", "ú", "u", "ü", "u", "ç", "c")

// slug: até 4 palavras (de 3 letras ou mais) do texto, sem acento, ligadas por hífen; vazio vira padrao.
func slug(texto, padrao string) string {
	var pal []string
	for _, p := range strings.FieldsFunc(semAcento.Replace(strings.ToLower(texto)), func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')
	}) {
		if len(pal) < 4 && len(p) > 2 {
			pal = append(pal, p)
		}
	}
	s := strings.Join(pal, "-")
	if len(s) > 40 {
		s = strings.TrimRight(s[:40], "-")
	}
	if s == "" {
		s = padrao
	}
	return s
}
