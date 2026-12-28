package main

// Duas contas de mentira da mesma IA: a configuração delas, a leitura, o número vivo, o teto, a fila e a volta, cada um por conta.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

const duasDeCada = `{"claude":[{"id":"claude-2-7f3a","nome":"Pessoal"}],"codex":[{"id":"codex-2-7f3a","nome":"Pessoal"}]}`

func porContas(t *testing.T, n *Nucleo, contas string) {
	t.Helper()
	regOk(n.mudarConfig(map[string]json.RawMessage{"contas": json.RawMessage(contas)}))(t)
}

// naConta põe o agente noutra conta sem passar pela abertura.
func (b *bancada) naConta(ws string, id int64, conta string) {
	b.t.Helper()
	regOk(b.reg(ws).reg.db.Exec("UPDATE agente SET conta = ? WHERE id = ?", conta, id))(b.t)
}

func janela5hEm(pct float64, volta time.Time) []JanelaUso {
	return []JanelaUso{{Nome: janela5h, Usado: pct, Volta: volta.UTC()}}
}

// ---------- a configuração ----------

func TestContasNaConfiguracao(t *testing.T) {
	const boa = `{"id":"claude-3-7f3a","nome":"Empresa","teto_5h_pct":60}`
	for _, x := range []struct{ nome, contas, ficam, diz string }{
		{"boas", `{"claude":[{"id":"claude-2-7f3a","nome":"Pessoal"},` + boa + `],"codex":[{"id":"codex-2-7f3a","nome":"X","tirada":true}]}`, "claude-2-7f3a claude-3-7f3a codex-2-7f3at", ""},
		{"id com caminho", `{"claude":[{"id":"..\\claude-2-7f3a","nome":"P"},` + boa + `]}`, "claude-3-7f3a", "a 1ª conta do claude ficou de fora"},
		{"id de outra IA", `{"claude":[{"id":"codex-2-7f3a","nome":"P"},` + boa + `]}`, "claude-3-7f3a", "esperava um id como claude-2-7f3a"},
		{"o da conta do programa", `{"claude":[{"id":"claude","nome":"P"},{"id":"claude-1-7f3a","nome":"P"},` + boa + `]}`, "claude-3-7f3a", "a 2ª conta"},
		{"repetido", `{"claude":[` + boa + `,` + boa + `]}`, "claude-3-7f3a", "a 2ª conta do claude ficou de fora"},
		{"id que não é texto", `{"claude":[{"id":7},` + boa + `]}`, "claude-3-7f3a", "não dá para entender"},
		{"nome com e-mail", `{"claude":[{"id":"claude-2-7f3a","nome":"` + usoEmail + `"},` + boa + `]}`, "claude-2-7f3a claude-3-7f3a", "está sem nome"},
		{"teto fora da faixa", `{"claude":[{"id":"claude-2-7f3a","nome":"P","teto_5h_pct":10},` + boa + `]}`, "claude-2-7f3a claude-3-7f3a", "segue o teto da IA"},
		{"IA que só tem uma", `{"antigravity":[{"id":"antigravity-2","nome":"P"}],"claude":[` + boa + `]}`, "claude-3-7f3a", "só claude e codex"},
		{"lista que não é lista", `{"codex":"` + usoEmail + `","claude":[` + boa + `]}`, "claude-3-7f3a", "só claude e codex"},
		{"nada que sirva", `"` + usoEmail + `"`, "", "esperava um objeto"},
	} {
		n := NovoNucleo()
		n.Casa = t.TempDir()
		escrever(t, n.arqConfig(), `{"uso_a_cada_min":7,"contas":`+x.contas+`}`)
		for range 2 { // a segunda leitura já tem uma configuração boa de reserva
			c := n.config()
			var ficam []string
			for _, ia := range iasConhecidas {
				for _, y := range c.Contas[ia] {
					ficam = append(ficam, y.ID+map[bool]string{true: "t"}[y.Tirada])
				}
			}
			if s := strings.Join(ficam, " "); s != x.ficam || c.UsoACadaMin != 7 || (c.Estragado == "") != (x.diz == "") || !strings.Contains(c.Estragado, x.diz) {
				t.Errorf("%s: %q, %q", x.nome, s, c.Estragado)
			}
			if b, _ := json.Marshal(c); strings.Contains(string(b), usoEmail) {
				t.Errorf("%s: o e-mail saiu: %s", x.nome, b)
			}
		}
		// a conta consertada volta a valer, sem reiniciar
		escrever(t, n.arqConfig(), `{"contas":`+duasDeCada+`}`)
		if c := n.config(); c.Estragado != "" || len(c.Contas[usoClaude]) != 1 || c.Contas[usoClaude][0].Nome != "Pessoal" {
			t.Errorf("%s: consertada: %+v %s", x.nome, c.Contas, c.Estragado)
		}
	}
	c := cenaComApp(t)
	w := httptest.NewRecorder()
	c.n.mudarConfigHTTP(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"contas":`+duasDeCada+`}`)))
	if w.Code != http.StatusBadRequest || c.n.config().Contas != nil {
		t.Error("a rota geral mudou as contas:", w.Code, w.Body)
	}
}

func TestContaDoAgente(t *testing.T) {
	for _, x := range []struct{ gravada, claude, codex string }{
		{"", "claude", "codex"}, {"claude-2-7f3a", "claude-2-7f3a", "codex"}, {"codex-12-7f3a", "claude", "codex-12-7f3a"},
		{`..\..\x`, "claude", "codex"}, {"claude-2-7f3a\n", "claude", "codex"}, {"claude-0-7f3a", "claude", "codex"}, {"antigravity-2", "claude", "codex"},
	} {
		a := RegAgente{Conta: x.gravada}
		if c, o := contaDo(usoClaude, a), contaDo(usoCodex, a); c != x.claude || o != x.codex {
			t.Errorf("%q: %s %s", x.gravada, c, o)
		}
	}
}

// ---------- a leitura e o número vivo ----------

func TestLeituraPorConta(t *testing.T) {
	c := cenaComApp(t)
	porContas(t, c.n, `{"claude":[{"id":"claude-2-7f3a","nome":"P","teto_5h_pct":60},{"id":"claude-3-7f3a","nome":"T","tirada":true}],"codex":[{"id":"codex-2-7f3a","nome":"P"}]}`)
	emUso := []string{}
	c.n.uso.leitor.emUso = func() []string { return emUso }
	c.leu("sem agente nas outras", iasConhecidas...)
	emUso = []string{"claude-2-7f3a", "claude-3-7f3a", "claude-9-7f3a"} // a tirada e a que não existe não se leem
	c.leu("com agente na segunda", "claude-2-7f3a")

	pedir := func(conta string) (int, string) {
		w := httptest.NewRecorder()
		c.n.lerUsoHTTP(w, httptest.NewRequest("POST", "/api/uso/ler?conta="+conta, nil))
		return w.Code, w.Body.String()
	}
	if cod, corpo := pedir("codex-2-7f3a"); cod != 200 || !strings.Contains(corpo, `"lendo":true`) {
		t.Fatal(cod, corpo)
	}
	c.leu("a que a página pediu", "codex-2-7f3a")
	for _, conta := range []string{"claude-3-7f3a", "claude-9-7f3a", "..%5Cx"} {
		if cod, corpo := pedir(conta); cod != 400 {
			t.Error(conta, cod, corpo)
		}
	}
	c.passar(usoPiso)
	c.atualizar()
	c.leu("o botão da barra", "claude", "codex", "antigravity", "claude-2-7f3a")

	// a falha de uma não segura as outras
	c.falha["claude-2-7f3a"] = errSemPasta
	c.passar(usoSemAgente)
	c.leu("todas venceram", "claude", "codex", "antigravity", "claude-2-7f3a")
	r := c.uso()
	if len(r.IAs) != 3 || r.IAs[0].Conta != "" || r.IAs[0].SemLeitura != "" || r.IAs[0].Velha {
		t.Fatalf("a linha da IA mudou: %+v", r.IAs)
	}
	var linhas []string
	for _, u := range r.Contas {
		linhas = append(linhas, fmt.Sprintf("%s/%s/%d/%s", u.IA, u.Conta, u.Teto5h, u.SemLeitura))
	}
	if s := strings.Join(linhas, " | "); s != "claude//90/ | claude/claude-2-7f3a/60/Claude Code não achou a pasta desta conta | codex//90/ | codex/codex-2-7f3a/90/" {
		t.Fatal(s)
	}
}

func TestNumeroVivoPorConta(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.uso.leitor.instalado = func(string) bool { return true } })
	b.app()
	porContas(t, b.n, duasDeCada)
	r, _ := b.orq(pedidoOrq{Terminal: "app"})
	usado := func(conta string) float64 { j, _ := b.n.uso.leitor.Ultima(conta).daConta(janela5h); return j.Usado }
	for i, x := range []struct {
		conta             string
		programa, segunda float64
	}{{"", 20, 0}, {"claude-2-7f3a", 20, 21}, {"claude-7-7f3a", 20, 21}, {"", 23, 21}} { // a que não está na configuração não conta em nenhuma
		b.naConta(r.WS, r.Agente, x.conta)
		corpo := map[string]any{"five_hour": map[string]any{"used_percentage": 20 + i, "resets_at": time.Now().Add(time.Hour).Unix()}}
		if cod, txt := b.post(fmt.Sprintf("/interno/uso?ws=%s&agente=%d", r.WS, r.Agente), corpo); cod != 204 {
			t.Fatal(cod, txt)
		}
		if p, s := usado(usoClaude), usado("claude-2-7f3a"); p != x.programa || s != x.segunda {
			t.Errorf("%d, na conta %q: %v e %v", i, x.conta, p, s)
		}
	}
}

func TestCodexVivoPorConta(t *testing.T) {
	c, sessoes, _ := cenaCodex(t)
	porContas(t, c.n, duasDeCada)
	um, dois := abrirCodexFalso(t), abrirCodexFalso(t)
	c.abertos(`C:\p`, um, dois)
	volta := c.hora.Add(2 * time.Hour)
	um.manda("abrir " + filepath.Join(sessoes, `2030\01\01\rollout-a.jsonl`))
	um.manda(linhaCodex(c.hora, 20, volta))
	dois.manda("abrir " + filepath.Join(c.n.pastaDaConta(usoCodex, "codex-2-7f3a"), `sessions\2030\01\01\rollout-b.jsonl`))
	dois.manda(linhaCodex(c.hora, 80, volta))
	usado := func(conta string) float64 {
		j, _ := c.n.uso.leitor.Ultima(conta).daConta(janela5h)
		return j.Usado
	}
	ate(t, "cada número na sua conta", func() bool { return usado(usoCodex) == 20 && usado("codex-2-7f3a") == 80 })
}

// O programa abre na pasta da conta, e sem a pasta não abre: o Claude criaria uma vazia.
func TestLeituraAbreNaPastaDaConta(t *testing.T) {
	n, notas := NovoNucleo(), t.TempDir()
	n.Casa = t.TempDir()
	t.Setenv("COMPASSO_APP_CLAUDE", os.Args[0])
	t.Setenv(envAmbiente, notas)
	t.Setenv("CLAUDE_CONFIG_DIR", `D:\outra`)
	if _, err := n.lerDaConta(t.Context(), "claude-2-7f3a"); !errors.Is(err, errSemPasta) {
		t.Fatal(err)
	}
	if abertos := regOk(os.ReadDir(notas))(t); len(abertos) != 0 {
		t.Fatal("abriu sem a pasta")
	}
	pasta := n.pastaDaConta(usoClaude, "claude-2-7f3a")
	if err := os.MkdirAll(pasta, 0o700); err != nil {
		t.Fatal(err)
	}
	_, _ = n.lerDaConta(t.Context(), "claude-2-7f3a") // o de mentira só anota o ambiente
	abertos := regOk(os.ReadDir(notas))(t)
	if len(abertos) != 1 {
		t.Fatal("abriu", len(abertos))
	}
	env := strings.Split(lerArq(t, filepath.Join(notas, abertos[0].Name())), "\n")
	if i := slices.IndexFunc(env, func(v string) bool { return strings.HasPrefix(v, "CLAUDE_CONFIG_DIR=") }); i < 0 || env[i] != "CLAUDE_CONFIG_DIR="+pasta {
		t.Fatal(env)
	}
}

// A proteção contra cobrança é a mesma em qualquer conta, com o que a pasta dela diz.
func TestCobrancaNaOutraConta(t *testing.T) {
	t.Setenv("CODEX_HOME", "")
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	e := regOk(b.n.espaco(b.projeto))(t)
	escrever(t, filepath.Join(b.n.Casa, ".claude", "settings.json"), `{"env":{"NODE_EXTRA_CA_CERTS":"do-programa"}}`)
	escrever(t, filepath.Join(b.n.pastaDaConta(usoClaude, "claude-2-7f3a"), "settings.json"), `{"env":{"NODE_EXTRA_CA_CERTS":"da-segunda"}}`)
	escrever(t, filepath.Join(b.n.pastaDaConta(usoCodex, "codex-2-7f3a"), "config.toml"), "model_provider = \"outro\"\n")
	for conta, ca := range map[string]string{"": "do-programa", "claude-2-7f3a": "da-segunda"} {
		s := b.n.settings(e, RegAgente{ID: 1, Papel: "ajudante", Conta: conta}, false)
		env, _ := s["env"].(map[string]any)
		if env["NODE_EXTRA_CA_CERTS"] != ca || env["ANTHROPIC_API_KEY"] != "" || s["forceLoginMethod"] != "claudeai" || s["apiKeyHelper"] != "" {
			t.Errorf("%q: %v", conta, env)
		}
	}
	for conta, quer := range map[string]string{usoCodex: "", "codex-2-7f3a": `-c model_provider="openai"`} {
		if args := strings.Join(regOk(b.n.assinaturaDoCodex(conta, b.projeto))(t), " "); args != quer {
			t.Errorf("%s: %q", conta, args)
		}
	}
}

// ---------- o teto e a fila ----------

func (c *cenaTeto) conta(codigo, conta string) {
	c.t.Helper()
	c.naConta(c.r.WS, c.agente(codigo).ID, conta)
}

func TestTetoSeguraSoAConta(t *testing.T) {
	c := novaCenaTeto(t)
	porContas(t, c.n, `{"claude":[{"id":"claude-2-7f3a","nome":"Pessoal","teto_5h_pct":50}]}`)
	c.entrarNoClaude("claude-2-7f3a")
	c.usou(92, 2*time.Hour)
	c.delegar("Comum", nil)
	c.delegar("Comum", nil)
	c.quer("A1 1 limite, A2 2 limite")

	// a segunda tem espaço: quem é dela abre, e o da outra segue esperando
	c.conta("A2", "claude-2-7f3a")
	c.n.conferirFila()
	c.abre("A2")
	c.quer("A1 1 limite")
	if x := c.agente("A2"); x.Conta != "claude-2-7f3a" {
		t.Fatalf("%+v", x)
	}

	// o teto próprio dela, de 50%, vence o de 90% da IA, e volta mais tarde que o da outra
	c.delegar("Comum", nil)
	c.conta("A3", "claude-2-7f3a")
	c.n.chegaramVivos("claude-2-7f3a", janela5hEm(60, horaTeto.Add(4*time.Hour)))
	c.n.conferirFila()
	c.quer("A1 1 limite, A3 2 limite")
	if f := c.fila("A3"); f.Porque != "as 5 horas do Claude estão em 60%, e o teto é 50%; volta às 16h" {
		t.Fatalf("%+v", f)
	}
	if f := c.fila("A1"); f.Porque != noTeto92 {
		t.Fatalf("%+v", f)
	}
	for conta, usado := range map[string]float64{usoClaude: 92, "claude-2-7f3a": 60} { // um arquivo por conta, para o servidor seguinte
		var g leituraGuardada
		if err := lerJSON(c.n.arqTetoClaude(conta), &g); err != nil || g.Usado != usado {
			t.Errorf("%s: %+v %v", conta, g, err)
		}
	}
	c.andar(2 * time.Hour)
	c.n.chegaramVivos("claude-2-7f3a", janela5hEm(61, horaTeto.Add(4*time.Hour))) // número velho não segura ninguém
	c.n.conferirFila()
	c.abre("A1")
	c.quer("A3 1 limite")
	c.andar(2 * time.Hour)
	c.n.conferirFila()
	c.abre("A3")

	// no log, o id, e nunca o nome
	log := lerArq(t, arqLog(c.projeto, time.Now()))
	if !strings.Contains(log, `"conta":"claude-2-7f3a"`) || strings.Contains(log, "Pessoal") {
		t.Error(log)
	}
}

// O servidor que sobe lembra o teto de cada conta sem misturar.
func TestTetoGuardadoPorConta(t *testing.T) {
	c := cenaComApp(t)
	porContas(t, c.n, duasDeCada)
	volta := c.hora.Add(time.Hour)
	if err := gravarJSON(c.n.arqTetoClaude("claude-2-7f3a"), leituraGuardada{95, volta, c.hora}); err != nil {
		t.Fatal(err)
	}
	cfg := c.n.config()
	if a, b := c.n.tetoAgora(cfg, usoClaude), c.n.tetoAgora(cfg, "claude-2-7f3a"); a.cheio() || b.usado != 95 {
		t.Fatalf("%+v %+v", a, b)
	}
	// tirada, ou fora da configuração: não segura ninguém, nem derruba nada
	porContas(t, c.n, `{"claude":[{"id":"claude-2-7f3a","nome":"P","tirada":true}]}`)
	if x := c.n.tetoAgora(c.n.config(), "claude-2-7f3a"); x.cheio() || len(c.uso().Contas) != 0 {
		t.Fatalf("%+v", x)
	}
}

func TestCodexCabeNaConta(t *testing.T) {
	c := novaCenaCabe(t, codexCom(72, 10))
	porContas(t, c.n, `{"codex":[{"id":"codex-2-7f3a","nome":"P"}]}`)
	// na segunda, o Codex responde outro número: a pergunta tem de ir à pasta dela
	if err := os.MkdirAll(c.n.pastaDaConta(usoCodex, "codex-2-7f3a"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := gravarJSON(filepath.Join(c.n.pastaDaConta(usoCodex, "codex-2-7f3a"), "feito.json"), codexCom(40, 10)); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		c.delegar("Alta", nil)
	}
	c.quer("A1 1 limite_codex, A2 2 limite_codex, A3 3 limite_codex")
	c.conta("A2", "codex-2-7f3a")
	c.conta("A3", "codex-2-7f3a")
	c.conferir()
	c.abre("A2", "A3") // 40 mais duas de 25 vai até 90, o teto
	c.quer("A1 1 limite_codex")
	if f := c.fila("A1"); !strings.Contains(f.Porque, "sobram 18% até o teto; volta") { // os dois abertos na outra não pesam nesta
		t.Fatalf("%+v", f)
	}
	c.delegar("Leve", nil)
	c.abre("A4") // 72 mais 5 cabe na do programa
}

// ---------- a volta ----------

func TestVoltaDeUmaContaNaoAcordaADaOutra(t *testing.T) {
	c := novaCenaVolta(t)
	porContas(t, c.b.n, `{"claude":[{"id":"claude-2-7f3a","nome":"Pessoal"}]}`)
	a2 := c.outro("Somar linhas")
	c.b.naConta(c.r.WS, a2.a.ID, "claude-2-7f3a")
	por := map[string][]JanelaUso{}
	c.b.n.uso.leitor.rodar = func(_ context.Context, conta string) (dadosUso, error) {
		c.u.mu.Lock()
		defer c.u.mu.Unlock()
		return dadosUso{janelas: por[conta]}, nil
	}
	ler := func(programa, segunda []JanelaUso) {
		t.Helper()
		c.u.mu.Lock()
		por[usoClaude], por["claude-2-7f3a"] = programa, segunda
		c.u.mu.Unlock()
		for _, conta := range []string{usoClaude, "claude-2-7f3a"} {
			e := c.b.n.uso.leitor.estado(conta)
			e.mu.Lock()
			e.pedida = true
			e.mu.Unlock()
		}
		c.b.n.rodadaUso()
	}
	const dias = 24 * time.Hour
	c.parou(3 * dias)
	a2.parou(3 * dias) // a mesma hora: o que segura o A2 é a leitura da conta dele, que mostra a semana ainda cheia
	hora2 := c.u.agora().Add(5 * dias).Truncate(time.Second)
	c.avisos()
	veio, veio2 := c.espera(), a2.espera()
	if usadas := c.b.n.contasEmUso(); !slices.Contains(usadas, "claude-2-7f3a") {
		t.Fatal(usadas)
	}

	c.passar(3*dias + time.Minute)
	livre := func() []JanelaUso {
		return janelasDaConta(2, 1, c.u.agora().Add(janela5hDura), c.u.agora().Add(7*dias))
	}
	ler(livre(), janelasDaConta(2, 100, c.u.agora().Add(janela5hDura), hora2))
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A1. Não chame c-continue para eles." +
		" Ainda no limite: A2 (volta " + horaVolta(hora2, c.u.agora()) + ").")
	c.passo()
	c.acordado(veio)
	c.passo()
	dorme(t, veio2)

	c.passar(2 * dias)
	ler(livre(), livre())
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A2. Não chame c-continue para eles.")
	c.passo()
	a2.acordado(veio2)
}

// ---------- os textos ----------

// O compasso não sugere trocar de conta nem diz que outra tem espaço: as empresas tratam isso como fuga do limite.
var reTrocaDeConta = regexp.MustCompile(`(?i)\b(outra|segunda|demais|outras) contas?\b|\b(tro(que|car?)|mud(e|ar?)|altern(e|ar?)) (de|a|para a|sua) (sua )?conta\b|\bconta\b[^.;]{0,30}\b(folga|livre|sobrando|com espaço)\b`)

func TestNenhumTextoSugereTrocarDeConta(t *testing.T) {
	for _, s := range []string{"use a outra conta", "Troque de conta", "mude a conta do projeto", "a conta Pessoal tem folga", "a conta claude-2-7f3a está livre"} {
		if !reTrocaDeConta.MatchString(s) {
			t.Errorf("a busca não pega %q", s)
		}
	}
	vistos := 0
	err := filepath.WalkDir(".", func(arq string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			if d != nil && d.Name() == "testdata" {
				return fs.SkipDir
			}
			return err
		}
		var textos []string
		switch ext := filepath.Ext(arq); {
		case ext == ".md" || ext == ".yaml":
			textos = strings.Split(lerArq(t, arq), "\n")
		case ext == ".go" && !strings.HasSuffix(arq, "_test.go"):
			f, err := parser.ParseFile(token.NewFileSet(), arq, nil, parser.SkipObjectResolution)
			if err != nil {
				return err
			}
			ast.Inspect(f, func(no ast.Node) bool {
				if e, ok := no.(ast.Expr); ok {
					if s, ok := texto(e); ok {
						textos = append(textos, s)
					}
				}
				return true
			})
		}
		for _, s := range textos {
			vistos++
			if m := reTrocaDeConta.FindString(s); m != "" && !strings.Contains(s, "conta deste computador") { // a do Windows
				t.Errorf("%s: %q em %q", arq, m, s)
			}
		}
		return nil
	})
	if err != nil || vistos < 1000 {
		t.Fatal(vistos, err)
	}
}
