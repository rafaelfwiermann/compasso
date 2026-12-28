package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unsafe"
)

// Alt+Shift+seta num SendInput só: 6 eventos por toque, a seta estendida, tudo solto no fim.
func TestToques(t *testing.T) {
	if unsafe.Sizeof(uintptr(0)) == 8 && unsafe.Sizeof(entrada{}) != 40 {
		t.Fatalf("INPUT com %d bytes; o SendInput quer 40", unsafe.Sizeof(entrada{}))
	}
	es := toques(0x28, 2)
	if len(es) != 12 {
		t.Fatalf("%d eventos", len(es))
	}
	var got []string
	for _, e := range es[:6] {
		got = append(got, fmt.Sprintf("%x/%d", e.vk, e.flags))
	}
	if s := strings.Join(got, " "); s != "12/0 10/0 28/1 28/3 10/2 12/2" || es[0].tipo != 1 {
		t.Fatal(s)
	}
	if len(toques(0x25, 0)) != 0 {
		t.Fatal("0 toques deveria ser nada")
	}
}

// O painel do dono pelo título da janela, e onde ele fica depois que o worker novo entra.
func TestFocoDepois(t *testing.T) {
	ids := []string{"001-a", "002-b", "003-c"}
	for _, c := range []struct {
		titulo string
		k, p   int
	}{
		{"orquestrador", 0, 0}, // 1º worker divide o orquestrador; o dono no orquestrador fica nele
		{"002-b", 1, 3},        // dono no 2º, o novo entra depois do 1º: o dono passa a ser o 3º
		{"002-b", 2, 2},        // o novo entra depois do próprio painel do dono: ele não anda
		{"001-a", 3, 1},
		{"", 2, 0}, // janela não achada: orquestrador, como antes
	} {
		if p := focoDepois(painelPorTitulo(c.titulo, ids), c.k); p != c.p {
			t.Errorf("%q k=%d: %d, quero %d", c.titulo, c.k, p, c.p)
		}
	}
}

// ajustarWT não tecla sem a janela do núcleo na frente: sem janela é erro; janela fora da frente é pendente.
func TestAjustarNaoRouba(t *testing.T) {
	ps := []passo{{1, "down", 1}}
	if err := ajustarWT("x", 0, nil, ps); err == nil || errors.Is(err, errPendente) {
		t.Fatal("sem janela:", err)
	}
	if err := ajustarWT("x", 1, nil, ps); !errors.Is(err, errPendente) { // um hwnd que nunca está na frente
		t.Fatal("fora da frente:", err)
	}
}

// ---------- arrumador, com o wt falso e o servidor de verdade ----------

func goroutine() string {
	b := make([]byte, 64)
	return strings.Fields(string(b[:runtime.Stack(b, false)]))[1]
}

// wtFalso anota quem chamou o quê; o "painel" é um processo de teste que manda o olá com o id tirado do run.ps1.
type wtFalso struct {
	b  *bancada
	ws string

	mu       sync.Mutex
	gs       map[string]bool // goroutines que mexeram no layout
	abertos  [][]string
	ajustes  [][]string // ids de cada Ajustar
	agentes  map[string]int64
	pendente bool
}

var reAgenteOla = regexp.MustCompile(`"agente":(\d+)`)

func (f *wtFalso) abrir(args []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.gs[goroutine()] = true
	f.abertos = append(f.abertos, args)
	ps1 := args[slices.Index(args, "-File")+1]
	s, err := os.ReadFile(ps1)
	if err != nil {
		return err
	}
	id, _ := strconv.ParseInt(reAgenteOla.FindStringSubmatch(string(s))[1], 10, 64)
	f.agentes[args[slices.Index(args, "--title")+1]] = id
	go func() {
		if cod, corpo := f.b.ola(f.ws, id, f.b.processo(id)); cod != 200 {
			f.b.t.Error("olá:", cod, corpo)
		}
	}()
	return nil
}

