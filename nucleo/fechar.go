package main

// Fechar agentes: pelo c-close, pelo botão do app e todos de uma vez, quando o app sai.

import (
	"database/sql"
	"errors"
	"fmt"
	"sync"
)

type argsID struct {
	ID string `json:"id" jsonschema:"id da task (005-slug ou só 005)"`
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
	switch {
	case aj.Pausado():
		msg = fmt.Sprintf("%s estava pausado: fechado sem abrir (task %s: %s).", aj.Codigo(), t.Codigo, t.Estado)
	case aj.NaFila():
		msg = fmt.Sprintf("%s saiu da fila; não chegou a abrir (task %s).", aj.Codigo(), t.Codigo)
	case depois.Estado != estadoVivo && aj.Estado != estadoAbrindo:
		msg = fmt.Sprintf("%s já estava encerrado; o painel dele sai do app (task %s: %s).", aj.Codigo(), t.Codigo, t.Estado)
	}
	for _, x := range abertos {
		msg += fmt.Sprintf(" %s segue aberto (reaberto pelo dono): não fechei.", x)
	}
	return msg, nil
}

// pedirFechamento fecha um agente: vivo tem a árvore morta, abrindo tem a abertura cancelada e o que já acabou só perde o
// painel. Quem está na fila sai dela. dono = o pedido veio da tela: muda só o texto do aviso. Devolve o agente como estava e
// como ficou.
func (n *Nucleo) pedirFechamento(e *espaco, id int64, dono bool) (antes, depois RegAgente, err error) {
	aviso := saiuFechado
	if dono {
		aviso = saiuDono
	}
	if antes, depois, saiu, err := n.fecharNaFila(e, id, aviso); saiu || err != nil {
		return antes, depois, err
	}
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
		case depois.Estado == estadoVivo:
		case antes.Estado == estadoAbrindo: // virou falhou agora; um olá atrasado é morto
			n.acabouDeAbrir(e, depois, v)
		default: // já tinha acabado: o evento faz o app reler a árvore e tirar o painel
			n.publicar(Evento{Tipo: depois.Estado, WS: e.ID, Agente: id})
			if antes.Pausado() { // a task pode ter ficado sem entrega
				n.avisar(e, depois.MissaoID)
			}
		}
		return depois, nil
	})
	if err == nil && depois.Estado == estadoVivo {
		n.fundo(func() { n.matar(e, antes, v) })
	}
	return antes, depois, err
}

// fecharJa é o fechar do dono que só volta com o fim gravado, como o do orquestrador ao arquivar.
func (n *Nucleo) fecharJa(e *espaco, id int64) error {
	_, a, err := n.pedirFechamento(e, id, true)
	if err != nil || a.Estado != estadoVivo {
		return err
	}
	v := n.abertura(e, id)
	n.matar(e, a, v)
	n.fim(e, id, v, "saiu", nil)
	return nil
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
			if a.DePe() {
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

// encerrarNoApp acaba com os agentes dos projetos es que rodam em terminais do app: todos, quando ele vai fechar, ou um só
// (projetos.go). Só volta com as transcrições copiadas. A fila sai antes: senão ela andaria com o lugar dos que vão acabar.
func (n *Nucleo) encerrarNoApp(es []*espaco) (total int, err error) {
	n.trava.Lock()
	for _, e := range es { // os avisos de quem acaba agora não podem trazer de volta um orquestrador pausado
		e.fechando = true
	}
	n.trava.Unlock()
	err = n.esvaziarFilaDoApp(es)
	type quem struct {
		e  *espaco
		id int64
	}
	vistos := map[quem]bool{}
	// de novo até não aparecer ninguém: um orquestrador pode ter delegado enquanto os outros acabavam
	for novos := true; novos; {
		novos = false
		var fins sync.WaitGroup
		for _, e := range es {
			vivos, e2 := e.reg.AgentesVivos()
			err = errors.Join(err, e2)
			for _, a := range vivos {
				if a.Terminal != "app" || vistos[quem{e, a.ID}] {
					continue
				}
				vistos[quem{e, a.ID}], novos = true, true
				fins.Go(func() { n.fim(e, a.ID, n.abertura(e, a.ID), "app", nil) })
			}
		}
		fins.Wait()
	}
	return len(vistos), err
}
