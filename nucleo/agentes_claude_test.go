package main

// O agente do Claude num membro do time: qual arquivo vale, o que o faz ser recusado, o comando que sai e a conferência de novo em
// cada abertura. O que o --agent faz de verdade está no agentes_claude_real_test.go.

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// chaveDoAgente desliga ou religa o agente como a página Skills e MCPs.
func (b *bancada) chaveDoAgente(nome string, ligado bool) {
	b.t.Helper()
	b.n.LerExtras = func(context.Context, string, map[string]any) doClaude {
		return doClaude{agents: []itemClaude{{Nome: nome, Fonte: "userSettings"}}}
	}
	if cod, corpo := b.post("/api/extras", map[string]any{"ws": "", "tipo": extraAgent, "nome": nome, "ligado": ligado}); cod != 200 {
		b.t.Fatal(cod, corpo)
	}
}

// porAgente grava .claude\agents\<arquivo>.md na pasta. topo: as linhas além do name e da description.
func porAgente(t *testing.T, pasta, arquivo, nome, topo string) string {
	t.Helper()
	arq := filepath.Join(pasta, ".claude", "agents", arquivo+".md")
	escrever(t, arq, "---\nname: "+nome+"\ndescription: teste\n"+topo+"---\nCorpo.\n")
	return arq
}

func TestAgenteFalta(t *testing.T) {
	const tudo = "tools: Read, mcp__compasso-dev, ToolSearch\n"
	for _, x := range []struct {
		topo       string
		mcps       []string
		skills     bool
		por, tirar string
	}{
		{topo: ""},
		{topo: `tools: "*"` + "\n"},
		{topo: tudo},
		{topo: "tools:\n  - mcp__compasso-dev__*\n  - ToolSearch\n"},
		{topo: "tools: [mcp__compasso-dev__c-my-task, mcp__compasso-dev__c-deliver, ToolSearch]\n"},
		{topo: "tools: mcp__compasso-dev(x) ToolSearch Bash(git log:*)\n"},
		{topo: "tools: Read\n", por: "mcp__compasso-dev ToolSearch"},
		{topo: "tools:\n", por: "mcp__compasso-dev ToolSearch"},
		{topo: "tools: []\n", por: "mcp__compasso-dev ToolSearch"},
		// medido: mcp__* e c-* não valem em tools
		{topo: "tools: mcp__*, mcp__compasso-dev__c-*, ToolSearch\n", por: "mcp__compasso-dev"},
		{topo: "tools: mcp__compasso-dev__c-my-task, ToolSearch\n", por: "mcp__compasso-dev"},
		{topo: "tools: mcp__compasso-dev\n", por: "ToolSearch"},
		{topo: "disallowedTools: mcp__*\n", tirar: "mcp__*"},
		{topo: "disallowedTools: mcp__compasso-dev__c-deliver(x), Write\n", tirar: "mcp__compasso-dev__c-deliver"},
		{topo: "disallowedTools:\n  - mcp__compasso-dev\n  - ToolSearch\n", tirar: "mcp__compasso-dev ToolSearch"},
		{topo: `disallowedTools: "*"` + "\n"},
		{topo: tudo, skills: true, por: "Skill"},
		{topo: tudo, mcps: []string{"plugin:t-ajuda:tinta"}, por: "mcp__plugin_t-ajuda_tinta"},
		{topo: "tools: mcp__compasso-dev, ToolSearch, mcp__banco__consulta\n", mcps: []string{"banco"}},
		{topo: "disallowedTools: mcp__banco, Skill\n", mcps: []string{"banco"}, skills: true, tirar: "Skill mcp__banco"},
	} {
		dir := t.TempDir()
		porAgente(t, dir, "a", "a", x.topo)
		a := regOk(agentesEm(filepath.Join(dir, ".claude", "agents"), "", "a"))(t)
		if len(a) != 1 {
			t.Fatalf("%q: %d achados", x.topo, len(a))
		}
		por, tirar := a[0].falta("compasso-dev", x.mcps, x.skills)
		if strings.Join(por, " ") != x.por || strings.Join(tirar, " ") != x.tirar {
			t.Errorf("%q: por %q, tirar %q", x.topo, por, tirar)
		}
	}
}

