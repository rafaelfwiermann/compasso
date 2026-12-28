package main

// O ai-memory é de mentira: o próprio binário de teste, copiado como ai-memory.exe. O real tem um roteiro à parte
// (memoria_real_test.go).

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const tokenFalso = "segredo-que-nao-pode-vazar"

// init: faz o papel do ai-memory.exe. Na pasta de dados, o arquivo "cai" o faz sair ao abrir e "mudo" o faz não responder.
func init() {
	if os.Getenv("MEMORIA_FALSA") == "" || !strings.EqualFold(filepath.Base(os.Args[0]), "ai-memory.exe") {
		return
	}
	dados, args := os.Args[2], os.Args[3:]
	tem := func(nome string) bool { _, err := os.Stat(filepath.Join(dados, nome)); return err == nil }
	anotar := func(arq, texto string) {
		_ = os.MkdirAll(filepath.Dir(filepath.Join(dados, arq)), 0o755)
		f, _ := os.OpenFile(filepath.Join(dados, arq), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		_, _ = f.WriteString(texto + "\n")
		_ = f.Close()
	}
	anotar("chamadas.txt", strings.Join(os.Args[1:], " "))
	switch args[0] {
	case "init":
		_ = os.MkdirAll(filepath.Join(dados, "auth-tokens"), 0o755)
		_ = os.WriteFile(filepath.Join(dados, "auth-tokens", "default"), []byte(tokenFalso), 0o600)
		_ = os.WriteFile(filepath.Join(dados, "config.toml"), []byte("# [auth]\nbind = \"127.0.0.1:1\"\n[auth]\n# o arquivo\nbearer_token_file = \"auth-tokens/default\"\n\n[outro]\nx = 1\n"), 0o600)
	case "read-page", "write-page":
		cwd, _ := os.Getwd()
		pagina := filepath.Join("wiki", "pagina-"+filepath.Base(cwd))
		if args[0] == "write-page" {
			anotar(pagina, "x")
		} else if !tem(pagina) {
			os.Exit(1)
		}
	case "list-projects":
		ps := []map[string]any{{"workspace_name": "default", "project_name": "scratch", "page_count": 0, "last_updated": nil}}
		as, _ := os.ReadDir(filepath.Join(dados, "wiki"))
		for _, a := range as {
			if nome, ok := strings.CutPrefix(a.Name(), "pagina-"); ok {
				ps = append(ps, map[string]any{"workspace_name": "default", "project_name": nome, "page_count": 2, "last_updated": "2026-12-23T08:42:44Z"})
			}
		}
		_ = json.NewEncoder(os.Stdout).Encode(ps)
	case "purge-project":
		if os.Remove(filepath.Join(dados, "wiki", "pagina-"+strings.TrimPrefix(args[2], "--project="))) != nil {
			os.Exit(1)
		}
	case "restore":
		if desempacotar(args[2], dados) != nil {
			os.Exit(1)
		}
	case "install-skills":
		for _, s := range append([]string{"ai-memory-routing-install"}, skillsMemoria["orquestrador"]...) {
			_ = os.MkdirAll(filepath.Join(args[2], s), 0o755)
			_ = os.WriteFile(filepath.Join(args[2], s, "SKILL.md"), []byte(s), 0o644)
		}
	case "hook":
		b, _ := io.ReadAll(os.Stdin)
		anotar("avisos.txt", args[2]+" "+filepath.Base(os.Getenv("AI_MEMORY_HOME"))+" "+string(b))
	case "serve":
		for _, v := range os.Environ() {
			if strings.HasPrefix(strings.ToUpper(v), "AI_MEMORY_") {
				anotar("ambiente.txt", v)
			}
		}
		if tem("cai") || tem(filepath.Join("wiki", "cai")) {
			fmt.Fprintln(os.Stderr, "Error: caí", tokenFalso)
			os.Exit(3)
		}
		b, _ := os.ReadFile(filepath.Join(dados, "config.toml"))
		ln, err := net.Listen("tcp", regexp.MustCompile(`bind = "(.*)"`).FindStringSubmatch(string(b))[1])
		if err != nil {
			os.Exit(4)
		}
		anotar(fmt.Sprint("escuta-", os.Getpid()), "")
		time.AfterFunc(time.Minute, func() { os.Exit(0) }) // nada sobra se o teste falhar
		_ = http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if tem("mudo") {
				w.WriteHeader(http.StatusServiceUnavailable)
			}
		}))
	}
	os.Exit(0)
}

