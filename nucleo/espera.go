package main

// Agente esperando o dono: os diálogos abertos na tela dele, vistos pelos hooks (POST /interno/espera). O que os hooks não
// contam vem da transcrição (conferir.go); o que contaram sobrevive ao reinício do servidor (guardados.go).

import (
	"cmp"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
)

// dialogoAberto: um pedido aberto na tela do agente. O terminal mostra um por vez, na ordem dos PermissionRequest.
type dialogoAberto struct {
	quem       string // o agent_id do subagente; "" = o principal
	id         string // tool_use_id; "" = veio só do PermissionRequest, que não o traz
	ferramenta string // "" = o diálogo de um servidor MCP
	entrada    string // o tool_input, para casar os sinais sem id
	pergunta   string
	desde      time.Time
	pedido     bool // o PermissionRequest já chegou; antes dele (só PreToolUse) a vez na tela não está decidida
	incerto    bool // só a transcrição o mostra: pode ser uma ferramenta rodando, sem nada na tela
}

type dialogosAbertos []dialogoAberto

// sinalHook: o que os hooks de diálogo mandam ao /interno/espera.
type sinalHook struct {
	Evento      string          `json:"hook_event_name"`
	Sessao      string          `json:"session_id"`
	Transcricao string          `json:"transcript_path"`
	Subagente   string          `json:"agent_id"`
	ID          string          `json:"tool_use_id"`
	Ferramenta  string          `json:"tool_name"`
	Entrada     json.RawMessage `json:"tool_input"`
	Mensagem    string          `json:"message"` // Elicitation: o diálogo de um servidor MCP; Notification: o texto
	Aviso       string          `json:"notification_type"`
	// o turno do ajudante
	Prompt   string          `json:"prompt"`        // UserPromptSubmit
	Erro     string          `json:"error"`         // StopFailure: o tipo do erro
	Resposta json.RawMessage `json:"tool_response"` // PostToolUse
	Fundo    []struct {      // Stop: o que segue rodando em segundo plano; nil = o hook não disse
		ID   string `json:"id"`
		Tipo string `json:"type"`
	} `json:"background_tasks"`
	Final     json.RawMessage `json:"last_assistant_message"` // Stop: a resposta final do turno
	Agendados []struct {      // Stop: o que vai acordar a sessão sozinho
		Prompt string `json:"prompt"`
	} `json:"session_crons"`
}

// Em letras. A tela mostra a pergunta inteira (issue #55) e só corta o que um agente mandar de desmedido, porque a
// árvore é lida a toda hora.
const maxPergunta = 4000

// pergunta: o texto do diálogo, com as quebras de linha dele.
func (h sinalHook) pergunta() string {
	var in struct {
		Questions []struct {
			Question string `json:"question"`
		} `json:"questions"`
		Plan    string `json:"plan"`
		Command string `json:"command"`
		Arquivo string `json:"file_path"`
	}
	_ = json.Unmarshal(h.Entrada, &in) // ferramenta de MCP pode usar estes nomes com outro tipo: fica o que deu
	s := h.Mensagem
	switch {
	case h.Evento == "Elicitation":
	case len(in.Questions) > 0:
		s = in.Questions[0].Question
		if mais := len(in.Questions) - 1; mais > 0 {
			s = fmt.Sprintf("(1 de %d) %s", mais+1, s)
		}
	case h.Ferramenta == "ExitPlanMode":
		s = "aprovar o plano: " + in.Plan
	default:
		s = "permissão para " + h.Ferramenta
		if d := cmp.Or(in.Command, in.Arquivo); d != "" {
			s += ": " + d
		}
	}
	s = strings.TrimSpace(strings.ReplaceAll(s, "\r\n", "\n"))
	if r := []rune(s); len(r) > maxPergunta {
		s = string(r[:maxPergunta-1]) + "…"
	}
	return s
}

