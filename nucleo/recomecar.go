package main

// Recomeçar a sessão de um agente de pé (POST /api/agente/recomecar): o processo é morto e a mesma conversa volta num
// processo novo. O ajudante vai direto a "abrindo" e segue dono da task, sem aviso nenhum. O orquestrador só é encerrado:
// quem o abre de novo é o app, pelo mesmo POST /api/orquestrador de sempre.

import (
	"database/sql"
	"errors"
	"path/filepath"
	"time"
)

func (n *Nucleo) recomecar(e *espaco, id int64) (RegAgente, error) {
	a, err := e.reg.Agente(id)
	if err != nil {
		return a, err
	}
	switch {
	case a.Estado == estadoAbrindo:
		return a, recusado("%s ainda está abrindo", a.Codigo())
	case a.Estado != estadoVivo || a.FecharEm != "":
		return a, recusado("%s não está aberto", a.Codigo())
	case a.Terminal != "app":
		return a, recusado("%s está num terminal fora do app", a.Codigo())
	}
	if err := n.cliBarrada("claude"); err != nil { // só ele volta a uma conversa; fechado agora, não abriria de novo
		return a, err
	}
	// tudo é conferido antes de matar: sem conversa para retomar, ele fica como está
	volta, err := n.conversaDoAberto(e, a)
	if err != nil {
		return a, err
	}
	if err := n.semApp(); err != nil {
		return a, err
	}
	if a.Papel == "orquestrador" {
		v := n.abertura(e, id)
		n.matar(e, a, v)
		n.fim(e, id, v, "saiu", nil)
		if a, err = e.reg.Agente(id); err == nil && a.Estado != estadoEncerrado {
			err = recusado("%s não fechou", a.Codigo())
		}
		return a, err
	}
	return n.recomecarAjudante(e, a, volta)
}

// conversaDoAberto: a paraRetomar de quem está aberto e vai ser fechado.
func (n *Nucleo) conversaDoAberto(e *espaco, a RegAgente) (retomada, error) {
	volta, err := n.paraRetomar(e, a)
	if errors.Is(err, sql.ErrNoRows) || errors.Is(err, ErrRegTransicao) {
		err = recusado("%s ainda não tem conversa para retomar: nada foi fechado", a.Codigo())
	}
	return volta, err
}

func (n *Nucleo) recomecarAjudante(e *espaco, a RegAgente, volta retomada) (RegAgente, error) {
	m, err := e.reg.Missao(a.MissaoID)
	if err != nil {
		return a, err
	}
	t, err := e.reg.Task(a.TaskID)
	if err != nil {
		return a, err
	}
	partes, err := moldeDe(e.dir, a.CLI)
	if err != nil {
		return a, err
	}
	if !ehClaude(partes[0]) {
		return a, recusado("%s usa a CLI %q, e só o claude volta a uma conversa", a.Codigo(), a.CLI)
	}
	if _, err := e.pastaParaAbrir(a); err != nil { // antes de matar
		return a, err
	}
	if _, err := n.agenteDoAjudante(claudeDe(a), e.Caminho, filepath.Join(e.dirTask(m, t), a.Codigo())); err != nil {
		return a, err
	}
	if volta.origem, err = e.origemDaSessao(a.ID, volta.sessao); err != nil {
		return a, err
	}
	deve, err := e.reg.DeveEntrega(a.ID)
	if err != nil {
		return a, err
	}
	deve = deve && !e.reaberto(a) // o reaberto conversa com o dono

	v := n.abertura(e, a.ID)
	var velho *processo
	var nova *aberturaAgente
	if a, err = n.mudar(e, a.ID, v, func() (RegAgente, error) {
		a, err := e.reg.Recomecar(a.ID)
		if err != nil {
			return a, err
		}
		velho, nova = n.tirar(e.chave(a.ID)), n.nasceu(e, a, time.Now())
		volta.segue = n.herdar(v, nova) && deve
		// o app só troca o terminal de quem ele soube que acabou; na mesma ordem de quem fecha e reabre
		n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: a.ID})
		return a, nil
	}); err != nil {
		return a, err
	}
	n.vida.Sair(v.chave)
	if velho != nil {
		velho.terminarJob()
		if err := velho.h.Matar(); err != nil {
			n.eventoAgente(e, a, "matar", err)
		}
		velho.soltar()
	}

	ab := n.aberturaDe(e, m, a, filepath.Join(e.dirTask(m, t), a.Codigo()))
	cmd, err := n.comandoAjudante(e, t, ab, partes, volta)
	if err == nil {
		l, _ := n.ligarMemoria(e, ab)
		err = n.abrirNoApp(l.no(cmd), ab)
	}
	if err != nil {
		n.falhou(e, a.ID, nova, motivoDeNaoAbrir(err)) // agora sim ele não está de pé: o orquestrador é avisado
	}
	return a, err
}

// herdar passa à abertura nova o que a velha sabia do dono, para ele não virar "parou sem entregar" no meio de uma conversa.
// segue = não estava parado à espera do dono: há o que continuar.
func (n *Nucleo) herdar(velha, nova *aberturaAgente) (segue bool) {
	n.trava.Lock()
	defer n.trava.Unlock()
	velha.par.desarmar()
	nova.par.conversa, nova.par.interrompeu = velha.par.conversa, velha.par.interrompeu
	return velha.conversa.ocupado || !velha.par.conversa
}

func (e *espaco) origemDaSessao(agente int64, sessao string) (string, error) {
	ss, err := e.reg.Sessoes(agente)
	for _, s := range ss {
		if s.SessionID == sessao {
			return s.Origem, nil
		}
	}
	return "resume", err
}
