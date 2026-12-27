package main

// A volta do limite da conta. O Claude Code continua sozinho quem ele ficou esperando (limite.go); daqui saem os outros: a
// semana, quem ele desistiu de esperar, quem perdeu a hora e todos os do Codex, que não espera. Cada leitura nova do uso (limites_ligar.go) dá uma rodada: com
// espaço nas 5 horas e na semana, o orquestrador recebe um aviso só e os ajudantes são acordados um de cada vez, pelo caminho
// do c-continue. Cada passo recomeça do que está guardado e da última leitura, e por isso nada se perde nem se repete se o
// servidor reiniciar no meio.

import (
	"cmp"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	entreAcordados = 30 * time.Second // dá tempo de ver o limite acabar de novo antes de gastar com o próximo
	// o orquestrador continua primeiro; passado isto, os ajudantes não esperam mais por ele
	esperaOrquestrador = 3 * time.Minute
	janela5hDura       = 5 * time.Hour
	// quem não começou neste tempo depois do recado está com o menu do limite na tela (sem ele, começa em menos de 1 s)
	menuSegura = 5 * time.Second
)

// horaLimite: o relógio de tudo que se compara com a hora da leitura do uso, e do prazo das perguntas (o teste troca).
func (n *Nucleo) horaLimite() time.Time { return n.uso.leitor.agora() }

// ---------- quem parou, guardado ----------

// paradoLimite: um agente parado pelo limite, em limite.json na pasta do compasso no projeto. Sai quando ele volta a
// trabalhar ou deixa de ter o que fazer.
type paradoLimite struct {
	Marca    string    `json:"marca"` // a da abertura: reaberto, a parada não vale mais
	Situacao string    `json:"situacao"`
	Sozinho  bool      `json:"sozinho,omitempty"`
	Motivo   string    `json:"motivo,omitempty"`
	Volta    time.Time `json:"volta,omitzero"`
	Desde    time.Time `json:"desde"`
	Hook     time.Time `json:"hook,omitzero"`
	Voltou   bool      `json:"voltou,omitempty"`  // continuou sozinho, e o orquestrador ainda não sabe
	Contado  time.Time `json:"contado,omitzero"`  // quando entrou no aviso da volta
	Tentado  bool      `json:"tentado,omitempty"` // o compasso tentou acordá-lo e não conseguiu: não insiste
}

func (p paradoLimite) igual(o paradoLimite) bool {
	horas := p.Volta.Equal(o.Volta) && p.Desde.Equal(o.Desde) && p.Hook.Equal(o.Hook) && p.Contado.Equal(o.Contado)
	p.Volta, p.Desde, p.Hook, p.Contado = o.Volta, o.Desde, o.Hook, o.Contado
	return horas && p == o
}

// guardaLimite: os parados de um projeto, por id do agente. O mu vem antes da trava do Nucleo.
type guardaLimite struct {
	mu sync.Mutex
	m  map[int64]paradoLimite
}

func (g *guardaLimite) de(id int64) (paradoLimite, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	p, ok := g.m[id]
	return p, ok
}

func (g *guardaLimite) ids() []int64 {
	g.mu.Lock()
	defer g.mu.Unlock()
	return slices.Sorted(maps.Keys(g.m))
}

func (e *espaco) arqLimite() string { return filepath.Join(e.dir, "limite.json") }

func (n *Nucleo) lerParados(e *espaco) {
	e.parados.m = map[int64]paradoLimite{}
	err := lerJSON(e.arqLimite(), &e.parados.m)
	if err == nil && e.parados.m != nil || errors.Is(err, os.ErrNotExist) {
		return
	}
	e.parados.m = map[int64]paradoLimite{} // ilegível: vale o que as conversas disserem
	n.evento(e.Caminho, map[string]any{"ev": "limite", "acao": "ler", "erro": fmt.Sprintf("%s ilegível: %v", e.arqLimite(), err)})
}

// guardarParado troca o que se guarda de um agente; f devolve false para tirá-lo.
func (n *Nucleo) guardarParado(e *espaco, id int64, f func(p *paradoLimite, tinha bool) bool) {
	g := &e.parados
	g.mu.Lock() // até gravar: quem grava por último grava o mais novo
	defer g.mu.Unlock()
	antes, tinha := g.m[id]
	p := antes
	if fica := f(&p, tinha); fica && !(tinha && p.igual(antes)) {
		g.m[id] = p
	} else if !fica && tinha {
		delete(g.m, id)
	} else {
		return
	}
	if err := gravarJSON(e.arqLimite(), g.m); err != nil {
		n.evento(e.Caminho, map[string]any{"ev": "limite", "acao": "guardar", "erro": err.Error()})
	}
}

