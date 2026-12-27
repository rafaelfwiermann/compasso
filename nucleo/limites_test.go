package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// ---------- saídas inventadas, no formato real ----------

const usoEmail = "fulano@exemplo.com"

// claudeFalso: o stream-json do /usage, com os limites dados.
func claudeFalso(limites string) string {
	return `{"type":"system","subtype":"init","cwd":"C:\\Users\\` + usoEmail + `","model":"claude-haiku-5-5","mcp_servers":[],"apiKeySource":"none"}
{"type":"assistant","message":{"model":"<synthetic>","content":[{"type":"text","text":"conta ` + usoEmail + `"}],"usage":{"input_tokens":0,"output_tokens":0}},"usage_report":{"session":{"total_cost_usd":0},"rate_limits":{"limits":[` + limites + `],"extra_usage":{"is_enabled":false}}}}
{"type":"result","subtype":"success","num_turns":0,"usage":{"input_tokens":0,"output_tokens":0},"modelUsage":{}}
`
}

const (
	claude5h     = `{"kind":"session","group":"session","percent":44,"resets_at":"2030-01-01T20:50:00+00:00","scope":null}`
	claudeSemana = `{"kind":"weekly_all","group":"weekly","percent":100,"resets_at":"2030-01-05T23:00:00+00:00","scope":null}`
	claudeModelo = `{"kind":"weekly_scoped","group":"weekly","percent":0,"resets_at":null,"scope":{"model":{"display_name":"Fable"},"surface":null}}`
)

func codexFalso(primary, secondary string) string {
	l := `{"limitId":"codex","limitName":null,"primary":` + primary + `,"secondary":` + secondary +
		`,"credits":{"hasCredits":false,"unlimited":false,"balance":"0"},"planType":"plus"}`
	return `{"id":1,"result":{"accountId":"` + usoEmail + `","rateLimits":` + l + `,"rateLimitsByLimitId":{"codex":` + l + `}}}`
}

const (
	codex5h     = `{"usedPercent":100,"windowDurationMins":300,"resetsAt":1893530000}`
	codexSemana = `{"usedPercent":14,"windowDurationMins":10080,"resetsAt":1893900000}`
)

func agyFalso(buckets string) string {
	return `{"conversation_id":"","status":"SUCCESS","response":"conta ` + usoEmail + `","num_turns":0,` +
		`"usage":{"input_tokens":0,"output_tokens":0,"total_tokens":0},"command":{"name":"usage","data":{"account":"` + usoEmail + `",` +
		`"groups":[{"name":"Gemini Models","buckets":[` + buckets + `]}]}}}`
}

const agySemana = `{"id":"gemini-weekly","window":"weekly","remaining_fraction":0.8592687,"reset_time":"2030-01-05T00:04:49Z"}`

// janelasEmTexto: as janelas numa linha, para comparar.
func janelasEmTexto(d dadosUso) string {
	var s []string
	for _, j := range d.janelas {
		s = append(s, strings.TrimSpace(fmt.Sprintf("%s %s", j.Nome, j.Grupo))+"="+strconv.FormatFloat(j.Usado, 'f', -1, 64))
	}
	if d.usoPago != nil {
		s = append(s, fmt.Sprintf("pago=%v", *d.usoPago))
	}
	return strings.Join(s, ", ")
}

