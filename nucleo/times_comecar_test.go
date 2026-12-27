package main

// Começar uma missão com um time: a recusa que não cria nada, o que muda só desta vez, o mesmo pedido duas vezes, e o que o
// orquestrador e a tela recebem.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// comTime: o pedido da tela para o time como está salvo.
func comTime(t *testing.T, n *Nucleo, nome string) pedidoOrq {
	t.Helper()
	it := acharTime(regOk(n.lerTimes())(t), chaveNome(nome))
	p := &pedidoTime{Chave: it.Chave, Versao: it.Versao, Orquestrador: it.Orquestrador}
	for _, m := range it.Membros {
		p.Membros = append(p.Membros, membroDesta{m.Nome, m.CLI, m.Modelo, m.Effort, m.Depois})
	}
	return pedidoOrq{Missao: "Padaria", Objetivo: pedidoSite, Time: p}
}

func novaBancadaTime(t *testing.T) *bancada {
	t.Helper()
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	return b
}

func TestComecarComTime(t *testing.T) {
	b := novaBancadaTime(t)
	x := timeSite()
	x.Orquestrador = OrqDoTime{"sonnet", "medium"}
	salvarTime(t, b.n, x)
	antes := conteudo(t, b.n.pastaTimes("criar-um-site.json"))
	p := comTime(t, b.n, x.Nome)
	// só desta vez: o Layout não vem, os Textos trocam de modelo, e a Conferência entra já
	p.Time.Membros = []membroDesta{{"Conferência", "claude", "haiku", "low", false}, {"Textos", "claude", "opus", "max", false}}
	p.Time.Orquestrador.Effort = "high"
	r, orq := b.orq(p)
	args := strings.Join(r.Comando.Args, " ")
	plTem(t, args, "--model sonnet", "--effort high", `Voce e o O1 da missao M1. O time "Criar um site" ja esta abrindo`)

	e := b.reg(r.WS)
	m := regOk(e.reg.Missoes())(t)[0]
	td := regOk(e.timeDe(m))(t)
	if m.Nome != "Padaria" || m.Objetivo != pedidoSite || td.Pedido != pedidoSite || len(td.Tasks) != 2 {
		t.Fatalf("%+v %+v", m, td)
	}
	b.ate(r.WS, td.Tasks["Textos"], "vivo")
	b.ate(r.WS, td.Tasks["Conferência"], "vivo")
	if s := doTime(t, e); s != "A1 Textos claude/opus/max, A2 Conferência claude/haiku/low" {
		t.Fatal("a ordem é a do time:", s)
	}
	if conteudo(t, b.n.pastaTimes("criar-um-site.json")) != antes {
		t.Fatal("o time salvo mudou")
	}
	md := conteudo(t, filepath.Join(r.Dir, "prompt.md"))
	plTem(t, md, "\n## Objetivo da missão\n"+pedidoSite, "\n## Time desta missão: Criar um site\n- "+td.Tasks["Textos"], regrasDoTime)
	if strings.Contains(md, "Layout: não chegou") {
		t.Fatal(md)
	}
	deve(t, orq, "c-team", nil, "## Time desta missão: Criar um site")

	// o mesmo pedido de novo: nem outra missão, nem outro time
	cod, corpo := b.post("/api/orquestrador", projetoDe(b, p))
	if cod != 409 || !strings.Contains(corpo, "já existe a missão M1 com esse nome") || len(regOk(e.reg.Missoes())(t)) != 1 || len(regOk(e.reg.Agentes(0))(t)) != 3 {
		t.Fatal(cod, corpo)
	}
	// reaberta, é a missão de sempre: pede a situação, com o time nas instruções
	b.encerrar(r.WS, r.Agente)
	r, _ = b.orq(pedidoOrq{DoZero: true})
	if a := r.Comando.Args; !strings.HasSuffix(a[len(a)-1], pedirSituacao) {
		t.Fatal(a)
	}
}

func projetoDe(b *bancada, p pedidoOrq) pedidoOrq {
	p.Projeto = b.projeto
	return p
}

