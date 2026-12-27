package main

// O time funcionando, pelo c-team: propor e o ok do dono, abrir, a fila, o teto, o Codex, quem entra depois, e a tabela e o decisor
// de fora.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// paraFerramenta: o time como o orquestrador o manda.
func paraFerramenta(t *testing.T, x TimePronto) map[string]any {
	t.Helper()
	x.Formato = 0
	var m map[string]any
	b, err := json.Marshal(x)
	if err == nil {
		err = json.Unmarshal(b, &m)
	}
	if err != nil {
		t.Fatal(err)
	}
	return map[string]any{"propor": m}
}

func salvarTime(t *testing.T, n *Nucleo, x TimePronto) {
	t.Helper()
	if err := n.gravarTime("", "", x); err != nil {
		t.Fatal(err)
	}
}

// doTime: os ajudantes da missão, "A1 Textos claude/sonnet/high vivo", na ordem em que nasceram.
func doTime(t *testing.T, e *espaco) string {
	t.Helper()
	var s []string
	for _, a := range regOk(e.reg.Agentes(0))(t) {
		if a.Papel != "ajudante" {
			continue
		}
		g := regOk(lerEscolha(regOk(e.dirAgente(a))(t)))(t)
		if g.Quem != "time" || g.Time != "Criar um site" || g.Decisor != nil || g.Linha != "" || g.NoTeto != nil {
			t.Fatalf("escolha.json do %s: %+v", a.Codigo(), g)
		}
		s = append(s, fmt.Sprintf("%s %s %s/%s/%s", a.Codigo(), g.Membro, a.CLI, a.Modelo, a.Effort))
	}
	return strings.Join(s, ", ")
}

const pedidoSite = "Um site para a padaria."

func abrirSite(t *testing.T, s *mcp.ClientSession, contem string) string {
	t.Helper()
	return deve(t, s, "c-team", map[string]any{"time": "criar um SITE", "pedido": pedidoSite}, contem)
}