// anotarLimite guarda a situação de agora. sozinho = se ele saiu da parada, foi o Claude Code que o fez continuar.
func (n *Nucleo) anotarLimite(e *espaco, a RegAgente, v *aberturaAgente, sozinho bool) {
	n.guardarParado(e, a.ID, func(p *paradoLimite, tinha bool) bool {
		n.trava.Lock()
		l, marca := v.lim, v.marca
		n.trava.Unlock()
		if l.situacao == "" {
			p.Voltou = true
			return tinha && p.Marca == marca && sozinho && p.Contado.IsZero()
		}
		novo := paradoLimite{Marca: marca, Situacao: l.situacao, Sozinho: l.sozinho, Motivo: l.motivo, Volta: l.volta, Desde: l.desde, Hook: l.hook}
		if p.Marca == marca && p.Desde.Equal(l.desde) && !p.Voltou { // a mesma parada
			novo.Contado, novo.Tentado = p.Contado, p.Tentado
		}
		*p = novo
		return true
	})
}

// restaurarLimite: o servidor subiu. O que estava guardado vale até a conversa dizer outra coisa; ela não conta tudo (a
// nota velha, o Enter que falta).
func (n *Nucleo) restaurarLimite(e *espaco, a RegAgente, v *aberturaAgente) {
	p, ok := e.parados.de(a.ID)
	n.trava.Lock()
	ok = ok && !p.Voltou && p.Marca == v.marca
	trabalhando := v.conversa.ocupado
	if ok && !trabalhando {
		l := &v.lim
		l.situacao, l.sozinho, l.motivo, l.volta, l.desde, l.hook = p.Situacao, p.Sozinho, p.Motivo, p.Volta, p.Desde, p.Hook
	}
	n.trava.Unlock()
	if ok && trabalhando {
		n.anotarLimite(e, a, v, true)
	}
}

// ---------- o que a leitura prova ----------

// leituraDaVolta: a última leitura desta conta, se serve de prova. Desligada, velha, que falhou ou sem uma das duas janelas da
// conta, não. O Codex tem planos de uma janela só.
func (n *Nucleo) leituraDaVolta(conta string) (UsoIA, bool) {
	u := n.uso.leitor.Lida(conta)
	_, tem5h := u.daConta(janela5h)
	_, temSemana := u.daConta(janelaSemana)
	return u, (tem5h && temSemana || u.IA == usoCodex && (tem5h || temSemana)) && !u.Velha && u.SemLeitura == "" && n.config().UsoLigado
}

func (u UsoIA) daConta(nome string) (JanelaUso, bool) {
	i := slices.IndexFunc(u.Janelas, func(j JanelaUso) bool { return j.Nome == nome && j.Grupo == "" })
	if i < 0 {
		return JanelaUso{}, false
	}
	return u.Janelas[i], true
}

// limiteCheio: se alguma janela que vale para o modelo está cheia, e quando a última delas renova (zero = não se sabe).
func limiteCheio(u UsoIA, modelo string) (cheia bool, volta time.Time) {
	modelo = strings.ToLower(modelo)
	for _, j := range u.Janelas {
		// o grupo é o nome de tela do modelo ("Opus 4.5") e o modelo é o id ("claude-opus-4-5") ou o apelido ("opus")
		vale := j.Grupo == "" || slices.ContainsFunc(strings.Fields(strings.ToLower(j.Grupo)), func(p string) bool {
			return p != "claude" && len(p) > 3 && strings.Contains(modelo, p)
		})
		if vale && j.Usado >= 100 {
			cheia = true
			if j.Volta.After(volta) {
				volta = j.Volta
			}
		}
	}
	return cheia, volta
}

// voltou: a leitura prova que o limite que parou este agente já voltou.
func (p paradoLimite) voltou(u UsoIA, modelo string) bool {
	if cheia, _ := limiteCheio(u, modelo); cheia || u.Quando.Before(p.Desde) {
		return false
	}
	if p.Voltou || !p.Volta.IsZero() {
		return p.Voltou || !u.Quando.Before(p.Volta)
	}
	// sem a hora: a janela de 5 horas de agora tem de ser outra, que começou depois da parada
	j, _ := u.daConta(janela5h)
	return j.Volta.IsZero() || j.Volta.Add(-janela5hDura).After(p.Desde)
}