func TestLerUso(t *testing.T) {
	ler := map[string]func(string) (dadosUso, error){
		usoClaude: func(s string) (dadosUso, error) { return lerUsoClaude(strings.NewReader(s)) },
		usoCodex:  func(s string) (dadosUso, error) { return lerUsoCodex([]byte(s)) },
		usoAntigravity: func(s string) (dadosUso, error) {
			return lerUsoAntigravity(strings.NewReader(s))
		},
	}
	for _, c := range []struct {
		nome, ia, saida, janelas string
		err                      error
	}{
		{"claude normal e no teto", usoClaude, claudeFalso(claude5h + "," + claudeSemana + "," + claudeModelo), "5 horas=44, semana=100, semana Fable=0, pago=false", nil},
		{"claude sem 5 horas", usoClaude, claudeFalso(claudeSemana), "semana=100, pago=false", nil},
		{"claude sem login: não há usage_report", usoClaude, `{"type":"assistant","message":{"model":"<synthetic>"}}` + "\n" + `{"type":"result","num_turns":0}`, "", errFormato},
		{"claude formato novo", usoClaude, claudeFalso(`{"kind":"session","percent":"44%"}`), "", errFormato},
		{"claude sem a porcentagem", usoClaude, claudeFalso(`{"kind":"session"},` + claudeSemana), "semana=100, pago=false", nil},
		{"claude limite de modelo sem nome", usoClaude, claudeFalso(`{"kind":"weekly_scoped","group":"weekly","percent":9,"scope":{"model":{"display_name":"` + usoEmail + `"}}},` + claudeSemana), "semana=100, pago=false", nil},
		{"claude imprime lixo no meio", usoClaude, "lixo\n{meio\n" + claudeFalso(claude5h), "5 horas=44, pago=false", nil},
		{"claude gastou tokens", usoClaude, `{"type":"assistant","message":{"model":"<synthetic>","usage":{"output_tokens":3}}}`, "", errGastou},
		{"claude chamou um modelo", usoClaude, `{"type":"assistant","message":{"model":"claude-haiku-5-5"}}`, "", errGastou},

		{"codex normal e no teto", usoCodex, codexFalso(codex5h, codexSemana), "5 horas=100, semana=14, pago=false", nil},
		{"codex sem 5 horas", usoCodex, codexFalso(codexSemana, "null"), "semana=14, pago=false", nil},
		{"codex só com rateLimits", usoCodex, `{"id":1,"result":{"rateLimits":{"primary":` + codex5h + `}}}`, "5 horas=100", nil},
		{"codex com crédito e limite à parte", usoCodex, `{"id":1,"result":{"rateLimitsByLimitId":{"codex":{"primary":` + codexSemana +
			`,"credits":{"hasCredits":true}},"spark":{"limitName":"Spark","primary":{"usedPercent":2,"windowDurationMins":4320}}}}}`, "semana=14, 3 dias Spark=2, pago=true", nil},
		{"codex sem login", usoCodex, `{"id":1,"error":{"code":-32600,"message":"codex account authentication required to read rate limits"}}`, "", errSemLogin},
		{"codex sem internet", usoCodex, `{"id":1,"error":{"code":-32603,"message":"failed to fetch ` + usoEmail + `"}}`, "", errSemConsulta},
		{"codex formato novo", usoCodex, `{"id":1,"result":{"limits":[]}}`, "", errFormato},
		{"codex lixo", usoCodex, "lixo", "", errFormato},

		{"antigravity normal", usoAntigravity, "aviso\n" + agyFalso(agySemana), "semana Gemini Models=14.1", nil},
		{"antigravity no teto", usoAntigravity, agyFalso(`{"window":"5h","remaining_fraction":0}`), "5 horas Gemini Models=100", nil},
		{"antigravity campo ausente: a janela some", usoAntigravity, agyFalso(`{"window":"5h","reset_time":"2030-01-01T00:00:00Z"},` + agySemana), "semana Gemini Models=14.1", nil},
		{"antigravity sem login", usoAntigravity, `{"status":"ERROR","error":"Please sign in as ` + usoEmail + `"}`, "", errSemLogin},
		{"antigravity formato novo", usoAntigravity, `{"status":"SUCCESS","command":{"name":"usage","data":{}}}`, "", errFormato},
		{"antigravity lixo", usoAntigravity, "lixo", "", errFormato},
		{"antigravity gastou tokens", usoAntigravity, `{"status":"SUCCESS","num_turns":1,"usage":{"total_tokens":900}}`, "", errGastou},
	} {
		d, err := ler[c.ia](c.saida)
		if !errors.Is(err, c.err) || janelasEmTexto(d) != c.janelas {
			t.Errorf("%s: %q, %v; queria %q, %v", c.nome, janelasEmTexto(d), err, c.janelas, c.err)
		}
		// o e-mail não pode sair em nada: nem nos dados, nem no motivo
		l := leitorFalso(func(context.Context, string) (dadosUso, error) { return d, err }, func() time.Time { return time.Unix(0, 0) })
		b, e := json.Marshal(l.Ler(c.ia))
		if e != nil || strings.Contains(string(b), "@") || strings.Contains(fmt.Sprint(err), "@") {
			t.Errorf("%s: vazou: %s %v %v", c.nome, b, err, e)
		}
	}
}

