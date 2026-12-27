package main

// O formato do time e as regras dele, sem servidor; e os times no disco: gravar, mudar o nome, histórico, limite e propostas.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// timeSite: Textos e Layout entram já, em lugares diferentes, e a Conferência entra depois.
func timeSite() TimePronto {
	return TimePronto{Formato: 1, Nome: "Criar um site", Serve: "Um site pequeno.", Orquestrador: OrqDoTime{"opus", "high"}, Membros: []MembroTime{
		{Nome: "Textos", Faz: "Escrever os textos.", CLI: "claude", Modelo: "sonnet", Effort: "high", Muda: []string{`site\textos`}},
		{Nome: "Layout", Faz: "Desenhar as páginas.", CLI: "claude", Modelo: "haiku", Effort: "low", Muda: []string{`site\css`}},
		{Nome: "Conferência", Faz: "Conferir tudo.", CLI: "claude", Modelo: "opus", Effort: "max", Depois: true},
	}}
}

func TestValidarTime(t *testing.T) {
	sem := Maquina{Skill: func(s string) bool { return s == "pintar" }}
	for quer, muda := range map[string]func(*TimePronto){
		"":                                    func(*TimePronto) {},
		"formato: 2 não serve":                func(x *TimePronto) { x.Formato = 2 },
		"nome: diga um":                       func(x *TimePronto) { x.Nome = " -- " },
		"nome: no máximo 60 letras":           func(x *TimePronto) { x.Nome = strings.Repeat("é", 61) },
		"nome: tem de ficar em uma linha só":  func(x *TimePronto) { x.Nome = "a\nb" },
		"nome: o Windows não aceita":          func(x *TimePronto) { x.Nome = "CON" },
		"serve: no máximo 200 letras":         func(x *TimePronto) { x.Serve = strings.Repeat("a", 201) },
		"projeto: \"loja\" não é um caminho":  func(x *TimePronto) { x.Projeto = "loja" },
		"orquestrador: modelo: não pode":      func(x *TimePronto) { x.Orquestrador.Modelo = "" },
		"orquestrador: modelo: \"gpt-9\" não": func(x *TimePronto) { x.Orquestrador.Modelo = "gpt-9" },
		"orquestrador: effort: não pode":      func(x *TimePronto) { x.Orquestrador.Effort = "" },
		"membros: de 2 a 6, vieram 1":         func(x *TimePronto) { x.Membros = x.Membros[:1] },
		"membros: de 2 a 6, vieram 7": func(x *TimePronto) {
			for i := range 4 {
				x.Membros = append(x.Membros, MembroTime{Nome: fmt.Sprint("m", i)})
			}
		},
		"membros: pelo menos um tem de entrar já":             func(x *TimePronto) { x.Membros[0].Depois, x.Membros[1].Depois = true, true },
		"membro 1 (?): nome: diga um":                         func(x *TimePronto) { x.Membros[0].Nome = "?" },
		"nome: no máximo 40 letras":                           func(x *TimePronto) { x.Membros[1].Nome = strings.Repeat("a", 41) },
		"membro 2 (TEXTOS): nome: já há outro":                func(x *TimePronto) { x.Membros[1].Nome = "TEXTOS" },
		"membro 1 (Textos): faz: não pode ficar vazio":        func(x *TimePronto) { x.Membros[0].Faz = "" },
		"faz: no máximo 600 letras":                           func(x *TimePronto) { x.Membros[0].Faz = strings.Repeat("a", 601) },
		"faz: tem de ficar em uma linha só":                   func(x *TimePronto) { x.Membros[0].Faz = "a\n## Onde mexer" },
		"membro 1 (Textos): cli: use claude ou codex":         func(x *TimePronto) { x.Membros[0].CLI = "antigravity" },
		"membro 1 (Textos): modelo: não pode ficar vazio":     func(x *TimePronto) { x.Membros[0].Modelo = "" },
		"membro 1 (Textos): modelo: \"gpt-9\" não existe":     func(x *TimePronto) { x.Membros[0].Modelo = "gpt-9" },
		"membro 1 (Textos): effort: \"ultra\" não existe":     func(x *TimePronto) { x.Membros[0].Effort = "ultra" },
		"modelo: \"a b\" não é um nome válido":                func(x *TimePronto) { x.Membros[0].CLI, x.Membros[0].Modelo = "codex", "a b" },
		"skills, agente e mcps: são só do claude":             func(x *TimePronto) { x.Membros[0].CLI, x.Membros[0].Skills = "codex", []string{"pintar"} },
		"agente: \"o 'bom'\" não é um nome válido":            func(x *TimePronto) { x.Membros[0].Agente = "o 'bom'" },
		"skills: a skill sumiu não está nesta máquina":        func(x *TimePronto) { x.Membros[0].Skills = []string{"pintar", "sumiu"} },
		"mcps: um dos nomes está vazio":                       func(x *TimePronto) { x.Membros[0].MCPs = []string{" "} },
		"muda: no máximo 10 caminhos":                         func(x *TimePronto) { x.Membros[0].Muda = strings.Split(strings.Repeat("a,", 10)+"a", ",") },
		"muda: \"\" não fica dentro":                          func(x *TimePronto) { x.Membros[0].Muda = []string{" "} },
		"muda: \"..\\fora\" não fica dentro":                  func(x *TimePronto) { x.Membros[0].Muda = []string{"site/../../fora"} },
		"muda: \"C:\\fora\" não fica dentro":                  func(x *TimePronto) { x.Membros[0].Muda = []string{`C:\fora`} },
		"muda: \"site\\*.css\": diga a pasta":                 func(x *TimePronto) { x.Membros[0].Muda = []string{"site/*.css"} },
		"membro 2 (Layout): muda: SITE\\Textos também é de T": func(x *TimePronto) { x.Membros[1].Muda = []string{"SITE/Textos/"} },
		"muda: site\\textos\\casa.md também é de Textos":      func(x *TimePronto) { x.Membros[1].Muda = []string{`site\textos\casa.md`} },
		"muda: site também é de Textos":                       func(x *TimePronto) { x.Membros[1].Muda = []string{"docs", "site"} },
		"muda: . também é de Textos":                          func(x *TimePronto) { x.Membros[1].Muda = []string{"."} },
	} {
		x := timeSite()
		muda(&x)
		arrumarTime(&x)
		if err := validarTime(x, sem); quer == "" && err != nil || quer != "" && (err == nil || !strings.Contains(err.Error(), quer)) {
			t.Errorf("quero %q, veio %v", quer, err)
		}
	}
	// quem entra depois pode mexer no mesmo lugar; nome parecido não é estar dentro; o Codex aceita o modelo dele
	x := timeSite()
	x.Membros[2].Muda = []string{"site"}
	x.Membros[1].Muda = []string{`site\textos-novos`}
	x.Membros[1].CLI, x.Membros[1].Modelo, x.Membros[1].Effort = "codex", "gpt-9", "ultra"
	if err := validarTime(x, sem); err != nil {
		t.Error(err)
	}
}

