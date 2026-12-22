package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Layout: 1-4 empilham em cadeia (a última divide), 5-8 abrem a 2ª subcoluna de baixo para cima; fechar dá o espaço ao irmão.
func TestLayout(t *testing.T) {
	var raiz *no
	type passo struct {
		k   int
		dir string
	}
	want := []passo{{0, "V"}, {1, "H"}, {2, "H"}, {3, "H"}, {4, "V"}, {3, "V"}, {2, "V"}, {1, "V"}}
	for i, w := range want {
		k, dir, alvo := escolher(raiz)
		if k != w.k || dir != w.dir {
			t.Fatalf("worker %d: k=%d dir=%s, quero %v", i+1, k, dir, w)
		}
		raiz = inserir(raiz, alvo, string(rune('a'+i)), dir)
		if i == 2 {
			for _, f := range folhas(raiz) {
				if math.Abs(f.H-1.0/3) > 1e-9 {
					t.Fatalf("3 workers: alvo em terços: %+v", folhas(raiz))
				}
			}
		}
	}
	for _, f := range folhas(raiz) {
		if f.W != 0.5 || f.H != 0.25 {
			t.Fatalf("8 workers devem ficar 2x4 iguais: %+v", folhas(raiz))
		}
	}
	raiz = remover(raiz, "e") // 'e' dividia a linha de 'd': 'd' volta à largura toda
	fs := folhas(raiz)
	if len(fs) != 7 || fs[len(fs)-1].ID != "d" || fs[len(fs)-1].W != 1 {
		t.Fatalf("depois de fechar: %+v", fs)
	}
}

func TestPassos(t *testing.T) {
	H := func(a, b *no) *no { return &no{Dir: "H", A: a, B: b} }
	V := func(a, b *no) *no { return &no{Dir: "V", A: a, B: b} }
	f := func(id string) *no { return &no{ID: id} }
	casos := []struct {
		nome string
		raiz *no
		tam  map[string]Tam
		want string
	}{
		// 3 workers recém-abertos: 1/2, 1/4, 1/4 → a 1ª divisão sobe 3 toques (1/2 → 1/3), a 2ª já está certa
		{"3 abertos", H(f("a"), H(f("b"), f("c"))), map[string]Tam{"a": {20, 80}, "b": {10, 80}, "c": {10, 80}}, "[{1 up 3}]"},
		{"3 iguais", H(f("a"), H(f("b"), f("c"))), map[string]Tam{"a": {13, 80}, "b": {13, 80}, "c": {14, 80}}, "[]"},
		// fechou o 2º de 3 iguais: o 3º herdou o espaço → a divisão desce 3 toques (1/3 → 1/2)
		{"fechou 1", H(f("a"), f("c")), map[string]Tam{"a": {13, 80}, "c": {27, 80}}, "[{1 down 3}]"},
		// linha dividida desigual: o nó V se ajusta focando 'd'; a divisão H acima dela se alcança por 'd' também
		{"subcoluna", H(f("a"), H(f("b"), H(f("c"), V(f("d"), f("e"))))), map[string]Tam{"a": {10, 80}, "b": {10, 80}, "c": {10, 80}, "d": {10, 30}, "e": {10, 50}}, "[{4 right 3}]"},
		{"V no 1º filho", H(V(f("a"), f("b")), f("c")), map[string]Tam{"a": {10, 40}, "b": {10, 40}, "c": {30, 80}}, "[{1 down 5}]"},
	}
	for _, c := range casos {
		if got := fmt.Sprint(passos(c.raiz, c.tam)); got != c.want {
			t.Errorf("%s: %s, quero %s", c.nome, got, c.want)
		}
	}
}

// validarPS1: o arquivo tem de passar no parser do PowerShell (aspas e here-string).
func validarPS1(t *testing.T, arq string) {
	t.Helper()
	chk := `$e=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$e); if ($e) { $e | % Message; exit 1 }`
	if out, err := exec.Command("powershell.exe", "-NoProfile", "-Command", "& {"+chk+"} '"+q(arq)+"'").CombinedOutput(); err != nil {
		t.Fatalf("%s inválido: %v %s", arq, err, out)
	}
}

func TestPerfilWT(t *testing.T) {
	arqWT := filepath.Join(t.TempDir(), "settings.json")
	_ = os.WriteFile(arqWT, []byte(`{"profiles":{"list":[{"name":"PowerShell","guid":"{1}"}]},"initialCols":120}`), 0o644)
	if msg, err := perfilWT(arqWT); err != nil || !strings.Contains(msg, "criado") {
		t.Fatal(msg, err)
	}
	b, _ := os.ReadFile(arqWT)
	if !strings.Contains(string(b), `"closeOnExit": "always"`) || !strings.Contains(string(b), `"initialCols": 120`) {
		t.Fatal(string(b))
	}
	if msg, _ := perfilWT(arqWT); !strings.Contains(msg, "já existe") {
		t.Fatal(msg)
	}
	_ = os.WriteFile(arqWT, []byte("{ // comentário\n}"), 0o644)
	if _, err := perfilWT(arqWT); err == nil {
		t.Fatal("JSON com comentário não pode ser regravado")
	}
}

func TestDuploCliqueCancelarNaoAbreNada(t *testing.T) {
	antE, antA := escolherPasta, abrirJanela
	defer func() { escolherPasta, abrirJanela = antE, antA }()
	escolherPasta = func(string) (string, error) { return "", nil }
	abrirJanela = func([]string) error { t.Fatal("abriu janela ao cancelar"); return nil }
	if err := duploClique("nucleo.exe", 1); err != nil {
		t.Fatal(err)
	}
}

// ---------- servidor v2 ----------

func TestPartir(t *testing.T) {
	for linha, quer := range map[string][]string{
		cliPadrao["claude"]:                             {"claude", "--model", "{modelo}", "--effort", "{effort}", "--dangerously-skip-permissions", "-n", "worker-{id}", "{prompt}"},
		`& 'C:\Arquivos de Programas\claude.exe' -x ""`: {`C:\Arquivos de Programas\claude.exe`, "-x", ""},
	} {
		if got, err := partir(linha); err != nil || !slices.Equal(got, quer) {
			t.Errorf("%s: %q %v", linha, got, err)
		}
	}
	for _, ruim := range []string{"", "&", "claude 'x"} {
		if got, err := partir(ruim); err == nil {
			t.Errorf("%q deveria falhar: %q", ruim, got)
		}
	}
	if !ehClaude(`C:\bin\Claude.EXE`) || !ehClaude("claude") || ehClaude("codex") || ehClaude("claudex") {
		t.Error("ehClaude")
	}
	for _, r := range []string{"Bash(git push *)", "Bash(git commit)", "PowerShell(git push)", "PowerShell(git commit *)"} {
		if !strings.Contains(negadasClaude, r) {
			t.Errorf("sem %s", r)
		}
	}
}

// TestAncoraHelper não é teste: a âncora que, depois do olá, deixa um neto órfão (o processo do meio sai).
func TestAncoraHelper(t *testing.T) {
	arq := os.Getenv("ANCORA_ARQ")
	abrir := func(modo string) *exec.Cmd {
		c := exec.Command(os.Args[0], "-test.run=^TestAncoraHelper$")
		c.Env = append(os.Environ(), "ANCORA_HELPER="+modo)
		return c
	}
	switch os.Getenv("ANCORA_HELPER") {
	case "ancora":
		for fim := time.Now().Add(time.Minute); time.Now().Before(fim); time.Sleep(20 * time.Millisecond) {
			if _, err := os.Stat(arq + ".ja"); err == nil {
				_ = abrir("meio").Run()
				time.Sleep(time.Until(fim))
			}
		}
		os.Exit(0)
	case "meio":
		c := abrir("neto")
		if c.Start() == nil {
			_ = os.WriteFile(arq+".tmp", []byte(strconv.Itoa(c.Process.Pid)), 0o600)
			_ = os.Rename(arq+".tmp", arq)
		}
		if os.Getenv("ANCORA_FICA") != "" { // o do meio fica: é o filho vivo da âncora
			_ = os.WriteFile(arq+".filho", []byte(strconv.Itoa(os.Getpid())), 0o600)
			time.Sleep(time.Minute)
		}
		os.Exit(0)
	case "neto":
		time.Sleep(time.Minute)
		os.Exit(0)
	}
}

