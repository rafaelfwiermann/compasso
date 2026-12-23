package main

// Limite de uso da conta. Quem espera a volta e continua é o próprio Claude Code (autoContinueAtUsageLimit, no settings.json
// que o compasso grava); daqui saem o que a conversa diz da parada, o aviso ao orquestrador e quem não pode continuar.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	motivoLimite = "limite de uso atingido" // o rate_limit do StopFailure

	esperaMaxima = 24 * time.Hour // faltando mais que isto, o Claude Code não espera
	// depois de um /compact a nota pode ficar sem a "release" que a desfaz: mais velha que a janela do limite, não vale
	validadeNota = 5 * time.Hour
	voltaMaxima  = 8 * 24 * time.Hour // a janela mais longa é a semana: hora além disto é um formato que não se entende
)

// continuacaoLimite: a mensagem com que o Claude Code retoma sozinho o trabalho que o limite parou, nas duas formas dele
// (o limite voltou na hora, ou antes dela). Outro texto conta como mensagem do dono.
func continuacaoLimite(prompt string) bool {
	return strings.HasPrefix(strings.TrimSpace(prompt), "Your claude.ai usage ") &&
		strings.Contains(prompt, "Continue the task you were working on when the limit was reached")
}

// ---------- o que a conversa diz ----------

// lerLimite procura do fim para o começo. nota: o Claude Code mandou encerrar o turno por causa do limite e isso ainda vale.
// volta: quando o limite acaba, pelo erro mais recente; zero = não se sabe. Nenhum dos dois campos é documentado: formato
// que não se entende é como não achar nada.
func lerLimite(r io.ReaderAt, tam int64, agora time.Time) (nota bool, volta time.Time, err error) {
	err = linhasDeTras(r, tam, func(_ int64, l []byte) bool {
		if !bytes.Contains(l, []byte(`"usageLimitNote":`)) && !bytes.Contains(l, []byte(`"quotaLimits":`)) {
			return true
		}
		var x struct {
			Timestamp   string
			IsSidechain bool
			Nota        json.RawMessage `json:"usageLimitNote"`
			Cota        struct {
				Volta int64 `json:"resetsAt"`
			} `json:"quotaLimits"`
		}
		_ = json.Unmarshal(l, &x) // campo de outro tipo fica vazio
		if x.IsSidechain {
			return true
		}
		if len(x.Nota) > 0 { // a mais recente decide, mesmo que não se entenda
			em, _ := time.Parse(time.RFC3339, x.Timestamp)
			nota = string(x.Nota) == `"wrap_up"` && agora.Sub(em) < validadeNota
			return false
		}
		if t := time.Unix(x.Cota.Volta, 0); volta.IsZero() && t.After(agora) && t.Sub(agora) < voltaMaxima {
			volta = t
		}
		return true
	})
	return nota, volta, err
}

// paradaLimite: se o ajudante parou pelo limite, o motivo (c-status) e o texto do aviso; "" = parou por outra razão.
func (n *Nucleo) paradaLimite(e *espaco, id int64, motivo string) (curto, texto string) {
	if motivo != motivoLimite && motivo != motivoStop {
		return "", ""
	}
	nota, volta, sozinho, err := e.lerParadaLimite(id)
	if err != nil {
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "limite", "id": id, "erro": err.Error()})
	}
	if motivo == motivoStop && !nota {
		return "", ""
	}
	return avisoLimite(sozinho, volta, time.Now())
}

// lerParadaLimite: o que a conversa diz e se o agente foi aberto para continuar sozinho (a opção vale desde a abertura).
func (e *espaco) lerParadaLimite(id int64) (nota bool, volta time.Time, sozinho bool, err error) {
	a, err := e.reg.Agente(id)
	if err != nil {
		return false, time.Time{}, false, err
	}
	dir, err := e.dirAgente(a)
	if err != nil {
		return false, time.Time{}, false, err
	}
	var s struct {
		Sozinho bool `json:"autoContinueAtUsageLimit"`
	}
	erroSettings := lerJSON(filepath.Join(dir, "settings.json"), &s)
	sessao, err := e.reg.UltimaSessao(id)
	if err == nil && sessao.Transcricao != "" {
		nota, volta, err = lerLimiteDe(sessao.Transcricao)
	}
	return nota, volta, s.Sozinho, errors.Join(err, erroSettings)
}

func lerLimiteDe(caminho string) (nota bool, volta time.Time, err error) {
	f, err := os.Open(caminho)
	if errors.Is(err, os.ErrNotExist) { // nenhuma mensagem ainda
		return false, time.Time{}, nil
	}
	if err != nil {
		return false, time.Time{}, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return false, time.Time{}, err
	}
	return lerLimite(f, st.Size(), time.Now())
}

// ---------- o que se diz ----------

func avisoLimite(sozinho bool, volta, agora time.Time) (curto, texto string) {
	const parou, manter = "parou pelo limite da conta", "Não feche nem delegue de novo."
	switch {
	case volta.Sub(agora) > esperaMaxima: // a hora zero é passado
		return "limite da conta; espera alguém mandar continuar",
			fmt.Sprintf("%s, que só volta %s. Faltando mais de 24 horas ele não continua sozinho: espera alguém mandar continuar no terminal dele.",
				parou, horaVolta(volta, agora))
	case !sozinho:
		texto = parou + " e espera alguém mandar continuar no terminal dele."
		if !volta.IsZero() {
			texto += " O limite volta " + horaVolta(volta, agora) + "."
		}
		return "limite da conta; espera alguém mandar continuar", texto
	case volta.IsZero():
		return "limite da conta; continua sozinho", parou + " e continua sozinho quando ele voltar. " + manter
	}
	return "limite da conta; continua sozinho", fmt.Sprintf("%s e continua sozinho quando ele voltar, %s. %s", parou, horaVolta(volta, agora), manter)
}

// horaVolta: "às 23h30" ou, em outro dia, "em 27/12 às 10h".
func horaVolta(volta, agora time.Time) string {
	volta, agora = volta.Local(), agora.Local()
	hora := strings.TrimSuffix(volta.Format("às 15h04"), "00")
	if volta.Format(time.DateOnly) != agora.Format(time.DateOnly) {
		return volta.Format("em 02/01 ") + hora
	}
	return hora
}

// ---------- quem não pode continuar ----------

// barrarContinuacao: por que o Claude Code não deve retomar este ajudante depois do limite; "" = pode. Quem já entregou
// refaria trabalho pronto; o reaberto conversa com o dono. O turno barrado não começa, e por isso nenhum Stop viria.
func (n *Nucleo) barrarContinuacao(e *espaco, a RegAgente, h sinalHook) string {
	if h.Evento != "UserPromptSubmit" || a.Papel != "ajudante" || !continuacaoLimite(h.Prompt) || e.reaberto(a) {
		return ""
	}
	deve, err := e.reg.DeveEntrega(a.ID)
	if err != nil || deve {
		if err != nil {
			n.eventoAgente(e, a, "limite", err)
		}
		return ""
	}
	n.eventoAgente(e, a, "continuacao_barrada", nil)
	return "compasso: a task deste ajudante já acabou, por isso ele não continuou sozinho. Para seguir, escreva aqui."
}
