package main

// Espaço: um projeto aberto no servidor, com o banco, o caminho e as pastas de missão, task e agente dele.

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type espaco struct {
	RegWorkspace
	reg *Registro
	dir string // <projeto>\.compasso[\dev]
	// em volta de cada mudança de estado de agente no registro, para ela valer só na abertura a que pertence
	transicao sync.Mutex
	nomes     sync.Mutex // ler os nomes de missão e gravar um: um de cada vez
	times     sync.Mutex // abrir o time da missão e chamar um membro: um de cada vez, para o pedido repetido não abrir em dobro
	// as missões que estão abrindo membros agora, para a árvore não dar por falho quem ainda não nasceu
	abrindoTime sync.Map
	missaoMD    sync.Mutex // ler o banco e gravar o missao.md numa ordem só: o mais velho não passa por cima do mais novo
	// quem do projeto está na fila de ajudantes, por id, como a última conferência viu; o mapa guardado não muda mais
	lugares   atomic.Pointer[map[int64]lugarFila]
	parados   guardaLimite // quem parou pelo limite da conta (limite_volta.go)
	filaCodex filaCodex    // os recados que o compasso pôs na fila do Codex (fila_codex.go)
	perguntas relogioPerguntas
	doDono    bool     // com a trava do Nucleo: aberto na tela; senão, sai da memória quando ninguém está de pé (soltar.go)
	pedidos   int      // com a trava do Nucleo: quantos o usam agora e podem abrir agente (usar, em soltar.go)
	solto     bool     // com a trava do Nucleo: já saiu
	fechando  bool     // com a trava do Nucleo: o app está fechando os terminais dele; vale até um app se conectar ou o dono abrir o projeto
	chamados  sync.Map // orquestrador pausado, por id: o último aviso pelo qual o compasso já tentou trazê-lo de volta
	escolhas  sync.Map // o doEscolha de quem já acabou, por id: a árvore passa por todos a cada mudança
}

type abrindoEspaco struct {
	uma sync.Once
	e   *espaco
	err error
}

func (e *espaco) chave(agente int64) string { return e.ID + "|" + strconv.FormatInt(agente, 10) }

func (e *espaco) dirMissao(m RegMissao) string {
	return filepath.Join(e.dir, "missoes", m.Codigo())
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

// espaco abre o projeto da pasta (uma vez por processo) e readota os agentes vivos dele. A pasta pode vir como o header a traz.
func (n *Nucleo) espaco(pasta string) (*espaco, error) {
	if pasta == "" {
		return nil, errors.New("sem projeto: o .mcp.json tem de mandar o header " + HeaderProjeto)
	}
	pasta, err := caminhoDoHeader(pasta)
	if err != nil {
		return nil, fmt.Errorf("header %s inválido: %w", HeaderProjeto, err)
	}
	p, err := filepath.Abs(pasta)
	if err != nil {
		return nil, err
	}
	if p, err = n.caminhoNaLista(p); err != nil {
		return nil, err
	}
	return n.abrirEspaco(p, func(reg *Registro) (RegWorkspace, error) { return n.global.AbrirWorkspace(p, reg) })
}

// chavePasta: a mesma pasta escrita com outras maiúsculas, ou com barra no fim, é a mesma.
func chavePasta(pasta string) string { return strings.ToLower(filepath.Clean(pasta)) }

func (n *Nucleo) abrirEspaco(pasta string, registrar func(*Registro) (RegWorkspace, error)) (*espaco, error) {
	if n.global == nil {
		return nil, errors.New("servidor ainda não iniciado")
	}
	k := chavePasta(pasta)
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
	if mesmaPasta(pasta, n.Casa) { // o banco dela é o global
		return nil, errPastaDoUsuario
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
	w.Slug = n.slugNoCanal(w)
	e := &espaco{RegWorkspace: w, reg: reg, dir: n.dados(pasta)}
	n.lerParados(e)
	n.lerFilaCodex(e)
	pausas, err := reg.ReabrirPausas()
	if err == nil {
		err = n.reconciliar(e)
	}
	if err != nil {
		reg.Fechar()
		return nil, err
	}
	for _, m := range pausas {
		n.atualizarMissao(e, m)
	}
	if vivos, err := reg.AgentesVivos(); err == nil && len(vivos) == 0 {
		reg.Soltar() // carregado só para consulta, não segura a pasta; quem abre o projeto ou um agente o prende
	}
	n.trava.Lock()
	defer n.trava.Unlock()
	if n.parado { // a pasta demorou, e o Parar já fechou os bancos dos outros
		reg.Fechar()
		return nil, errors.New("o servidor está saindo")
	}
	n.porID[e.ID] = e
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
	w, err := n.workspace(id)
	if err != nil {
		return nil, err
	}
	// sem AbrirWorkspace: a tela consulta até o projeto fechado, e isso não conta como uso
	return n.abrirEspaco(w.Caminho, func(*Registro) (RegWorkspace, error) { return n.continuaNaLista(w) })
}

// workspace: o projeto da lista, sem abri-lo; sql.ErrNoRows se não está nela.
func (n *Nucleo) workspace(id string) (RegWorkspace, error) {
	todos, err := n.global.Workspaces(time.Time{})
	if err != nil {
		return RegWorkspace{}, err
	}
	for _, w := range todos {
		if w.ID == id {
			return w, nil
		}
	}
	return RegWorkspace{}, fmt.Errorf("workspace %q: %w", id, sql.ErrNoRows)
}

// slugNoCanal: os dois canais numeram desde M1-O1; sem o do dev marcado, o nome de sessão se repetiria.
func (n *Nucleo) slugNoCanal(w RegWorkspace) string {
	if n.Canal != "stable" {
		return w.Slug + "-" + n.Canal
	}
	return w.Slug
}
