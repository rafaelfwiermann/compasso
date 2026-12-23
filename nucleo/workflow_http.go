package main

// Rotas dos workflows para a tela do app: listar, ler, gravar, apagar, histórico e desfazer, as propostas dos agentes e o
// sim ou o não do dono. Só o app as chama. ws, na URL, é o projeto; sem ele, valem os do dono e os do compasso.

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
)

type listaWorkflows struct {
	Itens    []ItemWorkflow    `json:"itens"`
	Apagados []WorkflowApagado `json:"apagados"`
	Editor   bool              `json:"editor"`         // sempre true: por ele a tela sabe que pode gravar pelos campos
	Erro     string            `json:"erro,omitempty"` // pasta que não deu para ler; o que foi lido vem junto
}

type propostaHTTP struct {
	ItemProposta
	Missao   string `json:"missao,omitempty"`   // M1; vazia se a pergunta está em outro projeto
	Pergunta string `json:"pergunta,omitempty"` // P12
	Quem     string `json:"quem,omitempty"`     // quem propôs: O1, A3; vazio se a pergunta está em outro projeto ou é antiga
}

type listaPropostas struct {
	Itens []propostaHTTP `json:"itens"`
	Erro  string         `json:"erro,omitempty"`
}

// projetoHTTP: o do ws, o caminho dele e as skills que há. e nil = sem ws.
func (n *Nucleo) projetoHTTP(r *http.Request) (e *espaco, projeto string, m Maquina, err error) {
	if ws := r.URL.Query().Get("ws"); ws != "" {
		if e, err = n.espacoID(ws); err != nil {
			return nil, "", m, err
		}
		projeto = e.Caminho
	}
	m, err = n.maquina(e)
	return e, projeto, m, err
}

// responderWorkflowHTTP: 400 com a lista dos problemas do texto, 409 pede para reler, 500 é o disco.
func responderWorkflowHTTP(w http.ResponseWriter, v any, err error) {
	var ps erroWorkflow
	var ruim erroTabela
	switch {
	case errors.As(err, &ps):
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"erro": err.Error(), "problemas": ps})
	case errors.Is(err, errWorkflowMudou), errors.Is(err, errPropostaMudou):
		responder(w, nil, recusado("%v", err))
	case err == nil, errors.As(err, &ruim), errors.Is(err, ErrRegTransicao):
		responder(w, v, err)
	default:
		http.Error(w, "o workflow não foi lido ou gravado: "+err.Error(), http.StatusInternalServerError)
	}
}

