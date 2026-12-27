package main

// Avisos ao orquestrador: as mensagens pendentes. E a espera que acorda um agente parado (GET /interno/aguardar).

import (
	"context"
	"fmt"
	"strings"
	"time"
)

// Como os avisos chegam: marcaAviso em cada um, e na entrega o caminho para lê-la. abreAviso é o que o hook escreve antes
// deles (e o que a conversa na tela reconhece).
const (
	abreAviso      = "Aviso do compasso (não é erro):\n"
	marcaAviso     = "⚠ "
	marcaDaEntrega = "\n  → leia com c-result("
)

// avisos: as mensagens pendentes do orquestrador, já marcadas como entregues.
func (e *espaco) avisos(agente int64, via string) (string, error) {
	ms, err := e.reg.EntregarMensagens(agente, via)
	var b strings.Builder
	for _, m := range ms {
		b.WriteString(marcaAviso + m.Texto)
		if t, err := e.reg.Task(m.TaskID); err == nil && m.Tipo == "entrega" {
			fmt.Fprintf(&b, marcaDaEntrega+"%q)", t.Codigo)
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

func (s *espera) acordar() {
	select {
	case s.sinal <- struct{}{}:
	default:
	}
}

// avisar refaz o missao.md e acorda quem espera aviso da missão, ou o orquestrador pausado. A mensagem já está no registro:
// sem ninguém esperando, fica pendente.
func (n *Nucleo) avisar(e *espaco, missao int64) {
	n.atualizarMissao(e, missao)
	n.chamarPausado(e, missao)
	n.trava.Lock()
	defer n.trava.Unlock()
	for k, s := range n.esperas {
		if s.missao == missao && strings.HasPrefix(k, e.ID+"|") {
			s.acordar()
		}
	}
}

// aguardar segura até haver aviso ou, no ajudante, recado do orquestrador (continuar.go). marca é a da abertura que o
// pediu. sair = o hook deve terminar sem acordar ninguém (agente encerrado ou reaberto, ou outro aguardar tomou o lugar); os
// dois vazios = acabou a espera, peça de novo.
func (n *Nucleo) aguardar(ctx context.Context, e *espaco, a RegAgente, marca string) (aviso string, sair bool, err error) {
	k := e.chave(a.ID)
	eu := &espera{missao: a.MissaoID, sinal: make(chan struct{}, 1), fora: make(chan struct{})}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	if a.Papel == "ajudante" && marca != v.marca { // sobrou de outra abertura: não toma o lugar do desta
		n.trava.Unlock()
		return "", true, nil
	}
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
	olhada := func() {} // a próxima olhada de quem segura o aviso no limite
	defer func() { olhada() }()
	for {
		if a, err = e.reg.Agente(a.ID); err != nil {
			return "", false, err
		}
		if !a.DePe() {
			return "", true, nil
		}
		if ctx.Err() != nil { // quem pediu já foi: não gastar o aviso com ele
			return "", false, nil
		}
		switch {
		case a.Papel == "ajudante":
			aviso, sair = n.recado(e, a, marca)
		case n.seguraAviso(e, a.ID): // o aviso fica pendente. Olha de novo: a hora passa sem nenhum hook
			olhada()
			olhada = n.Depois(olharLimiteCada, eu.acordar)
		case !n.vaiAvisar(v): // pausado neste instante: o aviso fica para quando ele voltar
			sair = true
		default:
			if aviso, err = n.avisos(e, a.ID, "rewake"); aviso == "" {
				n.naoAvisou(v)
			}
		}
		if err != nil || sair || aviso != "" {
			return aviso, sair, err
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
