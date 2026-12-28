package main

// Em que conta cada coisa abre, com o Claude e o Codex de mentira: as linhas da regra (uma missão, uma conta), o cadastro que o dono
// muda e o que acontece com o que vem estragado da pasta do projeto.

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// arqEntrou: na pasta da conta, diz que o Claude de mentira está com login nela. Vazio é o da assinatura; senão, é a resposta dele.
const arqEntrou = "entrou"

// arqEspere: com ele na pasta da conta, o Claude de mentira cria o arqChegou e só responde quando ele sai.
const arqEspere, arqChegou = "espere", "chegou"

// statusDoClaudeFalso responde como o "claude auth status", com o e-mail que não pode sair do servidor.
func statusDoClaudeFalso() {
	pasta := os.Getenv("CLAUDE_CONFIG_DIR")
	if existe(filepath.Join(pasta, arqEspere)) { // o teste mexe em algo enquanto o servidor espera a resposta
		_ = os.WriteFile(filepath.Join(pasta, arqChegou), nil, 0o600)
		for fim := time.Now().Add(paciencia); existe(filepath.Join(pasta, arqEspere)) && time.Now().Before(fim); {
			time.Sleep(10 * time.Millisecond)
		}
	}
	resposta, err := os.ReadFile(filepath.Join(pasta, arqEntrou))
	fmt.Print(cmp.Or(string(resposta), fmt.Sprintf(`{"loggedIn":%t,"authMethod":"claude.ai","email":%q}`, err == nil, usoEmail)))
	if err != nil {
		os.Exit(1)
	}
}

func (b *bancada) entrarNoClaude(id string) {
	b.t.Helper()
	b.t.Setenv("COMPASSO_APP_CLAUDE", os.Args[0])
	escrever(b.t, filepath.Join(b.n.pastaDaConta(usoClaude, id), arqEntrou), "")
}

func (b *bancada) sairDoClaude(id string) {
	b.t.Helper()
	if err := os.Remove(filepath.Join(b.n.pastaDaConta(usoClaude, id), arqEntrou)); err != nil {
		b.t.Fatal(err)
	}
	b.n.logins.Clear() // o minuto em que a última resposta vale
}

// noCodex: como a conta desta pasta responde.
func (b *bancada) noCodex(id, conta string) {
	b.t.Helper()
	f := codexBom
	f.Conta = conta
	if err := gravarJSON(filepath.Join(b.n.pastaDaConta(usoCodex, id), "feito.json"), f); err != nil {
		b.t.Fatal(err)
	}
}

func (b *bancada) conta(rota string, corpo map[string]any) (int, string) {
	b.t.Helper()
	return b.post("/api/contas/"+rota, corpo)
}

func (b *bancada) lerDe(rota string) string {
	b.t.Helper()
	r, err := http.Get(b.srv.URL + rota)
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	return string(x)
}

func (b *bancada) mudaConta(rota string, corpo map[string]any) (c Config) {
	b.t.Helper()
	cod, x := b.conta(rota, corpo)
	if err := json.Unmarshal([]byte(x), &c); cod != 200 || err != nil {
		b.t.Fatal(rota, corpo, cod, x)
	}
	return c
}

func (b *bancada) naoMudaConta(rota string, corpo map[string]any, quer string) {
	b.t.Helper()
	antes, _ := os.ReadFile(b.n.arqConfig())
	cod, x := b.conta(rota, corpo)
	if depois, _ := os.ReadFile(b.n.arqConfig()); cod < 400 || cod >= 500 || !strings.Contains(x, quer) || string(antes) != string(depois) || strings.Contains(x, "transição") {
		b.t.Errorf("%s %v: quero a recusa com %q, sem gravar: %d %s", rota, corpo, quer, cod, x)
	}
}

// cenaContas: uma conta a mais de cada IA, as duas com login. O projeto usa as dos programas até o teste escolher.
type cenaContas struct {
	*bancada
	rel    *relogioFake
	evento func(string) eventoJSON
	ultimo *comandoJSON // o do último que o servidor mandou abrir
	r      respostaOrq
	orqS   *mcp.ClientSession
}

func novaCenaContas(t *testing.T) *cenaContas {
	t.Helper()
	t.Setenv("CODEX_HOME", "")
	instalarCodexFalso(t, codexBom)
	rel := &relogioFake{}
	c := &cenaContas{rel: rel, bancada: novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })}
	c.semFila()
	c.config(`{"ajudante_codex":true}`)
	porContas(t, c.n, strings.Replace(duasDeCada, `"codex-2-7f3a","nome":"Pessoal"`, `"codex-2-7f3a","nome":"Trabalho"`, 1)) // pela rota, o fim do id seria sorteado
	c.entrarNoClaude("claude-2-7f3a")
	c.noCodex("codex-2-7f3a", contaDoChatGPT)
	c.evento = c.app()
	return c
}

func (c *cenaContas) projetoUsa(claude, codex string) {
	c.t.Helper()
	c.mudaConta("projeto", map[string]any{"projeto": c.projeto, "ia": "claude", "conta": claude})
	c.mudaConta("projeto", map[string]any{"projeto": c.projeto, "ia": "codex", "conta": codex})
}

func (c *cenaContas) abrirOrq(p pedidoOrq) {
	c.t.Helper()
	p.Terminal = "app"
	c.r, c.orqS = c.orq(p)
}

func (c *cenaContas) contaDo(id int64) string {
	c.t.Helper()
	return regOk(c.reg(c.r.WS).reg.Agente(id))(c.t).Conta
}

// delegar devolve o ajudante de pé, o comando com que ele abriu e o recibo.
func (c *cenaContas) delegar(cli string) (task string, aj RegAgente, cmd comandoJSON, recibo string) {
	c.t.Helper()
	task = strings.Fields(deve(c.t, c.orqS, "c-prepare-task", map[string]any{"pedido": "Contar"}, "id: "))[1]
	recibo = deve(c.t, c.orqS, "c-delegate", pedidoDe(cli, task), "abrindo para "+task)
	return task, c.dePe(), *c.ultimo, recibo
}

func pedidoDe(cli, task string) map[string]any {
	if cli == usoCodex {
		return pedidoCodex(task, nil)
	}
	return map[string]any{"id": task, "task": "# " + task, "cli": "claude", "modelo": "haiku", "effort": "low"}
}

// dePe faz o papel do app com o próximo que o servidor manda abrir.
func (c *cenaContas) dePe() RegAgente {
	c.t.Helper()
	ev := c.evento("abrir")
	if cod, x := c.ola(c.r.WS, ev.Agente, c.processo(ev.Agente)); cod != 200 {
		c.t.Fatal(cod, x)
	}
	c.ultimo = ev.Comando
	return c.espera(c.r.WS, ev.Agente, "vivo")
}

