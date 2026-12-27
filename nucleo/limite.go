package main

// Limite de uso da conta. Quem espera a volta e continua é o próprio Claude Code (autoContinueAtUsageLimit, no settings.json
// que o compasso grava); daqui saem o que a conversa diz da parada, a situação de cada agente (a tela, o c-status e os avisos
// ao orquestrador a usam) e quem não pode continuar.

import (
	"bytes"
	"cmp"
	"database/sql"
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
	motivoLimite = "limite de uso atingido"     // o rate_limit do StopFailure
	parouLimite  = "parou pelo limite da conta" // em todo aviso da parada: o da volta os acha por aqui (AvisarVolta)

	esperaMaxima = 24 * time.Hour // faltando mais que isto, o Claude Code não espera
	// depois de um /compact a nota pode ficar sem a "release" que a desfaz: mais velha que a janela do limite, não vale
	validadeNota = 5 * time.Hour
	voltaMaxima  = 8 * 24 * time.Hour // a janela mais longa é a semana: hora além disto é um formato que não se entende

	olharLimiteCada = 5 * time.Second // o cancelamento só aparece na conversa, que atrasa isto em relação aos hooks
	// o Claude Code continua em até 2 min, ou uns minutos mais se o limite acaba várias vezes seguidas; o servidor que sobe e
	// ainda acha a espera depois disto perdeu o aviso do Enter
	demoraVolta = 30 * time.Minute
)

// Os Notification do limite de uso, os únicos que o compasso assina.
const (
	avisoVoltou   = "quota_auto_resume_fired"
	avisoEnter    = "quota_auto_resume_stale"
	avisoDesistiu = "quota_auto_resume_disabled"
)

// continuacaoLimite: a mensagem com que o Claude Code retoma sozinho o trabalho que o limite parou, nas duas formas dele
// (o limite voltou na hora, ou antes dela). Outro texto conta como mensagem do dono.
func continuacaoLimite(prompt string) bool {
	return strings.HasPrefix(strings.TrimSpace(prompt), "Your claude.ai usage ") &&
		strings.Contains(prompt, "Continue the task you were working on when the limit was reached")
}

// ---------- o que a conversa diz ----------

// As situações de quem parou pelo limite; as quatro primeiras vão para a tela.
const (
	limiteEsperando = "esperando"
	limiteEnter     = "falta-enter" // o computador dormiu: o limite voltou, e o Claude Code espera um Enter
	limiteParou     = "parou"       // o Claude Code desistiu de esperar
	limiteCancelada = "cancelada"   // o dono cancelou a espera
	limiteVoltou    = "voltou"      // só na leitura: trabalhou depois do limite
)

type leituraLimite struct {
	situacao string    // "" = a conversa não diz
	armada   bool      // o Claude Code escreveu que continua sozinho
	motivo   string    // de ter desistido
	em       time.Time // do registro que decidiu
	volta    time.Time // quando o limite acaba, pelo erro; zero = não se sabe
}

// falaDaEspera: o que uma linha que o Claude Code escreveu na tela diz da espera do limite; "" = não é sobre ela. O Esc do
// dono só aparece aqui: nenhum hook conta.
func falaDaEspera(texto string) (q leituraLimite) {
	switch texto = strings.TrimSpace(reMarcas.ReplaceAllString(texto, "")); {
	case strings.HasPrefix(texto, "Automatic continue cancelled"):
		q.situacao = limiteCancelada
	case strings.HasPrefix(texto, "Automatic continue "):
		q.situacao, q.motivo = limiteParou, motivoDesistiu(texto)
	case strings.HasPrefix(texto, "Usage limit reached") && strings.Contains(texto, "continue automatically"),
		strings.HasPrefix(texto, "Claude Code will continue automatically"): // o dono escolheu esperar no menu do limite
		q.situacao, q.armada = limiteEsperando, true
	case strings.HasPrefix(texto, "Usage limit reset"), strings.HasPrefix(texto, "Usage limit available again"):
		q.situacao = limiteVoltou
	}
	return q
}

