package main

// A fila de ajudantes funcionando: quem entra, a conferência a cada 5 s, quem sai para abrir ou sem abrir, e o aviso de
// quem demora. A regra está em fila.go e o que se grava, em registro_fila.go.
//
// A travaFila cobre decidir e gravar; abrir terminal fica fora dela. Ordem das travas: travaFila, e.transicao, trava.

import (
	"cmp"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"
)

// naFila: um ajudante que espera, com o projeto dele. A fila é uma só para todos os projetos do servidor.
type naFila struct {
	e *espaco
	a RegAgente
}

// saindo: já saiu da fila no registro, com o prazo do olá correndo; falta abrir o terminal.
type saindo struct {
	naFila
	v *aberturaAgente
}

// lugarFila é o que se mostra de quem espera.
type lugarFila struct {
	posicao, total int
	motivo         string
	demorou        bool // passou do prazo do aviso
}

// pesagem: o que a regra olhou numa conferência.
type pesagem struct {
	m                     Medida
	c                     Config
	recentes, trabalhando int
}

// lugar de quem está na fila. false: não está, ou nenhuma conferência o viu ainda.
func (e *espaco) lugar(id int64) (l lugarFila, ok bool) {
	if ls := e.lugares.Load(); ls != nil {
		l, ok = (*ls)[id]
	}
	return l, ok
}

// projetos abertos no servidor, sempre na mesma ordem: ela desempata a fila.
func (n *Nucleo) projetos() []*espaco {
	n.trava.Lock()
	defer n.trava.Unlock()
	return slices.SortedFunc(maps.Values(n.porID), func(a, b *espaco) int { return cmp.Compare(a.ID, b.ID) })
}

// ---------- conferir ----------

// conferirFila roda a cada leitura da medida: abre quem já cabe e atualiza o lugar dos outros.
func (n *Nucleo) conferirFila() {
	saem, _ := n.mexerNaFila(func() error { return nil })
	n.abrirNoFundo(saem)
}

// mexerNaFila roda f com a trava da fila na mão e refaz a fila em seguida. Quem chamou abre os que saíram.
func (n *Nucleo) mexerNaFila(f func() error) ([]saindo, error) {
	n.travaFila.Lock()
	defer n.travaFila.Unlock()
	err := f()
	return n.acertarFila(), err
}

// acertarFila, com a travaFila na mão: tira quem cabe agora, guarda o lugar dos que ficam e avisa de quem demora.
func (n *Nucleo) acertarFila() (saem []saindo) {
	es := n.projetos()
	var erro error
	filas := make([][]naFila, len(es))
	for i, e := range es {
		as, err := e.reg.Fila()
		erro = errors.Join(erro, err)
		for _, a := range as {
			filas[i] = append(filas[i], naFila{e, a})
		}
	}
	fila := ordemDeChegada(filas)
	var k pesagem
	var motivos []string
	if len(fila) > 0 { // sem ninguém esperando, nem se lê a configuração
		var err error
		k, err = n.contar(es)
		erro = errors.Join(erro, err)
		doApp := make([]bool, len(fila))
		for i, x := range fila {
			doApp[i] = x.a.Terminal == "app"
		}
		motivos = motivosFila(k.m, k.c, k.recentes, k.trabalhando, doApp, n.semApp() == nil)
	}
	var ficam []naFila
	var porque []string
	for i, x := range fila {
		if motivos[i] == "" {
			s, err := n.retirar(x)
			if err == nil {
				saem = append(saem, s)
				n.eventoFila("abriu", x, "", k)
				continue
			}
			if !errors.Is(err, errServidorSaindo) {
				erro = errors.Join(erro, err)
			}
			motivos[i] = motivoMedindo // a próxima conferência, deste servidor ou do que vem, tenta de novo
		}
		ficam, porque = append(ficam, x), append(porque, motivos[i])
	}
	n.registrarErroFila(errors.Join(erro, n.guardarLugares(es, ficam, porque, k)))
	return saem
}

// registrarErroFila, com a travaFila na mão: uma vez, até mudar ou sumir, porque a conferência roda a cada 5 s.
func (n *Nucleo) registrarErroFila(erro error) {
	texto := ""
	if erro != nil {
		texto = erro.Error()
	}
	if texto != "" && texto != n.erroFila {
		n.evento(n.Casa, map[string]any{"ev": "fila", "acao": "conferir", "erro": texto})
	}
	n.erroFila = texto
}