func (f *wtFalso) medir(pids []int) ([]Tam, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.gs[goroutine()] = true
	ts := make([]Tam, len(pids))
	for i := range ts {
		ts[i] = Tam{L: 10, C: 80}
	}
	ts[0].L = 40 // o 1º painel grande demais: há o que ajustar
	return ts, nil
}

func (f *wtFalso) ajustar(jan string, _ uintptr, ids []string, ps []passo) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.gs[goroutine()] = true
	if !strings.HasPrefix(jan, "compasso-") || !strings.HasSuffix(jan, "-M1") || len(ps) == 0 {
		f.b.t.Error("ajustar:", jan, ps)
	}
	f.ajustes = append(f.ajustes, slices.Clone(ids))
	if f.pendente {
		return errPendente
	}
	return nil
}

func (f *wtFalso) ate(oque string, ok func() bool) {
	f.b.t.Helper()
	for fim := time.Now().Add(paciencia); time.Now().Before(fim); time.Sleep(5 * time.Millisecond) {
		f.mu.Lock()
		v := ok()
		f.mu.Unlock()
		if v {
			return
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.b.t.Fatalf("não aconteceu: %s; ajustes=%v", oque, f.ajustes)
}

// Abrir divide painéis e fechar ajusta os que sobram, tudo na goroutine do arrumador; o pendente sai na troca de janela.
func TestArrumador(t *testing.T) {
	f := &wtFalso{gs: map[string]bool{}, agentes: map[string]int64{}}
	var a *AbridorWT
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) {
		a = NovoAbridorWT(n)
		a.AbrirWT, a.Medir, a.Ajustar = f.abrir, f.medir, f.ajustar
		a.Janela = func(map[uint32]bool) uintptr { return 0 }
		a.ouvirFrente = func(chan<- struct{}) {}
		a.Assenta = 20 * time.Millisecond
		n.Abridor = a
	})
	f.b = b
	b.semFila()
	r, orq := b.orq(pedidoOrq{})
	f.mu.Lock()
	f.ws = r.WS
	f.mu.Unlock()

	var ids []string
	for i := range 3 {
		ids = append(ids, b.delegar(orq, fmt.Sprintf("pedido numero %d", i)))
		b.ate(r.WS, ids[i], "vivo")
	}
	nomes := make([]string, 3)
	for i, id := range ids {
		nomes[i] = b.ate(r.WS, id, "vivo").SessaoNome
	}
	f.ate("3 painéis ajustados", func() bool { return len(f.ajustes) > 0 && len(f.ajustes[len(f.ajustes)-1]) == 3 })

	f.mu.Lock()
	jan := janelaMissao(b.reg(r.WS).Slug, 1)
	quero := [][]string{{"V", jan}, {"H", jan}, {"H", jan}}
	for i, args := range f.abertos {
		linha := strings.Join(args, " ")
		if !strings.HasPrefix(linha, "-w "+quero[i][1]+" move-focus first") || !slices.Contains(args, "-"+quero[i][0]) ||
			args[slices.Index(args, "--title")+1] != nomes[i] {
			t.Error("args do wt:", linha)
		}
	}
	f.ajustes, f.pendente = nil, true
	f.mu.Unlock()

	// fecha o 2º: sobram 2 painéis, e o ajuste fica pendente
	b.matar(f.agentes[nomes[1]])
	f.ate("ajuste dos 2 que sobraram", func() bool {
		return len(f.ajustes) > 0 && slices.Equal(f.ajustes[len(f.ajustes)-1], []string{nomes[0], nomes[2]})
	})
	time.Sleep(100 * time.Millisecond)
	f.mu.Lock()
	n := len(f.ajustes)
	f.mu.Unlock()
	time.Sleep(200 * time.Millisecond) // nada de laço: sem evento, ninguém insiste
	f.mu.Lock()
	if len(f.ajustes) != n {
		t.Error("insistiu sem evento:", len(f.ajustes), n)
	}
	f.pendente = false
	f.mu.Unlock()
	a.mudou <- struct{}{} // o dono voltou à janela
	f.ate("pendente refeito", func() bool { return len(f.ajustes) == n+1 })

	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.gs) != 1 || f.gs[goroutine()] {
		t.Error("layout fora da goroutine do arrumador:", f.gs)
	}
	var arv arvoreWT
	if err := lerJSON(filepath.Join(b.reg(r.WS).dir, "wt", "paineis-M1.json"), &arv); err != nil || arv.Orq != r.Agente || len(folhas(arv.Raiz)) != 2 {
		t.Error("paineis-M1.json:", arv, err)
	}
}

