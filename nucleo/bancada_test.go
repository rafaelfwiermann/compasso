package main

// Bancada dos testes do servidor: sobe um Nucleo de verdade em pasta e porta temporárias, com processos de mentira.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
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

// paciencia: o prazo de quem espera algo acontecer. É folgado para a máquina cheia não dar falha falsa; só demora mais
// quem ia falhar. Prazo que prova que algo NÃO acontece tem o seu próprio número.
const (
	paciencia   = time.Minute
	pacienciaMs = uint32(paciencia / time.Millisecond)
)

// bancada: um Nucleo atrás do httptest e o abridor falso, que abre processos de verdade (o próprio binário de teste).
type bancada struct {
	t       *testing.T
	n       *Nucleo
	srv     *httptest.Server
	projeto string
	demora  time.Duration // do abridor
	preso   chan struct{} // não nil: o abridor só segue quando fechar
	semOla  bool          // o abridor "abre" e o olá não chega
	fechado bool          // o teste fecha quem ainda abre: o olá pode voltar 410
	recusa  error
	env     []string // do processo que ele abre

	mu     sync.Mutex
	abs    []Abertura
	cmds   []Comando
	proc   map[int64]*exec.Cmd
	chaves map[*aberturaAgente]string
}

// bancadas por endereço. Todo pedido do teste a uma delas sai com a chave de quem é dono da rota, como na vida real; quem
// testa a falta dela usa o semChave (chave_test.go).
var bancadas sync.Map

type comAChave struct{ puro http.RoundTripper }

func init() { http.DefaultTransport = comAChave{http.DefaultTransport} }

func (c comAChave) RoundTrip(r *http.Request) (*http.Response, error) {
	if b, ok := bancadas.Load(r.URL.Host); ok && r.Header.Get(HeaderChave) == "" {
		r = r.Clone(r.Context())
		r.Header.Set(HeaderChave, b.(*bancada).chaveDoPedido(r))
	}
	return c.puro.RoundTrip(r)
}

func (b *bancada) chaveDoPedido(r *http.Request) string {
	q := r.URL.Query()
	switch {
	case r.URL.Path == "/mcp":
		return b.chave(r.Header.Get(HeaderWS), r.Header.Get(HeaderAgente))
	case donoDaRota[r.Method+" "+r.URL.Path] == "agente":
		return b.chave(q.Get("ws"), q.Get("agente"))
	}
	return b.chaveDoServidor()
}

func (b *bancada) chaveDoServidor() string {
	x, _ := os.ReadFile(arqChave(b.n.dados(b.n.Casa), b.n.Porta))
	return string(x)
}