// guardarLugares, com a travaFila na mão. O app só é chamado a reler a árvore quando muda o que ela mostra. O erro é o do
// aviso de quem demora; a próxima conferência tenta de novo.
func (n *Nucleo) guardarLugares(es []*espaco, ficam []naFila, motivos []string, k pesagem) (erro error) {
	novos := map[*espaco]map[int64]lugarFila{}
	for _, e := range es {
		novos[e] = map[int64]lugarFila{}
	}
	var mudaram []naFila
	for i, x := range ficam {
		antes, _ := x.e.lugar(x.a.ID)
		l := lugarFila{posicao: i + 1, total: len(ficam), motivo: motivos[i]}
		if esperaDe(x.a) >= time.Duration(k.c.FilaAvisoS)*time.Second {
			l.demorou = antes.demorou
			if !l.demorou {
				err := n.avisarDemora(x, l, k)
				l.demorou, erro = err == nil, errors.Join(erro, err)
			}
		}
		novos[x.e][x.a.ID] = l
		if antes.total = l.total; antes != l {
			mudaram = append(mudaram, x)
		}
	}
	for e, ls := range novos {
		e.lugares.Store(&ls)
	}
	for _, x := range mudaram {
		n.publicar(Evento{Tipo: "na_fila", WS: x.e.ID, Agente: x.a.ID})
	}
	return erro
}

// contar mede os que já estão abertos, em todos os projetos. Trabalhando é o ajudante com a task por entregar que não está
// parado nem com pergunta aberta: o que já entregou e segue aberto não segura a fila.
func (n *Nucleo) contar(es []*espaco) (k pesagem, erro error) {
	k.m, k.c = n.medida(), n.config()
	for _, e := range es {
		as, err := e.reg.AgentesVivos()
		erro = errors.Join(erro, err)
		for _, a := range as {
			if a.NaFila() {
				continue
			}
			vivo, _ := time.Parse(time.RFC3339, a.VivoEm)
			if a.Estado == "abrindo" || time.Since(vivo).Abs() < tempoRecente { // Abs: o relógio do Windows pode ter voltado
				k.recentes++
			}
			if a.Papel != "ajudante" {
				continue
			}
			t, err := e.reg.Task(a.TaskID)
			erro = errors.Join(erro, err)
			parado, _ := n.paradoAgora(e, a)
			if t.Estado == "delegada" && parado == "" && n.pendente(e, a).desde == "" {
				k.trabalhando++
			}
		}
	}
	return k, erro
}

// ordemDeChegada junta as filas dos projetos pela hora de entrada. Dentro de um projeto vale a ordem em que vieram: a hora
// tem segundos e muda com o relógio do Windows.
func ordemDeChegada(filas [][]naFila) (todos []naFila) {
	for {
		proxima, menor := -1, time.Time{}
		for i, f := range filas {
			if len(f) == 0 {
				continue
			}
			if em, _ := time.Parse(time.RFC3339, f[0].a.FilaEm); proxima < 0 || em.Before(menor) {
				proxima, menor = i, em
			}
		}
		if proxima < 0 {
			return todos
		}
		todos, filas[proxima] = append(todos, filas[proxima][0]), filas[proxima][1:]
	}
}

// ---------- sair para abrir ----------

var errServidorSaindo = recusado("o servidor está saindo: tente de novo")

// retirar, com a travaFila na mão, passa x da fila para "abrindo". Com o servidor saindo ele fica, e quem abre é o próximo.
func (n *Nucleo) retirar(x naFila) (saindo, error) {
	const chave = "fila"
	if !n.vida.Entrar(chave) {
		return saindo{}, errServidorSaindo
	}
	defer n.vida.Sair(chave)
	a, v, err := n.abrirAgente(x.e, func() (RegAgente, error) { return x.e.reg.AbrirDaFila(x.a.ID) })
	if _, visto := x.e.lugar(x.a.ID); visto && err == nil { // a tela o mostrava na fila
		n.publicar(Evento{Tipo: "na_fila", WS: x.e.ID, Agente: x.a.ID})
	}
	return saindo{naFila{x.e, a}, v}, err
}