// O orquestrador abre direto (aba nova na janela da missão), sem passar pelo arrumador.
func TestAbrirOrquestrador(t *testing.T) {
	n := NovoNucleo()
	t.Cleanup(n.Soltar)
	a := NovoAbridorWT(n)
	var args []string
	a.AbrirWT = func(x []string) error { args = x; return nil }
	dir := filepath.Join(t.TempDir(), "O1")
	err := a.Abrir(Comando{Exe: "claude", Cwd: dir}, Abertura{Agente: RegAgente{ID: 7, Papel: "orquestrador", SessaoNome: "orq-p-M2-O1"},
		WS: "w", Slug: "p-dev", Projeto: `C:\p`, Missao: 2, Dir: dir, URL: "http://127.0.0.1:7778"})
	ps1 := filepath.Join(dir, "abrir.ps1")
	quero := `-w compasso-p-dev-M2 new-tab -d C:\p --title orq-p-M2-O1 --suppressApplicationTitle powershell.exe -NoLogo -ExecutionPolicy Bypass -File ` + ps1
	if err != nil || strings.Join(args, " ") != quero {
		t.Fatal(args, err)
	}
	validarPS1(t, ps1)
}

// ---------- run.ps1, rodado de verdade no PowerShell ----------

// TestPainelCLI faz o papel do claude: grava os argumentos que chegaram e o ambiente do compasso.
func TestPainelCLI(t *testing.T) {
	arq := os.Getenv("PAINEL_CLI")
	if arq == "" {
		t.Skip("é o claude falso do TestScriptPS1")
	}
	var env []string
	for _, v := range os.Environ() {
		if strings.HasPrefix(v, "COMPASSO") || strings.HasPrefix(v, "CLAUDE") || strings.HasPrefix(v, "ANTHROPIC_API_KEY=") ||
			strings.HasPrefix(v, "ANTHROPIC_BASE_URL=") || strings.HasPrefix(v, "HTTPS_PROXY=") {
			env = append(env, v)
		}
		if nome, valor, _ := strings.Cut(v, "="); strings.EqualFold(nome, "CODEX_HOME") { // toda grafia que chegar
			env = append(env, "CODEX_HOME="+valor)
		}
	}
	slices.Sort(env)
	j, _ := json.Marshal(map[string][]string{"args": flag.Args(), "env": env})
	_ = os.WriteFile(arq, j, 0o644)
	os.Exit(0)
}