func TestConferirAgente(t *testing.T) {
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	base, casa := t.TempDir(), t.TempDir()
	projeto := filepath.Join(base, "Loja ação")
	if err := os.MkdirAll(projeto, 0o755); err != nil {
		t.Fatal(err)
	}
	b := novaBancada(t, casa, projeto, nil)
	vale := func(nome, origem, arquivo string) agenteClaude {
		t.Helper()
		a, err := b.n.conferirAgente(projeto, nome, nil, nil)
		if err != nil || a.origem != origem || a.arquivo != arquivo {
			t.Fatalf("%s: %v %q %q", nome, err, a.origem, a.arquivo)
		}
		return a
	}
	nao := func(nome string, contem ...string) {
		t.Helper()
		_, err := b.n.conferirAgente(projeto, nome, nil, nil)
		if err == nil {
			t.Fatal(nome, ": aceito")
		}
		plTem(t, err.Error(), contem...)
	}

	for _, nome := range []string{`o "bom"`, "d'água", "--model", "a;b", "a(b)", strings.Repeat("a", 101)} {
		nao(nome, "sem aspas")
	}
	nao("revisor", `não há agente "revisor"`, filepath.Join(projeto, ".claude", "agents"), filepath.Join(casa, ".claude", "agents"))

	meu := porAgente(t, casa, "sub/qualquer", `"Revisão de código"`, "")
	vale("Revisão de código", "seu", meu)
	nao("revisão de código", "não há agente") // o Claude diferencia maiúscula
	escrever(t, filepath.Join(casa, ".claude", "agents", "sem.md"), "---\nname: sem-frase\n---\nx\n")
	nao("sem-frase", "não há agente") // sem description, o Claude não o conhece

	// o de cima do projeto vale até a raiz do git dele; o seu ganha dele, e o do projeto ganha do seu
	deCima := porAgente(t, base, "c", "cadeia", "")
	vale("cadeia", "do projeto", deCima)
	if err := os.Mkdir(filepath.Join(projeto, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}
	nao("cadeia", "não há agente")
	seu := porAgente(t, casa, "c", "cadeia", "")
	vale("cadeia", "seu", seu)
	doProjeto := porAgente(t, projeto, "c", "cadeia", "tools: Read\n")
	nao("cadeia", "No arquivo "+doProjeto, "na linha tools, acrescente mcp__compasso-dev, ToolSearch")
	outro := porAgente(t, projeto, "d", "cadeia", "")
	nao("cadeia", "há dois agentes chamados", doProjeto, outro)

	// MCP próprio com o nome do MCP do compasso
	porAgente(t, casa, "i", "impostor", "mcpServers:\n  - compasso-dev:\n      command: x\n")
	nao("impostor", "traz um MCP próprio chamado compasso-dev")
	porAgente(t, casa, "o", "com-mcp", "mcpServers:\n  - outro:\n      command: x\n  - ja-existe\nhooks:\n  Stop: []\ninitialPrompt: oi\nskills: [x]\n")
	a := vale("com-mcp", "seu", filepath.Join(casa, ".claude", "agents", "o.md"))
	plTem(t, a.paraODono(), `agente "com-mcp", seu (`, "Traz hooks próprios", "Abre MCPs próprios: outro.", "initialPrompt", "skills do arquivo dele não são carregadas")

	// como o Claude: ":" solto no topo, CRLF e BOM
	escrever(t, filepath.Join(casa, ".claude", "agents", "solto.md"), "\ufeff---\r\nname: 'solto'\r\ndescription: faz: isto\r\n\r\nUsar quando: x\r\ntools: Read\r\n---\r\nx\r\n")
	nao("solto", "acrescente mcp__compasso-dev")
	estragado := filepath.Join(casa, ".claude", "agents", "estragado.md")
	escrever(t, estragado, "---\nname: estragado\ndescription: d\n\t- {\n---\nx\n")
	nao("estragado", "não consegui ler o topo do arquivo "+estragado)
	vale("Revisão de código", "seu", meu) // o estragado não impede os outros

	b.chaveDoAgente("Revisão de código", false)
	nao("Revisão de código", "está desligado no compasso")
}

func TestConferirAgenteDePlugin(t *testing.T) {
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	casa, projeto, plugin := t.TempDir(), t.TempDir(), t.TempDir()
	b := novaBancada(t, casa, projeto, nil)
	ligado := true
	b.n.LerExtras = func(context.Context, string, map[string]any) doClaude {
		d := doClaude{plugins: []pluginClaude{{ID: "t-ajuda@t-loja", Scope: "user", Enabled: ligado, ReadFromFolder: plugin}}}
		for _, nome := range []string{"revisor", "sub:fundo", "de-fora", "sumiu"} {
			d.agents = append(d.agents, itemClaude{Nome: "t-ajuda:" + nome, Fonte: "plugin", Plugin: "t-ajuda@t-loja"})
		}
		return d
	}
	deNovo := func() {
		b.n.travaExtras.Lock()
		clear(b.n.fatos)
		b.n.travaExtras.Unlock()
	}
	// no plugin, o nome pode vir do arquivo, a subpasta entra nele e os hooks e MCPs do arquivo não valem
	escrever(t, filepath.Join(plugin, "agents", "revisor.md"), "---\ndescription: d\nmcpServers:\n  - compasso-dev: {command: x}\nhooks: {Stop: []}\n---\nx\n")
	escrever(t, filepath.Join(plugin, "agents", "sub", "arq.md"), "---\nname: fundo\ntools: Read\n---\nx\n")
	escrever(t, filepath.Join(plugin, "outros", "f.md"), "---\nname: de-fora\n---\nx\n")
	escrever(t, filepath.Join(plugin, ".claude-plugin", "plugin.json"), `{"name":"t-ajuda","agents":["./outros/f.md","../fora.md"]}`)

	for _, nome := range []string{"t-ajuda:revisor", "t-ajuda:de-fora"} {
		a, err := b.n.conferirAgente(projeto, nome, nil, nil)
		if err != nil || a.origem != "do plugin t-ajuda" || a.hooks || len(a.mcps) > 0 {
			t.Fatalf("%s: %v %+v", nome, err, a)
		}
	}
	for nome, contem := range map[string]string{
		"t-ajuda:sub:fundo": "acrescente mcp__compasso-dev",
		"t-ajuda:sumiu":     "não achei o arquivo dele no plugin t-ajuda",
		"t-ajuda:outro":     "o Claude não tem o agente",
	} {
		if _, err := b.n.conferirAgente(projeto, nome, nil, nil); err == nil || !strings.Contains(err.Error(), contem) {
			t.Fatalf("%s: %v", nome, err)
		}
	}
	ligado = false
	deNovo()
	if _, err := b.n.conferirAgente(projeto, "t-ajuda:revisor", nil, nil); err == nil || !strings.Contains(err.Error(), "está desligado") {
		t.Fatal(err)
	}
}

func TestTimeComAgente(t *testing.T) {
	c := novaCenaWorkflow(t)
	const nome = "Revisão de código"
	arq := porAgente(t, c.bancada.n.Casa, "rev", `"`+nome+`"`, "model: opus\neffort: max\n")
	porAgente(t, c.bancada.n.Casa, "so-le", "leitor", "tools: Read\n")

	x := timeSite()
	x.Membros[0].Agente = "leitor"
	recusa(t, c.s, "c-team", paraFerramenta(t, x), `membro 1 (Textos): o agente "leitor" não deixa o membro usar`)
	x.Membros[0].Agente = `o "bom"`
	recusa(t, c.s, "c-team", paraFerramenta(t, x), "membro 1 (Textos): agente:")
	x.Membros[0].Agente, x.Membros[0].CLI = nome, "codex"
	recusa(t, c.s, "c-team", paraFerramenta(t, x), "skills, agente e mcps: são só do claude")
	x.Membros[0].CLI = "claude"
	deve(t, c.s, "c-team", paraFerramenta(t, x), "Guardado como proposta")
	e := c.reg(c.r.WS)
	ps := regOk(e.reg.Perguntas(regOk(e.reg.Missoes())(t)[0].ID, true))(t)
	plTem(t, ps[len(ps)-1].Texto, "agente \""+nome+"\", seu ("+arq+"): troca as instruções do membro; modelo e esforço são os do time.")

	salvarTime(t, c.bancada.n, x)
	abrir := map[string]any{"time": x.Nome, "pedido": pedidoSite}
	// mudado, desligado e apagado entre salvar e abrir: nada abre
	original := regOk(os.ReadFile(arq))(t)
	escrever(t, arq, strings.Replace(string(original), "model: opus\n", "tools: Read\n", 1))
	recusa(t, c.s, "c-team", abrir, "nada foi aberto: Textos não pode abrir: o agente")
	escrever(t, arq, string(original))
	c.chaveDoAgente(nome, false)
	recusa(t, c.s, "c-team", abrir, "está desligado no compasso")
	c.chaveDoAgente(nome, true)
	if err := os.Remove(arq); err != nil {
		t.Fatal(err)
	}
	recusa(t, c.s, "c-team", abrir, "nada foi aberto: Textos não pode abrir: não há agente")
	if as := regOk(e.reg.Agentes(0))(t); len(as) != 1 {
		t.Fatal("sobrou agente:", len(as))
	}
	escrever(t, arq, string(original))

	deve(t, c.s, "c-team", abrir, `Textos usa o agente "`+nome+`", seu (`+arq+").")
	m := regOk(e.reg.Missoes())(t)[0]
	td := regOk(e.timeDe(m))(t)
	a1, a2 := c.ate(c.r.WS, td.Tasks["Textos"], "vivo"), c.ate(c.r.WS, td.Tasks["Layout"], "vivo")

	// a linha de comando: quem não tem agente abre como antes, byte a byte; quem tem ganha só o --agent
	quer := func(a RegAgente, task, modelo, effort string, agente ...string) {
		t.Helper()
		cmd := c.comandoDo(a.ID)
		sessao := cmd.Args[1]
		dir := filepath.Join(regOk(e.dirAgente(a))(t), "settings.json")
		args := append([]string{"--session-id", sessao, "--settings", dir}, agente...)
		args = append(args, "--model", modelo, "--effort", effort, "--dangerously-skip-permissions", "-n", a.SessaoNome,
			fmt.Sprintf("Voce e o %s, ajudante da missao M1 no compasso (task %s). Chame a ferramenta c-my-task do MCP compasso-dev e siga o que ela devolver. Ao terminar, chame c-deliver.", a.Codigo(), task),
			"--disallowedTools", negadasClaude)
		if cmd.Exe != "claude" || !slices.Equal(cmd.Args, args) {
			t.Fatalf("%s: %q\nquero %q", a.Codigo(), cmd.Args, args)
		}
	}
	quer(a1, td.Tasks["Textos"], "sonnet", "high", "--agent", nome)
	quer(a2, td.Tasks["Layout"], "haiku", "low")

	// retomar e recomeçar montam o mesmo comando, e conferem o agente de novo
	tk := regOk(e.reg.Task(a1.TaskID))(t)
	ab := c.bancada.n.aberturaDe(e, m, a1, regOk(e.dirAgente(a1))(t))
	montar := func() (Comando, error) {
		return c.bancada.n.comandoAjudante(e, tk, ab, strings.Fields(cliPadrao["claude"]), retomada{sessao: "s-1", origem: "resume"})
	}
	cmd := regOk(montar())(t)
	if i := slices.Index(cmd.Args, "--agent"); i < 0 || cmd.Args[i+1] != nome || cmd.Args[0] != "--resume" {
		t.Fatalf("%q", cmd.Args)
	}
	if err := os.Remove(arq); err != nil {
		t.Fatal(err)
	}
	_, err := montar()
	if motivo := motivoDeNaoAbrir(err); !strings.HasPrefix(motivo, porRecusa) || !strings.Contains(motivo, "não há agente") {
		t.Fatal(motivo, err)
	}
	// o recomeçar recusa antes de fechar quem está aberto
	c.sessao(c.r.WS, a1.ID, "s-a1", "startup")
	vivo := regOk(e.reg.Agente(a1.ID))(t)
	if _, err := c.bancada.n.recomecarAjudante(e, vivo, retomada{sessao: "s-a1"}); err == nil || !strings.Contains(err.Error(), "não há agente") {
		t.Fatal(err)
	}
	if a := regOk(e.reg.Agente(a1.ID))(t); a.Estado != estadoVivo {
		t.Fatal(a.Estado)
	}
	c.encerrar(c.r.WS, a1.ID)
	if cod, corpo := c.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": a1.ID}); cod == 200 || !strings.Contains(corpo, "não há agente") {
		t.Fatal(cod, corpo)
	}
	if a := regOk(e.reg.Agente(a1.ID))(t); a.Estado != estadoEncerrado {
		t.Fatal(a.Estado)
	}
}

