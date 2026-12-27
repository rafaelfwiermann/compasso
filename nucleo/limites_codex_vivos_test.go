package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const falaSecreta = "texto-secreto-da-conversa"

// linhaCodex: como o Codex 0.180.0 a grava, com as 5 horas em %. mais troca pedaços.
func linhaCodex(hora time.Time, usado float64, volta time.Time, mais ...string) string {
	l := fmt.Sprintf(`{"timestamp":"%s","ordinal":16,"type":"event_msg","payload":{"type":"token_count","info":{"model_context_window":258400},"rate_limits":{"limit_id":"codex","limit_name":null,"primary":{"used_percent":%v,"window_minutes":300,"resets_at":%d},"secondary":{"used_percent":50.0,"window_minutes":10080,"resets_at":%d},"credits":null,"plan_type":null}}}`,
		hora.UTC().Format("2006-01-02T15:04:05.000Z"), usado, volta.Unix(), volta.Add(48*time.Hour).Unix())
	return strings.NewReplacer(mais...).Replace(l) + "\n"
}

func TestUltimoLimiteCodex(t *testing.T) {
	hora := time.Date(2030, 1, 1, 12, 0, 0, 0, time.UTC)
	volta := hora.Add(time.Hour)
	l := func(usado float64, mais ...string) string { return linhaCodex(hora, usado, volta, mais...) }
	fala := `{"timestamp":"2030-01-01T12:00:00.000Z","type":"response_item","payload":{"type":"message","text":"` + falaSecreta + `"}}` + "\n"
	// a pessoa colou uma linha dessas na conversa: é texto, e não limite
	colada, _ := json.Marshal(map[string]any{"timestamp": hora, "type": "response_item", "payload": map[string]string{"type": "token_count", "text": l(99)}})
	enorme := `{"type":"response_item","payload":"` + strings.Repeat("x", 2*maxLerCodex) + `"}` + "\n"
	for _, x := range []struct {
		nome, texto string
		lido        int
		usado       float64 // negativo = não há o que aproveitar
		ate         int     // negativo = tudo
	}{
		{"vazio", "", 0, -1, 0},
		{"só conversa", fala, 0, -1, -1},
		{"vale o último", l(20) + fala + l(21) + fala, 0, 21, -1},
		{"só o que cresceu", l(20) + fala, len(l(20)), -1, -1},
		{"nada de novo", l(20), len(l(20)), -1, -1},
		{"linha pela metade fica para depois", l(20) + l(21)[:300], 0, 20, len(l(20))},
		{"só uma metade", l(21)[:300], 0, -1, 0},
		{"a metade completada", l(20) + l(21), len(l(20)), 21, -1},
		{"trocado por um menor", l(22), 9000, 22, -1},
		{"antes de uma linha enorme", l(20) + enorme, 0, -1, -1},
		{"depois de uma linha enorme", enorme + l(23), 0, 23, -1},
		{"linha enorme pela metade", l(20) + enorme[:len(enorme)-9], len(l(20)), -1, len(l(20))},
		{"conversa retomada, com números velhos", linhaCodex(hora.Add(-time.Second), 90, volta) + fala, 0, -1, -1},
		{"colada pela pessoa", l(20) + string(colada) + "\n", 0, 20, -1},
		{"limite de um modelo", l(20) + l(80, `"limit_id":"codex"`, `"limit_id":"codex_outro"`), 0, 20, -1},
		{"sem limite na resposta", l(20) + `{"timestamp":"2030-01-01T12:00:00Z","type":"event_msg","payload":{"type":"token_count","rate_limits":null}}` + "\n", 0, 20, -1},
		{"JSON quebrado", l(20) + `{"rate_limits"` + "\n", 0, 20, -1},
		{"outro formato", l(20, `"used_percent":20`, `"used_percent":"vinte"`), 0, -1, -1},
	} {
		if x.ate < 0 {
			x.ate = len(x.texto)
		}
		v, ate, err := ultimoLimiteCodex(strings.NewReader(x.texto), int64(len(x.texto)), int64(x.lido), hora)
		usado := -1.0
		if v != nil {
			usado = *v.H5.Usado
		}
		if err != nil || usado != x.usado || ate != int64(x.ate) {
			t.Errorf("%s: %v até %d (%v), quero %v até %d", x.nome, usado, ate, err, x.usado, x.ate)
		}
	}
	// janelas que não se conhece: quem recusa é a conferência de todos os vivos
	estranha := l(20, `"window_minutes":300`, `"window_minutes":60`, "10080", "90")
	v, _, _ := ultimoLimiteCodex(strings.NewReader(estranha), int64(len(estranha)), 0, hora)
	if v == nil {
		t.Fatal("o formato estranho tem de aparecer, para ir ao log")
	}
	if _, err := v.janelas(hora); err != errVivoEstranho {
		t.Error("janelas desconhecidas:", err)
	}
}

