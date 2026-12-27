package main

// c-status: a missão agora, em texto, com as tasks, o ajudante de cada uma e quem está esperando ou parado.

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

type argsStatus struct {
	Todas      bool   `json:"todas,omitempty" jsonschema:"true: as tasks de todas as missões do projeto"`
	Concluidas bool   `json:"concluidas,omitempty" jsonschema:"true: lista também as tasks concluídas (done)"`
	Frente     string `json:"frente,omitempty" jsonschema:"F3: só essa frente, inteira"`
}

func (n *Nucleo) status(c chamador, a argsStatus) (string, error) {
	if a.Frente != "" {
		txt, err := c.e.frenteInteira(c.m, a.Frente)
		return c.cabecalho() + "\n\n" + txt, err
	}
	missoes := []RegMissao{c.m}
	if a.Todas {
		var err error
		if missoes, err = c.e.reg.Missoes(); err != nil {
			return "", err
		}
		missoes = slices.DeleteFunc(missoes, func(m RegMissao) bool { return m.Estado == estadoArquivada })
	}
	var b strings.Builder
	b.WriteString(c.cabecalho() + "\n")
	for _, m := range missoes {
		ts, err := c.e.reg.Tasks(m.ID)
		if err != nil {
			return "", err
		}
		q, err := c.e.quadro(m)
		if err != nil {
			return "", err
		}
		linhas, feitas, abertos := c.e.tarefas(m, ts, q.Agentes, a.Concluidas)
		tasks, porID := map[int64]string{}, map[int64]RegTask{}
		for _, t := range ts {
			tasks[t.ID], porID[t.ID] = " (task "+t.Codigo+")", t
		}
		var det strings.Builder
		esperando, parados := 0, 0
		for _, x := range q.Agentes {
			if p := n.pendente(c.e, x); p.desde != "" {
				esperando++
				fmt.Fprintf(&det, "esperando o dono: %s%s há %s, na tela dele: %s\n", x.Codigo(), tasks[x.TaskID], idade(p.desde), umaLinha(p.pergunta, 200))
			}
			if l, ok := n.limiteAgora(c.e, x); ok {
				parados++
				curto, _ := l.descrever(n.horaLimite())
				fmt.Fprintf(&det, "parado pelo limite da conta: %s%s há %s (%s)\n", x.Codigo(), tasks[x.TaskID], duracao(n.horaLimite().Sub(l.desde)), curto)
			} else if motivo, desde := n.paradoAgora(c.e, x); motivo != "" && porID[x.TaskID].Estado == "delegada" {
				parados++
				fmt.Fprintf(&det, "parado sem entregar: %s%s há %s (%s)\n", x.Codigo(), tasks[x.TaskID], idade(desde), motivo)
			}
		}
		nao, err := c.e.reg.EntregasNaoLidas(m.ID)
		if err != nil {
			return "", err
		}
		for _, ent := range nao {
			if t, ok := porID[ent.TaskID]; ok {
				fmt.Fprintf(&det, "entrega não lida: %s nº %d (%s)\n", t.Codigo, ent.N, ent.Estado)
			}
		}
		naFila, err := c.e.reg.ContarFila(m.ID)
		if err != nil {
			return "", err
		}
		contaFila := ""
		if naFila > 0 {
			contaFila = fmt.Sprintf(" · %d na fila", naFila)
			det.WriteString(n.linhaFila(c.e, q.Agentes))
		}
		abertas := len(ts) - feitas
		fmt.Fprintf(&b, "\nM%d %s — %d task(s): %d não concluída(s) · %d entrega(s) não lida(s) · %d esperando o dono · %d parado(s)%s · %d concluída(s)",
			m.Num, m.Nome, len(ts), abertas, len(nao), esperando, parados, contaFila, feitas)
		if feitas > 0 && !a.Concluidas {
			b.WriteString(" (c-status com concluidas: true lista)")
		}
		b.WriteString("\n" + q.resumo(n.horaLimite()))
		for _, l := range linhas {
			b.WriteString(l + "\n")
		}
		if len(abertos) > 0 {
			b.WriteString("concluídas com ajudante aberto: " + strings.Join(abertos, ", ") + "\n")
		}
		if falta := c.e.faltaChamar(m); falta != "" {
			det.WriteString(falta + "\n")
		}
		b.WriteString(det.String())
	}
	return b.String(), nil
}

// tarefas: as linhas das tasks, sem as concluídas (done) a não ser que peçam; quantas são e, das que ficaram de fora,
// quais ainda têm o ajudante aberto (falta o c-close). as são os agentes da missão.
func (e *espaco) tarefas(m RegMissao, ts []RegTask, as []RegAgente, concluidas bool) (linhas []string, feitas int, abertos []string) {
	for _, t := range ts {
		a := ajudanteAtual(as, t.ID)
		if t.Estado == "done" {
			feitas++
			if !concluidas {
				if a.DePe() || a.Pausado() {
					x := a.Codigo() + " (task " + t.Codigo
					if a.Pausado() {
						x += ", pausado"
					} else if e.reaberto(a) {
						x += ", reaberto"
					}
					abertos = append(abertos, x+")")
				}
				continue
			}
		}
		linhas = append(linhas, e.linhaTask(m, t, a))
	}
	return linhas, feitas, abertos
}

