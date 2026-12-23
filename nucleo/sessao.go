package main

// Sessões do Claude Code de um agente: os hooks SessionStart e SessionEnd, a cópia das transcrições (a cópia em si está
// em transcricao.go) e qual conversa retomar.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// copiar traz as transcrições do agente para sessoes\. A trava é só dele: duas cópias juntas da mesma sessão poderiam
// deixar a mais velha por cima.
func (n *Nucleo) copiar(e *espaco, a RegAgente) {
	k := e.chave(a.ID)
	n.trava.Lock()
	mu := n.copias[k]
	if mu == nil {
		mu = &sync.Mutex{}
		n.copias[k] = mu
	}
	n.trava.Unlock()
	mu.Lock()
	defer mu.Unlock()

	ss, err := e.reg.Sessoes(a.ID)
	if err != nil || len(ss) == 0 {
		return
	}
	dir, err := e.dirAgente(a)
	if err != nil {
		return
	}
	for _, s := range ss {
		origem := s.Transcricao
		if origem == "" { // o SessionStart não chegou: o lugar padrão do Claude Code
			origem = n.transcricaoPadrao(e, s.SessionID)
		}
		if _, err := os.Stat(origem); errors.Is(err, os.ErrNotExist) {
			continue // sessão que não chegou a escrever, ou que o Claude Code já apagou
		}
		copia := filepath.Join(dir, "sessoes", filepath.Base(origem))
		err := copiarTranscricao(origem, filepath.Dir(copia))
		// o Windows recusa trocar a cópia enquanto alguém a lê (app, antivírus), e esta pode ser a última chance
		for espera := 50 * time.Millisecond; err != nil && espera < time.Second; espera *= 2 {
			time.Sleep(espera)
			err = copiarTranscricao(origem, filepath.Dir(copia))
		}
		if err == nil {
			var st os.FileInfo
			if st, err = os.Stat(copia); err == nil {
				rel, _ := filepath.Rel(e.dir, copia)
				err = e.reg.SessaoCopiada(a.ID, s.SessionID, rel, st.Size())
			}
		}
		if err != nil {
			n.eventoAgente(e, a, "copiar", err)
		}
	}
}

// transcricaoPadrao: onde o Claude Code grava a conversa de uma sessão aberta na pasta do projeto.
func (n *Nucleo) transcricaoPadrao(e *espaco, sessao string) string {
	return filepath.Join(n.Casa, ".claude", "projects", reNaoAlfa.ReplaceAllString(e.Caminho, "-"), sessao+".jsonl")
}

// sessaoParaRetomar: a última sessão do agente, com a transcrição no lugar em que o Claude Code a procura (se ele já a
// apagou, volta a cópia do compasso). sql.ErrNoRows = nenhuma sessão começou.
func (e *espaco) sessaoParaRetomar(a RegAgente) (string, error) {
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(s.Transcricao); !errors.Is(err, os.ErrNotExist) {
		return s.SessionID, err
	}
	copia := filepath.Join(e.dir, s.Copia)
	if _, err := os.Stat(copia); s.Copia == "" || errors.Is(err, os.ErrNotExist) {
		return "", recusado("a conversa do %s não existe mais: não achei %s nem a cópia do compasso", a.Codigo(), s.Transcricao)
	}
	if err := copiarTranscricao(copia, filepath.Dir(s.Transcricao)); err != nil {
		return "", fmt.Errorf("devolver a conversa do %s ao lugar: %w", a.Codigo(), err)
	}
	return s.SessionID, nil
}

var (
	reNaoAlfa = regexp.MustCompile(`[^A-Za-z0-9]`)
	reSessao  = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
)

// sessaoHook: o JSON que o Claude Code manda ao hook.
type sessaoHook struct {
	Evento      string `json:"hook_event_name"`
	SessionID   string `json:"session_id"`
	Transcricao string `json:"transcript_path"`
	Source      string `json:"source"`
	Reason      string `json:"reason"`
	Modelo      string `json:"model"`
}

// sessao trata SessionStart e SessionEnd. Responde logo (o SessionEnd tem 1,5 s) e copia depois.
func (n *Nucleo) sessao(e *espaco, a RegAgente, h sessaoHook, inbox string) error {
	if !reSessao.MatchString(h.SessionID) || !strings.EqualFold(filepath.Ext(h.Transcricao), ".jsonl") {
		return fmt.Errorf("hook sem session_id ou transcript_path válidos: %q %q", h.SessionID, h.Transcricao)
	}
	nova := RegSessao{AgenteID: a.ID, SessionID: h.SessionID, Origem: "startup", Transcricao: h.Transcricao, Modelo: h.Modelo}
	switch h.Evento {
	case "SessionStart":
		switch h.Source {
		case "resume", "clear", "compact", "fork":
			nova.Origem = h.Source
		}
		ss, _ := e.reg.Sessoes(a.ID)
		if i := slices.IndexFunc(ss, func(s RegSessao) bool { return s.SessionID == h.SessionID }); i >= 0 {
			// o /compact não muda a sessão, e é por "resume" que se sabe que o agente foi reaberto; já a linha aberta com outra
			// origem é de quem foi recomeçado (recomecar.go), que não vira reaberto
			if ja := ss[i]; h.Source == "compact" && ja.Origem == "resume" || h.Source == "resume" && ja.FechadaEm == "" {
				nova.Origem = ja.Origem
			}
		}
		if inbox != "" {
			if err := e.reg.GravarInbox(a.ID, inbox); err != nil {
				return err
			}
		}
		if err := e.reg.AbrirSessao(nova); err != nil {
			return err
		}
	case "SessionEnd":
		ss, err := e.reg.Sessoes(a.ID)
		if err != nil {
			return err
		}
		conhecida := false
		for _, s := range ss {
			conhecida = conhecida || (s.SessionID == h.SessionID && s.Transcricao != "")
		}
		if !conhecida { // o SessionStart não chegou
			if err := e.reg.AbrirSessao(nova); err != nil {
				return err
			}
		}
		if err := e.reg.FecharSessao(a.ID, h.SessionID, h.Reason); err != nil {
			return err
		}
		n.fundo(func() { n.copiar(e, a) })
		avisarMemoria := n.fimNaMemoria(e, a.ID, h.SessionID) // no /clear o agente segue, com outra conversa
		n.fundo(func() { avisarMemoria(prazoFimMemoria) })
	default:
		return fmt.Errorf("evento de hook desconhecido: %q", h.Evento)
	}
	n.publicar(Evento{Tipo: "sessao", WS: e.ID, Agente: a.ID})
	return nil
}