// TestCodexHelper é o Codex de mentira: "abrir <arquivo>" cria ou retoma, e fica com ele aberto até sair; o resto é escrito no
// último aberto. Responde uma linha a cada ordem.
func TestCodexHelper(*testing.T) {
	if os.Getenv("CODEX_HELPER") == "" {
		return
	}
	var f *os.File
	for s := bufio.NewScanner(os.Stdin); s.Scan(); fmt.Println("ok") {
		if arq, ok := strings.CutPrefix(s.Text(), "abrir "); ok {
			_ = os.MkdirAll(filepath.Dir(arq), 0o700)
			f, _ = os.OpenFile(arq, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
		} else {
			_, _ = f.WriteString(s.Text() + "\n")
		}
	}
	os.Exit(0)
}

type codexAbertoFalso struct {
	t       *testing.T
	cmd     *exec.Cmd
	entrada io.WriteCloser
	saida   *bufio.Reader
}

func abrirCodexFalso(t *testing.T) *codexAbertoFalso {
	cmd := exec.Command(os.Args[0], "-test.run=^TestCodexHelper$")
	cmd.Env = append(os.Environ(), "CODEX_HELPER=1")
	entrada, _ := cmd.StdinPipe()
	saida, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	c := &codexAbertoFalso{t, cmd, entrada, bufio.NewReader(saida)}
	t.Cleanup(c.sair)
	return c
}

func (c *codexAbertoFalso) manda(linha string) {
	c.t.Helper()
	if _, err := io.WriteString(c.entrada, strings.TrimSuffix(linha, "\n")+"\n"); err != nil {
		c.t.Fatal(err)
	}
	if _, err := c.saida.ReadString('\n'); err != nil {
		c.t.Fatal(err)
	}
}

func (c *codexAbertoFalso) sair() { _ = c.entrada.Close(); _ = c.cmd.Wait() }

// cenaCodex: CODEX_HOME com espaço e acento, ainda sem a pasta das conversas, e o log guardado.
func cenaCodex(t *testing.T) (c *cenaUso, sessoes string, registro *bytes.Buffer) {
	casa := filepath.Join(t.TempDir(), "cása do João [1]")
	if err := os.Mkdir(casa, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CODEX_HOME", casa)
	registro = &bytes.Buffer{}
	log.SetOutput(registro)
	c = cenaComApp(t)
	t.Cleanup(func() { c.n.Soltar(); c.n.fila.Wait(); log.SetOutput(os.Stderr) }) // antes de a pasta sair
	return c, filepath.Join(casa, "sessions"), registro
}

func (c *cenaUso) abertos(projeto string, codex ...*codexAbertoFalso) {
	c.t.Helper()
	pids := []int{}
	for _, x := range codex {
		pids = append(pids, x.cmd.Process.Pid)
	}
	b, _ := json.Marshal(map[string]any{"projeto": projeto, "pids": pids})
	w := httptest.NewRecorder()
	c.n.abertosCodexHTTP(w, httptest.NewRequest("POST", "/api/ia/codex/abertos", bytes.NewReader(b)))
	if w.Code != 204 {
		c.t.Fatal(w.Code, w.Body)
	}
}

func (c *cenaUso) vigiando() bool {
	c.n.uso.codex.mu.Lock()
	defer c.n.uso.codex.mu.Unlock()
	return c.n.uso.codex.parar != nil
}

func (c *cenaUso) codexMostra(quando, quer string) {
	c.t.Helper()
	ate(c.t, quando+": "+quer, func() bool { return c.daIA(1) == quer })
}

func TestCodexVivoDoComecoAoFim(t *testing.T) {
	c, sessoes, registro := cenaCodex(t)
	volta := c.hora.Add(2 * time.Hour)
	l := func(usado float64) string { return linhaCodex(c.hora, usado, volta) }
	um, dois := abrirCodexFalso(t), abrirCodexFalso(t)
	if c.vigiando() {
		t.Fatal("vigia sem Codex aberto")
	}
	c.abertos(`C:\p`, um)
	c.abertos(`C:\p`, um, dois) // o app repete a lista
	um.manda("abrir " + filepath.Join(sessoes, `2029\12\31\rollout-a.jsonl`))
	um.manda(`{"type":"response_item","payload":"` + falaSecreta + `"}`)
	um.manda(l(20))
	c.codexMostra("a primeira conversa, que cria a pasta", "5 horas=20 semana=50")
	dois.manda("abrir " + filepath.Join(sessoes, `2030\01\01\rollout-b.jsonl`))
	dois.manda(l(21))
	c.codexMostra("o segundo, noutro dia", "5 horas=21 semana=50")
	um.manda(l(20.5))
	um.manda(l(22))
	c.codexMostra("o primeiro de novo", "5 horas=22 semana=50")
	um.manda("abrir " + filepath.Join(sessoes, `2030\01\01\rollout-c.jsonl`))
	um.manda(l(23))
	c.codexMostra("conversa nova no mesmo terminal", "5 horas=23 semana=50")

	c.configurar(`{"uso_ligado":false}`)
	if c.vigiando() {
		t.Fatal("vigia com a leitura desligada")
	}
	c.configurar(`{"uso_ligado":true}`)
	if !c.vigiando() {
		t.Fatal("ligada de novo, não voltou a vigiar")
	}
	um.sair()
	ate(t, "o fim do primeiro", func() bool {
		c.n.uso.codex.mu.Lock()
		defer c.n.uso.codex.mu.Unlock()
		return len(c.n.uso.codex.pids) == 1
	})
	if !c.vigiando() {
		t.Fatal("parou com um ainda aberto")
	}
	dois.sair()
	ate(t, "parar com o último", func() bool { return !c.vigiando() })
	c.n.fila.Wait() // a vigia saiu mesmo
	c.abertos(`C:\p`, dois)
	if c.vigiando() {
		t.Fatal("vigia por um Codex que já saiu")
	}
	if strings.Contains(registro.String(), falaSecreta) {
		t.Fatal("conversa no log")
	}
}

// Só o arquivo que um Codex nosso tem aberto é lido, mesmo com outro na mesma pasta; e com a leitura desligada, nenhum.
func TestCodexVivoSoLeOsNossos(t *testing.T) {
	c, sessoes, registro := cenaCodex(t)
	volta := c.hora.Add(2 * time.Hour)
	nosso, deFora, liberado := abrirCodexFalso(t), abrirCodexFalso(t), abrirCodexFalso(t)
	c.configurar(`{"arquivo_manda":{"C:\\liberado":true}}`)
	arqs := map[*codexAbertoFalso]string{}
	for i, x := range []*codexAbertoFalso{nosso, deFora, liberado} {
		arqs[x] = filepath.Join(sessoes, fmt.Sprintf(`2030\01\01\rollout-%d.jsonl`, i))
		x.manda("abrir " + arqs[x])
		x.manda(linhaCodex(c.hora, 30+float64(i), volta))
	}
	c.abertos(`C:\liberado`, liberado)
	if c.vigiando() {
		t.Fatal("o do projeto liberado conta")
	}
	// à mão, sem a vigia no meio
	h := codexAberto{c.hora.Add(-time.Minute), func() bool { return true }}
	so := func(pids map[int]codexAberto) { c.n.uso.codex.pids = pids }
	so(map[int]codexAberto{nosso.cmd.Process.Pid: h})
	vistos := map[string]*arquivoCodex{}
	ler := func(x *codexAbertoFalso) error { return c.n.lerCodexVivo(usoCodex, arqs[x], vistos) }
	lido := func(x *codexAbertoFalso) bool { a := vistos[arqs[x]]; return a != nil && a.lido > 0 }
	for _, x := range []*codexAbertoFalso{deFora, liberado} {
		if err := ler(x); err != nil || lido(x) || c.daIA(1) != "" {
			t.Fatal("leu o que não é nosso:", err, c.daIA(1))
		}
	}
	c.configurar(`{"uso_ligado":false}`)
	if err := ler(nosso); err != nil || lido(nosso) {
		t.Fatal("leu com a leitura desligada:", err)
	}
	so(nil)
	c.configurar(`{"uso_ligado":true}`)
	so(map[int]codexAberto{nosso.cmd.Process.Pid: h})
	if err := ler(nosso); err != nil || c.daIA(1) != "5 horas=30 semana=50" {
		t.Fatal(err, c.daIA(1))
	}

	// uma conversa de fora retomada num dos nossos passa a contar, sem perguntar de novo a cada linha
	deFora.manda(linhaCodex(c.hora, 31, volta))
	nosso.manda("abrir " + arqs[deFora])
	if err := ler(deFora); err != nil || lido(deFora) {
		t.Fatal("perguntou cedo demais:", err)
	}
	c.passar(olhaForaCodex)
	if err := ler(deFora); err != nil || c.daIA(1) != "5 horas=31 semana=50" {
		t.Fatal(err, c.daIA(1))
	}
	nosso.manda("abrir " + arqs[nosso])

	// junto da leitura completa, com as regras do Claude
	c.volta = volta
	c.passar(time.Second)
	c.leu("a completa", iasConhecidas...)
	manda := func(usado float64, v time.Time, quer string) {
		t.Helper()
		nosso.manda(linhaCodex(c.hora, usado, v))
		if err := ler(nosso); err != nil || c.daIA(1) != quer {
			t.Fatalf("%v: %v %q, quero %q", usado, err, c.daIA(1), quer)
		}
	}
	manda(35, volta, "5 horas=40 semana=50") // menor do que o lido
	manda(41, volta, "5 horas=41 semana=50")
	c.passar(3 * time.Hour)
	manda(1, c.hora.Add(4*time.Hour), "5 horas=1 semana=50")
	manda(41, volta, "5 horas=1 semana=50") // a janela que acabou

	// formato estranho: nem o erro nem o que o app recebe trazem a conversa, e fica o que se sabia
	nosso.manda(linhaCodex(c.hora, 30, c.hora.Add(time.Hour), `"window_minutes":300`, `"window_minutes":7,"x":"`+falaSecreta+`"`, "10080", "9"))
	err := ler(nosso)
	if err == nil || strings.Contains(err.Error(), falaSecreta) || c.daIA(1) != "5 horas=1 semana=50" {
		t.Fatal(err, c.daIA(1))
	}
	resposta, _ := json.Marshal(c.uso())
	if strings.Contains(string(resposta)+registro.String(), falaSecreta) {
		t.Fatal("a conversa saiu")
	}
}

func TestAbertosCodexRecusa(t *testing.T) {
	c := cenaComApp(t)
	for _, corpo := range []string{"", "oi", `{"pids":[1]}`, `{"projeto":"p","pids":[1]}`, `{"projeto":"C:\\p","pids":["a"]}`} {
		w := httptest.NewRecorder()
		c.n.abertosCodexHTTP(w, httptest.NewRequest("POST", "/", strings.NewReader(corpo)))
		if w.Code != 400 {
			t.Errorf("%s: %d", corpo, w.Code)
		}
	}
}

// O de fora que escreve sem parar é perguntado poucas vezes; a pausa na escrita ou um Codex nosso novo fazem perguntar logo.
func TestCodexDeForaPerguntaEspacada(t *testing.T) {
	c, sessoes, _ := cenaCodex(t)
	volta := c.hora.Add(2 * time.Hour)
	deFora := abrirCodexFalso(t)
	arq := filepath.Join(sessoes, `2030\01\01\rollout-a.jsonl`)
	deFora.manda("abrir " + arq)
	vistos := map[string]*arquivoCodex{}
	// escreve, passa o tempo e olha; diz se perguntou quem usa
	olhar := func(depois time.Duration) bool {
		t.Helper()
		c.passar(depois)
		deFora.manda(linhaCodex(c.hora, 30, volta))
		if err := c.n.lerCodexVivo(usoCodex, arq, vistos); err != nil {
			t.Fatal(err)
		}
		return vistos[arq].perguntou.Equal(c.n.uso.leitor.agora())
	}
	if !olhar(0) {
		t.Fatal("arquivo novo: perguntar já")
	}
	for i := time.Second; i < olhaForaCodex; i += time.Second {
		if olhar(time.Second) {
			t.Fatal("perguntou de novo depois de", i)
		}
	}
	if !olhar(time.Second) {
		t.Fatal("não voltou a perguntar")
	}
	if !olhar(pausaCodex) {
		t.Fatal("parou de escrever e voltou: pode ser outro")
	}
	c.n.uso.codex.vez++ // o app abriu mais um
	if !olhar(olhaCodex) {
		t.Fatal("com um Codex nosso novo, perguntar")
	}
}

// O servidor que volta com o Codex já aberto mostra o que ele já tinha gravado, sem esperar outra linha.
func TestCodexVivoJaAberto(t *testing.T) {
	c, sessoes, _ := cenaCodex(t)
	um := abrirCodexFalso(t)
	um.manda("abrir " + filepath.Join(sessoes, `2030\01\01\rollout-a.jsonl`))
	um.manda(linhaCodex(c.hora.Add(time.Hour), 20, c.hora.Add(2*time.Hour))) // a hora dele é depois de o processo abrir
	c.abertos(`C:\p`, um)
	c.codexMostra("o que já estava gravado", "5 horas=20 semana=50")
}
