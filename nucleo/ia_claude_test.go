package main

// A página do Claude: cada escolha chega ao claude.exe como argumento ou settings.json, no orquestrador, no ajudante e no
// avulso; sem escolha, tudo abre como antes; desligado, nada novo abre.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func (b *bancada) config(corpo string) {
	b.t.Helper()
	if cod, x := b.mudar(corpo); cod != 200 {
		b.t.Fatal(corpo, cod, x)
	}
}

func (b *bancada) avulso(corpo map[string]any) (int, aberturaClaude, string) {
	b.t.Helper()
	p := map[string]any{"projeto": b.projeto}
	for k, v := range corpo {
		p[k] = v
	}
	cod, x := b.post("/api/ia/claude/abrir", p)
	var a aberturaClaude
	if err := json.Unmarshal([]byte(x), &a); err != nil {
		b.t.Fatal(x)
	}
	return cod, a, x
}

// asOpcoes: só as chaves do settings.json que a página do Claude põe.
func asOpcoes(t *testing.T, s map[string]any) string {
	t.Helper()
	so := map[string]any{}
	for _, k := range []string{"verbose", "language", "autoCompactWindow", "attribution"} {
		if v, tem := s[k]; tem {
			so[k] = v
		}
	}
	b, err := json.Marshal(so)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestOpcoesDoClaudeEmCadaAbertura(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	b.sessao(r.WS, r.Agente, "s-1", "startup")
	id := b.delegar(orq, "Olhar")
	aj := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, aj.ID, "s-2", "startup")
	e := b.reg(r.WS)
	dirAj, err := e.dirAgente(aj)
	if err != nil {
		t.Fatal(err)
	}
	de := func(dir string) string {
		t.Helper()
		var s map[string]any
		if err := lerJSON(filepath.Join(dir, "settings.json"), &s); err != nil {
			t.Fatal(err)
		}
		if s["hooks"] == nil || s["forceLoginMethod"] != "claudeai" { // num --settings só: nada do que já ia pode sumir
			t.Fatal("sumiu o que o compasso já mandava:", s)
		}
		return asOpcoes(t, s)
	}
	for _, x := range []struct{ corpo, quer string }{
		{`{}`, `{}`}, // o padrão: nenhuma chave a mais do que antes
		{`{"claude_verbose":true}`, `{"verbose":true}`},
		{`{"claude_verbose":false,"claude_idioma":"pt"}`, `{"language":"português do Brasil"}`},
		{`{"claude_idioma":"padrao","claude_compactar":"200k"}`, `{"autoCompactWindow":200000}`},
		{`{"claude_compactar":"automatico","claude_assinar":false}`, `{"attribution":{"commit":"","pr":""}}`},
	} {
		b.config(x.corpo)
		m, err := e.reg.Missao(aj.MissaoID)
		if err != nil {
			t.Fatal(err)
		}
		a, err := e.reg.Agente(r.Agente)
		if err != nil {
			t.Fatal(err)
		}
		tk, err := e.reg.TaskPorCodigo(id)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := b.n.sessaoClaude(e, b.n.aberturaDe(e, m, a, r.Dir), retomada{}, false); err != nil {
			t.Fatal(err)
		}
		cmd, err := b.n.comandoAjudante(e, tk, b.n.aberturaDe(e, m, aj, dirAj), strings.Fields(cliPadrao["claude"]), retomada{})
		if err != nil {
			t.Fatal(err)
		}
		// o modelo e o effort da delegação continuam mandando
		if i := slices.Index(cmd.Args, "--model"); i < 0 || !slices.Equal(cmd.Args[i:i+4], []string{"--model", "haiku", "--effort", "low"}) {
			t.Fatalf("%q", cmd.Args)
		}
		cod, av, _ := b.avulso(nil)
		if o, j, v := de(r.Dir), de(dirAj), asOpcoes(t, av.Settings); cod != 200 || o != x.quer || j != x.quer || v != x.quer {
			t.Fatalf("%s: orquestrador %s, ajudante %s, avulso %d %s", x.corpo, o, j, cod, v)
		}
	}
}