// Dois cliques, ou duas janelas, ao mesmo tempo.
func TestComecarComTimeEmDobro(t *testing.T) {
	b := novaBancadaTime(t)
	salvarTime(t, b.n, timeSite())
	p := projetoDe(b, comTime(t, b.n, "Criar um site"))
	p.Terminal = "wt"
	e := regOk(b.n.espaco(b.projeto))(t)
	regOk(lerCLIs(e.dir))(t) // o projeto já aberto, como na tela: o clis.json nasce no primeiro uso, e a disputa por ele não é daqui
	var espera sync.WaitGroup
	cods, corpos := make([]int, 4), make([]string, 4)
	for i := range cods {
		espera.Go(func() { cods[i], corpos[i] = b.post("/api/orquestrador", p) })
	}
	espera.Wait()
	slices.Sort(cods)
	if !slices.Equal(cods, []int{200, 409, 409, 409}) || len(regOk(e.reg.Missoes())(t)) != 1 || len(regOk(e.reg.Tasks(0))(t)) != 2 {
		t.Fatal(cods, corpos)
	}
}

// Cada recusa vem antes de a missão nascer, e diz de quem é.
func TestComecarComTimeRecusado(t *testing.T) {
	b := novaBancadaTime(t)
	salvarTime(t, b.n, timeSite())
	so := timeSite()
	so.Nome, so.Projeto = "De outro projeto", t.TempDir()
	salvarTime(t, b.n, so)
	perdeu := timeSite()
	perdeu.Nome, perdeu.Membros[1].Skills = "Perdeu", []string{"sumiu"}
	salvarTime(t, b.n, perdeu)
	for nome, x := range map[string]struct {
		time   string
		muda   func(*pedidoOrq)
		cod    int
		membro string
		quer   string
	}{
		"apagado":           {"Criar um site", func(p *pedidoOrq) { p.Time.Chave = "nao-ha" }, 409, "", "não existe mais neste projeto"},
		"de outro projeto":  {"De outro projeto", func(*pedidoOrq) {}, 409, "", "não existe mais neste projeto"},
		"mudou":             {"Criar um site", func(p *pedidoOrq) { p.Time.Versao = "abc" }, 409, "", "mudou depois que você o escolheu"},
		"sem pedido":        {"Criar um site", func(p *pedidoOrq) { p.Objetivo = " " }, 400, "", "faltam o nome da missão e o pedido"},
		"membro que não há": {"Criar um site", func(p *pedidoOrq) { p.Time.Membros[0].Nome = "Outro" }, 400, "", `o time não tem \"Outro\"`},
		"um só":             {"Criar um site", func(p *pedidoOrq) { p.Time.Membros = p.Time.Membros[:1] }, 400, "", "de 2 a 6"},
		"ninguém já":        {"Criar um site", func(p *pedidoOrq) { p.Time.Membros[0].Depois, p.Time.Membros[1].Depois = true, true }, 400, "", "entrar já"},
		"modelo":            {"Criar um site", func(p *pedidoOrq) { p.Time.Membros[1].Modelo = "gpt-9" }, 400, "Layout", "gpt-9"},
		"Codex desligado":   {"Criar um site", func(p *pedidoOrq) { p.Time.Membros[2].CLI, p.Time.Membros[2].Modelo = "codex", "gpt-9" }, 409, "Conferência", "Os ajudantes em Codex estão desligados"},
		"skill que sumiu":   {"Perdeu", func(*pedidoOrq) {}, 400, "Layout", "a skill sumiu não está nesta máquina"},
	} {
		p := projetoDe(b, comTime(t, b.n, x.time))
		x.muda(&p)
		cod, corpo := b.post("/api/orquestrador", p)
		var r struct{ Membro string }
		if err := json.Unmarshal([]byte(corpo), &r); err != nil || cod != x.cod || r.Membro != x.membro || !strings.Contains(corpo, x.quer) {
			t.Errorf("%s: %d %s", nome, cod, corpo)
		}
	}
	e := regOk(b.n.espaco(b.projeto))(t)
	if ms := regOk(e.reg.Missoes())(t); len(ms) != 0 {
		t.Fatalf("nasceu missão: %+v", ms)
	}
	if ds := nomesNoDisco(t, e.dir); strings.Contains(ds, "missoes") {
		t.Fatal(ds)
	}

	// quem passa a entrar já não pode dividir o lugar de outro
	x := timeSite()
	x.Nome, x.Membros[2].Muda = "Cruza", []string{"site"}
	salvarTime(t, b.n, x)
	p := projetoDe(b, comTime(t, b.n, "Cruza"))
	p.Time.Membros[2].Depois = false
	if cod, corpo := b.post("/api/orquestrador", p); cod != 400 || !strings.Contains(corpo, `"membro":"Conferência"`) || !strings.Contains(corpo, "também é de Textos") {
		t.Fatal(cod, corpo)
	}
}

