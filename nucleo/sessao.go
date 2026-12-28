package main

// Sessões do Claude Code de um agente: os hooks SessionStart e SessionEnd, a cópia das transcrições (a cópia em si está
// em transcricao.go) e qual conversa retomar.

import (
	"database/sql"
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

// copiar traz as transcrições do agente para sessoes\. O erro que devolve já foi para o log. A trava é só dele: duas cópias
// juntas da mesma sessão poderiam deixar a mais velha por cima.
func (n *Nucleo) copiar(e *espaco, a RegAgente) (erros error) {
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
	var dir string
	if err == nil && len(ss) > 0 {
		dir, err = e.dirAgente(a)
	}
	if err != nil {
		n.eventoAgente(e, a, "copiar", err)
		return err
	}
	for _, s := range ss {
		origem := s.Transcricao
		if origem == "" { // o SessionStart não chegou: o lugar padrão do Claude Code
			pasta, err := e.pastaDe(a)
			if err != nil {
				n.eventoAgente(e, a, "copiar", err)
				erros = errors.Join(erros, err)
				continue
			}
			origem = n.transcricaoPadrao(contaDo(usoClaude, a), pasta, s.SessionID)
		}
		if _, err := os.Stat(origem); errors.Is(err, os.ErrNotExist) {
			continue // sessão que não chegou a escrever, ou que o Claude Code já apagou
		}
		copia := filepath.Join(dir, "sessoes", filepath.Base(origem))
		err := copiarTranscricao(origem, filepath.Dir(copia))
		if err == nil {
			var st os.FileInfo
			if st, err = os.Stat(copia); err == nil {
				rel, _ := filepath.Rel(e.dir, copia)
				err = e.reg.SessaoCopiada(a.ID, s.SessionID, rel, st.Size())
			}
		}
		if err != nil {
			n.eventoAgente(e, a, "copiar", err)
			erros = errors.Join(erros, err)
		}
	}
	return erros
}

// transcricaoPadrao: onde o Claude Code grava a conversa de uma sessão aberta nesta conta e nesta pasta.
func (n *Nucleo) transcricaoPadrao(conta, pasta, sessao string) string {
	return filepath.Join(n.pastaDaConta(separarConta(conta)), "projects", reNaoAlfa.ReplaceAllString(pasta, "-"), sessao+".jsonl")
}

// arqSemFala guarda, na pasta do orquestrador, a sessão aberta sem pergunta inicial: sem ninguém falar, o Claude Code não
// grava a conversa, e a falta do arquivo não é uma conversa perdida.
const arqSemFala = "sem-fala"

func marcarSemFala(dirAgente, sessao string) error {
	if err := os.MkdirAll(dirAgente, 0o755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dirAgente, arqSemFala), []byte(sessao), 0o644)
}

// semFala: a sessão é a que abriu calada.
func (e *espaco) semFala(a RegAgente, sessao string) bool {
	dir, err := e.dirAgente(a)
	if err != nil {
		return false
	}
	b, err := os.ReadFile(filepath.Join(dir, arqSemFala))
	return err == nil && string(b) == sessao
}

