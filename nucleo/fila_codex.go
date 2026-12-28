package main

// O recado que acorda o ajudante em Codex. Ele não tem o "nucleo aguardar" do Claude: o recado vai para a fila que o próprio Codex tem
// por conversa, e o terminal aberto o pega em até uns 10 s. É a fila do "codex queue", mas pelo app-server, que também sabe
// tirar: ela fica em disco, e o recado que ninguém pegou (terminal fechado, interrompido por um Esc, no meio de um turno)
// acordaria a conversa quando alguém a retomasse. Por isso o que se põe se tira, até depois de o servidor cair. Conferido no 0.180.0.

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

const (
	esperaFilaCodex = 35 * time.Second
	// ele tira o recado da fila uns 0,5 s antes de o hook do começo chegar
	folgaFilaCodex = 5 * time.Second
	clienteFila    = "compasso-" // o começo do id que o recado leva, e que o Codex grava na conversa
)

// filaCodex: os recados postos e ainda não conferidos, em fila-codex.json na pasta do compasso no projeto: o id do recado e a
// conversa dele.
type filaCodex struct {
	mu sync.Mutex
	m  map[string]string
}

func (e *espaco) arqFilaCodex() string { return filepath.Join(e.dir, "fila-codex.json") }

func (e *espaco) mudarFilaCodex(f func(map[string]string)) error {
	g := &e.filaCodex
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.m == nil {
		g.m = map[string]string{}
	}
	f(g.m)
	if len(g.m) > 0 {
		return gravarJSON(e.arqFilaCodex(), g.m)
	}
	if err := os.Remove(e.arqFilaCodex()); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// lerFilaCodex: o servidor subiu, e o recado que o anterior deixou não acorda mais ninguém.
func (n *Nucleo) lerFilaCodex(e *espaco) {
	var m map[string]string
	err := lerJSON(e.arqFilaCodex(), &m)
	if errors.Is(err, os.ErrNotExist) {
		return
	}
	if err != nil {
		n.eventoFilaCodex(e, fmt.Errorf("%s ilegível: %w", e.arqFilaCodex(), err))
		return
	}
	e.filaCodex.m = m
	porConta := map[string]map[string]string{}
	for id, conversa := range m {
		doBanco, err := e.reg.ContaDaConversa(conversa)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			n.eventoFilaCodex(e, err)
		}
		conta := contaDo(usoCodex, RegAgente{Conta: doBanco})
		if porConta[conta] == nil {
			porConta[conta] = map[string]string{}
		}
		porConta[conta][id] = conversa
	}
	for conta, seus := range porConta {
		n.fundo(func() { n.limparFilaCodex(e, conta, seus, 0) })
	}
}

func (n *Nucleo) eventoFilaCodex(e *espaco, err error) {
	n.evento(e.Caminho, map[string]any{"ev": "limite", "acao": "fila_codex", "erro": err.Error()})
}

// limparFilaCodex tira estes, todos da mesma conta, que ninguém mais espera. Sem conseguir, tenta de novo como o esperasFim; depois, só quando o servidor subir.
func (n *Nucleo) limparFilaCodex(e *espaco, conta string, sobrou map[string]string, vez int) {
	ctx, parar := context.WithTimeout(n.ctx, prazoExame)
	defer parar()
	err := conversarCodex(ctx, n.envDaConta(separarConta(conta)), argsUsoCodex, func(f *falaCodex) error {
		f.experimental = true
		for id, conversa := range sobrou {
			if _, err := f.tirarDaFila(conversa, id); err != nil {
				return err
			}
			if err := e.mudarFilaCodex(func(m map[string]string) { delete(m, id) }); err != nil {
				return err
			}
			delete(sobrou, id)
		}
		return nil
	})
	if err == nil {
		return
	}
	n.eventoFilaCodex(e, fmt.Errorf("um recado pode ter ficado na fila do Codex: %w", err))
	if vez < len(esperasFim) {
		n.Depois(esperasFim[vez], func() { n.fundo(func() { n.limparFilaCodex(e, conta, sobrou, vez+1) }) })
	}
}

type postoNaFila struct {
	ID      string `json:"id"`
	Cliente string `json:"clientUserMessageId"`
}

func (f *falaCodex) porNaFila(conversa, id, texto string) error {
	var r struct {
		Posto postoNaFila `json:"queuedSubmission"`
	}
	err := f.resultado("thread/queue/add", map[string]any{"threadId": conversa, "clientUserMessageId": id,
		"input": []any{map[string]any{"type": "text", "text": texto, "text_elements": []any{}}}}, &r)
	if err == nil && r.Posto.ID == "" {
		err = errFormato
	}
	return err
}

// tirarDaFila: estava = o recado ainda estava lá, e ninguém o leu nem vai ler.
func (f *falaCodex) tirarDaFila(conversa, id string) (estava bool, err error) {
	var fila struct {
		Data []postoNaFila `json:"data"`
	}
	// shortcut: só a primeira página da fila; o recado é um só, e atrás de dezenas de outros não seria achado
	if err := f.resultado("thread/queue/list", map[string]any{"threadId": conversa}, &fila); err != nil {
		return false, err
	}
	for _, x := range fila.Data {
		if x.Cliente != id {
			continue
		}
		var r struct {
			Tirado *bool `json:"deleted"`
		}
		err := f.resultado("thread/queue/delete", map[string]any{"threadId": conversa, "queuedSubmissionId": x.ID}, &r)
		if err == nil && r.Tirado == nil {
			err = errFormato
		}
		return err == nil && *r.Tirado, err
	}
	return false, nil
}