// abriuNa roda o programa de mentira como o terminal rodaria, com o ambiente do comando por cima do do Windows, e confere as pastas
// que ele anotou. id vazio: a do programa, que não leva variável nenhuma.
func (c *cenaContas) abriuNa(quem string, cmd comandoJSON, ia, id string) {
	c.t.Helper()
	notas := c.t.TempDir()
	x := exec.Command(os.Args[0], "abrir")
	x.Env = append(slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(v, "CLAUDE") || strings.HasPrefix(v, "CODEX_HOME=") }), cmd.Env...)
	x.Env = append(x.Env, envAmbiente+"="+notas)
	if err := x.Run(); err != nil {
		c.t.Fatal(err)
	}
	env := strings.Split(lerArq(c.t, filepath.Join(notas, regOk(os.ReadDir(notas))(c.t)[0].Name())), "\n")
	quer := map[string]string{"CLAUDE_CONFIG_DIR": "", "CODEX_HOME": ""}
	if id != "" {
		quer[map[string]string{usoClaude: "CLAUDE_CONFIG_DIR", usoCodex: "CODEX_HOME"}[ia]] = c.n.pastaDaConta(ia, id)
	}
	for nome, pasta := range quer {
		if veio := doEnv(env, nome); veio != pasta {
			c.t.Errorf("%s: abriu com %s=%q, quero %q", quem, nome, veio, pasta)
		}
	}
}

// semVazar: nem o nome que o dono deu às contas nem o e-mail do login chegam ao log.
func (c *cenaContas) semVazar() {
	c.t.Helper()
	c.n.fila.Wait()
	for _, base := range []string{c.projeto, c.n.Casa} {
		b, _ := os.ReadFile(arqLog(base, time.Now()))
		for _, proibido := range []string{"Pessoal", "Trabalho", "Empresa", usoEmail, "alguem@"} {
			if strings.Contains(string(b), proibido) {
				c.t.Errorf("o log de %s tem %q:\n%s", base, proibido, b)
			}
		}
	}
}

// ---------- a escolha ----------