// ---------- o que fazer com cada um ----------

type destinoVolta int

const (
	voltaFora    destinoVolta = iota // não tem mais o que fazer, ou conversa com o dono: esquecer
	voltaDepois                      // agora não: espera resposta do dono, ou já se tentou
	voltaEspera                      // o limite dele ainda não voltou
	voltaSozinho                     // o Claude Code o faz continuar, ou já fez
	voltaAcorda
	voltaPrecisa // só com alguém mandando
	voltaFechado // a janela fechou enquanto esperava
)

type fatosVolta struct {
	modelo   string
	vivo     bool
	trabalho bool   // ainda deve algo: a entrega ou, no orquestrador, a missão
	pergunta bool   // diálogo aberto na tela
	impede   string // por que o compasso não o acorda
}

func (p paradoLimite) destino(u UsoIA, f fatosVolta) (destinoVolta, string) {
	switch {
	case !f.trabalho || p.Voltou && !f.vivo:
		return voltaFora, ""
	case !p.voltou(u, f.modelo):
		return voltaEspera, ""
	case !f.vivo:
		return voltaFechado, ""
	case p.Voltou || p.Sozinho:
		return voltaSozinho, ""
	case f.pergunta || p.Tentado:
		return voltaDepois, ""
	case p.Situacao == limiteCancelada:
		return voltaPrecisa, "a espera foi cancelada no terminal dele"
	case f.impede != "":
		return voltaPrecisa, f.impede
	}
	return voltaAcorda, ""
}

// impedeVolta: por que o compasso não faz este agente continuar; "" = faz.
func (n *Nucleo) impedeVolta(e *espaco, a RegAgente) string {
	if codex, err := e.emCodex(a); err == nil && codex { // quem o acorda é sempre o compasso: vale a opção de agora
		if !n.config().LimiteContinuar {
			return "continuar sozinho está desligado nas Configurações"
		}
		return ""
	}
	opcao, err := e.abertoSozinho(a)
	acorda := false
	if err == nil {
		acorda, err = e.temAguardar(a)
	}
	switch {
	case err != nil:
		return "não deu para ler a configuração dele: " + err.Error()
	case !opcao || !n.config().LimiteContinuar:
		return "continuar sozinho está desligado nas Configurações, ou estava quando ele abriu"
	case !acorda:
		return "foi aberto por uma versão antiga: " + falarComDono
	}
	return ""
}

// comVolta diz se o compasso o fará continuar, para quem vai mostrar ou descrever a parada. Passada a hora por muito tempo, a
// leitura não está conseguindo provar a volta: ele precisa de alguém.
func (n *Nucleo) comVolta(e *espaco, a RegAgente, l limiteAgente) limiteAgente {
	if l.situacao != "" {
		l.codex, _ = e.emCodex(a)
	}
	if l.situacao == "" || l.sozinho || l.situacao == limiteCancelada || l.volta.IsZero() || n.horaLimite().Sub(l.volta) > demoraVolta ||
		n.semApp() != nil || !n.config().UsoLigado || e.reaberto(a) { // sem app ninguém lê
		return l
	}
	p, _ := e.parados.de(a.ID)
	l.compasso = !p.Tentado && n.impedeVolta(e, a) == ""
	return l
}

type naVolta struct {
	paradoLimite
	e       *espaco
	a       RegAgente
	t       RegTask
	v       *aberturaAgente
	conta   string // de quem é o limite
	destino destinoVolta
	motivo  string
}

// paradosNaVolta: quem está guardado no projeto, com o que fazer de cada um pela leitura da conta dele. Esquece quem não conta mais.
func (n *Nucleo) paradosNaVolta(e *espaco, lidas map[string]UsoIA) (ps []naVolta) {
	for _, id := range e.parados.ids() {
		x, err := n.olharNaVolta(e, id, lidas)
		switch {
		case err != nil: // fica guardado: a próxima leitura tenta de novo
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "limite", "id": id, "erro": err.Error()})
		case x.destino == voltaFora:
			n.guardarParado(e, id, func(p *paradoLimite, tinha bool) bool { return tinha && !p.igual(x.paradoLimite) }) // parou de novo agora: fica
		default:
			ps = append(ps, x)
		}
	}
	return ps
}

