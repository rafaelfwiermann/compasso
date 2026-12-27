package main

// Regra do ajudante novo com as 5 horas do Claude no teto: espera na fila até o limite voltar ou, se o dono marcou a linha da
// tabela, abre no Codex. Com a semana no teto, só a linha marcada muda de lugar: a volta pode levar dias, e ninguém espera por ela.
// Só funções puras: quem lê o uso, pergunta ao Codex e abre é o fila_teto_ligar.go; se cabe no Codex, fila_cabe.go.

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

// NoTeto: com o que o ajudante abre no Codex quando o Claude está no teto. Sem ele, espera.
type NoTeto struct {
	Modelo string `json:"modelo"`
	Effort string `json:"effort"`
}

// tetoClaude: as 5 horas ou a semana do Claude no teto. O zero: há folga, ou não se sabe.
type tetoClaude struct {
	usado  float64
	teto   int
	volta  time.Time // zero = o Claude não disse
	semana bool      // é a dela, com folga nas 5 horas
}

func (t tetoClaude) cheio() bool { return t.teto > 0 }

// passaParaCodex: a troca só vale com os ajudantes em Codex ligados.
func (c Config) passaParaCodex() bool { return c.AjudanteCodex && c.AjudanteCodexNoTeto }

// tetoDaLeitura: a leitura velha, a que falhou e a desligada não seguram ninguém. A janela que já renovou não vem na leitura.
func tetoDaLeitura(u UsoIA, c Config) tetoClaude {
	if !c.UsoLigado || u.Velha || u.SemLeitura != "" {
		return tetoClaude{}
	}
	if j, tem := u.daConta(janela5h); tem && j.Usado >= float64(c.UsoTeto5hPct) {
		return tetoClaude{usado: j.Usado, teto: c.UsoTeto5hPct, volta: j.Volta}
	}
	if j, tem := u.daConta(janelaSemana); tem && j.Usado >= float64(c.UsoTetoSemanaPct) && c.passaParaCodex() {
		return tetoClaude{j.Usado, c.UsoTetoSemanaPct, j.Volta, true}
	}
	return tetoClaude{}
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
	return false, c.FilaLimite5h && !t.semana
}

func quandoVolta(volta, agora time.Time) string {
	if volta.IsZero() {
		return ""
	}
	return "; volta " + horaVolta(volta, agora)
}

func (t tetoClaude) frase(agora time.Time) string {
	quais := "as 5 horas do Claude estão"
	if t.semana {
		quais = "a semana do Claude está"
	}
	return fmt.Sprintf("%s em %d%%, e o teto é %d%%%s", quais, int(t.usado), t.teto, quandoVolta(t.volta, agora))
}

// recibo: o teto no meio da frase de quem abriu, que continua certa depois que ele muda.
func (t tetoClaude) recibo() string {
	if t.semana {
		return fmt.Sprintf("com a semana do Claude em %d%%", int(t.usado))
	}
	return fmt.Sprintf("com as 5 horas do Claude em %d%%", int(t.usado))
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
