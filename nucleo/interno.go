package main

// Ciclo de vida dos agentes e API HTTP interna (docs/arquitetura-v2.md, 5 e 6.3): olá, hooks de sessão, aguardar, fim do
// processo, reconciliação, /api/* do lançador e do app, e o lado cliente do "nucleo hook" e do "nucleo aguardar".

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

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
	usados, err := g.Workspaces(time.Now().AddDate(0, 0, -30))
	if err != nil {
		return err
	}
	for _, w := range usados {
		if _, err := os.Stat(filepath.Join(n.dados(w.Caminho), "compasso.db")); err != nil {
			continue
		}
		// sem AbrirWorkspace: reconciliar não conta como uso
		if _, err := n.abrirEspaco(w.Caminho, func(*Registro) (RegWorkspace, error) { return w, nil }); err != nil {
			n.evento(n.Casa, map[string]any{"ev": "servidor", "acao": "reconciliar", "projeto": w.Caminho, "erro": err.Error()})
		}
	}
	n.vida.Sair("") // ninguém readotado: o prazo já conta
	n.recarregou()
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
	pronto := make(chan struct{})
	go func() { n.fila.Wait(); close(pronto) }()
	select {
	case <-pronto:
	case <-time.After(5 * time.Second): // um terminal que não abre não segura a saída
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
		if a.Estado == "abrindo" { // o pedido de abrir pode ainda chegar ao olá: o prazo recomeça
			n.nasceu(e, a, time.Time{})
			continue
		}
		v := n.abertura(e, a.ID)
		h, err := procAdotar(a.PID, uint64(a.InicioProc), time.Time{}, func(codigo int) {
			n.fundo(func() { n.fim(e, a.ID, v, "saiu", &codigo) })
		})
		if err != nil {
			n.fim(e, a.ID, v, "sumiu", nil)
			continue
		}
		n.vida.Entrar(v.chave)
		n.guardar(e.chave(a.ID), &processo{h: h})
	}
	semCopia, err := e.reg.SessoesSemCopia()
	if err != nil {
		return err
	}
	for _, s := range semCopia {
		if a, err := e.reg.Agente(s.AgenteID); err == nil {
			n.fundo(func() { n.copiar(e, a) })
		}
	}
	return nil
}

// ---------- processo do agente ----------

// processo: o handle da âncora e, no ajudante, um job só dele.
type processo struct {
	h   *procHandle
	mu  sync.Mutex
	job syscall.Handle
}

func (p *processo) soltar() {
	p.h.Fechar()
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.job != 0 {
		syscall.CloseHandle(p.job)
		p.job = 0
	}
}

var pTerminarJob = kernel32.NewProc("TerminateJobObject")

// terminarJob mata o que está no job do ajudante; sem job não faz nada.
func (p *processo) terminarJob() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.job != 0 {
		pTerminarJob.Call(uintptr(p.job), 1)
	}
}

// jobAgente põe a âncora do ajudante num job próprio, para o c-close pegar também o neto cujo pai já saiu (o Matar anda
// pelo pid do pai e não o acha). Não usa o Job do job.go porque os limites são outros:
//   - sem KILL_ON_JOB_CLOSE: o servidor que cai ou recarrega não pode levar os agentes junto;
//   - com BREAKAWAY_OK: o "nucleo subir" chamado de dentro de um ajudante tira o servidor do job, e o c-close não o mata.
//
// shortcut: o job não tem nome, então o servidor seguinte não o reabre, e depois de um reinício vale só o Matar. Se fizer
// falta, dar nome ao job e duplicar o handle para dentro da âncora.
func jobAgente(pid int) (syscall.Handle, error) {
	r, _, err := pCriarJob.Call(0, 0)
	if r == 0 {
		return 0, fmt.Errorf("CreateJobObject: %w", err)
	}
	j := syscall.Handle(r)
	info := limitesJob{Flags: 0x800} // JOB_OBJECT_LIMIT_BREAKAWAY_OK
	const classe = 9                 // JobObjectExtendedLimitInformation
	if ok, _, err := pLimitarJob.Call(r, classe, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info)); ok == 0 {
		syscall.CloseHandle(j)
		return 0, fmt.Errorf("SetInformationJobObject: %w", err)
	}
	if err := (&Job{j}).Por(pid); err != nil {
		syscall.CloseHandle(j)
		return 0, err
	}
	return j, nil
}

// guardar: false = o agente já tem processo (olá repetido).
func (n *Nucleo) guardar(k string, p *processo) bool {
	n.trava.Lock()
	defer n.trava.Unlock()
	if n.parado || n.processos[k] != nil {
		return false
	}
	n.processos[k] = p
	return true
}

func (n *Nucleo) tirar(k string) *processo {
	n.trava.Lock()
	defer n.trava.Unlock()
	p := n.processos[k]
	delete(n.processos, k)
	return p
}

// aberturaAgente: uma vez que o agente foi aberto. Reabrir usa a mesma linha do registro; o que sobrou da abertura
// anterior (o prazo do olá, o fim do processo) só vale enquanto a abertura dele for a atual.
type aberturaAgente struct {
	chave string    // na conta de vivos
	em    time.Time // zero = de antes deste servidor
	// com e.transicao na mão: o dono pediu pela tela o fim desta abertura. Só em memória: se o servidor reiniciar antes
	// do fim do processo, o aviso sai sem dizer que foi ele.
	dono bool
	// com a trava na mão: marca vai na URL dos hooks desta abertura ("" = de antes deste servidor); pend é o diálogo aberto
	marca    string
	pend     pendencia
	par      parada
	conversa turnoConversa
}

// Quem ainda abre tem chave própria: o prazo que vence junto com o olá não desconta o agente vivo.
func (v *aberturaAgente) abrindo() string { return v.chave + "|abrindo" }

// abertura devolve a atual do agente.
func (n *Nucleo) abertura(e *espaco, id int64) *aberturaAgente {
	n.trava.Lock()
	defer n.trava.Unlock()
	if v := n.aberturas[e.chave(id)]; v != nil {
		return v
	}
	return n.novaAbertura(e, id, time.Time{})
}

// novaAbertura: com a trava na mão.
func (n *Nucleo) novaAbertura(e *espaco, id int64, em time.Time) *aberturaAgente {
	n.nAberturas++
	v := &aberturaAgente{chave: fmt.Sprintf("%s|%d", e.chave(id), n.nAberturas), em: em}
	n.aberturas[e.chave(id)] = v
	return v
}

// matar derruba a árvore do agente; o registro muda quando o fim do processo chegar.
func (n *Nucleo) matar(e *espaco, a RegAgente, v *aberturaAgente) {
	n.trava.Lock()
	p := n.processos[e.chave(a.ID)]
	if n.aberturas[e.chave(a.ID)] != v { // morreu sozinho e já foi reaberto
		p = nil
	}
	n.trava.Unlock()
	if p == nil { // o olá ainda está guardando o handle: ele vê o fechar_em e volta aqui
		return
	}
	p.terminarJob()
	if err := p.h.Matar(); err != nil {
		n.eventoAgente(e, a, "matar", err)
	}
}

func (n *Nucleo) eventoAgente(e *espaco, a RegAgente, acao string, err error) {
	ev := map[string]any{"ev": "agente", "acao": acao, "agente": a.SessaoNome, "estado": a.Estado, "pid": a.PID}
	if a.MotivoFim != "" {
		ev["motivo"] = a.MotivoFim
	}
	if a.CodigoSaida != nil {
		ev["codigo"] = *a.CodigoSaida
	}
	if t, e := e.reg.Task(a.TaskID); e == nil {
		ev["task"] = t.Codigo
	}
	if err != nil {
		ev["erro"] = err.Error()
	}
	n.evento(e.Caminho, ev)
}

// abrirAgente põe um agente em "abrindo" (f: criar ou reabrir no registro) e começa a abertura dele.
func (n *Nucleo) abrirAgente(e *espaco, f func() (RegAgente, error)) (RegAgente, *aberturaAgente, error) {
	e.transicao.Lock()
	defer e.transicao.Unlock()
	a, err := f()
	if err != nil {
		return a, nil, err
	}
	return a, n.nasceu(e, a, time.Now()), nil
}

// nasceu conta o agente "abrindo" e arma o prazo do olá.
func (n *Nucleo) nasceu(e *espaco, a RegAgente, em time.Time) *aberturaAgente {
	n.trava.Lock()
	// segundos inteiros: o relógio do Go e o da criação do processo diferem em milissegundos
	v := n.novaAbertura(e, a.ID, em.Truncate(time.Second))
	n.trava.Unlock()
	n.vida.Entrar(v.abrindo())
	n.eventoAgente(e, a, "abrindo", nil)
	n.Depois(n.Prazo, func() { n.fundo(func() { n.falhou(e, a.ID, v, "prazo") }) })
	return v
}