func (n *Nucleo) olharNaVolta(e *espaco, id int64, lidas map[string]UsoIA) (x naVolta, err error) {
	x = naVolta{e: e, v: n.abertura(e, id)}
	if x.a, err = e.reg.Agente(id); err != nil {
		return x, err
	}
	x.conta = contaDo(usoClaude, x.a)
	if codex, err := e.emCodex(x.a); err == nil && codex {
		x.conta = contaDo(usoCodex, x.a)
	}
	u := lidas[x.conta]
	f := fatosVolta{modelo: x.a.Modelo, vivo: x.a.Estado == estadoVivo}
	if s, err := e.reg.UltimaSessao(id); err == nil && s.Modelo != "" { // o id que o Claude Code diz que usa
		f.modelo = s.Modelo
	}
	if x.a.Papel == "ajudante" {
		if x.t, err = e.reg.Task(x.a.TaskID); err != nil {
			return x, err
		}
	}
	if f.trabalho, err = x.trabalho(f.vivo); err != nil {
		return x, err
	}
	if f.vivo {
		n.acertarPelaLeitura(e, x.a, x.v, u, f.modelo)
		n.trava.Lock()
		marca, p := x.v.marca, x.v.pendencia()
		n.trava.Unlock()
		f.pergunta, f.impede = p.desde != "" || p.trava != "", n.impedeVolta(e, x.a)
		x.paradoLimite, _ = e.parados.de(id)
		f.trabalho = f.trabalho && x.Marca == marca && !e.reaberto(x.a)
	} else {
		x.paradoLimite, _ = e.parados.de(id)
	}
	x.destino, x.motivo = x.paradoLimite.destino(u, f)
	return x, nil
}

// trabalho: ele ainda deve algo. O ajudante cuja janela fechou sozinha conta enquanto ninguém pegou a task.
func (x naVolta) trabalho(vivo bool) (bool, error) {
	switch {
	case x.a.Papel != "ajudante":
		return vivo, nil
	case vivo:
		return x.e.reg.DeveEntrega(x.a.ID)
	}
	ultimo, err := x.e.reg.AjudanteDaTask(x.t.ID)
	return x.t.Estado == "sem_entrega" && ultimo.ID == x.a.ID && x.a.MotivoFim != "c-close", err
}

// acertarPelaLeitura: a leitura sabe a hora que o erro não disse, e a da semana cheia, que é mais tarde que a das 5 horas.
func (n *Nucleo) acertarPelaLeitura(e *espaco, a RegAgente, v *aberturaAgente, u UsoIA, modelo string) {
	p, _ := e.parados.de(a.ID)
	cheia, volta := limiteCheio(u, modelo)
	n.trava.Lock()
	l := &v.lim
	antes := *l
	if l.situacao != "" && !u.Quando.Before(l.desde) {
		switch {
		case cheia && volta.After(l.volta):
			l.volta = volta
		case l.volta.IsZero() && p.voltou(u, modelo):
			l.volta = u.Quando
		}
		l.perdeuAVolta(n.horaLimite())
	}
	depois := *l
	n.trava.Unlock()
	n.contarLimite(e, a, v, antes, depois, false)
}

// ---------- a rodada ----------

// conferirVolta começa a rodada, se já não há uma andando.
func (n *Nucleo) conferirVolta() {
	n.trava.Lock()
	ja := n.uso.acordando
	n.uso.acordando = true
	n.trava.Unlock()
	if !ja {
		n.fundo(n.rodadaVolta)
	}
}

func (n *Nucleo) rodadaVolta() {
	if n.passoVolta() {
		n.Depois(entreAcordados, func() { n.fundo(n.rodadaVolta) })
		return
	}
	n.trava.Lock()
	n.uso.acordando = false
	n.trava.Unlock()
}