// bancada: um Nucleo atrás do httptest e o abridor falso, que abre processos de verdade (o próprio binário de teste).
type bancada struct {
	t       *testing.T
	n       *Nucleo
	srv     *httptest.Server
	projeto string
	demora  time.Duration // do abridor
	preso   chan struct{} // não nil: o abridor só segue quando fechar
	semOla  bool          // o abridor "abre" e o olá não chega
	recusa  error
	env     []string // do processo que ele abre

	mu   sync.Mutex
	abs  []Abertura
	cmds []Comando
	proc map[int64]*exec.Cmd
}

func novaBancada(t *testing.T, casa, projeto string, ajustar func(*Nucleo)) *bancada {
	t.Helper()
	b := &bancada{t: t, n: NovoNucleo(), projeto: projeto, proc: map[int64]*exec.Cmd{}}
	b.n.Casa, b.n.Exe, b.n.Abridor = casa, `C:\pasta x\nucleo.exe`, b
	b.n.Ociosa = time.Hour
	if ajustar != nil {
		ajustar(b.n)
	}
	b.srv = httptest.NewServer(b.n.Handler(""))
	if err := b.n.Iniciar(func() {}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		b.parar()
		b.mu.Lock()
		defer b.mu.Unlock()
		for _, c := range b.proc {
			_ = c.Process.Kill()
			_ = c.Wait()
		}
	})
	return b
}

// parar como o serve faz: os agentes seguem vivos.
func (b *bancada) parar() {
	b.n.Soltar()
	b.srv.CloseClientConnections()
	b.srv.Close()
	b.n.Parar("recarga")
}

