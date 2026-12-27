package main

// c-continue: o orquestrador manda um ajudante parado continuar. Ninguém escreve no terminal: quem o acorda é o "nucleo
// aguardar" que o hook de fim de turno deixou esperando. O recado fica na abertura do ajudante, em memória, só enquanto a
// ferramenta espera que o levem: não sobra para outra abertura nem para outro ajudante.

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	maxRecado = 2000 // letras
	// o aguardar que perdeu o servidor leva uns segundos para voltar a ligar
	esperaAcordar = 15 * time.Second

	falarComDono = `peça ao dono para escrever "continue" no terminal dele`
)

type argsContinuar struct {
	ID     string `json:"id" jsonschema:"id da task (005-slug ou só 005) ou o código do ajudante (A3)"`
	Recado string `json:"recado,omitempty" jsonschema:"opcional, até 2000 letras: o que ele precisa saber para seguir"`
}

// pedidoContinuar: um c-continue em curso, ou o que já saiu e espera um menu fechar na tela do ajudante. Os campos mudam com a trava na mão.
type pedidoContinuar struct {
	texto   string
	pegou   bool          // o aguardar já levou o texto
	comecou chan struct{} // fechado quando o ajudante volta a trabalhar, por este ou por outro motivo
}

func (n *Nucleo) continuar(c chamador, a argsContinuar) (string, error) {
	recado := strings.TrimSpace(a.Recado)
	if k := utf8.RuneCountInString(recado); k > maxRecado {
		return "", fmt.Errorf("recado com %d letras, e o máximo é %d: grave num arquivo e mande o caminho dele", k, maxRecado)
	}
	aj, t, err := c.alvoContinuar(a.ID)
	if err != nil {
		return "", err
	}
	if aj.Pausado() {
		return n.seguirPausado(c.e, aj, t, recado)
	}
	limite, err := n.acordar(c.e, aj, t, textoContinuar(t, recado))
	if err != nil {
		return "", err
	}
	txt := fmt.Sprintf("%s voltou a trabalhar na task %s. O aviso da entrega chega sozinho.", aj.Codigo(), t.Codigo)
	if limite.situacao != "" && limite.volta.IsZero() {
		txt += " Não se sabe a hora em que o limite volta: se ainda não voltou, ele para de novo e você é avisado."
	}
	return txt, nil
}

// acordar entrega o texto ao ajudante parado e espera ele começar. Devolve como estava o limite dele; o erro, que começa pelo
// código dele, diz por que não começou e o que fazer.
func (n *Nucleo) acordar(e *espaco, aj RegAgente, t RegTask, texto string) (limite limiteAgente, err error) {
	v, cod := n.abertura(e, aj.ID), aj.Codigo()
	n.olharLimite(e, aj.ID, v) // parado há poucos segundos, a situação pode não estar em dia
	if codex, err := e.emCodex(aj); err == nil && codex {
		return n.acordarCodex(e, aj, t, v, texto)
	}
	ch := &pedidoContinuar{texto: texto, comecou: make(chan struct{})}
	if _, err := n.mudar(e, aj.ID, v, func() (RegAgente, error) {
		limite, err = n.chamar(e, aj.ID, t, v, ch)
		return aj, err
	}); err != nil {
		return limite, err
	}

	defer n.Depois(menuSegura, func() { n.fecharMenu(e, aj, v) })()
	venceu := make(chan struct{})
	defer n.Depois(esperaAcordar, func() { close(venceu) })()
	select {
	case <-ch.comecou:
	case <-venceu:
	case <-n.ctx.Done():
	}
	n.trava.Lock()
	comecou, pegou := v.chamada != ch, ch.pegou
	if !comecou && !pegou {
		v.chamada = nil // o recado não sai mais. O que já saiu segue valendo: outro pedido o acordaria duas vezes
	}
	n.trava.Unlock()

	switch {
	case comecou && pegou:
		return limite, nil
	case comecou:
		return limite, fmt.Errorf("%s voltou a trabalhar por outro motivo antes de o pedido chegar: o recado não foi enviado", cod)
	case n.ctx.Err() != nil && !pegou:
		return limite, fmt.Errorf("o servidor do compasso está reiniciando e o pedido não chegou ao %s: chame c-continue de novo", cod)
	case pegou:
		return limite, fmt.Errorf("%s recebeu o pedido, mas não começou a trabalhar: deve haver um menu aberto na tela dele. Peça ao dono para fechá-lo com Esc no terminal dele: o ajudante segue sozinho depois disso. Não mande de novo", cod)
	}
	if aj, err = e.reg.Agente(aj.ID); err == nil {
		err = e.recusaRegistro(aj, t) // morreu nesse meio tempo
	}
	if err == nil {
		err = fmt.Errorf("%s não respondeu e nada foi enviado. Tente de novo em um minuto; se repetir, %s", cod, falarComDono)
	}
	return limite, err
}

