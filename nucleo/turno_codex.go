package main

// O turno do ajudante em Codex, pelo arquivo da conversa dele (rollout-*.jsonl). O Codex não dispara hook quando o turno acaba no
// limite ou em erro: enquanto um turno corre, o fim do arquivo é olhado, e o que os hooks não contaram vira o mesmo sinal que o
// Claude Code mandaria. Daí em diante (aviso, situação, volta) é tudo o do Claude. Formato interno dele, conferido no 0.180.0: do
// arquivo só saem o que aconteceu e a hora, nunca um texto.

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"slices"
	"strings"
	"time"
)

const (
	olharTurnoCodex = 5 * time.Second
	atrasoHookCodex = 10 * time.Second // o turno que acaba bem, ou por um Esc, tem hook: só se conclui sem ele depois disto
	// sem entender o arquivo, e com ele parado por isto, o ajudante conta como parado
	quietoCodex = 10 * time.Minute

	// no lugar do tipo de erro do StopFailure
	erroLimite   = "rate_limit"
	erroEstranho = "formato_desconhecido"
)

// errosCodex: o codex_error_info que se conhece, com o nome que o StopFailure do Claude lhe daria (erroTurno).
var errosCodex = map[string]string{
	"usage_limit_exceeded": erroLimite,

	"rate_limit_exceeded": "server_error", "server_overloaded": "server_error", "internal_server_error": "server_error",
	"flex_unavailable": "server_error", "policy_capacity_unavailable": "server_error",
	"http_connection_failed": "server_error", "response_stream_connection_failed": "server_error",
	"response_stream_disconnected": "server_error", "response_too_many_failed_attempts": "server_error",
	"other": "unknown", "sandbox_error": "unknown", "session_budget_exceeded": "unknown",

	"unauthorized": "authentication_failed", "bad_request": "invalid_request", "model_not_found": "model_not_found",
	"api_key_spend_limit_exceeded": "billing_error", "project_spend_limit_exceeded": "billing_error",
	"organization_spend_limit_exceeded": "billing_error", "gateway_spend_limit_exceeded": "billing_error",
	"context_window_exceeded": "context_window",
	"cyber_policy":            "policy", "bio_policy": "policy", "misalignment_policy_violation": "policy", "too_many_denials": "policy", "inference_hook_denied": "policy",
}

// turnoCodex: o último começo ou fim de turno do arquivo.
type turnoCodex struct {
	em      time.Time // zero = nenhum
	ocupado bool
	aborto  bool   // interrompido pelo dono
	erro    string // como o StopFailure o chamaria; "" = acabou bem
	nome    string // o do Codex, do erro que não se conhece: só para o log
}

type registroCodex struct {
	Hora    time.Time `json:"timestamp"`
	Tipo    string    `json:"type"`
	Payload struct {
		Tipo   string `json:"type"`
		Motivo string `json:"reason"`
		Erro   *struct {
			Info json.RawMessage `json:"codex_error_info"`
		} `json:"error"`
		Item struct {
			Tipo     string `json:"type"`
			Cliente  string `json:"client_id"`
			Conteudo []struct {
				Texto string `json:"text"`
			} `json:"content"`
		} `json:"item"`
	} `json:"payload"`
}

var fatosCodex = [][]byte{[]byte(`"task_`), []byte(`"turn_`), []byte(`"UserMessage"`)}

// fatoCodex: false = a linha não fala do turno nem de quem escreveu.
func fatoCodex(l []byte) (x registroCodex, ok bool) {
	if !bytes.Contains(l, []byte(`"event_msg"`)) || !slices.ContainsFunc(fatosCodex, func(f []byte) bool { return bytes.Contains(l, f) }) {
		return x, false
	}
	return x, json.Unmarshal(l, &x) == nil && x.Tipo == "event_msg"
}

func (x registroCodex) turno() (t turnoCodex, ok bool) {
	t.em = x.Hora
	switch x.Payload.Tipo {
	case "task_started", "turn_started":
		t.ocupado = true
	case "task_complete", "turn_complete":
		if x.Payload.Erro != nil {
			t.erro, t.nome = erroDoCodex(x.Payload.Erro.Info)
		}
	case "turn_aborted":
		if t.aborto = x.Payload.Motivo == "interrupted"; !t.aborto {
			t.erro, t.nome = erroEstranho, nomeDeFora(x.Payload.Motivo)
		}
	default:
		return t, false
	}
	return t, true
}

// erroDoCodex: o codex_error_info é um nome, ou um objeto de uma chave com o código da resposta.
func erroDoCodex(info json.RawMessage) (tipo, nome string) {
	var x map[string]struct {
		Codigo int `json:"http_status_code"`
	}
	codigo := 0
	if json.Unmarshal(info, &nome) != nil && json.Unmarshal(info, &x) == nil && len(x) == 1 {
		nome = slices.Collect(maps.Keys(x))[0]
		codigo = x[nome].Codigo
	}
	if codigo == 401 || codigo == 403 {
		return "authentication_failed", ""
	}
	if tipo = errosCodex[nome]; tipo == "" {
		return erroEstranho, nomeDeFora(nome)
	}
	return tipo, ""
}