func (b *bancada) processo(id int64) int {
	c := exec.Command(os.Args[0], "-test.run=^(TestProcHelper|TestAncoraHelper)$")
	c.Env = append(append(os.Environ(), "PROC_HELPER=dormir"), b.env...)
	if err := c.Start(); err != nil {
		b.t.Error(err)
		return 0
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.proc[id] = c
	return c.Process.Pid
}

func (b *bancada) matar(id int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	_ = b.proc[id].Process.Kill()
}

func (b *bancada) Abrir(c Comando, ab Abertura) error {
	time.Sleep(b.demora)
	if b.preso != nil {
		select {
		case <-b.preso:
		case <-time.After(30 * time.Second): // quem esperar o abridor acha a abertura já registrada
		}
	}
	b.mu.Lock()
	b.abs, b.cmds = append(b.abs, ab), append(b.cmds, c)
	recusa, semOla := b.recusa, b.semOla
	b.mu.Unlock()
	if recusa != nil || semOla {
		return recusa
	}
	if cod, corpo := b.ola(ab.WS, ab.Agente.ID, b.processo(ab.Agente.ID)); cod != 200 && b.n.ctx.Err() == nil {
		b.t.Errorf("olá de %s: %d %s", ab.Agente.SessaoNome, cod, corpo)
	}
	return nil
}

func (b *bancada) post(rota string, corpo any) (int, string) {
	j, _ := json.Marshal(corpo)
	r, err := http.Post(b.srv.URL+rota, "application/json", bytes.NewReader(j))
	if err != nil {
		return 0, err.Error()
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	return r.StatusCode, string(x)
}

func (b *bancada) ola(ws string, agente int64, pid int) (int, string) {
	return b.post("/interno/ola", map[string]any{"ws": ws, "agente": agente, "pid": pid})
}

// orq abre um orquestrador (com processo e olá) e a sessão MCP dele.
func (b *bancada) orq(p pedidoOrq) (respostaOrq, *mcp.ClientSession) {
	b.t.Helper()
	p.Projeto = b.projeto
	cod, corpo := b.post("/api/orquestrador", p)
	var r respostaOrq
	if err := json.Unmarshal([]byte(corpo), &r); cod != 200 || err != nil {
		b.t.Fatal("orquestrador:", cod, corpo)
	}
	if !slices.Contains(r.Comando.Args, "--dangerously-skip-permissions") {
		b.t.Fatalf("orquestrador sem bypass: %q", r.Comando.Args)
	}
	if cod, corpo := b.ola(r.WS, r.Agente, b.processo(r.Agente)); cod != 200 {
		b.t.Fatal("olá do orquestrador:", cod, corpo)
	}
	return r, conectar(b.t, b.srv.URL, b.projeto, fmt.Sprint(r.Agente))
}

// sessao faz o SessionStart do Claude Code e devolve o caminho da transcrição, gravada.
func (b *bancada) sessao(ws string, agente int64, id, source string) string {
	b.t.Helper()
	trans := filepath.Join(b.n.Casa, ".claude", "projects", "p", id+".jsonl")
	if _, err := os.Stat(trans); err != nil {
		escrever(b.t, trans, "conversa "+id+"\n")
	}
	if cod, corpo := b.post(fmt.Sprintf("/interno/sessao?ws=%s&agente=%d", ws, agente),
		map[string]string{"hook_event_name": "SessionStart", "session_id": id, "transcript_path": trans, "source": source}); cod != http.StatusNoContent {
		b.t.Fatal(cod, corpo)
	}
	return trans
}

func (b *bancada) espera(ws string, agente int64, estado string) RegAgente {
	b.t.Helper()
	var a RegAgente
	for fim := time.Now().Add(10 * time.Second); time.Now().Before(fim); time.Sleep(5 * time.Millisecond) {
		if a, _ = b.reg(ws).reg.Agente(agente); a.Estado == estado {
			return a
		}
	}
	b.t.Fatalf("%s está %q, quero %q", a.SessaoNome, a.Estado, estado)
	return a
}

// encerrar mata o processo e espera o registro e a cópia da transcrição.
func (b *bancada) encerrar(ws string, agente int64) {
	b.t.Helper()
	b.matar(agente)
	b.espera(ws, agente, "encerrado")
	for fim := time.Now().Add(5 * time.Second); time.Now().Before(fim); time.Sleep(5 * time.Millisecond) {
		s, err := b.reg(ws).reg.UltimaSessao(agente)
		if err != nil || s.Copia != "" {
			return
		}
	}
	b.t.Fatal("a transcrição não foi copiada")
}

func (b *bancada) arvore(ws string) (v arvore) {
	b.t.Helper()
	resp, err := http.Get(b.srv.URL + "/api/arvore?ws=" + ws)
	if err != nil {
		b.t.Fatal(err)
	}
	defer resp.Body.Close()
	if err := json.NewDecoder(resp.Body).Decode(&v); err != nil {
		b.t.Fatal(err)
	}
	return v
}

// app conecta no /api/eventos e devolve uma função que espera o próximo evento do tipo.
func (b *bancada) app() func(tipo string) eventoJSON {
	b.t.Helper()
	resp, err := http.Get(b.srv.URL + "/api/eventos")
	if err != nil {
		b.t.Fatal(err)
	}
	b.t.Cleanup(func() { resp.Body.Close() })
	evs := make(chan eventoJSON, 256)
	pronto := make(chan struct{})
	go func() {
		defer close(evs)
		linhas := bufio.NewScanner(resp.Body)
		linhas.Scan() // ": conectado"
		close(pronto)
		for linhas.Scan() {
			var ev eventoJSON
			if j, ok := strings.CutPrefix(linhas.Text(), "data: "); ok && json.Unmarshal([]byte(j), &ev) == nil {
				evs <- ev
			}
		}
	}()
	<-pronto
	return func(tipo string) eventoJSON {
		b.t.Helper()
		limite := time.After(10 * time.Second)
		for {
			select {
			case ev := <-evs:
				if ev.Tipo == tipo {
					return ev
				}
			case <-limite:
				b.t.Fatal("não chegou o evento", tipo)
			}
		}
	}
}

func (b *bancada) reg(ws string) *espaco {
	b.t.Helper()
	e, err := b.n.espacoID(ws)
	if err != nil {
		b.t.Fatal(err)
	}
	return e
}

// ate espera o último ajudante da task chegar ao estado.
func (b *bancada) ate(ws, codigo, estado string) RegAgente {
	b.t.Helper()
	e := b.reg(ws)
	var a RegAgente
	for fim := time.Now().Add(10 * time.Second); time.Now().Before(fim); time.Sleep(5 * time.Millisecond) {
		tk, err := e.reg.TaskPorCodigo(codigo)
		if err != nil {
			b.t.Fatal(err)
		}
		if a, err = e.reg.AjudanteDaTask(tk.ID); err == nil && a.Estado == estado {
			return a
		}
	}
	b.t.Fatalf("%s: ajudante %s está %q, quero %q", codigo, a.SessaoNome, a.Estado, estado)
	return a
}

func (b *bancada) delegar(orq *mcp.ClientSession, pedido string) string {
	b.t.Helper()
	txt := deve(b.t, orq, "c-prepare-task", map[string]any{"pedido": pedido}, "id: ")
	id := strings.Fields(txt)[1]
	deve(b.t, orq, "c-delegate", map[string]any{"id": id, "task": "# " + id, "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo para "+id)
	return id
}

func (b *bancada) urlAguardar(ws string, agente int64) string {
	return fmt.Sprintf("%s/interno/aguardar?ws=%s&agente=%d", b.srv.URL, ws, agente)
}

func (b *bancada) aviso(ws string, agente int64) string {
	b.t.Helper()
	ctx, cancelar := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelar()
	txt, err := aguardarCliente(ctx, b.urlAguardar(ws, agente), func() error { return nil })
	if err != nil {
		b.t.Fatal("aguardar:", err)
	}
	return txt
}

// headers põe em toda requisição o que o .mcp.json manda.
type headers struct{ projeto, agente string }

func (h headers) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set(HeaderProjeto, h.projeto)
	r.Header.Set(HeaderAgente, h.agente)
	return http.DefaultTransport.RoundTrip(r)
}

// conectar abre uma sessão MCP como o agente (o id no registro; "" = sessão aberta à mão).
func conectar(t *testing.T, url, projeto, agente string) *mcp.ClientSession {
	t.Helper()
	c := mcp.NewClient(&mcp.Implementation{Name: "teste", Version: "t"}, nil)
	s, err := c.Connect(context.Background(), &mcp.StreamableClientTransport{Endpoint: url + "/mcp", HTTPClient: &http.Client{Transport: headers{projeto, agente}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func chamar(t *testing.T, s *mcp.ClientSession, nome string, args map[string]any) (string, bool) {
	t.Helper()
	r, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: nome, Arguments: args})
	if err != nil {
		t.Fatalf("%s: %v", nome, err)
	}
	var b strings.Builder
	for _, c := range r.Content {
		if tc, ok := c.(*mcp.TextContent); ok {
			b.WriteString(tc.Text)
		}
	}
	return b.String(), r.IsError
}

func deve(t *testing.T, s *mcp.ClientSession, nome string, args map[string]any, contem string) string {
	t.Helper()
	txt, erro := chamar(t, s, nome, args)
	if erro || !strings.Contains(txt, contem) {
		t.Fatalf("%s: erro=%v, sem %q em:\n%s", nome, erro, contem, txt)
	}
	return txt
}

func recusa(t *testing.T, s *mcp.ClientSession, nome string, args map[string]any, contem string) {
	t.Helper()
	if txt, erro := chamar(t, s, nome, args); !erro || !strings.Contains(txt, contem) {
		t.Fatalf("%s deveria ser recusada com %q: erro=%v\n%s", nome, contem, erro, txt)
	}
}

// Ponta a ponta: prepare → delegate → olá → deliver → aguardar → result → close → fim, com a identidade pelo header.
func TestFluxoHTTP(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Missao: "Limpeza do núcleo", Objetivo: "Deixar limpo."})
	slugWS := slug(filepath.Base(b.projeto), "projeto") + "-dev"
	if r.SessaoNome != "orq-"+slugWS+"-M1-O1" || r.Missao != 1 || r.Comando.Exe != "claude" || r.Comando.Cwd != b.projeto {
		t.Fatalf("orquestrador: %+v", r)
	}
	if md, _ := os.ReadFile(filepath.Join(r.Dir, "prompt.md")); !strings.Contains(string(md), "Você é O1 da missão M1 (Limpeza do núcleo)") || !strings.Contains(string(md), "Deixar limpo.") {
		t.Fatal("prompt.md:\n", string(md))
	}
	st, _ := os.ReadFile(filepath.Join(r.Dir, "settings.json"))
	for _, x := range []string{`"asyncRewake": true`, `"timeout": 604800`, `\"C:/pasta x/nucleo.exe\" aguardar \"http://127.0.0.1:7778/interno/aguardar?ws=` + r.WS, `hook \"http`, `"type": "http"`} {
		if !strings.Contains(strings.ReplaceAll(string(st), `\u0026`, "&"), x) {
			t.Fatalf("settings.json sem %s:\n%s", x, st)
		}
	}
	if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto, Missao: "m1"}); cod != 409 || !strings.Contains(corpo, "já tem O1 vivo") {
		t.Fatal("2º orquestrador na missão:", cod, corpo)
	}

	// identidade: sem o header, só o c-status; com o de outro papel, recusa
	mao := conectar(t, b.srv.URL, b.projeto, "")
	deve(t, mao, "c-status", nil, "sessão sem agente")
	recusa(t, mao, "c-prepare-task", map[string]any{"pedido": "x"}, "não foi aberta pelo compasso")

	h := http.Header{}
	h.Set(HeaderProjeto, b.projeto)
	h.Set(HeaderAgente, "1")
	h.Set(HeaderWS, "outro-workspace")
	if c, err := b.n.quem(h, ""); err != nil || c.a.ID != 0 {
		t.Fatalf("agente de outro workspace passou por %s: %v", c.a.SessaoNome, err)
	}

	deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Resumir o README"}, "## Critérios de pronto")
	id := "001-resumir-readme"
	args := map[string]any{"id": id, "task": "Resumir o README.", "cli": "codex", "modelo": "haiku", "effort": "low"}
	recusa(t, orq, "c-delegate", args, "clis.json")
	args["cli"] = "claude"
	deve(t, orq, "c-delegate", args, "A1 abrindo para "+id)
	aj1 := b.ate(r.WS, id, "vivo")
	recusa(t, orq, "c-delegate", args, "já tem A1 vivo")

	b.mu.Lock()
	cmd, ab := b.cmds[0], b.abs[0]
	b.mu.Unlock()
	linha := strings.Join(cmd.Args, " ")
	if cmd.Args[0] != "--session-id" || cmd.Args[len(cmd.Args)-1] != negadasClaude || !strings.Contains(linha, "-n aj-"+slugWS+"-M1-A1 Voce e o A1") ||
		!strings.Contains(linha, "--model haiku --effort low") || strings.Contains(linha, `"`) || !slices.Contains(cmd.Env, fmt.Sprintf("COMPASSO_AGENTE=%d", aj1.ID)) || !slices.Contains(cmd.Env, "COMPASSO_WS="+r.WS) {
		t.Fatalf("comando do ajudante: %q %q", cmd.Args, cmd.Env)
	}
	if ab.Dir != filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1") {
		t.Fatal(ab.Dir)
	}

	aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(aj1.ID))
	if txt := deve(t, aj, "c-my-task", nil, "Resumir o README."); !strings.Contains(txt, "O1 · A1") || !strings.Contains(txt, "não mande SendMessage") {
		t.Fatal(txt)
	}
	recusa(t, aj, "c-my-task", map[string]any{"id": "002-outra"}, "da task "+id)
	recusa(t, aj, "c-close", map[string]any{"id": id}, "ferramenta de orquestrador")
	recusa(t, orq, "c-deliver", map[string]any{"estado": "done", "resumo": "x"}, "ferramenta de ajudante")
	recusa(t, orq, "c-result", map[string]any{"id": id}, "sem essa entrega")
	recusa(t, aj, "c-deliver", map[string]any{"estado": "ok", "resumo": "x"}, "use done")

	// sessão do Claude Code pelos hooks; a transcrição é copiada na entrega
	trans := filepath.Join(t.TempDir(), "s-1.jsonl")
	escrever(t, trans, "linha 1\n")
	hook := fmt.Sprintf("%s/interno/sessao?ws=%s&agente=%d", b.srv.URL, r.WS, aj1.ID)
	corpo, _ := json.Marshal(map[string]string{"hook_event_name": "SessionStart", "session_id": "s-1", "transcript_path": trans, "source": "startup"})
	t.Setenv("CLAUDE_CODE_MESSAGING_SOCKET", `\\.\pipe\teste`)
	if err := hookCliente(hook, bytes.NewReader(corpo)); err != nil {
		t.Fatal(err)
	}

	chegou := make(chan string, 1)
	go func() { chegou <- b.aviso(r.WS, r.Agente) }()
	select {
	case x := <-chegou:
		t.Fatal("aguardar voltou sem aviso:", x)
	case <-time.After(100 * time.Millisecond):
	}
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "README resumido.", "detalhes": "README.md:1"}, "Entregue (done)")
	if x := <-chegou; !strings.Contains(x, "[orq:001] done — README resumido.") || !strings.Contains(x, `c-result("`+id+`")`) {
		t.Fatal("aviso:", x)
	}
	if txt := deve(t, orq, "c-status", nil, "entrega não lida: "+id); strings.Contains(txt, "Avisos do compasso") {
		t.Fatal("o aviso já entregue voltou:", txt)
	}
	deve(t, aj, "c-deliver", map[string]any{"id": "001", "estado": "blocked", "resumo": "Falta a chave."}, "Entregue (blocked)")
	deve(t, orq, "c-status", nil, "[orq:001] blocked — Falta a chave.") // sem aguardar: o aviso vem na próxima c-*
	deve(t, orq, "c-result", map[string]any{"id": "001", "n": 1}, "README.md:1")
	deve(t, orq, "c-result", map[string]any{"id": id}, "## Status: blocked")
	deve(t, orq, "c-rename", map[string]any{"alvo": "a1", "nome": "o do README"}, "M1 Limpeza do núcleo · O1 · A1 o do README")
	recusa(t, orq, "c-rename", map[string]any{"alvo": "A9", "nome": "x"}, "não existe")

	escrever(t, trans, "linha 1\nlinha 2\n")
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A1")
	fim := b.ate(r.WS, id, "encerrado")
	if fim.MotivoFim != "c-close" || fim.Inbox != `\\.\pipe\teste` {
		t.Fatalf("fim: %+v", fim)
	}
	copia := filepath.Join(ab.Dir, "sessoes", "s-1.jsonl")
	for limite := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if x, _ := os.ReadFile(copia); string(x) == "linha 1\nlinha 2\n" {
			break
		} else if time.Now().After(limite) {
			erros, _ := lerLog(b.projeto, id, true, 3)
			t.Fatalf("cópia final da transcrição: %q\n%s", x, strings.Join(erros, "\n"))
		}
	}
	respArv, err := http.Get(b.srv.URL + "/api/arvore?ws=" + r.WS)
	if err != nil {
		t.Fatal(err)
	}
	defer respArv.Body.Close()
	var arv arvore
	if err := json.NewDecoder(respArv.Body).Decode(&arv); err != nil {
		t.Fatal(err)
	}
	for _, a := range arv.Missoes[0].Agentes { // só o ajudante fechado
		if a.FechamentoPedido != (a.ID == aj1.ID) {
			t.Fatalf("fechamento_pedido: %+v", a)
		}
	}
	recusa(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "tarde"}, "c-deliver recusado")
	if resp, err := http.Get(b.urlAguardar(r.WS, aj1.ID)); err != nil || resp.StatusCode != http.StatusGone {
		t.Fatal("aguardar de agente encerrado deveria mandar sair:", resp, err)
	}

	// re-delegar: ajudante novo, a task anterior guardada
	args["task"] = "Resumir de novo."
	deve(t, orq, "c-delegate", args, "A2 abrindo")
	b.ate(r.WS, id, "vivo")
	if x, _ := os.ReadFile(filepath.Join(filepath.Dir(ab.Dir), "task-1.md")); string(x) != "Resumir o README." {
		t.Fatalf("task-1.md: %q", x)
	}

	// conta de vivos: sai só depois do último
	saiu := make(chan struct{})
	b.n.vida.sair = func() { close(saiu) }
	b.n.vida.Espera = 50 * time.Millisecond
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A2")
	b.ate(r.WS, id, "encerrado")
	if encerrou(saiu, 200*time.Millisecond) {
		t.Fatal("saiu com o orquestrador vivo")
	}
	b.matar(r.Agente)
	if !encerrou(saiu, 5*time.Second) {
		t.Fatal("não saiu sem ninguém vivo")
	}
}