// O avulso seguia a permissão do orquestrador: começa igual a ela, e depois cada um tem a sua.
func TestPermissaoDoAvulso(t *testing.T) {
	for arquivo, quer := range map[string]string{
		"":                              "bypassPermissions",
		`{"bypass_orquestrador":true}`:  "bypassPermissions",
		`{"bypass_orquestrador":false}`: "default",
		`{"bypass_orquestrador":false,"claude_permissao":"nada"}`: "default",
	} {
		b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
		if arquivo != "" {
			escrever(t, b.n.arqConfig(), arquivo)
		}
		if cod, a, x := b.avulso(nil); cod != 200 || a.Permissao != quer {
			t.Fatalf("%s: %d %s", arquivo, cod, x)
		}
	}
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.config(`{"bypass_orquestrador":false}`)
	if _, a, _ := b.avulso(nil); a.Permissao != "bypassPermissions" {
		t.Fatal("mudar o orquestrador mudou o avulso:", a.Permissao)
	}
	b.config(`{"claude_permissao":"edicoes"}`)
	if _, a, _ := b.avulso(nil); a.Permissao != "acceptEdits" || b.n.config().BypassOrquestrador {
		t.Fatal(a.Permissao)
	}
}

func TestModeloDoAvulso(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	quer := func(corpo map[string]any, modelo, effort string) aberturaClaude {
		t.Helper()
		cod, a, x := b.avulso(corpo)
		if cod != 200 || a.Modelo != modelo || a.Effort != effort {
			t.Fatalf("%v: %d %s", corpo, cod, x)
		}
		return a
	}
	quer(nil, "", "") // ninguém escolheu padrão: o Claude decide, como antes
	quer(map[string]any{"modelo": "opus"}, "opus", "")
	if cod, x := b.post("/api/ia/claude/modelos", map[string]any{"padrao": "sonnet", "modelo": "sonnet", "effort": "high"}); cod != 200 {
		t.Fatal(cod, x)
	}
	quer(nil, "sonnet", "high")
	quer(map[string]any{"effort": "low"}, "sonnet", "low")
	quer(map[string]any{"modelo": "opus", "effort": "max"}, "opus", "max")

	// o último aberto só vira o padrão com a opção ligada, pelo menu e com um modelo da lista
	quer(map[string]any{"modelo": "opus", "do_menu": true}, "opus", "")
	b.config(`{"claude_ultimo_padrao":true}`)
	quer(map[string]any{"modelo": "opus"}, "opus", "")
	quer(map[string]any{"modelo": "claude-opus-4-6", "do_menu": true}, "claude-opus-4-6", "")
	if p := b.n.config().ClaudeModelos.Padrao; p != "sonnet" {
		t.Fatal(p)
	}
	if a := quer(map[string]any{"modelo": "opus", "do_menu": true}, "opus", ""); !a.PadraoMudou || b.n.config().ClaudeModelos.Padrao != "opus" {
		t.Fatal(a, b.n.config().ClaudeModelos.Padrao)
	}
	if a := quer(map[string]any{"do_menu": true}, "opus", ""); a.PadraoMudou {
		t.Fatal("nada mudou")
	}
	for campo, corpo := range map[string]map[string]any{
		"projeto": {"projeto": "pasta"}, "modelo": {"modelo": "--mcp-config"}, "effort": {"effort": "muito"},
	} {
		if cod, _, x := b.avulso(corpo); cod != 400 || !strings.Contains(x, `"campo":"`+campo+`"`) {
			t.Fatal(cod, x)
		}
	}
}

// A linha de status vai no settings de quem pergunta como abrir, menos no projeto liberado: lá o número não é da conta.
func TestAbrirTrazALinhaDeStatus(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	quer := map[string]any{"type": "command", "command": b.n.comandoLinha("/api/uso/vivo")}
	for _, manda := range []bool{false, true} {
		b.config(fmt.Sprintf(`{"arquivo_manda":{%q:%t}}`, b.projeto, manda))
		cod, a, x := b.avulso(nil)
		if cod != 200 || a.ArquivoManda != manda {
			t.Fatal(cod, x)
		}
		linha, tem := a.Settings["statusLine"]
		if poe := !manda && acharGitBash() != ""; tem != poe || poe && !reflect.DeepEqual(linha, quer) {
			t.Fatal(manda, x)
		}
	}
	b.config(fmt.Sprintf(`{"arquivo_manda":{%q:false}}`, b.projeto))
	for _, v := range []string{"PATH", "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA", "CLAUDE_CODE_GIT_BASH_PATH"} {
		t.Setenv(v, "")
	}
	if _, a, x := b.avulso(nil); a.Settings["statusLine"] != nil {
		t.Fatal("sem Git Bash:", x)
	}
}

