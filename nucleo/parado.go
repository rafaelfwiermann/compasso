package main

// Ajudante parado sem entregar: o turno visto pelos hooks, a tolerância e o aviso ao orquestrador.

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
	"time"
)

// parada: o turno do ajudante nesta abertura (com a trava na mão). Só em memória: o servidor que sobe a refaz pela conversa
// (recuperarParada).
type parada struct {
	motivo      string // "" = não está parado
	desde       string
	prazo       time.Duration   // a tolerância deste motivo
	parar       func()          // desarma o timer
	vez         int             // o prazo armado antes de uma mudança não vale
	avisada     bool            // o aviso desta parada já saiu
	conversa    bool            // o dono mandou mensagem ou interrompeu: não se avisa mais nesta abertura
	interrompeu bool            // das duas, a última foi interromper
	recusou     bool            // o dono recusou com texto o último pedido: se o turno acabar nisso, ele está ali
	fundo       map[string]bool // ids do que roda em segundo plano; true = é um subagente
	agendados   map[string]bool // mensagens que o Claude Code vai mandar sozinho
	listou      bool            // um Stop desta abertura já disse o que há nos dois
	deve        bool            // voltou da pausa sem ninguém o mandar seguir, e ainda deve a entrega
}

// segundoPlano acompanha, pelos hooks do principal, o que segue rodando ou marcado depois do turno. Vale para todo agente.
func (p *parada) segundoPlano(h sinalHook) {
	if h.Subagente != "" {
		return
	}
	switch h.Evento {
	case "Stop":
		p.fundo, p.agendados, p.listou = map[string]bool{}, map[string]bool{}, h.Fundo != nil
		for _, t := range h.Fundo {
			p.fundo[t.ID] = t.Tipo == "subagent"
		}
		for _, c := range h.Agendados {
			p.agendados[c.Prompt] = true
		}
	case "UserPromptSubmit":
		if id := tarefaAcabou(h.Prompt); id != "" { // uma tarefa de fundo acordou o agente
			delete(p.fundo, id)
		}
	case "PostToolUse":
		var r struct {
			ID string `json:"backgroundTaskId"`
		}
		if json.Unmarshal(h.Resposta, &r) == nil && r.ID != "" {
			if p.fundo == nil {
				p.fundo = map[string]bool{}
			}
			p.fundo[r.ID] = false
		}
	}
}

func (p *parada) desarmar() {
	p.vez++
	if p.parar != nil {
		p.parar()
	}
}

// subagente: há um rodando em segundo plano, que ao acabar acorda o ajudante.
func (p *parada) subagente() bool {
	for _, sub := range p.fundo {
		if sub {
			return true
		}
	}
	return false
}

// folgaAvisada: na conversa, o fim do turno pode levar uma hora um pouco mais nova que a do aviso que sai na hora.
const folgaAvisada = 10 * time.Second

const (
	motivoStop     = "terminou o turno e ficou parado"
	motivoEstranho = "não sei por quê"
)

var reTarefa = regexp.MustCompile(`<task-id>([^<]*)</task-id>`)

// tarefaAcabou: o id da tarefa de fundo (comando ou subagente) cujo fim acordou o agente; "" = o prompt não é esse aviso.
func tarefaAcabou(prompt string) string {
	if m := reTarefa.FindStringSubmatch(prompt); m != nil && strings.HasPrefix(strings.TrimSpace(prompt), "<task-notification>") {
		return m[1]
	}
	return ""
}

// errosFixos: os do StopFailure que não se resolvem sozinhos (avisa na hora).
var errosFixos = map[string]string{
	"authentication_failed":  "falha de login",
	"oauth_org_not_allowed":  "organização sem acesso",
	"account_on_hold":        "conta suspensa",
	"billing_error":          "problema de cobrança",
	"invalid_request":        "pedido recusado pela API",
	"model_not_found":        "modelo indisponível",
	"cloud_credential_error": "credencial da nuvem inválida",
	"context_window":         "a conversa não cabe mais no modelo", // este e o de baixo, só do Codex (errosCodex)
	"policy":                 "pedido recusado pelas regras de uso da IA",
}

// tolerancia: quanto o ajudante fica parado antes do aviso. Lê o config.json: chame sem a trava na mão.
func (n *Nucleo) tolerancia() time.Duration {
	return cmp.Or(n.Tolerancia, time.Duration(n.config().ParadoAvisoMin)*time.Minute)
}

// erroTurno: o motivo e quanto esperar antes de avisar (0 = na hora; o que passa sozinho espera a tolerância).
func erroTurno(tipo string, tolerancia time.Duration) (string, time.Duration) {
	switch tipo {
	case "server_error":
		return "erro no servidor da API", tolerancia
	case "rate_limit": // não é na hora: a volta do limite está na conversa, que atrasa em relação ao hook
		return motivoLimite, tolerancia
	case "max_output_tokens":
		return "resposta passou do tamanho máximo", tolerancia
	case erroEstranho:
		return motivoEstranho, tolerancia
	case "unknown", "":
		return "erro da API", tolerancia
	}
	return cmp.Or(errosFixos[tipo], "erro da API: "+tipo), 0
}

