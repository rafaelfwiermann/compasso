package main

// Avisos ao orquestrador: as mensagens pendentes e a espera por elas (GET /interno/aguardar).

import (
	"context"
	"fmt"
	"strings"
	"time"
)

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