// sessaoParaRetomar: a última conversa do agente e o arquivo em que ela está. sql.ErrNoRows = não há conversa: nenhuma
// sessão começou, ou a que abriu calada não chegou a ter fala.
//
// O Claude Code procura a conversa na pasta dele para este projeto e, se não há, nas dos outros; achada, segue gravando nesse
// mesmo arquivo. Por isso, quando a pasta do projeto muda de lugar, a conversa fica onde estava, e a cópia do compasso só volta
// se não sobrou nenhuma: posta na pasta nova, seria ela, mais velha, a retomada.
func (e *espaco) sessaoParaRetomar(a RegAgente) (retomada, error) {
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return retomada{}, err
	}
	volta := retomada{sessao: s.SessionID, origem: "resume", arquivo: s.Transcricao}
	arqs, err := arquivosDaConversa(s.Transcricao)
	if err != nil {
		return retomada{}, err
	}
	volta.repetida = len(arqs) > 1
	if _, err := os.Stat(s.Transcricao); !errors.Is(err, os.ErrNotExist) {
		return volta, err
	}
	if len(arqs) > 0 { // versões anteriores do compasso anotavam o lugar que o SessionStart diz (sessao)
		volta.arquivo = arqs[0]
		return volta, nil
	}
	copia := filepath.Join(e.dir, s.Copia)
	if _, err := os.Stat(copia); s.Copia == "" || errors.Is(err, os.ErrNotExist) {
		if s.Copia == "" && e.semFala(a, s.SessionID) {
			return retomada{}, sql.ErrNoRows
		}
		return retomada{}, recusado("a conversa do %s não existe mais: não achei %s nem a cópia do compasso", a.Codigo(), s.Transcricao)
	}
	if err := copiarTranscricao(copia, filepath.Dir(s.Transcricao)); err != nil {
		return retomada{}, fmt.Errorf("devolver a conversa do %s ao lugar: %w", a.Codigo(), err)
	}
	return volta, nil
}

// arquivosDaConversa: os que o Claude Code tem com o nome desta transcrição, em qualquer projeto, do mais novo ao mais velho.
func arquivosDaConversa(transcricao string) (arqs []string, err error) {
	projetos := filepath.Dir(filepath.Dir(transcricao))
	pastas, err := os.ReadDir(projetos)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	quando := map[string]time.Time{}
	for _, p := range pastas {
		arq := filepath.Join(projetos, p.Name(), filepath.Base(transcricao))
		if st, err := os.Stat(arq); err == nil {
			arqs, quando[arq] = append(arqs, arq), st.ModTime()
		}
	}
	slices.SortFunc(arqs, func(x, y string) int { return quando[y].Compare(quando[x]) })
	return arqs, nil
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

func (n *Nucleo) sessaoConhecida(v *aberturaAgente, sessao string) {
	n.trava.Lock()
	defer n.trava.Unlock()
	v.sessao = sessao
}

// sessaoPerdida: o SessionStart tem uma tentativa só. Se ele se perdeu, o primeiro hook que trouxer a sessão faz o papel dele;
// sem isso, o ajudante trabalha e passa por fechado (semSessao).
func (n *Nucleo) sessaoPerdida(e *espaco, a RegAgente, marca string, h sinalHook) error {
	if h.Sessao == "" || h.Transcricao == "" || h.Subagente != "" {
		return nil
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	sabe := v.sessao == h.Sessao || v.marca != "" && marca != v.marca // de outra abertura: não conta
	n.trava.Unlock()
	if sabe {
		return nil
	}
	ss, err := e.reg.Sessoes(a.ID)
	if err != nil {
		return err
	}
	origem := "clear" // outra conversa no mesmo Claude: é assim que nasce uma que a abertura não anotou
	if i := slices.IndexFunc(ss, func(s RegSessao) bool { return s.SessionID == h.Sessao }); i >= 0 {
		if ss[i].Transcricao != "" || ss[i].FechadaEm != "" { // o SessionStart chegou, ou é um hook atrasado da que já acabou
			n.sessaoConhecida(v, h.Sessao)
			return nil
		}
		origem = "resume" // fica a origem com que a abertura a anotou
	}
	return n.sessao(e, a, sessaoHook{Evento: "SessionStart", Source: origem, SessionID: h.Sessao, Transcricao: h.Transcricao}, "")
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
			// retomando num projeto que mudou de pasta, ele diz o arquivo que seria o da nova e segue gravando no antigo (2.1.358)
			if migExiste(ss[i].Transcricao) {
				nova.Transcricao = "" // fica a do registro, que é a que se mandou retomar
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
		n.sessaoConhecida(n.abertura(e, a.ID), h.SessionID)
		if a.PausadoEm != "" {
			if err := e.reg.Voltou(a.ID); err != nil {
				return err
			}
			n.atualizarMissao(e, a.MissaoID)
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