// somaDoTeste: o sha256 do binário de teste, que faz o papel do ai-memory oficial; lido uma vez.
var somaDoTeste = sync.OnceValue(func() string {
	b, err := os.ReadFile(os.Args[0])
	if err != nil {
		panic(err)
	}
	soma := sha256.Sum256(b)
	return hex.EncodeToString(soma[:])
})

type cenaMemoria struct {
	t       *testing.T
	n       *Nucleo
	m       *memoria
	rel     *relogioFake
	hora    atomic.Int64
	eventos chan map[string]any
	projeto string
}

func novaCenaMemoria(t *testing.T) *cenaMemoria {
	t.Helper()
	t.Setenv("MEMORIA_FALSA", "1")
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	t.Setenv("AI_MEMORY_DATA_DIR", `C:\da pessoa`)
	t.Setenv("Ai_Memory_Server_Url", "http://127.0.0.1:1")
	raiz := filepath.Join(t.TempDir(), "João da Silva")
	c := &cenaMemoria{t: t, n: NovoNucleo(), rel: &relogioFake{}, eventos: make(chan map[string]any, 100), projeto: filepath.Join(raiz, "proj")}
	c.hora.Store(time.Now().UnixNano())
	c.n.Casa, c.n.Exe, c.n.Depois = filepath.Join(raiz, "casa"), filepath.Join(raiz, "programa", "nucleo.exe"), c.rel.depois
	c.m = c.servidor()
	elo(t, c.m.exe)
	c.m.versao.SHA = somaDoTeste()
	c.m.porta = portaLivre(t)
	return c
}

// servidor: a memória de um servidor novo, na mesma pasta.
func (c *cenaMemoria) servidor() *memoria {
	m := c.n.novaMemoria()
	m.agora = func() time.Time { return time.Unix(0, c.hora.Load()) }
	m.evento = func(ev map[string]any) { c.eventos <- ev }
	if c.m != nil {
		m.versao, m.porta = c.m.versao, c.m.porta
	}
	c.t.Cleanup(func() { m.Parar(false) })
	return m
}

func (c *cenaMemoria) ate(oque string, f func() bool) {
	c.t.Helper()
	for fim := time.Now().Add(paciencia); !f(); time.Sleep(2 * time.Millisecond) {
		if time.Now().After(fim) {
			c.t.Fatal("não aconteceu:", oque)
		}
	}
}

func (c *cenaMemoria) evento(acao string) map[string]any {
	c.t.Helper()
	limite := time.After(paciencia)
	for {
		select {
		case ev := <-c.eventos:
			if strings.Contains(fmt.Sprint(ev), tokenFalso) {
				c.t.Fatal("token no evento:", ev)
			}
			if ev["acao"] == acao {
				return ev
			}
		case <-limite:
			c.t.Fatal("não chegou o evento", acao)
		}
	}
}

// passar vence os prazos armados de até d.
func (c *cenaMemoria) passar(d time.Duration) { c.rel.vencerAte(c.n, d) }

// escutando espera o processo aberto agora atender e devolve o pid.
func (c *cenaMemoria) escutando() int {
	c.t.Helper()
	pid := c.evento("abriu")["pid"].(int)
	c.ate("escutar", func() bool {
		_, err := os.Stat(filepath.Join(c.m.dados, fmt.Sprint("escuta-", pid)))
		return err == nil
	})
	return pid
}

func (c *cenaMemoria) quer(modo, trecho string) {
	c.t.Helper()
	if e := c.m.Estado("", c.projeto); e.Modo != modo || !strings.Contains(e.Motivo, trecho) {
		c.t.Fatalf("estado %+v, quero %s com %q", e, modo, trecho)
	}
}

// pronta liga e leva até "nossa".
func (c *cenaMemoria) pronta() int {
	c.t.Helper()
	c.m.Ligar("", c.projeto)
	pid := c.escutando()
	c.passar(memoriaOlhaACada)
	c.quer("nossa", "")
	return pid
}

func (c *cenaMemoria) derrubar(pid int) {
	c.t.Helper()
	p, err := os.FindProcess(pid)
	if err == nil {
		err = p.Kill()
	}
	if err != nil {
		c.t.Fatal(err)
	}
	c.evento("caiu")
}