func TestEscolherConta(t *testing.T) {
	const loja, site = `C:\Loja`, `C:\Site`
	base := Config{Contas: map[string][]ContaIA{usoClaude: {{ID: "claude-2-7f3a", Nome: "Pessoal"}, {ID: "claude-3-7f3a", Nome: "Velha", Tirada: true}}}}
	com := func(muda func(*Config)) Config { c := base; muda(&c); return c }
	projeto := func(conta string) map[string]map[string]string {
		return map[string]map[string]string{chavePasta(loja): {usoClaude: conta}}
	}
	for _, x := range []struct {
		nome        string
		c           Config
		projeto     string
		conta, erro string
	}{
		{"uma conta só", Config{}, loja, "claude", ""},
		{"sem escolha", base, loja, "claude", ""},
		{"a padrão", com(func(c *Config) { c.ContaPadrao = map[string]string{usoClaude: "claude-2-7f3a"} }), loja, "claude-2-7f3a", ""},
		{"a do projeto", com(func(c *Config) { c.ContaDoProjeto = projeto("claude-2-7f3a") }), `c:\LOJA\`, "claude-2-7f3a", ""},
		{"a de um projeto não é a do outro", com(func(c *Config) { c.ContaDoProjeto = projeto("claude-2-7f3a") }), site, "claude", ""},
		{"o projeto escolheu a do programa", com(func(c *Config) {
			c.ContaPadrao, c.ContaDoProjeto = map[string]string{usoClaude: "claude-2-7f3a"}, projeto("claude")
		}), loja, "claude", ""},
		{"desligada, vale a padrão", com(func(c *Config) {
			c.ContaPadrao, c.ContaDoProjeto = map[string]string{usoClaude: "claude-2-7f3a"}, projeto("claude")
			c.VariasContas = map[string]bool{usoClaude: false}
		}), loja, "claude-2-7f3a", ""},
		{"tirada", com(func(c *Config) { c.ContaDoProjeto = projeto("claude-3-7f3a") }), loja, "claude-3-7f3a", "A conta Velha foi tirada. Ponha a conta de volta para continuar."},
		{"fora do cadastro", com(func(c *Config) { c.ContaDoProjeto = projeto("claude-9-7f3a") }), loja, "claude-9-7f3a", "A conta claude-9-7f3a não está no cadastro deste computador, e nada abre no lugar dela."},
		{"estragada", com(func(c *Config) { c.ContaDoProjeto = projeto(contaEstragada) }), loja, contaEstragada, "O compasso não reconhece a conta gravada para isto, e não abre nada no lugar dela."},
	} {
		conta, err := x.c.escolherConta(usoClaude, x.projeto)
		if conta != x.conta || (err == nil) != (x.erro == "") || err != nil && textoRecusa(err) != x.erro {
			t.Errorf("%s: %q %v", x.nome, conta, err)
		}
	}
}

// O que vem do banco e dos arquivos do projeto: nada que não seja uma conta de pé, desta IA, serve, e o texto dela não se repete.
func TestContaQueNaoServe(t *testing.T) {
	c := Config{Contas: map[string][]ContaIA{usoClaude: {{ID: "claude-2-7f3a"}, {ID: "claude-3-7f3a", Nome: "Velha", Tirada: true}}, usoCodex: {{ID: "codex-2-7f3a"}}}}
	for id, quer := range map[string]string{"": "", "claude-2-7f3a": "", "claude": "não reconhece", "codex-2-7f3a": "não reconhece", `..\..\x`: "não reconhece",
		`claude-2-7f3a\..\..`: "não reconhece", usoEmail: "não reconhece", "claude-9-7f3a": "não está no cadastro",
		"claude-3-7f3a": "A conversa do A12 é da conta Velha, que foi tirada. Ponha a conta de volta para continuar."} {
		err := c.podeUsar(usoClaude, id, "A12")
		if (err == nil) != (quer == "") || err != nil && (!strings.Contains(textoRecusa(err), quer) || strings.Contains(err.Error(), "Velha") ||
			strings.Contains(textoRecusa(err), usoEmail) || strings.Contains(textoRecusa(err), `..`)) {
			t.Errorf("%q: %v", id, err)
		}
	}
}

// ---------- a tabela da regra, linha por linha ----------

func TestContaSemLogin(t *testing.T) {
	c := novaCenaContas(t)
	const semLogin = "A conta Pessoal está sem login. Entre em Configurações, Suas IAs, Claude Code."
	c.projetoUsa("claude-2-7f3a", "codex-2-7f3a")
	c.sairDoClaude("claude-2-7f3a")
	avulso := func(ia string) (int, string) {
		return c.post("/api/ia/"+ia+"/abrir", map[string]any{"projeto": c.projeto, "contas": true})
	}
	cod, x := c.post("/api/orquestrador", pedidoOrq{Projeto: c.projeto, Terminal: "app"})
	e := regOk(c.n.espaco(c.projeto))(t)
	if cod != 409 || !strings.Contains(x, semLogin) || len(regOk(e.reg.Missoes())(t)) != 0 {
		t.Fatal("a recusa vem antes de a missão nascer:", cod, x)
	}
	if cod, x := avulso("claude"); cod != 409 || !strings.Contains(x, semLogin) {
		t.Fatal(cod, x)
	}
	salvarTime(t, c.n, timeSite())
	p := projetoDe(c.bancada, comTime(t, c.n, "Criar um site"))
	p.Terminal = "app"
	if cod, x := c.post("/api/orquestrador", p); cod != 409 || !strings.Contains(x, semLogin) || len(regOk(e.reg.Missoes())(t)) != 0 {
		t.Fatal(cod, x)
	}

	c.entrarNoClaude("claude-2-7f3a")
	c.abrirOrq(pedidoOrq{})
	c.sairDoClaude("claude-2-7f3a")
	id := strings.Fields(deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
	recusa(t, c.orqS, "c-delegate", pedidoDe(usoClaude, id), semLogin)
	recusa(t, c.orqS, "c-team", map[string]any{"time": "Criar um site", "pedido": "x"}, semLogin)
	c.noCodex("codex-2-7f3a", `{"account":null}`)
	const semCodex = "A conta Trabalho está sem login. Entre em Configurações, Suas IAs, Codex."
	recusa(t, c.orqS, "c-delegate", pedidoDe(usoCodex, id), semCodex)
	if cod, x := avulso("codex"); cod != 409 || !strings.Contains(x, semCodex) {
		t.Fatal(cod, x)
	}

	// a pasta sumiu: ninguém a cria de novo por conta própria
	pasta := c.n.pastaDaConta(usoClaude, "claude-2-7f3a")
	if err := os.RemoveAll(pasta); err != nil {
		t.Fatal(err)
	}
	recusa(t, c.orqS, "c-delegate", pedidoDe(usoClaude, id), "A pasta da conta Pessoal sumiu deste computador")
	if _, err := os.Stat(pasta); err == nil {
		t.Error("a pasta nasceu de novo")
	}
	if as := regOk(e.reg.Agentes(0))(t); len(as) != 1 {
		t.Fatalf("a recusa criou alguém: %+v", as)
	}
	c.semVazar()
}

func TestContaRenomeada(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "")
	c.abrirOrq(pedidoOrq{})
	_, _, cmd, recibo := c.delegar(usoClaude)
	if !strings.Contains(recibo, "(claude/haiku/low, conta Pessoal). ") {
		t.Fatal(recibo)
	}
	c.mudaConta("renomear", map[string]any{"conta": "claude-2-7f3a", "nome": "  De   casa "})
	v := c.mudaConta("renomear", map[string]any{"conta": "claude", "nome": "Empresa"})
	if x := v.Contas[usoClaude]; len(x) != 1 || x[0] != (ContaIA{ID: "claude-2-7f3a", Nome: "De casa"}) || v.ContasDoPrograma[usoClaude] != "Empresa" {
		t.Fatalf("%+v", v)
	}
	_, aj, outro, recibo := c.delegar(usoClaude)
	if !strings.Contains(recibo, ", conta De casa). ") || aj.Conta != "claude-2-7f3a" {
		t.Fatal(recibo, aj.Conta)
	}
	c.abriuNa("antes", cmd, usoClaude, "claude-2-7f3a")
	c.abriuNa("depois", outro, usoClaude, "claude-2-7f3a")
	// o do Codex é o do programa, que ainda não tem nome
	if _, _, _, recibo = c.delegar(usoCodex); !strings.Contains(recibo, "(codex/gpt-9/low, conta do programa). ") {
		t.Fatal(recibo)
	}
}

func TestContaTirada(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "codex-2-7f3a")
	outro := t.TempDir()
	c.mudaConta("projeto", map[string]any{"projeto": outro, "ia": "claude", "conta": "claude-2-7f3a"})
	c.mudaConta("padrao", map[string]any{"conta": "claude-2-7f3a"})
	c.abrirOrq(pedidoOrq{})
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	_, aj, _, _ := c.delegar(usoClaude)
	c.sessao(c.r.WS, aj.ID, "aj-1", "startup")

	c.naoMudaConta("tirar", map[string]any{"conta": "claude"}, "A conta que o Claude Code já usa fora do compasso não pode ser tirada.")
	nome := filepath.Base(c.projeto)
	c.naoMudaConta("tirar", map[string]any{"conta": "claude-2-7f3a"}, "Feche antes: O1 da M1 ("+nome+"), A1 da M1 ("+nome+")")
	c.encerrar(c.r.WS, aj.ID)
	c.naoMudaConta("tirar", map[string]any{"conta": "claude-2-7f3a"}, "Feche antes: O1 da M1 ("+nome+").\"")
	c.encerrar(c.r.WS, c.r.Agente)

	v := c.mudaConta("tirar", map[string]any{"conta": "claude-2-7f3a"})
	pasta := c.n.pastaDaConta(usoClaude, "claude-2-7f3a")
	if _, err := os.Stat(filepath.Join(pasta, arqEntrou)); err != nil || !v.Contas[usoClaude][0].Tirada || v.ContaPadrao[usoClaude] != "" {
		t.Fatalf("%+v %v", v, err)
	}
	// os projetos dela passam à padrão; a escolha do Codex fica
	if x := v.ContaDoProjeto; len(x) != 1 || x[chavePasta(c.projeto)][usoClaude] != "" || x[chavePasta(c.projeto)][usoCodex] != "codex-2-7f3a" {
		t.Fatalf("%+v", x)
	}
	reabrir := func() (int, string) {
		return c.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": aj.ID})
	}
	if cod, x := reabrir(); cod != 409 || !strings.Contains(x, "A conversa do A1 é da conta Pessoal, que foi tirada. Ponha a conta de volta para continuar.") {
		t.Fatal(cod, x)
	}
	if cod, x := c.post("/api/orquestrador", pedidoOrq{Projeto: c.projeto, Terminal: "app"}); cod != 409 || !strings.Contains(x, "A conversa do O1 é da conta Pessoal, que foi tirada. Ponha a conta de volta para continuar.\"") {
		t.Fatal(cod, x)
	}
	c.naoMudaConta("projeto", map[string]any{"projeto": c.projeto, "ia": "claude", "conta": "claude-2-7f3a"}, "foi tirada")
	c.naoMudaConta("padrao", map[string]any{"conta": "claude-2-7f3a"}, "foi tirada")

	c.mudaConta("voltar", map[string]any{"conta": "claude-2-7f3a"})
	if cod, x := reabrir(); cod != 200 {
		t.Fatal(cod, x)
	}
	c.dePe()
	c.abriuNa("a conversa que voltou", *c.ultimo, usoClaude, "claude-2-7f3a")
	c.semVazar()
}

func TestVariasContasDesligada(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "")
	c.abrirOrq(pedidoOrq{})
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	antes := c.n.config()
	v := c.mudaConta("ligar", map[string]any{"ia": "claude", "ligado": false})
	if fmt.Sprint(v.Contas, v.ContaDoProjeto) != fmt.Sprint(antes.Contas, antes.ContaDoProjeto) {
		t.Fatal("desligar apagou algo")
	}
	c.naoMudaConta("adicionar", map[string]any{"ia": "claude", "nome": "Mais uma"}, "está desligada no Claude Code")
	// a missão que já existe segue na dela, com os ajudantes; a nova abre na padrão
	if _, aj, _, _ := c.delegar(usoClaude); aj.Conta != "claude-2-7f3a" {
		t.Fatal(aj.Conta)
	}
	c.encerrar(c.r.WS, c.r.Agente)
	c.abrirOrq(pedidoOrq{})
	c.abriuNa("a de antes", c.r.Comando, usoClaude, "claude-2-7f3a")
	c.abrirOrq(pedidoOrq{Missao: "Outra"})
	c.abriuNa("a nova", c.r.Comando, usoClaude, "")
	c.mudaConta("ligar", map[string]any{"ia": "claude", "ligado": true})
	c.abrirOrq(pedidoOrq{Missao: "Mais uma"})
	c.abriuNa("ligada de novo", c.r.Comando, usoClaude, "claude-2-7f3a")
}

// ---------- uma missão, as mesmas contas ----------

func TestMissaoGuardaAsContas(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "codex-2-7f3a")
	c.abrirOrq(pedidoOrq{})
	c.abriuNa("orquestrador", c.r.Comando, usoClaude, "claude-2-7f3a")
	if x := lerArq(t, filepath.Join(c.r.Dir, arqContas)); strings.Join(strings.Fields(x), "") != `{"claude":"claude-2-7f3a","codex":"codex-2-7f3a"}` {
		t.Fatal(x)
	}
	if x := c.n.contasEmUso(); !slices.Contains(x, "claude-2-7f3a") || !slices.Contains(x, "codex-2-7f3a") {
		t.Fatal(x)
	}
	c.projetoUsa("", "")                                                                              // o dono muda o projeto com a missão aberta
	if x := c.n.contasEmUso(); !slices.Contains(x, "codex-2-7f3a") || !slices.Contains(x, usoCodex) { // a da missão e a do projeto
		t.Fatal(x)
	}
	if x := c.arvore(c.r.WS).Missoes[0].Contas; x == nil || *x != (contasDaMissao{"claude-2-7f3a", "codex-2-7f3a"}) { // a tela mostra as da missão
		t.Fatalf("%+v", x)
	}
	_, a1, cmd, _ := c.delegar(usoClaude)
	c.abriuNa("A1", cmd, usoClaude, "claude-2-7f3a")
	_, a2, cmd, recibo := c.delegar(usoCodex)
	c.abriuNa("A2", cmd, usoCodex, "codex-2-7f3a")
	if a1.Conta != "claude-2-7f3a" || a2.Conta != "codex-2-7f3a" || !strings.Contains(recibo, ", conta Trabalho). ") {
		t.Fatal(a1.Conta, a2.Conta, recibo)
	}
	salvarTime(t, c.n, timeSite())
	deve(t, c.orqS, "c-team", map[string]any{"time": "Criar um site", "pedido": "x"}, "aberto nesta missão")
	for range 2 {
		c.dePe()
		c.abriuNa("membro do time", *c.ultimo, usoClaude, "claude-2-7f3a")
	}

	// recomeçar do zero é uma conversa nova: vale a do projeto de agora, e quem já trabalha segue na sua
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	c.encerrar(c.r.WS, c.r.Agente)
	c.abrirOrq(pedidoOrq{DoZero: true})
	c.abriuNa("do zero", c.r.Comando, usoClaude, "")
	if _, aj, _, _ := c.delegar(usoCodex); aj.Conta != "" || c.contaDo(a1.ID) != "claude-2-7f3a" || c.contaDo(a2.ID) != "codex-2-7f3a" {
		t.Fatal(aj.Conta, c.contaDo(a1.ID), c.contaDo(a2.ID))
	}
	// caiu antes de a conversa nova nascer: a última que há é a da outra conta, e ela não volta nesta
	c.encerrar(c.r.WS, c.r.Agente)
	cod, x := c.post("/api/orquestrador", pedidoOrq{Projeto: c.projeto, Terminal: "app"})
	if cod != 409 || !strings.Contains(x, "a conversa do O1 não existe mais na conta dele") {
		t.Fatal(cod, x)
	}
}

// Na fila e no teto: quem espera fica com as contas com que foi delegado, faça o dono o que fizer.
func TestContaDeQuemEspera(t *testing.T) {
	c := novaCenaTeto(t)
	c.config(`{"ajudante_codex":true,"ajudante_codex_no_teto":true}`)
	porContas(t, c.n, duasDeCada)
	c.entrarNoClaude("claude-2-7f3a")
	c.noCodex("codex-2-7f3a", contaDoChatGPT)
	projeto := func(claude, codex string) {
		c.mudaConta("projeto", map[string]any{"projeto": c.projeto, "ia": "claude", "conta": claude})
		c.mudaConta("projeto", map[string]any{"projeto": c.projeto, "ia": "codex", "conta": codex})
	}
	projeto("claude-2-7f3a", "codex-2-7f3a")
	c.encerrar(c.r.WS, c.r.Agente)
	c.r, c.orq = c.bancada.orq(pedidoOrq{Terminal: "app", DoZero: true})
	cheia := janela5hEm(92, horaTeto.Add(2*time.Hour))
	c.n.chegaramVivos("claude-2-7f3a", cheia)
	c.delegar("Comum", nil)
	espera := func() string { return c.lerDe("/api/times?ws=" + c.r.WS) }
	if x := espera(); !strings.Contains(x, `"espera":"as 5 horas do Claude estão em 92%`) { // de quem começaria uma missão agora
		t.Fatal(x)
	}
	projeto("", "")
	if x := espera(); strings.Contains(x, `"espera"`) {
		t.Fatal(x)
	}
	c.n.conferirFila()
	c.quer("A1 1 limite") // a do programa está vazia, e nem por isso ele abre
	if a := c.agente("A1"); a.Conta != "claude-2-7f3a" {
		t.Fatal(a.Conta)
	}

	// o que a linha manda ao Codex vai na conta do Codex da missão; a do programa está sem login, e não importa
	f := codexBom
	f.Conta = `{"account":null}`
	c.codex(f)
	c.delegar("Marcada", nil)
	if x := c.abre("A2"); x != "codex/gpt-9/low" {
		t.Fatal(x)
	}
	if a := c.agente("A2"); a.Conta != "codex-2-7f3a" {
		t.Fatalf("%+v", a)
	}

	// e quem espera a vez segue com ela, mesmo que o orquestrador recomece noutra
	c.noCodex("codex-2-7f3a", `{"account":null}`)
	c.n.tetoFila.mu.Lock()
	clear(c.n.tetoFila.exames)
	c.n.tetoFila.mu.Unlock()
	_, r := c.delegar("Marcada", nil)
	c.tem(r, "A3 na fila", "conta Pessoal")
	c.n.conferirFila()
	c.n.fila.Wait()
	c.tem(c.fila("A3").Porque, "mas não agora: A conta Pessoal está sem login. Entre em Configurações, Suas IAs, Codex. Abre no que liberar primeiro")
	c.encerrar(c.r.WS, c.r.Agente)
	c.r, c.orq = c.bancada.orq(pedidoOrq{Terminal: "app", DoZero: true})
	c.codex(codexBom) // a do programa voltou a ter login, e não é para lá que ele vai
	c.noCodex("codex-2-7f3a", contaDoChatGPT)
	c.andar(valeRecusa)
	c.n.chegaramVivos("claude-2-7f3a", janela5hEm(93, horaTeto.Add(2*time.Hour)))
	c.n.conferirFila()
	if x := c.abre("A3"); x != "codex/gpt-9/low" || c.agente("A3").Conta != "codex-2-7f3a" || c.agente("A1").Conta != "claude-2-7f3a" {
		t.Fatal(x, c.agente("A3").Conta, c.agente("A1").Conta)
	}
}

// ---------- a conversa volta na conta em que nasceu ----------

func TestConversaVoltaNaConta(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "")
	c.abrirOrq(pedidoOrq{})
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	_, aj, cmd, _ := c.delegar(usoClaude)
	muda := cmd.Args[slices.Index(cmd.Args, "--session-id")+1] // a conversa de que o SessionStart não chegou: só se sabe onde ela deve estar
	escrever(t, c.n.transcricaoPadrao("claude-2-7f3a", c.projeto, muda), "conversa\n")
	arq := c.sessao(c.r.WS, aj.ID, "aj-1", "startup")
	c.projetoUsa("", "")
	c.sairDoClaude("claude-2-7f3a")
	pedir := func(rota string) (int, string) {
		return c.post("/api/"+rota, map[string]any{"ws": c.r.WS, "agente": aj.ID, "texto": "nao"})
	}
	const semLogin = "A conta Pessoal está sem login"
	for _, rota := range []string{"agente/recomecar", "agente/pausar"} { // a recusa vem antes de fechar alguém
		c.n.sinal(c.reg(c.r.WS), aj, "", sinalHook{Evento: "Stop"})
		if cod, x := pedir(rota); rota == "agente/recomecar" && (cod != 409 || !strings.Contains(x, semLogin)) || cod == 200 {
			t.Fatal(rota, cod, x)
		}
	}
	if a := regOk(c.reg(c.r.WS).reg.Agente(aj.ID))(t); a.Estado != "vivo" {
		t.Fatal(a.Estado)
	}
	c.entrarNoClaude("claude-2-7f3a")

	if cod, x := pedir("agente/recomecar"); cod != 200 {
		t.Fatal(cod, x)
	}
	c.dePe()
	c.abriuNa("recomeçado", *c.ultimo, usoClaude, "claude-2-7f3a")
	c.sessao(c.r.WS, aj.ID, "aj-1", "resume")

	conectado := conectar(t, c.srv.URL, c.projeto, fmt.Sprint(aj.ID))
	deve(t, conectado, "c-deliver", map[string]any{"estado": "done", "resumo": "10"}, "Entregue")
	c.encerrar(c.r.WS, aj.ID)
	if ss := regOk(c.reg(c.r.WS).reg.Sessoes(aj.ID))(t); len(ss) != 2 || ss[0].SessionID != muda || ss[0].Copia == "" || ss[1].Transcricao != arq || ss[1].Copia == "" {
		t.Fatalf("a conversa não foi copiada da pasta da conta: %+v", ss)
	}
	if cod, x := pedir("ajudante/reabrir"); cod != 200 {
		t.Fatal(cod, x)
	}
	c.dePe()
	c.abriuNa("reaberto", *c.ultimo, usoClaude, "claude-2-7f3a")

	c.encerrar(c.r.WS, c.r.Agente)
	c.abrirOrq(pedidoOrq{})
	if !slices.Contains(c.r.Comando.Args, "--resume") {
		t.Fatal(c.r.Comando.Args)
	}
	c.abriuNa("orquestrador retomado", c.r.Comando, usoClaude, "claude-2-7f3a")

	// a cópia da conversa não faz nascer de novo a pasta de uma conta que sumiu
	c.encerrar(c.r.WS, aj.ID)
	pasta := c.n.pastaDaConta(usoClaude, "claude-2-7f3a")
	if err := os.RemoveAll(pasta); err != nil {
		t.Fatal(err)
	}
	if cod, x := pedir("ajudante/reabrir"); cod != 409 || !strings.Contains(x, "A pasta da conta Pessoal sumiu") {
		t.Fatal(cod, x)
	}
	if _, err := os.Stat(pasta); err == nil {
		t.Fatal("a pasta nasceu de novo")
	}
}