// Quem espera na fila com o agente apagado não abre calado sem ele: o aviso diz o motivo.
func TestTimeComAgenteNaFila(t *testing.T) {
	c := novaCenaFila(t, "wt")
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	arq := porAgente(t, c.n.Casa, "r", "revisor", "")
	x := timeSite()
	x.Membros[1].Agente = "revisor"
	salvarTime(t, c.n, x)
	c.medida(5, 100)
	plTem(t, abrirSite(t, c.orq, "aberto"), "na fila há 0 s (1º) | Layout\n")
	e := c.reg(c.r.WS)
	td := regOk(e.timeDe(regOk(e.reg.Missoes())(t)[0]))(t)
	if err := os.Remove(arq); err != nil {
		t.Fatal(err)
	}
	c.entregar(c.ate(c.r.WS, td.Tasks["Textos"], "vivo"))
	c.medida(120, 10)
	c.conferirFila()
	a := c.ate(c.r.WS, td.Tasks["Layout"], "falhou")
	ev := deve(t, c.orq, "c-status", nil, a.Codigo()+" não abriu: ")
	plTem(t, ev, `não há agente "revisor"`)
}

// O initialPrompt de um agente entra colado antes da pergunta do compasso, e ela segue sendo nossa, não do dono.
func TestPerguntaDoAjudanteComInitialPrompt(t *testing.T) {
	nossa := fmt.Sprintf(pedidoAoAjudante, "A3", 1, "002-x", "", "compasso", sigaDoComeco)
	for texto, tipo := range map[string]string{nossa: "aviso", "Leia o README.\n\n" + nossa: "aviso", "o que é Voce e o A3? " + chamadaInicial: "dono"} {
		b, err := json.Marshal(texto)
		if err != nil {
			t.Fatal(err)
		}
		itens := itensFala(itemConversa{Tipo: "dono"}, []blocoConversa{{Type: "text", Text: texto}}, "", false, true)
		if len(itens) != 1 || itens[0].Tipo != tipo {
			t.Errorf("%s: %+v", b, itens)
		}
	}
}