// ---------- quando ler ----------

func leitorFalso(rodar func(context.Context, string) (dadosUso, error), agora func() time.Time) *LeitorLimites {
	l := NovoLeitorLimites()
	l.rodar, l.agora, l.instalado = rodar, agora, func(string) bool { return true }
	return l
}

func TestLeitorRecuoVelhoEVolta(t *testing.T) {
	agora := time.Date(2030, 1, 1, 12, 0, 0, 0, time.UTC)
	var falha error
	vezes := 0
	l := leitorFalso(func(_ context.Context, ia string) (dadosUso, error) {
		vezes++
		if falha != nil {
			return dadosUso{}, falha
		}
		return dadosUso{janelas: []JanelaUso{{Nome: janela5h, Usado: 50, Volta: agora.Add(2 * time.Hour)}, {Nome: janelaSemana, Usado: 20}}}, nil
	}, func() time.Time { return agora })

	if u := l.Ultima(usoClaude); u.SemLeitura != "Não lida" || u.Velha || vezes != 0 {
		t.Fatalf("antes de ler: %+v, %d", u, vezes)
	}
	if u := l.Ler(usoClaude); u.SemLeitura != "" || u.Velha || len(u.Janelas) != 2 || !u.Quando.Equal(agora) {
		t.Fatalf("leitura: %+v", u)
	}
	lido := agora
	agora = agora.Add(usoSemAgente + usoFolga)
	if u := l.Ultima(usoClaude); u.Velha {
		t.Fatalf("dentro do intervalo e da folga não é velha: %+v", u)
	}
	agora = agora.Add(time.Second)
	if u := l.Ultima(usoClaude); !u.Velha || len(u.Janelas) != 2 {
		t.Fatalf("depois do intervalo e da folga é velha: %+v", u)
	}

	falha = errSemConsulta
	for i, espera := range []time.Duration{10 * time.Minute, 20 * time.Minute, time.Hour, time.Hour} {
		antes := vezes
		u := l.Ler(usoClaude)
		if vezes != antes+1 || !u.Velha || !u.Quando.Equal(lido) || u.SemLeitura != "Sem resposta. Tento de novo sozinho" {
			t.Fatalf("falha %d: %d vezes, %+v", i, vezes-antes, u)
		}
		agora = agora.Add(espera - time.Second)
		if l.Ler(usoClaude); vezes != antes+1 {
			t.Fatalf("falha %d: leu antes do fim do recuo de %v", i, espera)
		}
		agora = agora.Add(time.Second)
	}

	// 2h depois da leitura boa a janela de 5 horas voltou: o número antigo some
	if u := l.Ultima(usoClaude); len(u.Janelas) != 1 || u.Janelas[0].Nome != janelaSemana || !u.Velha {
		t.Fatalf("depois da volta: %+v", u)
	}
	falha = context.DeadlineExceeded
	if u := l.Ler(usoClaude); u.SemLeitura != "Sem resposta. Tento de novo sozinho" {
		t.Fatalf("prazo: %+v", u)
	}
	falha, agora = nil, agora.Add(time.Hour)
	if u := l.Ler(usoClaude); u.SemLeitura != "" || u.Velha {
		t.Fatalf("voltou a ler: %+v", u)
	}

	falha = errGastou
	l.Ler(usoClaude)
	antes := vezes
	agora, falha = agora.Add(48*time.Hour), nil
	if u := l.Ler(usoClaude); vezes != antes || u.SemLeitura != "Parei de ler: a leitura gastou tokens. Volta ao reabrir o compasso" {
		t.Fatalf("depois de gastar não lê mais: %d %+v", vezes-antes, u)
	}
	if u := l.Ler(usoCodex); vezes != antes+1 || u.SemLeitura != "" {
		t.Fatalf("a outra IA segue: %+v", u)
	}
	if u := l.Ler("outra"); u.SemLeitura != "IA desconhecida" {
		t.Fatalf("%+v", u)
	}
}