func TestPausadoVoltaNaConta(t *testing.T) {
	c, evento := cenaApp(t)
	porContas(t, c.b.n, duasDeCada)
	c.b.entrarNoClaude("claude-2-7f3a")
	// como se tivesse nascido nela: a coluna, e a conversa na pasta dela
	c.b.naConta(c.r.WS, c.a.ID, "claude-2-7f3a")
	c.b.sessao(c.r.WS, c.a.ID, "aj-2", "clear")
	c.disparar("Stop", fundo())
	c.devePausar(c.a.ID)
	c.b.sairDoClaude("claude-2-7f3a")
	if cod, x := c.despausar(c.a.ID); cod != 409 || !strings.Contains(x, "A conta Pessoal está sem login") || !c.reg(c.a.ID).Pausado() {
		t.Fatal(cod, x)
	}
	c.b.entrarNoClaude("claude-2-7f3a")
	if cod, x := c.despausar(c.a.ID); cod != 200 {
		t.Fatal(cod, x)
	}
	ev := evento("abrir")
	(&cenaContas{bancada: c.b}).abriuNa("pausado", *ev.Comando, usoClaude, "claude-2-7f3a")
}

// O recado que faz o Codex continuar vai na pasta da conta dele: a do programa está sem login.
func TestRecadoDoCodexNaConta(t *testing.T) {
	c := novaCenaTurno(t)
	porContas(t, c.n, duasDeCada)
	c.noCodex("codex-2-7f3a", contaDoChatGPT)
	aj := regOk(c.reg(c.r.WS).reg.Agentes(0))(t)[1]
	c.naConta(c.r.WS, aj.ID, "codex-2-7f3a")
	f := codexBom
	f.Conta = `{"account":null}`
	c.codex(f)
	c.parado()
	r := c.continuar("siga")
	c.pega()
	if x := vem(t, r); x.erro {
		t.Fatal(x.txt)
	}
	c.limpa()
	c.parado()
	for resposta, quer := range map[string]string{`{"account":null}`: "A1 não foi acordado: A conta Pessoal está sem login. Entre em Configurações, Suas IAs, Codex. Nada foi enviado",
		`{"account":{"type":"apiKey"}}`: "A conta Pessoal está com um login que cobra por uso"} { // a do programa também está sem login: o recado diz qual
		c.noCodex("codex-2-7f3a", resposta)
		if x := vem(t, c.continuar("siga")); !x.erro || !strings.Contains(x.txt, quer) {
			t.Fatal(x.txt)
		}
	}
	for conta, quer := range map[string]string{"codex-9-7f3a": "não está no cadastro", `..\x`: "O compasso não reconhece a conta gravada para o A1"} {
		c.naConta(c.r.WS, aj.ID, conta)
		if x := vem(t, c.continuar("siga")); !x.erro || !strings.Contains(x.txt, quer) {
			t.Fatal(x.txt)
		}
	}
	c.limpa()
}

