package main

// Agente esperando o dono: o diálogo aberto na tela dele, visto pelos hooks (POST /interno/espera).

import (
	"cmp"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// pendencia: o diálogo aberto na tela do agente; desde "" = nenhum. quem é o agent_id do subagente ("" = o principal):
// ele continua usando ferramentas depois do Stop do principal, e um não pode limpar o diálogo do outro.
type pendencia struct{ quem, pergunta, desde string }

// sinalHook: o que os hooks de diálogo mandam ao /interno/espera.
type sinalHook struct {
	Evento     string          `json:"hook_event_name"`
	Subagente  string          `json:"agent_id"`
	Ferramenta string          `json:"tool_name"`
	Entrada    json.RawMessage `json:"tool_input"`
	Mensagem   string          `json:"message"` // Elicitation: o diálogo de um servidor MCP
	// o turno do ajudante
	Prompt   string          `json:"prompt"`        // UserPromptSubmit
	Erro     string          `json:"error"`         // StopFailure: o tipo do erro
	Resposta json.RawMessage `json:"tool_response"` // PostToolUse
	Fundo    []struct {      // Stop: o que segue rodando em segundo plano
		ID string `json:"id"`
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

// marcar começa a marca da abertura atual: daqui em diante, hook de uma abertura anterior não conta.
func (n *Nucleo) marcar(e *espaco, id int64) string {
	v := n.abertura(e, id)
	marca := uuid.NewString()[:8]
	n.trava.Lock()
	defer n.trava.Unlock()
	v.marca, v.pend = marca, pendencia{}
	return marca
}

// sinal: um hook diz que um diálogo abriu na tela do agente, que já não há o que esperar ou que o turno mudou.
func (n *Nucleo) sinal(e *espaco, a RegAgente, marca string, h sinalHook) {
	v := n.abertura(e, a.ID)
	pergunta := ""
	switch h.Evento {
	case "PreToolUse", "PermissionRequest", "Elicitation":
		pergunta = h.pergunta()
	}
	n.trava.Lock()
	if v.marca != "" && marca != v.marca { // hook atrasado de uma abertura anterior
		n.trava.Unlock()
		return
	}
	v.conversa.sinal(h, time.Now())
	antes := v.pend
	switch {
	case pergunta != "":
		v.pend = pendencia{h.Subagente, pergunta, agora()}
		if antes.quem == h.Subagente && antes.pergunta == pergunta { // o PreToolUse e o PermissionRequest do mesmo diálogo
			v.pend.desde = antes.desde
		}
	case h.Evento == "Interrupt" || h.Evento == "SessionStart" || h.Evento == "SessionEnd" || h.Subagente == antes.quem:
		v.pend = pendencia{}
	}
	if a.Papel == "ajudante" {
		// Stop com o diálogo do principal ainda aberto é a recusa com texto: o dono está ali
		n.turno(e, a.ID, v, h, antes.quem == "" && antes.desde != "")
	}
	mudou := v.pend != antes
	n.trava.Unlock()
	if mudou {
		n.publicar(Evento{Tipo: "espera", WS: e.ID, Agente: a.ID})
	}
}

// pendente: o diálogo que o agente tem aberto. Só de quem está vivo: agente encerrado não espera ninguém.
func (n *Nucleo) pendente(e *espaco, a RegAgente) pendencia {
	if a.Estado != "vivo" {
		return pendencia{}
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	return v.pend
}
