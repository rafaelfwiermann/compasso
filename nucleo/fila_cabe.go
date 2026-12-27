package main

// A conta do Codex antes de abrir um ajudante nele: o que já foi usado, mais o que os abertos ainda devem gastar, mais o desta
// task, tem de ficar até o teto do dono. Só funções puras: quem lê o uso, pergunta ao Codex e abre é o fila_teto_ligar.go.
// Só no Codex: a mesma task pesa nele de 10 a 20 vezes mais do que no Claude, medido em 353 ajudantes.

import (
	"fmt"
	"time"
)

// pesoSemana: quanto da semana do Codex leva cada 1% das 5 horas. Medido em 25 janelas, de 0,14 a 0,18.
const pesoSemana = 0.16

// gastoCodex: quanto a task deve gastar das 5 horas do Codex, em pontos, pelo esforço. O que não se conhece conta como o maior.
func gastoCodex(effort string) float64 {
	switch effort {
	case "minimal", "low":
		return 5
	case "medium":
		return 15
	case "high":
		return 25
	}
	return 45
}

// cabeNoCodex: por que a task não cabe agora, e quando volta o limite que a segura; "" = cabe. gasto e prometido (o que os
// abertos ainda devem gastar) em pontos das 5 horas. A semana conta: há planos só com ela. Dos limites que seguram, vale o que
// volta por último. Com a opção desligada, só o teto segura.
func cabeNoCodex(js []JanelaUso, gasto, prometido float64, c Config, agora time.Time) (porque string, volta time.Time) {
	for _, j := range js {
		if j.Grupo != "" {
			continue
		}
		teto, nome, peso := c.CodexTetoSemanaPct, "o limite de "+j.Nome, 0.0
		switch j.Nome {
		case janela5h:
			teto, nome, peso = c.CodexTeto5hPct, "o limite das 5 horas", 1
		case janelaSemana:
			nome, peso = "o limite da semana", pesoSemana
		}
		usado, txt := j.agora(agora), ""
		switch sobra := float64(teto) - usado; {
		case sobra <= 0:
			txt = fmt.Sprintf("%s dele está em %d%%, e o teto é %d%%", nome, int(usado), teto)
		case !c.CodexSoSeCouber || peso*(prometido+gasto) <= sobra:
			continue
		case j.Nome == janela5h:
			txt = fmt.Sprintf("a task deve gastar até %d%% das 5 horas dele, e sobram %d%% até o teto", int(gasto), int(max(0, sobra-prometido)))
			if prometido >= 1 {
				txt += fmt.Sprintf(", já contando os %d%% de quem abriu antes", int(prometido))
			}
		default:
			txt = fmt.Sprintf("a task não cabe no que sobra da semana dele, que está em %d%%, e o teto é %d%%", int(usado), teto)
		}
		if porque == "" || j.Volta.After(volta) {
			porque, volta = txt+quandoVolta(j.Volta, agora), j.Volta
		}
	}
	return porque, volta
}

const reciboDaConta = "A task deve gastar até %d%% das 5 horas do Codex, e sobravam %d%% até o teto"

// coubeNoCodex: o recibo de quem abriu nele; "" = não houve conta.
func coubeNoCodex(js []JanelaUso, gasto, prometido float64, c Config, agora time.Time) string {
	j, tem := UsoIA{Janelas: js}.daConta(janela5h)
	if !c.CodexSoSeCouber || !tem {
		return ""
	}
	return fmt.Sprintf(reciboDaConta, int(gasto), int(max(0, float64(c.CodexTeto5hPct)-j.agora(agora)-prometido)))
}

// abertoNoCodex: um ajudante nele com a task por entregar. ao: as 5 horas quando ele abriu; o zero = não se sabe.
type abertoNoCodex struct {
	gasto float64
	ao    JanelaUso
}

// prometidoNoCodex: o que eles ainda devem gastar, em pontos das 5 horas: a soma do esperado, menos o que elas já subiram desde
// que o mais antigo abriu.
func prometidoNoCodex(abertos []abertoNoCodex, js []JanelaUso, agora time.Time) float64 {
	h5, _ := UsoIA{Janelas: js}.daConta(janela5h)
	soma, subiu := 0.0, 0.0
	for _, a := range abertos {
		soma += a.gasto
		switch usado := h5.agora(agora); {
		case a.ao.Nome == "":
		case h5.Volta.Sub(a.ao.Volta) > mesmaJanela: // renovou: tudo o que se usou nesta é de depois
			subiu = max(subiu, usado)
		default: // o mais antigo é o que viu subir mais
			subiu = max(subiu, usado-a.ao.Usado)
		}
	}
	return max(0, soma-subiu)
}

// agora: quanto já se usou da janela; a que já passou da hora da volta recomeçou.
func (j JanelaUso) agora(quando time.Time) float64 {
	if !j.Volta.IsZero() && !j.Volta.After(quando) {
		return 0
	}
	return j.Usado
}

// maisNovas: as janelas lidas, com o número vivo no lugar do que ele passou.
func maisNovas(lidas, vivas []JanelaUso) []JanelaUso {
	js := append([]JanelaUso(nil), lidas...)
	for _, v := range vivas {
		if v.Grupo != "" {
			continue
		}
		achou := false
		for i, j := range js {
			if j.Grupo == "" && j.Nome == v.Nome {
				achou = true
				if v.maisNova(j) {
					js[i] = v
				}
			}
		}
		if !achou {
			js = append(js, v)
		}
	}
	return js
}