// abrirSaindo abre o terminal de quem saiu da fila, sem esperar por ele. No erro o ajudante já ficou "falhou", com aviso.
func (n *Nucleo) abrirSaindo(s saindo) error {
	m, err := s.e.reg.Missao(s.a.MissaoID)
	t, erroTask := s.e.reg.Task(s.a.TaskID)
	partes, erroMolde := moldeDe(s.e.dir, s.a.CLI) // lido de novo: o clis.json pode ter mudado durante a espera
	if err = errors.Join(err, erroTask, erroMolde); err != nil {
		n.falhou(s.e, s.a.ID, s.v, "nao_abriu")
		return err
	}
	return n.lancar(s.e, m, t, s.a, s.v, partes)
}

func (n *Nucleo) abrirNoFundo(saem []saindo) {
	for _, s := range saem {
		n.fundo(func() {
			if err := n.abrirSaindo(s); err != nil {
				n.eventoAgente(s.e, s.a, "nao_abriu", err)
			}
		})
	}
}

// abrirAgora é o "Abrir mesmo assim" do dono: só aquele, sem medir e fora da ordem.
func (n *Nucleo) abrirAgora(e *espaco, id int64) (RegAgente, error) {
	var s saindo
	saem, err := n.mexerNaFila(func() error {
		a, err := e.reg.Agente(id)
		if err != nil {
			return err
		}
		if !a.NaFila() {
			return recusado("%s não está na fila", a.Codigo())
		}
		if a.Terminal == "app" {
			if err := n.semApp(); err != nil {
				return err
			}
		}
		k, _ := n.contar(n.projetos()) // só para o log
		if s, err = n.retirar(naFila{e, a}); err == nil {
			n.eventoFila("abriu", naFila{e, a}, "dono", k)
		}
		return err
	})
	n.abrirNoFundo(saem)
	if err != nil {
		return s.a, err
	}
	return s.a, n.abrirSaindo(s)
}

// reabrirNaVez é o "Reabrir" de vários de uma vez: só abre quem a fila deixaria abrir agora. Ele não entra nela: quem não
// cabe segue fechado, e o dono lê o motivo.
// shortcut: a conta e a abertura não ficam sob a mesma travaFila, e um c-delegate no mesmo instante pode abrir junto.
func (n *Nucleo) reabrirNaVez(e *espaco, id int64) (RegAgente, error) {
	es := n.projetos()
	k, err := n.contar(es)
	esperando := 0
	for _, x := range es {
		fila, erro := x.reg.Fila()
		esperando, err = esperando+len(fila), errors.Join(err, erro)
	}
	if err != nil {
		return RegAgente{}, err
	}
	if abrir, motivo := regraFila(k.m, k.c, k.recentes, k.trabalhando, esperando); !abrir {
		porque := "há gente na fila na frente dele"
		if motivo != "" {
			porque = porqueEspera(motivo, k.m, k.c)
		}
		return RegAgente{}, recusado("não abriu para respeitar a fila: %s", porque)
	}
	return n.reabrirAjudante(e, id)
}

// ---------- entrar ----------

// delegarNaFila é o fim do c-delegate com a fila ligada: o ajudante entra no fim da fila e ela é conferida na hora, então
// com espaço ele abre já. gravar põe a etapa, o task.md e a escolha no lugar.
func (n *Nucleo) delegarNaFila(c chamador, t RegTask, novo RegNovoAgente, gravar func(RegAgente) error) (string, error) {
	var aj RegAgente
	saem, err := n.mexerNaFila(func() (err error) {
		c.e.transicao.Lock()
		aj, err = c.e.reg.Delegar(t.ID, c.a.ID, novo)
		c.e.transicao.Unlock()
		if err != nil {
			return err
		}
		id := aj.ID
		if err = gravar(aj); err == nil {
			aj, err = c.e.reg.EntrarNaFila(id)
		}
		if err != nil {
			n.falhou(c.e, id, n.abertura(c.e, id), "nao_abriu")
		}
		return err
	})
	for _, s := range saem {
		if s.e == c.e && s.a.ID == aj.ID { // o erro dele volta na resposta, como sem a fila
			err = n.abrirSaindo(s)
			continue
		}
		n.abrirNoFundo([]saindo{s})
	}
	if aj.ID != 0 {
		n.atualizarMissao(c.e, c.m.ID)
	}
	if err != nil {
		return "", err
	}
	l, espera := c.e.lugar(aj.ID)
	if !espera { // abriu agora, ou na conferência que passou logo depois
		return textoAbrindo(aj, t), nil
	}
	k, _ := n.contar(n.projetos())
	n.eventoFila("entrou", naFila{c.e, aj}, l.motivo, k)
	return fmt.Sprintf("%s na fila para %s (%s/%s/%s), %dº de %d: %s. Ele abre sozinho: não delegue de novo nem fique consultando.%s",
		aj.Codigo(), t.Codigo, aj.CLI, aj.Modelo, aj.Effort, l.posicao, l.total, porqueEspera(l.motivo, k.m, k.c), n.quemFechar(c.e, c.m.ID, l.motivo)), nil
}

