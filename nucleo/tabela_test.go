package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func nucleoTabela(t *testing.T) *Nucleo {
	n := NovoNucleo()
	n.Casa = t.TempDir()
	return n
}

func linha(titulo string) LinhaTabela { return LinhaTabela{Titulo: titulo} }

func comLinhas(l ...LinhaTabela) Tabela {
	t := tabelaVazia()
	t.Linhas = append(t.Linhas, l...)
	return t
}

func grava(t *testing.T, n *Nucleo, tab Tabela) Tabela {
	t.Helper()
	tab.Versao = n.tabela("").Versao
	nova, err := n.gravarTabela(tab.Versao, tab, Maquina{})
	if err != nil {
		t.Fatal(err)
	}
	return nova
}

func semEstes(nomes ...string) func(string) bool {
	return func(s string) bool { return !slices.Contains(nomes, s) }
}

func TestTabelaVazia(t *testing.T) {
	n := nucleoTabela(t)
	if tab := n.tabela(""); !reflect.DeepEqual(tab, tabelaVazia()) || len(tab.Linhas) != 0 || tab.Padrao.Modelo != "sonnet" {
		t.Fatalf("%+v", tab)
	}
	if h, err := n.historicoTabela(); err != nil || len(h) != 0 {
		t.Fatal(h, err)
	}
	if _, err := os.Stat(n.arqTabela(n.Casa)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("ler não grava:", err)
	}
}

func TestTabelaLimitesEErros(t *testing.T) {
	n := nucleoTabela(t)
	var trinta []LinhaTabela
	for i := range 30 {
		trinta = append(trinta, linha(fmt.Sprintf("Tipo %d", i)))
	}
	if g := grava(t, n, comLinhas(trinta...)); len(g.Linhas) != 30 {
		t.Fatal(len(g.Linhas))
	}
	antes, _ := os.ReadFile(n.arqTabela(n.Casa))

	longo := func(k int) string { return strings.Repeat("é", k) }
	m := Maquina{CLI: semEstes("cloud"), Skill: semEstes("sumiu"), Agente: semEstes("fantasma")}
	uma := func(muda func(*LinhaTabela)) Tabela {
		l := linha("Banco")
		muda(&l)
		return comLinhas(linha("Outra"), l)
	}
	semModelo := tabelaVazia()
	semModelo.Padrao.Modelo = ""
	for quer, tab := range map[string]Tabela{
		"linhas: no máximo 30, vieram 31":           comLinhas(append(trinta, linha("Mais uma"))...),
		"padrão: modelo: não pode ficar vazio":      semModelo,
		"linha 2: título: não pode ficar vazio":     uma(func(l *LinhaTabela) { l.Titulo = "  " }),
		"título: no máximo 60 letras":               uma(func(l *LinhaTabela) { l.Titulo = longo(61) }),
		"linha 2 (outra): título: já há outra":      uma(func(l *LinhaTabela) { l.Titulo = "outra" }),
		"descrição: no máximo 200 letras":           uma(func(l *LinhaTabela) { l.Descricao = longo(201) }),
		"não é: tem de ficar em uma linha só":       uma(func(l *LinhaTabela) { l.NaoE = "a\nb" }),
		"exemplos: no máximo 3":                     uma(func(l *LinhaTabela) { l.Exemplos = []string{"a", "b", "c", "d"} }),
		"(Banco): exemplos: no máximo 200 letras":   uma(func(l *LinhaTabela) { l.Exemplos = []string{longo(201)} }),
		`(Banco): modelo: "sonet" não existe`:       uma(func(l *LinhaTabela) { l.Modelo = "sonet" }),
		`(Banco): effort: "alto" não existe`:        uma(func(l *LinhaTabela) { l.Effort = "alto" }),
		`(Banco): conta: "a b" não é um nome`:       uma(func(l *LinhaTabela) { l.Conta = "a b" }),
		"(Banco): skills: no máximo 10":             uma(func(l *LinhaTabela) { l.Skills = make([]string, 11) }),
		`(Banco): skills: "a b" não é um nome`:      uma(func(l *LinhaTabela) { l.Skills = []string{"a b"} }),
		"skills: a skill sumiu não está":            uma(func(l *LinhaTabela) { l.Skills = []string{"sumiu"} }),
		"agente: o agente fantasma não está":        uma(func(l *LinhaTabela) { l.Agente = "fantasma" }),
		"cli: a CLI cloud não está":                 uma(func(l *LinhaTabela) { l.CLI, l.Modelo, l.Effort = "cloud", "x", "low" }),
		"(Banco): modelo: diga o modelo":            uma(func(l *LinhaTabela) { l.CLI = "codex" }),
		"(Banco): effort: diga o effort":            uma(func(l *LinhaTabela) { l.CLI, l.Modelo = "codex", "gpt-6" }),
		`(Banco): id: "outra" está repetido ou não`: comLinhas(LinhaTabela{ID: "outra", Titulo: "Outra"}, LinhaTabela{ID: "outra", Titulo: "Banco"}),
	} {
		_, err := n.gravarTabela(1, tab, m)
		var e erroTabela
		if err == nil || !errors.As(err, &e) || !strings.Contains(err.Error(), quer) {
			t.Errorf("quero %q, veio %v", quer, err)
		}
	}
	if depois, _ := os.ReadFile(n.arqTabela(n.Casa)); string(depois) != string(antes) {
		t.Fatal("recusa gravou")
	}
	grava(t, n, uma(func(l *LinhaTabela) {
		l.CLI, l.Modelo, l.Effort, l.Conta, l.Skills = "codex", "gpt-6", "high", "trabalho", []string{"ponytail:ponytail"}
	}))
}

