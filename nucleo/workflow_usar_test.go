package main

// Usar um workflow, como o orquestrador e o ajudante chamam: a ordem, a pausa, a prova e cada caso combinado para quando
// algo sai do caminho.

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// três passos: dois juntos, com a pausa no segundo, e a conferência.
const wfVendas = `formato: 2
nome: Somar as vendas
entrega: O total do mês conferido.
perguntas:
  - pergunta: Qual mês entra?
  - pergunta: Com desconto?
    padrao: Sem desconto.
passos:
  - nome: Somar
    area: analise
    modelo: haiku
    effort: low
    faz: |
      Somar o mês.
      Gravar o total em total.md.
    entrega: O total.
    pronto: [o total bate com a planilha]
  - nome: Listar
    area: analise
    junto: true
    skills: [pintar, nao-ha]
    pronto: [a lista tem todas as lojas, nenhuma se repete]
    pausa: O total e a lista estão certos?
  - nome: Conferir
    area: conferencia
    pronto: [cada loja foi olhada]
`

type cenaWorkflow struct {
	*cenaPergunta
}

// novaCenaWorkflow: os textos são workflows do dono, já valendo.
func novaCenaWorkflow(t *testing.T, textos ...string) *cenaWorkflow {
	t.Helper()
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	c := &cenaWorkflow{novaCenaPergunta(t)}
	c.semFila()
	porSkill(t, c.bancada.n.Casa, "pintar")
	for _, x := range textos {
		if _, err := c.bancada.n.gravarWorkflow(origemDono, "", "", []byte(x)); err != nil {
			t.Fatal(err)
		}
	}
	return c
}

func (c *cenaWorkflow) usar(args map[string]any, contem string) string {
	c.t.Helper()
	return deve(c.t, c.s, "c-plan", args, contem)
}

// vendas começa a F1 do wfVendas.
func (c *cenaWorkflow) vendas() string {
	c.t.Helper()
	return c.usar(map[string]any{"workflow": "somar as VENDAS", "respostas": []string{"dezembro"}}, "F1 criada.")
}

func (c *cenaWorkflow) pedido(etapa string, extras map[string]any) map[string]any {
	c.t.Helper()
	args := map[string]any{"id": strings.Fields(deve(c.t, c.s, "c-prepare-task", map[string]any{"pedido": "Fazer " + etapa}, "id: "))[1],
		"task": "# Task", "cli": "claude", "modelo": "haiku", "effort": "low", "etapa": etapa}
	for k, v := range extras {
		args[k] = v
	}
	return args
}

func (c *cenaWorkflow) delega(etapa string, extras map[string]any) (id, resposta string, aj *mcp.ClientSession) {
	c.t.Helper()
	args := c.pedido(etapa, extras)
	id = args["id"].(string)
	resposta = deve(c.t, c.s, "c-delegate", args, "abrindo para "+id)
	return id, resposta, c.ajudante(c.r, id)
}

// faz delega e entrega a etapa.
func (c *cenaWorkflow) faz(etapa string) string {
	c.t.Helper()
	id, _, aj := c.delega(etapa, nil)
	c.entrega(aj, "done")
	return id
}

func (c *cenaWorkflow) entrega(aj *mcp.ClientSession, estado string) {
	c.t.Helper()
	deve(c.t, aj, "c-deliver", map[string]any{"estado": estado, "resumo": "Resumo."}, "Entregue")
}

func (c *cenaWorkflow) step(etapa, estado, contem string) string {
	c.t.Helper()
	return deve(c.t, c.s, "c-step", map[string]any{"etapa": etapa, "estado": estado, "nota": "conferido"}, contem)
}

func (c *cenaWorkflow) stepRecusa(etapa, estado, nota, contem string) {
	c.t.Helper()
	recusa(c.t, c.s, "c-step", map[string]any{"etapa": etapa, "estado": estado, "nota": nota}, contem)
}

func okDe(codigo string, ok bool, resposta string) map[string]any {
	return map[string]any{"respostas": []any{map[string]any{"codigo": codigo, "ok": ok, "resposta": resposta}}}
}