// mudar roda f se v ainda é a abertura atual do agente; senão é uma transição recusada.
func (n *Nucleo) mudar(e *espaco, id int64, v *aberturaAgente, f func() (RegAgente, error)) (RegAgente, error) {
	e.transicao.Lock()
	defer e.transicao.Unlock()
	if n.abertura(e, id) != v {
		return RegAgente{}, fmt.Errorf("o agente %d já foi reaberto: %w", id, ErrRegTransicao)
	}
	return f()
}

// falhou: "prazo" ou "nao_abriu". Depois do olá, ou de outra abertura, não faz nada.
func (n *Nucleo) falhou(e *espaco, id int64, v *aberturaAgente, motivo string) {
	_, err := n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Falhou(id, motivo)
		if err == nil {
			n.acabouDeAbrir(e, a, v)
		}
		return a, err
	})
	if err != nil && !errors.Is(err, ErrRegTransicao) {
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "falhou", "id": id, "erro": err.Error()})
		n.vida.Sair(v.abrindo())
	}
}

// acabouDeAbrir: o agente passou de "abrindo" para "falhou". Dentro do mudar: o app conta com o evento do fim de uma
// abertura chegar antes do "abrir" da seguinte.
func (n *Nucleo) acabouDeAbrir(e *espaco, a RegAgente, v *aberturaAgente) {
	n.eventoAgente(e, a, "falhou", nil)
	n.publicar(Evento{Tipo: "falhou", WS: e.ID, Agente: a.ID})
	n.avisar(e, a.MissaoID)
	n.vida.Sair(v.abrindo())
}

// fim registra o fim do processo, avisa e só então copia as transcrições. motivo: "saiu", "sumiu" ou "app".
func (n *Nucleo) fim(e *espaco, id int64, v *aberturaAgente, motivo string, codigo *int) {
	defer n.vida.Sair(v.chave)
	defer n.vida.Sair(v.abrindo()) // o "app" encerra também quem ainda abria
	a, err := n.mudar(e, id, v, func() (RegAgente, error) {
		if p := n.tirar(e.chave(id)); p != nil {
			p.terminarJob() // a âncora morreu: o claude e os netos vão junto
			p.soltar()
		}
		if v.dono {
			motivo = "dono"
		}
		a, err := e.reg.Encerrar(id, motivo, codigo)
		if err == nil {
			n.eventoAgente(e, a, "encerrado", nil)
			n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: id})
		}
		return a, err
	})
	if err != nil {
		if !errors.Is(err, ErrRegTransicao) {
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "encerrado", "id": id, "erro": err.Error()})
		}
		return
	}
	n.avisar(e, a.MissaoID)
	n.copiar(e, a)
}

var errDuplicado = errors.New("o lugar deste agente já foi ocupado, ou ele foi fechado: o processo será morto")

// ola: o agente está vivo no processo pid. O handle é aberto e conferido antes de o registro mudar.
func (n *Nucleo) ola(e *espaco, id int64, pid int) (RegAgente, error) {
	a, err := e.reg.Agente(id)
	if err != nil {
		return a, err
	}
	v := n.abertura(e, id)
	desde := v.em
	if desde.IsZero() {
		if desde, err = time.Parse(time.RFC3339, a.CriadoEm); err != nil {
			return a, err
		}
	}
	vale, decidido := false, make(chan struct{}) // o fim pode chegar antes de o registro saber do olá
	defer func() { close(decidido) }()
	h, err := procAdotar(pid, 0, desde, func(codigo int) {
		if <-decidido; vale {
			n.fundo(func() { n.fim(e, id, v, "saiu", &codigo) })
		}
	})
	if err != nil {
		return a, err
	}
	p := &processo{h: h}
	a, err = n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Ola(id, pid, int64(h.Inicio()))
		if err == nil && a.Estado == "vivo" && n.guardar(e.chave(id), p) {
			vale = true
			n.vida.Entrar(v.chave)
		}
		return a, err
	})
	if err != nil {
		h.Fechar()
		return a, err
	}
	if a.Estado != "vivo" {
		n.eventoAgente(e, a, "duplicado", h.Matar())
		n.vida.Sair(v.abrindo())
		return a, errDuplicado
	}
	if !vale {
		h.Fechar()
		return a, nil
	}
	n.vida.Sair(v.abrindo())
	var erroJob error
	if a.Papel == "ajudante" { // antes de responder: o run.ps1 só abre a CLI depois, e ela já nasce no job
		p.mu.Lock()
		p.job, erroJob = jobAgente(pid)
		p.mu.Unlock()
	}
	n.eventoAgente(e, a, "vivo", erroJob)
	n.publicar(Evento{Tipo: "vivo", WS: e.ID, Agente: id})
	n.avisar(e, a.MissaoID) // olá atrasado gera "abriu_atrasado"
	if x, err := e.reg.Agente(id); err == nil && x.FecharEm != "" {
		n.fundo(func() { n.matar(e, a, v) }) // o c-close passou entre o registro e o guardar
	}
	return a, nil
}

// ---------- transcrições ----------

// copiar traz as transcrições do agente para sessoes\. A trava é só dele: duas cópias juntas da mesma sessão poderiam
// deixar a mais velha por cima.
func (n *Nucleo) copiar(e *espaco, a RegAgente) {
	k := e.chave(a.ID)
	n.trava.Lock()
	mu := n.copias[k]
	if mu == nil {
		mu = &sync.Mutex{}
		n.copias[k] = mu
	}
	n.trava.Unlock()
	mu.Lock()
	defer mu.Unlock()

	ss, err := e.reg.Sessoes(a.ID)
	if err != nil || len(ss) == 0 {
		return
	}
	dir, err := e.dirAgente(a)
	if err != nil {
		return
	}
	for _, s := range ss {
		origem := s.Transcricao
		if origem == "" { // o SessionStart não chegou: o lugar padrão do Claude Code
			origem = filepath.Join(n.Casa, ".claude", "projects", reNaoAlfa.ReplaceAllString(e.Caminho, "-"), s.SessionID+".jsonl")
		}
		if _, err := os.Stat(origem); errors.Is(err, os.ErrNotExist) {
			continue // sessão que não chegou a escrever, ou que o Claude Code já apagou
		}
		copia := filepath.Join(dir, "sessoes", filepath.Base(origem))
		err := copiarTranscricao(origem, filepath.Dir(copia))
		// o Windows recusa trocar a cópia enquanto alguém a lê (app, antivírus), e esta pode ser a última chance
		for espera := 50 * time.Millisecond; err != nil && espera < time.Second; espera *= 2 {
			time.Sleep(espera)
			err = copiarTranscricao(origem, filepath.Dir(copia))
		}
		if err == nil {
			var st os.FileInfo
			if st, err = os.Stat(copia); err == nil {
				rel, _ := filepath.Rel(e.dir, copia)
				err = e.reg.SessaoCopiada(a.ID, s.SessionID, rel, st.Size())
			}
		}
		if err != nil {
			n.eventoAgente(e, a, "copiar", err)
		}
	}
}

// sessaoParaRetomar: a última sessão do agente, com a transcrição no lugar em que o Claude Code a procura (se ele já a
// apagou, volta a cópia do compasso). sql.ErrNoRows = nenhuma sessão começou.
func (e *espaco) sessaoParaRetomar(a RegAgente) (string, error) {
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(s.Transcricao); !errors.Is(err, os.ErrNotExist) {
		return s.SessionID, err
	}
	copia := filepath.Join(e.dir, s.Copia)
	if _, err := os.Stat(copia); s.Copia == "" || errors.Is(err, os.ErrNotExist) {
		return "", recusado("a conversa do %s não existe mais: não achei %s nem a cópia do compasso", a.Codigo(), s.Transcricao)
	}
	if err := copiarTranscricao(copia, filepath.Dir(s.Transcricao)); err != nil {
		return "", fmt.Errorf("devolver a conversa do %s ao lugar: %w", a.Codigo(), err)
	}
	return s.SessionID, nil
}

// recusado: o pedido não cabe no estado de agora (409).
func recusado(formato string, args ...any) error {
	return fmt.Errorf(formato+": %w", append(args, ErrRegTransicao)...)
}

var (
	reNaoAlfa = regexp.MustCompile(`[^A-Za-z0-9]`)
	reSessao  = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
)

// sessaoHook: o JSON que o Claude Code manda ao hook.
type sessaoHook struct {
	Evento      string `json:"hook_event_name"`
	SessionID   string `json:"session_id"`
	Transcricao string `json:"transcript_path"`
	Source      string `json:"source"`
	Reason      string `json:"reason"`
	Modelo      string `json:"model"`
}