func TestTimePropostaEOkDoDono(t *testing.T) {
	c := novaCenaWorkflow(t)
	propor := func(x TimePronto, contem string) string {
		t.Helper()
		return deve(t, c.s, "c-team", paraFerramenta(t, x), contem)
	}
	deve(t, c.s, "c-team", nil, "Nenhum time salvo.")
	ruim := timeSite()
	ruim.Membros[1].Muda = []string{"site"}
	recusa(t, c.s, "c-team", paraFerramenta(t, ruim), "nada foi guardado. Corrija e mande o time inteiro de novo: membro 2 (Layout): muda: site também é de Textos")
	ruim = timeSite()
	ruim.Membros[0].MCPs = []string{"nao-ha"}
	recusa(t, c.s, "c-team", paraFerramenta(t, ruim), `membro 1 (Textos): mcps: não há MCP "nao-ha"`)
	recusa(t, c.s, "c-team", map[string]any{"propor": map[string]any{"nome": "x", "membro": []any{}}}, `unknown field "membro"). O formato:`+"\n"+formatoDoTime[:20])
	deve(t, c.s, "c-team", map[string]any{"propor": map[string]any{}}, formatoDoTime)
	recusa(t, c.s, "c-team", map[string]any{"time": "a", "chamar": "b"}, "um só")
	recusa(t, c.s, "c-team", map[string]any{"pedido": "a"}, "vão com time")
	recusa(t, c.s, "c-team", map[string]any{"recado": "a"}, "vai com chamar")

	com := timeSite()
	com.Membros[0].Skills = []string{"pintar"}
	com.Membros[1].CLI, com.Membros[1].Modelo, com.Membros[1].Effort = "codex", "gpt-9", "low" // desligado: guarda, com aviso
	txt := propor(com, "Guardado como proposta, P1; ainda não vale.")
	plTem(t, txt, `Guardar o time novo "Criar um site" (em todos os projetos)?`, `1. Textos (Sonnet, esforço alto): Escrever os textos. [muda site\textos]`,
		"3. Conferência (Opus, esforço máximo, entra depois): Conferir tudo. [só lê]", "Atenção: Os ajudantes em Codex estão desligados", `c-ask(respostas: [{codigo: "P1", ok: true ou false`)
	deve(t, c.s, "c-team", nil, "- proposta, à espera do dono: Criar um site\n")
	deve(t, c.s, "c-team", map[string]any{"time": "Criar um site"}, "Proposta à espera do dono; ainda não vale:\n{")
	recusa(t, c.s, "c-team", map[string]any{"time": "Criar um site", "pedido": "x"}, "não há time")
	// o tipo que o app de hoje não conhece: a pergunta se responde na conversa
	if ps := c.arvore(c.r.WS).Missoes[0].Perguntas; len(ps) != 1 || ps[0].Tipo != "time" || !ps[0].SoDono {
		t.Fatalf("%+v", ps)
	}
	recusa(t, c.s, "c-ask", okDe("P1", true, ""), "ainda não escreveu")

	// a mais nova tira a anterior, e o sim vale para a que ele viu
	c.dono("troca o layout para o claude")
	propor(timeSite(), "proposta, P2")
	recusa(t, c.s, "c-ask", okDe("P1", true, ""), "P1 não espera mais resposta")
	c.dono("pode")
	c.ask(okDe("P2", true, "pode"), `P2: o dono disse pode seguir ("pode"). O time já vale: quando o dono pedir, abra com c-team(time, pedido).`)
	deve(t, c.s, "c-team", nil, "- Criar um site: Um site pequeno. · Textos, Layout; depois: Conferência\n")

	// o não descarta, e o que valia fica
	com.Serve = "Outro."
	propor(com, `Mudar o time "Criar um site"`)
	c.dono("não")
	c.ask(okDe("P3", false, "não"), "A proposta saiu.")
	if x := regOk(c.bancada.n.lerTimes())(t); len(x) != 1 || x[0].Serve != "Um site pequeno." || len(regOk(c.bancada.n.lerTimes("propostas"))(t)) != 0 {
		t.Fatalf("%+v", x)
	}
	// o dono mexeu no arquivo depois da proposta: o sim não apaga a mudança dele
	propor(com, "P4")
	it := regOk(c.bancada.n.lerTimes())(t)[0]
	escrever(t, it.Arquivo, it.Texto+"\n")
	c.dono("ok")
	recusa(t, c.s, "c-ask", okDe("P4", true, ""), "P4: o time mudou depois desta proposta")

	// um ajudante não mexe nos times
	id := c.delegar(c.s, "Outra coisa")
	recusa(t, c.ajudante(c.r, id), "c-team", nil, "ferramenta de orquestrador")
	// o log não leva o time inteiro
	for _, l := range regOk(lerLog(c.projeto, "", false, 0))(t) {
		if strings.Contains(l, `"tool":"c-team"`) && strings.Contains(l, "Escrever os textos.") && !strings.Contains(l, `"erro"`) {
			t.Fatal(l)
		}
	}
}