func TestMorteSemEntrega(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	id := b.delegar(orq, "Morrer")
	a := b.ate(r.WS, id, "vivo")
	b.matar(a.ID)
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:001] sem_entrega — A1 saiu (código 1) sem c-deliver") {
		t.Fatal(x)
	}
	recusa(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "x"}, "c-deliver recusado")
	recusa(t, orq, "c-result", map[string]any{"id": id}, "sem_entrega")

	b.mu.Lock()
	b.recusa, b.demora = errors.New("wt não existe"), 200*time.Millisecond // senão o aviso já vem na resposta do c-delegate
	b.mu.Unlock()
	id = b.delegar(orq, "Não abrir")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:002] sem_entrega — A2 não abriu (nao_abriu)") {
		t.Fatal(x)
	}
	b.ate(r.WS, id, "falhou")

	// o orquestrador morre: o aviso espera ele voltar, com o briefing novo
	b.mu.Lock()
	b.recusa = nil
	b.mu.Unlock()
	id = b.delegar(orq, "Sobreviver")
	a = b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, r.Agente, "orq-1", "startup")
	b.encerrar(r.WS, r.Agente)
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "Sozinho."}, "Entregue")
	recusa(t, orq, "c-prepare-task", map[string]any{"pedido": "x"}, "O1 está encerrado")
	if txt := deve(t, orq, "c-status", map[string]any{"concluidas": true}, id+" | done"); strings.Contains(txt, "Avisos do compasso") {
		t.Fatal("o orquestrador encerrado gastou o aviso do próximo:", txt)
	}
	r2, _ := b.orq(pedidoOrq{})
	if r2.Comando.Args[0] != "--resume" || r2.Comando.Args[1] != "orq-1" || !strings.HasPrefix(r2.Comando.Args[len(r2.Comando.Args)-1], "Voce e o O1") {
		t.Fatalf("retomar com aviso pendente: %q", r2.Comando.Args)
	}
	if md, _ := os.ReadFile(filepath.Join(r2.Dir, "prompt.md")); r2.Agente != r.Agente || r2.Codigo != "O1" || !strings.Contains(string(md), id+": entrega 1, done") {
		t.Fatal(r2.Codigo, string(md))
	}
	if x := b.aviso(r2.WS, r2.Agente); !strings.Contains(x, "[orq:003] done — Sozinho.") {
		t.Fatal(x)
	}
}

