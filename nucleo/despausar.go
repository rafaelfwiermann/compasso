package main

// A volta de um agente pausado: pelo dono (POST /api/agente/continuar), pelo c-continue e, no orquestrador, sozinho, quando
// chega um aviso. É a mesma conversa num processo novo, com chave nova. Enquanto o Claude não dá sinal ele está voltando, e o que
// der errado o deixa pausado de novo, com o motivo.

import (
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// despausar é o continuar do dono: ele volta parado, como estava. Pedido de novo enquanto volta, não abre outro.
func (n *Nucleo) despausar(e *espaco, id int64) (RegAgente, error) {
	a, err := e.reg.Agente(id)
	switch {
	case err != nil || a.Voltando():
		return a, err
	case !a.Pausado():
		return a, recusado("%s não está pausado", a.Codigo())
	case a.Papel == "orquestrador":
		a, err = n.abrirOrquestradorPausado(e, a)
	default:
		a, err = n.voltarAjudante(e, id, false)
	}
	if errors.Is(err, ErrRegTransicao) { // o outro clique chegou primeiro
		if x, erro := e.reg.Agente(id); erro == nil && x.Voltando() {
			return x, nil
		}
	}
	return a, err
}

// abrirOrquestradorPausado: o mesmo caminho do app, mas quem manda abrir o terminal é o servidor, como no ajudante.
func (n *Nucleo) abrirOrquestradorPausado(e *espaco, a RegAgente) (RegAgente, error) {
	id := a.ID
	if err := n.semApp(); err != nil {
		return a, err
	}
	m, err := e.reg.Missao(a.MissaoID)
	if err != nil {
		return a, err
	}
	if m.Estado == estadoArquivada {
		return a, missaoArquivada(m.Num)
	}
	if _, err := n.orquestrador(pedidoOrq{Projeto: e.Caminho, Missao: m.Codigo(), Terminal: "app"}); err != nil {
		return a, err
	}
	v := n.abertura(e, id)
	a, err = n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Agente(id)
		if err != nil || a.Estado != estadoAbrindo {
			return a, err
		}
		chave, err := n.darChave(e, a, 0)
		if err == nil {
			n.publicar(Evento{Tipo: "abrir", WS: e.ID, Agente: id, chave: chave})
		}
		return a, err
	})
	if err != nil {
		n.falhou(e, id, v, "nao_abriu")
	}
	return a, err
}

// ---------- o ajudante como estava ----------

// antesDaPausa: o que se sabia do ajudante ao ser pausado, para ele não virar "parou sem entregar" à toa nem deixar de virar.
type antesDaPausa struct {
	interrompeu, conversa bool // o dono, como na parada
	deve                  bool // a entrega
	avisado               bool // o orquestrador já soube que ele parou
	parou                 time.Time
}