// mesmaEntrada: o texto de um tool_input que não depende da ordem dos campos nem dos espaços.
func mesmaEntrada(j json.RawMessage) string {
	var v any
	if json.Unmarshal(j, &v) != nil {
		return string(j)
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// dialogo: o que o hook abre ou, nos que fecham, com o que comparar.
func (h sinalHook) dialogo(em time.Time) dialogoAberto {
	d := dialogoAberto{quem: h.Subagente, id: h.ID, ferramenta: h.Ferramenta, entrada: mesmaEntrada(h.Entrada), desde: em}
	switch h.Evento {
	case "PreToolUse", "PermissionRequest", "Elicitation":
		d.pergunta, d.pedido = h.pergunta(), h.Evento != "PreToolUse"
	}
	return d
}

// sinal devolve os diálogos depois de um hook, que só fecha o que ele prova que fechou (a tabela medida está em
// docs/arquitetura-v2.md, 6.4). d é o h.dialogo.
func (ds dialogosAbertos) sinal(h sinalHook, d dialogoAberto) dialogosAbertos {
	quem := d.quem
	switch h.Evento {
	case "PreToolUse", "PermissionRequest", "Elicitation":
		return ds.abrir(d)
	case "PostToolUse", "PostToolUseFailure", "ElicitationResult": // uma ferramenta só fecha o diálogo dela
		ds = ds.semUm(func(x dialogoAberto) bool { return d.id != "" && x.id == d.id })
		return ds.semUm(func(x dialogoAberto) bool { return x.id == "" && x.mesmaChamada(d) })
	case "UserPromptSubmit": // chega quando a mensagem entra na fila, com o diálogo ainda aberto: só conta o fim de um subagente
		if quem = tarefaAcabou(h.Prompt); quem == "" {
			return ds
		}
	case "SubagentStop":
		if quem == "" {
			return ds
		}
	case "PostToolBatch", "Stop", "StopFailure", "Interrupt", "SessionStart", "SessionEnd":
	default:
		return ds
	}
	return slices.DeleteFunc(ds, func(x dialogoAberto) bool {
		if h.Evento == "Stop" && x.quem != "" { // o subagente morto pelo dono não dá SubagentStop
			return !h.segue(x.quem)
		}
		return x.quem == quem
	})
}

// segue: pelo que o Stop diz, o subagente ainda roda.
func (h sinalHook) segue(subagente string) bool {
	for _, t := range h.Fundo {
		if t.ID == subagente {
			return true
		}
	}
	return h.Fundo == nil
}

func (x dialogoAberto) mesmaChamada(d dialogoAberto) bool {
	return x.quem == d.quem && x.ferramenta == d.ferramenta && x.entrada == d.entrada
}

// abrir põe d no fim da fila. O PreToolUse e o PermissionRequest do mesmo diálogo são um só, na vez do segundo.
func (ds dialogosAbertos) abrir(d dialogoAberto) dialogosAbertos {
	i := slices.IndexFunc(ds, func(x dialogoAberto) bool {
		if d.id != "" && x.id != "" {
			return x.id == d.id
		}
		return !x.pedido && x.mesmaChamada(d)
	})
	if i >= 0 {
		d.id = cmp.Or(d.id, ds[i].id)
		if !ds[i].incerto {
			d.desde = ds[i].desde
		}
		ds = slices.Delete(ds, i, i+1)
	}
	return append(ds, d)
}

func (ds dialogosAbertos) semUm(casa func(dialogoAberto) bool) dialogosAbertos {
	if i := slices.IndexFunc(ds, casa); i >= 0 {
		return slices.Delete(ds, i, i+1)
	}
	return ds
}

// doPrincipal: há diálogo do principal com certeza aberto.
func (ds dialogosAbertos) doPrincipal() bool {
	return slices.ContainsFunc(ds, func(d dialogoAberto) bool { return d.quem == "" && !d.incerto })
}

// pendencia: o que a árvore diz de um agente. desde "" = nenhum diálogo aberto. trava diz por que não se deve escrever no
// terminal dele mesmo assim: "abrindo" (o Claude ainda não está pronto) ou "incerto" (não há como saber se há diálogo).
// parado: desde quando não há turno em curso; "" = trabalhando, ou não se sabe.
type pendencia struct{ pergunta, desde, trava, parado string }

// pendencia: com a trava do Nucleo na mão.
func (v *aberturaAgente) pendencia() (p pendencia) {
	incerto := v.conf.faltam > 0
	for _, d := range v.dialogos {
		if d.incerto {
			incerto = true
		} else if p.desde == "" {
			p.pergunta, p.desde = d.pergunta, d.desde.Format(time.RFC3339)
		}
	}
	switch {
	case !v.pronto && v.marca != "":
		p.trava = "abrindo"
	case !v.pronto || incerto: // sem marca não há hooks (outra CLI)
		p.trava = "incerto"
	}
	if v.pronto && !v.conversa.ocupado && !v.conversa.parou.IsZero() {
		p.parado = v.conversa.parou.Format(time.RFC3339)
	}
	return p
}

// marcar começa a marca da abertura atual: daqui em diante, hook de uma abertura anterior não conta.
func (n *Nucleo) marcar(e *espaco, id int64) string {
	v := n.abertura(e, id)
	marca := uuid.NewString()[:8]
	n.trava.Lock()
	defer n.trava.Unlock()
	v.marca, v.pronto, v.dialogos, v.conf = marca, false, nil, conferencia{}
	return marca
}

// sinal: um hook diz que um diálogo abriu na tela do agente, que fechou ou que o turno mudou. true = é um pedido de permissão
// que o compasso recusa (permissao.go): não espera o dono.
func (n *Nucleo) sinal(e *espaco, a RegAgente, marca string, h sinalHook) (recusa bool) {
	v := n.abertura(e, a.ID)
	d := h.dialogo(time.Now())
	recusa = recusavel(a, h) && n.config().AjudantePermissao == "recusar" // lê o arquivo antes da trava, como o de baixo
	// lida antes da trava, só quando o turno acabou
	var tolerancia time.Duration
	if a.Papel == "ajudante" && (h.Evento == "Stop" || h.Evento == "StopFailure") {
		tolerancia = n.tolerancia()
	}
	continua := false
	if h.Erro == "rate_limit" {
		var err error
		if continua, err = e.abertoSozinho(a); err != nil {
			n.eventoAgente(e, a, "limite", err)
		}
	}
	n.trava.Lock()
	if v.marca != "" && marca != v.marca { // hook atrasado de uma abertura anterior
		n.trava.Unlock()
		return false
	}
	antes, aberto, limite, tinha := v.pendencia(), v.dialogos.doPrincipal(), v.lim, slices.Clone(v.dialogos)
	ocupado := v.conversa.ocupado
	v.conversa.sinal(h, d.desde)
	v.par.segundoPlano(h)
	if v.conversa.ocupado {
		v.avisado = time.Time{} // o aviso virou turno
	}
	if !ocupado && v.conversa.ocupado { // turno novo
		v.recusas = 0
	}
	falou := falaDoDono(a, h)
	v.ouvindo = v.conversa.ocupado && (v.ouvindo || falou)
	if recusa = recusa && v.recusas < maxRecusas; recusa {
		v.recusas++
		h.Evento = "" // daqui em diante não há diálogo: só conta como trabalho
	}
	vez := v.recusas
	v.comecou(h)
	v.guardado = v.guardado || h.Evento == guardaDoCodex
	v.pronto = true // nenhum hook sai antes de o dono passar pelos avisos de abertura
	v.dialogos = v.dialogos.sinal(h, d)
	if a.Papel == "ajudante" {
		n.turno(e, a.ID, v, h, aberto, tolerancia)
	}
	n.sinalLimite(e, a.ID, v, h, continua, n.horaLimite())
	n.vigiar(e, a.ID, v)
	mudou, limiteNovo, guardar := v.pendencia() != antes, v.lim, !slices.Equal(tinha, v.dialogos)
	n.trava.Unlock()
	if guardar {
		n.guardarDialogos(e, a, v)
	}
	if falou {
		n.donoFalou(e, a)
	}
	n.mudouLimite(e, a, v, limite, limiteNovo, h.Aviso == avisoVoltou || continuacaoLimite(h.Prompt))
	if mudou {
		n.publicar(Evento{Tipo: "espera", WS: e.ID, Agente: a.ID})
	}
	if recusa { // sem o comando: pode ter segredo
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "permissao_recusada", "agente": a.SessaoNome,
			"ferramenta": h.Ferramenta, "vez": vez})
	}
	return recusa
}

// pendente: o que o agente espera do dono. Só de quem está vivo: agente encerrado não espera ninguém.
func (n *Nucleo) pendente(e *espaco, a RegAgente) pendencia {
	switch a.Estado {
	case estadoAbrindo:
		return pendencia{trava: "abrindo"}
	case estadoVivo:
	default:
		return pendencia{}
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	return v.pendencia()
}