func TestScriptPS1(t *testing.T) {
	args := []string{"simples", "com espaço e acentuação", "it's", "--model", "a[1]", "Bash(git commit *),Bash(git push)", "$HOME `x` ; & | %PATH%", `C:\pasta x\s.json`}
	for _, caso := range []struct {
		nome    string
		codigos []int // respostas do olá, em ordem
		abre    bool
		subiu   int
	}{
		{"503 e depois 200", []int{503, 200}, true, 1},
		{"401 e depois 200", []int{401, 200}, true, 0}, // o servidor que acabou de subir troca a chave
		{"410", []int{410}, false, 0},
		{"409", []int{409}, false, 0},
	} {
		t.Run(caso.nome, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), "it's a dir")
			cli, subiu := filepath.Join(dir, "cli.json"), filepath.Join(dir, "subiu.txt")
			falso := filepath.Join(dir, "nucleo.cmd") // o "nucleo subir"
			if err := os.MkdirAll(dir, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(falso, []byte("@echo %*>>\"%~dp0subiu.txt\"\r\n"), 0o755); err != nil {
				t.Fatal(err)
			}
			var mu sync.Mutex
			var olas []string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				defer mu.Unlock()
				if _, err := os.Stat(cli); err == nil {
					t.Error("a CLI abriu antes do olá")
				}
				corpo, _ := io.ReadAll(r.Body)
				olas = append(olas, r.URL.Path+" "+string(corpo))
				if r.Header.Get(HeaderChave) != "a-do-servidor" {
					t.Error("olá sem a chave do servidor")
				}
				w.WriteHeader(caso.codigos[min(len(olas), len(caso.codigos))-1])
				_, _ = io.WriteString(w, `{"chave":"a-do-agente"}`)
			}))
			defer srv.Close()

			ps1 := filepath.Join(dir, "run.ps1")
			c := Comando{Exe: os.Args[0], Args: append([]string{"-test.run=^TestPainelCLI$", "--"}, args...), Cwd: dir,
				Env: []string{"COMPASSO_URL=" + srv.URL, "COMPASSO_AGENTE=3", `CLAUDE_CONFIG_DIR=C:\it's\claude-2-7f3a`, `CODEX_HOME=C:\it's\codex-2-7f3a`}}
			escrever(t, filepath.Join(dir, "servidor.chave"), "a-do-servidor")
			s := scriptPS1(c, Abertura{Agente: RegAgente{ID: 3}, WS: "w-1", URL: srv.URL}, falso, "7778", filepath.Join(dir, "servidor.chave"))
			if err := os.WriteFile(ps1, []byte(s), 0o644); err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command("powershell.exe", psArgs(ps1)[1:]...)
			cmd.Env = append(os.Environ(), `Codex_Home=D:\outra`, "PAINEL_CLI="+cli, "COMPASSO_VELHO=1", "CLAUDECODE=1", "CLAUDE_CODE_SESSION_ID=x", `CLAUDE_CONFIG_DIR=D:\outra`,
				"ANTHROPIC_API_KEY=inventada", "ANTHROPIC_BASE_URL=inventada", "HTTPS_PROXY=http://proxy.da.empresa")
			out, err := cmd.CombinedOutput()

			mu.Lock()
			defer mu.Unlock()
			if len(olas) != len(caso.codigos) || !regexp.MustCompile(`^/interno/ola \{"ws":"w-1","agente":3,"pid":\d+,"vez":0\}$`).MatchString(olas[0]) ||
				!strings.HasSuffix(olas[len(olas)-1], fmt.Sprintf(`"vez":%d}`, len(olas)-1)) { // cada tentativa diz a sua
				t.Fatalf("olás: %v\n%s", olas, out)
			}
			b, _ := os.ReadFile(subiu)
			if n := strings.Count(string(b), "subir -porta 7778"); n != caso.subiu {
				t.Errorf("subir: %d vez(es) %q", n, b)
			}
			var got map[string][]string
			abriu := lerJSON(cli, &got) == nil
			if abriu != caso.abre || (err == nil) != caso.abre {
				t.Fatalf("abriu=%v err=%v\n%s", abriu, err, out)
			}
			if !abriu {
				return
			}
			if !slices.Equal(got["args"], args) {
				t.Errorf("args: %q", got["args"])
			}
			// o proxy da empresa continua; a chave e o endereço que cobrariam saem; a conta é a do comando, e não a do Windows
			if env := []string{`CLAUDE_CONFIG_DIR=C:\it's\claude-2-7f3a`, `CODEX_HOME=C:\it's\codex-2-7f3a`, "COMPASSO_AGENTE=3", "COMPASSO_CHAVE=a-do-agente", "COMPASSO_URL=" + srv.URL, "HTTPS_PROXY=http://proxy.da.empresa"}; !slices.Equal(got["env"], env) {
				t.Errorf("env: %q", got["env"])
			}
		})
	}
}