// ajudanteAtual da task: o que está de pé (pode ser um antigo, reaberto; o banco não deixa haver dois) ou, sem nenhum, o último.
// ID 0 = nunca foi delegada.
func ajudanteAtual(as []RegAgente, taskID int64) (atual RegAgente) {
	for i := range as { // pelo índice: o agente é grande, e isto roda uma vez por task
		x := &as[i]
		if x.TaskID == taskID && (x.DePe() || !atual.DePe() && x.ID > atual.ID) {
			atual = *x
		}
	}
	return atual
}

// ajudante é o ajudanteAtual para quem só quer o de uma task.
func (e *espaco) ajudante(t RegTask) (RegAgente, error) {
	as, err := e.reg.Agentes(t.MissaoID)
	return ajudanteAtual(as, t.ID), err
}

// linhaTask: a é o ajudanteAtual dela.
func (e *espaco) linhaTask(m RegMissao, t RegTask, a RegAgente) string {
	s := t.Codigo + " | " + t.Estado
	if t.Motivo != "" {
		s += " (" + t.Motivo + ")"
	}
	if a.ID != 0 {
		situacao := a.Estado
		switch {
		case a.NaFila():
			situacao = "na fila"
		case a.Pausado():
			situacao = "pausado"
		case a.SaiuSemAbrir():
			situacao = "não abriu"
		}
		s += fmt.Sprintf(" | %s %s/%s/%s %s", a.Codigo(), a.CLI, a.Modelo, a.Effort, situacao)
		if e.reaberto(a) {
			s += " (reaberto)"
		}
		switch situacao {
		case estadoVivo:
			s += " há " + idade(a.VivoEm) + e.semSessao(a)
		case estadoAbrindo:
			s += " há " + idade(a.CriadoEm)
		case "na fila":
			s += " há " + idade(a.FilaEm)
			if l, ok := e.lugar(a.ID); ok {
				s += fmt.Sprintf(" (%dº)", l.posicao)
			}
		case "pausado":
			s += " pelo dono há " + idade(a.PausadoEm)
			if a.PausaFalha != "" {
				s += " (não voltou: " + a.PausaFalha + ")"
			}
		}
		if p := e.doEscolha(m, t, a).pasta; p != "" {
			s += " em " + p
		}
	}
	nome := t.Nome
	if nome == "" {
		nome = strings.Join(strings.Fields(t.Pedido), " ")
	}
	return s + " | " + nome
}

// semSessao avisa de quem está vivo só no registro (o banco recusou o fim dele) e do terminal aberto em que nenhuma sessão do
// Claude Code está de pé.
func (e *espaco) semSessao(a RegAgente) string {
	if a.sumiu() {
		return ", " + fimSemGravar
	}
	ss, err := e.reg.Sessoes(a.ID)
	if vivo, _ := time.Parse(time.RFC3339, a.VivoEm); err != nil || len(ss) == 0 || time.Since(vivo) < time.Minute {
		return ""
	}
	if slices.ContainsFunc(ss, func(s RegSessao) bool { return s.Transcricao != "" && s.FechadaEm == "" }) {
		return ""
	}
	return ", sem sessão do Claude"
}

const fimSemGravar = "mas o processo acabou e o compasso não conseguiu gravar o fim: chame c-close"

func idade(ts string) string {
	t, err := time.Parse(time.RFC3339, ts)
	if err != nil {
		return "?"
	}
	return duracao(time.Since(t))
}

func duracao(d time.Duration) string {
	switch d = max(d, 0); { // negativa: o relógio do Windows voltou
	case d < time.Minute:
		return fmt.Sprintf("%d s", int(d.Seconds()))
	case d < 2*time.Hour:
		return fmt.Sprintf("%d min", int(d.Minutes()))
	default:
		return fmt.Sprintf("%d h", int(d.Hours()))
	}
}

// reaberto: o agente está de pé e continua uma conversa que já tinha acabado.
func (e *espaco) reaberto(a RegAgente) bool {
	return a.DePe() && e.retomada(a)
}

// retomada: a conversa dele já tinha acabado uma vez, e o dono a reabriu. Vale também para o pausado.
func (e *espaco) retomada(a RegAgente) bool {
	ss, err := e.reg.Sessoes(a.ID)
	return err == nil && slices.ContainsFunc(ss, func(s RegSessao) bool { return s.Origem == "resume" })
}