func TestLeitorUmaPorVezEParar(t *testing.T) {
	entrou, solta := make(chan struct{}, 9), make(chan struct{})
	l := leitorFalso(func(ctx context.Context, ia string) (dadosUso, error) {
		entrou <- struct{}{}
		select {
		case <-solta:
			return dadosUso{janelas: []JanelaUso{{Nome: janelaSemana, Usado: 1}}}, nil
		case <-ctx.Done():
			return dadosUso{}, ctx.Err()
		}
	}, time.Now)
	var wg sync.WaitGroup
	var res UsoIA
	wg.Go(func() { res = l.Ler(usoClaude) })
	<-entrou
	// com a primeira parada lá dentro, a segunda volta na hora sem abrir outro programa
	if u := l.Ler(usoClaude); u.SemLeitura != "Não lida" || len(entrou) != 0 {
		t.Fatalf("duas leituras ao mesmo tempo: %d %+v", len(entrou), u)
	}
	close(solta)
	wg.Wait()
	if len(res.Janelas) != 1 {
		t.Fatalf("%+v", res)
	}

	solta = make(chan struct{}) // a próxima leitura só sai pelo Parar
	wg.Go(func() { res = l.Ler(usoCodex) })
	<-entrou
	l.Parar()
	wg.Wait()
	if res.SemLeitura != "Não lida" {
		t.Fatalf("parar não é falha: %+v", res)
	}
	if l.Ler(usoAntigravity); len(entrou) != 0 {
		t.Fatal("leu depois do Parar")
	}
}

// ---------- o programa de verdade (falso) ----------

// TestProgramaUsoFalso não testa nada: é o "programa" que os testes de conversar abrem.
func TestProgramaUsoFalso(t *testing.T) {
	switch os.Getenv("NUCLEO_TESTE_USO") {
	case "":
		return
	case "trava": // abre um filho e não responde
		filho := exec.Command(os.Args[0])
		filho.Env = append(os.Environ(), "NUCLEO_TESTE_DORME=1")
		if err := filho.Start(); err != nil {
			os.Exit(1)
		}
		arq := os.Getenv("NUCLEO_TESTE_PID")
		_ = os.WriteFile(arq+".tmp", []byte(strconv.Itoa(filho.Process.Pid)), 0o600)
		_ = os.Rename(arq+".tmp", arq)
		time.Sleep(time.Minute)
	case "lixo":
		for range 2000 {
			fmt.Println("lixo {[ " + usoEmail)
		}
	case "codex": // só responde o que foi pedido, na ordem, e sai quando a entrada fecha
		in := bufio.NewScanner(os.Stdin)
		for in.Scan() {
			switch {
			case strings.Contains(in.Text(), `"initialize"`):
				fmt.Println("lixo\n" + `{"method":"remoteControl/status/changed"}` + "\n" + `{"id":0,"result":{}}`)
			case strings.Contains(in.Text(), "rateLimits/read"):
				fmt.Println(codexFalso(codex5h, codexSemana))
			}
		}
	}
	os.Exit(0)
}

func conversarFalso(ctx context.Context, t *testing.T, modo string, fala func(io.WriteCloser, io.Reader) (dadosUso, error), env ...string) (dadosUso, error) {
	t.Helper()
	env = append(append(os.Environ(), "NUCLEO_TESTE_USO="+modo), env...)
	return conversar(ctx, os.Args[0], []string{"-test.run=^TestProgramaUsoFalso$"}, env, t.TempDir(), fala)
}