func TestTabelaIDEstavel(t *testing.T) {
	n := nucleoTabela(t)
	g := grava(t, n, comLinhas(linha("Tela em Angular"), linha("Tela A"), linha("Tela B")))
	ids := func(t Tabela) (s []string) {
		for _, l := range t.Linhas {
			s = append(s, l.ID)
		}
		return
	}
	if !slices.Equal(ids(g), []string{"tela-angular", "tela", "tela-2"}) {
		t.Fatal(ids(g))
	}
	g.Linhas[0].Titulo = "Outro nome"
	if g = grava(t, n, g); ids(n.tabela(""))[0] != "tela-angular" {
		t.Fatal(ids(g))
	}
}

func TestTabelaConflitoHistoricoDesfazer(t *testing.T) {
	n := nucleoTabela(t)
	for i := range 21 {
		grava(t, n, comLinhas(linha(fmt.Sprintf("Versão %d", i+1))))
	}
	if _, err := n.gravarTabela(20, comLinhas(), Maquina{}); !errors.Is(err, errTabelaMudou) {
		t.Fatal(err)
	}
	h, err := n.historicoTabela()
	if err != nil || len(h) != 20 || h[0].Versao != 20 || h[19].Versao != 1 || h[0].Linhas != 1 || h[0].Quando.IsZero() {
		t.Fatal(len(h), h, err)
	}
	if _, err := n.desfazerTabela(3, h[0].ID); !errors.Is(err, errTabelaMudou) {
		t.Fatal(err)
	}
	for _, id := range []string{"99999999", "../quem-faz", ""} {
		if _, err := n.desfazerTabela(21, id); err == nil || !strings.Contains(err.Error(), "não existe") {
			t.Fatal(id, err)
		}
	}
	volta, err := n.desfazerTabela(21, h[0].ID)
	if err != nil || volta.Versao != 22 || volta.Linhas[0].Titulo != "Versão 20" || n.tabela("").Linhas[0].Titulo != "Versão 20" {
		t.Fatal(volta, err)
	}
	// desfazer entra no histórico: dá para desfazer o desfazer
	if h, _ = n.historicoTabela(); len(h) != 20 || h[0].Versao != 21 {
		t.Fatal(h)
	}
	if volta, err = n.desfazerTabela(22, h[0].ID); err != nil || volta.Linhas[0].Titulo != "Versão 21" {
		t.Fatal(volta, err)
	}
}

func TestTabelaDoProjetoPorCima(t *testing.T) {
	n := nucleoTabela(t)
	projeto := t.TempDir()
	banco := linha("Banco")
	banco.Effort, banco.Skills = "high", []string{"revisar-banco"}
	dono := grava(t, n, comLinhas(banco, linha("Texto")))

	poe := func(s string) Tabela {
		t.Helper()
		escrever(t, n.arqTabela(projeto), s)
		return n.tabela(projeto)
	}
	if got := n.tabela(projeto); !reflect.DeepEqual(got, dono) {
		t.Fatal("sem arquivo do projeto:", got)
	}
	got := poe("\ufeff" + `{"linhas":[{"id":"banco","modelo":"opus","skills":["x"]},{"titulo":"Só daqui"}]}`)
	if l := got.Linhas; len(l) != 3 || l[0].Titulo != "Banco" || l[0].Modelo != "opus" || l[0].Effort != "high" || !slices.Equal(l[0].Skills, []string{"x"}) || l[2].ID != "daqui" {
		t.Fatalf("%+v", l)
	}
	if got := n.tabela(""); !reflect.DeepEqual(got, dono) {
		t.Fatal("a do dono mudou:", got)
	}
	if got := poe(`{"linhas":[{"id":"banco","cli":"codex","modelo":"gpt-6","effort":"low"}]}`); got.Linhas[0].CLI != "codex" {
		t.Fatalf("%+v", got.Linhas[0])
	}
	// projeto que não serve: vale a do dono, inteira
	for _, ruim := range []string{`{`, `{"linhas":[{"id":"banco","skills":["y"],"effort":"alto"}]}`, `{"linhas":[{"id":"banco","cli":"codex"}]}`} {
		if got := poe(ruim); !reflect.DeepEqual(got, dono) {
			t.Fatal(ruim, got)
		}
	}
}