// lerTurnoCodex acha o último começo ou fim de turno depois do byte de; ate é de onde continuar.
func lerTurnoCodex(r io.ReaderAt, de, tam int64) (t turnoCodex, ate int64, err error) {
	ate = de
	err = linhasDeTras(r, tam, func(pos int64, l []byte) bool {
		if pos < de {
			return false
		}
		ate = max(ate, pos+int64(len(l))+1)
		if x, ok := fatoCodex(l); ok {
			if t, ok = x.turno(); ok {
				return false
			}
		}
		return true
	})
	return t, ate, err
}

func abrirConversaCodex(caminho string) (*os.File, int64, error) {
	f, err := abrirDividido(caminho)
	if err != nil {
		return nil, 0, err
	}
	st, err := f.Stat() // o da pasta pode estar atrasado com o arquivo aberto
	if err != nil {
		_ = f.Close()
		return nil, 0, err
	}
	return f, st.Size(), nil
}

func (e *espaco) turnoCodexDe(a RegAgente) (t turnoCodex, err error) {
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return t, err
	}
	f, tam, err := abrirConversaCodex(s.Transcricao)
	if err != nil {
		return t, err
	}
	defer f.Close()
	t, _, err = lerTurnoCodex(f, 0, tam)
	return t, err
}

// ---------- o que os hooks não contam ----------

// olhadaCodex: o que a vigia de um turno já sabe.
type olhadaCodex struct {
	arquivo  string
	ate, tam int64
	turno    turnoCodex
	mexeu    time.Time // quando ele cresceu, ou a primeira olhada
	contado  bool      // o formato que não se entende já foi para o log
}

// vigiarTurno olha de tempos em tempos, enquanto o ajudante viver.
func (n *Nucleo) vigiarTurno(e *espaco, id int64, v *aberturaAgente, o olhadaCodex) {
	n.Depois(olharTurnoCodex, func() {
		n.fundo(func() {
			if o, segue := n.olharTurno(e, id, v, o); segue {
				n.vigiarTurno(e, id, v, o)
			}
		})
	})
}

func (n *Nucleo) olharTurno(e *espaco, id int64, v *aberturaAgente, o olhadaCodex) (olhadaCodex, bool) {
	a, err := e.reg.Agente(id)
	if err == nil && a.Estado != estadoVivo || n.abertura(e, id) != v {
		return o, false
	}
	n.trava.Lock()
	t, marca := v.conversa, v.marca
	n.trava.Unlock()
	if err != nil || !t.ocupado {
		return olhadaCodex{}, true
	}
	agora := n.horaLimite()
	erroLer := o.ler(e, id, agora)
	fim, entendi := o.concluir(t.desde, agora)
	if !entendi && !o.contado {
		o.contado = true
		n.eventoAgente(e, a, "turno_codex", errors.Join(errors.New("não achei o turno no arquivo da conversa do Codex; pode ser uma versão nova dele"), erroLer))
	}
	if fim.Evento == "" {
		return o, true
	}
	if fim.Erro == erroEstranho && entendi {
		n.eventoAgente(e, a, "turno_codex", fmt.Errorf("o turno do Codex acabou de um jeito que o compasso não conhece (%q)", o.turno.nome))
	}
	n.trava.Lock()
	mudou := !v.conversa.ocupado || !v.conversa.desde.Equal(t.desde) // um hook chegou no meio
	n.trava.Unlock()
	if mudou {
		return olhadaCodex{}, true
	}
	n.sinal(e, a, marca, fim)
	if fim.Erro == erroLimite {
		n.olharLimite(e, id, v) // a hora da volta já está gravada
		// e quando não está, é a leitura do uso que a diz
		n.pedirUso(contaDo(usoCodex, a))
	}
	return olhadaCodex{}, true
}

// ler aproveita o que cresceu no arquivo.
func (o *olhadaCodex) ler(e *espaco, id int64, agora time.Time) error {
	if o.mexeu.IsZero() {
		o.mexeu = agora
	}
	s, err := e.reg.UltimaSessao(id)
	if err != nil {
		return err
	}
	f, tam, err := abrirConversaCodex(s.Transcricao)
	if err != nil {
		return semCaminho(err)
	}
	defer f.Close()
	if s.Transcricao != o.arquivo || tam < o.ate { // outra conversa, ou o arquivo foi trocado
		o.arquivo, o.ate, o.tam, o.turno = s.Transcricao, 0, 0, turnoCodex{}
	}
	if tam == o.tam {
		return nil
	}
	t, ate, err := lerTurnoCodex(f, o.ate, tam)
	if err != nil {
		return semCaminho(err)
	}
	o.ate, o.tam, o.mexeu = ate, tam, agora
	if !t.em.IsZero() {
		o.turno = t
	}
	return nil
}

func semCaminho(err error) error {
	if p := (*fs.PathError)(nil); errors.As(err, &p) {
		return p.Err
	}
	return err
}