// Real (NUCLEO_FOCO_REAL=1, wt instalado): numa janela de teste própria, o split devolve a janela que estava na frente
// e o ajuste não tecla com o dono fora. Rode com outra janela na frente (ex.: o editor) e sem digitar durante o teste.
// O log mostra as trocas de frente e quanto tempo o wt ficou com ela (medido aqui: 2 tomadas, 28 a 117 ms no total).
func TestFocoReal(t *testing.T) {
	if os.Getenv("NUCLEO_FOCO_REAL") == "" {
		t.Skip("defina NUCLEO_FOCO_REAL=1 para mexer no Windows Terminal de verdade")
	}
	dir, err := os.MkdirTemp("", "nucleo-foco-") // fora do t.TempDir: os painéis seguram a pasta até morrer
	if err != nil {
		t.Fatal(err)
	}
	jan := fmt.Sprintf("nucleo-teste-foco-%d", os.Getpid())
	antes := frente()
	pidArq := filepath.Join(dir, "pid")
	lerPid := func(arq string) int {
		b, _ := os.ReadFile(arq)
		pid, _ := strconv.Atoi(strings.TrimSpace(strings.TrimPrefix(string(b), "\uFEFF")))
		return pid
	}
	if err := exec.Command("wt.exe", "-w", jan, "new-tab", "-d", dir, "powershell.exe", "-NoLogo", "-NoExit", "-Command", "Set-Content '"+pidArq+"' $PID").Start(); err != nil {
		t.Fatal(err)
	}
	pid := 0
	for fim := time.Now().Add(paciencia); pid == 0 && time.Now().Before(fim); time.Sleep(100 * time.Millisecond) {
		pid = lerPid(pidArq)
	}
	if pid == 0 {
		t.Fatal("o painel não gravou o pid")
	}
	run, pid2Arq := filepath.Join(dir, "run.ps1"), filepath.Join(dir, "pid2")
	t.Cleanup(func() {
		for _, p := range []int{pid, lerPid(pid2Arq)} {
			if p > 0 {
				_ = exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(p)).Run()
			}
		}
	})
	if frente() != antes { // a janela nova pode vir para a frente: devolvo antes de medir
		porNaFrente(antes)
		time.Sleep(300 * time.Millisecond)
	}
	nosso := janelaDe(map[uint32]bool{uint32(pid): true})
	if nosso == 0 || frente() == nosso {
		t.Fatalf("janela de teste %x, frente %x", nosso, frente())
	}
	_ = os.WriteFile(run, []byte("Set-Content '"+pid2Arq+"' $PID\r\nStart-Sleep 30\r\n"), 0o644)

	// amostra a frente a cada 1 ms durante o split: quanto tempo o wt ficou com ela
	var fora time.Duration
	var trocas []string
	parar, feito := make(chan struct{}), make(chan struct{})
	ini := time.Now()
	go func() {
		defer close(feito)
		vista := antes
		for ult := time.Now(); ; time.Sleep(time.Millisecond) {
			select {
			case <-parar:
				return
			default:
			}
			h := frente()
			if h == nosso {
				fora += time.Since(ult)
			}
			if h != vista {
				vista = h
				trocas = append(trocas, fmt.Sprintf("%v:%x", time.Since(ini).Round(time.Millisecond), h))
			}
			ult = time.Now()
		}
	}()
	if err := abrirWT(argsWT(0, 0, "V", jan, dir, "teste-foco", run)); err != nil {
		t.Fatal(err)
	}
	devolverQuandoTomar(antes, nosso, "teste-foco", 3*time.Second)
	t.Logf("o split voltou em %v", time.Since(ini))
	time.Sleep(3 * time.Second)
	close(parar)
	<-feito
	t.Logf("o wt ficou com a frente por ~%v no total; trocas (antes=%x, núcleo=%x): %v", fora, antes, nosso, trocas)
	if frente() == nosso { // o dono pode ter trocado de programa por conta própria: só o wt na frente é falha
		t.Fatal("a frente ficou com a janela do núcleo")
	}
	if err := ajustarWT(jan, nosso, nil, []passo{{1, "down", 1}}); !errors.Is(err, errPendente) {
		t.Fatal("ajustarWT com o dono fora:", err)
	}
}