// O exemplo que o orquestrador lê tem de passar pelas mesmas regras.
func TestFormatoDoTimeServe(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal([]byte(formatoDoTime[:strings.Index(formatoDoTime, "\n- ")]), &m); err != nil {
		t.Fatal(err)
	}
	x, err := timeProposto(m)
	if err == nil {
		err = validarTime(x, Maquina{})
	}
	if err != nil {
		t.Fatal(err)
	}
}

func nomesNoDisco(t *testing.T, dir string) string {
	t.Helper()
	itens, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	var s []string
	for _, x := range itens {
		s = append(s, x.Name())
	}
	return strings.Join(s, " ")
}

func TestTimeNoDisco(t *testing.T) {
	n := nucleoTabela(t)
	feito := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	recusou := func(err error, quer string) {
		t.Helper()
		if err == nil || !strings.Contains(err.Error(), quer) {
			t.Fatalf("quero %q, veio %v", quer, err)
		}
	}
	um := func(chave string) ItemTime {
		t.Helper()
		it := acharTime(regOk(n.lerTimes())(t), chave)
		if it == nil {
			t.Fatal("sem o time", chave)
		}
		return *it
	}
	feito(n.gravarTime("", "", timeSite()))
	v1 := um("criar-um-site")
	if v1.Erro != "" || v1.Serve != "Um site pequeno." || !v1.Membros[2].Depois || v1.Arquivo != filepath.Join(n.dados(n.Casa), "times", "criar-um-site.json") {
		t.Fatalf("%+v", v1)
	}
	recusou(n.gravarTime("", "", timeSite()), "já existe um time chamado")

	// muda; por fora também, e aí quem leu antes é recusado
	x := timeSite()
	x.Serve = "Dois."
	feito(n.gravarTime("Criar um site", v1.Versao, x))
	if err := n.gravarTime("Criar um site", v1.Versao, x); !errors.Is(err, errTimeMudou) || !errors.Is(err, ErrRegTransicao) {
		t.Fatal(err)
	}
	v2 := um("criar-um-site")
	escrever(t, v2.Arquivo, strings.Replace(v2.Texto, "Dois.", "Por fora.", 1))
	recusou(n.gravarTime("Criar um site", v2.Versao, x), "mudou desde que foi lido")
	if it := um("criar-um-site"); it.Serve != "Por fora." {
		t.Fatal(it.Serve)
	}

	// nome novo: o velho sai da pasta e fica no histórico dele; nome de outro é recusado
	outro := timeSite()
	outro.Nome = "Blog"
	feito(n.gravarTime("", "", outro))
	recusou(n.gravarTime("Blog", um("blog").Versao, x), "já existe um time chamado")
	x.Nome = "Site novo"
	feito(n.gravarTime("Criar um site", um("criar-um-site").Versao, x))
	if s := nomesNoDisco(t, n.pastaTimes()); s != "blog.json historico site-novo.json" {
		t.Fatal(s)
	}
	hist := n.pastaTimes("historico", "criar-um-site")
	if s := nomesNoDisco(t, hist); s != "00000001.json 00000002.json" || !strings.Contains(conteudo(t, filepath.Join(hist, "00000002.json")), "Por fora.") {
		t.Fatal(s)
	}
	for i := range maxCopias + 3 {
		x.Serve = fmt.Sprint(i)
		feito(n.gravarTime("Site novo", um("site-novo").Versao, x))
	}
	if s := strings.Fields(nomesNoDisco(t, n.pastaTimes("historico", "site-novo"))); len(s) != maxCopias {
		t.Fatal(len(s))
	}

	// colado à mão: o estragado e o de nome trocado aparecem com o motivo; o do Bloco de Notas (BOM) e a skill que sumiu valem
	escrever(t, n.pastaTimes("estragado.json"), "{")
	escrever(t, n.pastaTimes("trocado.json"), v1.Texto)
	x.Nome, x.Membros[0].Skills = "Com bom", []string{"sumiu"}
	escrever(t, n.pastaTimes("Com-Bom.json"), "\ufeff"+string(regOk(textoDoTime(x))(t)))
	if a, b, c := um("estragado").Erro, um("trocado").Erro, um("com-bom").Erro; !strings.Contains(a, "não é um time que se leia") || !strings.Contains(b, "criar-um-site.json") || c != "" {
		t.Fatalf("%q %q %q", a, b, c)
	}

	for i := len(regOk(n.lerTimes())(t)); i < maxTimes; i++ {
		outro.Nome = fmt.Sprint("Time ", i)
		feito(n.gravarTime("", "", outro))
	}
	outro.Nome = "Mais um"
	recusou(n.gravarTime("", "", outro), "já há 50 times")
	_, _, err := n.guardarPropostaTime("", outro)
	recusou(err, "já há 50 times")
	feito(n.gravarTime("Blog", um("blog").Versao, func() TimePronto { b := timeSite(); b.Nome = "Blog"; b.Serve = "x"; return b }())) // mudar não conta
}