func TestTabelaEstragada(t *testing.T) {
	for _, ruim := range []string{"{", "[]", `{"linhas":[{"id":"a","titulo":"A","modelo":"sonet"}]}`} {
		n := nucleoTabela(t)
		arq := n.arqTabela(n.Casa)
		escrever(t, arq, ruim)
		if got := n.tabela(""); !reflect.DeepEqual(got, tabelaVazia()) {
			t.Fatal(ruim, got)
		}
		if b, err := os.ReadFile(arq); err != nil || string(b) != ruim {
			t.Fatal("ler mexeu no arquivo:", string(b), err)
		}
		grava(t, n, comLinhas(linha("Nova")))
		guardados, _ := filepath.Glob(arq + ".estragado-*")
		if len(guardados) != 1 {
			t.Fatal(guardados)
		}
		if b, _ := os.ReadFile(guardados[0]); string(b) != ruim {
			t.Fatal(string(b))
		}
	}
}

func TestTabelaLinhaQuebrada(t *testing.T) {
	l := linha("Tela")
	l.Skills, l.Agente = []string{"sumiu", "fica"}, "fantasma"
	c := linha("Codex")
	c.CLI, c.Modelo, c.Effort = "codex", "gpt-6", "high"
	tab := comLinhas(l, c)
	arrumarTabela(&tab)
	m := Maquina{CLI: semEstes("codex"), Skill: semEstes("sumiu"), Agente: semEstes("fantasma")}

	r, err := resolver(tab, PedidoTabela{Linha: "tela"}, m)
	if err != nil || !slices.Equal(r.Skills, []string{"fica"}) || r.Agente != "" {
		t.Fatal(r, err)
	}
	quer := []string{"a skill sumiu (linha) não está nesta máquina; o ajudante abre sem ela", "o agente fantasma (linha) não está nesta máquina; o ajudante abre sem agente"}
	if !slices.Equal(r.Avisos, quer) {
		t.Fatalf("%q", r.Avisos)
	}
	r, err = resolver(tab, PedidoTabela{Linha: "codex"}, m)
	if err != nil || r.CLI != "claude" || r.Modelo != "sonnet" || r.Effort != "medium" {
		t.Fatal(r, err)
	}
	if a := avisosDaTabela(tab, m); len(a) != 2 || !slices.Equal(a["codex"], []string{"a CLI codex (linha) não está nesta máquina; vai com claude sonnet/medium"}) || !slices.Equal(a["tela"], quer) {
		t.Fatalf("%q", a)
	}
	// a CLI do padrão sumiu: vale o de fábrica, sem levar o modelo da que sumiu
	tab.Padrao = Escolha{CLI: "codex", Modelo: "gpt-6", Effort: "high"}
	if r, err = resolver(tab, PedidoTabela{}, m); err != nil || r.CLI != "claude" || r.Modelo != "sonnet" {
		t.Fatal(r, err)
	}
}