// donoAntesDaPausa: se o dono interrompeu o ajudante ou falava com ele. Pela memória ou, reiniciado o servidor, pela conversa.
func (n *Nucleo) donoAntesDaPausa(e *espaco, a RegAgente) (interrompeu, conversa bool, err error) {
	interrompeu, falou, err := e.donoNaConversa(a)
	if err != nil {
		return false, false, fmt.Errorf("não deu para ler a conversa do %s e saber se o dono está nela: %w", a.Codigo(), err)
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	interrompeu = interrompeu || v.par.interrompeu
	return interrompeu, interrompeu || falou || v.par.conversa, nil
}

// lerAntesDaPausa roda antes de o registro mudar, e completa a volta: a origem da sessão fica como era, para ele não passar por
// reaberto.
func (n *Nucleo) lerAntesDaPausa(e *espaco, a RegAgente, volta *retomada) (p antesDaPausa, err error) {
	volta.pausa = true
	if volta.origem, err = e.origemDaSessao(a.ID, volta.sessao); err != nil {
		return p, err
	}
	if p.interrompeu, p.conversa, err = n.donoAntesDaPausa(e, a); err != nil {
		return p, err
	}
	if p.deve, err = e.reg.EsperaEntrega(a); err != nil {
		return p, err
	}
	p.deve = p.deve && !e.retomada(a)
	f, err := lerFimDe(volta.arquivo, false)
	if err != nil {
		return p, err
	}
	if p.parou = f.turno; !p.parou.IsZero() {
		p.avisado, err = e.reg.ParadaAvisada(a, p.parou.Add(-folgaAvisada))
	}
	return p, err
}

func (n *Nucleo) herdarDaPausa(v *aberturaAgente, antes antesDaPausa, seguir bool) {
	n.trava.Lock()
	defer n.trava.Unlock()
	v.seguindo = seguir
	p := &v.par
	p.interrompeu, p.conversa = antes.interrompeu, antes.conversa
	if seguir || antes.conversa || !antes.deve {
		return
	}
	p.deve = true
	if antes.avisado {
		p.motivo, p.avisada, p.desde = motivoStop, true, antes.parou.Format(time.RFC3339)
	}
}

// ---------- c-continue ----------

// seguirPausado traz o ajudante de volta já mandando seguir. O recado espera no registro, e ele o recebe no c-my-task.
func (n *Nucleo) seguirPausado(e *espaco, a RegAgente, t RegTask, recado string) (string, error) {
	cod := a.Codigo()
	espera, err := e.reg.EsperaEntrega(a)
	if err != nil {
		return "", err
	}
	if !espera {
		return "", jaEntregou(a, t)
	}
	interrompeu, conversa, err := n.donoAntesDaPausa(e, a)
	switch {
	case err != nil:
		return "", err
	case interrompeu:
		return "", errors.New(cod + " está pausado e " + doDonoInterrompido)
	case conversa || e.retomada(a):
		return "", errors.New(cod + " está pausado e " + doDonoConversa)
	}
	if _, err := n.voltarAjudante(e, a.ID, true); err != nil {
		return "", err
	}
	if recado != "" {
		if err := e.reg.CriarMensagem(RegMensagem{MissaoID: a.MissaoID, ParaID: a.ID, Tipo: "texto", TaskID: t.ID, Texto: "Recado do orquestrador: " + recado}); err != nil {
			return "", fmt.Errorf("%s está voltando da pausa, mas o recado não foi gravado: %w", cod, err)
		}
	}
	return fmt.Sprintf("%s estava pausado e está abrindo de novo para seguir a task %s. O aviso da entrega chega sozinho; se ele não voltar, você é avisado.", cod, t.Codigo), nil
}

// naoVoltou: quem voltava da pausa parou no caminho. O dono vê na tela; o orquestrador só fica sabendo se foi ele que pediu.
func (n *Nucleo) naoVoltou(e *espaco, a RegAgente, v *aberturaAgente) {
	n.trava.Lock()
	avisa := v.seguindo && a.Pausado() && a.PausaFalha != ""
	n.trava.Unlock()
	if !avisa {
		return
	}
	if err := e.reg.AvisarNaoVoltou(a.ID); err != nil {
		n.eventoAgente(e, a, "nao_voltou", err)
	}
}

// ---------- o orquestrador volta sozinho ----------

// podeChamar: há um app para abrir o terminal, e ele não está fechando os do projeto. Com a trava na mão.
func (n *Nucleo) podeChamar(e *espaco) bool { return n.vendoApp > 0 && !e.fechando }

// chamarPausados: um app se conectou, ou o dono abriu o projeto, e pode haver aviso que chegou enquanto não havia quem abrisse o
// terminal.
func (n *Nucleo) chamarPausados(es ...*espaco) {
	n.trava.Lock()
	for _, e := range es {
		e.fechando = false
	}
	n.trava.Unlock()
	for _, e := range es {
		e.chamados.Clear()
	}
	n.chamarTodos(es)
}

// chamarTodos olha cada missão ativa: chamarPausado decide quem volta.
func (n *Nucleo) chamarTodos(es []*espaco) {
	n.fundo(func() {
		for _, e := range es {
			ms, err := e.reg.Missoes()
			if err != nil {
				n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "chamar_pausado", "erro": err.Error()})
			}
			for _, m := range ms {
				if m.Estado == "ativa" {
					n.chamarPausado(e, m.ID)
				}
			}
		}
	})
}

// chamarPausado traz de volta o orquestrador da missão, se ele está pausado e há aviso para ele. O aviso não se perde: fica
// pendente, e quem o entrega é o mesmo hook de sempre. Pode ser chamado com e.transicao na mão: abrir fica para o fundo.
func (n *Nucleo) chamarPausado(e *espaco, missao int64) {
	a, err := e.reg.Orquestrador(missao)
	if err != nil || !a.Pausado() {
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "chamar_pausado", "erro": err.Error()})
		}
		return
	}
	n.fundo(func() {
		ms, err := e.reg.Pendentes(a.ID)
		if err != nil {
			n.eventoAgente(e, a, "chamar_pausado", err)
			return
		}
		n.trava.Lock()
		pode := n.podeChamar(e)
		n.trava.Unlock()
		if len(ms) == 0 || !pode {
			return
		}
		if !n.config().PausadoVolta {
			n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: a.ID}) // a tela relê a árvore, que diz quantos avisos esperam
			return
		}
		// uma tentativa por aviso: a falha também passa por aqui, e ele tentaria para sempre
		ultimo := ms[len(ms)-1].ID
		if ja, _ := e.chamados.Swap(a.ID, ultimo); ja == ultimo {
			return
		}
		_, err = n.despausar(e, a.ID)
		n.eventoAgente(e, a, "chamar_pausado", err)
		if err == nil || n.semApp() != nil {
			return
		}
		if err := e.reg.GuardarFalha(a.ID, textoRecusa(err)); err != nil { // ninguém está esperando a resposta: a tela é que diz
			n.eventoAgente(e, a, "chamar_pausado", err)
			return
		}
		n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: a.ID})
	})
}