func (c *cenaWorkflow) taskMD(id string) string {
	c.t.Helper()
	return plLer(c.t, filepath.Join(c.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "task.md"))
}

func (c *cenaWorkflow) ate2() { // a pausa da F1.2 aberta
	c.t.Helper()
	c.vendas()
	c.faz("F1.1")
	c.faz("F1.2")
	c.step("F1.1", "feita", "Pode andar agora: F1.2 Listar.")
	c.step("F1.2", "feita", "Pausa P1 aberta")
}

func TestWorkflowDoComecoAoFim(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	plTem(t, c.vendas(), "F1 Somar as vendas (0 de 3) · decidido\nworkflow: Somar as vendas\nno fim, o dono recebe: O total do mês conferido.\n",
		"- Qual mês entra? dezembro\n- Com desconto? Sem desconto. (padrão do workflow; o dono não disse)\n",
		"  - pronto quando: a lista tem todas as lojas; nenhuma se repete\n  - quem: ajudante, junto com o passo anterior\n",
		"  - quem: ajudante haiku/low\n  - faz: Somar o mês. Gravar o total em total.md.\n", "  - pausa depois: O total e a lista estão certos?\n",
		"Pode andar agora: F1.1 Somar; F1.2 Listar.")

	// a ordem: a F1.3 espera, e os que andam juntos não esperam um ao outro
	recusa(t, c.s, "c-delegate", c.pedido("F1.3", nil), "Ainda não: F1.3 espera F1.1 Somar, que vem antes no workflow e ainda não fechou (a fazer)")
	c.stepRecusa("F1.3", "feita", "x", "F1.3 espera F1.1")
	c.stepRecusa("F1.3", "cancelada", "x", "F1.3 espera F1.1")
	id2, _, a2 := c.delega("F1.2", nil)
	id1, _, a1 := c.delega("F1.1", nil)
	plTem(t, c.taskMD(id1), "# Task\n\n## Passo do workflow: F1.1 Somar\n", "\n**Faz:** Somar o mês.\nGravar o total em total.md.\n", "\n**Entrega:** O total.\n",
		"\n**Pronto quando:**\n- o total bate com a planilha\n", "- Qual mês entra? dezembro\n")
	plTem(t, c.taskMD(id2), "- a lista tem todas as lojas\n- nenhuma se repete\n", "\n**Skills:** pintar, nao-ha\n")
	if x := c.taskMD(id2); strings.Contains(x, "Entregas anteriores") {
		t.Fatal(x)
	}

	// a prova: sem entrega nem com nota; entregue, só com nota; e a pausa só depois do grupo todo
	c.stepRecusa("F1.1", "feita", "eu garanto", "a task 003 está sem entrega pronta (andando). Num workflow, a nota não substitui a entrega")
	c.entrega(a1, "done")
	c.entrega(a2, "done")
	c.stepRecusa("F1.2", "feita", "ok", "feche antes F1.1 Somar")
	c.stepRecusa("F1.1", "feita", "", "diga em nota o que você conferiu. Pronto quando: o total bate com a planilha")
	c.step("F1.1", "feita", "F1.1 Somar: feita. F1 Somar as vendas: 1 de 3 etapas feitas. Pode andar agora: F1.2 Listar.")
	c.step("F1.2", "feita", `Pausa P1 aberta: mostre a pergunta ao dono e encerre o turno: "O total e a lista estão certos?". Com a resposta dele: c-ask(respostas: [{codigo: "P1", ok: true ou false`)

	// a pausa: quem tenta pular é parado, e o prazo não a decide
	recusa(t, c.s, "c-delegate", c.pedido("F1.3", nil), `Ainda não: F1.3 espera o ok do dono na P1: "O total e a lista estão certos?". Mostre a pergunta na conversa e encerre o turno`)
	c.stepRecusa("F1.3", "cancelada", "x", "Ainda não: F1.3 espera o ok do dono na P1")
	c.passar(1000e9)
	c.passar(50e9)
	c.quer(1, "parada")
	if x := situacoes(c.arvore(c.r.WS), 0); x != "F1.1 feita|F1.2 esperando você|F1.3 a fazer|" {
		t.Fatal(x)
	}
	if ps := c.arvore(c.r.WS).Missoes[0].Perguntas; len(ps) != 1 || ps[0].Tipo != "pausa" {
		t.Fatalf("%+v", ps)
	}
	plTem(t, deve(t, c.s, "c-status", nil, "F1 Somar as vendas (2 de 3) · F1.2 Listar: esperando você\n"), "pergunta aberta P1 (não vence, só o dono decide)")

	// só a fala do dono, depois de abrir, deixa o c-ask responder
	recusa(t, c.s, "c-ask", okDe("P1", true, ""), "Ainda não: P1 espera o dono, e ele ainda não escreveu nada nesta conversa depois que ela abriu")
	for _, x := range []string{"<task-notification>\n<task-id>x</task-id>", "Aviso do compasso (não é erro):\n⚠ [orq:003] done", "Voce e o O1 da missao M1. Esta conversa foi reaberta."} {
		c.dono(x)
	}
	recusa(t, c.s, "c-ask", okDe("P1", true, ""), "Aviso do compasso não é resposta dele")
	c.dono("falta a loja nova")
	recusa(t, c.s, "c-ask", okDe("P1", false, ""), "passe em resposta o que o dono disse")
	recusa(t, c.s, "c-ask", map[string]any{"respostas": []any{map[string]any{"codigo": "P1", "resposta": "sim"}}}, "passe ok true ou false")
	recusa(t, c.s, "c-ask", map[string]any{"respostas": []any{map[string]any{"codigo": "P1", "segurar": true}}}, "já espera o dono sem prazo")

	// "ainda não": a etapa reabre com o que ele disse, e a pausa volta, sem aproveitar a fala de antes
	c.ask(okDe("P1", false, "falta a loja nova"), `P1: o dono disse ainda não ("falta a loja nova"). F1.2 reabriu com o que ele disse`)
	plTem(t, c.missaoMD(), "- [ ] F1.2 Listar: conferir (o dono disse ainda não: falta a loja nova)", "**não: falta a loja nova** (você)")
	id, _, aj := c.delega("F1.2", nil)
	plTem(t, c.taskMD(id), "**Etapa reaberta:** o dono disse ainda não: falta a loja nova\n", "- F1.1 Somar (feita): ", id1+`\entrega-1.md`, "- F1.2 Listar (feita): ", id2+`\entrega-1.md`)
	c.entrega(aj, "done")
	c.step("F1.2", "feita", "Pausa P2 aberta")
	recusa(t, c.s, "c-ask", okDe("P2", true, ""), "ainda não escreveu")
	recusa(t, c.s, "c-ask", okDe("P1", true, ""), "P1 não espera mais resposta")
	c.dono("agora sim")
	c.ask(okDe("P2", true, "agora sim"), "P2: o dono disse pode seguir (\"agora sim\"). Pode andar agora: F1.3 Conferir.")

	id3, _, aj := c.delega("F1.3", nil)
	plTem(t, c.taskMD(id3), id1+`\entrega-1.md`, id+`\entrega-1.md`)
	c.entrega(aj, "done")
	if txt := c.step("F1.3", "feita", "3 de 3 etapas feitas; frente concluída."); strings.Contains(txt, "Pausa") {
		t.Fatal(txt)
	}
}