func TestConversar(t *testing.T) {
	ctx, cancelar := context.WithTimeout(context.Background(), paciencia)
	defer cancelar()
	d, err := conversarFalso(ctx, t, "codex", falarCodex)
	if err != nil || janelasEmTexto(d) != "5 horas=100, semana=14, pago=false" {
		t.Fatalf("codex: %q %v", janelasEmTexto(d), err)
	}
	for nome, fala := range map[string]func(io.WriteCloser, io.Reader) (dadosUso, error){
		"claude": soLer(lerUsoClaude), "antigravity": soLer(lerUsoAntigravity), "codex": falarCodex,
	} {
		if _, err := conversarFalso(ctx, t, "lixo", fala); !errors.Is(err, errFormato) {
			t.Fatalf("lixo no %s: %v", nome, err)
		}
	}
}

// O prazo pode vencer junto: quem gastou continua marcado como gasto.
func TestConversarGastoNoPrazoContinuaGasto(t *testing.T) {
	ctx, cancelar := context.WithCancel(context.Background())
	defer cancelar()
	_, err := conversarFalso(ctx, t, "lixo", func(io.WriteCloser, io.Reader) (dadosUso, error) {
		cancelar()
		return dadosUso{}, errGastou
	})
	if !errors.Is(err, errGastou) {
		t.Fatal(err)
	}
}

func TestConversarTravadoMorreComOFilho(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "pid")
	ctx, cancelar := context.WithCancel(context.Background())
	defer cancelar()
	fim := make(chan error, 1)
	go func() {
		_, err := conversarFalso(ctx, t, "trava", soLer(lerUsoClaude), "NUCLEO_TESTE_PID="+arq)
		fim <- err
	}()
	var filho syscall.Handle
	for limite := time.Now().Add(paciencia); filho == 0; time.Sleep(10 * time.Millisecond) {
		if b, err := os.ReadFile(arq); err == nil {
			pid, _ := strconv.Atoi(string(b))
			if filho, err = syscall.OpenProcess(syscall.SYNCHRONIZE, false, uint32(pid)); err != nil {
				t.Fatal(err)
			}
		} else if time.Now().After(limite) {
			t.Fatal("o programa falso não abriu o filho")
		}
	}
	defer syscall.CloseHandle(filho)
	cancelar() // é o que o prazo e o Parar fazem
	select {
	case err := <-fim:
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(paciencia):
		t.Fatal("conversar não voltou")
	}
	if r, _ := syscall.WaitForSingleObject(filho, pacienciaMs); r != syscall.WAIT_OBJECT_0 {
		t.Fatal("o filho do programa ficou vivo")
	}
}

// ---------- ambiente e programa ----------

func TestEnvLeitura(t *testing.T) {
	env := envLeitura([]string{"PATH=x", "CODEX_HOME=y", "USERPROFILE=z", "ANTHROPIC_API_KEY=1", "OPENAI_API_KEY=1", "OpenAI_Base_Url=1",
		"GEMINI_API_KEY=1", "GOOGLE_API_KEY=1", "CODEX_API_KEY=1", "CLAUDECODE=1", "CLAUDE_CODE_OAUTH_TOKEN=1", "COMPASSO_AGENTE=1",
		"AI_MEMORY_SERVER_URL=1", "GITHUB_TOKEN=1", "GOOGLE_APPLICATION_CREDENTIALS=1",
		"GOOGLE_GEMINI_BASE_URL=1", "GOOGLE_VERTEX_BASE_URL=1", "GOOGLE_GENAI_USE_VERTEXAI=1", "AGY_ADC_AUTH=1"})
	quer := []string{"PATH=x", "CODEX_HOME=y", "USERPROFILE=z", "DISABLE_AUTOUPDATER=1", "AGY_CLI_DISABLE_AUTO_UPDATE=1"}
	if !slices.Equal(env, quer) {
		t.Fatal(env)
	}
}