func (c *cenaMemoria) ler(nome string) string {
	b, _ := os.ReadFile(filepath.Join(c.m.dados, nome))
	return string(b)
}

func TestMemoriaAbreEFecha(t *testing.T) {
	c := novaCenaMemoria(t)
	c.quer("desligada", "")
	porta := c.m.porta
	pid := c.pronta()
	if a := c.ler("ambiente.txt"); a != "AI_MEMORY_NO_VERSION_CHECK=1\n" {
		t.Fatalf("variáveis da pessoa passaram: %q", a)
	}
	cfg := c.ler("config.toml")
	if !strings.Contains(cfg, fmt.Sprintf(`bind = "127.0.0.1:%d"`, porta)) ||
		!strings.HasSuffix(cfg, "[auth]\nbearer_token_file = \"auth-tokens/default\"\n") {
		t.Fatal(cfg)
	}
	c.m.Ligar("", c.projeto) // de novo não abre outra
	c.m.Parar(false)
	c.quer("desligada", "")
	if inicioProc(pid) != 0 {
		t.Fatal("sobrou vivo:", pid)
	}
	c.passar(time.Hour)
	c.pronta() // a segunda abertura aproveita a pasta
	if ch := c.ler("chamadas.txt"); strings.Count(ch, " init ") != 1 || strings.Count(ch, " serve ") != 2 || strings.Contains(ch, tokenFalso) {
		t.Fatal(ch)
	}
}

func TestMemoriaPortaECanal(t *testing.T) {
	c := novaCenaMemoria(t)
	// a porta vai junto com a do servidor: os padrões dos dois canais e um segundo compasso, aberto com -porta
	for _, k := range []struct {
		canal              string
		servidor, esperada int
	}{{"stable", 7777, 7779}, {"dev", 7778, 7780}, {"stable", 50000, 50002}} {
		c.n.Canal, c.n.Porta = k.canal, k.servidor
		if m := c.n.novaMemoria(); m.porta != k.esperada || m.dados != filepath.Join(c.n.dados(c.n.Casa), "memoria") {
			t.Fatal(k, m.porta, m.dados)
		}
	}
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", c.m.porta))
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	ocupada := c.m.porta
	pid := c.pronta()
	outra := c.m.vista.Load().porta
	if outra == ocupada || !strings.Contains(c.ler("config.toml"), fmt.Sprintf(":%d\"", outra)) {
		t.Fatal(ocupada, outra, c.ler("config.toml"))
	}
	// quem já estava ligado continua achando a memória depois de uma queda
	c.derrubar(pid)
	c.passar(memoriaReabreEm)
	c.escutando()
	c.passar(memoriaOlhaACada)
	if p := c.m.vista.Load().porta; p != outra {
		t.Fatal("trocou de porta:", outra, p)
	}
}

func TestMemoriaDemoraASubir(t *testing.T) {
	c := novaCenaMemoria(t)
	escrever(t, filepath.Join(c.m.dados, "mudo"), "")
	c.m.Ligar("", c.projeto)
	pid := c.escutando()
	c.passar(memoriaOlhaACada)
	c.quer("parada", "está abrindo")
	c.hora.Add(int64(memoriaSobeEm - time.Second))
	c.passar(memoriaOlhaACada)
	c.quer("parada", "está abrindo")
	c.hora.Add(int64(time.Second))
	c.passar(memoriaOlhaACada)
	c.quer("parada", "não respondeu em 60 segundos")
	if inicioProc(pid) != 0 {
		t.Fatal("a que não respondeu ficou viva")
	}
	c.passar(memoriaReabreEm)
	c.escutando()
	c.passar(memoriaOlhaACada)
	if err := os.Remove(filepath.Join(c.m.dados, "mudo")); err != nil {
		t.Fatal(err)
	}
	c.passar(memoriaOlhaACada)
	c.quer("nossa", "")
	// viva e muda: o agente não pode ser ligado a ela
	escrever(t, filepath.Join(c.m.dados, "mudo"), "")
	c.quer("parada", "não respondeu agora")
}