// Da proposta à última entrega, com a tabela preenchida, a marca do teto e o decisor ligados: o membro abre com o que o time diz, e
// o decisor não é chamado.
func TestTimeDoComecoAoFim(t *testing.T) {
	tab := linhasTeste()
	tab.Linhas[0].NoTeto, tab.Padrao.NoTeto = &NoTeto{"gpt-9", "low"}, &NoTeto{"gpt-9", "low"}
	c := novaCenaDecisor(t, tab, "openrouter")
	if !c.n.decisorRoda(c.reg(c.r.WS)) {
		t.Fatal("o decisor não está ligado, e o teste não provaria nada")
	}
	x := timeSite()
	x.Membros[0].Skills = []string{"pintar"}
	salvarTime(t, c.n, x)
	e := c.reg(c.r.WS)
	m := regOk(e.reg.Missoes())(t)[0]

	txt := abrirSite(t, c.orq, `Time "Criar um site" aberto nesta missão.`)
	plTem(t, txt, "A1 claude/sonnet/high", "A2 claude/haiku/low", "| Textos\n", "| Layout\n", `- Conferência: entra depois, com c-team(chamar: "Conferência")`, regrasDoTime)
	td := regOk(e.timeDe(m))(t)
	if td.Pedido != pedidoSite || len(td.Tasks) != 2 {
		t.Fatalf("%+v", td)
	}
	a1, a2 := c.ate(c.r.WS, td.Tasks["Textos"], "vivo"), c.ate(c.r.WS, td.Tasks["Layout"], "vivo")
	if s := doTime(t, e); s != "A1 Textos claude/sonnet/high, A2 Layout claude/haiku/low" || len(c.jev.recebidos()) != 0 {
		t.Fatal(s, c.jev.recebidos())
	}
	plTem(t, c.minhaTask(a1), "carregue as skills: pintar.", "## Objetivo\nEscrever os textos.", "> "+pedidoSite, "- Layout: Desenhar", "`"+filepath.Join(c.projeto, `site\textos`)+"`")

	// o mesmo pedido de novo, e chamar quem já está: ninguém abre em dobro
	recusa(t, c.orq, "c-team", map[string]any{"time": "Criar um site", "pedido": pedidoSite}, "já está aberto nesta missão, com Textos (A1), Layout (A2) por entregar")
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "textos"}, "Textos já foi chamado e está com o A1")
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Ninguém"}, "Tem: Textos, Layout, Conferência")
	deve(t, c.orq, "c-status", nil, "time Criar um site: falta chamar Conferência, com c-team(chamar); quando os outros entregarem\n")

	// editar e apagar o time não mexe no que já anda
	mudado := timeSite()
	mudado.Membros[2].Modelo, mudado.Membros[2].Faz = "haiku", "Outra coisa."
	if err := c.n.gravarTime("Criar um site", regOk(c.n.lerTimes())(t)[0].Versao, mudado); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(c.n.pastaTimes("criar-um-site.json")); err != nil {
		t.Fatal(err)
	}

	for _, a := range []RegAgente{a1, a2} {
		deve(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "feito"}, "Entregue")
	}
	deve(t, c.orq, "c-status", nil, "ninguém dele está trabalhando agora")
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Textos"}, "o A1 segue aberto: feche com c-close")
	txt = deve(t, c.orq, "c-team", map[string]any{"chamar": "conferencia", "recado": "olhe o rodapé"}, "A3 claude/opus/max")
	if strings.Contains(txt, regrasDoTime) {
		t.Fatal(txt)
	}
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Conferência"}, "já foi chamado e está com o A3")
	td = regOk(e.timeDe(m))(t)
	a3 := c.ate(c.r.WS, td.Tasks["Conferência"], "vivo")
	plTem(t, c.minhaTask(a3), "## Objetivo\nConferir tudo.", "> olhe o rodapé", "- Textos (feita): `"+filepath.Join(c.projeto, ".compasso", "dev", "missoes", "M1", "tasks", td.Tasks["Textos"], "entrega-1.md"), "- Layout (feita): ", membroSoLe)
	if s := deve(t, c.orq, "c-status", nil, "M1"); strings.Contains(s, "falta chamar") {
		t.Fatal(s)
	}

	// quem já entregou refaz com recado, na mesma task
	c.encerrar(c.r.WS, a1.ID)
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Textos"}, "Para ele refazer, chame com recado")
	deve(t, c.orq, "c-team", map[string]any{"chamar": "Textos", "recado": "faltou o rodapé"}, "A4 claude/sonnet/high")
	c.ate(c.r.WS, td.Tasks["Textos"], "vivo")
	if s := doTime(t, e); !strings.HasSuffix(s, "A3 Conferência claude/opus/max, A4 Textos claude/sonnet/high") || len(c.jev.recebidos()) != 0 {
		t.Fatal(s, len(c.jev.recebidos()))
	}
	// só o time.json do começo ao fim: gravar as tasks não cria versões
	if s := nomesNoDisco(t, e.dirMissao(m)); strings.Contains(s, "time-1.json") {
		t.Fatal(s)
	}
}

