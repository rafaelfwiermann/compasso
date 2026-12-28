package main

// O ajudante que trabalha numa cópia de trabalho (git worktree). O efeito no Claude Code de verdade (o cd que não vale para o
// comando seguinte, as regras de Edit, o --mcp-config) foi conferido à mão, com API de mentira.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func gitEm(t *testing.T, pasta string, args ...string) {
	t.Helper()
	c := exec.Command("git", append([]string{"-C", pasta, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"}, args...)...)
	if out, err := c.CombinedOutput(); err != nil {
		t.Fatalf("git %q: %v %s", args, err, out)
	}
}

// repositorio: um projeto git, com espaço e acento no nome, e uma cópia de trabalho dele dentro de .compasso.
func repositorio(t *testing.T) (projeto, copia string) {
	t.Helper()
	projeto = filepath.Join(t.TempDir(), "Loja ação")
	escrever(t, filepath.Join(projeto, "a.txt"), "a")
	escrever(t, filepath.Join(projeto, ".gitignore"), ".compasso/\n.mcp.json\n")
	gitEm(t, projeto, "init", "-q")
	gitEm(t, projeto, "add", "-A")
	gitEm(t, projeto, "commit", "-qm", "x")
	return projeto, copiar(t, projeto, filepath.Join(projeto, ".compasso", "dev", "trabalho", "ramo"))
}

func copiar(t *testing.T, projeto, onde string) string {
	t.Helper()
	gitEm(t, projeto, "worktree", "add", "-q", "--detach", onde)
	return onde
}

func TestPastaPedida(t *testing.T) {
	projeto, copia := repositorio(t)
	fora := copiar(t, projeto, filepath.Join(t.TempDir(), "cópia fora"))
	outro, _ := repositorio(t)
	solta := t.TempDir()
	sub := filepath.Join(fora, "sub")
	repo := t.TempDir() // o repositório de onde o compasso roda
	for _, d := range []string{sub, filepath.Join(repo, "app", "src")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	escrever(t, filepath.Join(repo, "app", "package.json"), "{}")
	n := &Nucleo{Exe: filepath.Join(repo, "nucleo", "bin", "nucleo.exe")}
	for _, c := range []struct{ projeto, pedida, quero, erro string }{
		{projeto, "", "", ""},
		{projeto, "  ", "", ""},
		{projeto, projeto, "", ""},
		{projeto, strings.ToUpper(projeto) + `\`, "", ""},
		{projeto, copia, copia, ""},
		{projeto, filepath.ToSlash(copia) + "/", copia, ""},
		{projeto, fora, fora, ""},
		{projeto, sub, sub, ""},
		{projeto, `trabalho\ramo`, "", "mande o caminho completo"},
		{projeto, "/c/projeto", "", "mande o caminho completo"},
		{projeto, filepath.Join(projeto, "não há"), "", "não existe: crie a cópia"},
		{projeto, filepath.Join(projeto, "a.txt"), "", "é um arquivo"},
		{projeto, outro, "", "ela é de outro repositório"},
		{projeto, solta, "", "não é deste projeto"},
		{solta, projeto, "", "não é deste projeto"}, // projeto sem git: só o que está dentro dele
		{repo, filepath.Join(repo, "app"), "", "é de onde o compasso está rodando"},
		{repo, filepath.Join(repo, "app", "src"), "", "é de onde o compasso está rodando"},
	} {
		p, err := n.pastaPedida(c.projeto, c.pedida)
		if p != c.quero || (err == nil) != (c.erro == "") || err != nil && !strings.Contains(err.Error(), c.erro) {
			t.Errorf("%q: %q, %v; quero %q, %q", c.pedida, p, err, c.quero, c.erro)
		}
	}
}

func delegarEm(t *testing.T, orq *mcp.ClientSession, pasta string) (id, resposta string) {
	t.Helper()
	id = strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Contar linhas"}, "id: "))[1]
	args := delegacaoDe(id)
	args["pasta"] = pasta
	return id, deve(t, orq, "c-delegate", args, "para "+id)
}

// cenaCopia: um ajudante aberto no app, na cópia de trabalho.
type cenaCopia struct {
	*cenaQueda
	copia, dir string
	orq        *mcp.ClientSession
	abriu      *comandoJSON
}

func novaCenaCopia(t *testing.T, ajustar func(projeto string, n *Nucleo)) *cenaCopia {
	t.Helper()
	projeto, copia := repositorio(t)
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), projeto, func(n *Nucleo) {
		n.Depois = rel.depois
		if ajustar != nil {
			ajustar(projeto, n)
		}
	})
	b.semFila()
	c := &cenaCopia{cenaQueda: &cenaQueda{bancada: b, evento: b.app(), rel: rel}, copia: copia}
	c.r, c.orq = b.orq(pedidoOrq{Terminal: "app"})
	var resposta string
	c.task, resposta = delegarEm(t, c.orq, copia)
	if !strings.Contains(resposta, "\nEle trabalha em "+copia+".") {
		t.Fatal(resposta)
	}
	ev := c.evento("abrir")
	c.id, c.args, c.abriu = ev.Agente, ev.Comando.Args, ev.Comando
	c.dir = filepath.Join(projeto, ".compasso", "dev", "missoes", "M1", "tasks", c.task, "A1")
	c.abrir()
	return c
}

// naCopia: o comando abre lá, com o MCP do compasso à parte.
func (c *cenaCopia) naCopia(vez string, cmd *comandoJSON) {
	c.t.Helper()
	if cmd.Cwd != c.copia || !slices.Equal(cmd.Args[:2], []string{"--mcp-config", filepath.Join(c.dir, "compasso-mcp.json")}) {
		c.t.Fatalf("%s: %s %q", vez, cmd.Cwd, cmd.Args)
	}
}

func TestAjudanteAbreNaCopia(t *testing.T) {
	c := novaCenaCopia(t, nil)
	c.naCopia("abriu", c.abriu)

	// o MCP: o projeto é o de verdade, a chave é só o nome da variável, e com ele as ferramentas atendem
	var cfg struct {
		MCPServers map[string]struct {
			URL     string
			Headers map[string]string
		}
	}
	if err := lerJSON(filepath.Join(c.dir, "compasso-mcp.json"), &cfg); err != nil {
		t.Fatal(err)
	}
	s := cfg.MCPServers["compasso-dev"]
	if len(cfg.MCPServers) != 1 || s.URL != c.n.url()+"/mcp" || s.Headers[HeaderChave] != chaveNoMCP {
		t.Fatalf("%+v", cfg)
	}
	aj := conectarCom(t, c.srv.URL, headers{projeto: s.Headers[HeaderProjeto], ws: c.r.WS, agente: fmt.Sprint(c.id)})
	deve(t, aj, "c-my-task", nil, "- A sua pasta é "+c.copia+", e não a do projeto ("+c.projeto+").")
	deve(t, c.orq, "c-status", nil, " em "+c.copia+" | ")

	// Detalhes do terminal: só o ajudante que está fora traz a pasta
	as := c.arvore(c.r.WS).Missoes[0].Agentes
	if as[0].Pasta != "" || as[1].Pasta != c.copia {
		t.Fatalf("%+v", as)
	}
	// imagem colada: na missão, com o caminho completo
	var p struct{ Pasta string }
	if cod, corpo := c.pega(fmt.Sprintf("/api/prints?ws=%s&agente=%d", c.r.WS, c.id), &p); cod != 200 ||
		p.Pasta != filepath.Join(c.projeto, ".compasso", "dev", "missoes", "M1", "prints") {
		t.Fatal(cod, corpo)
	}
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	if migExiste(filepath.Join(c.copia, ".compasso")) || migExiste(filepath.Join(c.copia, ".mcp.json")) {
		t.Fatal("o compasso escreveu na cópia")
	}
}

// Linha de status, hooks, cobrança e aprovação do MCP: o settings.json é o mesmo de quem abre na pasta do projeto.
func TestSettingsNaCopiaEOMesmo(t *testing.T) {
	c := novaCenaCopia(t, nil)
	id := c.delegar(c.orq, "Na pasta do projeto")
	ev := c.evento("abrir")
	if ev.Comando.Cwd != c.projeto || slices.Contains(ev.Comando.Args, "--mcp-config") || slices.Contains(ev.Comando.Env, voltaParaCasa) {
		t.Fatalf("sem o campo, mudou: %+v", ev.Comando)
	}
	reQuem := regexp.MustCompile(`agente=\d+&ab=\w+|agente=\d+\\u0026ab=\w+`)
	ler := func(dir string) string {
		return reQuem.ReplaceAllString(conteudo(t, filepath.Join(dir, "settings.json")), "quem")
	}
	if na, no := ler(c.dir), ler(filepath.Join(c.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A2")); na != no {
		t.Fatalf("na cópia:\n%s\nno projeto:\n%s", na, no)
	}
}

// Recomeçar, abrir de novo quem caiu e reabrir: a mesma conversa, na mesma pasta.
func TestVoltaParaACopia(t *testing.T) {
	c := novaCenaCopia(t, nil)
	pid := c.cair("abrindo")
	c.evento("encerrado")
	if !c.relato(pid, false) {
		t.Fatal("não vai abrir de novo")
	}
	c.esperar()
	c.naCopia("caiu ao abrir", c.evento("abrir").Comando)
	c.abrir()

	// a conversa mora na pasta que o Claude dá à cópia; com o SessionStart perdido, é lá que o compasso a procura
	sessao := c.args[slices.Index(c.args, "--session-id")+1]
	arq := c.n.transcricaoPadrao(usoClaude, c.copia, sessao)
	escrever(t, arq, regUser("human", "na cópia")+"\n")
	c.n.copiar(c.reg(c.r.WS), c.agente())
	if ss, err := c.reg(c.r.WS).reg.Sessoes(c.id); err != nil || len(ss) != 1 || ss[0].Copia == "" {
		t.Fatal("não copiou a conversa:", ss, err)
	}
	hook := func(origem string) {
		t.Helper()
		if cod, corpo := c.post(fmt.Sprintf("/interno/sessao?ws=%s&agente=%d", c.r.WS, c.id),
			map[string]string{"hook_event_name": "SessionStart", "session_id": sessao, "transcript_path": arq, "source": origem}); cod != 204 {
			t.Fatal(cod, corpo)
		}
	}
	hook("startup")
	retoma := func(vez string, cmd *comandoJSON) {
		t.Helper()
		c.naCopia(vez, cmd)
		if i := slices.Index(cmd.Args, "--resume"); i < 0 || cmd.Args[i+1] != sessao {
			t.Fatalf("%s: %q", vez, cmd.Args)
		}
		c.abrir()
		hook("resume")
		var p paginaConversa
		if cod, corpo := c.pega(fmt.Sprintf("/api/conversa?ws=%s&agente=%d", c.r.WS, c.id), &p); cod != 200 || len(p.Itens) != 1 || p.Itens[0].Texto != "na cópia" {
			t.Fatal(vez, cod, corpo)
		}
	}

	recomecar := func() (int, string) {
		return c.post("/api/agente/recomecar", map[string]any{"ws": c.r.WS, "agente": c.id})
	}
	c.mu.Lock()
	velho := c.proc[c.id]
	c.mu.Unlock()
	if cod, corpo := recomecar(); cod != 200 {
		t.Fatal(cod, corpo)
	}
	_ = velho.Wait()
	retoma("recomeçou", c.evento("abrir").Comando)

	// sem a pasta, nada é fechado nem aberto, e a recusa diz qual é
	sumida := c.copia + "-x"
	esconder := func(de, para string) {
		t.Helper()
		if err := os.Rename(de, para); err != nil {
			t.Fatal(err)
		}
	}
	esconder(c.copia, sumida)
	if cod, corpo := recomecar(); cod != 409 || !strings.Contains(corpo, "não existe mais") || c.agente().Estado != "vivo" {
		t.Fatal(cod, corpo, c.agente().Estado)
	}
	c.encerrar(c.r.WS, c.id)
	reabrir := func() (int, string) {
		return c.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": c.id})
	}
	if cod, corpo := reabrir(); cod != 409 || !strings.Contains(corpo, "a pasta em que o A1 trabalha não existe mais") || c.agente().Estado != "encerrado" {
		t.Fatal(cod, corpo, c.agente().Estado)
	}
	esconder(sumida, c.copia)
	if cod, corpo := reabrir(); cod != 200 {
		t.Fatal(cod, corpo)
	}
	retoma("reabriu", c.evento("abrir").Comando)
	c.encerrar(c.r.WS, c.id)
	for range 2 { // lida do disco e, depois, da memória
		if as := c.arvore(c.r.WS).Missoes[0].Agentes; as[0].Pasta != "" || as[1].Pasta != c.copia {
			t.Fatalf("encerrado: %+v", as)
		}
	}

	// sem saber qual é a pasta, também não: na do projeto ele faria nela o que era para a cópia
	escrever(t, arqEscolha(c.dir), "{")
	if cod, corpo := reabrir(); cod != 409 || !strings.Contains(corpo, "não consegui ler em que pasta") {
		t.Fatal(cod, corpo)
	}
}

// c-continue: quem parou na cópia é acordado como qualquer outro.
func TestContinuarNaCopia(t *testing.T) {
	c := novaCenaCopia(t, nil)
	c.sessao(c.r.WS, c.id, "aj-1", "startup")
	p := cenaParado{b: c.bancada, r: c.r, orq: c.orq, id: c.task, a: c.agente(), rel: c.rel}
	p.hooks = hooksDe(c.bancada, filepath.Join(c.dir, "settings.json"))
	p.disparar("UserPromptSubmit", map[string]any{"prompt": chamadaInicial})
	p.disparar("Stop", fundo())
	levou := p.aguardar(p.rotaDoHook("Stop"))
	resposta := p.mandar(map[string]any{"id": c.task, "recado": "falta o teste"})
	txt := vem(t, levou)
	p.acordou(txt)
	if r := vem(t, resposta); r.erro || !strings.Contains(r.txt, "voltou a trabalhar") || !strings.Contains(txt, "falta o teste") {
		t.Fatalf("%+v %q", r, txt)
	}
}

// Na fila a pasta já está guardada: vale para o servidor seguinte. No Windows Terminal, vai no run.ps1.
func TestPastaPassaPelaFila(t *testing.T) {
	c := novaCenaFila(t, "wt")
	copia := filepath.Join(c.projeto, "copia")
	if err := os.Mkdir(copia, 0o755); err != nil {
		t.Fatal(err)
	}
	c.abrir("Primeira")
	c.passar(tempoRecente)
	c.medida(52, 91)
	id, txt := delegarEm(t, c.orq, copia)
	if !strings.Contains(txt, "na fila") || !strings.Contains(txt, "\nEle trabalha em "+copia+".") {
		t.Fatal(txt)
	}
	deve(t, c.orq, "c-status", nil, " em "+copia+" | ")
	c.reiniciar(t, func() {})
	c.medida(120, 10)
	c.conferirFila()
	a := c.ate(c.r.WS, id, "vivo")
	if cmd := c.comandoDo(a.ID); cmd.Cwd != copia {
		t.Fatal(cmd.Cwd)
	}
}

func TestPastaRecusadaNaoDelega(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
	args := delegacaoDe(id)
	args["pasta"] = filepath.Join(b.projeto, "não há")
	recusa(t, orq, "c-delegate", args, "não existe: crie a cópia de trabalho antes de delegar")
	if as := b.arvore(r.WS).Missoes[0]; len(as.Agentes) != 1 || as.Tasks[0].Estado != "preparada" {
		t.Fatalf("%+v", as)
	}
}

// O c-delegate fala dos arquivos que o Claude vai ler, os da cópia; no projeto liberado, do que a cópia não tem.
func TestCobrancaNaCopia(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	copia := t.TempDir()
	const chave = `{"env":{"ANTHROPIC_API_KEY":"` + segredo + `"}}`
	local := func(p string) string { return filepath.Join(p, ".claude", "settings.local.json") }
	diz := func(quer string) {
		t.Helper()
		if x := b.n.ignorados(b.projeto, copia, "claude"); (x == "") != (quer == "") || !strings.Contains(x, quer) || strings.Contains(x, segredo) {
			t.Fatalf("%q, quero %q", x, quer)
		}
	}
	escreverArq(t, local(b.projeto), chave)
	diz("")
	pasta, _ := json.Marshal(b.projeto)
	b.mudar(fmt.Sprintf(`{"arquivo_manda":{%s:true}}`, pasta))
	diz(`a pasta do ajudante não tem esse arquivo`)
	escreverArq(t, local(copia), chave)
	diz("")
	b.mudar(fmt.Sprintf(`{"arquivo_manda":{%s:false}}`, pasta))
	diz(`.claude\settings.local.json do projeto foi ignorado`)
}

// A memória e o MCP do compasso são dois --mcp-config, e a memória é a do projeto.
func TestMemoriaNaCopia(t *testing.T) {
	b := bancadaMemoria(t, nil)
	copia := filepath.Join(b.projeto, "cópia")
	if err := os.Mkdir(copia, 0o755); err != nil {
		t.Fatal(err)
	}
	r, orq := b.orq(pedidoOrq{})
	id, _ := delegarEm(t, orq, copia)
	aj := b.ate(r.WS, id, "vivo")
	dir := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1")
	cmd := b.comandoDo(aj.ID)
	if cmd.Cwd != copia || cmd.Args[1] != filepath.Join(dir, "memoria-mcp.json") || !slices.Equal(cmd.Args[4:6], []string{"--mcp-config", filepath.Join(dir, "compasso-mcp.json")}) ||
		!slices.Contains(cmd.Env, "AI_MEMORY_HOME="+filepath.Join(b.n.mem.dados, "projetos", "aplicacao-loja-dev")) {
		t.Fatalf("%+v", cmd)
	}
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(aj.ID)), "c-my-task", nil, `project="aplicacao-loja-dev"`)
}

// O projeto de onde o app roda: nenhum ajudante dele leva o cd de um comando ao seguinte nem apaga o que o app usa.
func TestTravaDoApp(t *testing.T) {
	c := novaCenaCopia(t, func(projeto string, n *Nucleo) {
		escrever(t, filepath.Join(projeto, "app", "package.json"), "{}")
		n.Exe = filepath.Join(projeto, "nucleo", "bin", "nucleo.exe")
	})
	id := c.delegar(c.orq, "Sem a cópia")
	naPasta := c.evento("abrir")
	if naPasta.Comando.Cwd != c.projeto {
		t.Fatal(naPasta.Comando.Cwd)
	}
	app := filepath.ToSlash(filepath.Join(c.projeto, "app"))
	regra := fmt.Sprintf("Edit(//%s%s/", strings.ToLower(app[:1]), app[2:])
	for dir, cmd := range map[string]*comandoJSON{c.dir: c.abriu, filepath.Join(filepath.Dir(filepath.Dir(c.dir)), id, "A2"): naPasta.Comando} {
		var s settingsLidos
		if err := lerJSON(filepath.Join(dir, "settings.json"), &s); err != nil {
			t.Fatal(err)
		}
		if !slices.Contains(cmd.Env, voltaParaCasa) || !slices.Contains(s.Permissions.Deny, regra+"node_modules)") || !slices.Contains(s.Permissions.Deny, regra+"dist)") {
			t.Errorf("%q %q", cmd.Env, s.Permissions.Deny)
		}
	}
	if b, err := os.ReadFile(filepath.Join(c.r.Dir, "settings.json")); err != nil || bytes.Contains(b, []byte("Edit(")) || slices.Contains(c.r.Comando.Env, voltaParaCasa) {
		t.Error("o orquestrador não é ajudante", err)
	}
}

// No projeto solto cada consulta abre e fecha o arquivo: a árvore não pode fazer consultas a mais por ajudante.
func TestArvoreSemConsultaPorAjudante(t *testing.T) {
	b := novaBancada(t, t.TempDir(), pastaNova(t, "loja"), nil)
	v := b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
	b.orqEm(b.projeto, 1)
	b.pede("fechar", pedidoProjeto{WS: v.WS}, 200, "")
	b.n.fila.Wait()
	e := b.reg(v.WS)
	b.n.fila.Wait()
	copia := filepath.Join(b.projeto, "copia")
	ajudante := func(i int) {
		t.Helper()
		cod := fmt.Sprintf("%03d-x", i)
		regOk(e.reg.db.Exec("INSERT INTO task (id, num, codigo, missao_id, pedido, estado, criada_em, atualizada_em) VALUES (?, ?, ?, 1, 'a', 'done', 't', 't')", i, i, cod))(t)
		regOk(e.reg.db.Exec("INSERT INTO agente (missao_id, papel, num, task_id, sessao_nome, terminal, estado, criado_em) VALUES (1, 'ajudante', ?, ?, ?, 'app', 'encerrado', 'c')", i, i, "a"+cod))(t)
		dir := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", cod, fmt.Sprintf("A%d", i))
		if err := gravarJSON(arqEscolha(dir), escolhaGuardada{Pasta: copia}); err != nil {
			t.Fatal(err)
		}
	}
	e.reg.Soltar()
	consultas := func(ajudantes int) int64 {
		t.Helper()
		antes := e.reg.db.Stats().MaxIdleClosed // solto, é uma conexão fechada por consulta
		a, err := b.n.arvore(e)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, x := range a.Missoes[0].Agentes {
			if x.Pasta == copia {
				n++
			}
		}
		if n != ajudantes {
			t.Fatalf("a árvore mostrou a pasta de %d de %d ajudantes", n, ajudantes)
		}
		return e.reg.db.Stats().MaxIdleClosed - antes
	}
	ajudante(1)
	um := consultas(1)
	for i := 2; i <= 10; i++ {
		ajudante(i)
	}
	if dez := consultas(10); um == 0 || dez != um {
		t.Fatalf("com 1 ajudante, %d consultas; com 10, %d", um, dez)
	}
}

// Caiu ao abrir e, na espera, a pasta sumiu: não manda o app abrir, e o motivo diz o que houve.
func TestAbrirDeNovoSemAPasta(t *testing.T) {
	c := novaCenaCopia(t, nil)
	pid := c.cair("abrindo")
	c.evento("encerrado")
	if !c.relato(pid, false) {
		t.Fatal("não vai abrir de novo")
	}
	if err := os.Rename(c.copia, c.copia+"-x"); err != nil {
		t.Fatal(err)
	}
	c.esperar()
	c.evento("falhou")
	c.confereTask(c.r.WS, c.task, "sem_entrega", "A1 não abriu: a pasta de trabalho dele não existe mais; crie a pasta de novo no mesmo lugar. Delegue de novo se ainda precisar")
}
