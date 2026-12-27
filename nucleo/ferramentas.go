package main

// Servidor MCP: a lista das ferramentas c-*, quem chama cada uma (os headers do pedido) e o que todas têm em comum
// (permissão, log e avisos no fim da resposta). O que cada ferramenta faz está no arquivo do assunto dela.

import (
	"cmp"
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
// sessão. A prova de que é ela vem no HeaderChave (chave.go).
const (
	HeaderProjeto = "X-Nucleo-Projeto"
	HeaderAgente  = "X-Compasso-Agente"
	HeaderWS      = "X-Compasso-WS"
)

// ---------- quem chama ----------

// chamador: o agente que chamou a ferramenta.
type chamador struct {
	e *espaco
	a RegAgente
	m RegMissao
}

// quem confere a chave de quem chama; sem a certa, errForaDoCompasso. O projeto também tem de bater: um claude que o agente
// abra em outra pasta herda o ambiente dele, e não é agente de lá.
func (n *Nucleo) quem(h http.Header) (c chamador, err error) {
	e, a, err := n.agenteCom(h.Get(HeaderWS), h.Get(HeaderAgente), h.Get(HeaderChave))
	if err != nil {
		return c, err
	}
	p, err := caminhoDoHeader(h.Get(HeaderProjeto))
	// o .mcp.json pode trazer a pasta por outro caminho (daPasta)
	if err != nil || chavePasta(p) != chavePasta(e.Caminho) && !mesmaPasta(p, e.Caminho) {
		return c, errForaDoCompasso
	}
	c.e, c.a = e, a
	c.m, err = e.reg.Missao(a.MissaoID)
	return c, err
}

func (c chamador) cabecalho() string {
	s, err := c.e.reg.NomeLegivel(c.e.Nome, c.a.ID)
	if err != nil {
		return c.a.SessaoNome
	}
	return s
}

// pode confere o papel.
func (c chamador) pode(papel string) error {
	switch {
	case papel == "":
		return nil
	case c.a.Papel != papel:
		return fmt.Errorf("ferramenta de %s, e você é %s (%s)", papel, c.a.Codigo(), c.a.Papel)
	case papel == "orquestrador" && !c.a.DePe():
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

// servidorMCP: um só para todos os projetos e sessões; quem chama vem nos headers de cada pedido. decisor: a lista de quando
// ele escolhe a linha da tabela (decisor.go), em que só muda o que o c-delegate diz de si.
func (n *Nucleo) servidorMCP(decisor bool) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: n.nomeMCP(), Version: "2"}, nil)
	ferramenta(n, s, "c-prepare-task", "orquestrador", "Orquestrador: cria a task e devolve o id e o modelo de task.md para você escrever.", n.preparar)
	if decisor {
		ferramenta(n, s, "c-delegate", "orquestrador", "Orquestrador: grava o task.md e abre um ajudante novo para a task, com a linha da tabela que o decisor escolher; volta em segundos e o aviso da entrega chega sozinho.",
			func(c chamador, a argsDelegarDecisor) (string, error) { return n.delegar(c, argsDelegar(a)) })
	} else {
		ferramenta(n, s, "c-delegate", "orquestrador", "Orquestrador: grava o task.md e abre um ajudante novo para a task; volta na hora e o aviso da entrega chega sozinho.", n.delegar)
	}
	ferramenta(n, s, "c-my-task", "ajudante", "Ajudante: devolve a sua task e o protocolo curto.", n.minhaTask)
	ferramenta(n, s, "c-deliver", "ajudante", "Ajudante: entrega a task, com a prova se mudou arquivo; o compasso avisa o orquestrador.", n.entregar)
	ferramenta(n, s, "c-plan", "orquestrador", "Orquestrador: cria ou muda uma frente (um assunto do dono), com as etapas e o texto do plano.", n.planejar)
	ferramenta(n, s, "c-workflow", "", "Workflows do dono (a ordem de um trabalho que se repete): lista, lê um (nome) ou propõe criar ou mudar (texto). Proposta só vale com o ok do dono.", n.workflow)
	ferramenta(n, s, "c-team", "orquestrador", "Orquestrador: times do dono (quem trabalha junto num pedido): lista, abre, chama um membro ou propõe.", n.timeFerramenta)
	ferramenta(n, s, "c-step", "orquestrador", "Orquestrador: dá uma etapa como feita, cancela ou reabre.", n.passo)
	ferramenta(n, s, "c-ask", "orquestrador", "Orquestrador: registra perguntas ao dono e as respostas dele. Sem resposta no prazo, o compasso avisa e vale a recomendada.", n.perguntar)
	ferramenta(n, s, "c-result", "orquestrador", "Orquestrador: lê a entrega da task e a prova; a longa vem cortada.", n.resultado)
	ferramenta(n, s, "c-close", "orquestrador", "Orquestrador: fecha o ajudante da task (mata a árvore do processo).", n.fechar)
	ferramenta(n, s, "c-continue", "orquestrador", "Orquestrador: manda um ajudante parado continuar de onde parou, com um recado se precisar; quem está trabalhando não recebe.", n.continuar)
	ferramenta(n, s, "c-status", "", "A missão agora: frentes por estado, tasks não concluídas com o ajudante de cada uma, quem espera o dono, quem parou sem entregar, entregas não lidas e avisos.", n.status)
	ferramenta(n, s, "c-rename", "orquestrador", "Orquestrador: muda o nome legível de uma missão (M1), orquestrador (O2), ajudante (A3) ou task (005).",
		func(c chamador, a argsRenomear) (string, error) { return n.renomear(c.e, c.m, a) })
	n.ferramentasDoNavegador(s)
	return s
}

