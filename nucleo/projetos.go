package main

// Os projetos para a Home do app: listar, conferir uma pasta antes de gravar nela, abrir, achar a que mudou de lugar, fechar
// um só e tirar da lista. Listar e conferir só leem. Pasta de rede fora do ar não segura quem lista.

import (
	"cmp"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

type contasProjeto struct {
	Vivos     int `json:"vivos"`     // agentes com processo
	Trabalham int `json:"trabalham"` // com turno em curso, ou ajudante que ainda vai abrir
	Parados   int `json:"parados"`   // com processo, sem trabalhar nem esperar o dono
	Precisam  int `json:"precisam"`  // cada pergunta aberta e cada agente que espera o dono
}

type projetoJSON struct {
	WS      string         `json:"ws"`
	Nome    string         `json:"nome"`
	Caminho string         `json:"caminho"`
	UsadoEm string         `json:"usado_em"`
	Existe  bool           `json:"existe"`
	Motivo  string         `json:"motivo,omitempty"` // por que não existe: sumiu, sem_acesso ou fora_do_ar
	Aberto  bool           `json:"aberto"`           // carregado neste servidor; não é a aba do app
	Contas  *contasProjeto `json:"contas"`           // null: não se sabe
	Erro    string         `json:"erro,omitempty"`   // por que não se sabe, com a pasta no lugar
}

// ---------- a pasta ----------

const (
	pastaSumiu     = "sumiu"
	pastaSemAcesso = "sem_acesso"
	pastaForaDoAr  = "fora_do_ar" // o disco ou o computador onde ela fica não respondeu
)

var errPastaDoUsuario = errors.New("Essa é a sua pasta de usuário, com tudo o que é seu dentro. Escolha a pasta de um projeto.")

// mesmaPasta compara a pasta em si, e não o texto: a junção e o nome curto do Windows dão na mesma.
func mesmaPasta(a, b string) bool {
	x, errX := os.Stat(a)
	y, errY := os.Stat(b)
	return errX == nil && errY == nil && os.SameFile(x, y)
}

// daPasta: o projeto da lista que mora nesta pasta, mesmo que ela venha por outro caminho: atalho de pasta, letra ou caminho de
// rede, maiúscula com acento. Dois caminhos virariam dois projetos sobre o mesmo banco, e fechar um encerraria os agentes do
// outro. dono é o id no banco da pasta: por ele, só se olha o disco de um projeto, e não o de todos.
func daPasta(todos []RegWorkspace, pasta, dono string) (RegWorkspace, bool) {
	i := slices.IndexFunc(todos, func(w RegWorkspace) bool { return chavePasta(w.Caminho) == chavePasta(pasta) })
	if i < 0 {
		i = slices.IndexFunc(todos, func(w RegWorkspace) bool { return w.ID == dono && mesmaPasta(w.Caminho, pasta) })
	}
	if i < 0 {
		return RegWorkspace{}, false
	}
	return todos[i], true
}

// caminhoNaLista: o caminho que o projeto desta pasta já tem na lista; o próprio, se ela é nova.
func (n *Nucleo) caminhoNaLista(pasta string) (string, error) {
	n.trava.Lock()
	carregado := n.abertos[chavePasta(pasta)] != nil
	n.trava.Unlock()
	if carregado || n.global == nil {
		return pasta, nil
	}
	todos, err := n.global.Workspaces(time.Time{})
	if err != nil {
		return "", err
	}
	if w, ok := daPasta(todos, pasta, n.donoDaPasta(pasta)); ok {
		return w.Caminho, nil
	}
	return pasta, nil
}

// juntarRepetidos: uma versão de teste punha o projeto de novo na lista quando ele era aberto por outro caminho. Fica a linha
// mais antiga; o histórico é um só, o do banco na pasta. Só antes de carregar os projetos, com ninguém usando o id que sai.
func (n *Nucleo) juntarRepetidos() error {
	ws, err := n.global.Workspaces(time.Time{})
	if err != nil {
		return err
	}
	slices.SortStableFunc(ws, func(a, b RegWorkspace) int { return cmp.Compare(a.CriadoEm, b.CriadoEm) })
	pastas := make([]os.FileInfo, len(ws))
	var olhando sync.WaitGroup
	for i, w := range ws {
		olhando.Go(func() {
			pastas[i] = noPrazo(n, w.Caminho, aLista, nil, func() os.FileInfo { st, _ := os.Stat(w.Caminho); return st })
		})
	}
	olhando.Wait()
	for i, sai := range ws {
		if pastas[i] == nil {
			continue
		}
		j := slices.IndexFunc(pastas[:i], func(st os.FileInfo) bool { return st != nil && os.SameFile(st, pastas[i]) })
		if j < 0 {
			continue
		}
		ev := map[string]any{"ev": "projeto", "acao": "juntar", "projeto": ws[j].Caminho, "sai": sai.Caminho}
		if err := n.juntar(ws[j], sai); err != nil {
			ev["erro"] = err.Error()
		}
		n.evento(n.Casa, ev)
	}
	return nil
}

func (n *Nucleo) juntar(fica, sai RegWorkspace) error {
	reg, err := abrirRegistro(n.bancoDe(fica.Caminho))
	if err != nil {
		return err
	}
	defer reg.Fechar()
	if _, err := n.global.AbrirWorkspace(fica.Caminho, reg); err != nil { // o banco pode estar com o id do que sai
		return err
	}
	return n.global.EsquecerWorkspace(sai.ID)
}

// motivoDaPasta: "" = existe e dá para ler.
func motivoDaPasta(pasta string) string {
	d, err := os.Open(pasta)
	if err == nil {
		defer d.Close()
		if st, e := d.Stat(); e == nil && !st.IsDir() {
			return pastaSumiu
		}
		if _, err = d.Readdirnames(1); err == nil || errors.Is(err, io.EOF) {
			return ""
		}
	}
	if errors.Is(err, os.ErrPermission) {
		return pastaSemAcesso
	}
	// disco removido e servidor desligado também dizem "não existe": só sumiu se o lugar dela responde
	if _, raiz := os.Stat(filepath.VolumeName(pasta) + `\`); raiz == nil && errors.Is(err, os.ErrNotExist) {
		return pastaSumiu
	}
	return pastaForaDoAr
}

// fraseDaPasta: o motivo para o dono ler.
func fraseDaPasta(motivo string) string {
	switch motivo {
	case pastaSumiu:
		return "Essa pasta não existe mais."
	case pastaSemAcesso:
		return "O Windows não deixou ler essa pasta. Confira se a sua conta tem acesso a ela."
	}
	return "Essa pasta não respondeu. Confira se o disco ou a rede em que ela fica está ligado."
}

// quemEspera: a lista é pedida a toda hora e tem de ser rápida; o dono, que pediu uma pasta, espera mais.
type quemEspera bool

const (
	aLista quemEspera = false
	oDono  quemEspera = true
)

// noPrazo roda f, que mexe na pasta, e volta com tarde se ela não responder no prazo de quem espera. A que não respondeu
// não é tentada de novo enquanto o Windows ainda espera por ela, para não prender uma goroutine a cada pedido: a lista
// desiste na hora, e o dono espera a resposta que está a caminho.
func noPrazo[T any](n *Nucleo, pasta string, quem quemEspera, tarde T, f func() T) T {
	prazo := n.PrazoPasta
	if quem == oDono {
		prazo = n.PrazoDono
	}
	k, venceu := chavePasta(pasta), make(chan struct{})
	parar := n.Depois(prazo, func() { close(venceu) })
	defer parar()
	for {
		n.trava.Lock()
		presa := n.presas[k]
		n.trava.Unlock()
		if presa == nil {
			break
		}
		if quem == aLista {
			return tarde
		}
		select {
		case <-presa:
		case <-venceu:
			return tarde
		}
	}
	resposta, acabou := make(chan T, 1), make(chan struct{})
	go func() {
		v := f()
		resposta <- v
		n.trava.Lock()
		defer n.trava.Unlock()
		delete(n.presas, k)
		close(acabou)
	}()
	select {
	case v := <-resposta:
		return v
	case <-venceu:
	}
	n.trava.Lock()
	defer n.trava.Unlock()
	select {
	case <-acabou:
	default:
		n.presas[k] = acabou
	}
	return tarde
}

// ---------- ao subir ----------

const olharPastaCada = 30 * time.Second // a pasta que estava fora do ar quando o servidor subiu

// readotarProjetos carrega os projetos usados há pouco. O de pasta fora do ar não segura a subida: entra quando ela voltar.
func (n *Nucleo) readotarProjetos(ws []RegWorkspace) {
	responde := make([]bool, len(ws))
	var olhando sync.WaitGroup
	for i, w := range ws {
		olhando.Go(func() { responde[i] = n.pastaResponde(w) })
	}
	olhando.Wait()
	for i, w := range ws {
		if !responde[i] {
			n.evento(n.Casa, map[string]any{"ev": "servidor", "acao": "reconciliar", "projeto": w.Caminho, "erro": "a pasta não respondeu; o projeto entra quando ela voltar"})
		}
		n.readotarProjeto(w, responde[i])
	}
}

func (n *Nucleo) pastaResponde(w RegWorkspace) bool {
	return noPrazo(n, w.Caminho, aLista, false, func() bool { return n.VerPasta(w.Caminho) != pastaForaDoAr })
}

func (n *Nucleo) readotarProjeto(w RegWorkspace, responde bool) {
	if !responde {
		n.Depois(olharPastaCada, func() {
			n.fundo(func() {
				if _, err := n.continuaNaLista(w); err == nil {
					n.readotarProjeto(w, n.pastaResponde(w))
				}
			})
		})
		return
	}
	if _, err := os.Stat(n.bancoDe(w.Caminho)); err != nil {
		return
	}
	// sem AbrirWorkspace: reconciliar não conta como uso
	if _, err := n.abrirEspaco(w.Caminho, func(*Registro) (RegWorkspace, error) { return n.continuaNaLista(w) }); err != nil {
		n.evento(n.Casa, map[string]any{"ev": "servidor", "acao": "reconciliar", "projeto": w.Caminho, "erro": err.Error()})
	}
}

// continuaNaLista: enquanto a pasta não respondia, o dono pode ter tirado o projeto da lista ou apontado para outra.
func (n *Nucleo) continuaNaLista(w RegWorkspace) (RegWorkspace, error) {
	atual, err := n.workspace(w.ID)
	if err == nil && atual.Caminho != w.Caminho {
		err = fmt.Errorf("o projeto mudou para %s", atual.Caminho)
	}
	return atual, err
}

// ---------- listar ----------

func (n *Nucleo) listarProjetos() ([]projetoJSON, error) {
	ws, err := n.global.Workspaces(time.Time{})
	if err != nil {
		return nil, err
	}
	out := make([]projetoJSON, len(ws))
	var olhando sync.WaitGroup
	for i, w := range ws {
		p := projetoJSON{WS: w.ID, Nome: w.Nome, Caminho: w.Caminho, UsadoEm: w.UsadoEm, Aberto: n.aberto(w.ID) != nil}
		tarde := p
		tarde.Motivo = pastaForaDoAr
		olhando.Go(func() {
			out[i] = noPrazo(n, w.Caminho, aLista, tarde, func() projetoJSON {
				if p.Motivo = n.VerPasta(w.Caminho); p.Motivo != "" {
					return p
				}
				p.Existe = true
				c, err := n.contasDe(w)
				if err != nil {
					p.Erro = "Não consegui ler o histórico deste projeto. Abra o projeto para ver quem precisa de você."
					if errors.Is(err, errOutraVersao) {
						p.Erro = err.Error()
					}
					return p
				}
				p.Contas = &c
				return p
			})
		})
	}
	olhando.Wait()
	return out, nil
}

// aberto: o projeto, se este servidor já o carregou; nil = não. Nunca o abre.
func (n *Nucleo) aberto(ws string) *espaco {
	n.trava.Lock()
	defer n.trava.Unlock()
	return n.porID[ws]
}

var errOutraVersao = errors.New("O histórico deste projeto foi gravado por outra versão do compasso. Abra o projeto para ver quem precisa de você.")

func (n *Nucleo) bancoDe(pasta string) string { return filepath.Join(n.dados(pasta), "compasso.db") }

// contasDe não abre o projeto: o que está parado é lido no disco. Sem banco, ainda não há nada nele.
func (n *Nucleo) contasDe(w RegWorkspace) (contasProjeto, error) {
	if e := n.aberto(w.ID); e != nil {
		return n.contas(e.reg, e)
	}
	reg, fechar, err := lerRegistro(n.bancoDe(w.Caminho))
	if errors.Is(err, os.ErrNotExist) {
		return contasProjeto{}, nil
	} else if err != nil {
		return contasProjeto{}, err
	}
	defer fechar()
	if atual, err := reg.VersaoAtual(); err != nil {
		return contasProjeto{}, err
	} else if !atual {
		return contasProjeto{}, errOutraVersao
	}
	return n.contas(reg, nil)
}

// contas soma o que está gravado (perguntas e travados) com o que só o servidor sabe dos vivos. e nil = projeto que não está
// aberto aqui: dos agentes, só se confere se o processo existe.
func (n *Nucleo) contas(reg *Registro, e *espaco) (c contasProjeto, err error) {
	perguntas, err1 := reg.PerguntasAbertas()
	travados, err2 := reg.Travados()
	vivos, err3 := reg.AgentesVivos()
	if err := errors.Join(err1, err2, err3); err != nil {
		return c, err
	}
	precisam := map[int64]bool{}
	for _, id := range travados {
		precisam[id] = true
	}
	for _, a := range vivos {
		if e == nil {
			if a.PID != 0 && inicioProc(a.PID) == uint64(a.InicioProc) {
				c.Vivos++
				c.Parados++
			}
			continue
		}
		if !a.NaFila() {
			c.Vivos++
		}
		p := n.pendente(e, a)
		l, limite := n.limiteAgora(e, a)
		switch {
		case p.desde != "" || limite && !l.sozinho && !l.compasso:
			precisam[a.ID] = true
		case a.Estado == estadoAbrindo:
			if a.Papel == "ajudante" {
				c.Trabalham++
			}
		case !limite && p.parado == "" && !precisam[a.ID]:
			c.Trabalham++
		case !precisam[a.ID]:
			c.Parados++
		}
	}
	c.Precisam = perguntas + len(precisam)
	return c, nil
}

// ---------- conferir ----------

type gravaJSON struct {
	Arquivo string `json:"arquivo"` // relativo à pasta
	Como    string `json:"como"`    // cria, acrescenta (o resto do arquivo fica) ou move (para .compasso\legado)
}

type pastaConferida struct {
	Caminho   string      `json:"caminho"`
	Nome      string      `json:"nome"`
	WS        string      `json:"ws"`            // "" = não está na lista
	Era       string      `json:"era,omitempty"` // a pasta antiga do projeto WS, que mudou de lugar para esta
	Existe    bool        `json:"existe"`
	Motivo    string      `json:"motivo,omitempty"` // como em projetoJSON
	Recusa    string      `json:"recusa,omitempty"` // por que não dá para abrir, para o dono ler
	Instalado bool        `json:"instalado"`        // o .mcp.json já liga a pasta a este compasso
	Grava     []gravaJSON `json:"grava"`            // o que abrir vai gravar; vazio = nada
	dono      string      // o id de projeto que está no banco da pasta, na lista ou não
}

// conferirPasta diz o que abrir a pasta faria. Só lê.
func (n *Nucleo) conferirPasta(caminho string) (pastaConferida, error) {
	if !filepath.IsAbs(caminho) {
		return pastaConferida{}, errors.New("caminho: esperava o endereço completo da pasta")
	}
	caminho = filepath.Clean(caminho)
	c := pastaConferida{Caminho: caminho, Nome: filepath.Base(caminho), Grava: []gravaJSON{}}
	todos, err := n.global.Workspaces(time.Time{})
	if err != nil {
		return c, err
	}
	tarde := c
	tarde.Motivo, tarde.Recusa = pastaForaDoAr, fraseDaPasta(pastaForaDoAr)
	return noPrazo(n, caminho, oDono, tarde, func() pastaConferida {
		if c.Motivo = n.VerPasta(caminho); c.Motivo != "" {
			c.Recusa = fraseDaPasta(c.Motivo)
			return c
		}
		c.Existe = true
		if mesmaPasta(caminho, n.Casa) {
			c.Recusa = errPastaDoUsuario.Error()
			return c
		}
		c.dono = n.donoDaPasta(caminho)
		if w, ok := daPasta(todos, caminho, c.dono); ok {
			c.WS, c.Nome, c.Caminho = w.ID, w.Nome, w.Caminho
		}
		for _, w := range todos {
			if c.WS == "" && w.ID == c.dono && n.VerPasta(w.Caminho) != "" { // com a antiga no lugar, esta é uma cópia: projeto novo
				c.WS, c.Nome, c.Era = w.ID, w.Nome, w.Caminho
			}
		}
		c.Instalado = instalado(c.Caminho, n.Porta)
		c.Grava = n.oQueGrava(c.Caminho, c.Instalado)
		return c
	}), nil
}

// donoDaPasta: o id gravado no banco da pasta; "" = não há banco, ou ele não se deixa ler.
func (n *Nucleo) donoDaPasta(pasta string) string {
	reg, fechar, err := lerRegistro(n.bancoDe(pasta))
	if err != nil {
		return ""
	}
	defer fechar()
	id, _ := reg.WorkspaceID()
	return id
}

func (n *Nucleo) oQueGrava(pasta string, instalado bool) []gravaJSON {
	g := []gravaJSON{}
	por := func(arquivo string) {
		como := "cria"
		if migExiste(filepath.Join(pasta, arquivo)) {
			como = "acrescenta"
		}
		g = append(g, gravaJSON{arquivo, como})
	}
	if !instalado {
		por(".mcp.json")
		if _, _, aprovado, err := aprovacaoMCP(pasta); err != nil || !aprovado {
			por(`.claude\settings.local.json`)
		}
	}
	if !migExiste(n.bancoDe(pasta)) {
		por(`.compasso\`)
	}
	if n.Canal == "stable" && migExiste(dirNucleo(pasta)) {
		g = append(g, gravaJSON{`.nucleo\`, "move"})
	}
	return g
}

// ---------- abrir, procurar, fechar e esquecer ----------

type pedidoProjeto struct {
	WS      string `json:"ws"`
	Caminho string `json:"caminho"`
	Gravar  bool   `json:"gravar"` // o dono viu o que será gravado na pasta nova e aceitou
}

type projetoAberto struct {
	WS      string `json:"ws"`
	Nome    string `json:"nome"`
	Caminho string `json:"caminho"`
	Missao  string `json:"missao"`  // a mais recente (M3); "" = nenhuma ativa, e o app abre no Início
	Retomar bool   `json:"retomar"` // o app deve retomar o orquestrador dela, e só o dela
}

var errForaDaLista = recusado("Esse projeto não está mais na lista.")

// daLista: o projeto do pedido. 409, e não 404, para o app não confundir com um servidor antigo, sem a rota.
func (n *Nucleo) daLista(ws string) (RegWorkspace, error) {
	w, err := n.workspace(ws)
	if err != nil {
		return w, errForaDaLista
	}
	return w, nil
}

// abrirProjeto registra a pasta e renova o último uso. Não abre agente: quem pede é o app, pelo /api/orquestrador.
func (n *Nucleo) abrirProjeto(p pedidoProjeto) (v projetoAberto, err error) {
	if p.WS != "" {
		w, err := n.daLista(p.WS)
		if err != nil {
			return v, err
		}
		p.Caminho = w.Caminho
	}
	c, err := n.conferirPasta(p.Caminho)
	switch {
	case err != nil:
		return v, err
	case c.Recusa != "":
		return v, recusado("%s", c.Recusa)
	case c.WS == "" && len(c.Grava) > 0 && !p.Gravar:
		return v, recusado("Essa pasta é nova no compasso. Confira o que ele vai gravar nela e confirme.")
	case c.Era != "":
		if err := n.mudarDePasta(c.WS, c.Caminho); err != nil {
			return v, err
		}
	}
	if err := instalarSeFalta(n.Exe, n.Porta, c.Caminho); err != nil {
		return v, err
	}
	e, err := n.abrirPeloDono(c.Caminho)
	if err != nil {
		return v, err
	}
	if _, err := n.global.AbrirWorkspace(e.Caminho, e.reg); err != nil { // já carregado, o de cima não renova o uso
		return v, err
	}
	ms, err := e.reg.Missoes()
	if err != nil {
		return v, err
	}
	m, err := e.ultimaUsada(ms)
	if err != nil {
		return v, err
	}
	v = projetoAberto{WS: e.ID, Nome: e.Nome, Caminho: e.Caminho}
	if m.ID != 0 {
		v.Missao, v.Retomar = m.Codigo(), n.config().ProjetoRetomar
	}
	// os dois cliques no nucleo.exe e o "nucleo app -projeto=" partem do mesmo último projeto
	if err := gravarJSON(filepath.Join(n.dados(n.Casa), arqLancador), config{Ultimo: e.Caminho}); err != nil {
		n.evento(n.Casa, map[string]any{"ev": "projeto", "acao": "ultimo", "erro": err.Error()})
	}
	return v, nil
}

// procurarProjeto aponta um projeto da lista para a pasta nova dele. O histórico está dentro dela, e é por ele que se sabe
// que a pasta é a certa.
func (n *Nucleo) procurarProjeto(p pedidoProjeto) (v projetoAberto, err error) {
	w, err := n.daLista(p.WS)
	if err != nil {
		return v, err
	}
	c, err := n.conferirPasta(p.Caminho)
	switch {
	case err != nil:
		return v, err
	case c.Recusa != "":
		return v, recusado("%s", c.Recusa)
	case c.WS != "" && c.WS != w.ID:
		return v, recusado("Essa pasta é de outro projeto, %s. Escolha a de %s.", c.Nome, w.Nome)
	case c.dono == "":
		return v, recusado("Essa pasta não tem o histórico de %s. Para usá-la mesmo assim, como projeto novo, use Abrir pasta.", w.Nome)
	case c.dono != w.ID:
		return v, recusado("Essa pasta é de outro projeto. Escolha a de %s.", w.Nome)
	case c.WS == "":
		return v, recusado("%s continua em %s, e essa pasta é uma cópia. Para usar a cópia, como projeto novo, use Abrir pasta.", w.Nome, w.Caminho)
	case c.Era != "":
		if err := n.mudarDePasta(w.ID, c.Caminho); err != nil {
			return v, err
		}
	}
	return projetoAberto{WS: w.ID, Nome: w.Nome, Caminho: c.Caminho}, nil
}

// mudarDePasta: carregado, o servidor ainda usa o banco pelo caminho antigo (uma unidade de rede que trocou de letra).
func (n *Nucleo) mudarDePasta(ws, pasta string) error {
	w, err := n.workspace(ws)
	if err != nil {
		return err
	}
	mover := func() error {
		// a escolha é copiada antes e tirada do lugar antigo depois: se algo falhar no meio, o projeto não fica sem ela
		if err := n.levarContaDoProjeto(w.Caminho, pasta, false); err != nil {
			return err
		}
		if err := n.global.MoverWorkspace(ws, pasta); err != nil {
			return err
		}
		return n.levarContaDoProjeto(w.Caminho, pasta, true)
	}
	if e := n.aberto(ws); e != nil {
		return n.descarregar(e, mover)
	}
	return mover()
}

// fecharProjeto encerra os agentes do app só deste projeto, que continua na lista. Sem ninguém de pé, a pasta
// fica solta já; com alguém (do Windows Terminal, ou acabando), quando o último acabar.
func (n *Nucleo) fecharProjeto(p pedidoProjeto) (map[string]any, error) {
	if _, err := n.daLista(p.WS); err != nil {
		return nil, err
	}
	total := 0
	var err error
	if e := n.aberto(p.WS); e != nil { // o que não foi carregado não tem agente deste servidor
		n.trava.Lock()
		e.doDono = false
		n.trava.Unlock()
		total, err = n.encerrarNoApp([]*espaco{e})
		n.conferirPerguntasDe(e, 0)              // sem o orquestrador, o prazo delas para
		if e2 := n.soltarSeVazio(e); e2 != nil { // os agentes já foram: não é motivo para a tela dizer que não fechou
			n.evento(n.Casa, map[string]any{"ev": "projeto", "acao": "soltar", "projeto": e.Caminho, "erro": e2.Error()})
		}
	}
	return map[string]any{"encerrados": total}, err
}

// esquecerProjeto tira da lista e não apaga nada da pasta.
func (n *Nucleo) esquecerProjeto(p pedidoProjeto) (map[string]any, error) {
	w, err := n.daLista(p.WS)
	if err != nil {
		return nil, err
	}
	esquecer := func() error {
		err := n.global.EsquecerWorkspace(w.ID)
		if errors.Is(err, sql.ErrNoRows) { // outro pedido igual chegou antes
			return errForaDaLista
		}
		return err
	}
	if e := n.aberto(w.ID); e != nil {
		err = n.descarregar(e, esquecer)
	} else if c := noPrazo(n, w.Caminho, oDono, contasProjeto{}, func() contasProjeto { c, _ := n.contasDe(w); return c }); c.Vivos > 0 {
		err = temGente(w)
	} else { // pasta que sumiu ou que não se lê também sai: não há a quem perguntar
		err = esquecer()
	}
	return map[string]any{"ws": w.ID}, err
}

func temGente(w RegWorkspace) error {
	return recusado("%s ainda tem agente aberto. Feche o projeto antes.", w.Nome)
}

// descarregar solta o banco do projeto, se ninguém está de pé nele, depois de f mudar a lista. Ninguém abre no meio: quem
// cria ou reabre agente espera a mesma trava, e depois dela acha o banco fechado.
func (n *Nucleo) descarregar(e *espaco, f func() error) error {
	e.transicao.Lock()
	defer e.transicao.Unlock()
	// o banco pode ter ido embora com a pasta: aí vale quem este servidor acompanha
	if vivos, err := e.reg.AgentesVivos(); err == nil && len(vivos) > 0 || n.acompanha(e) {
		return temGente(e.RegWorkspace)
	}
	if err := f(); err != nil {
		return err
	}
	n.trava.Lock()
	if n.porID[e.ID] == e {
		n.esquecerEspaco(e)
	}
	n.trava.Unlock()
	return e.reg.Fechar()
}

// acompanha: há processo de agente do projeto seguro por este servidor.
func (n *Nucleo) acompanha(e *espaco) bool {
	n.trava.Lock()
	defer n.trava.Unlock()
	for k := range n.processos {
		if strings.HasPrefix(k, e.ID+"|") {
			return true
		}
	}
	return false
}

// ---------- HTTP ----------

func (n *Nucleo) projetosHTTP(w http.ResponseWriter, _ *http.Request) {
	itens, err := n.listarProjetos()
	responder(w, map[string]any{"itens": itens}, err)
}

func (n *Nucleo) conferirPastaHTTP(w http.ResponseWriter, r *http.Request) {
	c, err := n.conferirPasta(r.URL.Query().Get("caminho"))
	responder(w, c, n.paraHome(err))
}

// paraHome: o erro de um pedido da Home vai inteiro para a tela. Só passa o que foi escrito para o dono; o resto fica no log.
func (n *Nucleo) paraHome(err error) error {
	if err == nil || errors.Is(err, ErrRegTransicao) || errors.Is(err, errPastaDoUsuario) || errors.Is(err, errMCPSoLeitura) {
		return err
	}
	n.evento(n.Casa, map[string]any{"ev": "projeto", "acao": "pedido", "erro": err.Error()})
	var p *erroPreparar
	if errors.As(err, &p) {
		return errors.New(p.frase())
	}
	return errors.New("O compasso não conseguiu fazer isso agora. Tente de novo; se repetir, feche e abra o compasso.")
}

func projetoHTTP[T any](n *Nucleo, f func(pedidoProjeto) (T, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var p pedidoProjeto
		if !ler(w, r, &p) {
			return
		}
		if cmp.Or(p.WS, p.Caminho) == "" {
			http.Error(w, "esperava ws ou caminho", http.StatusBadRequest)
			return
		}
		v, err := f(p)
		responder(w, v, n.paraHome(err))
	}
}