// jaNaFila: a recusa do c-delegate repetido. nil = a task não tem ninguém esperando.
func (e *espaco) jaNaFila(t RegTask) error {
	a, err := e.reg.AjudanteDaTask(t.ID)
	if err != nil || !a.NaFila() { // o erro, se houver, volta na delegação
		return nil
	}
	lugar := ""
	if l, ok := e.lugar(a.ID); ok {
		lugar = fmt.Sprintf(" (%dº de %d)", l.posicao, l.total)
	}
	return fmt.Errorf("%s já está na fila com o %s%s. Para trocar o texto ou o modelo, c-close e delegue de novo", t.Codigo, a.Codigo(), lugar)
}

// ---------- sair sem abrir ----------

// Os avisos de quem sai sem abrir; %s é o código do ajudante.
const (
	saiuFechado = "%s saiu da fila (c-close)"
	saiuDono    = "%s foi tirado da fila pelo dono antes de abrir: não refaça sem falar com ele"
	saiuApp     = "%s estava na fila e não abriu: o app foi fechado. Delegue de novo se ainda precisar"
	saiuParou   = "%s estava na fila e não abriu: o compasso parou. Delegue de novo se ainda precisar"
)

// naoAbriu é o que a árvore conta de quem saiu sem abrir: "dono", "orquestrador", "app" ou "parou". "" = não é o caso.
func (e *espaco) naoAbriu(a RegAgente) (string, error) {
	switch {
	case !a.SaiuSemAbrir():
		return "", nil
	case a.MotivoFim == "app":
		return "app", nil
	case a.MotivoFim == "sumiu":
		return "parou", nil
	}
	dono, err := e.reg.TemAviso(a.TaskID, fmt.Sprintf(saiuDono, a.Codigo()))
	if dono {
		return "dono", err
	}
	return "orquestrador", err
}

// fecharNaFila tira da fila quem ainda está nela. saiu = false: não está, ou acabou de sair para abrir.
func (n *Nucleo) fecharNaFila(e *espaco, id int64, aviso string) (antes, depois RegAgente, saiu bool, err error) {
	if antes, err = e.reg.Agente(id); err != nil || !antes.NaFila() {
		return antes, antes, false, err
	}
	saem, err := n.mexerNaFila(func() error {
		if antes, err = e.reg.Agente(id); err != nil || !antes.NaFila() { // abriu enquanto a trava não vinha
			return err
		}
		saiu = true
		depois, err = n.sairDaFila(e, antes, "c-close", aviso)
		return err
	})
	n.abrirNoFundo(saem)
	return antes, depois, saiu, err
}

// sairDaFila, com a travaFila na mão (ou com o projeto ainda carregando, que a conferência não vê). motivo é o do registro.
func (n *Nucleo) sairDaFila(e *espaco, a RegAgente, motivo, aviso string) (RegAgente, error) {
	k, _ := n.contar(n.projetos())
	v := n.abertura(e, a.ID)
	return n.mudar(e, a.ID, v, func() (RegAgente, error) {
		depois, err := e.reg.TirarDaFila(a.ID, motivo, fmt.Sprintf(aviso, a.Codigo()))
		if err == nil {
			n.eventoFila("saiu", naFila{e, a}, motivo, k)
			n.acabouDeAbrir(e, depois, v)
		}
		return depois, err
	})
}

// esvaziarFilaDoApp: o app vai fechar, e quem abriria nele sai da fila com aviso.
func (n *Nucleo) esvaziarFilaDoApp(es []*espaco) error {
	saem, err := n.mexerNaFila(func() (erro error) {
		for _, e := range es {
			as, err := e.reg.Fila()
			erro = errors.Join(erro, err)
			for _, a := range as {
				if a.Terminal == "app" {
					_, err := n.sairDaFila(e, a, "app", saiuApp)
					erro = errors.Join(erro, err)
				}
			}
		}
		return erro
	})
	n.abrirNoFundo(saem)
	return err
}