// sessao trata SessionStart e SessionEnd. Responde logo (o SessionEnd tem 1,5 s) e copia depois.
func (n *Nucleo) sessao(e *espaco, a RegAgente, h sessaoHook, inbox string) error {
	if !reSessao.MatchString(h.SessionID) || !strings.EqualFold(filepath.Ext(h.Transcricao), ".jsonl") {
		return fmt.Errorf("hook sem session_id ou transcript_path válidos: %q %q", h.SessionID, h.Transcricao)
	}
	nova := RegSessao{AgenteID: a.ID, SessionID: h.SessionID, Origem: "startup", Transcricao: h.Transcricao, Modelo: h.Modelo}
	switch h.Evento {
	case "SessionStart":
		switch h.Source {
		case "resume", "clear", "compact", "fork":
			nova.Origem = h.Source
		}
		if ss, _ := e.reg.Sessoes(a.ID); h.Source == "compact" && slices.ContainsFunc(ss, func(s RegSessao) bool {
			return s.SessionID == h.SessionID && s.Origem == "resume"
		}) {
			nova.Origem = "resume" // o /compact não muda a sessão, e é por aqui que se sabe que o agente foi reaberto
		}
		if inbox != "" {
			if err := e.reg.GravarInbox(a.ID, inbox); err != nil {
				return err
			}
		}
		if err := e.reg.AbrirSessao(nova); err != nil {
			return err
		}
	case "SessionEnd":
		ss, err := e.reg.Sessoes(a.ID)
		if err != nil {
			return err
		}
		conhecida := false
		for _, s := range ss {
			conhecida = conhecida || (s.SessionID == h.SessionID && s.Transcricao != "")
		}
		if !conhecida { // o SessionStart não chegou
			if err := e.reg.AbrirSessao(nova); err != nil {
				return err
			}
		}
		if err := e.reg.FecharSessao(a.ID, h.SessionID, h.Reason); err != nil {
			return err
		}
		n.fundo(func() { n.copiar(e, a) })
	default:
		return fmt.Errorf("evento de hook desconhecido: %q", h.Evento)
	}
	n.publicar(Evento{Tipo: "sessao", WS: e.ID, Agente: a.ID})
	return nil
}

// ---------- esperando o dono ----------

// pendencia: o diálogo aberto na tela do agente; desde "" = nenhum. quem é o agent_id do subagente ("" = o principal):
// ele continua usando ferramentas depois do Stop do principal, e um não pode limpar o diálogo do outro.
type pendencia struct{ quem, pergunta, desde string }

// sinalHook: o que os hooks de diálogo mandam ao /interno/espera.
type sinalHook struct {
	Evento     string          `json:"hook_event_name"`
	Subagente  string          `json:"agent_id"`
	Ferramenta string          `json:"tool_name"`
	Entrada    json.RawMessage `json:"tool_input"`
	Mensagem   string          `json:"message"` // Elicitation: o diálogo de um servidor MCP
	// o turno do ajudante
	Prompt   string          `json:"prompt"`        // UserPromptSubmit
	Erro     string          `json:"error"`         // StopFailure: o tipo do erro
	Resposta json.RawMessage `json:"tool_response"` // PostToolUse
	Fundo    []struct {      // Stop: o que segue rodando em segundo plano
		ID string `json:"id"`
	} `json:"background_tasks"`
	Final     json.RawMessage `json:"last_assistant_message"` // Stop: a resposta final do turno
	Agendados []struct {      // Stop: o que vai acordar a sessão sozinho
		Prompt string `json:"prompt"`
	} `json:"session_crons"`
}

// Em letras. A tela mostra a pergunta inteira (issue #55) e só corta o que um agente mandar de desmedido, porque a
// árvore é lida a toda hora.
const maxPergunta = 4000

// pergunta: o texto do diálogo, com as quebras de linha dele.
func (h sinalHook) pergunta() string {
	var in struct {
		Questions []struct {
			Question string `json:"question"`
		} `json:"questions"`
		Plan    string `json:"plan"`
		Command string `json:"command"`
		Arquivo string `json:"file_path"`
	}
	_ = json.Unmarshal(h.Entrada, &in) // ferramenta de MCP pode usar estes nomes com outro tipo: fica o que deu
	s := h.Mensagem
	switch {
	case h.Evento == "Elicitation":
	case len(in.Questions) > 0:
		s = in.Questions[0].Question
		if mais := len(in.Questions) - 1; mais > 0 {
			s = fmt.Sprintf("(1 de %d) %s", mais+1, s)
		}
	case h.Ferramenta == "ExitPlanMode":
		s = "aprovar o plano: " + in.Plan
	default:
		s = "permissão para " + h.Ferramenta
		if d := cmp.Or(in.Command, in.Arquivo); d != "" {
			s += ": " + d
		}
	}
	s = strings.TrimSpace(strings.ReplaceAll(s, "\r\n", "\n"))
	if r := []rune(s); len(r) > maxPergunta {
		s = string(r[:maxPergunta-1]) + "…"
	}
	return s
}

// marcar começa a marca da abertura atual: daqui em diante, hook de uma abertura anterior não conta.
func (n *Nucleo) marcar(e *espaco, id int64) string {
	v := n.abertura(e, id)
	marca := uuid.NewString()[:8]
	n.trava.Lock()
	defer n.trava.Unlock()
	v.marca, v.pend = marca, pendencia{}
	return marca
}

// sinal: um hook diz que um diálogo abriu na tela do agente, que já não há o que esperar ou que o turno mudou.
func (n *Nucleo) sinal(e *espaco, a RegAgente, marca string, h sinalHook) {
	v := n.abertura(e, a.ID)
	pergunta := ""
	switch h.Evento {
	case "PreToolUse", "PermissionRequest", "Elicitation":
		pergunta = h.pergunta()
	}
	n.trava.Lock()
	if v.marca != "" && marca != v.marca { // hook atrasado de uma abertura anterior
		n.trava.Unlock()
		return
	}
	v.conversa.sinal(h, time.Now())
	antes := v.pend
	switch {
	case pergunta != "":
		v.pend = pendencia{h.Subagente, pergunta, agora()}
		if antes.quem == h.Subagente && antes.pergunta == pergunta { // o PreToolUse e o PermissionRequest do mesmo diálogo
			v.pend.desde = antes.desde
		}
	case h.Evento == "Interrupt" || h.Evento == "SessionStart" || h.Evento == "SessionEnd" || h.Subagente == antes.quem:
		v.pend = pendencia{}
	}
	if a.Papel == "ajudante" {
		// Stop com o diálogo do principal ainda aberto é a recusa com texto: o dono está ali
		n.turno(e, a.ID, v, h, antes.quem == "" && antes.desde != "")
	}
	mudou := v.pend != antes
	n.trava.Unlock()
	if mudou {
		n.publicar(Evento{Tipo: "espera", WS: e.ID, Agente: a.ID})
	}
}