// O que impede um membro é visto antes: nenhuma task, nenhum ajudante, nenhum time.json.
func TestTimeErroNaoCriaNada(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	e := c.reg(c.r.WS)
	nada := func() {
		t.Helper()
		if ts, as := regOk(e.reg.Tasks(0))(t), regOk(e.reg.Agentes(0))(t); len(ts) != 0 || len(as) != 1 || existe(e.arqTime(regOk(e.reg.Missoes())(t)[0])) {
			t.Fatal("nasceu algo:", len(ts), len(as))
		}
	}
	for i, x := range []struct {
		muda func(*MembroTime)
		quer string
	}{
		{func(m *MembroTime) { m.Skills = []string{"sumiu"} }, "a skill sumiu não está nesta máquina"},
		{func(m *MembroTime) { m.MCPs = []string{"nao-ha"} }, `não há MCP "nao-ha"`},
		{func(m *MembroTime) { m.CLI = "codex" }, "Os ajudantes em Codex estão desligados no compasso"},
	} {
		tp := timeSite()
		tp.Nome = fmt.Sprint("Site ", i)
		x.muda(&tp.Membros[2]) // o 3º, e ele ainda entra depois
		salvarTime(t, c.n, tp)
		recusa(t, c.orq, "c-team", map[string]any{"time": tp.Nome, "pedido": "x"}, "nada foi aberto: Conferência não pode abrir: ")
		recusa(t, c.orq, "c-team", map[string]any{"time": tp.Nome, "pedido": "x"}, x.quer)
		nada()
		if i == 2 { // sem ele, só desta vez
			recusa(t, c.orq, "c-team", map[string]any{"time": tp.Nome, "pedido": "x", "sem": []string{"Outro"}}, `sem: o time não tem "Outro"`)
			recusa(t, c.orq, "c-team", map[string]any{"time": tp.Nome, "pedido": "x", "sem": []string{"Textos", "Layout"}}, "não sobrou ninguém que entre já")
			nada()
			if txt := deve(t, c.orq, "c-team", map[string]any{"time": tp.Nome, "pedido": "x", "sem": []string{"conferência"}}, "aberto nesta missão"); strings.Contains(txt, "Conferência") {
				t.Fatal(txt)
			}
		}
	}
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Conferência"}, "Tem: Textos, Layout")
	escrever(t, c.n.pastaTimes("ruim.json"), "{")
	recusa(t, c.orq, "c-team", map[string]any{"time": "Ruim", "pedido": "x"}, "não pode ser usado: não é um time que se leia")
	deve(t, c.orq, "c-team", nil, "- ruim: com erro, não dá para usar")
}