func TestWorkflowPerguntasEErrosDoPlano(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	poe(t, c.bancada.n, origemDono, "", "ruim.yaml", []byte("formato: 2\nnome: Ruim\n"))
	for _, x := range []struct {
		args   map[string]any
		contem string
	}{
		{map[string]any{"workflow": "Somar as vendas"}, "todas de uma vez, e chame de novo com respostas na ordem:\n1. Qual mês entra?"},
		{map[string]any{"workflow": "Somar as vendas", "respostas": []string{" ", "sim"}}, "1. Qual mês entra?"},
		{map[string]any{"workflow": "Somar as vendas", "respostas": []string{"a", "b", "c"}}, "vieram 3 respostas, e o workflow tem 2 pergunta(s)"},
		{map[string]any{"workflow": "Somar as vendas", "respostas": []string{strings.Repeat("a", maxTextoPergunta+1)}}, "a resposta 1 tem 2001 letras"},
		{map[string]any{"workflow": "Somar as vendas", "frente": "F1"}, "workflow cria uma frente nova"},
		{map[string]any{"workflow": "Somar as vendas", "etapas": []any{map[string]any{"nome": "A"}}}, "tire frente e etapas"},
		{map[string]any{"nome": "X", "respostas": []string{"a"}}, "passe também workflow"},
		{map[string]any{"workflow": "Nada"}, `não há workflow "Nada". Há: Ruim, Somar as vendas, Teste rápido`},
		{map[string]any{"workflow": "Ruim"}, `o workflow "Ruim" tem erro e não pode ser usado`},
	} {
		recusa(t, c.s, "c-plan", x.args, x.contem)
	}
	if fs := regOk(c.reg(c.r.WS).reg.Frentes(1))(t); len(fs) != 0 {
		t.Fatalf("criou: %+v", fs)
	}
	c.usar(map[string]any{"workflow": "Teste rápido", "nome": "Meu teste", "plano": "# Plano"}, "F1 Meu teste (0 de 3) · decidido\nplano: ")
}