// pendente: o diálogo que o agente tem aberto. Só de quem está vivo: agente encerrado não espera ninguém.
func (n *Nucleo) pendente(e *espaco, a RegAgente) pendencia {
	if a.Estado != "vivo" {
		return pendencia{}
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	return v.pend
}

// ---------- parado sem entregar ----------

// parada: o turno do ajudante nesta abertura (com a trava na mão). Só em memória: se o servidor reiniciar, quem já
// estava parado não é avisado.
type parada struct {
	motivo    string // "" = não está parado
	desde     string
	prazo     time.Duration   // a tolerância deste motivo
	parar     func()          // desarma o timer
	vez       int             // o prazo armado antes de uma mudança não vale
	avisada   bool            // o aviso desta parada já saiu
	conversa  bool            // o dono mandou mensagem ou interrompeu: não se avisa mais nesta abertura
	fundo     map[string]bool // ids do que roda em segundo plano
	agendados map[string]bool // mensagens que o Claude Code vai mandar sozinho
}

func (p *parada) desarmar() {
	p.vez++
	if p.parar != nil {
		p.parar()
	}
}

var reTarefa = regexp.MustCompile(`<task-id>([^<]*)</task-id>`)

// errosFixos: os do StopFailure que não se resolvem sozinhos (avisa na hora).
var errosFixos = map[string]string{
	"rate_limit":             "limite de uso atingido",
	"authentication_failed":  "falha de login",
	"oauth_org_not_allowed":  "organização sem acesso",
	"account_on_hold":        "conta suspensa",
	"billing_error":          "problema de cobrança",
	"invalid_request":        "pedido recusado pela API",
	"model_not_found":        "modelo indisponível",
	"cloud_credential_error": "credencial da nuvem inválida",
}

// erroTurno: o motivo e quanto esperar antes de avisar (0 = na hora).
func (n *Nucleo) erroTurno(tipo string) (string, time.Duration) {
	switch tipo {
	case "server_error":
		return "erro no servidor da API", n.Tolerancia
	case "max_output_tokens":
		return "resposta passou do tamanho máximo", n.Tolerancia
	case "unknown", "":
		return "erro da API", n.Tolerancia
	}
	return cmp.Or(errosFixos[tipo], "erro da API: "+tipo), 0
}

// turno acompanha o ajudante por um hook, com a trava na mão: arma o aviso quando o turno acaba sem nada que o vá
// retomar, e desarma quando ele volta a trabalhar, abre um diálogo ou o dono entra. recusou = o turno acabou com o
// diálogo aberto.
func (n *Nucleo) turno(e *espaco, id int64, v *aberturaAgente, h sinalHook, recusou bool) {
	p := &v.par
	if h.Subagente != "" { // segue depois do Stop do principal: ainda há trabalho, e o prazo recomeça
		if p.motivo != "" && !p.avisada {
			n.armar(e, id, v, p.motivo, p.prazo)
		}
		return
	}
	motivo, prazo := "", time.Duration(0)
	switch h.Evento {
	case "Stop":
		p.fundo, p.agendados = map[string]bool{}, map[string]bool{}
		for _, t := range h.Fundo {
			p.fundo[t.ID] = true
		}
		for _, c := range h.Agendados {
			p.agendados[c.Prompt] = true
		}
		if !recusou && len(p.fundo)+len(p.agendados) == 0 {
			motivo, prazo = "terminou o turno e ficou parado", n.Tolerancia
		}
	case "StopFailure":
		motivo, prazo = n.erroTurno(h.Erro)
		// o StopFailure não traz o segundo plano: vale o que se viu. Erro que passa sozinho espera a tarefa acordar o agente
		if prazo > 0 && len(p.fundo) > 0 {
			motivo = ""
		}
	case "Interrupt":
		p.conversa = true
	case "UserPromptSubmit":
		switch texto := strings.TrimSpace(h.Prompt); {
		case strings.HasPrefix(texto, "<task-notification>"): // uma tarefa de fundo acordou o agente
			if m := reTarefa.FindStringSubmatch(texto); m != nil {
				delete(p.fundo, m[1])
			}
		// shortcut: o prompt agendado é comparado inteiro e o hook o corta em 1000 letras; um longo conta como do dono
		case !p.agendados[h.Prompt] && !strings.Contains(texto, chamadaInicial):
			p.conversa = true
		}
	case "PostToolUse":
		var r struct {
			ID string `json:"backgroundTaskId"`
		}
		if json.Unmarshal(h.Resposta, &r) == nil && r.ID != "" {
			if p.fundo == nil {
				p.fundo = map[string]bool{}
			}
			p.fundo[r.ID] = true
		}
	}
	switch {
	case motivo == "":
		p.desarmar()
		p.motivo, p.avisada = "", false
	case !p.avisada: // um aviso só por parada
		n.armar(e, id, v, motivo, prazo)
	}
}

// armar: com a trava na mão.
func (n *Nucleo) armar(e *espaco, id int64, v *aberturaAgente, motivo string, prazo time.Duration) {
	p := &v.par
	p.desarmar()
	if p.motivo != motivo {
		p.desde = agora()
	}
	p.motivo, p.prazo = motivo, prazo
	vez := p.vez
	p.parar = n.Depois(prazo, func() { n.fundo(func() { n.avisarParado(e, id, v, vez) }) })
}

// avisarParado: o prazo venceu. Confere de novo o que pode ter mudado e avisa o orquestrador.
func (n *Nucleo) avisarParado(e *espaco, id int64, v *aberturaAgente, vez int) {
	_, err := n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Agente(id)
		if err != nil || a.Estado != "vivo" || a.FecharEm != "" || e.reaberto(a) { // reaberto é conversa com o dono
			return a, err
		}
		n.trava.Lock()
		vale := v.par.vez == vez && !v.par.conversa && v.pend.desde == ""
		motivo := v.par.motivo
		n.trava.Unlock()
		if !vale {
			return a, nil
		}
		avisou, err := e.reg.AvisarParado(id, motivo)
		if err != nil || !avisou {
			return a, err
		}
		n.trava.Lock()
		if v.par.vez == vez {
			v.par.avisada = true
		}
		n.trava.Unlock()
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "parado", "agente": a.SessaoNome, "motivo": motivo})
		n.avisar(e, a.MissaoID)
		return a, nil
	})
	if err != nil && !errors.Is(err, ErrRegTransicao) {
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "parado", "id": id, "erro": err.Error()})
	}
}