// Um membro que não abre não derruba os outros, e é chamado de novo na mesma task.
func TestTimeMembroQueNaoAbre(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	salvarTime(t, c.n, timeSite())
	e := c.reg(c.r.WS)
	m := regOk(e.reg.Missoes())(t)[0]
	c.preso = make(chan struct{}) // o abridor segura os dois, e o primeiro é recusado
	c.mu.Lock()
	c.recusa = os.ErrPermission
	c.mu.Unlock()
	abrirSite(t, c.orq, "aberto nesta missão")
	td := regOk(e.timeDe(m))(t)
	close(c.preso)
	for _, nome := range []string{"Textos", "Layout"} {
		c.ate(c.r.WS, td.Tasks[nome], "falhou")
	}
	c.mu.Lock()
	c.recusa = nil
	c.mu.Unlock()
	deve(t, c.orq, "c-team", map[string]any{"chamar": "Layout"}, "| Layout\n")
	if a := c.ate(c.r.WS, td.Tasks["Layout"], "vivo"); a.Codigo() != "A3" {
		t.Fatal(a.Codigo())
	}
	if n := len(regOk(e.reg.Tasks(0))(t)); n != 2 {
		t.Fatal("task nova:", n)
	}
	// uma pasta no lugar do task.md: a delegação de um falha na hora, e o outro abre
	x := timeSite()
	x.Membros = x.Membros[:2]
	td = &timeDaMissao{TimePronto: x, Pedido: "x", Tasks: map[string]string{}}
	ts := []RegTask{regOk(e.reg.CriarTask(m.ID, c.r.Agente, "um"))(t), regOk(e.reg.CriarTask(m.ID, c.r.Agente, "dois"))(t)}
	td.Tasks["Textos"], td.Tasks["Layout"] = ts[0].Codigo, ts[1].Codigo
	if err := os.MkdirAll(filepath.Join(e.dirTask(m, ts[0]), "task.md"), 0o755); err != nil {
		t.Fatal(err)
	}
	ch := chamador{e, regOk(e.reg.Agente(c.r.Agente))(t), m}
	var notas []string
	for _, x := range td.Membros {
		notas = append(notas, c.n.abrirMembro(ch, td, x, nil, "")...)
	}
	if !strings.HasPrefix(notas[0], "Textos não abriu: ") || !strings.Contains(notas[0], `c-team(chamar: "Textos")`) {
		t.Fatalf("%q", notas)
	}
	c.ate(c.r.WS, ts[1].Codigo, "vivo")
}

// Quem entra depois espera quem ainda mexe no lugar dele; e o segundo time, os do primeiro entregarem.
func TestTimeMesmoLugarESegundoTime(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	x := timeSite()
	x.Membros[2].Nome, x.Membros[2].Muda = "Páginas", []string{"site"}
	salvarTime(t, c.n, x)
	outro := timeSite()
	outro.Nome = "Outro"
	salvarTime(t, c.n, outro)
	e := c.reg(c.r.WS)
	m := regOk(e.reg.Missoes())(t)[0]
	abrirSite(t, c.orq, "aberto")
	td := regOk(e.timeDe(m))(t)
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Páginas"}, "Ainda não: Páginas mexe em site, onde Textos (A1) ainda trabalha")
	recusa(t, c.orq, "c-team", map[string]any{"time": "Outro", "pedido": "y"}, "Outro time só quando todos entregarem")
	for _, nome := range []string{"Textos", "Layout"} {
		a := c.ate(c.r.WS, td.Tasks[nome], "vivo")
		deve(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
	}
	deve(t, c.orq, "c-team", map[string]any{"chamar": "Páginas"}, "| Páginas\n")
	a := c.ate(c.r.WS, regOk(e.timeDe(m))(t).Tasks["Páginas"], "vivo")
	deve(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "blocked", "resumo": "falta"}, "Entregue")
	deve(t, c.orq, "c-team", map[string]any{"time": "Outro", "pedido": "y"}, `Time "Outro" aberto`)
	if velho := conteudo(t, filepath.Join(e.dirMissao(m), "time-1.json")); !strings.Contains(velho, `"nome": "Criar um site"`) || !strings.Contains(velho, `"Páginas": "`) {
		t.Fatal(velho)
	}
}

// Computador apertado: um abre, e os outros esperam na ordem do time.
func TestTimeNaFila(t *testing.T) {
	c := novaCenaFila(t, "wt")
	x := timeSite()
	x.Membros[2].Depois = false
	salvarTime(t, c.n, x)
	c.medida(5, 100)
	plTem(t, abrirSite(t, c.orq, "aberto"), "A2 claude/haiku/low na fila há 0 s (1º) | Layout\n", "A3 claude/opus/max na fila há 0 s (2º) | Conferência\n", "fila de ajudantes: processador em 100%")
	c.quer("A2 1 memoria, A3 2 memoria")
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Layout"}, "está com o A2")
	td := regOk(c.reg(c.r.WS).timeDe(regOk(c.reg(c.r.WS).reg.Missoes())(t)[0]))(t)
	c.entregar(c.ate(c.r.WS, td.Tasks["Textos"], "vivo"))
	c.medida(120, 10)
	c.conferirFila()
	c.ate(c.r.WS, td.Tasks["Layout"], "vivo")
	c.ate(c.r.WS, td.Tasks["Conferência"], "vivo")
	if s := doTime(t, c.reg(c.r.WS)); s != "A1 Textos claude/sonnet/high, A2 Layout claude/haiku/low, A3 Conferência claude/opus/max" {
		t.Fatal(s)
	}
}