// Passo falha: a etapa trava, e nada depois dela começa. A conferência achou erro: a correção é task da própria etapa.
func TestWorkflowPassoFalhaECorrecao(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	c.vendas()
	id, _, aj := c.delega("F1.1", nil)
	c.entrega(aj, "failed")
	c.stepRecusa("F1.1", "feita", "serve assim", "sem entrega pronta (falhou)")
	if x := situacoes(c.arvore(c.r.WS), 0); !strings.HasPrefix(x, "F1.1 travou|") {
		t.Fatal(x)
	}
	recusa(t, c.s, "c-delegate", c.pedido("F1.3", nil), "ainda não fechou (travou)")
	deve(t, c.s, "c-close", map[string]any{"id": id}, "fechando")
	c.ate(c.r.WS, id, "encerrado")
	_, aj = c.naEtapa(c.r, c.s, id, "") // de novo, na mesma etapa
	c.entrega(aj, "done")
	c.step("F1.1", "feita", "1 de 3")
	c.faz("F1.2")
	c.step("F1.2", "feita", "Pausa P1")
	c.dono("ok")
	c.ask(okDe("P1", true, ""), "pode seguir. Pode andar agora: F1.3")

	c.faz("F1.3")
	_, _, conserto := c.delega("F1.3", nil)
	c.stepRecusa("F1.3", "feita", "x", "sem entrega pronta (andando)")
	deve(t, conserto, "c-deliver", entregaCom(false), "Entregue")
	c.step("F1.3", "feita", "frente concluída. Atenção: a task 005 tem 1 prova(s) que falharam.")
}

// Passo que não se aplica: precisa do motivo, e pular o passo não pula a pausa.
func TestWorkflowPassoCanceladoAbreAPausa(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	c.vendas()
	c.stepRecusa("F1.1", "feita", "x", `F1.1 é de um ajudante e não tem task: delegue com c-delegate(etapa: "F1.1")`)
	c.stepRecusa("F1.1", "cancelada", "", "diga em nota por que ele não se aplica")
	c.step("F1.1", "cancelada", "Pode andar agora: F1.2")
	c.step("F1.2", "cancelada", "Pausa P1 aberta")
	recusa(t, c.s, "c-delegate", c.pedido("F1.3", nil), "espera o ok do dono na P1")

	// reaberta antes da resposta: a pergunta sai, e a fala daquela hora não serve para a próxima
	c.dono("espera aí")
	c.step("F1.2", "aberta", "F1.2 Listar: aberta")
	recusa(t, c.s, "c-ask", okDe("P1", true, ""), "P1 não espera mais resposta")
	plTem(t, c.missaoMD(), "O total e a lista estão certos? — retirada: a etapa foi reaberta")
	c.step("F1.2", "cancelada", "Pausa P2 aberta")
	recusa(t, c.s, "c-ask", okDe("P2", true, ""), "ainda não escreveu")

	// o não numa etapa cancelada também a reabre
	c.dono("não pula")
	c.ask(okDe("P2", false, "não pula"), "F1.2 reabriu")
	if x := situacoes(c.arvore(c.r.WS), 0); x != "F1.1 cancelada|F1.2 a fazer|F1.3 a fazer|" {
		t.Fatal(x)
	}
}