// Abridor preso: c-delegate volta sem esperar por ele, e não há limite de ajudantes.
func TestDezAjudantesAbridorLento(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	b.preso = make(chan struct{})
	var ids []string
	for i := range 10 {
		id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": fmt.Sprint("tarefa ", i)}, "id: "))[1]
		deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo")
		b.mu.Lock()
		abriram := len(b.abs) // o abridor só registra depois de solto
		b.mu.Unlock()
		if abriram != 0 {
			t.Fatalf("c-delegate %d esperou o abridor", i+1)
		}
		ids = append(ids, id)
	}
	close(b.preso)
	for _, id := range ids {
		b.ate(r.WS, id, "vivo")
	}
	if vivos, _ := b.reg(r.WS).reg.AgentesVivos(); len(vivos) != 11 {
		t.Fatalf("%d vivos, quero 10 ajudantes e o orquestrador", len(vivos))
	}
}

// Um Nucleo novo no mesmo banco readota quem está vivo, e dá por sumido quem morreu no meio-tempo.
func TestReadota(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	b := novaBancada(t, casa, projeto, nil)
	r, orq := b.orq(pedidoOrq{})
	vivo, morto := b.delegar(orq, "Continuar"), b.delegar(orq, "Sumir")
	aVivo, aMorto := b.ate(r.WS, vivo, "vivo"), b.ate(r.WS, morto, "vivo")
	b.parar()
	b.matar(aMorto.ID)
	_ = b.proc[aMorto.ID].Wait()

	aberturas := 0
	b2 := novaBancada(t, casa, projeto, func(n *Nucleo) { n.AoAbrir = func(string, *Registro) error { aberturas++; return nil } })
	if x := b2.ate(r.WS, vivo, "vivo"); x.PID != aVivo.PID {
		t.Fatalf("readotou outro: %+v", x)
	}
	if x := b2.ate(r.WS, morto, "encerrado"); x.MotivoFim != "sumiu" {
		t.Fatalf("sumido: %+v", x)
	}
	if x := b2.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:002] sem_entrega — A2 sumiu") {
		t.Fatal(x)
	}
	orq2 := conectar(t, b2.srv.URL, projeto, fmt.Sprint(r.Agente))
	deve(t, orq2, "c-status", nil, vivo+" | delegada")
	if aberturas != 1 {
		t.Fatal("AoAbrir rodou", aberturas, "vezes")
	}
	deve(t, orq2, "c-close", map[string]any{"id": vivo}, "fechando A1") // o handle readotado mata
	if x := b2.ate(r.WS, vivo, "encerrado"); x.MotivoFim != "c-close" {
		t.Fatalf("%+v", x)
	}
	if abertos, _ := b2.n.global.ServidoresAbertos(); len(abertos) != 1 {
		t.Fatalf("servidores sem fim: %+v", abertos)
	}
}

// Sem olá no prazo → falhou; o olá que chega depois de a task ter outro ajudante é morto.
func TestOlaAtrasado(t *testing.T) {
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })
	r, orq := b.orq(pedidoOrq{})
	b.mu.Lock()
	b.semOla = true
	b.mu.Unlock()
	// o agente guarda a hora sem os milissegundos: este processo só é "mais velho" 1 s depois de nascer
	time.Sleep(time.Until(procHora(inicioProc(os.Getpid())).Add(time.Second)))
	id := b.delegar(orq, "Demorar")
	rel.vencerAte(b.n, b.n.Prazo) // o do orquestrador, já vivo, não faz nada
	velho := b.ate(r.WS, id, "falhou")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "A1 não abriu (prazo)") {
		t.Fatal(x)
	}
	if cod, corpo := b.ola(r.WS, velho.ID, os.Getpid()); cod != 400 {
		t.Fatal("processo mais velho que o agente deveria ser recusado:", cod, corpo)
	}
	b.mu.Lock()
	b.semOla = false
	b.mu.Unlock()
	deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "A2 abrindo")
	novo := b.ate(r.WS, id, "vivo")
	if cod, corpo := b.ola(r.WS, novo.ID, novo.PID); cod != 200 {
		t.Fatal("olá repetido:", cod, corpo)
	}
	if cod, corpo := b.ola(r.WS, velho.ID, b.processo(velho.ID)); cod != http.StatusGone {
		t.Fatal("olá atrasado:", cod, corpo)
	}
	morto := make(chan struct{})
	go func() { _ = b.proc[velho.ID].Wait(); close(morto) }()
	if !encerrou(morto, 5*time.Second) {
		t.Fatal("o processo duplicado continua vivo")
	}
	b.ate(r.WS, id, "vivo")
}

// O c-close pega também o neto cujo pai já saiu.
func TestCloseMataNetoOrfao(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	arq := filepath.Join(t.TempDir(), "neto")
	b.env = []string{"PROC_HELPER=", "ANCORA_HELPER=ancora", "ANCORA_ARQ=" + arq}
	id := b.delegar(orq, "Deixar neto")
	b.ate(r.WS, id, "vivo")
	escrever(t, arq+".ja", "")
	pid := 0
	for fim := time.Now().Add(10 * time.Second); pid == 0 && time.Now().Before(fim); time.Sleep(10 * time.Millisecond) {
		x, _ := os.ReadFile(arq)
		pid, _ = strconv.Atoi(string(x))
	}
	morreu := make(chan struct{})
	neto, err := procAdotar(pid, 0, time.Time{}, func(int) { close(morreu) })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = neto.Matar() })
	time.Sleep(200 * time.Millisecond) // o do meio sai
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando")
	if !encerrou(morreu, 5*time.Second) {
		t.Fatal("o neto órfão sobreviveu ao c-close")
	}
}

// Âncora que morre sozinha leva o job junto (filho e neto); a recarga solta o job sem matar ninguém.
func TestAncoraMortaLevaOJob(t *testing.T) {
	for _, recarga := range []bool{false, true} {
		b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
		r, orq := b.orq(pedidoOrq{})
		arq := filepath.Join(t.TempDir(), "neto")
		b.env = []string{"PROC_HELPER=", "ANCORA_HELPER=ancora", "ANCORA_ARQ=" + arq, "ANCORA_FICA=1"}
		id := b.delegar(orq, "Ter filho e neto")
		a := b.ate(r.WS, id, "vivo")
		escrever(t, arq+".ja", "")
		var morreram []chan struct{}
		for _, f := range []string{arq, arq + ".filho"} {
			pid := 0
			for fim := time.Now().Add(10 * time.Second); pid == 0 && time.Now().Before(fim); time.Sleep(10 * time.Millisecond) {
				x, _ := os.ReadFile(f)
				pid, _ = strconv.Atoi(string(x))
			}
			morreu := make(chan struct{})
			p, err := procAdotar(pid, 0, time.Time{}, func(int) { close(morreu) })
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = p.Matar() })
			morreram = append(morreram, morreu)
		}
		if recarga {
			b.parar()
		} else {
			b.matar(a.ID)
		}
		for i, m := range morreram {
			quem := []string{"neto", "filho"}[i]
			if recarga && encerrou(m, 500*time.Millisecond) {
				t.Fatalf("a recarga matou o %s", quem)
			}
			if !recarga && !encerrou(m, 5*time.Second) {
				t.Errorf("o %s sobreviveu à âncora morta", quem)
			}
		}
	}
}