// paradoAgora: o motivo e desde quando, do ajudante vivo cujo aviso já saiu e que continua parado.
func (n *Nucleo) paradoAgora(e *espaco, a RegAgente) (motivo, desde string) {
	if a.Estado != "vivo" {
		return "", ""
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	if !v.par.avisada {
		return "", ""
	}
	return v.par.motivo, v.par.desde
}

// settings: os hooks do agente (vai no --settings, que soma com os do usuário). O SessionStart só aceita command; o Stop
// é o que acorda o orquestrador, e o timeout enorme existe porque hook morto por tempo não acorda a sessão.
// calado: a sessão volta sem pergunta inicial, e sem resposta não há Stop; quem espera os avisos é o SessionStart.
func (n *Nucleo) settings(e *espaco, a RegAgente, calado bool) map[string]any {
	quem := fmt.Sprintf("?ws=%s&agente=%d&ab=%s", e.ID, a.ID, n.marcar(e, a.ID))
	cmd := func(sub, rota string) string { // roda no bash: barra normal e aspas
		return fmt.Sprintf(`"%s" %s "%s"`, filepath.ToSlash(n.Exe), sub, n.url()+rota+quem)
	}
	um := func(h map[string]any) []any { return []any{map[string]any{"hooks": []any{h}}} }
	hooks := map[string]any{
		"SessionStart": um(map[string]any{"type": "command", "command": cmd("hook", "/interno/sessao"), "timeout": 10}),
		"SessionEnd":   um(map[string]any{"type": "http", "url": n.url() + "/interno/sessao" + quem, "timeout": 5}),
	}
	// diálogo aberto na tela (testado na 2.1.355, em bypass): PermissionRequest vem antes da pergunta, do plano e do pedido
	// de permissão; o PreToolUse cobre a pergunta e o plano se isso mudar. Os demais dizem que não há mais o que esperar:
	// o Esc só dá Interrupt, e a recusa com texto só dá Stop. O Notification fica de fora (o idle_prompt não é espera).
	// http não muda a decisão do Claude Code. O timeout (em segundos) descarta o aviso de quem demora: com a máquina
	// cheia 1 s não bastava. É também o máximo que um servidor travado atrasa cada sinal; desligado, recusa na hora.
	aviso := map[string]any{"type": "http", "url": n.url() + "/interno/espera" + quem, "timeout": 5}
	hooks["PreToolUse"] = []any{map[string]any{"matcher": "AskUserQuestion|ExitPlanMode", "hooks": []any{aviso}}}
	for _, ev := range []string{"PermissionRequest", "PostToolUse", "PostToolUseFailure", "Elicitation", "ElicitationResult",
		"UserPromptSubmit", "Stop", "StopFailure", "SubagentStop", "Interrupt"} {
		hooks[ev] = um(aviso)
	}
	if a.Papel == "orquestrador" {
		espera := map[string]any{"type": "command", "command": cmd("aguardar", "/interno/aguardar"), "asyncRewake": true, "timeout": 604800}
		hooks["Stop"] = []any{map[string]any{"hooks": []any{espera, aviso}}}
		if calado {
			hooks["SessionStart"] = append(hooks["SessionStart"].([]any), um(espera)...)
		}
	}
	s := map[string]any{"hooks": hooks}
	if a.Papel != "orquestrador" {
		enxugar(s)
	}
	return s
}

// enxugar: o que o ajudante não usa e pesa na abertura. Vai junto dos hooks: um segundo --settings apagaria o primeiro.
func enxugar(s map[string]any) {
	s["autoMemoryEnabled"] = false
	s["enableArtifact"] = false
	s["disableClaudeAiConnectors"] = true
	s["disableWorkflows"] = true
	s["permissions"] = map[string]any{"deny": []string{"ScheduleWakeup", "ReportFindings", "ListAgents"}}
	fora := map[string]string{}
	for _, nome := range strings.Fields("update-config keybindings-help fewer-permission-prompts claude-approvals loop schedule eval-builder plugin-authoring init") {
		fora[nome] = "off"
	}
	for _, nome := range strings.Fields("android-widget-builder iphone-widget-builder built-in-browser chrome-browser computer-use deep-research google-workspace skill-creator") {
		fora["anthropic-skills:"+nome] = "off"
	}
	s["skillOverrides"] = fora
}

// ---------- avisos e eventos ----------

type espera struct {
	missao int64
	sinal  chan struct{} // 1 posição: há algo novo para olhar
	fora   chan struct{} // fechado quando outro aguardar do mesmo agente toma o lugar
}

// avisar refaz o missao.md e acorda quem espera aviso da missão. A mensagem já está no registro: sem ninguém esperando, fica pendente.
func (n *Nucleo) avisar(e *espaco, missao int64) {
	n.atualizarMissao(e, missao)
	n.trava.Lock()
	defer n.trava.Unlock()
	for k, s := range n.esperas {
		if s.missao == missao && strings.HasPrefix(k, e.ID+"|") {
			select {
			case s.sinal <- struct{}{}:
			default:
			}
		}
	}
}

// aguardar segura até haver aviso. sair = o hook deve terminar sem acordar ninguém (agente encerrado, ou outro aguardar
// tomou o lugar); os dois vazios = acabou a espera, peça de novo.
func (n *Nucleo) aguardar(ctx context.Context, e *espaco, a RegAgente) (aviso string, sair bool, err error) {
	k := e.chave(a.ID)
	eu := &espera{missao: a.MissaoID, sinal: make(chan struct{}, 1), fora: make(chan struct{})}
	n.trava.Lock()
	if velho := n.esperas[k]; velho != nil {
		close(velho.fora)
	}
	n.esperas[k] = eu
	n.trava.Unlock()
	defer func() {
		n.trava.Lock()
		if n.esperas[k] == eu {
			delete(n.esperas, k)
		}
		n.trava.Unlock()
	}()
	prazo := time.NewTimer(n.EsperaAviso)
	defer prazo.Stop()
	for {
		if a, err = e.reg.Agente(a.ID); err != nil {
			return "", false, err
		}
		if a.Estado != "vivo" && a.Estado != "abrindo" {
			return "", true, nil
		}
		if ctx.Err() != nil { // quem pediu já foi: não gastar o aviso com ele
			return "", false, nil
		}
		if aviso, err = e.avisos(a.ID, "rewake"); err != nil || aviso != "" {
			return aviso, false, err
		}
		select {
		case <-eu.sinal:
		case <-eu.fora:
			return "", true, nil
		case <-prazo.C:
			return "", false, nil
		case <-ctx.Done():
		case <-n.ctx.Done():
			return "", false, nil
		}
	}
}

// Assinar recebe os eventos dos agentes: abrir, vivo, falhou, encerrado, entrega, sessao, espera, renomeado. Canal fechado =
// ficou para trás (ou o servidor parou): releia o registro e assine de novo.
func (n *Nucleo) Assinar() (<-chan Evento, func()) {
	c := make(chan Evento, 256)
	n.trava.Lock()
	n.assinantes[c] = struct{}{}
	n.trava.Unlock()
	return c, func() {
		n.trava.Lock()
		defer n.trava.Unlock()
		if _, ok := n.assinantes[c]; ok {
			delete(n.assinantes, c)
			close(c)
		}
	}
}

func (n *Nucleo) publicar(ev Evento) {
	n.trava.Lock()
	defer n.trava.Unlock()
	for c := range n.assinantes {
		select {
		case c <- ev:
		default:
			delete(n.assinantes, c)
			close(c)
		}
	}
}

// ---------- app: abrir pelo /api/eventos ----------

// comandoJSON é o Comando na API (minúsculas); env são só os acréscimos ao ambiente.
type comandoJSON struct {
	Exe  string   `json:"exe"`
	Args []string `json:"args"`
	Env  []string `json:"env"`
	Cwd  string   `json:"cwd"`
}

func (n *Nucleo) abrirNoApp(c Comando, ab Abertura) error {
	if err := gravarJSON(filepath.Join(ab.Dir, "comando.json"), comandoJSON(c)); err != nil {
		return err
	}
	if err := n.semApp(); err != nil {
		return err
	}
	n.publicar(Evento{Tipo: "abrir", WS: ab.WS, Agente: ab.Agente.ID})
	return nil
}

// semApp: erro se nenhum app está ouvindo os eventos.
func (n *Nucleo) semApp() error {
	n.trava.Lock()
	defer n.trava.Unlock()
	if n.vendoApp == 0 {
		return recusado("o app não está conectado")
	}
	return nil
}

type eventoJSON struct {
	Tipo       string       `json:"tipo"`
	WS         string       `json:"ws"`
	Agente     int64        `json:"agente,omitempty"`
	SessaoNome string       `json:"sessao_nome,omitempty"`
	Missao     int          `json:"missao,omitempty"` // só no "abrir"
	Comando    *comandoJSON `json:"comando,omitempty"`
}

// eventos: SSE do app. Enquanto conectado, ele conta como vivo.
func (n *Nucleo) eventos(w http.ResponseWriter, r *http.Request) {
	k := "app|" + uuid.NewString()
	if !n.vida.Entrar(k) {
		http.Error(w, "servidor saindo", http.StatusServiceUnavailable)
		return
	}
	defer n.vida.Sair(k)
	c, sair := n.Assinar()
	defer sair()
	n.trava.Lock()
	n.vendoApp++
	n.trava.Unlock()
	defer func() { n.trava.Lock(); n.vendoApp--; n.trava.Unlock() }()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	saida := http.NewResponseController(w)
	_, _ = io.WriteString(w, ": conectado\n\n")
	_ = saida.Flush()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-n.ctx.Done():
			return
		case ev, ok := <-c:
			if !ok {
				return
			}
			j := eventoJSON{Tipo: ev.Tipo, WS: ev.WS, Agente: ev.Agente}
			if e, err := n.espacoID(ev.WS); err == nil && ev.Agente != 0 {
				if a, err := e.reg.Agente(ev.Agente); err == nil {
					j.SessaoNome = a.SessaoNome
					if dir, err := e.dirAgente(a); err == nil && ev.Tipo == "abrir" {
						if m, err := e.reg.Missao(a.MissaoID); err == nil {
							j.Missao = m.Num
						}
						j.Comando = &comandoJSON{}
						if err := lerJSON(filepath.Join(dir, "comando.json"), j.Comando); err != nil {
							n.eventoAgente(e, a, "abrir", err)
							continue
						}
					}
				}
			}
			b, _ := json.Marshal(j)
			if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
				return
			}
			_ = saida.Flush()
		}
	}
}

// ---------- orquestrador ----------

type pedidoOrq struct {
	Projeto  string `json:"projeto"`
	Missao   string `json:"missao"`   // M1, o nome de uma missão, ou um nome novo; vazio = a última usada (ou a M1)
	Objetivo string `json:"objetivo"` // só para missão nova
	Terminal string `json:"terminal"` // wt (padrão) ou app
	Modelo   string `json:"modelo"`   // vazio, ao reabrir = o de antes
	Effort   string `json:"effort"`
	DoZero   bool   `json:"do_zero"` // reabre com a memória limpa, em vez de continuar a conversa
}

type respostaOrq struct {
	WS         string      `json:"ws"`
	Slug       string      `json:"slug"`
	Agente     int64       `json:"agente"`
	Codigo     string      `json:"codigo"`
	Missao     int         `json:"missao"`
	SessaoNome string      `json:"sessao_nome"`
	Nome       string      `json:"nome"`
	Dir        string      `json:"dir"`
	Comando    comandoJSON `json:"comando"`
}

// orqAtual: o orquestrador da missão é o de maior número; os outros são histórico. ID 0 = a missão não tem.
func orqAtual(as []RegAgente) (o RegAgente) {
	for _, a := range as {
		if a.Papel == "orquestrador" && a.Num > o.Num {
			o = a
		}
	}
	return o
}

