package main

// Servidor MCP: a lista das ferramentas c-*, quem chama cada uma (os headers do pedido) e o que todas têm em comum
// (permissão, log e avisos no fim da resposta). O que cada ferramenta faz está no arquivo do assunto dela.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// O .mcp.json do projeto manda estes headers: a raiz do projeto e, por ${COMPASSO_AGENTE:-} e ${COMPASSO_WS:-}, quem é a
// sessão. HeaderWS é opcional; quando vem, impede que um claude aberto por um agente em outro projeto passe por um agente de lá.
const (
	HeaderProjeto = "X-Nucleo-Projeto"
	HeaderAgente  = "X-Compasso-Agente"
	HeaderWS      = "X-Compasso-WS"
)

// ---------- quem chama ----------

// chamador: a sessão que chamou a ferramenta. a.ID 0 = sessão sem agente (aberta à mão).
type chamador struct {
	e *espaco
	a RegAgente
	m RegMissao
}

func (n *Nucleo) quem(h http.Header, padrao string) (c chamador, err error) {
	p := h.Get(HeaderProjeto)
	if p == "" {
		p = padrao
	}
	if c.e, err = n.espaco(p); err != nil {
		return c, err
	}
	id := strings.TrimSpace(h.Get(HeaderAgente))
	if ws := h.Get(HeaderWS); id == "" || (ws != "" && ws != c.e.ID) {
		return c, nil
	}
	num, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		return c, fmt.Errorf("header %s inválido: %q", HeaderAgente, id)
	}
	if c.a, err = c.e.reg.Agente(num); err != nil {
		return c, err
	}
	c.m, err = c.e.reg.Missao(c.a.MissaoID)
	return c, err
}

func (c chamador) cabecalho() string {
	if c.a.ID == 0 {
		return c.e.Nome + " · sessão sem agente (só leitura)"
	}
	s, err := c.e.reg.NomeLegivel(c.e.Nome, c.a.ID)
	if err != nil {
		return c.a.SessaoNome
	}
	return s
}

// pode confere o papel. A leitura do c-status e do c-my-task vale até para agente encerrado.
func (c chamador) pode(papel string) error {
	switch {
	case papel == "":
		return nil
	case c.a.ID == 0:
		return errors.New("esta sessão não foi aberta pelo compasso: abra pelo `nucleo orquestrador` ou pelo app (aqui só o c-status funciona)")
	case c.a.Papel != papel:
		return fmt.Errorf("ferramenta de %s, e você é %s (%s)", papel, c.a.Codigo(), c.a.Papel)
	case papel == "orquestrador" && c.a.Estado != "vivo" && c.a.Estado != "abrindo":
		return fmt.Errorf("%s está %s: reabra pelo app ou pelo `nucleo orquestrador`", c.a.Codigo(), c.a.Estado)
	}
	return nil
}

// task acha pelo código (005-slug) ou pelo número (005), só na missão de quem chama.
func (c chamador) task(id string) (RegTask, error) {
	ts, err := c.e.reg.Tasks(c.m.ID)
	if err != nil {
		return RegTask{}, err
	}
	num, e := strconv.Atoi(id)
	for _, t := range ts {
		if t.Codigo == id || (e == nil && t.Num == num) {
			return t, nil
		}
	}
	return RegTask{}, fmt.Errorf("a M%d não tem a task %q (chame c-prepare-task antes)", c.m.Num, id)
}

// minha: a task do ajudante; id é opcional e só serve para pegar engano.
func (c chamador) minha(id string) (RegTask, error) {
	t, err := c.e.reg.Task(c.a.TaskID)
	if err != nil {
		return t, err
	}
	if num, e := strconv.Atoi(id); id != "" && id != t.Codigo && (e != nil || num != t.Num) {
		return t, fmt.Errorf("você é %s, da task %s, não da %q", c.a.Codigo(), t.Codigo, id)
	}
	return t, nil
}

// ---------- servidor MCP ----------

