package main

// A árvore de missões, tasks e agentes que a tela mostra (GET /api/arvore).

import (
	"slices"
	"time"
)

// arvoreFila: o lugar de quem espera para abrir. Sem os números da medida, que mudam a cada 5 s e redesenhariam a tela.
type arvoreFila struct {
	Posicao int    `json:"posicao"` // 1 = o próximo, contando todas as missões e projetos do servidor
	Motivo  string `json:"motivo"`  // memoria, processador, medindo, app (não está conectado), desligado (o Claude), limite (o Claude no teto), limite_codex ou codex
	Desde   string `json:"desde"`
	Demorou bool   `json:"demorou"`          // passou do prazo do aviso (fila_aviso_s)
	Volta   string `json:"volta,omitempty"`  // só nos motivos limite e limite_codex: quando ele volta, se se sabe
	Porque  string `json:"porque,omitempty"` // só nos três últimos motivos: a frase inteira, sem ponto no fim
}

// arvoreLimite: a parada pelo limite de uso da conta (limite.go).
type arvoreLimite struct {
	Situacao string `json:"situacao"`        // esperando, falta-enter, parou ou cancelada
	Volta    string `json:"volta,omitempty"` // quando o limite acaba (ou acabou); ausente = não se sabe
	Sozinho  bool   `json:"sozinho"`         // continua sem ninguém fazer nada
}

// arvorePausado: o agente que o dono pausou para poupar memória (pausar.go).
type arvorePausado struct {
	Desde string `json:"desde"`
	Falha string `json:"falha,omitempty"` // tentou voltar e não conseguiu: por quê
	// no orquestrador que não vai voltar sozinho (a opção desligada, ou já falhou): os avisos que esperam por ele
	Avisos int `json:"avisos,omitempty"`
}

type arvoreAgente struct {
	ID         int64  `json:"id"`
	Codigo     string `json:"codigo"`
	Nome       string `json:"nome"`
	Papel      string `json:"papel"`
	Estado     string `json:"estado"`
	Motivo     string `json:"motivo,omitempty"`
	Terminal   string `json:"terminal"`
	Modelo     string `json:"modelo,omitempty"`
	Effort     string `json:"effort,omitempty"`
	SessaoNome string `json:"sessao_nome"`
	PID        int    `json:"pid,omitempty"`
	Pai        int64  `json:"pai,omitempty"`
	Task       string `json:"task,omitempty"`
	CriadoEm   string `json:"criado_em"`
	FimEm      string `json:"fim_em,omitempty"`
	// c-close: o app tira o painel quando o processo acabar
	FechamentoPedido bool `json:"fechamento_pedido"`
	Anterior         bool `json:"anterior"` // orquestrador que já foi substituído: histórico, não reabre
	Reaberto         bool `json:"reaberto"` // vivo e continuando uma conversa encerrada
	// parado numa pergunta, plano ou pedido de permissão na tela do terminal
	Esperando      bool   `json:"esperando"`
	Pergunta       string `json:"pergunta,omitempty"`
	EsperandoDesde string `json:"esperando_desde,omitempty"`
	Trava          string `json:"trava,omitempty"`     // por que não escrever no terminal: "abrindo" ou "incerto" (docs/arquitetura-v2.md, 6.4)
	AbertoEm       string `json:"aberto_em,omitempty"` // quando a abertura atual (ou a última) ficou viva; criado_em é o da 1ª
	// só no orquestrador vivo sem turno em curso: desde quando
	ParadoDesde string `json:"parado_desde,omitempty"`
	// só em quem está na fila; o estado dele é "abrindo", que é o que uma tela antiga mostra
	Fila *arvoreFila `json:"fila,omitempty"`
	// só em quem está parado pelo limite
	Limite *arvoreLimite `json:"limite,omitempty"`
	// só em quem saiu da fila sem abrir (dono, orquestrador, app ou parou); o estado segue "falhou", que é o de uma tela antiga
	NaoAbriu string `json:"nao_abriu,omitempty"`
	// só no ajudante que trabalha fora da pasta do projeto (pasta_ajudante.go)
	Pasta string `json:"pasta,omitempty"`
	// só no ajudante que nasceu de uma linha ou de um pedido do dono: quem escolheu, já em frase (escolha.go)
	Escolha string `json:"escolha,omitempty"`
	// só em quem está pausado; o estado é "encerrado", que é o que uma tela antiga mostra
	Pausado *arvorePausado `json:"pausado,omitempty"`
	CLI     string         `json:"cli,omitempty"`    // a IA que roda nele: claude ou codex
	Membro  string         `json:"membro,omitempty"` // só no ajudante de um time: o nome do membro
}

type arvoreTask struct {
	Codigo string `json:"codigo"`
	Nome   string `json:"nome"`
	Pedido string `json:"pedido"`
	Estado string `json:"estado"`
	Motivo string `json:"motivo,omitempty"`
	// a última entrega
	Resumo     string       `json:"resumo,omitempty"`
	EntregueEm string       `json:"entregue_em,omitempty"`
	Prova      *arvoreProva `json:"prova,omitempty"`
}