func TestMemoriaCaiReabreEDesiste(t *testing.T) {
	c := novaCenaMemoria(t)
	pid := c.pronta()
	c.derrubar(pid)
	c.quer("parada", "fechou sozinha")
	c.passar(memoriaReabreEm - time.Millisecond)
	if n := strings.Count(c.ler("chamadas.txt"), " serve "); n != 1 {
		t.Fatal("reabriu antes da hora")
	}
	c.passar(memoriaReabreEm)
	pid = c.escutando()
	c.passar(memoriaOlhaACada)
	c.quer("nossa", "")

	// funcionou bastante: a queda seguinte é a primeira de novo
	c.hora.Add(int64(memoriaFirme))
	escrever(t, filepath.Join(c.m.dados, "cai"), "")
	c.derrubar(pid)
	for i := range memoriaReaberturas {
		c.quer("parada", "Vai reabrir")
		c.passar(memoriaReabreEm)
		if q := c.evento("caiu")["quedas"]; q != i+2 {
			t.Fatal("quedas:", q, "quero", i+2)
		}
	}
	c.quer("parada", "parei de tentar")
	c.quer("parada", c.m.arqSaida())
	if strings.Contains(c.m.Estado("", c.projeto).Motivo, tokenFalso) {
		t.Fatal("token no motivo")
	}
	c.passar(time.Hour)
	c.m.Ligar("", c.projeto) // abrir outro agente não recomeça
	if n := strings.Count(c.ler("chamadas.txt"), " serve "); n != 2+memoriaReaberturas {
		t.Fatal("aberturas:", n)
	}

	if err := os.Remove(filepath.Join(c.m.dados, "cai")); err != nil {
		t.Fatal(err)
	}
	c.m.TentarDeNovo()
	c.escutando()
	c.passar(memoriaOlhaACada)
	c.quer("nossa", "")
	c.m.TentarDeNovo() // aberta: não faz nada
	c.quer("nossa", "")
}

func TestMemoriaPararCancelaAReabertura(t *testing.T) {
	c := novaCenaMemoria(t)
	c.derrubar(c.pronta())
	c.m.Parar(false)
	c.rel.mu.Lock()
	fs := slices.Clone(c.rel.fs)
	c.rel.mu.Unlock()
	for _, f := range fs { // mesmo o relógio que venceu junto com o Parar
		f()
	}
	c.m.TentarDeNovo()
	c.quer("desligada", "")
	if n := strings.Count(c.ler("chamadas.txt"), " serve "); n != 1 {
		t.Fatal("aberturas:", n)
	}
}

func TestMemoriaRecargaReadota(t *testing.T) {
	c := novaCenaMemoria(t)
	pid := c.pronta()
	velha, porta := c.m, c.m.porta
	velha.Parar(true)
	if inicioProc(pid) == 0 {
		t.Fatal("a recarga fechou a memória")
	}
	c.m = c.servidor()
	c.m.porta = portaLivre(t) // a em uso vem do registro
	c.m.Ligar("", c.projeto)
	if p := c.evento("readotou")["pid"]; p != pid {
		t.Fatal(p, pid)
	}
	c.passar(memoriaOlhaACada)
	c.quer("nossa", "")
	if p := c.m.vista.Load().porta; p != porta {
		t.Fatal(p, porta)
	}
	// a readotada continua vigiada
	c.derrubar(pid)
	c.passar(memoriaReabreEm)
	pid = c.escutando()

	// o compasso novo trouxe outra versão: fecha a velha antes de abrir
	c.m.Parar(true)
	c.m = c.servidor()
	c.m.versao.Versao = "9.9.9"
	c.m.Ligar("", c.projeto)
	if novo := c.escutando(); novo == pid || inicioProc(pid) != 0 {
		t.Fatal("a versão velha continuou:", pid, novo)
	}
}

func TestMemoriaPIDDeOutroPrograma(t *testing.T) {
	for _, inicio := range []uint64{0, 1} { // sem a hora no arquivo, e com a hora de outro
		c := novaCenaMemoria(t)
		acabou, fim := procFim()
		p, err := procAbrir(procTeste("dormir"), fim)
		if err != nil {
			t.Fatal(err)
		}
		defer p.Matar()
		if err := gravarJSON(c.m.arqAberta(), memoriaAberta{p.PID(), inicio, c.m.porta, c.m.versao.Versao}); err != nil {
			t.Fatal(err)
		}
		if pid := c.pronta(); pid == p.PID() {
			t.Fatal("readotou o processo de outro programa")
		}
		c.m.Parar(false)
		select {
		case <-acabou:
			t.Fatal("matou o processo de outro programa")
		default:
		}
	}
}