// acordarCodex é o acordar de quem roda no Codex: põe o recado na fila, espera ele começar e tira o que não foi lido.
func (n *Nucleo) acordarCodex(e *espaco, aj RegAgente, t RegTask, v *aberturaAgente, texto string) (limite limiteAgente, err error) {
	if err := n.contaComPasta(usoCodex, aj.Conta, aj.Codigo()); err != nil {
		return limite, err
	}
	cod, ch := aj.Codigo(), &pedidoContinuar{texto: texto, pegou: true, comecou: make(chan struct{})}
	if _, err := n.mudar(e, aj.ID, v, func() (RegAgente, error) {
		limite, err = n.chamar(e, aj.ID, t, v, ch)
		return aj, err
	}); err != nil {
		return limite, err
	}
	defer func() {
		n.trava.Lock()
		defer n.trava.Unlock()
		if v.chamada == ch {
			v.chamada = nil
		}
	}()
	comecou, lido, err := n.mandarPelaFila(e, aj, ch)
	switch r := (recusaCodex{}); {
	case errors.As(err, &r):
		return limite, fmt.Errorf("%s não foi acordado: %s. Nada foi enviado", cod, r.motivo)
	case ehRecusaConta(err): // a frase dela já acaba em ponto
		return limite, fmt.Errorf("%s não foi acordado: %w Nada foi enviado", cod, err)
	case err != nil:
		return limite, fmt.Errorf("%s: não deu para saber se o recado chegou (%w). Veja no c-status se ele voltou a trabalhar antes de mandar de novo", cod, err)
	case comecou && lido:
		return limite, nil
	case comecou:
		return limite, fmt.Errorf("%s voltou a trabalhar por outro motivo antes de o pedido chegar: o recado não foi enviado", cod)
	case lido:
		return limite, fmt.Errorf("%s recebeu o pedido, mas o compasso não viu ele começar. Não mande de novo: peça ao dono para olhar o terminal dele", cod)
	case n.ctx.Err() != nil:
		return limite, fmt.Errorf("o servidor do compasso está reiniciando e o pedido não chegou ao %s: chame c-continue de novo", cod)
	}
	if aj, err = e.reg.Agente(aj.ID); err == nil {
		err = e.recusaRegistro(aj, t) // morreu nesse meio tempo
	}
	if err == nil {
		err = fmt.Errorf("%s não respondeu, e o recado foi retirado: nada foi enviado. Tente de novo em um minuto; se repetir, %s", cod, falarComDono)
	}
	return limite, err
}

// contaDeixaAcordar: a conta pode ter mudado desde que ele abriu, e no limite o recado só gastaria um pedido recusado.
func (n *Nucleo) contaDeixaAcordar(f *falaCodex, modelo string) error {
	uso, err := f.contaDaAssinatura()
	if err != nil {
		return err
	}
	cheia, volta := limiteCheio(UsoIA{Janelas: uso.janelas}, modelo)
	if !cheia {
		return nil
	}
	quando := ""
	if agora := n.horaLimite(); volta.After(agora) {
		quando = ", e só volta " + horaVolta(volta, agora)
	}
	return recusaCodex{"o limite da conta do Codex está cheio" + quando}
}

// mandarPelaFila confere a conta e entrega o recado, numa conversa só com o app-server. O erro que é uma recusaCodex, ou
// uma recusaConta, é de antes de o recado sair.
func (n *Nucleo) mandarPelaFila(e *espaco, aj RegAgente, ch *pedidoContinuar) (comecou, lido bool, err error) {
	s, err := e.reg.UltimaSessao(aj.ID)
	if err != nil {
		return false, false, recusaCodex{"não achei a conversa dele: " + err.Error()}
	}
	conta := contaDo(usoCodex, aj)
	assinatura, err := n.assinaturaParaAjudante(e, conta, e.Caminho)
	if err != nil {
		return false, false, err
	}
	// sem o n.ctx: o servidor que está saindo ainda tira o recado
	ctx, parar := context.WithTimeout(context.WithoutCancel(n.ctx), prazoExame+esperaFilaCodex+folgaFilaCodex)
	defer parar()
	espera := func(d time.Duration) bool {
		venceu := make(chan struct{})
		defer n.Depois(d, func() { close(venceu) })()
		select {
		case <-ch.comecou:
			return true
		case <-venceu:
		case <-n.ctx.Done():
		case <-ctx.Done():
		}
		return false
	}
	id, posto := clienteFila+uuid.NewString(), false
	err = conversarCodex(ctx, n.envDaConta(separarConta(conta)), append(argsUsoCodex[:len(argsUsoCodex):len(argsUsoCodex)], assinatura...), func(f *falaCodex) error {
		f.experimental = true
		if err := n.contaDeixaAcordar(f, aj.Modelo); err != nil {
			return err
		}
		// antes de pôr: se o servidor cair no meio, o próximo o tira
		if err := e.mudarFilaCodex(func(m map[string]string) { m[id] = s.SessionID }); err != nil {
			return recusaCodex{"não consegui gravar o pedido: " + err.Error()}
		}
		posto = true
		if err := f.porNaFila(s.SessionID, id, strings.TrimSpace(ch.texto)); err != nil {
			return err
		}
		comecou = espera(esperaFilaCodex)
		estava, err := f.tirarDaFila(s.SessionID, id)
		if err != nil {
			return err
		}
		lido = !estava
		comecou = comecou || lido && espera(folgaFilaCodex)
		return nil
	})
	if !posto {
		return false, false, n.recusaDe(conta, err)
	}
	if err != nil {
		n.fundo(func() { n.limparFilaCodex(e, conta, map[string]string{id: s.SessionID}, 0) })
		return comecou, false, err
	}
	if err := e.mudarFilaCodex(func(m map[string]string) { delete(m, id) }); err != nil {
		n.eventoFilaCodex(e, err)
	}
	return comecou, lido, nil
}