// turno acompanha o ajudante por um hook, com a trava na mão: arma o aviso quando o turno acaba sem nada que o vá
// retomar, e desarma quando ele volta a trabalhar, abre um diálogo ou o dono entra. aberto = o hook chegou com um diálogo
// do principal aberto. tolerancia vem de quem chama, lida antes da trava; só o Stop e o StopFailure a usam.
func (n *Nucleo) turno(e *espaco, id int64, v *aberturaAgente, h sinalHook, aberto bool, tolerancia time.Duration) {
	p := &v.par
	if h.Evento == "Notification" { // só conta do limite (limite.go): não é trabalho nem conversa
		return
	}
	if h.Subagente != "" { // segue depois do Stop do principal: ainda há trabalho, e o prazo recomeça
		if p.motivo != "" && !p.avisada {
			n.armar(e, id, v, p.motivo, p.prazo)
		}
		return
	}
	motivo, prazo := "", time.Duration(0)
	recusou := aberto || p.recusou // aberto até o fim das ferramentas ou do turno: não foi aprovado
	p.recusou = recusou && (h.Evento == "PostToolBatch" || h.Evento == "Stop")
	switch h.Evento {
	case "SessionStart":
		if p.deve { // voltou da pausa parado como estava: se ninguém o fizer seguir, o orquestrador fica sabendo
			motivo, prazo = motivoStop, n.Tolerancia
		}
	case "Stop":
		if !recusou && len(p.fundo)+len(p.agendados) == 0 {
			motivo, prazo = motivoStop, tolerancia
		}
	case "StopFailure":
		motivo, prazo = erroTurno(h.Erro, tolerancia)
		// o StopFailure não traz o segundo plano: vale o que se viu. Erro que passa sozinho espera a tarefa acordar o agente
		if prazo > 0 && motivo != motivoLimite && len(p.fundo) > 0 {
			motivo = ""
		}
	case "Interrupt":
		p.conversa, p.interrompeu = true, true
	case "UserPromptSubmit":
		switch texto := strings.TrimSpace(h.Prompt); {
		case strings.HasPrefix(texto, "<task-notification>"): // uma tarefa de fundo acordou o agente (segundoPlano)
		// shortcut: o prompt agendado é comparado inteiro e o hook o corta em 1000 letras; um longo conta como do dono
		case !p.agendados[h.Prompt] && !continuacaoLimite(texto) && !recadoDoCompasso(texto) && !strings.Contains(texto, chamadaInicial):
			p.conversa, p.interrompeu = true, false
		}
	}
	p.deve = false
	switch {
	case motivo == "":
		p.desarmar()
		p.motivo, p.avisada = "", false
	case !p.avisada: // um aviso só por parada
		n.armar(e, id, v, motivo, prazo)
	}
}

// armar: com a trava na mão.
func (n *Nucleo) armar(e *espaco, id int64, v *aberturaAgente, motivo string, prazo time.Duration) {
	p := &v.par
	p.desarmar()
	if p.motivo != motivo {
		p.desde = agora()
	}
	p.motivo, p.prazo = motivo, prazo
	vez := p.vez
	p.parar = n.Depois(prazo, func() { n.fundo(func() { n.avisarParado(e, id, v, vez) }) })
}

// O que o aviso de parado diz, depois do código do ajudante; %s é o motivo.
const (
	paradoSegue     = "parou sem entregar (%s). Para ele seguir, chame c-continue."
	paradoPrecisa   = "parou sem entregar (%s). Resolvido isso, chame c-continue para ele seguir."
	paradoSemPorque = "parou, e não sei por quê: o compasso não entendeu o que o Codex gravou. Peça ao dono para olhar o terminal dele; para ele seguir, chame c-continue."
)

// avisarParado: o prazo venceu. Confere de novo o que pode ter mudado e avisa o orquestrador.
func (n *Nucleo) avisarParado(e *espaco, id int64, v *aberturaAgente, vez int) {
	n.trava.Lock()
	vale, motivo, prazo := v.par.vez == vez, v.par.motivo, v.par.prazo
	n.trava.Unlock()
	if !vale {
		return
	}
	texto := fmt.Sprintf(paradoSegue, motivo)
	if motivo == motivoEstranho {
		texto = paradoSemPorque
	}
	if prazo == 0 { // não passa sozinho
		texto = fmt.Sprintf(paradoPrecisa, motivo)
	}
	if motivo == motivoLimite || motivo == motivoStop {
		n.olharLimite(e, id, v) // lê a conversa: fora das travas
		n.trava.Lock()
		l := v.lim
		n.trava.Unlock()
		if l.situacao != "" {
			if p, _ := e.parados.de(id); !p.Contado.IsZero() { // o aviso da volta, que saiu antes, já falou dele
				n.trava.Lock()
				if v.par.vez == vez {
					v.par.avisada, v.par.motivo = true, motivoLimite
				}
				n.trava.Unlock()
				return
			}
			motivo = motivoLimite
			if a, err := e.reg.Agente(id); err == nil {
				l = n.comVolta(e, a, l)
			}
			_, texto = l.descrever(n.horaLimite())
		}
	}
	_, err := n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Agente(id)
		if err != nil || a.Estado != estadoVivo || a.FecharEm != "" || e.reaberto(a) { // reaberto é conversa com o dono
			return a, err
		}
		n.trava.Lock()
		vale := v.par.vez == vez && !v.par.conversa && v.pendencia().desde == ""
		n.trava.Unlock()
		if !vale {
			return a, nil
		}
		avisou, err := e.reg.AvisarParado(id, texto)
		if err != nil || !avisou {
			return a, err
		}
		n.trava.Lock()
		if v.par.vez == vez {
			v.par.avisada, v.par.motivo = true, motivo
		}
		n.trava.Unlock()
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "parado", "agente": a.SessaoNome, "motivo": motivo})
		n.avisar(e, a.MissaoID)
		return a, nil
	})
	if err != nil && !errors.Is(err, ErrRegTransicao) {
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "parado", "id": id, "erro": err.Error()})
	}
}

