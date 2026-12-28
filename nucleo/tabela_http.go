package main

// Rotas da tabela "Quem faz cada tarefa", para a tela do app: ler, gravar, histórico e desfazer. Só o app grava; as
// ferramentas dos agentes só a leem. É sempre a do dono: a do projeto (tabela.go) se muda no arquivo.

import (
	"errors"
	"net/http"
)

type tabelaHTTP struct {
	Tabela
	Avisos    map[string][]string `json:"avisos"`         // por id de linha; "" = o padrão
	Historico bool                `json:"historico"`      // há o que desfazer
	Erro      string              `json:"erro,omitempty"` // o arquivo não serve e vale a vazia; gravar guarda o estragado ao lado
}

// maquinaHTTP: com ?ws=, valem também as CLIs e as skills do projeto.
func (n *Nucleo) maquinaHTTP(r *http.Request) (Maquina, error) {
	ws := r.URL.Query().Get("ws")
	if ws == "" {
		return n.maquina(nil, n.claudeDo(""))
	}
	e, err := n.espacoID(ws)
	if err != nil {
		return Maquina{}, err
	}
	return n.maquina(e, n.claudeDo(e.Caminho))
}

// responderTabela: 400 diz a linha e o campo, 409 pede para reler, 500 é o disco.
func responderTabela(w http.ResponseWriter, v any, err error) {
	var ruim erroTabela
	switch {
	case err == nil, errors.As(err, &ruim):
		responder(w, v, err)
	case errors.Is(err, errTabelaMudou):
		responder(w, nil, recusado("%v", err))
	default:
		http.Error(w, "a tabela não foi lida ou gravada: "+err.Error(), http.StatusInternalServerError)
	}
}

func (n *Nucleo) lerTabelaHTTP(w http.ResponseWriter, r *http.Request) {
	m, err := n.maquinaHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	travaTabela.Lock()
	t, erroLer := n.tabelaDoDono()
	copias, err := n.copiasTabela()
	travaTabela.Unlock()
	v := tabelaHTTP{Tabela: t, Avisos: avisosDaTabela(t, m), Historico: len(copias) > 0}
	if erroLer != nil {
		v.Erro = erroLer.Error()
	}
	responderTabela(w, v, err)
}

// mudou responde a quem gravou ou desfez com a tabela como ficou.
func mudou(w http.ResponseWriter, t Tabela, m Maquina, err error) {
	responderTabela(w, tabelaHTTP{Tabela: t, Avisos: avisosDaTabela(t, m), Historico: true}, err)
}

func (n *Nucleo) gravarTabelaHTTP(w http.ResponseWriter, r *http.Request) {
	var nova Tabela // versao é a que o app leu
	if !ler(w, r, &nova) {
		return
	}
	m, err := n.maquinaHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	t, err := n.gravarTabela(nova.Versao, nova, m)
	mudou(w, t, m, err)
}

func (n *Nucleo) historicoTabelaHTTP(w http.ResponseWriter, _ *http.Request) {
	h, err := n.historicoTabela()
	responderTabela(w, h, err)
}

func (n *Nucleo) desfazerTabelaHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Versao int    `json:"versao"`
		ID     string `json:"id"` // o da cópia, do histórico
	}
	if !ler(w, r, &p) {
		return
	}
	m, err := n.maquinaHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	t, err := n.desfazerTabela(p.Versao, p.ID)
	mudou(w, t, m, err)
}
