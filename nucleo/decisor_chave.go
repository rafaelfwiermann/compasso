package main

// A chave de cada serviço do decisor (o arquivo e a cifra são os de chave_servico.go) e as rotas que a gravam, apagam e testam.

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
)

func (n *Nucleo) arqChaveDecisor(servico string) string {
	return n.arqChaveServico("decisor-" + servico)
}

// chaveDecisor: "" = não há chave gravada.
func (n *Nucleo) chaveDecisor(servico string) (string, error) {
	return n.chaveServico("decisor-" + servico)
}

// ---------- as rotas, só do app ----------

type servicoNaTela struct {
	ID       string `json:"id"` // o do decisor_servico
	Nome     string `json:"nome"`
	TemChave bool   `json:"tem_chave"`
	Erro     string `json:"erro,omitempty"` // há uma gravada, e ela não abre
}

type listaDecisor struct {
	Servicos []servicoNaTela `json:"servicos"`
}

func (n *Nucleo) responderDecisor(w http.ResponseWriter, err error) {
	v := listaDecisor{[]servicoNaTela{}}
	for _, s := range n.decisor.servicos {
		chave, erro := n.chaveDecisor(s.id)
		x := servicoNaTela{ID: s.id, Nome: s.nome, TemChave: chave != ""}
		if erro != nil {
			x.Erro = erro.Error()
		}
		v.Servicos = append(v.Servicos, x)
	}
	responder(w, v, err)
}

func (n *Nucleo) decisorHTTP(w http.ResponseWriter, _ *http.Request) { n.responderDecisor(w, nil) }

func (n *Nucleo) servicoDecisor(id string) (servicoDecisor, error) {
	i := slices.IndexFunc(n.decisor.servicos, func(s servicoDecisor) bool { return s.id == id })
	if i < 0 {
		return servicoDecisor{}, fmt.Errorf("serviço %q não existe: use %s", id, strings.Join(idsDecisor(), " ou "))
	}
	return n.decisor.servicos[i], nil
}

func (n *Nucleo) gravarChaveHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Servico string `json:"servico"`
		Chave   string `json:"chave"`
	}
	if !ler(w, r, &p) {
		return
	}
	s, err := n.servicoDecisor(p.Servico)
	if err == nil {
		err = n.gravarChaveServico("decisor-"+s.id, p.Chave)
	}
	n.responderDecisor(w, err)
}

func (n *Nucleo) apagarChaveHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Servico string `json:"servico"`
	}
	if !ler(w, r, &p) {
		return
	}
	s, err := n.servicoDecisor(p.Servico)
	if err == nil {
		err = n.apagarChaveServico("decisor-" + s.id)
	}
	n.responderDecisor(w, err)
}

// testarChaveHTTP pergunta ao serviço se a chave gravada vale; nenhum texto de task vai junto.
func (n *Nucleo) testarChaveHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Servico string `json:"servico"`
	}
	if !ler(w, r, &p) {
		return
	}
	s, err := n.servicoDecisor(p.Servico)
	if err != nil {
		responder(w, nil, err)
		return
	}
	v := struct {
		OK     bool   `json:"ok"`
		Motivo string `json:"motivo,omitempty"`
	}{Motivo: "não há chave gravada"}
	if s.chave, s.erroChave = n.chaveDecisor(s.id); s.chave != "" || s.erroChave != nil {
		_, falha := n.decisor.chamar(r.Context(), s, http.MethodGet, s.testar, nil)
		v.OK, v.Motivo = falha == nil, ""
		if falha != nil {
			v.Motivo = falha.motivo
		}
	}
	responder(w, v, nil)
}