// orquestrador abre (ou reabre) o orquestrador da missão e devolve o comando; quem pediu (lançador ou app) abre o terminal.
func (n *Nucleo) orquestrador(p pedidoOrq) (r respostaOrq, err error) {
	if p.Terminal == "" {
		p.Terminal = "wt"
	}
	for _, v := range []string{p.Modelo, p.Effort} {
		if v != "" && !reToken.MatchString(v) {
			return r, fmt.Errorf("modelo %q ou effort %q inválido", p.Modelo, p.Effort)
		}
	}
	if p.Terminal != "wt" && p.Terminal != "app" {
		return r, fmt.Errorf("terminal %q: use wt ou app", p.Terminal)
	}
	e, err := n.espaco(p.Projeto)
	if err != nil {
		return r, err
	}
	if _, err := n.global.AbrirWorkspace(e.Caminho, e.reg); err != nil { // renova o usado_em
		return r, err
	}
	m, err := n.missaoPara(e, p)
	if err != nil {
		return r, err
	}
	n.atualizarMissao(e, m.ID)
	moldes, err := lerCLIs(e.dir)
	if err != nil {
		return r, err
	}
	plugin, err := n.gravarPlugin(e.Caminho)
	if err != nil {
		return r, fmt.Errorf("skill do orquestrador: %w", err)
	}
	exe := "claude"
	if partes, err := partir(moldes["claude"]); err == nil {
		exe = partes[0]
	}
	antes, err := e.reg.Agentes(m.ID)
	if err != nil {
		return r, err
	}
	// a sessão é conferida antes de o registro mudar: recusado, o orquestrador continua como estava
	velho, retomar := orqAtual(antes), ""
	switch {
	case velho.Estado == "vivo" || velho.Estado == "abrindo":
		return r, recusado("a M%d já tem %s vivo", m.Num, velho.Codigo())
	case velho.ID != 0 && !p.DoZero:
		if retomar, err = e.sessaoParaRetomar(velho); errors.Is(err, ErrRegTransicao) {
			return r, fmt.Errorf("%w; para começar outra com o mesmo %s, abra com -do-zero", err, velho.Codigo())
		} else if err != nil && !errors.Is(err, sql.ErrNoRows) { // sem sessão nenhuma, abre do zero
			return r, err
		}
	}
	a, v, err := n.abrirAgente(e, func() (RegAgente, error) {
		return e.reg.AbrirOrquestrador(m.ID, RegNovoAgente{Slug: e.Slug, Terminal: p.Terminal, CLI: "claude", Modelo: p.Modelo, Effort: p.Effort})
	})
	if err != nil {
		return r, err
	}
	defer func() {
		if err != nil {
			n.falhou(e, a.ID, v, "nao_abriu")
		}
	}()
	if p.Modelo == "" {
		p.Modelo = a.Modelo
	}
	if p.Effort == "" {
		p.Effort = a.Effort
	}
	ab := n.aberturaDe(e, m, a, filepath.Join(e.dirMissao(m), a.Codigo()))
	if err := os.MkdirAll(ab.Dir, 0o755); err != nil {
		return r, err
	}
	pergunta, err := e.perguntaInicial(m, a, retomar != "")
	if err != nil {
		return r, err
	}
	briefing, err := n.briefing(e, m, a, antes, retomar)
	if err != nil {
		return r, err
	}
	md := filepath.Join(ab.Dir, "prompt.md")
	if err := os.WriteFile(md, []byte(briefing), 0o644); err != nil {
		return r, err
	}
	args, err := n.sessaoClaude(e, ab, retomar, pergunta == "")
	if err != nil {
		return r, err
	}
	if retomar != "" { // sem isto o Claude Code reusa o prompt de sistema gravado e ignora o briefing novo
		args = append(args, "--system-prompt-snapshot", "off")
	}
	if n.config().BypassOrquestrador { // os ajudantes são sempre em bypass (molde do clis.json)
		args = append(args, "--dangerously-skip-permissions")
	}
	args = append(args, "--plugin-dir", plugin, "-n", a.SessaoNome, "--append-system-prompt-file", md)
	if p.Modelo != "" {
		args = append(args, "--model", p.Modelo)
	}
	if p.Effort != "" {
		args = append(args, "--effort", p.Effort)
	}
	if pergunta != "" {
		args = append(args, pergunta)
	}
	nome, err := e.reg.NomeLegivel(e.Nome, a.ID)
	if err != nil {
		return r, err
	}
	return respostaOrq{WS: e.ID, Slug: e.Slug, Agente: a.ID, Codigo: a.Codigo(), Missao: m.Num, SessaoNome: a.SessaoNome, Nome: nome,
		Dir: ab.Dir, Comando: comandoJSON(n.comando(e, a, exe, args))}, nil
}

// perguntaInicial: numa conversa nova, sempre (a 1ª resposta arma o hook Stop, que recebe os avisos). Na retomada, só se
// há o que tratar: aviso pendente, entrega não lida ou ajudante vivo. "" = a sessão volta calada, sem gastar.
func (e *espaco) perguntaInicial(m RegMissao, a RegAgente, retomada bool) (string, error) {
	quem := fmt.Sprintf("Voce e o %s da missao M%d. ", a.Codigo(), m.Num)
	if !retomada {
		// missao com objetivo e nada delegado ainda: o pedido do dono esta por fazer
		if m.Objetivo != "" {
			ts, err := e.reg.Tasks(m.ID)
			if err != nil {
				return "", err
			}
			if len(ts) == 0 {
				return quem + "Chame c-status e comece a atender o Objetivo da missao, que esta nas suas instrucoes. Pergunte ao dono so o que faltar.", nil
			}
		}
		return quem + "Chame c-status e diga ao dono, em poucas linhas, onde a missao esta. Depois espere.", nil
	}
	avisos, err := e.reg.Pendentes(a.ID)
	if err != nil {
		return "", err
	}
	nao, err := e.reg.EntregasNaoLidas(m.ID)
	if err != nil {
		return "", err
	}
	as, err := e.reg.Agentes(m.ID)
	if err != nil {
		return "", err
	}
	vivo := slices.ContainsFunc(as, func(x RegAgente) bool {
		return x.Papel == "ajudante" && (x.Estado == "vivo" || x.Estado == "abrindo")
	})
	if len(avisos) == 0 && len(nao) == 0 && !vivo {
		return "", nil
	}
	return quem + "Esta conversa foi reaberta. Chame c-status e diga ao dono, em poucas linhas, o que mudou desde a ultima resposta. Depois espere.", nil
}

// ultimaUsada: a missão ativa cujo orquestrador foi aberto por último. Conta desde o pedido de abrir (a sessão é gravada
// ali), não desde o olá: reabrir limpa o vivo_em. ID 0 = não há missão ativa.
func (e *espaco) ultimaUsada(ms []RegMissao) (ultima RegMissao, err error) {
	var quando time.Time
	for _, m := range ms {
		if m.Estado != "ativa" {
			continue
		}
		as, err := e.reg.Agentes(m.ID)
		if err != nil {
			return ultima, err
		}
		horas := []string{m.CriadaEm}
		for _, a := range as {
			if a.Papel != "orquestrador" {
				continue
			}
			ss, err := e.reg.Sessoes(a.ID)
			if err != nil {
				return ultima, err
			}
			horas = append(horas, a.CriadoEm, a.VivoEm)
			for _, s := range ss {
				horas = append(horas, s.AbertaEm)
			}
		}
		for _, h := range horas {
			if t, err := time.Parse(time.RFC3339, h); err == nil && !t.Before(quando) { // empate: a de maior número
				ultima, quando = m, t
			}
		}
	}
	return ultima, nil
}

func (n *Nucleo) missaoPara(e *espaco, p pedidoOrq) (RegMissao, error) {
	nome := strings.Join(strings.Fields(p.Missao), " ")
	ms, err := e.reg.Missoes()
	if err != nil {
		return RegMissao{}, err
	}
	if nome == "" {
		if m, err := e.ultimaUsada(ms); err != nil || m.ID != 0 {
			return m, err
		}
	}
	for i := len(ms) - 1; i >= 0; i-- {
		m := ms[i]
		if strings.EqualFold(nome, fmt.Sprintf("M%d", m.Num)) || (nome != "" && strings.EqualFold(nome, m.Nome)) {
			return m, nil
		}
	}
	if alvo := reAlvo.FindStringSubmatch(strings.ToUpper(nome)); alvo != nil && alvo[1] == "M" {
		return RegMissao{}, fmt.Errorf("a missão %s não existe", nome)
	}
	if nome == "" {
		nome = "Primeira missão"
	}
	m, err := e.reg.CriarMissao(nome, p.Objetivo)
	if err != nil {
		return m, err
	}
	return m, os.MkdirAll(e.dirMissao(m), 0o755)
}