// passoVolta faz uma coisa só: um aviso ou um ajudante acordado. false = não há mais o que fazer com estas leituras.
func (n *Nucleo) passoVolta() bool {
	lidas := map[string]UsoIA{}
	for _, conta := range append([]string{usoClaude, usoCodex}, n.uso.leitor.outras()...) {
		if u, serve := n.leituraDaVolta(conta); serve {
			lidas[conta] = u
		}
	}
	if len(lidas) == 0 {
		return false
	}
	var todos []naVolta
	for _, e := range n.projetos() {
		todos = append(todos, n.paradosNaVolta(e, lidas)...)
	}
	// alguém parou depois da leitura da conta dele: ela já não prova nada, e a fila dessa conta para até a próxima
	for _, x := range todos {
		if !x.Voltou && x.Desde.After(lidas[x.conta].Quando) {
			delete(lidas, x.conta)
		}
	}
	for i := range todos {
		if _, prova := lidas[todos[i].conta]; !prova {
			todos[i].destino, todos[i].motivo = voltaEspera, ""
		}
	}
	slices.SortStableFunc(todos, func(a, b naVolta) int { return a.Desde.Compare(b.Desde) })
	orqs, ajs := map[missaoVolta]*naVolta{}, map[missaoVolta][]naVolta{}
	var ordem []missaoVolta
	for _, x := range todos {
		m := missaoVolta{x.e, x.a.MissaoID}
		if orqs[m] == nil && ajs[m] == nil {
			ordem = append(ordem, m)
		}
		if x.a.Papel == "orquestrador" {
			orqs[m] = &x
		} else {
			ajs[m] = append(ajs[m], x)
		}
	}
	for _, m := range ordem {
		if n.avisarVolta(m, orqs[m], ajs[m]) {
			return true
		}
	}
	espera := false
	for _, x := range todos {
		if x.destino != voltaAcorda || x.a.Papel != "ajudante" {
			continue
		}
		if o := orqs[missaoVolta{x.e, x.a.MissaoID}]; o != nil && !o.Voltou && o.segue() && n.horaLimite().Sub(o.Contado) < esperaOrquestrador {
			espera = true
			continue
		}
		n.acordarNaVolta(x)
		return true
	}
	return espera
}

type missaoVolta struct {
	e  *espaco
	id int64
}

func (x naVolta) doCodex() bool {
	ia, _ := separarConta(x.conta)
	return ia == usoCodex
}

// segue: com o limite de volta, ele continua sem ninguém mandar.
func (x naVolta) segue() bool { return x.destino == voltaSozinho || x.destino == voltaAcorda }

// avisarVolta manda ao orquestrador da missão o aviso único da volta, que também é o que o acorda se ele parou. Sem
// orquestrador de pé nem pausado (o aviso traz este de volta), ou com ele parado sem poder continuar, o aviso espera. false = nada a dizer.
// orq nil = ele não parou pelo limite.
func (n *Nucleo) avisarVolta(m missaoVolta, orq *naVolta, ajs []naVolta) bool {
	if orq != nil && !orq.segue() {
		return false
	}
	e := m.e
	as, err := e.reg.Agentes(m.id)
	if err != nil {
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "limite", "erro": err.Error()})
		return false
	}
	if !slices.ContainsFunc(as, func(a RegAgente) bool { return a.Papel == "orquestrador" && (a.Estado == estadoVivo || a.Pausado()) }) {
		return false
	}
	agora := n.horaLimite()
	acordar := orq != nil && orq.destino == voltaAcorda
	texto, tem := textoDaVolta(acordar, ajs, agora)
	manda := tem || acordar && orq.Contado.IsZero()
	var contar []naVolta
	if orq != nil {
		contar = append(contar, *orq)
	}
	if manda {
		if err := e.reg.AvisarVolta(m.id, texto); err != nil {
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "limite", "erro": err.Error()})
			return false
		}
		contar = append(contar, ajs...)
	}
	for _, x := range contar {
		if x.destino == voltaEspera || x.destino == voltaDepois {
			continue
		}
		n.guardarParado(e, x.a.ID, func(p *paradoLimite, tinha bool) bool {
			if !p.Desde.Equal(x.Desde) { // parou de novo agora
				return tinha
			}
			if manda && p.Contado.IsZero() {
				p.Contado = agora
			}
			return tinha && !p.Voltou && x.destino != voltaFechado
		})
	}
	if manda {
		n.evento(e.Caminho, map[string]any{"ev": "limite", "acao": "voltou", "missao": m.id, "texto": texto})
		n.avisar(e, m.id)
		if acordar {
			n.Depois(menuSegura, func() { n.fecharMenu(e, orq.a, orq.v) })
		}
	}
	return manda
}