// concluir: o hook que faltou ao turno que começou em desde (zero = antes deste servidor); Evento "" = ele segue, ou ainda não se
// sabe. entendi = o arquivo mostra este turno.
func (o olhadaCodex) concluir(desde, agora time.Time) (h sinalHook, entendi bool) {
	t := o.turno
	switch {
	case t.ocupado:
		return h, true
	case t.em.IsZero() || t.em.Before(desde): // nada, ou só o fim do turno anterior
		if quieto := agora.Sub(maisTarde(o.mexeu, desde)); quieto >= quietoCodex {
			h.Evento, h.Erro = "StopFailure", erroEstranho
		}
		return h, false
	case t.erro != "":
		h.Evento, h.Erro = "StopFailure", t.erro
	case agora.Sub(t.em) < atrasoHookCodex:
	case t.aborto:
		h.Evento = "Interrupt"
	default:
		h.Evento = "Stop"
	}
	return h, true
}

func maisTarde(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

// ---------- o que se refaz pela conversa ----------

// lerFimDoAgente: o fim da conversa do principal, no formato do programa dele.
func (e *espaco) lerFimDoAgente(id int64, caminho string) (f fimConversa, err error) {
	a, err := e.reg.Agente(id)
	if err != nil {
		return f, err
	}
	if codex, err := e.emCodex(a); err != nil || !codex { // clis.json com erro: quem abre um ajudante já diz
		return lerFimDe(caminho, false)
	}
	t, err := e.turnoCodexDe(a)
	f.ocupado, f.turno = t.ocupado, t.em
	if err == nil && t.em.IsZero() { // não se entende: conta como trabalhando, e a vigia conclui
		f.ocupado, f.turno = true, time.Now()
	}
	return f, err
}

// motivoDaParada: por que o turno do ajudante, já parado quando o servidor subiu, acabou, e quanto esperar para avisar.
func (n *Nucleo) motivoDaParada(e *espaco, a RegAgente) (string, time.Duration, error) {
	tolerancia := n.tolerancia()
	codex, err := e.emCodex(a)
	if err != nil || !codex {
		return motivoStop, tolerancia, err
	}
	t, err := e.turnoCodexDe(a)
	if err != nil || t.erro == "" {
		return motivoStop, tolerancia, err
	}
	motivo, prazo := erroTurno(t.erro, tolerancia)
	return motivo, prazo, nil
}

// lerLimiteCodex: se a última parada foi o limite, e a hora em que ele volta: a mais tarde das janelas cheias, que o Codex grava logo
// antes do fim do turno.
func (e *espaco) lerLimiteCodex(a RegAgente) (q leituraLimite, err error) {
	s, err := e.reg.UltimaSessao(a.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return q, nil
	}
	if err != nil {
		return q, err
	}
	f, tam, err := abrirConversaCodex(s.Transcricao)
	if errors.Is(err, os.ErrNotExist) { // nenhuma mensagem ainda
		return q, nil
	}
	if err != nil {
		return q, err
	}
	defer f.Close()
	return limiteNoTurno(f, tam)
}

func limiteNoTurno(r io.ReaderAt, tam int64) (q leituraLimite, err error) {
	err = linhasDeTras(r, tam, func(_ int64, l []byte) bool {
		if x, ok := fatoCodex(l); ok {
			if t, ok := x.turno(); ok {
				if q.situacao != "" { // o começo do turno que parou: a hora não veio
					return false
				}
				q.situacao, q.em = limiteVoltou, t.em
				if t.erro == erroLimite {
					q.situacao = limiteEsperando
				}
				return q.situacao == limiteEsperando
			}
		}
		if q.situacao == "" {
			return true
		}
		v := limiteDaLinha(l, time.Time{})
		if v == nil {
			return true
		}
		for _, j := range []*janelaViva{v.H5, v.Semana} {
			if j == nil || j.Usado == nil || *j.Usado < 100 || j.Volta == nil {
				continue
			}
			if t := time.Unix(*j.Volta, 0); t.After(q.em) && t.Sub(q.em) < voltaMaxima {
				q.volta = maisTarde(q.volta, t)
			}
		}
		return false
	})
	return q, err
}

// donoNoCodex: o que a conversa diz do dono desde o inicio: se ele interrompeu ou, mais recente, escreveu.
func donoNoCodex(r io.ReaderAt, tam int64, inicio time.Time) (interrompeu, falou bool, err error) {
	err = linhasDeTras(r, tam, func(_ int64, l []byte) bool {
		x, ok := fatoCodex(l)
		if !ok {
			return true
		}
		if x.Hora.Before(inicio) {
			return false
		}
		t, _ := x.turno()
		interrompeu = t.aborto
		if i := x.Payload.Item; i.Tipo == "UserMessage" && !strings.HasPrefix(i.Cliente, clienteFila) {
			texto := ""
			for _, c := range i.Conteudo {
				texto += c.Texto
			}
			falou = !strings.Contains(texto, chamadaInicial)
		}
		return !interrompeu && !falou
	})
	return interrompeu, falou, err
}