// briefing: o orquestrador.md mais onde a missão está agora. retomada: a sessão que continua ("" = conversa nova).
func (n *Nucleo) briefing(e *espaco, m RegMissao, a RegAgente, antes []RegAgente, retomada string) (string, error) {
	ts, err := e.reg.Tasks(m.ID)
	if err != nil {
		return "", err
	}
	nao, err := e.reg.EntregasNaoLidas(m.ID)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s\n\n# Onde você está\nVocê é %s da missão M%d (%s), projeto %s. MCP: `%s`.\n", textoOrq(n.Exe), a.Codigo(), m.Num, m.Nome, e.Caminho, n.nomeMCP())
	b.WriteString("O servidor sabe quem você é e avisa sozinho quando um ajudante entrega ou morre: você não informa o seu nome, e ninguém manda SendMessage.\n" +
		"O aviso pode aparecer como \"Stop hook blocking error\": não é erro.\n")
	if retomada != "" {
		b.WriteString("Esta conversa foi reaberta: o que está abaixo é a situação de agora e vale mais que o que ela dizia antes.\n")
	}
	if m.Objetivo != "" {
		b.WriteString("\n## Objetivo da missão\n" + m.Objetivo + "\n")
	}
	frentes, err := e.resumoFrentes(m)
	if err != nil {
		return "", err
	}
	if frentes != "" {
		b.WriteString("\n## Frentes\n" + frentes)
	}
	b.WriteString("\n## Tasks\n")
	if len(ts) == 0 {
		b.WriteString("Nenhuma ainda.\n")
	}
	linhas, feitas, abertos := e.tarefas(ts, false)
	for _, l := range linhas {
		b.WriteString("- " + l + "\n")
	}
	if feitas > 0 {
		fmt.Fprintf(&b, "%d concluída(s) fora desta lista (c-status com concluidas: true).\n", feitas)
	}
	if len(abertos) > 0 {
		b.WriteString("Concluídas com ajudante aberto: " + strings.Join(abertos, ", ") + ".\n")
	}
	if len(nao) > 0 {
		b.WriteString("\n## Entregas que ninguém leu (c-result)\n")
		for _, ent := range nao {
			for _, t := range ts {
				if t.ID == ent.TaskID {
					fmt.Fprintf(&b, "- %s: entrega %d, %s\n", t.Codigo, ent.N, ent.Estado)
				}
			}
		}
	}
	titulo := "\n## Conversas anteriores desta missão (transcrições, só se precisar do histórico)\n"
	for _, x := range antes {
		if x.Papel != "orquestrador" {
			continue
		}
		ss, err := e.reg.Sessoes(x.ID)
		if err != nil {
			return "", err
		}
		for _, s := range ss {
			if s.Copia != "" && s.SessionID != retomada {
				b.WriteString(titulo + "- " + x.Codigo() + ": " + filepath.Join(e.dir, s.Copia) + "\n")
				titulo = ""
			}
		}
	}
	return b.String(), nil
}

// ---------- árvore ----------

type arvoreAgente struct {
	ID         int64  `json:"id"`
	Codigo     string `json:"codigo"`
	Nome       string `json:"nome"`
	Papel      string `json:"papel"`
	Estado     string `json:"estado"`
	Motivo     string `json:"motivo,omitempty"`
	Terminal   string `json:"terminal"`
	Modelo     string `json:"modelo,omitempty"`
	Effort     string `json:"effort,omitempty"`
	SessaoNome string `json:"sessao_nome"`
	PID        int    `json:"pid,omitempty"`
	Pai        int64  `json:"pai,omitempty"`
	Task       string `json:"task,omitempty"`
	CriadoEm   string `json:"criado_em"`
	FimEm      string `json:"fim_em,omitempty"`
	// c-close: o app tira o painel quando o processo acabar
	FechamentoPedido bool `json:"fechamento_pedido"`
	Anterior         bool `json:"anterior"` // orquestrador que já foi substituído: histórico, não reabre
	Reaberto         bool `json:"reaberto"` // vivo e continuando uma conversa encerrada
	// parado numa pergunta, plano ou pedido de permissão na tela do terminal
	Esperando      bool   `json:"esperando"`
	Pergunta       string `json:"pergunta,omitempty"`
	EsperandoDesde string `json:"esperando_desde,omitempty"`
	AbertoEm       string `json:"aberto_em,omitempty"` // quando a abertura atual (ou a última) ficou viva; criado_em é o da 1ª
}

type arvoreTask struct {
	Codigo string `json:"codigo"`
	Nome   string `json:"nome"`
	Pedido string `json:"pedido"`
	Estado string `json:"estado"`
	Motivo string `json:"motivo,omitempty"`
	// a última entrega
	Resumo     string       `json:"resumo,omitempty"`
	EntregueEm string       `json:"entregue_em,omitempty"`
	Prova      *arvoreProva `json:"prova,omitempty"`
}

type arvoreMissao struct {
	Codigo    string           `json:"codigo"`
	Nome      string           `json:"nome"`
	Estado    string           `json:"estado"`
	Agentes   []arvoreAgente   `json:"agentes"`
	Tasks     []arvoreTask     `json:"tasks"`
	Frentes   []arvoreFrente   `json:"frentes"`
	Perguntas []arvorePergunta `json:"perguntas"`
}

type arvore struct {
	WS      string         `json:"ws"`
	Nome    string         `json:"nome"`
	Caminho string         `json:"caminho"`
	Missoes []arvoreMissao `json:"missoes"`
}

func (n *Nucleo) arvore(e *espaco) (arvore, error) {
	v := arvore{WS: e.ID, Nome: e.Nome, Caminho: e.Caminho, Missoes: []arvoreMissao{}}
	ms, err := e.reg.Missoes()
	if err != nil {
		return v, err
	}
	for _, m := range ms {
		am := arvoreMissao{Codigo: fmt.Sprintf("M%d", m.Num), Nome: m.Nome, Estado: m.Estado, Agentes: []arvoreAgente{}, Tasks: []arvoreTask{}}
		ts, err := e.reg.Tasks(m.ID)
		if err != nil {
			return v, err
		}
		codigo := map[int64]string{}
		for _, t := range ts {
			codigo[t.ID] = t.Codigo
			at := arvoreTask{Codigo: t.Codigo, Nome: t.Nome, Pedido: t.Pedido, Estado: t.Estado, Motivo: t.Motivo}
			ents, err := e.reg.Entregas(t.ID) // não marca como lida, ao contrário do LerEntrega
			if err != nil {
				return v, err
			}
			if len(ents) > 0 {
				ent := ents[len(ents)-1]
				at.Resumo, at.EntregueEm, at.Prova = ent.Resumo, ent.Em, provaNaArvore(ent.Prova)
			}
			am.Tasks = append(am.Tasks, at)
		}
		as, err := e.reg.Agentes(m.ID)
		if err != nil {
			return v, err
		}
		atual := orqAtual(as)
		for _, a := range as {
			p := n.pendente(e, a)
			am.Agentes = append(am.Agentes, arvoreAgente{a.ID, a.Codigo(), a.Nome, a.Papel, a.Estado, a.MotivoFim, a.Terminal, a.Modelo, a.Effort,
				a.SessaoNome, a.PID, a.PaiID, codigo[a.TaskID], a.CriadoEm, a.FimEm, a.FecharEm != "",
				a.Papel == "orquestrador" && a.ID != atual.ID, e.reaberto(a), p.desde != "", p.pergunta, p.desde, a.VivoEm})
		}
		if am.Frentes, am.Perguntas, err = e.arvoreFrentes(m); err != nil {
			return v, err
		}
		v.Missoes = append(v.Missoes, am)
	}
	return v, nil
}

// reaberto: o agente está de pé e continua uma conversa que já tinha acabado.
func (e *espaco) reaberto(a RegAgente) bool {
	if a.Estado != "vivo" && a.Estado != "abrindo" {
		return false
	}
	ss, err := e.reg.Sessoes(a.ID)
	return err == nil && slices.ContainsFunc(ss, func(s RegSessao) bool { return s.Origem == "resume" })
}

// encerrarApp: o app vai fechar e matar os terminais dele. Só volta com as transcrições copiadas.
func (n *Nucleo) encerrarApp() (total int, err error) {
	n.trava.Lock()
	var es []*espaco
	for _, e := range n.porID {
		es = append(es, e)
	}
	n.trava.Unlock()
	var fins sync.WaitGroup
	for _, e := range es {
		vivos, e2 := e.reg.AgentesVivos()
		err = errors.Join(err, e2)
		for _, a := range vivos {
			if a.Terminal == "app" {
				total++
				fins.Go(func() { n.fim(e, a.ID, n.abertura(e, a.ID), "app", nil) })
			}
		}
	}
	fins.Wait()
	return total, err
}

// ---------- HTTP ----------