func TestAcharProgramasDeUso(t *testing.T) {
	raiz := filepath.Join(t.TempDir(), "com espaço e acento")
	criar := func(rel string) string {
		f := filepath.Join(raiz, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(f), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(f, nil, 0o600); err != nil {
			t.Fatal(err)
		}
		return f
	}
	for _, v := range []string{"PATH", "USERPROFILE", "LOCALAPPDATA", "COMPASSO_APP_CLAUDE"} {
		t.Setenv(v, "")
	}
	if acharClaudeUso()+acharCodexUso()+acharAgyUso() != "" {
		t.Fatal("achou sem ter")
	}
	if _, err := rodarLeitura(context.Background(), usoCodex); !errors.Is(err, errSemPrograma) {
		t.Fatal(err)
	}
	criar("npm/claude.cmd")
	criar("npm/codex.cmd")
	claude := criar("npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe")
	codex := criar("npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe")
	agy := criar("local/agy/bin/agy.exe")
	t.Setenv("PATH", `relativa;"`+filepath.Join(raiz, "npm")+`"`)
	t.Setenv("LOCALAPPDATA", filepath.Join(raiz, "local"))
	if c, x, a := acharClaudeUso(), acharCodexUso(), acharAgyUso(); c != claude || x != codex || a != agy {
		t.Fatal(c, x, a)
	}
	t.Setenv("COMPASSO_APP_CLAUDE", filepath.Join(raiz, "nada.exe"))
	if f := acharClaudeUso(); f != "" {
		t.Fatal("variável apontando para o nada não cai em outro:", f)
	}
}

// TestUsoReal lê as três IAs deste computador (0 tokens) e mostra só porcentagens e horas:
// $env:NUCLEO_TESTE_USO_REAL=1; go test -run TestUsoReal -v
func TestUsoReal(t *testing.T) {
	if os.Getenv("NUCLEO_TESTE_USO_REAL") == "" {
		t.Skip("só a pedido: usa os programas e a conta deste computador")
	}
	iasDaMaquina(t)
	l := NovoLeitorLimites()
	defer l.Parar()
	for _, ia := range []string{usoClaude, usoCodex, usoAntigravity} {
		comeco := time.Now()
		b, err := json.Marshal(l.Ler(ia))
		t.Logf("%.1fs %s %v", time.Since(comeco).Seconds(), b, err)
	}
}

func TestFraseSemLeitura(t *testing.T) {
	for _, c := range []struct {
		err  error
		quer string
	}{
		{errFormato, "Sem leitura"},
		{errSemLogin, "Sem login. Entre na conta da sua assinatura: chave paga do Windows não é usada"},
		{errSemPrograma, "Codex " + errSemPrograma.Error()},
	} {
		if tem := fraseSemLeitura("Codex", c.err); tem != c.quer {
			t.Errorf("%v: %q, quero %q", c.err, tem, c.quer)
		}
	}
}

func TestLeitorLogDaFalha(t *testing.T) {
	var saiu bytes.Buffer
	antes := log.Writer()
	log.SetOutput(&saiu)
	defer log.SetOutput(antes)

	hora := time.Date(2030, 1, 1, 12, 0, 0, 0, time.UTC)
	var falha error
	l := leitorFalso(func(context.Context, string) (dadosUso, error) {
		return dadosUso{janelas: []JanelaUso{{Nome: janela5h}}}, falha
	}, func() time.Time { return hora })
	abrir := &os.PathError{Op: "fork/exec", Path: `C:\Users\` + usoEmail + `\claude.exe`, Err: syscall.ERROR_ACCESS_DENIED}
	for _, err := range []error{nil, errSemConsulta, errSemConsulta, context.DeadlineExceeded,
		fmt.Errorf("não abriu: %w", abrir), errors.New(usoEmail), nil, nil} {
		falha = err
		hora = hora.Add(2 * time.Hour)
		l.Ler(usoClaude)
	}

	texto := saiu.String()
	quer := []string{errSemConsulta.Error(), "passou do prazo", "não abriu o programa: " + syscall.ERROR_ACCESS_DENIED.Error(),
		"não abriu o programa", "voltei a ler"}
	linhas := strings.Split(strings.TrimSpace(texto), "\n")
	if len(linhas) != len(quer) || strings.Contains(texto, usoEmail) {
		t.Fatalf("log:\n%s", texto)
	}
	for i, linha := range linhas {
		if !strings.Contains(linha, "Claude Code") || !strings.HasSuffix(linha, quer[i]) {
			t.Fatalf("linha %d: %q, quero %q", i, linha, quer[i])
		}
	}
}