// servidorMCP: um só para todos os projetos e sessões; quem chama vem nos headers de cada pedido.
func (n *Nucleo) servidorMCP(padrao string) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: n.nomeMCP(), Version: "2"}, nil)
	ferramenta(n, s, padrao, "c-prepare-task", "orquestrador", "Orquestrador: cria a task e devolve o id e o modelo de task.md para você escrever.", n.preparar)
	ferramenta(n, s, padrao, "c-delegate", "orquestrador", "Orquestrador: grava o task.md e abre um ajudante novo para a task; volta na hora e o aviso da entrega chega sozinho.", n.delegar)
	ferramenta(n, s, padrao, "c-my-task", "ajudante", "Ajudante: devolve a sua task e o protocolo curto.", n.minhaTask)
	ferramenta(n, s, padrao, "c-deliver", "ajudante", "Ajudante: entrega a task, com a prova se mudou arquivo; o compasso avisa o orquestrador.", n.entregar)
	ferramenta(n, s, padrao, "c-plan", "orquestrador", "Orquestrador: cria ou muda uma frente (um assunto do dono), com as etapas e o texto do plano.", n.planejar)
	ferramenta(n, s, padrao, "c-workflow", "", "Workflows do dono (a ordem de um trabalho que se repete): lista, lê um (nome) ou propõe criar ou mudar (texto). Proposta só vale com o ok do dono.", n.workflow)
	ferramenta(n, s, padrao, "c-step", "orquestrador", "Orquestrador: dá uma etapa como feita, cancela ou reabre.", n.passo)
	ferramenta(n, s, padrao, "c-ask", "orquestrador", "Orquestrador: registra perguntas ao dono e as respostas dele. Sem resposta no prazo, o compasso avisa e vale a recomendada.", n.perguntar)
	ferramenta(n, s, padrao, "c-result", "orquestrador", "Orquestrador: lê a entrega da task e a prova; a longa vem cortada.", n.resultado)
	ferramenta(n, s, padrao, "c-close", "orquestrador", "Orquestrador: fecha o ajudante da task (mata a árvore do processo).", n.fechar)
	ferramenta(n, s, padrao, "c-continue", "orquestrador", "Orquestrador: manda um ajudante parado continuar de onde parou, com um recado se precisar; quem está trabalhando não recebe.", n.continuar)
	ferramenta(n, s, padrao, "c-status", "", "A missão agora: frentes, tasks não concluídas com o ajudante de cada uma, quem espera o dono, quem parou sem entregar, entregas não lidas e avisos.", n.status)
	ferramenta(n, s, padrao, "c-rename", "orquestrador", "Orquestrador: muda o nome legível de uma missão (M1), orquestrador (O2), ajudante (A3) ou task (005).",
		func(c chamador, a argsRenomear) (string, error) { return n.renomear(c.e, c.m, a) })
	return s
}

// ferramenta: ponto único da identidade, do log (evento "tool") e dos avisos no fim da resposta ao orquestrador.
func ferramenta[A any](n *Nucleo, s *mcp.Server, padrao, nome, papel, desc string, f func(chamador, A) (string, error)) {
	mcp.AddTool(s, &mcp.Tool{Name: nome, Description: desc},
		func(_ context.Context, req *mcp.CallToolRequest, a A) (*mcp.CallToolResult, any, error) {
			t0 := time.Now()
			var h http.Header
			if req.Extra != nil {
				h = req.Extra.Header
			}
			c, err := n.quem(h, padrao)
			if c.e == nil { // sem projeto não há onde registrar
				return nil, nil, err
			}
			txt := ""
			if err == nil {
				err = c.pode(papel)
			}
			if err == nil {
				txt, err = f(c, a)
			}
			args, id := argsParaLog(a)
			ev := map[string]any{"ev": "tool", "tool": nome, "ms": time.Since(t0).Milliseconds(), "ok": err == nil}
			if len(args) > 0 {
				ev["args"] = args
			}
			if c.a.ID != 0 {
				ev["agente"] = c.a.SessaoNome
				if t, e := c.task(id); c.a.TaskID == 0 && e == nil {
					id = t.Codigo
				} else if t, e := c.e.reg.Task(c.a.TaskID); e == nil {
					id = t.Codigo
				}
			}
			if id != "" {
				ev["task"] = id
			}
			if err != nil {
				ev["erro"] = err.Error()
			}
			n.evento(c.e.Caminho, ev)
			if err != nil {
				return nil, nil, err
			}
			if c.pode("orquestrador") == nil { // o encerrado não gasta os avisos do sucessor
				if av, e := c.e.avisos(c.a.ID, "resposta"); e == nil && av != "" {
					txt = strings.TrimRight(txt, "\n") + "\n\nAvisos do compasso:\n" + av
				}
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: txt}}}, nil, nil
		})
}