// Handler serve /mcp, /interno/* e /api/*. padrao é o projeto de quem não manda o header (vazio = recusa).
func (n *Nucleo) Handler(padrao string) http.Handler {
	s := n.servidorMCP(padrao)
	mux := http.NewServeMux()
	// o go-sdk já recusa Host que não é local, e navegador não manda application/json a outra origem sem preflight
	mux.Handle("/mcp", mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return s }, &mcp.StreamableHTTPOptions{Stateless: true}))

	api := http.NewServeMux()
	api.HandleFunc("POST /interno/ola", n.segurando(func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			WS     string `json:"ws"`
			Agente int64  `json:"agente"`
			PID    int    `json:"pid"`
		}
		if !ler(w, r, &p) {
			return
		}
		e, err := n.espacoID(p.WS)
		var a RegAgente
		if err == nil {
			a, err = n.ola(e, p.Agente, p.PID)
		}
		responder(w, map[string]any{"agente": p.Agente, "sessao_nome": a.SessaoNome, "estado": a.Estado}, err)
	}))
	api.HandleFunc("POST /interno/sessao", func(w http.ResponseWriter, r *http.Request) {
		var h sessaoHook
		e, a, ok := n.agenteDaURL(w, r)
		if !ok || !ler(w, r, &h) {
			return
		}
		if err := n.sessao(e, a, h, r.Header.Get("X-Compasso-Inbox")); err != nil {
			n.eventoAgente(e, a, "sessao", err)
			responder(w, nil, err)
			return
		}
		n.sinal(e, a, r.URL.Query().Get("ab"), sinalHook{Evento: h.Evento}) // /clear, --resume e fim fecham o diálogo
		w.WriteHeader(http.StatusNoContent)
	})
	api.HandleFunc("POST /interno/espera", func(w http.ResponseWriter, r *http.Request) {
		e, a, ok := n.agenteDaURL(w, r)
		if !ok {
			return
		}
		var h sinalHook
		// o PostToolUse traz a saída inteira da ferramenta: o limite do ler não serve
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<20)).Decode(&h); err != nil {
			n.eventoAgente(e, a, "espera", err)
		} else {
			n.sinal(e, a, r.URL.Query().Get("ab"), h)
		}
		w.WriteHeader(http.StatusNoContent) // sem corpo: o hook não decide nada
	})
	// 200 = aviso no corpo; 204 ou 503 = peça de novo; 410 = saia sem acordar
	api.HandleFunc("GET /interno/aguardar", func(w http.ResponseWriter, r *http.Request) {
		e, a, ok := n.agenteDaURL(w, r)
		if !ok {
			return
		}
		aviso, sair, err := n.aguardar(r.Context(), e, a)
		switch {
		case n.ctx.Err() != nil && aviso == "":
			w.WriteHeader(http.StatusServiceUnavailable)
		case err != nil:
			responder(w, nil, err)
		case sair:
			w.WriteHeader(http.StatusGone)
		case aviso == "":
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = io.WriteString(w, "Aviso do compasso (não é erro):\n"+aviso)
		}
	})
	api.HandleFunc("POST /interno/encerrar", func(w http.ResponseWriter, _ *http.Request) {
		total, err := n.encerrarApp()
		responder(w, map[string]any{"encerrados": total}, err)
	})
	api.HandleFunc("POST /api/orquestrador", n.segurando(func(w http.ResponseWriter, r *http.Request) {
		var p pedidoOrq
		if !ler(w, r, &p) {
			return
		}
		v, err := n.orquestrador(p)
		responder(w, v, err)
	}))
	api.HandleFunc("POST /api/ajudante/reabrir", n.segurando(func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			WS     string `json:"ws"`
			Agente int64  `json:"agente"`
		}
		if !ler(w, r, &p) {
			return
		}
		e, err := n.espacoID(p.WS)
		var a RegAgente
		if err == nil {
			a, err = n.reabrirAjudante(e, p.Agente)
		}
		responder(w, map[string]any{"agente": a.ID, "estado": a.Estado}, err)
	}))
	api.HandleFunc("POST /api/ajudante/fechar", n.segurando(func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			WS     string `json:"ws"`
			Agente int64  `json:"agente"`
		}
		if !ler(w, r, &p) {
			return
		}
		e, err := n.espacoID(p.WS)
		var a RegAgente
		if err == nil {
			a, err = n.fecharPeloDono(e, p.Agente)
		}
		responder(w, map[string]any{"agente": a.ID, "estado": a.Estado}, err)
	}))
	api.HandleFunc("GET /api/arvore", func(w http.ResponseWriter, r *http.Request) {
		e, err := n.espacoID(r.URL.Query().Get("ws"))
		if p := r.URL.Query().Get("projeto"); p != "" {
			e, err = n.espaco(p)
		}
		var v arvore
		if err == nil {
			v, err = n.arvore(e)
		}
		responder(w, v, err)
	})
	api.HandleFunc("GET /api/eventos", n.eventos)
	api.HandleFunc("GET /api/conversa", n.conversaHTTP)
	api.HandleFunc("GET /api/config", n.lerConfigHTTP)
	api.HandleFunc("POST /api/config", n.mudarConfigHTTP)
	if n.Canal != "stable" {
		api.HandleFunc("POST /interno/recarregar", n.recarregar)
	}
	api.HandleFunc("POST /api/renomear", func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			WS     string `json:"ws"`
			Missao string `json:"missao"` // só para O<n> e A<n>
			argsRenomear
		}
		if !ler(w, r, &p) {
			return
		}
		e, err := n.espacoID(p.WS)
		nome := ""
		if err == nil {
			var m RegMissao
			ms, _ := e.reg.Missoes()
			for _, x := range ms {
				if strings.EqualFold(p.Missao, fmt.Sprintf("M%d", x.Num)) {
					m = x
				}
			}
			nome, err = n.renomear(e, m, p.argsRenomear)
		}
		responder(w, map[string]any{"nome": nome}, err)
	})
	local := func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		if r.Header.Get("Origin") != "" || (host != "127.0.0.1" && host != "localhost") {
			http.Error(w, "só para processos locais", http.StatusForbidden)
			return
		}
		if n.global == nil {
			http.Error(w, "servidor ainda não iniciado", http.StatusServiceUnavailable)
			return
		}
		api.ServeHTTP(w, r)
	}
	mux.HandleFunc("/interno/", local)
	mux.HandleFunc("/api/", local)
	return mux
}

// segurando: o pedido que cria ou adota agente conta como vivo enquanto dura. 503 = o servidor está saindo: suba de novo.
func (n *Nucleo) segurando(f http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		k := "pedido|" + uuid.NewString()
		if !n.vida.Entrar(k) {
			http.Error(w, "servidor saindo", http.StatusServiceUnavailable)
			return
		}
		defer n.vida.Sair(k)
		f(w, r)
	}
}

func (n *Nucleo) agenteDaURL(w http.ResponseWriter, r *http.Request) (*espaco, RegAgente, bool) {
	q := r.URL.Query()
	id, err := strconv.ParseInt(q.Get("agente"), 10, 64)
	if err != nil {
		http.Error(w, "agente inválido", http.StatusBadRequest)
		return nil, RegAgente{}, false
	}
	e, err := n.espacoID(q.Get("ws"))
	var a RegAgente
	if err == nil {
		a, err = e.reg.Agente(id)
	}
	if err != nil {
		responder(w, nil, err)
		return nil, a, false
	}
	return e, a, true
}

func ler(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(v); err != nil {
		http.Error(w, "JSON inválido: "+err.Error(), http.StatusBadRequest)
		return false
	}
	return true
}

// responder: 404 não achei, 410 duplicado (o processo será morto), 409 transição recusada, 400 o resto.
func responder(w http.ResponseWriter, v any, err error) {
	cod := http.StatusOK
	switch {
	case err == nil:
	case errors.Is(err, sql.ErrNoRows):
		cod = http.StatusNotFound
	case errors.Is(err, errDuplicado):
		cod = http.StatusGone
	case errors.Is(err, ErrRegTransicao):
		cod = http.StatusConflict
	default:
		cod = http.StatusBadRequest
	}
	if err != nil {
		v = map[string]any{"erro": strings.ReplaceAll(err.Error(), ": "+ErrRegTransicao.Error(), "")} // o 409 já diz
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(cod)
	_ = json.NewEncoder(w).Encode(v)
}

// ---------- cliente: "nucleo hook <url>" e "nucleo aguardar <url>" ----------

// hookCliente repassa ao servidor o JSON que o Claude Code dá no stdin. Não escreve nada no stdout, que iria para o contexto.
func hookCliente(url string, entrada io.Reader) error {
	req, err := http.NewRequest("POST", url, entrada)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Compasso-Inbox", os.Getenv("CLAUDE_CODE_MESSAGING_SOCKET"))
	resp, err := (&http.Client{Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<10))
		return fmt.Errorf("%s: %s", resp.Status, b)
	}
	return nil
}

// aguardarCliente espera um aviso, por quanto tempo for. Aviso não vazio: escreva no stderr e saia com 2, que acorda a
// sessão. Vazio: saia com 0. Servidor fora: tenta de novo e, na 3ª falha seguida, chama subir.
func aguardarCliente(ctx context.Context, url string, subir func() error) (string, error) {
	for falhas := 0; ; {
		req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
		if err != nil {
			return "", err
		}
		cod := 0
		var corpo []byte
		if resp, err := http.DefaultClient.Do(req); err == nil {
			corpo, err = io.ReadAll(resp.Body)
			resp.Body.Close()
			if err == nil {
				cod = resp.StatusCode
			}
		}
		switch {
		case ctx.Err() != nil:
			return "", ctx.Err()
		case cod == http.StatusOK:
			return string(corpo), nil
		case cod == http.StatusNoContent:
			falhas = 0
			continue
		case cod >= 400 && cod < 500: // 410, ou um agente que este servidor não conhece
			return "", nil
		}
		if falhas++; falhas%3 == 0 {
			_ = subir() // falhou: a próxima volta tenta outra vez
		}
		select {
		case <-ctx.Done():
		case <-time.After(min(time.Duration(falhas)*time.Second, 30*time.Second)):
		}
	}
}