// Workflow editado durante o uso: a frente segue a cópia, e a mudança vale na próxima vez.
func TestWorkflowEditadoDuranteOUso(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	c.vendas()
	n := c.bancada.n
	it := regOk(n.acharWorkflow("", "Somar as vendas", nil))(t)
	novo := strings.NewReplacer("Somar o mês.", "Somar o ano.", "    pausa: O total e a lista estão certos?\n", "").Replace(wfVendas)
	regOk(n.gravarWorkflow(origemDono, "", it.Versao, []byte(novo)))(t)
	id := c.faz("F1.1")
	plTem(t, c.taskMD(id), "Somar o mês.")
	c.faz("F1.2")
	c.step("F1.1", "feita", "1 de 3")
	c.step("F1.2", "feita", "Pausa P1 aberta")
	if txt := c.usar(map[string]any{"workflow": "Somar as vendas", "respostas": []string{"x"}}, "Somar o ano."); strings.Contains(txt, "pausa depois") {
		t.Fatal(txt)
	}
}

// Mudar só este uso: o c-plan inclui e cancela passo, mas a pausa não some nem fica para trás.
func TestWorkflowMudarSoEsteUso(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	c.vendas()
	etapas := func(nomes ...string) map[string]any {
		var es []any
		for _, x := range nomes {
			es = append(es, map[string]any{"nome": x})
		}
		return map[string]any{"frente": "F1", "etapas": es}
	}
	recusa(t, c.s, "c-plan", etapas("Somar", "Conferir"), "F1.2 Listar tem uma pausa e não sai pelo plano")
	recusa(t, c.s, "c-plan", etapas("Somar", "Lista", "Conferir"), "F1.2 Listar tem uma pausa")
	recusa(t, c.s, "c-plan", etapas("Conferir", "Somar", "Listar"), "F1.3 vem depois de F1.2 no workflow")
	recusa(t, c.s, "c-plan", etapas("Somar", "Conferir", "Listar"), "F1.3 vem depois de F1.2 no workflow")

	// tira o primeiro do grupo e inclui uma etapa no meio: ela também entra na fila
	c.usar(etapas("Listar", "Revisar", "Conferir"), "F1 atualizada.")
	recusa(t, c.s, "c-delegate", c.pedido("F1.4", nil), "F1.4 espera F1.2 Listar")
	c.faz("F1.2")
	c.step("F1.2", "feita", "Pausa P1 aberta")
	recusa(t, c.s, "c-plan", etapas("Revisar", "Conferir"), "F1.2 Listar tem uma pausa")
	recusa(t, c.s, "c-delegate", c.pedido("F1.4", nil), "espera o ok do dono na P1")
	c.dono("ok")
	c.ask(okDe("P1", true, ""), "Pode andar agora: F1.4 Revisar")
	recusa(t, c.s, "c-delegate", c.pedido("F1.3", nil), "F1.3 espera F1.4 Revisar")
	id := c.faz("F1.4")
	if x := c.taskMD(id); x != "# Task" {
		t.Fatalf("etapa que não é do workflow: %q", x)
	}
	c.step("F1.4", "feita", "Pode andar agora: F1.3 Conferir")

	// guardar para depois e retomar não muda nada
	c.usar(map[string]any{"frente": "F1", "parada": true}, "· adiado")
	c.usar(map[string]any{"frente": "F1", "parada": false}, "F1 atualizada")
	c.faz("F1.3")
	c.step("F1.3", "feita", "frente concluída")
}

// Tirar o primeiro de um grupo não deixa o segundo andar junto com o passo de antes, nem passar por uma pausa.
func TestWorkflowGrupoSobreviveAoPlano(t *testing.T) {
	c := novaCenaWorkflow(t, `formato: 2
nome: Grupo
entrega: x
passos:
  - {nome: A, area: analise, pronto: [a existe], pausa: "Pode?"}
  - {nome: B, area: analise, pronto: [b existe]}
  - {nome: C, area: analise, junto: true, pronto: [c existe]}
`)
	c.usar(map[string]any{"workflow": "Grupo"}, "Pode andar agora: F1.1 A.")
	c.usar(map[string]any{"frente": "F1", "etapas": []any{map[string]any{"nome": "A"}, map[string]any{"nome": "C"}}}, "F1 atualizada")
	recusa(t, c.s, "c-delegate", c.pedido("F1.3", nil), "F1.3 espera F1.1 A")
}