type arvoreMissao struct {
	Codigo string `json:"codigo"`
	Nome   string `json:"nome"`
	Estado string `json:"estado"`
	// só na missão arquivada: desde quando. A árvore traz todas; quem não quer as arquivadas as tira por aqui
	ArquivadaEm string           `json:"arquivada_em,omitempty"`
	Agentes     []arvoreAgente   `json:"agentes"`
	Tasks       []arvoreTask     `json:"tasks"`
	Frentes     []arvoreFrente   `json:"frentes"`
	Perguntas   []arvorePergunta `json:"perguntas"`
	Time        *arvoreTime      `json:"time,omitempty"`      // só na missão com um time: o atual
	Guardavel   bool             `json:"guardavel,omitempty"` // alguém entregou pronto: dá para guardar como time
	Contas      *contasDaMissao  `json:"contas,omitempty"`    // as do orquestrador, se há mais de uma: a barra dos limites mostra a delas
}

type arvore struct {
	WS      string         `json:"ws"`
	Nome    string         `json:"nome"`
	Caminho string         `json:"caminho"`
	Missoes []arvoreMissao `json:"missoes"`
}

func (n *Nucleo) arvore(e *espaco) (arvore, error) {
	v := arvore{WS: e.ID, Nome: e.Nome, Caminho: e.Caminho, Missoes: []arvoreMissao{}}
	ms, err := e.reg.Missoes()
	if err != nil {
		return v, err
	}
	for _, m := range ms {
		am := arvoreMissao{Codigo: m.Codigo(), Nome: m.Nome, Estado: m.Estado, ArquivadaEm: m.ArquivadaEm,
			Agentes: []arvoreAgente{}, Tasks: []arvoreTask{}}
		ts, err := e.reg.Tasks(m.ID)
		if err != nil {
			return v, err
		}
		q, err := e.quadro(m)
		if err != nil {
			return v, err
		}
		porID := map[int64]RegTask{}
		for _, t := range ts {
			porID[t.ID] = t
			at := arvoreTask{Codigo: t.Codigo, Nome: t.Nome, Pedido: t.Pedido, Estado: t.Estado, Motivo: t.Motivo}
			if ent := q.Entregas[t.ID]; ent != nil {
				at.Resumo, at.EntregueEm, at.Prova = ent.Resumo, ent.Em, provaNaArvore(ent.Prova)
			}
			am.Tasks = append(am.Tasks, at)
		}
		atual := orqAtual(q.Agentes)
		for _, a := range q.Agentes {
			p := n.pendente(e, a)
			if a.Papel != "orquestrador" { // o ajudante parado sem entregar tem aviso próprio (parado.go)
				p.parado = ""
			}
			var fila *arvoreFila
			if l, ok := e.lugar(a.ID); ok && a.NaFila() {
				fila = &arvoreFila{l.posicao, l.motivo, a.FilaEm, l.demorou, l.volta, l.frase}
			}
			var limite *arvoreLimite
			if l, ok := n.limiteAgora(e, a); ok {
				limite = &arvoreLimite{Situacao: l.situacao, Sozinho: l.sozinho || l.compasso}
				if !l.volta.IsZero() {
					limite.Volta = l.volta.Format(time.RFC3339)
				}
			}
			naoAbriu, err := e.naoAbriu(a)
			if err != nil {
				return v, err
			}
			var pausado *arvorePausado
			if a.Pausado() {
				pausado = &arvorePausado{Desde: a.PausadoEm, Falha: a.PausaFalha}
				if a.Papel == "orquestrador" && (a.PausaFalha != "" || !n.config().PausadoVolta) {
					ms, err := e.reg.Pendentes(a.ID)
					if err != nil {
						return v, err
					}
					pausado.Avisos = len(ms)
				}
			}
			d := e.doEscolha(m, porID[a.TaskID], a)
			am.Agentes = append(am.Agentes, arvoreAgente{a.ID, a.Codigo(), a.Nome, a.Papel, a.Estado, a.MotivoFim, a.Terminal, a.Modelo, a.Effort,
				a.SessaoNome, a.PID, a.PaiID, porID[a.TaskID].Codigo, a.CriadoEm, a.FimEm, a.FecharEm != "",
				a.Papel == "orquestrador" && a.ID != atual.ID, e.reaberto(a), p.desde != "", p.pergunta, p.desde, p.trava, a.VivoEm, p.parado, fila, limite, naoAbriu, d.pasta, d.escolha, pausado, e.iaDe(a.CLI), d.membro})
		}
		if atual.ID != 0 && n.config().maisDeUmaConta() {
			if c, err := n.contasDoOrq(e, atual); err == nil { // estragadas, quem abre é que recusa e diz; aqui a tela mostra a do projeto
				am.Contas = &c
			}
		}
		am.Time = e.timeNaArvore(m, ts, q.Agentes)
		am.Guardavel = slices.ContainsFunc(ts, func(t RegTask) bool { return t.Estado == "done" && ajudanteAtual(q.Agentes, t.ID).ID != 0 })
		am.Frentes, am.Perguntas = q.arvore()
		v.Missoes = append(v.Missoes, am)
	}
	return v, nil
}