// fecharMenu pede ao app um Esc no terminal de quem não começou. Quando não vai esperar o limite (faltam mais de 24 horas, ou
// a opção está desligada), o Claude Code deixa um menu aberto, e o recado só entra quando ele fecha. O Esc não escolhe
// opção nem apaga o texto pela metade; em quem o Claude Code vai continuar, cancelaria a espera, e por isso não vai.
func (n *Nucleo) fecharMenu(e *espaco, a RegAgente, v *aberturaAgente) {
	n.trava.Lock()
	l := v.lim
	levou := a.Papel != "ajudante" || v.chamada != nil && v.chamada.pegou
	menu := levou && (l.situacao == limiteEsperando || l.situacao == limiteParou) && !l.sozinho && !v.conversa.ocupado && v.pendencia().desde == ""
	n.trava.Unlock()
	if !menu || a.Terminal != "app" { // no Windows Terminal, só o dono fecha
		return
	}
	n.eventoAgente(e, a, "fechar_menu", nil)
	n.publicar(Evento{Tipo: "fechar_menu", WS: e.ID, Agente: a.ID})
}

// textoDaVolta: o aviso ao orquestrador. tem = há algum ajudante de quem ele ainda não sabe.
func textoDaVolta(orqParado bool, ajs []naVolta, agora time.Time) (texto string, tem bool) {
	por := map[destinoVolta][]string{}
	for _, x := range ajs {
		if !x.Contado.IsZero() {
			continue
		}
		s := x.a.Codigo()
		switch {
		case x.destino == voltaEspera && !x.Volta.IsZero():
			s += " (volta " + horaVolta(x.Volta, agora) + ")"
		case x.destino == voltaFechado:
			s += " (task " + x.t.Codigo + ")"
		case x.motivo != "":
			s += " (" + x.motivo + ")"
		}
		por[x.destino] = append(por[x.destino], s)
		tem = tem || x.destino != voltaEspera && x.destino != voltaDepois
	}
	texto = "O limite da conta voltou."
	if !slices.ContainsFunc(ajs, func(x naVolta) bool { return !x.doCodex() && x.Contado.IsZero() && x.destino != voltaEspera }) {
		texto = "O limite da conta do Codex voltou."
	}
	if orqParado {
		texto = "O limite da conta voltou; siga de onde parou."
	}
	for _, x := range []struct {
		d    destinoVolta
		diz  string
		mais string
	}{
		{voltaSozinho, "Continuam sozinhos: ", ""},
		{voltaAcorda, "O compasso faz continuar, um de cada vez: ", " Não chame c-continue para eles."},
		{voltaPrecisa, "Precisam de você (c-continue): ", ""},
		{voltaFechado, "A janela fechou enquanto esperavam; se ainda precisar, delegue de novo: ", ""},
		{voltaEspera, "Ainda no limite: ", ""},
	} {
		if quem := por[x.d]; len(quem) > 0 {
			texto += " " + x.diz + strings.Join(quem, ", ") + "." + x.mais
		}
	}
	return texto, tem
}

func textoSiga(t RegTask) string {
	return fmt.Sprintf(recadoVolta+"%s de onde parou. Confira o que já está pronto antes de refazer.\n", t.Codigo)
}

const naoContinuouNaVolta = "não continuou depois que o limite voltou: %s"

// acordarNaVolta acorda um ajudante. Se não der e ele seguir parado, o orquestrador fica sabendo, e não se tenta de novo.
func (n *Nucleo) acordarNaVolta(x naVolta) {
	_, err := n.acordar(x.e, x.a, x.t, textoSiga(x.t))
	n.eventoAgente(x.e, x.a, "limite_acordou", err)
	n.trava.Lock()
	parado := x.v.lim.situacao != ""
	n.trava.Unlock()
	if err == nil || !parado || n.ctx.Err() != nil {
		return
	}
	n.guardarParado(x.e, x.a.ID, func(p *paradoLimite, tinha bool) bool {
		if p.Desde.Equal(x.Desde) {
			p.Tentado, p.Contado = true, cmp.Or(p.Contado, n.horaLimite())
		}
		return tinha
	})
	n.avisarDoParado(x.e, x.a, x.v, fmt.Sprintf(naoContinuouNaVolta, strings.TrimPrefix(textoRecusa(err), x.a.Codigo()+" ")))
}