// Desligado: nada novo abre, com recusa clara; quem está aberto continua, e quem está na fila espera.
func TestClaudeDesligado(t *testing.T) {
	c := novaCenaFila(t, "wt")
	aberta, a1 := c.abrir("Primeira")
	c.sessao(c.r.WS, a1.ID, "aj-1", "startup")
	c.medida(5, 100)
	_, a2 := c.entrar("Segunda")
	c.config(`{"claude_ligado":false}`)
	c.medida(120, 10)
	c.n.conferirFila()
	c.quer(a2.Codigo() + " 1 desligado")

	recusou := func(cod int, x string) {
		t.Helper()
		if cod != 409 || !strings.Contains(x, "Claude Code está desligado no compasso") {
			t.Fatal(cod, x)
		}
	}
	recusou(c.post("/api/orquestrador", pedidoOrq{Projeto: c.projeto, Missao: "Outra"}))
	cod, _, x := c.avulso(nil)
	recusou(cod, x)
	recusou(c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": a2.ID}))
	id := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Terceira"}, "id: "))[1]
	// o agente lê a frase sem a marca interna da recusa, que continua no log
	if txt, erro := chamar(t, c.orq, "c-delegate", delegacaoDe(id)); !erro || !strings.HasSuffix(txt, "Claude Code") || !strings.Contains(txt, "desligado no compasso") {
		t.Fatalf("%v %q", erro, txt)
	}
	if ls := regOk(lerLog(c.projeto, "", false, 0))(t); !slices.ContainsFunc(ls, func(l string) bool {
		return strings.Contains(l, "c-delegate") && strings.Contains(l, "Claude Code: transição inválida")
	}) {
		t.Fatal("o log perdeu o erro inteiro:", ls)
	}
	if ms, _ := c.reg(c.r.WS).reg.Missoes(); len(ms) != 1 {
		t.Fatal("a recusa criou a missão:", ms)
	}
	c.ate(c.r.WS, aberta, "vivo")

	c.config(`{"claude_ligado":true}`)
	c.n.conferirFila()
	c.espera(c.r.WS, a2.ID, "vivo")
}

func TestRecomecarComClaudeDesligadoNaoFecha(t *testing.T) {
	c, _ := cenaApp(t)
	c.b.config(`{"claude_ligado":false}`)
	for _, id := range []int64{c.a.ID, c.r.Agente} {
		if cod, x := c.recomecar(id); cod != 409 || !strings.Contains(x, "desligado") {
			t.Fatal(cod, x)
		}
	}
	c.b.ate(c.r.WS, c.id, "vivo")
	c.b.espera(c.r.WS, c.r.Agente, "vivo")
}

func TestOrdemDasIasEBarra(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	ordem := func() (ias []string) {
		resp, err := http.Get(b.srv.URL + "/api/uso")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var r respostaUso
		if err := json.NewDecoder(resp.Body).Decode(&r); err != nil {
			t.Fatal(err)
		}
		for _, u := range r.IAs {
			ias = append(ias, u.IA)
		}
		return ias
	}
	if o := ordem(); !reflect.DeepEqual(o, iasConhecidas) {
		t.Fatal(o)
	}
	b.config(`{"ias_ordem":["codex","claude"]}`)
	if o := ordem(); !reflect.DeepEqual(o, []string{"codex", "claude", "antigravity"}) {
		t.Fatal(o)
	}
	for corpo, erro := range map[string]string{
		`{"ias_ordem":["claude","claude"]}`: "ias_ordem: esperava", `{"ias_ordem":["gemini"]}`: "ias_ordem: esperava",
		`{"ias_ordem":[]}`: "ias_ordem: esperava", `{"ias_ordem":null}`: "ias_ordem: esperava",
		`{"claude_ligado":1}`:                                        "claude_ligado: esperava true ou false",
		`{"claude_permissao":"auto"}`:                                "claude_permissao: esperava bypass, edicoes ou perguntar",
		`{"claude_verbose":null}`:                                    "claude_verbose: esperava",
		`{"claude_idioma":"fr"}`:                                     "claude_idioma: esperava padrao, pt, en ou es",
		`{"claude_compactar":"50k"}`:                                 "claude_compactar: esperava automatico, 400k, 200k ou 100k",
		`{"claude_assinar":"nao"}`:                                   "claude_assinar: esperava",
		`{"claude_barra_5h":0}`:                                      "claude_barra_5h: esperava",
		`{"claude_barra_semana":0}`:                                  "claude_barra_semana: esperava",
		`{"claude_barra_fable":0}`:                                   "claude_barra_fable: esperava",
		`{"claude_ultimo_padrao":"opus"}`:                            "claude_ultimo_padrao: esperava",
		`{"claude_modelos":{"lista":[{"id":"opus","nome":"Opus"}]}}`: "claude_modelos: muda por POST /api/ia/claude/modelos",
	} {
		if cod, x := b.mudar(corpo); cod != 400 || !strings.HasPrefix(x, erro) {
			t.Fatalf("%s: %d %q", corpo, cod, x)
		}
	}
}