// Fechar o servidor no meio não perde a pausa nem quem já falou.
func TestWorkflowPausaSobreviveAoReinicio(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	primeira := c.bancada // é ela que tem o processo do orquestrador
	c.ate2()
	c.reiniciar()
	c.ligarRelogio()
	recusa(t, c.s, "c-delegate", c.pedido("F1.3", nil), "espera o ok do dono na P1")
	recusa(t, c.s, "c-ask", okDe("P1", true, ""), "ainda não escreveu")
	c.dono("pode")
	c.reiniciar()
	c.ligarRelogio()
	c.ask(okDe("P1", true, "pode"), "Pode andar agora: F1.3 Conferir")

	// quem reabre a missão lê, na abertura, onde ela está
	primeira.matar(c.r.Agente)
	c.espera(c.r.WS, c.r.Agente, "encerrado")
	c.r, _ = c.orq(pedidoOrq{DoZero: true, Terminal: "wt"})
	plTem(t, plLer(t, filepath.Join(c.r.Dir, "prompt.md")), "\n## Frentes\nAndamento:\nF1 Somar as vendas (2 de 3) · F1.3 Conferir: a fazer\n",
		"\n## Workflows (ler: c-workflow(nome); usar: c-plan(workflow, respostas))\n- Somar as vendas: O total do mês conferido.\n- Teste rápido: ")
}

// A pausa no último passo: a frente só conclui com o ok.
func TestWorkflowPausaNoUltimoPasso(t *testing.T) {
	c := novaCenaWorkflow(t, "formato: 2\nnome: Um\nentrega: x\npassos:\n  - {nome: A, area: registro, quem: orquestrador, pronto: [a existe], pausa: \"Pode?\"}\n")
	c.usar(map[string]any{"workflow": "Um"}, "quem: orquestrador")
	c.stepRecusa("F1.1", "feita", "", "diga em nota")
	if txt := c.step("F1.1", "feita", "Pausa P1 aberta"); strings.Contains(txt, "concluída") {
		t.Fatal(txt)
	}
	deve(t, c.s, "c-status", nil, "F1 Um (1 de 1) · F1.1 A: esperando você")

	// task sem etapa, com a pausa aberta: vai, e o retorno lembra dela
	args := c.pedido("", nil)
	deve(t, c.s, "c-delegate", args, "A pausa P1 espera o dono (Pode?). Esta task foi sem etapa")
	c.ate(c.r.WS, args["id"].(string), "vivo")
	c.dono("pode")
	c.ask(okDe("P1", true, ""), "F1 não tem mais passo aberto")
	deve(t, c.s, "c-status", nil, "1 frente(s) concluída(s)")
}

// O passo manda no modelo, no esforço e nas skills; sem modelo, vale a linha da tabela, e sem linha, o que se pediu.
func TestWorkflowModeloDoPasso(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	grava(t, c.bancada.n, linhasTeste())
	c.vendas()
	agente := func(id string) string {
		a := c.ate(c.r.WS, id, "vivo")
		return a.CLI + "/" + a.Modelo + "/" + a.Effort
	}
	id, txt, _ := c.delega("F1.1", map[string]any{"modelo": "opus", "effort": "", "cli": ""})
	if x := agente(id); x != "claude/haiku/low" || !strings.Contains(txt, "o passo do workflow manda modelo haiku, e opus foi ignorado") || strings.Contains(txt, "Foi sem linha") {
		t.Fatal(x, txt)
	}
	id, txt, _ = c.delega("F1.1", map[string]any{"linha": "Construir", "modelo": "", "effort": "", "cli": ""})
	if x := agente(id); x != "claude/haiku/low" || !strings.Contains(txt, "Linha: Construir. Skills: pintar.") {
		t.Fatal(x, txt)
	}
	id, txt, aj := c.delega("F1.2", map[string]any{"linha": "Construir", "modelo": "", "effort": "", "cli": ""})
	if x := agente(id); x != "claude/sonnet/high" || !strings.Contains(txt, "a skill nao-ha (passo) não está nesta máquina") {
		t.Fatal(x, txt)
	}
	deve(t, aj, "c-my-task", nil, "carregue as skills: pintar.")
	id, _, _ = c.delega("F1.2", map[string]any{"modelo": "opus", "effort": "max"})
	if x := agente(id); x != "claude/opus/max" {
		t.Fatal(x)
	}
	recusa(t, c.s, "c-delegate", c.pedido("F1.2", map[string]any{"modelo": ""}), `modelo "" não existe`)
}

