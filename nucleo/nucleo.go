package main

// Servidor da v2 (docs/arquitetura-v2.md, seções 5 e 6): o Nucleo, o que ele guarda e como sobe, readota os agentes e para.
// O estado mora no SQLite; em memória só ficam os handles dos processos, quem está esperando aviso e a conta de vivos,
// refeitos ao subir (Iniciar). Nada lento (abrir terminal, matar, copiar) roda numa ferramenta nem com trava na mão.

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

//go:embed modelo-task.md
var modeloTask string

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

// A ordem das travas. Quem segura uma só pega as que estão à direita dela:
//
//	e.times → travaFila → e.transicao → a guarda da abertura → trava
//	travaFila, e.transicao, e.nomes ou e.perguntas → e.missaoMD → trava
//	e.parados.mu → trava
//	mem.uso (só com Try) → mem.trava → mem.copiando
//
// As que fecham qualquer linha, porque com elas na mão não se pega outra além da do log: travaConfig, travaAssinantes, muMCP,
// muPlugin, travaTabela, travaWorkflow, travaTimes, tetoFila.mu, navegador.mu, a da Vida, a do medidor e a de cada processo. Por isso n.config() e n.publicar() não
// prendem ninguém, seja qual for a trava na mão. Mesmo assim, com a trava não se lê nem grava nada, nem o config.json: ela
// para o servidor inteiro. A travaConfig só cobre o config.json e a pasta das contas, que são deste computador: quem precisa de um banco
// de projeto para mudar a configuração olha antes de pegá-la (tirarConta).
//
// A gravarAtomico e a lerArquivo podem esperar 2 s por um arquivo preso, e seguram quem quer a mesma trava: config.json (travaConfig), task.md
// e escolha.json de quem entra na fila ou sai dela para abrir (travaFila), acesso.json de quem abre de novo (e.transicao e guarda), dialogos.json
// (guarda), limite.json (e.parados.mu), teto-claude.json (travaFila e tetoFila.mu), a tabela, os workflows e os times. O missao.md, regravado a cada mudança, não espera
// (gravarUmaVez).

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
	Tolerancia  time.Duration // 0: o das Configurações (parado_aviso_min); o teste troca
	Leitura     time.Duration // de quanto em quanto tempo mede o computador e confere a fila de ajudantes
	// quanto a abertura de um agente espera a memória abrir (a primeira de todas levou até 4 s); depois disso ele abre sem ela
	EsperaMemoria time.Duration

	global   *RegistroGlobal
	mem      *memoria // o ai-memory do compasso; o Iniciar o cria
	servID   int64
	vida     *Vida
	ctx      context.Context // acaba no Soltar
	cancelar context.CancelFunc
	fila     trabalhoFundo // trabalho de fundo; o Parar espera

	travaConfig   sync.Mutex // ler e gravar o config.json: um de cada vez
	configAvisado string     // o último problema do config.json que foi para o log
	configBoa     *Config    // a última que deu para ler; nil = nenhuma desde que o servidor subiu
	logins        sync.Map   // id da conta -> quando o programa disse que ela está com login (contas_escolha.go)
	levando       sync.Mutex // uma leva por vez (contas_levar.go)
	levadas       sync.Map   // id da conta -> quando se levou por último: a lista de skills e MCPs de antes não vale
	tirando       sync.Map   // id da conta que está sendo tirada: nada abre nela enquanto se olha quem está aberto (tirarConta)

	// LerModelos pergunta os modelos ao programa da IA ou, no Claude, confere um id (o teste troca)
	LerModelos   func(ctx context.Context, ia, id string) (leituraModelos, error)
	lendoModelos map[string]*sync.Mutex // por IA: um programa por vez
	// InstrucoesCodex lê as instruções que a pessoa já tem no Codex (o teste troca)
	InstrucoesCodex func(ctx context.Context, envDaConta []string, projeto string) (string, error)

	// Medir: a leitura de memória e processador (o teste troca). O laço guarda as leituras no medidor.
	Medir   func() (Amostra, error)
	medidor medidor

	// LerMCPs: os MCPs que o Claude abriria numa pasta (mcps.go); o teste troca, para não ver os do computador
	LerMCPs func(casa, pastaConfig, projeto, pasta string) ([]mcpAchado, error)

	// LerExtras pergunta ao Claude as skills, os agents e os plugins de uma pasta, na conta do ambiente (extras_claude.go); o teste troca
	LerExtras   func(ctx context.Context, daConta []string, pasta string, ajustes map[string]any) doClaude
	travaExtras sync.Mutex             // uma leitura por vez
	fatos       map[string]fatosExtras // com a travaExtras: por chaveFatos

	travaFila sync.Mutex // decidir e gravar quem entra e quem sai da fila de ajudantes
	erroFila  string     // com a travaFila: o último erro da conferência que foi para o log
	tetoFila  tetoNaFila // os limites do Claude e do Codex na fila (fila_teto_ligar.go)

	VerPasta   func(string) string // por que a pasta de um projeto não serve (projetos.go); o teste troca
	PrazoPasta time.Duration       // quanto a lista de projetos e a subida esperam por uma pasta: a de rede pode estar fora do ar
	PrazoDono  time.Duration       // quanto espera quem o dono pediu para abrir ou conferir: menos que os 15 s da tela

	decisor decisor // quem escolhe a linha da tabela ao delegar (decisor.go); o teste troca os endereços e os prazos
	voz     voz     // quem transcreve o que o dono fala (voz.go); o teste troca os endereços e o prazo

	navegador navegadorDosAgentes // quem do app atende as c-browser-*, e quem espera a resposta (navegador.go)

	OlhaUso time.Duration // de quanto em quanto tempo vê se está na hora de ler o limite de alguma IA
	uso     usoLigado

	// Depois: o relógio dos prazos do olá e do parado (o teste troca); devolve a função que desarma.
	Depois func(d time.Duration, f func()) (parar func())

	travaAssinantes sync.Mutex
	assinantes      map[chan Evento]struct{}

	trava       sync.Mutex // só em volta do que está abaixo, nunca de I/O
	resumoChave string     // o da chave do servidor (chave.go)
	parado      bool
	abertos     map[string]*abrindoEspaco // caminho em minúsculas
	porID       map[string]*espaco
	processos   map[string]*processo       // chave do agente
	copias      map[string]*sync.Mutex     // chave do agente
	esperas     map[string]*espera         // chave do agente
	vendoApp    int                        // conexões abertas no /api/eventos
	aberturas   map[string]*aberturaAgente // chave do agente: a atual
	nAberturas  int
	presas      map[string]chan struct{} // chavePasta: passou do prazo e ainda não respondeu; o canal fecha quando responder
}