// ---------- estragado de propósito ----------

func TestContasEstragadas(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "codex-2-7f3a")
	c.abrirOrq(pedidoOrq{})
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	_, aj, _, _ := c.delegar(usoClaude)
	c.sessao(c.r.WS, aj.ID, "aj-1", "startup")
	c.encerrar(c.r.WS, aj.ID)
	arq := filepath.Join(c.r.Dir, arqContas)
	boa := lerArq(t, arq)
	id := strings.Fields(deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
	antes := len(regOk(c.reg(c.r.WS).reg.Agentes(0))(t))
	for _, x := range []struct{ nome, contas, cli, quer string }{
		{"não é JSON", `{`, usoClaude, "não se leem"},
		{"outro tipo", `{"claude":2}`, usoClaude, "não se leem"},
		{"outra conta", `{"claude":"","codex":"codex-2-7f3a"}`, usoClaude, "não são as do O1"},
		{"sem o arquivo", ``, usoCodex, "não são as do O1"},
		{"o Codex com caminho", `{"claude":"claude-2-7f3a","codex":"..\\..\\fora"}`, usoCodex, "não reconhece"},
		{"o Codex de outra IA", `{"claude":"claude-2-7f3a","codex":"claude-2-7f3a"}`, usoCodex, "não reconhece"},
		{"o Codex fora do cadastro", `{"claude":"claude-2-7f3a","codex":"codex-7-7f3a"}`, usoCodex, "não está no cadastro"},
	} {
		if escrever(t, arq, x.contas); x.contas == "" {
			_ = os.Remove(arq)
		}
		txt, erro := chamar(t, c.orqS, "c-delegate", pedidoDe(x.cli, id))
		if !erro || !strings.Contains(txt, x.quer) || strings.Contains(txt, "fora\"") {
			t.Errorf("%s: %v %s", x.nome, erro, txt)
		}
	}
	escrever(t, arq, boa)

	for conta, quer := range map[string]string{`..\..\fora`: "não reconhece", "claude": "não reconhece", "codex-2-7f3a": "não reconhece", "claude-7-7f3a": "não está no cadastro",
		"": "a conversa do A1 não existe mais na conta dele"} {
		c.naConta(c.r.WS, aj.ID, conta)
		if cod, x := c.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": aj.ID}); cod != 409 || !strings.Contains(x, quer) {
			t.Errorf("banco com %q: %d %s", conta, cod, x)
		}
	}
	if as := regOk(c.reg(c.r.WS).reg.Agentes(0))(t); len(as) != antes {
		t.Fatalf("abriu alguém: %+v", as)
	}
	// nada nasceu além das duas contas, nem fora da pasta delas
	var pastas []string
	for _, p := range regOk(os.ReadDir(filepath.Join(c.n.dados(c.n.Casa), "contas")))(t) {
		pastas = append(pastas, p.Name())
	}
	if !slices.Equal(pastas, []string{"claude-2-7f3a", "codex-2-7f3a"}) {
		t.Fatal(pastas)
	}
	c.semVazar()
}