// mcpFechado atende quem não tem a chave: liga sem erro, para o Claude aberto fora do compasso na mesma pasta não reclamar nem
// ficar tentando, e não tem ferramenta nenhuma.
func (n *Nucleo) mcpFechado() *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: n.nomeMCP(), Version: "2"}, &mcp.ServerOptions{Instructions: errForaDoCompasso.Error()})
	s.AddReceivingMiddleware(func(seguir mcp.MethodHandler) mcp.MethodHandler {
		return func(ctx context.Context, metodo string, req mcp.Request) (mcp.Result, error) {
			if metodo != "tools/call" {
				return seguir(ctx, metodo, req)
			}
			err := errForaDoCompasso
			if x := req.GetExtra(); x != nil { // pode ser outra coisa: o banco que não abriu
				_, e := n.quem(x.Header)
				err = cmp.Or(e, err)
			}
			r := &mcp.CallToolResult{}
			r.SetError(err)
			return r, nil
		}
	})
	return s
}

// ferramenta: a que só responde texto e não espera ninguém.
func ferramenta[A any](n *Nucleo, s *mcp.Server, nome, papel, desc string, f func(chamador, A) (string, error)) {
	ferramentaCom(n, s, nome, papel, desc, func(_ context.Context, c chamador, a A) (retorno, error) {
		txt, err := f(c, a)
		return retorno{texto: txt}, err
	})
}

// retorno: o que uma ferramenta devolve ao agente. imagem é um JPEG; vazia, não há.
type retorno struct {
	texto  string
	imagem []byte
}

// ferramentaCom: ponto único da identidade, do log (evento "tool") e dos avisos no fim da resposta ao orquestrador.
func ferramentaCom[A any](n *Nucleo, s *mcp.Server, nome, papel, desc string, f func(context.Context, chamador, A) (retorno, error)) {
	mcp.AddTool(s, &mcp.Tool{Name: nome, Description: desc},
		func(ctx context.Context, req *mcp.CallToolRequest, a A) (*mcp.CallToolResult, any, error) {
			t0 := time.Now()
			var h http.Header
			if req.Extra != nil {
				h = req.Extra.Header
			}
			c, err := n.quem(h)
			if c.e == nil { // sem saber quem é não há onde registrar
				return nil, nil, err
			}
			if c.a.ID != 0 {
				n.firmar(n.abertura(c.e, c.a.ID))
			}
			var r retorno
			if err == nil {
				err = c.pode(papel)
			}
			if err == nil {
				r, err = f(ctx, c, a)
			}
			args, id := argsParaLog(a)
			ev := map[string]any{"ev": "tool", "tool": nome, "ms": time.Since(t0).Milliseconds(), "ok": err == nil}
			if len(args) > 0 {
				ev["args"] = args
			}
			ev["agente"] = c.a.SessaoNome
			if t, e := c.task(id); c.a.TaskID == 0 && e == nil {
				id = t.Codigo
			} else if t, e := c.e.reg.Task(c.a.TaskID); e == nil {
				id = t.Codigo
			}
			if id != "" {
				ev["task"] = id
			}
			if err != nil {
				ev["erro"] = err.Error()
			}
			n.evento(c.e.Caminho, ev)
			if err != nil {
				return nil, nil, errors.New(textoRecusa(err))
			}
			// quem não abriu a tempo não gasta os avisos. O c-continue espera até 15 s, e o dono pode cancelá-lo sem o servidor
			// saber: a resposta iria ao vazio com eles. Os que houver chegam no fim do turno
			if nome != "c-continue" && c.pode("orquestrador") == nil {
				if av, e := n.avisos(c.e, c.a.ID, "resposta"); e == nil && av != "" {
					r.texto = strings.TrimRight(r.texto, "\n") + "\n\nAvisos do compasso:\n" + av
				}
			}
			conteudo := []mcp.Content{&mcp.TextContent{Text: r.texto}}
			if len(r.imagem) > 0 {
				conteudo = append(conteudo, &mcp.ImageContent{Data: r.imagem, MIMEType: "image/jpeg"})
			}
			return &mcp.CallToolResult{Content: conteudo}, nil, nil
		})
}