// O app: pedido de abrir pelo SSE, e o encerrar do before-quit.
func TestApp(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	if a := b.ate(r.WS, b.delegar(orq, "Sem app"), "falhou"); a.MotivoFim != "nao_abriu" {
		t.Fatalf("%+v", a)
	}
	resp, err := http.Get(b.srv.URL + "/api/eventos")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	linhas := bufio.NewScanner(resp.Body)
	linhas.Scan() // ": conectado"
	id := b.delegar(orq, "Com app")
	var ev eventoJSON
	for linhas.Scan() {
		if j, ok := strings.CutPrefix(linhas.Text(), "data: "); ok {
			ev = eventoJSON{}
			if err := json.Unmarshal([]byte(j), &ev); err != nil {
				t.Fatal(err)
			}
			if ev.Tipo == "abrir" {
				break
			}
		}
	}
	if ev.Comando == nil || ev.Comando.Exe != "claude" || !strings.HasSuffix(ev.SessaoNome, "-M1-A2") {
		t.Fatalf("evento abrir: %+v", ev)
	}
	if cod, corpo := b.ola(ev.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 {
		t.Fatal(corpo)
	}
	if cod, corpo := b.post("/interno/encerrar", nil); cod != 200 || !strings.Contains(corpo, `"encerrados":2`) {
		t.Fatal(cod, corpo)
	}
	if a := b.ate(r.WS, id, "encerrado"); a.MotivoFim != "app" {
		t.Fatalf("%+v", a)
	}
	var arv arvore
	resp2, err := http.Get(b.srv.URL + "/api/arvore?ws=" + r.WS)
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if err := json.NewDecoder(resp2.Body).Decode(&arv); err != nil || len(arv.Missoes) != 1 || len(arv.Missoes[0].Agentes) != 3 || arv.Missoes[0].Tasks[1].Estado != "sem_entrega" {
		t.Fatalf("%v %+v", err, arv)
	}
	if cod, corpo := b.post("/api/renomear", map[string]string{"ws": r.WS, "alvo": "M1", "nome": "Nova"}); cod != 200 || !strings.Contains(corpo, "M1 Nova") {
		t.Fatal(cod, corpo)
	}

	// página de navegador não fala com a API
	req, _ := http.NewRequest("POST", b.srv.URL+"/interno/encerrar", nil)
	req.Header.Set("Origin", "http://exemplo.com")
	if x, err := http.DefaultClient.Do(req); err != nil || x.StatusCode != http.StatusForbidden {
		t.Fatal("Origin deveria ser recusado:", x, err)
	}
}

// aguardarCliente: insiste no 503 e no 204, sai calado no 410; um aguardar novo tira o velho.
func TestAguardarCliente(t *testing.T) {
	respostas := []int{503, 204, 200}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		cod := 410
		if len(respostas) > 0 {
			cod, respostas = respostas[0], respostas[1:]
		}
		w.WriteHeader(cod)
		if cod == 200 {
			_, _ = io.WriteString(w, "aviso")
		}
	}))
	defer s.Close()
	for _, quer := range []string{"aviso", ""} {
		if x, err := aguardarCliente(context.Background(), s.URL, nil); err != nil || x != quer {
			t.Fatalf("%q %v, quero %q", x, err, quer)
		}
	}

	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	velho := make(chan string, 1)
	go func() { velho <- b.aviso(r.WS, r.Agente) }()
	time.Sleep(100 * time.Millisecond)
	go func() { _, _ = http.Get(b.urlAguardar(r.WS, r.Agente)) }()
	select {
	case x := <-velho:
		if x != "" {
			t.Fatal(x)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("o aguardar velho não saiu")
	}
}

// ---------- reabrir ----------

// O orquestrador encerrado volta como ele mesmo: --resume com todas as opções, calado se não há o que tratar.
func TestReabrirOrquestrador(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{Modelo: "opus", Effort: "high"})
	trans := b.sessao(r.WS, r.Agente, "s-1", "startup")
	b.encerrar(r.WS, r.Agente)

	r2, orq := b.orq(pedidoOrq{})
	quer := []string{"--resume", "s-1", "--settings", filepath.Join(r.Dir, "settings.json"), "--system-prompt-snapshot", "off", "--dangerously-skip-permissions",
		"--plugin-dir", filepath.Join(b.n.Casa, ".compasso", "dev", "plugin"), "-n", r.SessaoNome, "--append-system-prompt-file", filepath.Join(r.Dir, "prompt.md"), "--model", "opus", "--effort", "high"}
	if r2.Agente != r.Agente || r2.Codigo != "O1" || r2.Dir != r.Dir || !slices.Equal(r2.Comando.Args, quer) {
		t.Fatalf("reaberto: %+v", r2)
	}
	// sem pergunta não há Stop: quem espera os avisos é o SessionStart, e o aviso chega
	var st struct {
		Hooks map[string][]struct{ Hooks []struct{ Command string } }
	}
	if err := lerJSON(quer[3], &st); err != nil || len(st.Hooks["Stop"]) != 1 || len(st.Hooks["SessionStart"]) != 2 ||
		!strings.Contains(st.Hooks["SessionStart"][1].Hooks[0].Command, "/interno/aguardar") {
		t.Fatalf("settings.json calado: %v %+v", err, st)
	}
	if md := conteudo(t, filepath.Join(r.Dir, "prompt.md")); !strings.Contains(md, "Esta conversa foi reaberta") || strings.Contains(md, "Conversas anteriores") {
		t.Fatal(md)
	}
	if a := b.arvore(r.WS).Missoes[0].Agentes[0]; !a.Reaberto || a.Anterior {
		t.Fatalf("árvore: %+v", a)
	}
	b.sessao(r.WS, r.Agente, "s-1", "compact")
	if a := b.arvore(r.WS).Missoes[0].Agentes[0]; !a.Reaberto {
		t.Fatal("o /compact não desfaz o reaberto")
	}

	// com ajudante vivo, volta com pergunta e com o Stop de sempre
	aj := b.delegar(orq, "Seguir")
	b.ate(r.WS, aj, "vivo")
	b.encerrar(r.WS, r.Agente)
	r3, _ := b.orq(pedidoOrq{})
	if x := r3.Comando.Args[len(r3.Comando.Args)-1]; !strings.Contains(x, "foi reaberta") {
		t.Fatalf("com ajudante vivo: %q", r3.Comando.Args)
	}
	st.Hooks = nil
	if err := lerJSON(quer[3], &st); err != nil || len(st.Hooks["SessionStart"]) != 1 {
		t.Fatalf("settings.json com pergunta: %v %+v", err, st)
	}

	// do_zero: o mesmo agente, conversa nova, e a antiga fica só como histórico
	b.encerrar(r.WS, r.Agente)
	r4, _ := b.orq(pedidoOrq{DoZero: true})
	linha := strings.Join(r4.Comando.Args, " ")
	if r4.Agente != r.Agente || r4.Comando.Args[0] != "--session-id" || r4.Comando.Args[1] == "s-1" || strings.Contains(linha, "snapshot") ||
		!strings.Contains(linha, "Voce e o O1") || !strings.Contains(linha, "--model opus --effort high") {
		t.Fatalf("do zero: %+v", r4)
	}
	if md := conteudo(t, filepath.Join(r.Dir, "prompt.md")); !strings.Contains(md, "Conversas anteriores") || !strings.Contains(md, "s-1.jsonl") {
		t.Fatal(md)
	}
	b.sessao(r.WS, r.Agente, "s-2", "startup")
	b.encerrar(r.WS, r.Agente)

	// transcrição apagada: a cópia volta ao lugar; sem cópia, recusa e o orquestrador fica como estava
	trans = strings.Replace(trans, "s-1", "s-2", 1)
	copia := filepath.Join(r.Dir, "sessoes", "s-2.jsonl")
	if err := os.Remove(trans); err != nil {
		t.Fatal(err)
	}
	if r5, _ := b.orq(pedidoOrq{}); r5.Comando.Args[1] != "s-2" || conteudo(t, trans) != "conversa s-2\n" {
		t.Fatalf("cópia devolvida: %+v", r5)
	}
	b.encerrar(r.WS, r.Agente)
	if err := errors.Join(os.Remove(trans), os.Remove(copia)); err != nil {
		t.Fatal(err)
	}
	if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto}); cod != 409 || !strings.Contains(corpo, "a conversa do O1 não existe mais") ||
		!strings.Contains(corpo, "-do-zero") || strings.Contains(corpo, "transição") {
		t.Fatal(cod, corpo)
	}
	b.espera(r.WS, r.Agente, "encerrado")
	// o app de hoje ainda manda "retomar"
	if cod, corpo := b.post("/api/orquestrador", map[string]any{"projeto": b.projeto, "retomar": true, "do_zero": true}); cod != 200 {
		t.Fatal(cod, corpo)
	}
}