// motivoDesistiu: por que o Claude Code não continua sozinho, pelo texto dele (da tela ou do Notification); "" = outro.
func motivoDesistiu(texto string) string {
	for _, m := range [][2]string{
		{"repeated", "o limite acabou várias vezes seguidas"},
		{"more than 24", "o limite só volta em mais de 24 horas"},
		{"login", "o login mudou"},
		{"turned off", "a espera foi desligada"},
	} {
		if strings.Contains(texto, m[0]) {
			return m[1]
		}
	}
	return ""
}

// registroLimite: os campos de uma linha da conversa que falam do limite. Nenhum é documentado: o que vier com outro tipo
// fica vazio.
type registroLimite struct {
	Type, Timestamp  string
	IsSidechain      bool
	IsCompactSummary bool
	Error            json.RawMessage
	Content          json.RawMessage // system
	Message          struct{ Content json.RawMessage }
	Nota             json.RawMessage `json:"usageLimitNote"`
	Cota             struct {
		Volta int64 `json:"resetsAt"`
	} `json:"quotaLimits"`
}

const saidaComando = "<local-command-stdout>"

// tela: o texto que o Claude Code escreveu na tela, fora da conversa; "" = o registro é outra coisa.
func (x registroLimite) tela() (texto string) {
	switch x.Type {
	case "system":
		_ = json.Unmarshal(x.Content, &texto)
	case "user":
		_ = json.Unmarshal(x.Message.Content, &texto)
		if !strings.HasPrefix(texto, saidaComando) {
			return ""
		}
	}
	return texto
}

// lerLimite procura do fim para o começo a parada pelo limite que ainda vale: o erro, ou a nota com que o Claude Code manda
// encerrar o turno. O que ele escreveu na tela depois dela diz como está a espera. Formato que não se entende é como não
// achar nada.
func lerLimite(r io.ReaderAt, tam int64, agora time.Time) (leituraLimite, error) {
	var tela, q leituraLimite // o último que a tela disse; a parada
	var resposta time.Time    // a última do modelo
	err := linhasDeTras(r, tam, func(_ int64, l []byte) bool {
		if !bytes.Contains(l, []byte(`"usageLimitNote":`)) && !bytes.Contains(l, []byte(`"isCompactSummary":true`)) &&
			(!resposta.IsZero() || !bytes.Contains(l, []byte(`"type":"assistant"`))) &&
			(tela.situacao != "" || !bytes.Contains(l, []byte(`"type":"system"`)) && !bytes.Contains(l, []byte(saidaComando))) {
			return true
		}
		var x registroLimite
		_ = json.Unmarshal(l, &x)
		em, _ := time.Parse(time.RFC3339, x.Timestamp)
		switch {
		case x.IsSidechain:
		case x.IsCompactSummary: // só se compacta com o limite livre
			return false
		case len(x.Nota) > 0: // a mais recente decide, mesmo que não se entenda
			if q.situacao == "" && string(x.Nota) == `"wrap_up"` {
				if tela.situacao != "" || agora.Sub(em) < validadeNota {
					q = leituraLimite{situacao: limiteEsperando, em: em}
				} else if resposta.Sub(em) < validadeNota { // a resposta pode ser só a do fim daquele turno: não prova a volta
					resposta = time.Time{}
				}
			}
			return false
		case x.Type == "assistant" && resposta.IsZero():
			if string(x.Error) != `"rate_limit"` {
				resposta = em // um erro antes desta já passou; a nota não, porque o turno acaba com uma resposta
				return q.situacao == ""
			}
			if q.situacao == "" {
				q = leituraLimite{situacao: limiteEsperando, em: em}
				if t := time.Unix(x.Cota.Volta, 0); t.After(em) && t.Sub(em) < voltaMaxima {
					q.volta = t
				}
			}
			return tela.situacao == ""
		case tela.situacao == "":
			tela = falaDaEspera(x.tela())
			if q.situacao == "" {
				tela.em = em
				return tela.situacao != limiteVoltou
			}
			// de antes do erro: a desistência é escrita logo antes dele, e quem cancelou e escreveu ainda no limite não volta a
			// esperar. As outras não contam para o erro novo
			tela.em = q.em
			velha := tela.situacao != ""
			if tela.situacao != limiteParou && tela.situacao != limiteCancelada {
				tela = leituraLimite{}
			}
			return !velha
		}
		return true
	})
	switch {
	case tela.situacao == limiteVoltou:
		q = tela
	case q.situacao != "" && tela.situacao != "":
		tela.volta = q.volta
		q = tela
	case q.situacao == "" && !resposta.IsZero(): // o que a tela disse é de um limite que já passou
		q = leituraLimite{situacao: limiteVoltou, em: resposta}
	}
	return q, err
}