// reconciliarFila, ao subir e depois de readotar os vivos: sem o orquestrador de pé, quem esperava sai com aviso, para nada
// abrir de surpresa. Os outros seguem, e a conferência decide.
func (n *Nucleo) reconciliarFila(e *espaco) error {
	fila, err := e.reg.Fila()
	if err != nil {
		return err
	}
	for _, a := range fila {
		as, err := e.reg.Agentes(a.MissaoID)
		if err != nil {
			return err
		}
		if orq := orqAtual(as); orq.Estado == "vivo" || orq.Estado == "abrindo" {
			continue
		}
		if _, err := n.sairDaFila(e, a, "sumiu", saiuParou); err != nil {
			return err
		}
	}
	return nil
}

// ---------- o que se conta ao orquestrador e ao log ----------

func esperaDe(a RegAgente) time.Duration {
	em, _ := time.Parse(time.RFC3339, a.FilaEm)
	return time.Since(em)
}

// avisarDemora avisa o orquestrador uma vez por ajudante.
func (n *Nucleo) avisarDemora(x naFila, l lugarFila, k pesagem) error {
	avisou, err := x.e.reg.AvisarDemora(x.a.ID, fmt.Sprintf("%s espera há %s para abrir: %s. Ele continua na fila.%s",
		x.a.Codigo(), duracao(esperaDe(x.a)), porqueEspera(l.motivo, k.m, k.c), n.quemFechar(x.e, x.a.MissaoID, l.motivo)))
	if avisou {
		n.eventoFila("demorou", x, l.motivo, k)
		n.avisar(x.e, x.a.MissaoID)
	}
	return err
}

// quemFechar diz quais ajudantes da missão já entregaram e seguem abertos. O reaberto conversa com o dono e fica de fora;
// à espera do app, fechar não adianta.
func (n *Nucleo) quemFechar(e *espaco, missao int64, motivo string) string {
	as, err := e.reg.Agentes(missao)
	if err != nil || motivo == motivoApp {
		return ""
	}
	var codigos []string
	for _, a := range as {
		if a.Papel != "ajudante" || a.Estado != "vivo" || e.reaberto(a) {
			continue
		}
		if t, err := e.reg.Task(a.TaskID); err == nil && t.Estado != "delegada" {
			codigos = append(codigos, a.Codigo())
		}
	}
	if len(codigos) == 0 {
		return ""
	}
	return " Já entregaram e seguem abertos: " + strings.Join(codigos, ", ") + ". O c-close deles libera espaço."
}

// linhaFila é a do c-status: a medida, os limites e quem fechar. as são os agentes da missão.
func (n *Nucleo) linhaFila(e *espaco, as []RegAgente) string {
	i := slices.IndexFunc(as, RegAgente.NaFila)
	if i < 0 {
		return ""
	}
	l, _ := e.lugar(as[i].ID)
	return "fila de ajudantes: " + porqueEspera(l.motivo, n.medida(), n.config()) + "." + n.quemFechar(e, as[i].MissaoID, l.motivo) + "\n"
}

// eventoFila vai para o log do projeto: é com ele que se ajustam os números da regra. x é o ajudante ainda na fila.
func (n *Nucleo) eventoFila(acao string, x naFila, motivo string, k pesagem) {
	ev := map[string]any{"ev": "fila", "acao": acao, "agente": x.a.SessaoNome, "espera_s": int(esperaDe(x.a).Seconds()),
		"recentes": k.recentes, "trabalhando": k.trabalhando}
	if motivo != "" {
		ev["motivo"] = motivo
	}
	if t, err := x.e.reg.Task(x.a.TaskID); err == nil {
		ev["task"] = t.Codigo
	}
	switch {
	case k.m.Erro != nil:
		ev["medida"] = "falhou"
	case k.m.Total > 0: // zero: o servidor ainda está subindo
		ev["livre_gb"] = math.Round(10*float64(k.m.Livre)/gb) / 10
		if k.m.TemMedia {
			ev["processador"] = k.m.Processador
		}
	}
	n.evento(x.e.Caminho, ev)
}
