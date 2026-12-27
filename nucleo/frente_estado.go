package main

// O estado de cada frente, a lista por estado (c-status e briefing) e a volta dela à conversa depois de um /compact.

import (
	_ "embed"
	"fmt"
	"slices"
	"strings"
	"time"
)

//go:embed esquema-4.sql
var regEsquema4 string

const (
	estEsperando = "esperando você"
	estAndamento = "andamento"
	estDecidido  = "decidido"
	estPensado   = "pensado"
	estAdiado    = "adiado"
	estConcluido = "concluído"
)

// gruposDaLista: a ordem em que a lista mostra; das concluídas vai só o número.
var gruposDaLista = []struct{ estado, titulo string }{
	{estEsperando, "Esperando você"}, {estAndamento, "Andamento"}, {estDecidido, "Decidido"},
	{estPensado, "Pensado"}, {estAdiado, "Adiado"},
}

// falta: o que a frente espera do dono, o anotado ou, sem ele, a primeira pergunta aberta numa etapa dela (a pausa de
// workflow é uma). "" = nada.
func (f RegFrente) falta(ps []RegPergunta) string {
	if f.Espera != "" {
		return f.Espera
	}
	for _, p := range ps {
		if p.Aberta() && slices.ContainsFunc(f.Etapas, func(e RegEtapa) bool { return e.ID == p.EtapaID }) {
			return "responder " + p.Codigo() + ": " + umaLinha(p.Texto, maxEspera)
		}
	}
	return ""
}

// estadoFrente calcula o estado. Valendo mais de um caso, vence o primeiro: por isso uma ideia que ganhou trabalho vira
// andamento sem ninguém desmarcar. Com algo do dono pendente a frente não conclui, mesmo com tudo feito.
func estadoFrente(f RegFrente, ps []RegPergunta) string {
	_, _, concluida := contagem(f, ps)
	pendente := f.falta(ps) != ""
	comecou := func(e RegEtapa) bool {
		return e.Estado == "feita" || slices.ContainsFunc(e.Tasks, func(t RegEtapaTask) bool { return t.Estado != "preparada" })
	}
	switch {
	case f.Parada && (pendente || !concluida):
		return estAdiado
	case pendente:
		return estEsperando
	case concluida:
		return estConcluido
	case slices.ContainsFunc(f.Etapas, comecou):
		return estAndamento
	case f.Ideia:
		return estPensado
	}
	return estDecidido
}

// linhaFrente: a frente na lista. Pensada e adiada não dizem das etapas; o que foi anotado que falta, a adiada diz.
func (q quadro) linhaFrente(f RegFrente, estado string) string {
	s := f.Codigo() + " " + umaLinha(f.Nome, 80)
	if estado == estPensado {
		return s
	}
	feitas, total, _ := contagem(f, q.Perguntas)
	s += fmt.Sprintf(" (%d de %d)", feitas, total)
	if f.Espera != "" {
		s += " · falta: " + umaLinha(f.Espera, maxEspera)
	}
	if estado == estAdiado {
		return s
	}
	var agora []string
	proxima := ""
	for _, et := range f.Etapas {
		sit, t := situacaoEtapa(et, q.Perguntas)
		linha := et.Codigo() + " " + umaLinha(et.Nome, 50) + ": " + sit
		if a := q.agente(t); a.ID != 0 {
			linha += " (" + codigoNoPlano(a) + ")"
		}
		switch sit {
		case sitFeita, sitCancelada:
		case sitAFazer:
			if proxima == "" {
				proxima = linha
			}
		default:
			agora = append(agora, linha)
		}
	}
	if len(agora) == 0 && proxima != "" {
		agora = []string{proxima}
	}
	if len(agora) == 0 {
		if total > 0 { // tudo feito, e ainda esperando o dono
			return s
		}
		agora = []string{"sem etapas"}
	}
	return s + " · " + strings.Join(agora, "; ")
}

// resumo: as frentes por estado, as perguntas abertas ou decididas sem o dono saber e quantas frentes já acabaram.
// "" = nada disso.
func (q quadro) resumo(agora time.Time) string {
	grupos := map[string][]string{}
	for _, f := range q.Frentes {
		estado := estadoFrente(f, q.Perguntas)
		grupos[estado] = append(grupos[estado], q.linhaFrente(f, estado))
	}
	var b strings.Builder
	for _, g := range gruposDaLista {
		if ls := grupos[g.estado]; len(ls) > 0 {
			b.WriteString(g.titulo + ":\n" + strings.Join(ls, "\n") + "\n")
		}
	}
	for _, p := range q.Perguntas {
		if p.Aberta() {
			fmt.Fprintf(&b, "pergunta aberta %s (%s): %s\n", p.Codigo(), p.situacaoPrazo(agora), umaLinha(p.Texto, 120))
		} else if p.NaoVista() {
			fmt.Fprintf(&b, "decidida pelo prazo, conte ao dono: %s %s → %s\n", p.Codigo(), umaLinha(p.Texto, 120), umaLinha(p.Resposta, 120))
		}
	}
	if n := len(grupos[estConcluido]); n > 0 {
		fmt.Fprintf(&b, "%d frente(s) concluída(s), no missao.md.\n", n)
	}
	return b.String()
}

const (
	frentesIlegiveis = "compasso: não consegui ler as frentes; chame c-status.\n"
	frentesDeAgora   = "compasso: frentes da M%v agora, por estado. Vale mais que a lista das suas instruções e a do resumo da conversa.\n%s"
)

// frentesNaConversa: o que o SessionStart do orquestrador põe na conversa. Na nova e na reaberta a lista já vai no prompt
// (briefing); o /compact e o /clear mantêm o prompt da abertura, com a lista daquela hora, e ela vai de novo. "" = nada.
func (n *Nucleo) frentesNaConversa(e *espaco, a RegAgente, h sessaoHook) string {
	if a.Papel != "orquestrador" || h.Evento != "SessionStart" || h.Source != "compact" && h.Source != "clear" {
		return ""
	}
	m, err := e.reg.Missao(a.MissaoID)
	var q quadro
	if err == nil {
		q, err = e.quadro(m)
	}
	if err != nil {
		n.eventoAgente(e, a, "frentes", err)
		return frentesIlegiveis
	}
	lista := q.resumo(n.horaLimite())
	if lista == "" {
		return ""
	}
	return fmt.Sprintf(frentesDeAgora, m.Num, lista)
}