// recuperarParada: o servidor subiu, e a conversa, já em dia, diz que o turno do ajudante acabou em parou. Refaz o que os hooks
// teriam contado: avisa quem ainda não foi avisado, e não repete o aviso que já saiu.
// shortcut: a recusa com texto logo antes de parar não é vista; ler o resultado da ferramenta se avisar à toa.
func (n *Nucleo) recuperarParada(e *espaco, a RegAgente, v *aberturaAgente, parou time.Time) {
	interrompeu, falou, err := e.donoNaConversa(a)
	var fundo map[string]bool
	avisado := false
	if err == nil {
		fundo, err = e.fundoNaConversa(a)
	}
	if err == nil {
		avisado, err = e.reg.ParadaAvisada(a, parou.Add(-folgaAvisada))
	}
	motivo, prazo := motivoStop, time.Duration(0)
	if err == nil {
		motivo, prazo, err = n.motivoDaParada(e, a)
	}
	if err != nil {
		n.eventoAgente(e, a, "parado", err)
		return
	}
	n.trava.Lock()
	defer n.trava.Unlock()
	p := &v.par
	if v.conversa.ouvido || p.motivo != "" { // um hook já contou
		return
	}
	p.interrompeu, p.conversa, p.fundo = interrompeu, interrompeu || falou, fundo
	if len(fundo) > 0 { // o que acabar o acorda
		return
	}
	if avisado {
		p.motivo, p.avisada = motivo, true
	} else {
		n.armar(e, a.ID, v, motivo, prazo)
	}
	p.desde = parou.Format(time.RFC3339)
}

// fundoNaConversa: o que esta abertura pôs em segundo plano e ainda não acabou; true = é um subagente.
func (e *espaco) fundoNaConversa(a RegAgente) (map[string]bool, error) {
	if codex, err := e.emCodex(a); err == nil && codex { // nele, nada em segundo plano o acorda
		return nil, nil
	}
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(s.Transcricao)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	inicio, _ := time.Parse(time.RFC3339, a.VivoEm)
	return lerFundo(f, st.Size(), inicio)
}

func lerFundo(r io.ReaderAt, tam int64, inicio time.Time) (map[string]bool, error) {
	fundo, acabou := map[string]bool{}, map[string]bool{}
	err := linhasDeTras(r, tam, func(_ int64, l []byte) bool {
		var x struct {
			Timestamp   string
			IsSidechain bool
			Uso         json.RawMessage `json:"toolUseResult"`
		}
		if json.Unmarshal(l, &x) != nil || x.IsSidechain {
			return true
		}
		if em, err := time.Parse(time.RFC3339, x.Timestamp); err == nil && em.Before(inicio) {
			return false
		}
		for _, m := range reTarefa.FindAllSubmatch(l, -1) { // o aviso do fim, que vem depois do começo
			acabou[string(m[1])] = true
		}
		var uso struct {
			Comando   string `json:"backgroundTaskId"`
			Subagente string `json:"agentId"`
			Status    string `json:"status"`
			Parada    string `json:"task_id"` // o TaskStop: quem ele para não manda aviso
		}
		if json.Unmarshal(x.Uso, &uso) != nil { // em muitas ferramentas, é só um texto
			return true
		}
		acabou[uso.Parada] = true
		if uso.Comando != "" && !acabou[uso.Comando] {
			fundo[uso.Comando] = false
		}
		if uso.Status == "async_launched" && uso.Subagente != "" && !acabou[uso.Subagente] {
			fundo[uso.Subagente] = true
		}
		return true
	})
	return fundo, err
}

// paradoAgora: o motivo e desde quando, do ajudante vivo cujo aviso já saiu e que continua parado.
func (n *Nucleo) paradoAgora(e *espaco, a RegAgente) (motivo, desde string) {
	if a.Estado != estadoVivo {
		return "", ""
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	if !v.par.avisada {
		return "", ""
	}
	return v.par.motivo, v.par.desde
}