// chave: a do agente. Só o processo dele a recebe, então o teste a troca por outra quando a pede; a de quem encerrou é a última.
func (b *bancada) chave(ws, agente string) string {
	id, _ := strconv.ParseInt(agente, 10, 64)
	e, err := b.n.espacoID(ws)
	if err != nil {
		return ""
	}
	a, err := e.reg.Agente(id)
	if err != nil {
		return ""
	}
	v := b.n.abertura(e, id)
	resumo := func() string { b.n.trava.Lock(); defer b.n.trava.Unlock(); return v.acesso.Resumo }
	// "vivo" aparece antes de o olá responder, e é nessa resposta que a chave nasce no wt
	for fim := time.Now().Add(paciencia); a.Estado == "vivo" && a.Terminal == "wt" && resumo() == "" && time.Now().Before(fim); {
		time.Sleep(time.Millisecond)
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if !confere(b.chaves[v], resumo()) && a.Estado != "encerrado" {
		if b.chaves[v], err = b.n.darChave(e, a, 0); err != nil {
			b.t.Error(err)
		}
	}
	return b.chaves[v]
}

func novaBancada(t *testing.T, casa, projeto string, ajustar func(*Nucleo)) *bancada {
	t.Helper()
	b := &bancada{t: t, n: NovoNucleo(), projeto: projeto, proc: map[int64]*exec.Cmd{}, chaves: map[*aberturaAgente]string{}}
	b.n.Casa, b.n.Exe, b.n.Abridor = casa, `C:\pasta x\nucleo.exe`, b
	b.n.Ociosa = time.Hour
	// o prazo de 1 s da pasta vence sozinho em máquina carregada; diferentes entre si, o relógio falso os distingue
	b.n.PrazoPasta, b.n.PrazoDono = paciencia, paciencia+time.Second
	// nenhum teste depende da máquina: o computador é folgado, e a fila só é conferida quando o teste manda
	b.n.Medir, b.n.Leitura = folgada, time.Hour
	b.n.uso.leitor.instalado, b.n.OlhaUso = func(string) bool { return false }, time.Hour // nem abre as IAs dela
	// e a leitura do limite que um teste liga com o instalado dele fica sem resposta, como a de uma IA que demora
	b.n.uso.leitor.rodar = func(ctx context.Context, _ string) (dadosUso, error) { <-ctx.Done(); return dadosUso{}, ctx.Err() }
	b.n.LerMCPs = semOsDestaMaquina
	b.n.LerExtras = semClaude // o Claude desta máquina nunca é aberto
	// como num computador sem as IAs; o teste que quer resposta põe a dele
	b.n.LerModelos = func(context.Context, string, string) (leituraModelos, error) { return leituraModelos{}, errSemPrograma }
	b.n.InstrucoesCodex = func(context.Context, []string, string) (string, error) { return "", errSemPrograma }
	vigiarIAs(t) // antes das outras limpezas, para conferir depois delas
	if ajustar != nil {
		ajustar(b.n)
	}
	b.srv = httptest.NewServer(b.n.Handler())
	bancadas.Store(strings.TrimPrefix(b.srv.URL, "http://"), b)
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

// ligarTeste põe o binário de teste em para com outro nome, por um elo, sem copiar os seus 30 MB. É o mesmo arquivo do
// original: nunca escreva por ele; quem troca o conteúdo apaga primeiro (os.Remove).
func ligarTeste(para string) error {
	eu, err := os.Executable()
	if err == nil {
		err = os.MkdirAll(filepath.Dir(para), 0o755)
	}
	if err != nil {
		return err
	}
	if err = os.Link(eu, para); err == nil || errors.Is(err, os.ErrExist) {
		return err
	}
	b, err := os.ReadFile(eu) // noutro disco: cópia
	if err != nil {
		return err
	}
	return os.WriteFile(para, b, 0o755)
}

func elo(t *testing.T, para string) {
	t.Helper()
	if err := ligarTeste(para); err != nil {
		t.Fatal(err)
	}
}

// semFila: a fila vem ligada; o teste que trata de outra coisa a desliga, para nenhum ajudante ficar esperando a vez.
func (b *bancada) semFila() {
	b.t.Helper()
	if cod, corpo := b.mudar(`{"fila_ligada":false}`); cod != 200 {
		b.t.Fatal(cod, corpo)
	}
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
	recusa, semOla, fechado := b.recusa, b.semOla, b.fechado
	b.mu.Unlock()
	if recusa != nil || semOla {
		return recusa
	}
	if cod, corpo := b.ola(ab.WS, ab.Agente.ID, b.processo(ab.Agente.ID)); cod != 200 && !(fechado && cod == http.StatusGone) && b.n.ctx.Err() == nil {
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
	dele := regOk(b.reg(ws).reg.Agente(agente))(b.t)
	trans := filepath.Join(b.n.pastaDaConta(usoClaude, dele.Conta), "projects", "p", id+".jsonl")
	if _, err := os.Stat(trans); err != nil {
		escrever(b.t, trans, "conversa "+id+"\n")
	}
	if cod, corpo := b.post(fmt.Sprintf("/interno/sessao?ws=%s&agente=%d", ws, agente),
		map[string]string{"hook_event_name": "SessionStart", "session_id": id, "transcript_path": trans, "source": source}); cod != http.StatusNoContent && cod != http.StatusOK {
		b.t.Fatal(cod, corpo)
	}
	return trans
}

func (b *bancada) espera(ws string, agente int64, estado string) RegAgente {
	b.t.Helper()
	var a RegAgente
	for fim := time.Now().Add(paciencia); time.Now().Before(fim); time.Sleep(5 * time.Millisecond) {
		if a, _ = b.reg(ws).reg.Agente(agente); a.Estado == estado {
			return a
		}
	}
	b.t.Fatalf("%s está %q, quero %q", a.SessaoNome, a.Estado, estado)
	return a
}

// encerrar mata o processo de quem já falou com o compasso (o que nunca falou abre de novo: de_novo_test.go) e espera o
// registro e a cópia da transcrição.
func (b *bancada) encerrar(ws string, agente int64) {
	b.t.Helper()
	b.n.firmar(b.n.abertura(b.reg(ws), agente))
	b.matar(agente)
	b.espera(ws, agente, "encerrado")
	b.n.fila.Wait() // o fim só acaba depois da cópia
	if s, err := b.reg(ws).reg.UltimaSessao(agente); err == nil && s.Copia == "" {
		b.t.Fatal("a transcrição não foi copiada")
	}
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
		limite := time.After(paciencia)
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
	for fim := time.Now().Add(paciencia); time.Now().Before(fim); time.Sleep(5 * time.Millisecond) {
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
	ctx, cancelar := context.WithTimeout(context.Background(), paciencia)
	defer cancelar()
	txt, err := aguardarCliente(ctx, b.urlAguardar(ws, agente), func() error { return nil })
	if err != nil {
		b.t.Fatal("aguardar:", err)
	}
	return txt
}

// headers põe em toda requisição o que o .mcp.json manda.
type headers struct{ projeto, ws, agente, chave string }

func (h headers) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set(HeaderProjeto, h.projeto)
	r.Header.Set(HeaderAgente, h.agente)
	r.Header.Set(HeaderWS, h.ws)
	r.Header.Set(HeaderChave, h.chave)
	return http.DefaultTransport.RoundTrip(r)
}

// conectar abre uma sessão MCP como o agente (o id no registro) de uma bancada.
func conectar(t *testing.T, url, projeto, agente string) *mcp.ClientSession {
	t.Helper()
	b, _ := bancadas.Load(strings.TrimPrefix(url, "http://"))
	e, err := b.(*bancada).n.espaco(projeto)
	if err != nil {
		t.Fatal(err)
	}
	return conectarCom(t, url, headers{projeto: projeto, ws: e.ID, agente: agente})
}

func conectarCom(t *testing.T, url string, h http.RoundTripper) *mcp.ClientSession {
	t.Helper()
	c := mcp.NewClient(&mcp.Implementation{Name: "teste", Version: "t"}, nil)
	s, err := c.Connect(context.Background(), &mcp.StreamableClientTransport{Endpoint: url + "/mcp", HTTPClient: &http.Client{Transport: h}}, nil)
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