// alvoContinuar: o ajudante (A3) ou o da task (005), da missão de quem chama.
func (c chamador) alvoContinuar(id string) (RegAgente, RegTask, error) {
	id = strings.TrimSpace(id)
	if m := reAlvo.FindStringSubmatch(strings.ToUpper(id)); m != nil && m[1] == "A" {
		num, _ := strconv.Atoi(m[2])
		as, err := c.e.reg.Agentes(c.m.ID)
		if err != nil {
			return RegAgente{}, RegTask{}, err
		}
		for _, a := range as {
			if a.Papel == "ajudante" && a.Num == num {
				t, err := c.e.reg.Task(a.TaskID)
				return a, t, err
			}
		}
		return RegAgente{}, RegTask{}, fmt.Errorf("a M%d não tem o ajudante %s", c.m.Num, strings.ToUpper(id))
	}
	t, err := c.task(id)
	if err != nil {
		return RegAgente{}, t, err
	}
	a, err := c.e.ajudante(t)
	if err == nil && a.ID == 0 {
		err = fmt.Errorf("%s nunca foi delegada", t.Codigo)
	}
	return a, t, err
}

// Como começam os recados do compasso: no Codex eles chegam como mensagem, e não são do dono.
const (
	recadoContinue = "O orquestrador pede que você continue a task "
	recadoVolta    = "O limite da conta voltou; siga a task "
)

func recadoDoCompasso(texto string) bool {
	return strings.HasPrefix(texto, recadoContinue) || strings.HasPrefix(texto, recadoVolta)
}

const recadoDoOrquestrador = "Recado do orquestrador: "

func textoContinuar(t RegTask, recado string) string {
	s := fmt.Sprintf(recadoContinue+"%s de onde parou. Confira o que já está pronto antes de refazer.\n", t.Codigo)
	if recado != "" {
		s += recadoDoOrquestrador + recado + "\n"
	}
	return s
}

// chamar confere tudo e deixa ch para o aguardar levar. Dentro do mudar: o ajudante não acaba nem reabre no meio. Devolve
// como estava o limite.
func (n *Nucleo) chamar(e *espaco, id int64, t RegTask, v *aberturaAgente, ch *pedidoContinuar) (l limiteAgente, err error) {
	a, err := e.reg.Agente(id)
	if err == nil {
		err = e.recusaRegistro(a, t)
	}
	if err != nil {
		return l, err
	}
	acorda, err := e.temAguardar(a)
	if err != nil {
		return l, err
	}
	interrompeu, falou := false, false
	if v.em.IsZero() { // aberto antes deste servidor, que não viu o que o dono fez
		if interrompeu, falou, err = e.donoNaConversa(a); err != nil {
			return l, fmt.Errorf("não deu para ler a conversa do %s e saber se o dono está nela: %w", a.Codigo(), err)
		}
	}
	n.trava.Lock()
	defer n.trava.Unlock()
	v.par.interrompeu = v.par.interrompeu || interrompeu
	v.par.conversa = v.par.conversa || interrompeu || falou
	if motivo := v.recusaContinuar(acorda, n.horaLimite()); motivo != "" {
		return l, errors.New(a.Codigo() + " " + motivo)
	}
	v.chamada = ch
	if s := n.esperas[e.chave(id)]; s != nil {
		s.acordar()
	}
	return v.lim, nil
}

// ---------- quem não pode ----------

// recusaRegistro: por que, pelo que está no registro, não adianta mandar este ajudante continuar; nil = adianta.
func (e *espaco) recusaRegistro(a RegAgente, t RegTask) error {
	cod := a.Codigo()
	switch {
	case a.NaFila():
		return fmt.Errorf("%s ainda está na fila: ele abre e começa sozinho quando houver espaço", cod)
	case a.Voltando():
		return fmt.Errorf("%s está voltando da pausa: tente de novo em um minuto", cod)
	case a.Estado == estadoAbrindo:
		return fmt.Errorf("%s ainda está abrindo: ele começa sozinho", cod)
	case a.Estado != estadoVivo || a.FecharEm != "":
		return fmt.Errorf("%s já foi fechado: se falta algo na task %s, delegue de novo", cod, t.Codigo)
	case e.reaberto(a):
		return fmt.Errorf("%s foi reaberto pelo dono e conversa com ele: quem manda continuar é o dono", cod)
	case a.sumiu():
		return fmt.Errorf("%s está vivo no registro, %s e delegue de novo", cod, fimSemGravar)
	case e.semSessao(a) != "":
		return fmt.Errorf("%s está com o terminal aberto, mas o Claude Code dele foi fechado: c-close e delegue de novo", cod)
	}
	deve, err := e.reg.DeveEntrega(a.ID)
	if err == nil && !deve {
		err = jaEntregou(a, t)
	}
	return err
}

func jaEntregou(a RegAgente, t RegTask) error {
	return fmt.Errorf("%s já entregou a task %s: se falta algo, c-close e delegue de novo", a.Codigo(), t.Codigo)
}