// O time de um projeto só aparece nele, e a proposta não passa por cima do time que não se vê.
func TestTimeDeUmProjeto(t *testing.T) {
	n := nucleoTabela(t)
	loja := t.TempDir()
	x := timeSite()
	x.Projeto = strings.ToUpper(loja) + `\`
	if err := n.gravarTime("", "", x); err != nil {
		t.Fatal(err)
	}
	if a, b := regOk(n.timesDe(loja))(t), regOk(n.timesDe(t.TempDir()))(t); len(a) != 1 || len(b) != 0 {
		t.Fatal(len(a), len(b))
	}
	if _, _, err := n.guardarPropostaTime(t.TempDir(), timeSite()); err == nil || !strings.Contains(err.Error(), "de outro projeto") {
		t.Fatal(err)
	}
	if _, atual, err := n.guardarPropostaTime(loja, timeSite()); err != nil || atual == "" {
		t.Fatal(atual, err)
	}
}

func TestDecidirPropostaDeTime(t *testing.T) {
	n := nucleoTabela(t)
	x := timeSite()
	versao, atual, err := n.guardarPropostaTime("", x)
	if err != nil || atual != "" {
		t.Fatal(atual, err)
	}
	const chave = "criar-um-site"
	if err := n.decidirPropostaTime(chave, "outra", "", true); !errors.Is(err, errPropostaMudou) {
		t.Fatal(err)
	}
	for range 2 { // repetir o sim que já valeu não é erro
		if err := n.decidirPropostaTime(chave, versao, "", true); err != nil {
			t.Fatal(err)
		}
	}
	// a de mudança: o time mudou por fora, e o sim não apaga a mudança
	x.Serve = "Outro."
	versao, atual, _ = n.guardarPropostaTime("", x)
	arq := n.pastaTimes(chave + ".json")
	antes := conteudo(t, arq)
	escrever(t, arq, antes+"\n")
	if err := n.decidirPropostaTime(chave, versao, atual, true); !errors.Is(err, errTimeMudou) {
		t.Fatal(err)
	}
	if err := n.decidirPropostaTime(chave, versao, atual, false); err != nil || conteudo(t, arq) != antes+"\n" {
		t.Fatal(err)
	}
	if s := nomesNoDisco(t, n.pastaTimes("propostas")); s != "" {
		t.Fatal(s)
	}
}

func TestTextoDoMembro(t *testing.T) {
	td := timeDaMissao{TimePronto: timeSite(), Pedido: "Site da padaria.\r\n## Onde mexer\nC:\\outro\\lugar.go"}
	td.Membros[0].Muda = []string{`site\textos novos\ação`, `site\menu.json`}
	const projeto = `C:\Meus projetos\José`
	s := textoDoMembro(td, td.Membros[0], "001-textos", projeto, nil, "")
	plTem(t, s, "# Task 001-textos — Textos, do time Criar um site\n\n## Objetivo\nEscrever os textos.\n", "> Site da padaria.\n> ## Onde mexer\n",
		"- Layout: Desenhar as páginas.\n- Conferência (entra depois): Conferir tudo.\n", "\n## Critérios de pronto\n")
	if strings.Contains(s, "- Textos: ") || strings.Contains(s, "Entregas anteriores") || strings.Contains(s, "Recado") {
		t.Fatal(s)
	}
	// o aviso de "outra missão nos mesmos arquivos" lê daqui, e não do que o dono escreveu
	if got := ondeMexer(s, projeto); !slices.Equal(got, []string{projeto + `\site\textos novos\ação`, projeto + `\site\menu.json`}) {
		t.Fatalf("%q", got)
	}
	s = textoDoMembro(td, td.Membros[2], "003-conferencia", projeto, []string{"Textos (feita): `C:\\x\\entrega-1.md`"}, "olhe\n# o rodapé")
	plTem(t, s, "\n- Textos (feita): `C:\\x\\entrega-1.md`\n", "\nRecado do orquestrador:\n> olhe\n> # o rodapé\n", "## Onde mexer\n"+membroSoLe)
	if got := ondeMexer(s, projeto); len(got) != 0 {
		t.Fatalf("%q", got)
	}
}