// Claude no teto, com a troca para o Codex ligada e o padrão da tabela marcado: o membro em Claude espera a volta, sem trocar de IA, e
// o do Codex abre.
func TestTimeNoTeto(t *testing.T) {
	c := novaCenaTeto(t)
	c.config(`{"ajudante_codex":true,"ajudante_codex_no_teto":true}`)
	tab := c.n.tabela("")
	tab.Padrao.NoTeto = &NoTeto{"gpt-9", "ultra"}
	grava(t, c.n, tab)
	x := timeSite()
	x.Membros[1].CLI, x.Membros[1].Modelo, x.Membros[1].Effort = "codex", "gpt-9", "low"
	salvarTime(t, c.n, x)
	c.usou(92, 2*time.Hour)
	txt := abrirSite(t, c.orq, noTeto92)
	if strings.Contains(txt, "Foi para o Codex") || strings.Contains(txt, "O dono marcou") {
		t.Fatal(txt)
	}
	if s := c.abre("A2"); s != "codex/gpt-9/low" {
		t.Fatal(s)
	}
	c.conferirFila()
	c.quer("A1 1 limite")
	c.andar(2 * time.Hour)
	c.conferirFila()
	if s := c.abre("A1"); s != "claude/sonnet/high" {
		t.Fatal(s)
	}
	doTime(t, c.reg(c.r.WS))
}

// O Codex que recusa (aqui, por créditos pagos) é visto antes de qualquer membro abrir.
func TestTimeCodexQueNaoPode(t *testing.T) {
	c := novaCenaTeto(t)
	c.config(`{"ajudante_codex":true}`)
	credito := codexBom
	credito.Limite = strings.Replace(limiteSemPago, "false", "true", 1)
	c.codex(credito)
	x := timeSite()
	x.Membros[1].CLI, x.Membros[1].Modelo, x.Membros[1].Effort = "codex", "gpt-9", "low"
	salvarTime(t, c.n, x)
	recusa(t, c.orq, "c-team", map[string]any{"time": x.Nome, "pedido": "x"}, "Layout não pode abrir: o ajudante em Codex não abre: a conta do ChatGPT tem créditos pagos")
	if ts := regOk(c.reg(c.r.WS).reg.Tasks(0))(t); len(ts) != 0 {
		t.Fatal(len(ts))
	}
}

// As instruções de quem abre a missão falam dos times só se há algum, e do time dela só se ela tem um.
func TestTimeNasInstrucoes(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	md := func(r respostaOrq) string { return conteudo(t, filepath.Join(r.Dir, "prompt.md")) }
	if s := md(c.r); strings.Contains(s, "## Times") || strings.Contains(s, "## Time desta") {
		t.Fatal(s)
	}
	salvarTime(t, c.n, timeSite())
	abrirSite(t, c.orq, "aberto")
	c.encerrar(c.r.WS, c.r.Agente)
	r, _ := c.bancada.orq(pedidoOrq{DoZero: true})
	plTem(t, md(r), "\n## Time desta missão: Criar um site\n- ", `- Conferência: entra depois, com c-team(chamar: "Conferência")`, regrasDoTime,
		"\n## Times (abrir, se o dono pedir: c-team(time, pedido))\n- Criar um site: Um site pequeno. · Textos, Layout; depois: Conferência\n")
	escrever(t, c.reg(r.WS).arqTime(regOk(c.reg(r.WS).reg.Missoes())(t)[0]), "{")
	recusa(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(r.Agente)), "c-team", map[string]any{"chamar": "Textos"}, "não consegui ler o time desta missão")
}