func lerLimiteDe(caminho string, agora time.Time) (leituraLimite, error) {
	f, err := os.Open(caminho)
	if errors.Is(err, os.ErrNotExist) { // nenhuma mensagem ainda
		return leituraLimite{}, nil
	}
	if err != nil {
		return leituraLimite{}, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return leituraLimite{}, err
	}
	return lerLimite(f, st.Size(), agora)
}

// ---------- a situação de cada agente ----------

// limiteAgente fica na abertura do agente, com a trava na mão. O servidor que sobe a refaz pelo que ficou guardado
// (limite_volta.go) e pela conversa.
type limiteAgente struct {
	situacao string // "" = não está parado pelo limite
	sozinho  bool   // o Claude Code o faz continuar; só em quem espera
	compasso bool   // o compasso o faz continuar na volta: só na cópia que vai ser mostrada (comVolta)
	codex    bool   // o limite é o da conta do Codex: idem
	motivo   string // de ter desistido
	volta    time.Time
	desde    time.Time

	vez     int       // um hook novo do principal: a olhada marcada antes dele não vale
	hook    time.Time // do Notification que deu a situação: registro da conversa mais velho que ele não a muda
	contado bool      // o servidor subiu com ele já parado: conta que o orquestrador foi avisado antes
	erro    string    // o último que foi para o log: um que se repete não o enche
}

func (l *limiteAgente) limpar() { *l = limiteAgente{vez: l.vez, erro: l.erro} }

// por muda a situação e guarda desde quando ele está parado.
func (l *limiteAgente) por(situacao, motivo string, sozinho bool, em time.Time) {
	if l.situacao == "" {
		l.desde = em
	}
	l.situacao, l.motivo, l.sozinho = situacao, motivo, sozinho
}

// ler aplica o que a conversa diz. opcao = o agente foi aberto para continuar sozinho; inicio = a abertura dele, porque a
// espera não sobrevive ao --resume.
func (l *limiteAgente) ler(q leituraLimite, opcao bool, inicio time.Time) {
	switch {
	case q.situacao == "" || q.em.Before(inicio) || q.em.Before(l.hook):
	case q.situacao == limiteVoltou:
		if q.em.After(l.desde) { // a conversa pode ainda não ter a parada que o hook contou
			l.limpar()
		}
	default:
		// conta da parada, e não de agora: quem não começou a esperar não começa depois. A hora zero é passado
		sozinho := q.situacao == limiteEsperando && (q.armada || opcao && q.volta.Sub(q.em) <= esperaMaxima)
		l.por(q.situacao, q.motivo, sozinho, q.em)
		if q.volta.After(l.volta) { // a leitura do uso pode já ter dito que a semana, que volta mais tarde, está cheia
			l.volta = q.volta
		}
	}
}

// recuperada: a situação foi achada por um servidor que acabou de subir.
func (l *limiteAgente) recuperada(agora time.Time) {
	l.perdeuAVolta(agora)
	l.contado = true
}

// perdeuAVolta: o limite voltou há muito e o Claude Code não o fez continuar.
func (l *limiteAgente) perdeuAVolta(agora time.Time) {
	if l.sozinho && !l.volta.IsZero() && agora.Sub(l.volta) > demoraVolta {
		l.por(limiteEnter, "", false, l.desde)
		l.hook = agora
	}
}

// segura: acordá-lo agora só gastaria um pedido recusado: o Claude Code retoma sozinho, a hora da volta não chegou, ou
// ele acabou de bater no limite e a hora ainda não foi lida na conversa. Sem hora depois disso, não dá para saber.
func (l limiteAgente) segura(agora time.Time) bool {
	semLer := l.situacao == limiteEsperando && l.volta.IsZero() && agora.Sub(l.desde) < 2*olharLimiteCada
	return l.sozinho || l.volta.After(agora) || semLer
}