const (
	doDonoInterrompido = "foi interrompido pelo dono com Esc: quem manda continuar é o dono"
	doDonoConversa     = "está conversando com o dono: quem manda continuar é o dono"
)

// recusaContinuar: por que não acordar agora o ajudante que ainda deve a entrega; "" = pode. O texto vem depois do código
// dele. acorda = ele foi aberto com o hook que o acorda. Com a trava na mão.
func (v *aberturaAgente) recusaContinuar(acorda bool, agora time.Time) string {
	p := v.pendencia()
	switch {
	case v.chamada != nil:
		return "já recebeu um pedido e ainda não começou: este não foi enviado. Se ele seguir parado, peça ao dono para fechar com Esc o menu aberto no terminal dele"
	case p.desde != "":
		return "está com uma pergunta, um plano ou uma permissão aberta na tela: peça ao dono para responder no terminal dele"
	case v.conversa.ocupado:
		return "está trabalhando agora, e não recebe recado no meio do trabalho: espere a entrega ou o aviso de que parou"
	case !acorda:
		return "não tem como ser acordado daqui, porque foi aberto antes desta versão do compasso ou não usa o Claude Code: " +
			falarComDono + ", ou c-close e delegue de novo"
	case p.trava == "abrindo":
		return "ainda está abrindo: ele começa sozinho"
	case p.trava != "":
		return "pode ter uma pergunta aberta na tela, e o servidor, que acabou de subir, ainda não sabe: tente de novo em alguns segundos"
	case v.lim.situacao != "": // a última parada foi o limite, mesmo que antes o dono tenha falado com ele
		if v.lim.sozinho {
			_, texto := v.lim.descrever(agora)
			return texto
		}
		if v.lim.volta.After(agora) {
			return "parou pelo limite da conta, que só volta " + horaVolta(v.lim.volta, agora) + ": mande continuar depois disso. Nada foi enviado"
		}
	case v.par.interrompeu:
		return doDonoInterrompido
	case v.par.conversa || v.par.recusou:
		return doDonoConversa
	case v.par.subagente():
		return "tem um subagente ainda trabalhando: ele continua sozinho quando o subagente acabar"
	}
	return ""
}

// temAguardar: os hooks com que o ajudante foi aberto incluem o que o acorda, ou ele roda no Codex, que tem a fila dele.
func (e *espaco) temAguardar(a RegAgente) (bool, error) {
	dir, err := e.dirAgente(a)
	if err != nil {
		return false, err
	}
	b, err := os.ReadFile(filepath.Join(dir, "settings.json"))
	if errors.Is(err, os.ErrNotExist) { // outra CLI
		return e.emCodex(a)
	}
	return strings.Contains(string(b), rotaAguardar), err
}

// donoNaConversa: o que a conversa diz do dono nesta abertura: se ele interrompeu o ajudante ou, mais recente, escreveu.
func (e *espaco) donoNaConversa(a RegAgente) (interrompeu, falou bool, err error) {
	l, err := e.leitorConversa(a)
	if err != nil || len(l.ss) == 0 {
		return false, false, err
	}
	f, tam, err := l.abrir(len(l.ss) - 1)
	if f == nil {
		return false, false, err
	}
	defer f.Close()
	inicio, _ := time.Parse(time.RFC3339, a.VivoEm)
	if codex, err := e.emCodex(a); err == nil && codex {
		return donoNoCodex(f, tam, inicio)
	}
	return donoFalou(f, tam, inicio)
}

func donoFalou(r io.ReaderAt, tam int64, inicio time.Time) (interrompeu, falou bool, err error) {
	err = linhasDeTras(r, tam, func(_ int64, l []byte) bool {
		for _, it := range itensDaLinha("", l, &naoLidos{}) {
			if em, err := time.Parse(time.RFC3339, it.Em); err == nil && em.Before(inicio) {
				return false
			}
			interrompeu = it.Tipo == "interrompida"
			falou = it.Tipo == "dono" && !automatico(it.Texto)
		}
		return !interrompeu && !falou
	})
	return interrompeu, falou, err
}

// ---------- o ajudante leva o recado ----------

// recado: o que o aguardar do ajudante leva agora. velho = ele é de outra abertura, e deve sair.
func (n *Nucleo) recado(e *espaco, a RegAgente, marca string) (texto string, velho bool) {
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	if marca != v.marca {
		return "", true
	}
	if ch := v.chamada; ch != nil && !ch.pegou {
		ch.pegou = true
		return ch.texto, false
	}
	return "", false
}

// comecou encerra o c-continue em curso quando o hook mostra que o ajudante trabalha, ou que já acabou outro turno (o hook do
// começo pode se perder). Com a trava na mão.
func (v *aberturaAgente) comecou(h sinalHook) {
	acabou := h.Subagente == "" && (h.Evento == "Stop" || h.Evento == "StopFailure")
	if v.chamada != nil && (v.conversa.ocupado || acabou) {
		close(v.chamada.comecou)
		v.chamada = nil
	}
}