// Trocar para o Codex só desta vez deixa de fora o que é só do Claude.
func TestTimeDesta(t *testing.T) {
	x := timeSite()
	x.Membros[0].Skills, x.Membros[0].MCPs = []string{"pintar"}, []string{"notas"}
	p := pedidoTime{Orquestrador: x.Orquestrador, Membros: []membroDesta{{"textos", "codex", "gpt-9", "ultra", false}, {"Layout", "claude", "opus", "low", true}}}
	y := regOk(p.desta(x))(t)
	if a := y.Membros[0]; len(y.Membros) != 2 || a.CLI != "codex" || len(a.Skills)+len(a.MCPs) != 0 || a.Muda[0] != `site\textos` || !y.Membros[1].Depois {
		t.Fatalf("%+v", y)
	}
	if len(x.Membros) != 3 || x.Membros[0].CLI != "claude" || len(x.Membros[0].Skills) != 1 {
		t.Fatalf("mexeu no time salvo: %+v", x)
	}
}

// Computador apertado: um abre, os outros esperam na ordem, e o orquestrador já lê a fila nas instruções.
func TestComecarComTimeNaFila(t *testing.T) {
	c := novaCenaFila(t, "wt")
	x := timeSite()
	x.Membros[2].Depois = false
	salvarTime(t, c.n, x)
	c.medida(5, 100)
	r, _ := c.bancada.orq(comTime(t, c.n, x.Nome))
	plTem(t, conteudo(t, filepath.Join(r.Dir, "prompt.md")), "A2 claude/haiku/low na fila", "A3 claude/opus/max na fila")
	c.quer("A2 1 memoria, A3 2 memoria")
}

// Um membro que não abre não derruba os outros nem o orquestrador, que fica sabendo.
func TestComecarComTimeEUmNaoAbre(t *testing.T) {
	b := novaBancadaTime(t)
	salvarTime(t, b.n, timeSite())
	e := regOk(b.n.espaco(b.projeto))(t)
	// uma pasta no lugar do task.md do primeiro: a delegação dele falha na hora
	if err := os.MkdirAll(filepath.Join(e.dir, "missoes", "M1", "tasks", "001-textos", "task.md"), 0o755); err != nil {
		t.Fatal(err)
	}
	r, _ := b.orq(comTime(t, b.n, "Criar um site"))
	plTem(t, conteudo(t, filepath.Join(r.Dir, "prompt.md")), "Textos não abriu: ", `c-team(chamar: "Textos")`)
	b.ate(r.WS, "002-layout", "vivo")
}

// Com "Pedir a situação" desligada, o time abre do mesmo jeito, o orquestrador fica calado e recebe a entrega.
func TestComecarComTimeCalado(t *testing.T) {
	b := novaBancadaTime(t)
	salvarTime(t, b.n, timeSite())
	b.config(`{"pedir_situacao":false}`)
	r, _ := b.orq(comTime(t, b.n, "Criar um site"))
	if s := strings.Join(r.Comando.Args, " "); strings.Contains(s, "ja esta abrindo") {
		t.Fatal(s)
	}
	a := b.ate(r.WS, "001-textos", "vivo")
	b.sessao(r.WS, r.Agente, r.Comando.Args[1], "startup")
	deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "pronto"}, "Entregue")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:001] done") {
		t.Fatalf("%q", x)
	}
}

// A lista diz quais valem no projeto aberto, e por que os membros em Claude esperariam.
func TestTimesParaOInicio(t *testing.T) {
	c := novaCenaTeto(t)
	salvarTime(t, c.n, timeSite())
	so := timeSite()
	so.Nome, so.Projeto = "So la", t.TempDir()
	salvarTime(t, c.n, so)
	v := c.times(t, c.r.WS)
	if !v.Comeca || v.Espera != "" || !v.Itens[0].Aqui || v.Itens[1].Aqui {
		t.Fatalf("%+v", v)
	}
	if v = c.times(t, ""); v.Itens[0].Aqui { // a Home não tem projeto
		t.Fatalf("%+v", v)
	}
	c.usou(92, 2*time.Hour)
	if v = c.times(t, c.r.WS); !strings.HasPrefix(v.Espera, "as 5 horas do Claude estão em 92%, e o teto é ") {
		t.Fatal(v.Espera)
	}
	c.config(`{"fila_limite_5h":false}`)
	if v = c.times(t, c.r.WS); v.Espera != "" {
		t.Fatal(v.Espera)
	}
}