// igual: nada mudou para quem vê.
func (l limiteAgente) igual(o limiteAgente) bool {
	return l.situacao == o.situacao && l.sozinho == o.sozinho && l.volta.Equal(o.volta)
}

// sinalLimite acompanha o agente por um hook, com a trava na mão. opcao só vale no erro de limite.
func (n *Nucleo) sinalLimite(e *espaco, id int64, v *aberturaAgente, h sinalHook, opcao bool, em time.Time) {
	l := &v.lim
	switch {
	case h.Subagente != "":
		return
	case h.Evento != "Notification":
		l.limpar() // trabalhando, interrompido ou em outra conversa: a espera acabou
		if h.Evento == "StopFailure" && h.Erro == "rate_limit" {
			l.por(limiteEsperando, "", opcao, em)
		} else if h.Evento != "Stop" { // o Stop pode ser o do turno que o Claude Code mandou encerrar: a conversa diz
			l.vez++
			return
		}
	case h.Aviso == avisoVoltou: // atrasado, pode chegar depois de o limite acabar de novo: a olhada desfaz o engano
		l.limpar()
	case v.conversa.ocupado: // atrasado, ou a desistência, que chega antes do erro: a olhada depois dele a acha
		return
	case h.Aviso == avisoEnter:
		l.por(limiteEnter, "", false, em)
		l.hook = em
	case h.Aviso == avisoDesistiu:
		l.por(limiteParou, motivoDesistiu(h.Mensagem), false, em)
		l.hook = em
	default:
		return
	}
	l.vez++
	n.vigiarLimite(e, id, v)
}

// vigiarLimite marca a próxima olhada à conversa, que se repete enquanto o agente estiver parado pelo limite. Com a trava
// na mão.
func (n *Nucleo) vigiarLimite(e *espaco, id int64, v *aberturaAgente) {
	vez := v.lim.vez
	n.Depois(olharLimiteCada, func() {
		n.fundo(func() {
			n.trava.Lock()
			vale := v.lim.vez == vez
			n.trava.Unlock()
			if !vale || !n.olharLimite(e, id, v) {
				return
			}
			n.trava.Lock()
			defer n.trava.Unlock()
			if v.lim.vez == vez && v.lim.situacao != "" {
				n.vigiarLimite(e, id, v)
			}
		})
	})
}

// olharLimite refaz a situação pela conversa. false = o agente acabou, ou esta abertura não é mais a dele.
func (n *Nucleo) olharLimite(e *espaco, id int64, v *aberturaAgente) bool {
	a, err := e.reg.Agente(id)
	if err == nil && a.Estado != estadoVivo || n.abertura(e, id) != v {
		return false
	}
	n.trava.Lock()
	vez := v.lim.vez
	n.trava.Unlock()
	var q leituraLimite
	opcao := false
	if err == nil {
		q, opcao, err = e.lerParadaLimite(a, n.horaLimite())
	}
	inicio, _ := time.Parse(time.RFC3339, a.VivoEm)

	n.trava.Lock()
	l := &v.lim
	antes, avisar := *l, false
	if l.vez == vez && !v.conversa.ocupado {
		if err == nil {
			l.erro = ""
			l.ler(q, opcao, inicio)
		} else {
			avisar, l.erro = err.Error() != l.erro, err.Error()
		}
	}
	depois := *l
	n.trava.Unlock()
	if avisar {
		n.eventoAgente(e, a, "limite", err)
	}
	n.mudouLimite(e, a, v, antes, depois, true)
	return true
}

// lerParadaLimite: o que a conversa diz e se o agente foi aberto para continuar sozinho (a opção vale desde a abertura).
func (e *espaco) lerParadaLimite(a RegAgente, agora time.Time) (q leituraLimite, opcao bool, err error) {
	if codex, err := e.emCodex(a); err == nil && codex { // ele nunca continua sozinho
		q, err = e.lerLimiteCodex(a)
		return q, false, err
	}
	opcao, err = e.abertoSozinho(a)
	if err != nil {
		return q, false, err
	}
	s, err := e.reg.UltimaSessao(a.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return q, opcao, nil
	}
	if err == nil {
		q, err = lerLimiteDe(s.Transcricao, agora)
	}
	return q, opcao, err
}