// Sem workflow, a resposta do c-plan, do c-step e do c-delegate e o task.md são os de sempre.
func TestSemWorkflowNadaMuda(t *testing.T) {
	c := novaCenaWorkflow(t)
	quer := "F1 criada.\nF1 Tela (0 de 2) · decidido\n- [ ] F1.1 Cor: a fazer\n  - pronto quando: azul\n- [ ] F1.2 Letra: a fazer\n"
	if txt := c.usar(map[string]any{"nome": "Tela", "etapas": []any{map[string]any{"nome": "Cor", "pronto": "azul"}, map[string]any{"nome": "Letra"}}}, ""); txt != quer {
		t.Fatalf("%q", txt)
	}
	id, txt, _ := c.delega("F1.2", nil) // fora de ordem, como sempre pôde
	if txt != "A1 abrindo para "+id+" (claude/haiku/low). O aviso da entrega chega sozinho: não fique consultando." || c.taskMD(id) != "# Task" {
		t.Fatalf("%q %q", txt, c.taskMD(id))
	}
	if txt, _ := chamar(t, c.s, "c-step", map[string]any{"etapa": "F1.1", "estado": "feita"}); txt != "F1.1 Cor: feita. F1 Tela: 1 de 2 etapas feitas." {
		t.Fatalf("%q", txt)
	}
	if x := plLer(t, filepath.Join(c.r.Dir, "prompt.md")); strings.Contains(x, "## Workflows") {
		t.Fatal("a abertura fala de workflows sem haver nenhum além do Teste rápido")
	}
}

// A versão antiga, depois de um -Voltar, não conhece a pausa: responde como a uma pergunta comum, ou fecha a etapa sem abrir
// nenhuma. De volta à nova, a pergunta reabre uma vez, e a etapa não fica presa. A pausa em ordem não muda.
func TestPausaQueAVersaoAntigaDeixou(t *testing.T) {
	c := novaCenaWorkflow(t, wfVendas)
	c.ate2()
	voltar := func() {
		c.reiniciar()
		c.ligarRelogio()
	}
	abertas := func(quer string) {
		t.Helper()
		var l []string
		for _, p := range regOk(c.reg(c.r.WS).reg.Perguntas(1, true))(t) {
			l = append(l, p.Codigo()+" "+p.Tipo+" "+p.Texto)
		}
		if x := strings.Join(l, "|"); x != quer {
			t.Fatalf("abertas: %q, quero %q", x, quer)
		}
	}
	const texto = " pausa O total e a lista estão certos?"
	voltar()
	abertas("P1" + texto)

	regOk(c.reg(c.r.WS).reg.ResponderPergunta(c.p(1).ID, "pode", nil))(t)
	voltar()
	abertas("P2" + texto)
	plTem(t, c.missaoMD(), "P2")
	voltar()
	abertas("P2" + texto)
	responder := func(codigo string) {
		t.Helper()
		c.manda("/api/pergunta/ok", map[string]any{"ws": c.r.WS, "missao": "M1", "codigo": codigo, "ok": true}, 200, "{}")
	}
	responder("P2")
	voltar()
	abertas("")

	reg := c.reg(c.r.WS).reg
	et := regOk(reg.Etapa(1, 1, 2))(t)
	regOk(reg.MudarEtapa(et.ID, "aberta", ""))(t)
	regOk(reg.MudarEtapa(et.ID, "feita", "x", "Certo?"))(t)
	regOk(reg.ResponderPergunta(c.p(3).ID, "pode", nil))(t)
	voltar()
	abertas("P4" + texto)
	responder("P4")

	// fechada sem pausa nenhuma
	c.usar(map[string]any{"workflow": "Somar as vendas", "respostas": []string{"dezembro"}}, "F2 criada.")
	et = regOk(c.reg(c.r.WS).reg.Etapa(1, 2, 2))(t)
	regOk(c.reg(c.r.WS).reg.MudarEtapa(et.ID, "feita", "x"))(t)
	voltar()
	abertas("P5" + texto)
}