func TestMemoriaSemExeOuTrocado(t *testing.T) {
	c := novaCenaMemoria(t)
	if err := os.Remove(c.m.exe); err != nil { // é um elo do binário de teste: escrever por cima iria no original
		t.Fatal(err)
	}
	escrever(t, c.m.exe, "outro programa")
	if e := c.m.Ligar("", c.projeto); e.Modo != "parada" || !strings.Contains(e.Motivo, "sha256 diferente") {
		t.Fatal(e)
	}
	if err := os.Remove(c.m.exe); err != nil {
		t.Fatal(err)
	}
	c.m.TentarDeNovo()
	c.quer("parada", "falta o programa da memória")
	if pasta, e := c.m.Preparar(context.Background(), "", c.projeto, "proj"); pasta != "" || e.Modo != "parada" {
		t.Fatal(pasta, e)
	}
	if _, err := os.Stat(c.m.dados); err == nil {
		t.Fatal("mexeu na pasta sem ter o programa")
	}
	var v memoriaVersao
	if err := json.Unmarshal(memoriaVersaoJSON, &v); err != nil || v.Versao == "" || len(v.SHA) != 64 {
		t.Fatal("memoria-versao.json:", v, err)
	}
}

func TestMemoriaDaPessoa(t *testing.T) {
	c := novaCenaMemoria(t)
	arq := filepath.Join(c.n.Casa, ".claude", "settings.json")
	escrever(t, arq, `{"enabledPlugins":{"ai-memory@ai-memory":true}}`)
	if pasta, e := c.m.Preparar(context.Background(), "", c.projeto, "proj"); pasta != "" || e.Modo != "do_dono" || e.Motivo == "" {
		t.Fatal(pasta, e)
	}
	c.quer("do_dono", "plugin")
	escrever(t, arq, `{estragado`)
	if e := c.m.Ligar("", c.projeto); e.Modo != "parada" || !strings.Contains(e.Motivo, "settings.json") {
		t.Fatal(e)
	}
	if _, err := os.Stat(c.m.dados); err == nil {
		t.Fatal("abriu a memória do compasso para quem já tem")
	}
}

func TestMemoriaPreparar(t *testing.T) {
	c := novaCenaMemoria(t)
	type resposta struct {
		pasta string
		e     situacaoMemoria
	}
	r := make(chan resposta, 1)
	go func() { // espera a abertura
		pasta, e := c.m.Preparar(context.Background(), "", c.projeto, "meu-proj")
		r <- resposta{pasta, e}
	}()
	c.escutando()
	c.ate("armar o relógio", func() bool { c.passar(memoriaOlhaACada); return c.m.vista.Load().Modo == "nossa" })
	x := <-r
	if x.e.Modo != "nossa" || x.pasta != filepath.Join(c.m.dados, "projetos", "meu-proj") {
		t.Fatal(x)
	}
	if b, _ := os.ReadFile(filepath.Join(x.pasta, ".ai-memory.toml")); string(b) != "workspace = \"default\"\nproject = \"meu-proj\"\n" {
		t.Fatal(string(b))
	}
	if _, e := c.m.Preparar(context.Background(), "", c.projeto, "meu-proj"); e.Modo != "nossa" {
		t.Fatal(e)
	}
	if n := strings.Count(c.ler("chamadas.txt"), " write-page "); n != 1 {
		t.Fatal("o projeto foi criado", n, "vezes")
	}
	for _, s := range []string{"", "..", `a\b`, "a b", "a\"b", "-a"} {
		if pasta, e := c.m.Preparar(context.Background(), "", c.projeto, s); pasta != "" || e.Modo != "parada" {
			t.Fatal(s, pasta, e)
		}
	}
	c.quer("nossa", "") // o nome ruim só atinge aquele agente

	// ctx vencido com a memória abrindo: o agente abre sem ela
	c.m.Parar(false)
	ctx, cancelar := context.WithCancel(context.Background())
	cancelar()
	if pasta, e := c.m.Preparar(ctx, "", c.projeto, "meu-proj"); pasta != "" || e.Modo != "parada" {
		t.Fatal(pasta, e)
	}
}