// ---------- o cadastro ----------

func TestCadastroDeContas(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	pasta := func(id string) string { return b.n.pastaDaConta(usoClaude, id) }
	for _, nome := range []string{"", "  ", usoEmail, strings.Repeat("a", 41), "duas\nlinhas @", "<b>"} {
		b.naoMudaConta("adicionar", map[string]any{"ia": "claude", "nome": nome}, `"campo":"nome"`)
	}
	b.naoMudaConta("adicionar", map[string]any{"ia": "antigravity", "nome": "X"}, `"campo":"ia"`)
	if _, err := os.Stat(filepath.Dir(pasta("x"))); err == nil {
		t.Fatal("a recusa criou a pasta das contas")
	}
	v := b.mudaConta("adicionar", map[string]any{"ia": "claude", "nome": "Pessoal"})
	// o fim é sorteado: só com o número, o mesmo id seria outra conta noutro computador
	x := v.Contas[usoClaude]
	if len(x) != 1 || !regexp.MustCompile(`^claude-2-[0-9a-f]{4}$`).MatchString(x[0].ID) || x[0] != (ContaIA{ID: x[0].ID, Nome: "Pessoal"}) || !migExiste(pasta(x[0].ID)) {
		t.Fatalf("%+v", v.Contas)
	}
	conta := x[0].ID
	b.naoMudaConta("adicionar", map[string]any{"ia": "claude", "nome": "pessoal"}, "Já há uma conta com esse nome")
	b.naoMudaConta("renomear", map[string]any{"conta": "claude", "nome": "PESSOAL"}, "Já há uma conta com esse nome")
	b.mudaConta("renomear", map[string]any{"conta": conta, "nome": "pessoal"}) // o próprio nome, com outra letra

	// o número nunca se repete: nem o da tirada, nem o de uma pasta que sobrou de um config.json perdido
	b.mudaConta("tirar", map[string]any{"conta": conta})
	v = b.mudaConta("adicionar", map[string]any{"ia": "claude", "nome": "Outra"})
	if err := os.MkdirAll(pasta("claude-7-7f3a"), 0o700); err != nil {
		t.Fatal(err)
	}
	v = b.mudaConta("adicionar", map[string]any{"ia": "claude", "nome": "Mais uma"})
	if x := v.Contas[usoClaude]; len(x) != 3 || !strings.HasPrefix(x[1].ID, "claude-3-") || !strings.HasPrefix(x[2].ID, "claude-8-") {
		t.Fatalf("%+v", x)
	}
	if v = b.mudaConta("adicionar", map[string]any{"ia": "codex", "nome": "Outra"}); !strings.HasPrefix(v.Contas[usoCodex][0].ID, "codex-2-") {
		t.Fatalf("%+v", v.Contas)
	}
	// a que volta sem a pasta ganha uma vazia
	if err := os.RemoveAll(pasta(conta)); err != nil {
		t.Fatal(err)
	}
	if v = b.mudaConta("voltar", map[string]any{"conta": conta}); v.Contas[usoClaude][0].Tirada || !migExiste(pasta(conta)) {
		t.Fatalf("%+v", v.Contas)
	}

	v = b.mudaConta("tetos", map[string]any{"conta": conta, "teto_5h_pct": 60, "teto_semana_pct": 0})
	if x := v.naConta(conta); x.UsoTeto5hPct != 60 || x.UsoTetoSemanaPct != 90 {
		t.Fatal(x.UsoTeto5hPct, x.UsoTetoSemanaPct)
	}
	b.naoMudaConta("tetos", map[string]any{"conta": conta, "teto_5h_pct": 49}, `"campo":"teto_5h_pct"`)
	b.naoMudaConta("tetos", map[string]any{"conta": "claude", "teto_5h_pct": 60}, "são os da própria IA")
	for _, fora := range []string{"", "claude-9-7f3a", "claude-2", `..\x`, "antigravity"} {
		for _, rota := range []string{"renomear", "tirar", "voltar", "tetos", "padrao"} {
			b.naoMudaConta(rota, map[string]any{"conta": fora, "nome": "X"}, "não conheço esta conta")
		}
	}
	b.naoMudaConta("projeto", map[string]any{"projeto": "loja", "ia": "claude", "conta": conta}, `"campo":"projeto"`)
	b.naoMudaConta("projeto", map[string]any{"projeto": b.projeto, "ia": "codex", "conta": conta}, "de outra IA")
	b.naoMudaConta("ligar", map[string]any{"ia": "claude"}, `"campo":"ligado"`)
	for _, campo := range camposDasContas {
		if cod, x := b.mudar(`{"` + campo + `":{}}`); cod != 400 {
			t.Error("a rota geral mudou", campo, cod, x)
		}
	}

	// a pasta do projeto mudou de lugar: a escolha vai junto
	outra := t.TempDir()
	b.mudaConta("projeto", map[string]any{"projeto": b.projeto, "ia": "claude", "conta": conta})
	e := regOk(b.n.espaco(b.projeto))(t)
	if err := b.n.mudarDePasta(e.ID, outra); err != nil {
		t.Fatal(err)
	}
	if x := b.n.config().ContaDoProjeto; len(x) != 1 || x[chavePasta(outra)][usoClaude] != conta {
		t.Fatalf("%+v", x)
	}
}

