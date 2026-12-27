package main

// Regra do ajudante novo com as 5 horas do Claude no teto: espera na fila até o limite voltar ou, se o dono marcou a linha da
// tabela, abre no Codex. Só funções puras: quem lê o uso, pergunta ao Codex e abre é o fila_teto_ligar.go. A semana só avisa.

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

// NoTeto: com o que o ajudante abre no Codex quando as 5 horas do Claude estão no teto. Sem ele, espera.
type NoTeto struct {
	Modelo string `json:"modelo"`
	Effort string `json:"effort"`
}

// tetoClaude: as 5 horas do Claude no teto. O zero: há folga, ou não se sabe.
type tetoClaude struct {
	usado float64
	teto  int
	volta time.Time // zero = o Claude não disse
}

func (t tetoClaude) cheio() bool { return t.teto > 0 }

// passaParaCodex: a troca só vale com os ajudantes em Codex ligados.
func (c Config) passaParaCodex() bool { return c.AjudanteCodex && c.AjudanteCodexNoTeto }

// tetoDaLeitura: a leitura velha, a que falhou e a desligada não seguram ninguém. A janela que já renovou não vem na leitura.
func tetoDaLeitura(u UsoIA, c Config) tetoClaude {
	j, tem := u.daConta(janela5h)
	if !c.UsoLigado || u.Velha || u.SemLeitura != "" || !tem || j.Usado < float64(c.UsoTeto5hPct) {
		return tetoClaude{}
	}
	return tetoClaude{j.Usado, c.UsoTeto5hPct, j.Volta}
}

// regraTeto decide por um ajudante em Claude. marcado: o dono marcou a linha dele; examinado: já se sabe se o Codex serve.
func regraTeto(t tetoClaude, c Config, marcado, examinado, serve bool) (codex, espera bool) {
	switch {
	case !t.cheio():
		return false, false
	case marcado && c.passaParaCodex() && !examinado: // a resposta do Codex chega em segundos
		return false, true
	case marcado && c.passaParaCodex() && serve:
		return true, false
	}
	return false, c.FilaLimite5h
}

// codexNoTeto: por que o Codex também não tem folga; "" = tem. Nele a semana conta: há planos só com ela.
func codexNoTeto(janelas []JanelaUso, c Config, agora time.Time) string {
	for _, j := range janelas {
		teto, nome := c.CodexTetoSemanaPct, "o limite de "+j.Nome
		switch j.Nome {
		case janela5h:
			teto, nome = c.CodexTeto5hPct, "o limite das 5 horas"
		case janelaSemana:
			nome = "o limite da semana"
		}
		if j.Grupo == "" && j.Usado >= float64(teto) && (j.Volta.IsZero() || j.Volta.After(agora)) {
			return fmt.Sprintf("%s dele está em %d%%, e o teto é %d%%%s", nome, int(j.Usado), teto, quandoVolta(j.Volta, agora))
		}
	}
	return ""
}

func quandoVolta(volta, agora time.Time) string {
	if volta.IsZero() {
		return ""
	}
	return "; volta " + horaVolta(volta, agora)
}

func (t tetoClaude) frase(agora time.Time) string {
	if !t.cheio() { // acabou de voltar
		return "as 5 horas do Claude chegaram ao teto"
	}
	return fmt.Sprintf("as 5 horas do Claude estão em %d%%, e o teto é %d%%%s", int(t.usado), t.teto, quandoVolta(t.volta, agora))
}

// marcaNoTeto: a marca que vale para este ajudante, da linha dele ou, sem linha, a do padrão. nil = ele espera; porque diz o
// que impediu uma marca de valer. A marca responde pelo que a tabela escolheu: o que alguém pediu para esta task não troca de IA.
func marcaNoTeto(t Tabela, r Resolvido, passo PassoWorkflow, mcps []string, fraseDono string) (marca *NoTeto, porque string) {
	marca = t.Padrao.NoTeto
	if r.Linha != "" {
		marca = nil
		if i := slices.IndexFunc(t.Linhas, func(l LinhaTabela) bool { return l.ID == r.Linha }); i >= 0 {
			marca = t.Linhas[i].NoTeto
		}
	}
	if marca == nil {
		return nil, ""
	}
	veio := func(de string) bool { return r.De["cli"] == de || r.De["modelo"] == de || r.De["effort"] == de }
	switch {
	case veio("dono") || strings.TrimSpace(fraseDono) != "" && r.De["linha"] != "dono":
		return nil, "o dono pediu com o que ele abre"
	case passo.Modelo+passo.Effort != "":
		return nil, "o passo do workflow diz com o que ele abre"
	case veio("troca"):
		return nil, "você trocou o que a linha diz"
	case len(r.Skills) > 0:
		return nil, "a task leva skills, que só existem no Claude"
	case len(mcps) > 0:
		return nil, "a task pede MCPs, que só existem no Claude"
	}
	return marca, ""
}

// leituraGuardada: a última leitura com as 5 horas no teto, para o servidor que sobe não abrir quem esperava antes de ler de novo.
type leituraGuardada struct {
	Usado  float64   `json:"usado"`
	Volta  time.Time `json:"volta,omitzero"`
	Quando time.Time `json:"quando"`
}

// leitura: vale pelo mesmo tempo que valeria se o servidor não tivesse saído.
func (g leituraGuardada) leitura(agora time.Time, velho time.Duration) UsoIA {
	renovou := !g.Volta.IsZero() && !g.Volta.After(agora)
	return UsoIA{IA: usoClaude, Janelas: []JanelaUso{{Nome: janela5h, Usado: g.Usado, Volta: g.Volta}}, Quando: g.Quando,
		Velha: renovou || agora.Sub(g.Quando).Abs() > velho}
}