func TestResolverQuemManda(t *testing.T) {
	l := linha("Construir")
	l.Escolha = Escolha{Conta: "da-linha", Modelo: "sonnet", Effort: "high", Agente: "da-linha", Skills: []string{"s-linha", "comum"}}
	tab := comLinhas(l)
	tab.Padrao = Escolha{CLI: "claude", Conta: "do-padrao", Modelo: "haiku", Effort: "low", Agente: "do-padrao", Skills: []string{"s-padrao"}}
	arrumarTabela(&tab)
	de := func(quem string) Escolha {
		modelo := map[string]string{"dono": "fable", "passo": "best", "troca": "opus"}[quem]
		return Escolha{Modelo: modelo, Effort: "max", Agente: "do-" + quem, Skills: []string{"s-" + quem, "comum"}}
	}
	p := PedidoTabela{Linha: "construir", Dono: de("dono"), Passo: de("passo"), Troca: de("troca"), Porque: "o dono pediu"}

	// tira o mais forte um a um: cada campo cai no seguinte
	for _, c := range []struct {
		vence, modelo string
		tira          func()
	}{
		{"dono", "fable", func() { p.Dono = Escolha{} }},
		{"passo", "best", func() { p.Passo = Escolha{} }},
		{"troca", "opus", func() { p.Troca = Escolha{} }},
		{"linha", "sonnet", func() { p.Linha = "" }},
		{"padrão", "haiku", func() {}},
	} {
		r, err := resolver(tab, p, Maquina{})
		if err != nil || r.Conta != "" || r.De["conta"] != "" || r.Modelo != c.modelo || r.De["modelo"] != c.vence ||
			!strings.HasSuffix(strings.Join(r.Avisos, "|"), "foi ignorada: a conta é a do projeto") ||
			r.De["effort"] != c.vence || r.De["agente"] != c.vence || r.CLI != "claude" || r.De["cli"] != "padrão" {
			t.Fatal(c.vence, r, err)
		}
		c.tira()
	}

	// campo a campo, e as skills somam sem repetir
	r, err := resolver(tab, PedidoTabela{Linha: "construir", Passo: Escolha{Modelo: "opus", Skills: []string{"s-passo", "comum"}}}, Maquina{})
	if err != nil || r.Modelo != "opus" || r.Effort != "high" || r.De["effort"] != "linha" || r.Titulo != "Construir" ||
		!slices.Equal(r.Skills, []string{"s-passo", "comum", "s-linha", "s-padrao"}) || r.De["skill:comum"] != "passo" || r.De["skill:s-padrao"] != "padrão" {
		t.Fatal(r, err)
	}

	troca := func(linha, porque string, e Escolha) (Resolvido, error) {
		return resolver(tab, PedidoTabela{Linha: linha, Troca: e, Porque: porque}, Maquina{})
	}
	for quer, e := range map[string]Escolha{
		"a linha Construir usa sonnet/high; diga em porque o motivo da troca, ou tire modelo e effort": {Modelo: "opus", Effort: "max"},
		"a linha Construir usa sonnet/high; diga em porque o motivo da troca, ou tire effort":          {Modelo: "sonnet", Effort: "max"},
		"a linha Construir usa claude sonnet/high; diga em porque o motivo da troca, ou tire cli":      {CLI: "codex"},
	} {
		if _, err := troca("construir", "  ", e); err == nil || err.Error() != quer {
			t.Errorf("quero %q, veio %v", quer, err)
		}
	}
	if _, err := troca("", "", Escolha{Modelo: "opus"}); err == nil || !strings.HasPrefix(err.Error(), "o padrão usa haiku/low;") {
		t.Fatal(err)
	}
	// repetir a linha e somar skill não pedem motivo
	if r, err = troca("construir", "", Escolha{Modelo: "sonnet", Skills: []string{"mais"}}); err != nil || r.De["modelo"] != "linha" || r.Porque != "" || r.De["skill:mais"] != "troca" {
		t.Fatal(r, err)
	}
	if r, err = troca("construir", " muda tudo ", Escolha{Modelo: "opus"}); err != nil || r.Porque != "muda tudo" || r.De["modelo"] != "troca" {
		t.Fatal(r, err)
	}

	// com outra CLI, repetir o effort da linha é escolha: ela não o daria
	if r, err = troca("construir", "é do codex", Escolha{CLI: "codex", Modelo: "gpt-6", Effort: "high"}); err != nil || r.CLI != "codex" || r.Effort != "high" || r.De["effort"] != "troca" {
		t.Fatal(r, err)
	}
	if r, err = troca("construir", "", Escolha{CLI: "claude", Effort: "high"}); err != nil || r.De["effort"] != "linha" || r.Porque != "" {
		t.Fatal("repetir a CLI não é troca:", r, err)
	}

	// outra CLI não herda modelo, effort, conta nem agente da claude
	if _, err := resolver(tab, PedidoTabela{Linha: "construir", Dono: Escolha{CLI: "codex", Modelo: "gpt-6"}}, Maquina{}); err == nil || !strings.Contains(err.Error(), "diga modelo e effort") {
		t.Fatal(err)
	}
	r, err = resolver(tab, PedidoTabela{Linha: "construir", Dono: Escolha{CLI: "codex", Modelo: "gpt-6", Effort: "high"}}, Maquina{})
	if err != nil || r.CLI != "codex" || r.Conta != "" || r.Agente != "" || r.De["cli"] != "dono" {
		t.Fatal(r, err)
	}
	if _, err := resolver(tab, PedidoTabela{Dono: Escolha{Modelo: "sonet"}}, Maquina{}); err == nil || !strings.HasPrefix(err.Error(), "modelo: ") {
		t.Fatal(err)
	}
	// linha que não existe nunca recusa: vai o padrão
	if r, err = resolver(tab, PedidoTabela{Linha: "nao-ha"}, Maquina{}); err != nil || r.Linha != "" || r.Modelo != "haiku" || len(r.Avisos) != 2 { // a linha, e a conta do padrão
		t.Fatal(r, err)
	}
}