// O config.json mexido à mão: o que se entende vale, o resto recusa em vez de trocar de conta, e nenhuma rota apaga o que não se entendeu.
func TestCadastroEstragado(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	pasta := strings.ReplaceAll(b.projeto, `\`, `\\`)
	escrever(t, b.n.arqConfig(), `{"contas":{"claude":[{"id":"claude-2-7f3a","nome":"P"}]},"contas_do_programa":{"claude":"`+usoEmail+`","codex":"Casa"},
		"conta_padrao":{"claude":"claude-2-7f3a","codex":"`+usoEmail+`"},"conta_do_projeto":{"`+pasta+`":{"claude":7}},"varias_contas":{"claude":"sim","codex":false}}`)
	c := b.n.config()
	for _, x := range []string{"contas_do_programa", "conta_padrao", "conta_do_projeto", "varias_contas"} {
		if !strings.Contains(c.Estragado, x) {
			t.Errorf("não diz que %s está estragado: %s", x, c.Estragado)
		}
	}
	if x, _ := json.Marshal(c); strings.Contains(string(x), usoEmail) || !c.variasContas(usoClaude) || c.variasContas(usoCodex) || c.nomeDaConta(usoCodex, "") != "Casa" {
		t.Errorf("%s", x)
	}
	if conta, err := c.escolherConta(usoClaude, b.projeto); err == nil {
		t.Error("abriria em", conta)
	}
	if conta, err := c.escolherConta(usoCodex, b.projeto); err == nil {
		t.Error("abriria em", conta)
	}
	b.mudaConta("projeto", map[string]any{"projeto": b.projeto, "ia": "claude", "conta": "claude-2-7f3a"}) // escolher de novo conserta
	if conta, err := b.n.config().escolherConta(usoClaude, b.projeto); err != nil || conta != "claude-2-7f3a" {
		t.Error(conta, err)
	}
	for _, contas := range []string{`{"claude":[{"id":"claude-2-7f3a","nome":7}]}`, `{"claude":7}`, `7`} {
		escrever(t, b.n.arqConfig(), `{"contas":`+contas+`}`)
		b.naoMudaConta("adicionar", map[string]any{"ia": "codex", "nome": "Outra"}, "há uma conta estragada")
	}
}

// ---------- o terminal que o dono abre ----------

func TestAvulsoNaContaDoProjeto(t *testing.T) {
	c := novaCenaContas(t)
	var veio []string
	c.n.InstrucoesCodex = func(_ context.Context, env []string, _ string) (string, error) { veio = env; return "", nil }
	c.config(`{"codex_idioma":"pt"}`)
	abrir := func(ia string, contas bool) (int, aberturaClaude, aberturaIA, string) {
		cod, x := c.post("/api/ia/"+ia+"/abrir", map[string]any{"projeto": c.projeto, "contas": contas})
		var cl aberturaClaude
		var cx aberturaIA
		_, _ = json.Unmarshal([]byte(x), &cl), json.Unmarshal([]byte(x), &cx)
		return cod, cl, cx, x
	}
	for _, ia := range []string{usoClaude, usoCodex} {
		if cod, cl, cx, x := abrir(ia, false); cod != 200 || cl.Env != nil || cx.Env != nil || strings.Contains(x, `"env":["C`) || strings.Contains(x, "?conta=") {
			t.Fatal("a do programa não leva nada:", cod, x)
		}
	}
	c.projetoUsa("claude-2-7f3a", "codex-2-7f3a")
	cod, cl, _, x := abrir(usoClaude, true)
	if cod != 200 || !slices.Equal(cl.Env, c.n.envDaConta(usoClaude, "claude-2-7f3a")) {
		t.Fatal(cod, x)
	}
	if linha, tem := cl.Settings["statusLine"].(map[string]any); tem && !strings.Contains(fmt.Sprint(linha["command"]), "/api/uso/vivo?conta=claude-2-7f3a") {
		t.Fatal(linha)
	}
	cod, _, cx, x := abrir(usoCodex, true)
	if quer := c.n.envDaConta(usoCodex, "codex-2-7f3a"); cod != 200 || !slices.Equal(cx.Env, quer) || !slices.Equal(veio, quer) {
		t.Fatal(cod, x, veio)
	}
	// a tela de antes das contas não sabe pôr o ambiente: abriria na errada, calada
	for _, ia := range []string{usoClaude, usoCodex} {
		if cod, _, _, x := abrir(ia, false); cod != http.StatusConflict || !strings.Contains(x, "Feche e abra o compasso") {
			t.Fatal(cod, x)
		}
	}
	vivo := func(conta string) int {
		cod, _ := c.post("/api/uso/vivo"+conta, map[string]any{"five_hour": map[string]any{"used_percentage": 33, "resets_at": time.Now().Add(time.Hour).Unix()}})
		return cod
	}
	if a, b := vivo("?conta=claude-2-7f3a"), vivo("?conta=codex-2-7f3a"); a != 204 || b != 400 {
		t.Fatal(a, b)
	}
	c.n.uso.leitor.instalado = func(string) bool { return true }
	do := func(conta string) float64 { j, _ := c.n.uso.leitor.Ultima(conta).daConta(janela5h); return j.Usado }
	if do("claude-2-7f3a") != 33 || do(usoClaude) != 0 {
		t.Fatal(do("claude-2-7f3a"), do(usoClaude))
	}
}