func oQueFalhou(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func (n *Nucleo) listarWorkflowsHTTP(w http.ResponseWriter, r *http.Request) {
	_, projeto, m, err := n.projetoHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	itens, falha := n.listarWorkflows(projeto, m.Skill)
	apagados, falhaApagados := n.workflowsApagados(projeto)
	responder(w, listaWorkflows{itens, apagados, true, oQueFalhou(errors.Join(falha, falhaApagados))}, nil)
}

// umWorkflowHTTP: ?nome= e, para ver um encoberto, &origem=.
func (n *Nucleo) umWorkflowHTTP(w http.ResponseWriter, r *http.Request) {
	_, projeto, m, err := n.projetoHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	nome, origem := r.URL.Query().Get("nome"), r.URL.Query().Get("origem")
	itens, falha := n.listarWorkflows(projeto, m.Skill)
	for _, it := range itens {
		if chaveNome(it.Nome) == chaveNome(nome) && (origem == it.Origem || origem == "" && it.Encoberto == "") {
			responder(w, it, nil)
			return
		}
	}
	responderWorkflowHTTP(w, nil, errors.Join(errado("não há workflow %q", curto(nome)), falha))
}

// pedidoWorkflow: o corpo dos POST. Cada rota usa os campos dela.
type pedidoWorkflow struct {
	Origem string `json:"origem"` // dono ou projeto
	Nome   string `json:"nome"`   // ao gravar, o que o app leu: se o do texto é outro, muda o nome; vazio = o do texto
	Versao string `json:"versao"` // a que o app leu; vazia ao gravar = criar
	Texto  string `json:"texto"`
	// gravar: os campos do formulário, no lugar do texto
	Workflow    *Workflow `json:"workflow"`
	ID          string    `json:"id"`           // desfazer: a cópia do histórico
	VersaoAtual string    `json:"versao_atual"` // proposta: a do workflow que ela muda, como o app a leu
	Ok          *bool     `json:"ok"`           // proposta
	Resposta    string    `json:"resposta"`     // proposta
}

// mudarWorkflow lê o pedido, roda f e avisa a tela.
func (n *Nucleo) mudarWorkflow(w http.ResponseWriter, r *http.Request, f func(e *espaco, projeto string, p pedidoWorkflow) (any, error)) {
	var p pedidoWorkflow
	if !ler(w, r, &p) {
		return
	}
	e, projeto, _, err := n.projetoHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	v, err := f(e, projeto, p)
	responderWorkflowHTTP(w, v, err)
}

func (n *Nucleo) gravarWorkflowHTTP(w http.ResponseWriter, r *http.Request) {
	n.mudarWorkflow(w, r, func(_ *espaco, projeto string, p pedidoWorkflow) (any, error) {
		return n.salvarDaTela(projeto, p)
	})
}

func (n *Nucleo) apagarWorkflowHTTP(w http.ResponseWriter, r *http.Request) {
	n.mudarWorkflow(w, r, func(_ *espaco, projeto string, p pedidoWorkflow) (any, error) {
		return map[string]any{}, n.apagarWorkflow(p.Origem, projeto, p.Nome, p.Versao)
	})
}

func (n *Nucleo) historicoWorkflowHTTP(w http.ResponseWriter, r *http.Request) {
	_, projeto, _, err := n.projetoHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	h, err := n.historicoWorkflow(r.URL.Query().Get("origem"), projeto, r.URL.Query().Get("nome"))
	responderWorkflowHTTP(w, h, err)
}

func (n *Nucleo) desfazerWorkflowHTTP(w http.ResponseWriter, r *http.Request) {
	n.mudarWorkflow(w, r, func(_ *espaco, projeto string, p pedidoWorkflow) (any, error) {
		return n.desfazerWorkflow(p.Origem, projeto, p.Nome, p.Versao, p.ID)
	})
}

// ---------- propostas e o ok do dono ----------

// alvoDe: o começo do alvo da pergunta que esta proposta abriu.
func alvoDe(origem, nome, versao string) string {
	return alvoProposta + origem + "|" + chaveNome(nome) + "|" + versao + "|"
}

func (n *Nucleo) propostasHTTP(w http.ResponseWriter, r *http.Request) {
	e, projeto, m, err := n.projetoHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	itens, falha := n.propostas(projeto, m.Skill)
	v := listaPropostas{Itens: []propostaHTTP{}}
	for _, it := range itens {
		x := propostaHTTP{ItemProposta: it}
		if e != nil {
			ps, err := e.reg.PerguntasDeWorkflow(alvoDe(it.Origem, it.Nome, it.Versao))
			falha = errors.Join(falha, err)
			if len(ps) > 0 {
				ms, err := e.reg.Missao(ps[0].MissaoID)
				falha = errors.Join(falha, err)
				x.Missao, x.Pergunta, x.Quem = fmt.Sprintf("M%d", ms.Num), ps[0].Codigo(), ps[0].quemPropos()
			}
		}
		v.Itens = append(v.Itens, x)
	}
	v.Erro = oQueFalhou(falha)
	responder(w, v, nil)
}

// decidirPropostaHTTP vale pelo arquivo, e não pela pergunta: a proposta de Seus pode ter nascido em outro projeto. A
// pergunta dela, se está neste, é respondida junto.
func (n *Nucleo) decidirPropostaHTTP(w http.ResponseWriter, r *http.Request) {
	n.mudarWorkflow(w, r, func(e *espaco, projeto string, p pedidoWorkflow) (any, error) {
		if p.Ok == nil {
			return nil, errado("falta ok: true aprova, false recusa")
		}
		if err := n.decidirProposta(p.Origem, projeto, p.Nome, p.Versao, p.VersaoAtual, *p.Ok); err != nil {
			return nil, err
		}
		if e == nil {
			return map[string]any{}, nil
		}
		ps, err := e.reg.PerguntasDeWorkflow(alvoDe(p.Origem, p.Nome, p.Versao))
		for _, x := range ps {
			if _, err1 := n.registrarOk(e, x, *p.Ok, p.Resposta, efeitoDaProposta(*p.Ok), true); err1 != nil {
				err = errors.Join(err, err1)
			}
		}
		return map[string]any{}, err
	})
}

// okHTTP: POST /api/pergunta/ok, os botões da pausa, da proposta e do primeiro uso.
func (n *Nucleo) okHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		WS       string `json:"ws"`
		Missao   string `json:"missao"` // M1
		Codigo   string `json:"codigo"` // P7
		Ok       *bool  `json:"ok"`
		Resposta string `json:"resposta"`
	}
	if !ler(w, r, &p) {
		return
	}
	e, err := n.espacoID(p.WS)
	if err != nil {
		responder(w, nil, err)
		return
	}
	pg, err := e.perguntaPorCodigo(p.Missao, p.Codigo)
	switch {
	case err != nil:
	case pg.Tipo == "pergunta":
		err = errado("%s é uma pergunta comum: responda na conversa", pg.Codigo())
	case p.Ok == nil:
		err = errado("falta ok: true ou false")
	case len([]rune(p.Resposta)) > maxTextoPergunta:
		err = errado("a resposta passa de %d letras", maxTextoPergunta)
	default:
		_, err = n.decidir(e, pg, *p.Ok, p.Resposta, true)
	}
	responderWorkflowHTTP(w, map[string]any{}, err)
}

func (e *espaco) perguntaPorCodigo(missao, codigo string) (RegPergunta, error) {
	num := rePergunta.FindStringSubmatch(strings.TrimSpace(codigo))
	if num == nil {
		return RegPergunta{}, errado("código %q: use o da pergunta, como P7", curto(codigo))
	}
	ms, err := e.reg.Missoes()
	if err != nil {
		return RegPergunta{}, err
	}
	for _, m := range ms {
		if !strings.EqualFold(missao, fmt.Sprintf("M%d", m.Num)) {
			continue
		}
		ps, err := e.reg.Perguntas(m.ID, false)
		for _, p := range ps {
			if p.Codigo() == "P"+num[1] {
				return p, err
			}
		}
		return RegPergunta{}, errors.Join(errado("a %s não tem a pergunta P%s", missao, num[1]), err)
	}
	return RegPergunta{}, errado("a missão %q não existe", curto(missao))
}