// Duas missões vivas: cada aviso no seu orquestrador; sem nome, abre a última usada, mesmo que ainda esteja abrindo.
func TestDuasMissoes(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r1, o1 := b.orq(pedidoOrq{Missao: "Uma"})
	b.sessao(r1.WS, r1.Agente, "m1", "startup")
	r2, o2 := b.orq(pedidoOrq{Missao: "Duas"})
	b.sessao(r2.WS, r2.Agente, "m2", "startup")
	if r1.Missao != 1 || r2.Missao != 2 || r2.Codigo != "O1" {
		t.Fatalf("%+v %+v", r1, r2)
	}
	t1, t2 := b.delegar(o1, "Da uma"), b.delegar(o2, "Da duas")
	a1, a2 := b.ate(r1.WS, t1, "vivo"), b.ate(r1.WS, t2, "vivo")
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a2.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "fim da duas"}, "Entregue")
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a1.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "fim da uma"}, "Entregue")
	if x, y := b.aviso(r1.WS, r1.Agente), b.aviso(r2.WS, r2.Agente); !strings.Contains(x, "fim da uma") || strings.Contains(x, "duas") ||
		!strings.Contains(y, "fim da duas") || strings.Contains(y, "uma") {
		t.Fatalf("avisos trocados:\n%s\n%s", x, y)
	}
	b.encerrar(r1.WS, r1.Agente)
	b.encerrar(r2.WS, r2.Agente)

	sem := func() (r respostaOrq, cod int, corpo string) {
		cod, corpo = b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto})
		_ = json.Unmarshal([]byte(corpo), &r)
		return r, cod, corpo
	}
	time.Sleep(5 * time.Millisecond) // a hora da sessão é gravada em milissegundos
	if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto, Missao: "M1"}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if _, cod, corpo := sem(); cod != 409 || !strings.Contains(corpo, "a M1 já tem O1 vivo") { // abrindo, sem olá
		t.Fatal("a última usada é a M1, ainda abrindo:", cod, corpo)
	}
	if cod, corpo := b.ola(r1.WS, r1.Agente, b.processo(r1.Agente)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	b.encerrar(r1.WS, r1.Agente)
	if r, cod, corpo := sem(); cod != 200 || r.Missao != 1 {
		t.Fatal("a última usada é a M1:", cod, corpo)
	}
}

