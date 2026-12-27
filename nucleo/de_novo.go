package main

// Agente que cai ao abrir (issue #171): sai com erro nos primeiros segundos, sem ter falado com o compasso. Acontece quando
// o Claude Code se atualiza e troca os arquivos dele nessa hora. O compasso abre o mesmo comando de novo, uma vez; só a
// segunda queda conta como fim. Vale para orquestrador e ajudante, venha a notícia do fim do processo ou do app.
//
// shortcut: só para quem está no app; o Windows Terminal não tem quem reabra a janela. Tratar se alguém ainda o usar.
// shortcut: a espera mora na memória; se o servidor recarregar nela, o prazo do olá vence e o orquestrador é avisado.

import (
	"errors"
	"time"
)

const (
	cedoDemais = 15 * time.Second // o mesmo NA_HORA do app (falhas.ts)
	// Medido no caso da issue: o claude.exe novo ficou pronto 7,8 s depois da queda. Com os 30 s que o app ainda espera pelo
	// programa (aberturas.ts), cabe no Prazo do olá.
	esperaDeNovo = 15 * time.Second
)

// caiuAoAbrir é a regra. falou: já deu sinal, já é a segunda vez, ou alguém mexeu nele (aberturaAgente.firme).
func caiuAoAbrir(a RegAgente, falou bool, codigo int, durou time.Duration) bool {
	return codigo != 0 && durou < cedoDemais && !falou && a.Terminal == "app" && a.FecharEm == "" && !a.NaFila() && a.DePe()
}

// firmar: daqui em diante, a queda desta abertura é fim.
func (n *Nucleo) firmar(v *aberturaAgente) {
	n.trava.Lock()
	defer n.trava.Unlock()
	v.firme = true
}

// largar solta o processo que acabou; o job leva os netos.
func (n *Nucleo) largar(e *espaco, id int64) {
	if p := n.tirar(e.chave(id)); p != nil {
		p.terminarJob()
		p.soltar()
	}
}

// tentarDeNovo, com e.transicao na mão: se a queda foi ao abrir, o agente volta a "abrindo", sem aviso e com a task como
// está, e o comando sai de novo daqui a pouco. a é como ele estava; false = é o fim dele.
func (n *Nucleo) tentarDeNovo(e *espaco, a RegAgente, v *aberturaAgente, pid, codigo int) (RegAgente, bool, error) {
	var durou time.Duration // sem olá, nem chegou a viver
	if a.Estado == estadoVivo {
		durou = time.Since(procHora(uint64(a.InicioProc)))
	}
	n.trava.Lock()
	falou := v.pronto || v.firme
	n.trava.Unlock()
	if !caiuAoAbrir(a, falou, codigo, durou) {
		return a, false, nil
	}
	caiu := a
	caiu.PID, caiu.CodigoSaida = pid, &codigo
	if a.Estado == estadoVivo {
		var err error
		if a, err = e.reg.VoltarAAbrir(a.ID); err != nil {
			return caiu, false, err
		}
	}
	n.largar(e, a.ID)
	n.eventoAgente(e, caiu, "caiu_ao_abrir", nil)
	nova := n.nasceu(e, a, time.Now())
	n.herdar(v, nova)
	n.trava.Lock()
	nova.marca, nova.comeca, nova.firme, nova.caido = v.marca, v.comeca, true, pid // o comando é o mesmo: os hooks dele levam a marca de antes
	n.trava.Unlock()
	n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: a.ID}) // o app só troca o terminal de quem ele soube que acabou
	n.Depois(esperaDeNovo, func() { n.fundo(func() { n.abrirDeNovo(e, a.ID, nova) }) })
	return a, true, nil
}

// abrirDeNovo: acabou a espera. Fechado nela, o agente já não está "abrindo", e nada abre.
func (n *Nucleo) abrirDeNovo(e *espaco, id int64, v *aberturaAgente) {
	semApp := n.semApp()
	a, err := n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Agente(id)
		if err != nil {
			return a, err
		}
		if a.Estado != estadoAbrindo {
			return a, regRecusa(a, "abrindo de novo")
		}
		if _, err := e.pastaParaAbrir(a); err != nil {
			return a, err
		}
		n.eventoAgente(e, a, "abrindo_de_novo", semApp)
		if semApp != nil {
			return a, nil
		}
		chave, err := n.darChave(e, a, 0) // a da primeira vez morreu com a abertura dela
		if err == nil {
			n.publicar(Evento{Tipo: "abrir", WS: e.ID, Agente: id, chave: chave})
		}
		return a, err
	})
	motivo := motivoDeNaoAbrir(err)
	switch {
	case motivo == semPasta: // é recusa também: antes da transição, que desiste calada
		n.eventoAgente(e, a, "abrindo_de_novo", err)
	case errors.Is(err, ErrRegTransicao):
		return
	case err != nil:
		n.eventoAgente(e, a, "abrindo_de_novo", err)
	case semApp == nil:
		return
	}
	n.falhou(e, id, v, motivo)
}

type quedaNoApp struct {
	WS      string `json:"ws"`
	Agente  int64  `json:"agente"`
	PID     int    `json:"pid"`
	Codigo  int    `json:"codigo"`
	Digitou bool   `json:"digitou"` // o dono escreveu no terminal: ele viu, e a queda pode ter sido ele
}

// caiuNoApp: o app viu o processo sair logo ao abrir. Ele sabe o que o servidor não sabe: a queda de antes do olá e se o
// dono digitou. true = o servidor abre de novo; a notícia pode chegar antes ou depois da do fim do processo.
func (n *Nucleo) caiuNoApp(q quedaNoApp) (bool, error) {
	e, err := n.espacoID(q.WS)
	if err != nil {
		return false, err
	}
	deNovo, desistir, err := n.receberQueda(e, q)
	if desistir != nil {
		n.falhou(e, q.Agente, desistir, "nao_abriu")
	}
	return deNovo, err
}

// receberQueda: desistir é a segunda tentativa já marcada que o dono, ao digitar, dispensou.
func (n *Nucleo) receberQueda(e *espaco, q quedaNoApp) (deNovo bool, desistir *aberturaAgente, err error) {
	e.transicao.Lock()
	defer e.transicao.Unlock()
	a, err := e.reg.Agente(q.Agente)
	if err != nil {
		return false, nil, err
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	marcada := v.caido != 0 && v.caido == q.PID // o fim do processo chegou antes
	n.trava.Unlock()
	switch {
	case marcada && q.Digitou:
		return false, v, nil
	case marcada:
		return a.Estado == estadoAbrindo, nil, nil
	case a.Estado == estadoVivo && a.PID != q.PID: // de outra abertura
		return false, nil, nil
	case q.Digitou:
		n.firmar(v)
		return false, nil, nil
	}
	if _, deNovo, err = n.tentarDeNovo(e, a, v, q.PID, q.Codigo); deNovo {
		n.vida.Sair(v.chave)
		n.vida.Sair(v.abrindo())
	}
	return deNovo, nil, err
}
