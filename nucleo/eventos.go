package main

// Eventos dos agentes: quem assina dentro do servidor e o app, pelo /api/eventos, por onde ele também recebe o que abrir e
// os pedidos do navegador dos agentes (navegador.go).

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"

	"github.com/google/uuid"
)

// Assinar recebe os eventos dos agentes: abrir, vivo, falhou, encerrado, entrega, sessao, espera, limite, fechar_menu,
// na_fila, renomeado; e, sem agente, uso (limites_ligar.go) e missao (uma foi arquivada ou desarquivada). Canal fechado
// = ficou para trás (ou o servidor parou): releia o registro e assine de novo.
func (n *Nucleo) Assinar() (<-chan Evento, func()) {
	c := make(chan Evento, 256)
	n.travaAssinantes.Lock()
	n.assinantes[c] = struct{}{}
	n.travaAssinantes.Unlock()
	return c, func() {
		n.travaAssinantes.Lock()
		defer n.travaAssinantes.Unlock()
		if _, ok := n.assinantes[c]; ok {
			delete(n.assinantes, c)
			close(c)
		}
	}
}

// publicar não espera ninguém, nem quem assina: pode ser chamado com qualquer trava na mão.
func (n *Nucleo) publicar(ev Evento) {
	n.travaAssinantes.Lock()
	defer n.travaAssinantes.Unlock()
	for c := range n.assinantes {
		select {
		case c <- ev:
		default:
			delete(n.assinantes, c)
			close(c)
		}
	}
}

// ---------- app: abrir pelo /api/eventos ----------

// comandoJSON é o Comando na API (minúsculas); env são só os acréscimos ao ambiente.
type comandoJSON struct {
	Exe  string   `json:"exe"`
	Args []string `json:"args"`
	Env  []string `json:"env"`
	Cwd  string   `json:"cwd"`
}

func (n *Nucleo) abrirNoApp(c Comando, ab Abertura) error {
	if err := gravarJSON(filepath.Join(ab.Dir, "comando.json"), comandoJSON(c)); err != nil {
		return err
	}
	if err := n.semApp(); err != nil {
		return err
	}
	e, err := n.espacoID(ab.WS)
	if err != nil {
		return err
	}
	chave, err := n.darChave(e, ab.Agente, 0) // fora do comando.json, que fica em disco
	if err != nil {
		return err
	}
	n.publicar(Evento{Tipo: "abrir", WS: ab.WS, Agente: ab.Agente.ID, chave: chave})
	return nil
}

// semApp: erro se nenhum app está ouvindo os eventos.
func (n *Nucleo) semApp() error {
	n.trava.Lock()
	defer n.trava.Unlock()
	if n.vendoApp == 0 {
		return recusado("o app não está conectado")
	}
	return nil
}

type eventoJSON struct {
	Tipo       string       `json:"tipo"`
	WS         string       `json:"ws"`
	Agente     int64        `json:"agente,omitempty"`
	SessaoNome string       `json:"sessao_nome,omitempty"`
	Missao     int          `json:"missao,omitempty"` // só no "abrir"
	Comando    *comandoJSON `json:"comando,omitempty"`
}

// paraOApp completa o evento com o que está no registro e no comando.json. O erro só importa no "abrir": os outros valem sem
// o nome da sessão.
func (n *Nucleo) paraOApp(ev Evento) (eventoJSON, error) {
	j := eventoJSON{Tipo: ev.Tipo, WS: ev.WS, Agente: ev.Agente}
	if ev.Agente == 0 {
		return j, nil
	}
	e, err := n.espacoID(ev.WS)
	if err != nil {
		return j, err
	}
	a, err := e.reg.Agente(ev.Agente)
	if err != nil {
		return j, err
	}
	j.SessaoNome = a.SessaoNome
	if ev.Tipo != "abrir" {
		return j, nil
	}
	m, err := e.reg.Missao(a.MissaoID)
	if err != nil {
		return j, err
	}
	dir, err := e.dirAgente(a)
	if err != nil {
		return j, err
	}
	j.Missao, j.Comando = m.Num, &comandoJSON{}
	if err := lerJSON(filepath.Join(dir, "comando.json"), j.Comando); err != nil {
		return j, err
	}
	j.Comando.Env = append(j.Comando.Env, envChave+"="+ev.chave)
	return j, nil
}

// abrirSemComando: ninguém vai abrir este agente. Ele falha já, com o motivo, em vez de esperar o prazo do olá.
func (n *Nucleo) abrirSemComando(ev Evento, erro error) {
	log := map[string]any{"ev": "agente", "acao": "abrir", "id": ev.Agente, "erro": erro.Error()}
	e, err := n.espacoID(ev.WS)
	if err != nil { // sem o projeto não há onde marcar: fica o prazo do olá
		n.evento(n.Casa, log)
		return
	}
	n.evento(e.Caminho, log)
	n.falhou(e, ev.Agente, n.abertura(e, ev.Agente), semComando)
}

// eventos: SSE do app. Enquanto conectado, ele conta como vivo.
func (n *Nucleo) eventos(w http.ResponseWriter, r *http.Request) {
	k := "app|" + uuid.NewString()
	if !n.vida.Entrar(k) {
		http.Error(w, "servidor saindo", http.StatusServiceUnavailable)
		return
	}
	defer n.vida.Sair(k)
	c, sair := n.Assinar()
	defer sair()
	app := n.navegador.entrar(r.URL.Query())
	defer n.navegador.sair(app)
	n.trava.Lock()
	if n.vendoApp == 0 {
		n.uso.appDesde = n.uso.leitor.agora()
	}
	n.vendoApp++
	n.trava.Unlock()
	n.chamarPausados(n.projetos()...)
	defer func() { n.trava.Lock(); n.vendoApp--; n.trava.Unlock() }()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	saida := http.NewResponseController(w)
	_, _ = io.WriteString(w, ": conectado\n\n")
	_ = saida.Flush()
	mandar := func(v any) error {
		b, _ := json.Marshal(v)
		_, err := fmt.Fprintf(w, "data: %s\n\n", b)
		return errors.Join(err, saida.Flush())
	}
	for {
		select {
		case <-r.Context().Done():
			return
		case <-n.ctx.Done():
			return
		case p := <-app.pedidos:
			if mandar(p) != nil {
				return
			}
		case ev, ok := <-c:
			if !ok {
				return
			}
			j, err := n.paraOApp(ev)
			if err != nil && ev.Tipo == "abrir" { // sem o comando, o app o ignoraria calado
				n.abrirSemComando(ev, err)
				continue
			}
			if mandar(j) != nil {
				return
			}
		}
	}
}
