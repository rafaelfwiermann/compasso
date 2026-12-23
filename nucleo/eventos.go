package main

// Eventos dos agentes: quem assina dentro do servidor e o app, pelo /api/eventos, por onde ele também recebe o que abrir.

import (
	"encoding/json"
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
	n.trava.Lock()
	n.assinantes[c] = struct{}{}
	n.trava.Unlock()
	return c, func() {
		n.trava.Lock()
		defer n.trava.Unlock()
		if _, ok := n.assinantes[c]; ok {
			delete(n.assinantes, c)
			close(c)
		}
	}
}

func (n *Nucleo) publicar(ev Evento) {
	n.trava.Lock()
	defer n.trava.Unlock()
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
	n.trava.Lock()
	if n.vendoApp == 0 {
		n.uso.appDesde = n.uso.leitor.agora()
	}
	n.vendoApp++
	n.trava.Unlock()
	defer func() { n.trava.Lock(); n.vendoApp--; n.trava.Unlock() }()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	saida := http.NewResponseController(w)
	_, _ = io.WriteString(w, ": conectado\n\n")
	_ = saida.Flush()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-n.ctx.Done():
			return
		case ev, ok := <-c:
			if !ok {
				return
			}
			j := eventoJSON{Tipo: ev.Tipo, WS: ev.WS, Agente: ev.Agente}
			if e, err := n.espacoID(ev.WS); err == nil && ev.Agente != 0 {
				if a, err := e.reg.Agente(ev.Agente); err == nil {
					j.SessaoNome = a.SessaoNome
					if dir, err := e.dirAgente(a); err == nil && ev.Tipo == "abrir" {
						if m, err := e.reg.Missao(a.MissaoID); err == nil {
							j.Missao = m.Num
						}
						j.Comando = &comandoJSON{}
						if err := lerJSON(filepath.Join(dir, "comando.json"), j.Comando); err != nil {
							n.eventoAgente(e, a, "abrir", err)
							continue
						}
						j.Comando.Env = append(j.Comando.Env, envChave+"="+ev.chave)
					}
				}
			}
			b, _ := json.Marshal(j)
			if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
				return
			}
			_ = saida.Flush()
		}
	}
}