// Ajudante reaberto: mesmo agente e conversa, com o bloqueio, sem pergunta e sem mexer no task.md; e cada recusa.
func TestReabrirAjudante(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	reabrir := func(id int64) (int, string) {
		return b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": id})
	}
	recusado := func(id int64, texto string) {
		t.Helper()
		if cod, corpo := reabrir(id); cod != 409 || !strings.Contains(corpo, texto) || strings.Contains(corpo, "transição") {
			t.Fatalf("quero 409 com %q: %d %s", texto, cod, corpo)
		}
	}
	id := b.delegar(orq, "Contar linhas")
	a1 := b.ate(r.WS, id, "vivo")
	trans := b.sessao(r.WS, a1.ID, "aj-1", "startup")
	recusado(a1.ID, "A1 já está aberto")
	recusado(r.Agente, "é o orquestrador da M1")
	if cod, corpo := reabrir(999); cod != 404 {
		t.Fatal(cod, corpo)
	}
	aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a1.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	deve(t, orq, "c-result", map[string]any{"id": id}, "10 linhas")
	b.encerrar(r.WS, a1.ID)
	recusado(a1.ID, "o app não está conectado")
	b.espera(r.WS, a1.ID, "encerrado")

	evento := b.app()
	md := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "task.md")
	antes := conteudo(t, md)
	if cod, corpo := reabrir(a1.ID); cod != 200 || strings.TrimSpace(corpo) != fmt.Sprintf(`{"agente":%d,"estado":"abrindo"}`, a1.ID) {
		t.Fatal(cod, corpo)
	}
	ev := evento("abrir")
	quer := []string{"--resume", "aj-1", "--settings", filepath.Join(filepath.Dir(md), "A1", "settings.json"), "--model", "haiku", "--effort", "low",
		"--dangerously-skip-permissions", "-n", a1.SessaoNome, "--disallowedTools", negadasClaude}
	if ev.Agente != a1.ID || ev.Missao != 1 || ev.Comando == nil || !slices.Equal(ev.Comando.Args, quer) {
		t.Fatalf("evento abrir: %+v", ev)
	}
	if fs, _ := filepath.Glob(filepath.Join(filepath.Dir(md), "task*.md")); len(fs) != 1 || conteudo(t, md) != antes {
		t.Fatal("o task.md mudou:", fs)
	}
	if cod, corpo := b.ola(r.WS, a1.ID, b.processo(a1.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	deve(t, orq, "c-status", nil, "concluídas com ajudante aberto: A1 (task "+id+", reaberto)")
	deve(t, orq, "c-status", map[string]any{"concluidas": true}, id+" | done | A1 claude/haiku/low vivo (reaberto)")
	recusa(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "já tem A1 vivo")
	if conteudo(t, md) != antes {
		t.Fatal("o c-delegate recusado mexeu no task.md")
	}
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "11 linhas"}, "Entregue")
	deve(t, orq, "c-result", map[string]any{"id": id, "n": 2}, "11 linhas")

	// fechado, o c-close de novo só avisa o app para tirar o painel
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A1")
	b.espera(r.WS, a1.ID, "encerrado")
	evento("encerrado")
	deve(t, orq, "c-close", map[string]any{"id": id}, "A1 já estava encerrado")
	if ev := evento("encerrado"); ev.Agente != a1.ID {
		t.Fatalf("%+v", ev)
	}

	// outro assumiu a task
	deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "A2 abrindo")
	a2 := b.ate(r.WS, id, "vivo")
	recusado(a1.ID, "a task está com o A2")
	b.encerrar(r.WS, a2.ID)
	recusado(a2.ID, "A2 não tem conversa gravada")

	// c-close com o A2 atual: o A1, já encerrado, perde o painel junto
	deve(t, orq, "c-close", map[string]any{"id": id}, "A2 já estava encerrado")
	saiu := map[int64]bool{}
	for !saiu[a1.ID] || !saiu[a2.ID] {
		saiu[evento("encerrado").Agente] = true
	}
	for _, x := range []int64{a1.ID, a2.ID} {
		if a, err := b.reg(r.WS).reg.Agente(x); err != nil || a.FecharEm == "" {
			t.Fatal("sem pedido de fechamento:", a.Codigo(), err)
		}
	}

	// transcrição apagada: sem cópia recusa; com cópia, ela volta. O antigo reaberto e vivo o c-close não fecha.
	copia := filepath.Join(filepath.Dir(md), "A1", "sessoes", "aj-1.jsonl")
	guardada := conteudo(t, copia)
	if err := errors.Join(os.Remove(trans), os.Remove(copia)); err != nil {
		t.Fatal(err)
	}
	recusado(a1.ID, "a conversa do A1 não existe mais")
	escrever(t, copia, guardada)
	if cod, corpo := reabrir(a1.ID); cod != 200 || conteudo(t, trans) != guardada {
		t.Fatal(cod, corpo)
	}
	if cod, corpo := b.ola(r.WS, a1.ID, b.processo(a1.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	deve(t, orq, "c-close", map[string]any{"id": id}, "A1 segue aberto")
	if a, err := b.reg(r.WS).reg.Agente(a1.ID); err != nil || a.Estado != "vivo" || a.FecharEm != "" {
		t.Fatalf("o A1 reaberto foi mexido: %+v %v", a, err)
	}
	b.encerrar(r.WS, a1.ID)
	b.espera(r.WS, a1.ID, "encerrado")

	// outra CLI não retoma
	escrever(t, filepath.Join(b.projeto, ".compasso", "dev", "clis.json"), `{"claude":"codex {prompt}"}`)
	recusado(a1.ID, "só o claude")
}

// Um ajudante que caiu sem entregar volta com a task; e o que sobrou da abertura anterior não atinge a nova.
func TestReabrirNaoHerdaAAberturaVelha(t *testing.T) {
	const prazo = 1500 * time.Millisecond
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Prazo = prazo })
	r, orq := b.orq(pedidoOrq{})
	evento := b.app()
	id := b.delegar(orq, "Cair")
	a := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, a.ID, "aj-1", "startup")
	e := b.reg(r.WS)
	velha := b.n.abertura(e, a.ID)
	b.encerrar(r.WS, a.ID)
	b.espera(r.WS, a.ID, "encerrado")
	if tk, _ := e.reg.TaskPorCodigo(id); tk.Estado != "sem_entrega" {
		t.Fatal(tk.Estado)
	}

	// 1ª reabertura: ninguém dá olá, e o c-close a encerra antes do prazo dela
	reabrir := func() {
		t.Helper()
		if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": a.ID}); cod != 200 {
			t.Fatal(cod, corpo)
		}
		evento("abrir")
	}
	reabrir()
	if tk, _ := e.reg.TaskPorCodigo(id); tk.Estado != "delegada" {
		t.Fatal(tk.Estado)
	}
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A1")
	b.espera(r.WS, a.ID, "falhou")
	time.Sleep(prazo * 2 / 3)
	reabrir()
	time.Sleep(prazo / 2) // venceu o prazo da 1ª, não o da 2ª
	if x := b.espera(r.WS, a.ID, "abrindo"); x.MotivoFim != "" {
		t.Fatalf("%+v", x)
	}
	// um processo de antes desta abertura não passa por ela
	if cod, corpo := b.ola(r.WS, a.ID, os.Getpid()); cod != 400 {
		t.Fatal(cod, corpo)
	}
	if cod, corpo := b.ola(r.WS, a.ID, b.processo(a.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}

	// o fim da 1ª abertura chega de novo, atrasado: nem encerra o reaberto nem o tira da conta
	um := 1
	b.n.fim(e, a.ID, velha, "saiu", &um)
	time.Sleep(prazo)
	b.espera(r.WS, a.ID, "vivo")
	v := b.n.vida
	conta := func() []string {
		v.mu.Lock()
		defer v.mu.Unlock()
		var ks []string
		for k := range v.vivos {
			if strings.HasPrefix(k, e.chave(a.ID)+"|") {
				ks = append(ks, k)
			}
		}
		return ks
	}
	if ks := conta(); !slices.Equal(ks, []string{b.n.abertura(e, a.ID).chave}) {
		t.Fatalf("conta de vivos: %q", ks)
	}
	b.encerrar(r.WS, a.ID)
	ate(t, "a conta zerar", func() bool { return len(conta()) == 0 })
}

// Banco de antes da reabertura, com dois orquestradores na M1 e horas em segundos: o O1 é histórico, o O2 reabre.
func TestBancoAnteriorDoisOrquestradores(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	trans := filepath.Join(casa, ".claude", "projects", "p", "s-2.jsonl")
	escrever(t, trans, "conversa\n")
	reg, err := abrirRegistro(filepath.Join(projeto, ".compasso", "dev", "compasso.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := reg.db.Exec(`INSERT INTO missao (id, num, nome, criada_em) VALUES (1, 1, 'Primeira missão', '2026-12-20T09:00:00-03:00');
		INSERT INTO agente (id, missao_id, papel, num, sessao_nome, terminal, cli, estado, motivo_fim, criado_em, vivo_em, fim_em) VALUES
			(1, 1, 'orquestrador', 1, 'orq-p-dev-M1-O1', 'app', 'claude', 'encerrado', 'app', '2026-12-20T09:00:00-03:00', '2026-12-20T09:00:02-03:00', '2026-12-20T18:00:00-03:00'),
			(2, 1, 'orquestrador', 2, 'orq-p-dev-M1-O2', 'app', 'claude', 'encerrado', 'app', '2026-12-21T09:00:00-03:00', '2026-12-21T09:00:02-03:00', '2026-12-21T18:00:00-03:00');
		INSERT INTO sessao (agente_id, session_id, origem, transcricao, aberta_em) VALUES
			(1, 's-1', 'startup', 'C:\nao\existe\s-1.jsonl', '2026-12-20T09:00:00-03:00'), (2, 's-2', 'startup', ?, '2026-12-21T09:00:00-03:00');`, trans); err != nil {
		t.Fatal(err)
	}
	if err := reg.Fechar(); err != nil {
		t.Fatal(err)
	}

	b := novaBancada(t, casa, projeto, nil)
	e, err := b.n.espaco(projeto)
	if err != nil {
		t.Fatal(err)
	}
	if as := b.arvore(e.ID).Missoes[0].Agentes; len(as) != 2 || !as[0].Anterior || as[1].Anterior || as[0].Reaberto || as[1].Reaberto {
		t.Fatalf("%+v", as)
	}
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": e.ID, "agente": 1}); cod != 409 ||
		!strings.Contains(corpo, "O1 é um orquestrador anterior da M1 e não reabre; o atual é o O2") {
		t.Fatal(cod, corpo)
	}
	if r, _ := b.orq(pedidoOrq{Terminal: "app"}); r.Codigo != "O2" || r.Comando.Args[1] != "s-2" {
		t.Fatalf("%+v", r)
	}
	if as := b.arvore(e.ID).Missoes[0].Agentes; len(as) != 2 || !as[1].Reaberto {
		t.Fatalf("%+v", as)
	}
}

// Missão nova com objetivo: o orquestrador começa sozinho; sem objetivo, só diz onde está.
func TestOrquestradorComecaPeloObjetivo(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	ultimo := func(p pedidoOrq) string {
		r, _ := b.orq(p)
		return r.Comando.Args[len(r.Comando.Args)-1]
	}
	if x := ultimo(pedidoOrq{Missao: "Login", Objetivo: "Arrumar o login"}); !strings.Contains(x, "comece a atender o Objetivo") {
		t.Fatalf("com objetivo: %q", x)
	}
	if x := ultimo(pedidoOrq{Missao: "Vazia"}); !strings.Contains(x, "Depois espere") {
		t.Fatalf("sem objetivo: %q", x)
	}
}