// A versão antiga cancela o passo com pausa sem perguntar. Se a frente acabou, não há o que perguntar nem o que esperar; se
// ela volta a ter passo aberto (c-step, c-plan ou o não de outra pausa), a pergunta aparece, porque a pausa segura o passo.
func TestPausaDeEtapaCanceladaEmFrenteAcabada(t *testing.T) {
	c := novaCenaWorkflow(t, "formato: 2\nnome: Duas\nentrega: x\npassos:\n"+
		"  - {nome: A, area: registro, quem: orquestrador, pronto: [a], pausa: \"A?\"}\n"+
		"  - {nome: B, area: registro, quem: orquestrador, pronto: [b], pausa: \"B?\"}\n")
	abertas := func(quer string) {
		t.Helper()
		var l []string
		for _, p := range regOk(c.reg(c.r.WS).reg.Perguntas(1, true))(t) {
			l = append(l, p.Codigo()+" "+p.Texto)
		}
		if x := strings.Join(l, "|"); x != quer {
			t.Fatalf("abertas: %q, quero %q", x, quer)
		}
	}
	antiga := func(frente, num int, estado string) { // fecha sem abrir a pausa
		t.Helper()
		reg := c.reg(c.r.WS).reg
		regOk(reg.MudarEtapa(regOk(reg.Etapa(1, frente, num))(t).ID, estado, "x"))(t)
	}
	voltar := func() {
		c.reiniciar()
		c.ligarRelogio()
	}

	// frente toda cancelada: nada a perguntar, e a etapa não fica "esperando você"
	c.usar(map[string]any{"workflow": "Duas"}, "F1 criada.")
	antiga(1, 1, "cancelada")
	antiga(1, 2, "cancelada")
	voltar()
	abertas("")
	if x := situacoes(c.arvore(c.r.WS), 0); x != "F1.1 cancelada|F1.2 cancelada|" {
		t.Fatal(x)
	}
	// reaberto o passo de depois, a pausa do cancelado volta a segurar, e por isso é perguntada
	c.step("F1.2", "aberta", "F1.2 B: aberta")
	abertas("P1 A?")

	// passo novo pelo plano: o mesmo
	c.usar(map[string]any{"workflow": "Duas"}, "F2 criada.")
	antiga(2, 1, "cancelada")
	antiga(2, 2, "cancelada")
	voltar()
	abertas("P1 A?")
	c.usar(map[string]any{"frente": "F2", "etapas": []any{map[string]any{"nome": "A"}, map[string]any{"nome": "B"}, map[string]any{"nome": "C"}}}, "F2.3")
	abertas("P1 A?|P2 A?|P3 B?")

	// o não de uma pausa reabre o passo dela: a do cancelado que vem antes aparece junto
	c.usar(map[string]any{"workflow": "Duas"}, "F3 criada.")
	antiga(3, 1, "cancelada")
	antiga(3, 2, "feita")
	voltar()
	abertas("P1 A?|P2 A?|P3 B?|P4 B?")
	c.dono("ainda não")
	c.ask(okDe("P4", false, "falta"), "F3.2 reabriu")
	abertas("P1 A?|P2 A?|P3 B?|P5 A?")
	// na árvore, cada pausa diz a frente: os textos se repetem
	var frentes []string
	for _, p := range c.arvore(c.r.WS).Missoes[0].Perguntas {
		frentes = append(frentes, p.Codigo+" "+p.Frente)
	}
	if x := strings.Join(frentes, "|"); x != "P1 F1|P2 F2|P3 F2|P5 F3" {
		t.Fatal(x)
	}
}