func NovoNucleo() *Nucleo {
	casa, _ := os.UserHomeDir()
	exe, _ := os.Executable()
	ctx, cancelar := context.WithCancel(context.Background())
	n := &Nucleo{Canal: "dev", Casa: casa, Porta: 7778, Exe: exe, Modo: "wt",
		Prazo: time.Minute, EsperaAviso: 10 * time.Minute, Ociosa: 30 * time.Second, Leitura: leituraCada,
		EsperaMemoria: 8 * time.Second, OlhaUso: 5 * time.Second,
		VerPasta: motivoDaPasta, PrazoPasta: time.Second, PrazoDono: 5 * time.Second, presas: map[string]chan struct{}{},
		ctx: ctx, cancelar: cancelar, Medir: lerWindows, LerMCPs: mcpsDoClaude, decisor: decisorPadrao(), voz: vozPadrao(),
		Depois: func(d time.Duration, f func()) func() {
			t := time.AfterFunc(d, f)
			return func() { t.Stop() }
		},
		abertos: map[string]*abrindoEspaco{}, porID: map[string]*espaco{}, processos: map[string]*processo{},
		aberturas: map[string]*aberturaAgente{}, copias: map[string]*sync.Mutex{}, esperas: map[string]*espera{}, assinantes: map[chan Evento]struct{}{}}
	n.LerExtras, n.fatos = lerExtrasDoClaude, map[string]fatosExtras{}
	n.uso = n.novoUso()
	n.tetoFila = tetoNaFila{guardada: map[string]leituraGuardada{}, leu: map[string]bool{}, codex: map[string][]JanelaUso{}, exames: map[pedidoExame]exameCodex{}, andando: map[pedidoExame]bool{}, aoAbrir: map[string]JanelaUso{}}
	n.LerModelos, n.InstrucoesCodex = n.lerModelosDoPrograma, lerInstrucoesCodex
	n.lendoModelos = map[string]*sync.Mutex{}
	for _, ia := range iasConhecidas {
		n.lendoModelos[ia] = &sync.Mutex{}
	}
	return n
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

// evento grava no log do projeto. O do dev fica em outra pasta (dirLog, em log.go), e a linha também diz o canal.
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

// ---------- subir e parar ----------

// Iniciar abre o banco global, registra este servidor, readota os agentes vivos dos projetos usados nos últimos 30 dias e
// começa a conta de vivos. sair é chamado uma vez, quando não há agente vivo há Ociosa.
//
// Para sair, nesta ordem: http.Server.Shutdown com prazo (com o Soltar em RegisterOnShutdown), Close (o listen do MCP
// nunca acaba sozinho) e Parar(motivo).
func (n *Nucleo) Iniciar(sair func()) error {
	casa := n.dados(n.Casa)
	g, err := abrirRegistroGlobal(filepath.Join(casa, "compasso.db"))
	if err != nil {
		return err
	}
	if n.mem == nil {
		n.mem = n.novaMemoria()
	}
	if n.resumoChave == "" { // o "serve" já a trocou antes de ouvir a porta (ouvir), e o app já pode ter lido
		if err := n.trocarChave(); err != nil {
			return errors.Join(err, g.Fechar())
		}
	}
	n.global, n.vida = g, NovaVida(n.Ociosa, sair)
	velhos, err := g.ServidoresAbertos()
	if err != nil {
		return err
	}
	for _, s := range velhos {
		if inicioProc(s.PID) != uint64(s.InicioProc) {
			_ = g.EncerrarServidor(s.ID, "sumiu")
		}
	}
	versao := ""
	if st, err := os.Stat(n.Exe); err == nil {
		versao = st.ModTime().UTC().Format(time.RFC3339)
	}
	if n.servID, err = g.RegistrarServidor(RegServidor{PID: os.Getpid(), InicioProc: int64(inicioProc(os.Getpid())), Porta: n.Porta,
		Exe: n.Exe, Versao: versao, Modo: n.Modo}); err != nil {
		return err
	}
	n.evento(n.Casa, map[string]any{"ev": "servidor", "acao": "inicio", "pid": os.Getpid(), "porta": n.Porta, "versao": n.Exe + " " + versao})
	if err := n.juntarRepetidos(); err != nil {
		return err
	}
	usados, err := g.Workspaces(time.Now().AddDate(0, 0, -30))
	if err != nil {
		return err
	}
	n.readotarProjetos(usados)
	n.vida.Sair("") // ninguém readotado: o prazo já conta
	n.acertarMemoria()
	n.recarregou()
	n.comecarMedida()
	n.comecarUso()
	return nil
}

// Soltar libera os pedidos longos (aguardar e eventos), que senão prenderiam o Shutdown até o prazo.
func (n *Nucleo) Soltar() { n.cancelar() }

// Parar solta os processos sem matar ninguém, espera o trabalho de fundo e fecha os bancos. motivo é o da tabela
// servidor: ocioso, app, recarga ou erro.
func (n *Nucleo) Parar(motivo string) {
	n.Soltar()
	n.trava.Lock()
	if n.parado {
		n.trava.Unlock()
		return
	}
	n.parado = true
	if _, ok := recarregando.LoadAndDelete(n); ok {
		motivo = "recarga" // o serve não sabe por que o sair foi chamado
	}
	ps, es := n.processos, n.porID
	n.processos, n.porID, n.abertos = map[string]*processo{}, map[string]*espaco{}, map[string]*abrindoEspaco{}
	n.trava.Unlock()
	for _, p := range ps {
		p.soltar()
	}
	n.uso.leitor.Parar()
	pronto := make(chan struct{})
	go func() { n.fila.Wait(); close(pronto) }()
	select {
	case <-pronto:
	case <-time.After(5 * time.Second): // um terminal que não abre não segura a saída
	}
	if n.mem != nil {
		n.mem.Parar(motivo == "recarga") // depois dos avisos de fim de sessão, que são trabalho de fundo
	}
	for _, e := range es {
		_ = e.reg.Fechar()
	}
	if n.global != nil {
		_ = n.global.EncerrarServidor(n.servID, motivo)
		n.evento(n.Casa, map[string]any{"ev": "servidor", "acao": "fim", "pid": os.Getpid(), "motivo": motivo})
		_ = n.global.Fechar()
	}
}

// reconciliar: cada agente vivo no registro é readotado pelo pid e pela hora de criação, ou dado como sumido.
func (n *Nucleo) reconciliar(e *espaco) error {
	vivos, err := e.reg.AgentesVivos()
	if err != nil {
		return err
	}
	for _, a := range vivos {
		if a.NaFila() { // não tem processo nem prazo: fica para depois de se saber quem está de pé
			continue
		}
		if a.Estado == estadoAbrindo { // o pedido de abrir pode ainda chegar ao olá: o prazo recomeça
			n.recuperar(e, a, n.nasceu(e, a, time.Time{}))
			continue
		}
		v := n.abertura(e, a.ID)
		if a.sumiu() { // com alguém segurando o handle, o procAdotar ainda aceitaria o morto
			n.fim(e, a.ID, v, "sumiu", nil)
			continue
		}
		h, err := procAdotar(a.PID, uint64(a.InicioProc), time.Time{}, func(codigo int) {
			n.fundo(func() { n.fim(e, a.ID, v, "saiu", &codigo) })
		})
		if err != nil {
			n.fim(e, a.ID, v, "sumiu", nil)
			continue
		}
		n.vida.Entrar(v.chave)
		p := &processo{h: h}
		n.guardar(e.chave(a.ID), p)
		if err := p.porNoJob(); err != nil {
			n.eventoAgente(e, a, "job", err)
		}
		n.recuperar(e, a, v)
		if a.FecharEm != "" { // o servidor caiu entre gravar o c-close e matar
			n.fundo(func() { n.matar(e, a, v) })
		}
	}
	if err := n.reconciliarFila(e); err != nil {
		return err
	}
	semCopia, err := e.reg.SessoesSemCopia()
	if err != nil {
		return err
	}
	for _, s := range semCopia {
		a, err := e.reg.Agente(s.AgenteID)
		if err != nil {
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "copiar", "id": s.AgenteID, "erro": err.Error()})
			continue
		}
		n.fundo(func() { n.copiar(e, a) })
	}
	return nil
}