func (e *espaco) abertoSozinho(a RegAgente) (bool, error) {
	dir, err := e.dirAgente(a)
	if err != nil {
		return false, err
	}
	var s struct {
		Sozinho bool `json:"autoContinueAtUsageLimit"`
	}
	if err = lerJSON(filepath.Join(dir, "settings.json"), &s); errors.Is(err, os.ErrNotExist) { // o de outra CLI
		err = nil
	}
	return s.Sozinho, err
}

// mudouLimite conta a mudança: à tela, ao log e, se o ajudante ia voltar sozinho e não vai mais, ao orquestrador. Antes de
// o aviso de parado sair não é preciso: ele já sai com a situação nova. continuou = se ele saiu da parada, foi o Claude Code.
// Fora das travas.
func (n *Nucleo) mudouLimite(e *espaco, a RegAgente, v *aberturaAgente, antes, depois limiteAgente, continuou bool) {
	if !n.contarLimite(e, a, v, antes, depois, continuou) || a.Papel != "ajudante" || !antes.sozinho || depois.situacao == "" || depois.sozinho {
		return
	}
	n.trava.Lock()
	sabia := v.par.avisada || depois.contado
	n.trava.Unlock()
	if !sabia || e.reaberto(a) { // reaberto é conversa com o dono
		return
	}
	_, texto := n.comVolta(e, a, depois).descrever(n.horaLimite())
	n.avisarDoParado(e, a, v, texto)
}

// contarLimite guarda a mudança e a conta à tela e ao log. false = nada mudou.
func (n *Nucleo) contarLimite(e *espaco, a RegAgente, v *aberturaAgente, antes, depois limiteAgente, continuou bool) bool {
	if depois.igual(antes) {
		return false
	}
	n.anotarLimite(e, a, v, continuou)
	n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "limite", "agente": a.SessaoNome, "situacao": depois.situacao,
		"sozinho": depois.sozinho, "motivo": depois.motivo})
	n.publicar(Evento{Tipo: "limite", WS: e.ID, Agente: a.ID})
	return true
}

// avisarDoParado manda ao orquestrador um aviso sobre o ajudante que ainda deve a entrega; texto vem depois do código dele.
func (n *Nucleo) avisarDoParado(e *espaco, a RegAgente, v *aberturaAgente, texto string) {
	_, err := n.mudar(e, a.ID, v, func() (RegAgente, error) {
		avisou, err := e.reg.AvisarParado(a.ID, texto)
		if avisou {
			n.avisar(e, a.MissaoID)
		}
		return a, err
	})
	if err != nil && !errors.Is(err, ErrRegTransicao) {
		n.eventoAgente(e, a, "limite", err)
	}
}

// recuperarLimite: o servidor subiu com o agente vivo. O que já tinha acontecido não é avisado de novo.
func (n *Nucleo) recuperarLimite(e *espaco, a RegAgente, v *aberturaAgente) {
	n.restaurarLimite(e, a, v)
	if !n.olharLimite(e, a.ID, v) {
		return
	}
	n.trava.Lock()
	antes := v.lim
	v.lim.recuperada(n.horaLimite())
	depois := v.lim
	n.vigiarLimite(e, a.ID, v) // a conversa pode ainda não ter o que houve logo antes
	n.trava.Unlock()
	n.contarLimite(e, a, v, antes, depois, false)
}

// seguraAviso: o orquestrador espera o limite da conta, e o aviso espera com ele.
func (n *Nucleo) seguraAviso(e *espaco, id int64) bool {
	v := n.abertura(e, id)
	n.trava.Lock()
	defer n.trava.Unlock()
	return v.lim.segura(n.horaLimite())
}