// A conta que sai enquanto se confere o login dela: o terminal não recebe a pasta, e o login respondido não fica valendo.
func TestTirarEnquantoOAvulsoConfere(t *testing.T) {
	c := novaCenaContas(t)
	id := "claude-2-7f3a"
	c.projetoUsa(id, "")
	pasta := c.n.pastaDaConta(usoClaude, id)
	escrever(t, filepath.Join(pasta, arqEspere), "")
	veio := make(chan string, 1)
	go func() {
		cod, x := c.post("/api/ia/claude/abrir", map[string]any{"projeto": c.projeto, "contas": true})
		veio <- fmt.Sprint(cod, " ", x)
	}()
	for fim := time.Now().Add(paciencia); !existe(filepath.Join(pasta, arqChegou)); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(fim) {
			t.Fatal("o programa não foi perguntado")
		}
	}
	c.mudaConta("tirar", map[string]any{"conta": id})
	regOk(0, os.Remove(filepath.Join(pasta, arqEspere)))(t)
	if x := <-veio; !strings.HasPrefix(x, "409 ") || !strings.Contains(x, "A conta Pessoal foi tirada") {
		t.Fatal(x)
	}
	if _, sabe := c.n.logins.Load(id); sabe {
		t.Fatal("posta de volta, a conta abriria sem conferir o login")
	}
}

// O mesmo no Codex, em que ler as instruções da pessoa demora depois do login.
func TestTirarEnquantoOCodexLeAsInstrucoes(t *testing.T) {
	c := novaCenaContas(t)
	id := "codex-2-7f3a"
	c.projetoUsa("", id)
	c.config(`{"codex_idioma":"pt"}`)
	c.n.InstrucoesCodex = func(context.Context, []string, string) (string, error) {
		_, err := c.n.tirarConta(id)
		return "", err
	}
	if cod, x := c.post("/api/ia/codex/abrir", map[string]any{"projeto": c.projeto, "contas": true}); cod != 409 || !strings.Contains(x, "A conta Trabalho foi tirada") {
		t.Fatal(cod, x)
	}
}

// O que a tela lê das pastas das contas: os arquivos que cobrariam por uso e a conversa de um terminal avulso.
func TestTelaLeAsOutrasContas(t *testing.T) {
	c := novaCenaContas(t)
	escrever(t, filepath.Join(c.n.pastaDaConta(usoClaude, "claude-2-7f3a"), "settings.json"), `{"apiKeyHelper":"x"}`)
	escrever(t, filepath.Join(c.n.pastaDaConta(usoCodex, "codex-2-7f3a"), "config.toml"), "model_provider = \"outro\"\n")
	x := c.lerDe("/api/cobranca")
	for _, quer := range []string{`claude-2-7f3a\\settings.json`, `codex-2-7f3a\\config.toml`} {
		if !strings.Contains(x, quer) {
			t.Errorf("sem %s em %s", quer, x)
		}
	}
	e := regOk(c.n.espaco(c.projeto))(t)
	escrever(t, c.n.transcricaoPadrao("claude-2-7f3a", e.Caminho, "avulsa-1"), regUser("human", "do avulso")+"\n")
	if x := c.lerDe("/api/conversa/texto?ws=" + e.ID + "&sessao=avulsa-1"); !strings.Contains(x, "do avulso") {
		t.Error(x)
	}
}

// ---------- o que o orquestrador não pode ----------

func TestOrquestradorNaoEscolheConta(t *testing.T) {
	c := novaCenaContas(t)
	c.abrirOrq(pedidoOrq{})
	id := strings.Fields(deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
	p := pedidoDe(usoClaude, id)
	p["conta"] = "claude-2-7f3a"
	recusa(t, c.orqS, "c-delegate", p, "conta")
	if as := regOk(c.reg(c.r.WS).reg.Agentes(0))(t); len(as) != 1 {
		t.Fatalf("%+v", as)
	}
	const trecho = "- Conta: cada projeto tem a sua, escolhida pelo dono em Suas IAs. Você não escolhe, não troca nem sugere outra por causa do limite"
	if md := lerArq(t, filepath.Join(c.r.Dir, "prompt.md")); !strings.Contains(md, trecho) {
		t.Fatal(md)
	}
}

// Com uma conta por IA: nada nos comandos, nos recibos nem nos textos fala de conta. Os textos são os de antes de haver contas.
func TestUmaContaAbreComoAntes(t *testing.T) {
	c := novaCenaAjCodex(t, "app")
	semConta := func(quem string, env []string, quer ...string) {
		t.Helper()
		var nomes []string
		for _, v := range env {
			nome, _, _ := strings.Cut(v, "=")
			nomes = append(nomes, nome)
		}
		if !slices.Equal(nomes, quer) {
			t.Errorf("%s: %q", quem, nomes)
		}
	}
	base := []string{"COMPASSO_URL", "COMPASSO_WS", "COMPASSO_AGENTE", "CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN"}
	semConta("orquestrador", c.r.Comando.Env, append(slices.Clone(base), envChave)...)
	if md := lerArq(t, filepath.Join(c.r.Dir, "prompt.md")); strings.Contains(md, "- Conta:") || strings.Contains(md, "{{") {
		t.Error(md)
	}
	id := c.task()
	quer := "A1 abrindo para " + id + " (claude/haiku/low). O aviso da entrega chega sozinho: não fique consultando."
	if r := deve(t, c.orqS, "c-delegate", pedidoDe(usoClaude, id), "abrindo"); r != quer {
		t.Errorf("%q, quero %q", r, quer)
	}
	semConta("ajudante", c.evento("abrir").Comando.Env, append(slices.Clone(base), envChave)...)
	id = c.task()
	quer = "A2 abrindo para " + id + " (codex/gpt-9/low). O aviso da entrega chega sozinho: não fique consultando.\n" +
		"A task deve gastar até 5% das 5 horas do Codex, e sobravam 89% até o teto."
	if r := deve(t, c.orqS, "c-delegate", pedidoDe(usoCodex, id), "abrindo"); r != quer {
		t.Errorf("%q, quero %q", r, quer)
	}
	semConta("Codex", c.evento("abrir").Comando.Env, append(slices.Clone(base), envDoHookCodex, envChave)...)
	if b, _ := json.Marshal(c.n.config()); strings.Contains(strings.Replace(string(b), `"varias_contas":{}`, "", 1), "conta") {
		t.Errorf("%s", b)
	}
	if x := c.arvore(c.r.WS).Missoes[0].Contas; x != nil {
		t.Errorf("%+v", x)
	}
	if _, err := os.Stat(filepath.Join(c.n.dados(c.n.Casa), "contas")); err == nil {
		t.Error("nasceu a pasta das contas")
	}
}