// limiteAgora: a situação de quem está parado pelo limite e ainda tem o que fazer. false = não está.
func (n *Nucleo) limiteAgora(e *espaco, a RegAgente) (limiteAgente, bool) {
	if a.Estado != estadoVivo {
		return limiteAgente{}, false
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	l := v.lim
	n.trava.Unlock()
	if l.situacao == "" {
		return l, false
	}
	tem, err := e.temTrabalho(a)
	return n.comVolta(e, a, l), tem || err != nil
}

// ---------- o que se diz ----------

// descrever: a situação em poucas palavras (c-status) e o texto do aviso, que vem depois do código do ajudante.
func (l limiteAgente) descrever(agora time.Time) (curto, texto string) {
	const mandar = "espera você mandar continuar (c-continue)"
	parou, volta := parouLimite, ""
	if l.codex {
		parou += " do Codex"
	}
	if !l.volta.IsZero() {
		verbo := "volta "
		if l.volta.Before(agora) {
			verbo = "voltou "
		}
		volta = verbo + horaVolta(l.volta, agora)
	}
	esperaMandar := func(por string) (string, string) {
		curto, texto = por+"; "+mandar, fmt.Sprintf("%s e não continua sozinho: %s. Ele %s.", parou, por, mandar)
		if volta != "" {
			curto, texto = curto+"; o limite "+volta, texto+" O limite "+volta+"."
		}
		return curto, texto
	}
	switch {
	case l.sozinho:
		curto, texto = "continua sozinho", parou+" e continua sozinho quando ele voltar"
		if l.volta.After(agora) {
			curto, texto = curto+" "+horaVolta(l.volta, agora), texto+", "+horaVolta(l.volta, agora)
		} else if volta != "" { // leva uns minutos depois da hora
			curto, texto = curto+" em instantes; o limite "+volta, parou+", que "+volta+", e continua sozinho em instantes"
		}
		return curto, texto + ". Não feche nem delegue de novo."
	case l.compasso && l.volta.After(agora):
		quando := horaVolta(l.volta, agora)
		return "o compasso o faz continuar quando o limite voltar, " + quando,
			parou + ", que só volta " + quando + ". O compasso o faz continuar depois disso. Não feche nem delegue de novo."
	case l.compasso:
		return "o compasso o faz continuar em instantes; o limite " + volta,
			parou + ", que " + volta + ", e o compasso o faz continuar em instantes. Não feche nem delegue de novo."
	case l.situacao == limiteEnter:
		return "o limite voltou; " + mandar, parou + " e não continuou sozinho: o limite voltou com o computador dormindo. " +
			"Chame c-continue para ele seguir. Não feche nem delegue de novo."
	case l.situacao == limiteCancelada:
		return esperaMandar("a espera foi cancelada no terminal dele")
	case l.situacao == limiteParou:
		return esperaMandar(cmp.Or(l.motivo, "o Claude Code desistiu de esperar"))
	case l.volta.Sub(agora) > esperaMaxima: // a hora zero é passado
		return mandar + "; o limite " + volta, fmt.Sprintf("%s, que só %s. Faltando mais de 24 horas ele não continua sozinho: %s.", parou, volta, mandar)
	}
	curto, texto = mandar, parou+" e "+mandar+"."
	if volta != "" {
		curto, texto = curto+"; o limite "+volta, texto+" O limite "+volta+"."
	}
	return curto, texto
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

const continuacaoBarrada = "compasso: a task deste ajudante já acabou, por isso ele não continuou sozinho. Para seguir, escreva aqui."

// barrarContinuacao: por que o Claude Code não deve retomar este ajudante depois do limite; "" = pode. Quem já entregou
// refaria trabalho pronto; o reaberto conversa com o dono. O turno barrado não começa, e por isso nenhum Stop viria.
func (n *Nucleo) barrarContinuacao(e *espaco, a RegAgente, h sinalHook) string {
	if h.Evento != "UserPromptSubmit" || !continuacaoLimite(h.Prompt) {
		return ""
	}
	tem, err := e.temTrabalho(a)
	if err != nil || tem {
		if err != nil {
			n.eventoAgente(e, a, "limite", err)
		}
		return ""
	}
	n.eventoAgente(e, a, "continuacao_barrada", nil)
	return continuacaoBarrada
}

// temTrabalho: falso só no ajudante que já acabou a task e não foi reaberto.
func (e *espaco) temTrabalho(a RegAgente) (bool, error) {
	if a.Papel != "ajudante" || e.reaberto(a) {
		return true, nil
	}
	return e.reg.DeveEntrega(a.ID)
}
