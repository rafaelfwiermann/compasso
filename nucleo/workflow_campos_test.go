package main

// O que o formulário da tela precisa: campos para YAML e de volta, comentário, erro sem YAML, trocar o nome e os apagados.

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// wfCheio: 12 passos, com todos os campos e textos no limite.
func wfCheio(frase func(max int) string) Workflow {
	w := Workflow{Formato: 2, Nome: "Tudo cheio", Entrega: frase(maxFrase), Perguntas: []PerguntaWorkflow{}, Passos: []PassoWorkflow{}}
	for i := range maxPerguntas {
		w.Perguntas = append(w.Perguntas, PerguntaWorkflow{Pergunta: frase(maxFrase), Padrao: []string{"", frase(maxFrase)}[i%2]})
	}
	for i := range maxPassos {
		p := PassoWorkflow{Nome: fmt.Sprintf("Passo %d: %s", i+1, frase(40)), Area: areas[i%len(areas)], Quem: []string{"", "ajudante"}[i%2], Skills: []string{},
			Faz: frase(700) + "\n\n  - " + frase(700), Entrega: frase(maxFrase), Pronto: []string{frase(maxFrase), frase(maxFrase)}}
		if i%3 == 1 {
			p.Junto, p.ParaCada, p.Modelo, p.Effort, p.Skills = true, frase(maxFrase), "sonnet", "high", []string{"planejar", "plugin:nome"}
		}
		if i%3 == 2 {
			p.Pausa = frase(maxFrase-1) + "?"
		}
		w.Passos = append(w.Passos, p)
	}
	return arrumarWorkflow(w)
}

func TestCamposVaoEVoltamIguais(t *testing.T) {
	sorteio := rand.New(rand.NewSource(227)) // sempre os mesmos textos
	letras := []rune("ab é ção: - # * & ! | > ' \" % @ ` { } [ ] , ? \\ ~ 0 1 = 😀 …")
	acaso := func(max int) string {
		r := make([]rune, max)
		for i := range r {
			r[i] = letras[sorteio.Intn(len(letras))]
		}
		return "x" + strings.TrimSpace(string(r[1:]))
	}
	casos := []Workflow{wfCheio(func(max int) string { return strings.Repeat("ação", max/4) })}
	for range 200 {
		casos = append(casos, wfCheio(acaso))
	}
	// textos que o YAML leria como outra coisa
	for _, s := range []string{"yes", "no", "null", "~", "true", "12", "1e3", "0x1F", "2026-12-23", "2026-12-23T10:00:00Z", "a: b", "- a", "# a", "a # b", "*a*", "&a", "!a", "|", ">", "'a", "\"a", "a\"", "%a", "@a", "`a", "{a", "[a", "?", ": a", "a:", "---", "...", "<<", "=", "\\n", "\ufeffa", "a\u2028b"} {
		casos = append(casos, Workflow{Nome: "N " + s, Entrega: s, Perguntas: []PerguntaWorkflow{{Pergunta: s, Padrao: s}},
			Passos: []PassoWorkflow{{Nome: "N " + s, Area: "analise", Faz: s + "\n" + s + "\n\n\t" + s, Entrega: s, Pronto: []string{s, s}, Pausa: s + "?"}}})
	}
	for _, w := range casos {
		texto, err := textoDosCampos(w)
		if err != nil {
			t.Fatalf("%.300v\n%.2000v", err, w)
		}
		lido, p := lerWorkflow([]byte(texto), nil)
		w = arrumarWorkflow(w)
		w.Formato = 2
		if len(p.Erros) > 0 || !reflect.DeepEqual(lido, w) {
			t.Fatalf("%v\n%s", p.Erros, texto)
		}
		if outra := regOk(textoDosCampos(lido))(t); outra != texto {
			t.Fatalf("a segunda volta mudou o texto:\n%s\n%s", texto, outra)
		}
		if temComentario([]byte(texto)) {
			t.Fatalf("viu comentário onde não há:\n%s", texto)
		}
	}
}

func TestTextoDosCamposEhODoDono(t *testing.T) {
	texto := regOk(textoDosCampos(Workflow{Nome: "Jornal", Entrega: "O jornal.", Passos: []PassoWorkflow{
		{Nome: "Escrever", Area: "analise", Faz: "Ler tudo.\nEscrever.", Pronto: []string{"tem 5 notícias"}, Pausa: "Posso seguir?"}}}))(t)
	quer := `formato: 2
nome: Jornal
entrega: O jornal.
passos:
  - nome: Escrever
    area: analise
    faz: |-
      Ler tudo.
      Escrever.
    pronto:
      - tem 5 notícias
    pausa: Posso seguir?
`
	if texto != quer {
		t.Fatal(texto)
	}
}

func TestErroDosCamposDizOLugarSemYAML(t *testing.T) {
	passo := func(p PassoWorkflow) PassoWorkflow {
		if p.Nome == "" {
			p.Nome = "Somar"
		}
		if p.Pronto == nil {
			p.Pronto = []string{"o total bate"}
		}
		return p
	}
	base := func(ps ...PassoWorkflow) Workflow { return Workflow{Nome: "Vendas", Entrega: "O total.", Passos: ps} }
	for nome, c := range map[string]struct {
		w    Workflow
		quer string
	}{
		"tudo vazio":       {Workflow{}, "campo nome: falta o nome, que é como o dono chama o workflow.\ncampo entrega: falta dizer, em uma frase, o que o dono recebe no fim.\ncampo passos: falta pelo menos um passo."},
		"passo vazio":      {base(PassoWorkflow{}), "passo 1: campo nome: falta o nome: use o resultado que o dono reconhece na lateral.\npasso 1: campo area: falta a área. Use analise, banco, codigo, tela, conferencia, registro.\npasso 1: campo pronto: falta dizer o que se olha para saber que o passo acabou."},
		"pergunta vazia":   {Workflow{Nome: "V", Entrega: "O total.", Perguntas: []PerguntaWorkflow{{}}, Passos: []PassoWorkflow{passo(PassoWorkflow{Area: "tela"})}}, "pergunta 1: campo pergunta: falta a pergunta que o dono vai ler."},
		"texto comprido":   {base(passo(PassoWorkflow{Area: "tela", Faz: strings.Repeat("a", maxFaz+1)})), "passo 1: campo faz: no máximo 1500 letras."},
		"pausa sem ?":      {base(passo(PassoWorkflow{Area: "tela", Pausa: "sim"})), "passo 1: campo pausa: a pausa é a pergunta que o dono vai ler e precisa ter um ?, e veio \"sim\"."},
		"quem confere":     {base(passo(PassoWorkflow{Area: "conferencia", Quem: "orquestrador"})), "passo 1: campo quem: quem confere tem de ser um ajudante, porque o orquestrador participou do trabalho."},
		"junto da pausa":   {base(passo(PassoWorkflow{Area: "tela", Pausa: "Pode?"}), passo(PassoWorkflow{Nome: "B", Area: "tela", Junto: true})), "passo 2: campo junto: o passo 1 para e espera o ok do dono, então este não pode andar junto com ele. Exemplo do certo: a pausa só no último dos que andam juntos"},
		"nome do Windows":  {Workflow{Nome: "CON", Entrega: "x", Passos: []PassoWorkflow{passo(PassoWorkflow{Area: "tela"})}}, "campo nome: \"CON\" é um nome reservado do Windows e não pode virar arquivo."},
		"mais de 12":       {base(make([]PassoWorkflow, 13)...), "campo passos: são 13 passos e o limite é 12. Junte os que andam juntos ou divida em dois workflows."},
		"criterio que não": {base(passo(PassoWorkflow{Area: "tela", Pronto: []string{"ok"}})), "passo 1: campo pronto: \"ok\" não dá para conferir. Troque por um comando ou por algo que se vê."},
	} {
		if _, err := textoDosCampos(c.w); err == nil || err.Error() != c.quer {
			t.Errorf("%s:\n%v\nqueria:\n%s", nome, err, c.quer)
		}
	}
}

func TestTemComentario(t *testing.T) {
	for texto, quer := range map[string]bool{
		"nome: a\n":                             false,
		"# alto\nnome: a\n":                     true,
		"nome: a # do lado\n":                   true,
		"nome: a\n# no fim\n":                   true,
		"nome: \"a # b\"\nentrega: c#\n":        false,
		"nome: \"a # b\" # outro\n":             true,
		"passos:\n  # só isto\n  - {nome: a}\n": true,
		"faz: |\n  # título\n  texto\n":         false,
		"pronto: [a, # um\n  b]\n":              true,
		"nome: [\n":                             false, // nem abre no formulário
	} {
		if temComentario([]byte(texto)) != quer {
			t.Errorf("%q: queria %v", texto, quer)
		}
	}
	n, _ := nucleoWorkflow(t)
	cria(t, n, origemDono, "", "Com nota", "x")
	if it := regOk(n.acharWorkflow("", "Com nota", nil))(t); !it.Comentarios {
		t.Fatal("a lista não avisou do comentário")
	}
}

func TestSalvarDaTelaETrocarONome(t *testing.T) {
	c := novaCenaWorkflow(t)
	n := c.bancada.n
	ws := "?ws=" + c.r.WS
	campos := func(nome, entrega string) map[string]any {
		return map[string]any{"nome": nome, "entrega": entrega, "passos": []any{map[string]any{"nome": "Ver", "area": "analise", "pronto": []string{"visto"}}}}
	}
	salvar := func(corpo map[string]any, cod int, contem string) (it ItemWorkflow) {
		t.Helper()
		resp := c.manda("/api/workflows"+ws, corpo, cod, contem)
		if cod == 200 {
			if err := json.Unmarshal([]byte(resp), &it); err != nil {
				t.Fatal(err)
			}
		}
		return it
	}
	it := salvar(map[string]any{"origem": "dono", "workflow": campos("Jornal", "Um.")}, 200, `"versao"`)
	if it.Texto != regOk(textoDosCampos(Workflow{Nome: "Jornal", Entrega: "Um.", Passos: []PassoWorkflow{{Nome: "Ver", Area: "analise", Pronto: []string{"visto"}}}}))(t) {
		t.Fatal(it.Texto)
	}
	salvar(map[string]any{"origem": "dono", "workflow": campos("jornal", "Outro.")}, 400, `"problemas":[{"campo":"nome","texto":"já existe um workflow com este nome em Seus`)
	salvar(map[string]any{"origem": "dono", "workflow": campos("Jornal", "")}, 400, `"campo":"entrega"`)
	salvar(map[string]any{"origem": "compasso", "nome": "Teste rápido", "versao": "x", "workflow": campos("Teste rápido", "Um.")}, 400, "não muda")

	// mudou por fora: nada é gravado; com a versão nova, grava por cima, e a outra vai para o histórico
	poe(t, n, origemDono, "", "jornal.yaml", []byte(wfUm("Jornal", "de fora")))
	salvar(map[string]any{"origem": "dono", "nome": "Jornal", "versao": it.Versao, "workflow": campos("Jornal", "Dois.")}, 409, "mudou desde que você leu")
	salvar(map[string]any{"origem": "dono", "nome": "Jornal", "versao": it.Versao, "workflow": campos("Gazeta", "Dois.")}, 409, "mudou desde que você leu")
	it = salvar(map[string]any{"origem": "dono", "nome": "Jornal", "versao": versaoTexto([]byte(wfUm("Jornal", "de fora"))), "workflow": campos("Jornal", "Dois.")}, 200, "Dois.")
	if h := regOk(n.historicoWorkflow(origemDono, "", "Jornal"))(t); len(h) != 1 || h[0].Texto != wfUm("Jornal", "de fora") {
		t.Fatalf("%+v", h)
	}

	// outro nome: o arquivo antigo sai e fica no histórico dele; nome que já existe não passa
	salvar(map[string]any{"origem": "dono", "nome": "Jornal", "versao": it.Versao, "workflow": campos("Teste rápido", "x")}, 400, "nos que vêm com o compasso")
	salvar(map[string]any{"origem": "dono", "nome": "Jornal", "versao": it.Versao, "workflow": campos("Gazeta", "Dois.")}, 200, "Gazeta")
	if x := resumoWorkflows(t, n, ""); x != "dono:Gazeta compasso:Teste rápido" {
		t.Fatal(x)
	}
	if h := regOk(n.historicoWorkflow(origemDono, "", "Jornal"))(t); len(h) != 2 || h[0].Texto != it.Texto {
		t.Fatalf("%+v", h)
	}
	// só a caixa das letras: é o mesmo arquivo
	g := regOk(n.acharWorkflow("", "Gazeta", nil))(t)
	salvar(map[string]any{"origem": "dono", "nome": "Gazeta", "versao": g.Versao, "workflow": campos("GAZETA", "Dois.")}, 200, "GAZETA")
	// o texto escrito à mão passa pelo mesmo caminho, e também troca o nome
	g = regOk(n.acharWorkflow("", "Gazeta", nil))(t)
	salvar(map[string]any{"origem": "dono", "nome": "GAZETA", "versao": g.Versao, "texto": string(wfTexto("Folha", "x"))}, 200, "# anotação do dono")
	if x := resumoWorkflows(t, n, ""); x != "dono:Folha compasso:Teste rápido" {
		t.Fatal(x)
	}
}

func TestWorkflowsApagados(t *testing.T) {
	c := novaCenaWorkflow(t)
	n := c.bancada.n
	lista := func(ws string) string {
		t.Helper()
		var l listaWorkflows
		c.ler("/api/workflows"+ws, &l)
		if !l.Editor || l.Erro != "" || l.Apagados == nil {
			t.Fatalf("%+v", l)
		}
		var s []string
		for _, a := range l.Apagados {
			s = append(s, a.Origem+":"+a.Nome+":"+a.ID)
		}
		return strings.Join(s, " ")
	}
	ws := "?ws=" + c.r.WS
	if x := lista(ws); x != "" {
		t.Fatal(x)
	}
	hora := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	for i, x := range []struct{ origem, nome string }{{origemDono, "Primeiro"}, {origemProjeto, "Do time"}, {origemDono, "Ação & reação"}} {
		it := cria(t, n, x.origem, c.projeto, x.nome, "x")
		if err := n.apagarWorkflow(x.origem, c.projeto, x.nome, it.Versao); err != nil {
			t.Fatal(err)
		}
		dir := regOk(n.pastaWorkflows(x.origem, c.projeto, "historico", chaveNome(x.nome)))(t)
		quando := hora.Add(time.Duration(i) * time.Hour)
		if err := os.Chtimes(filepath.Join(dir, "00000001.yaml"), quando, quando); err != nil {
			t.Fatal(err)
		}
	}
	cria(t, n, origemDono, "", "Vivo", "x")
	if x := lista(ws); x != "dono:Ação & reação:00000001 projeto:Do time:00000001 dono:Primeiro:00000001" {
		t.Fatal(x)
	}
	if x := lista(""); strings.Contains(x, "projeto:") {
		t.Fatal(x)
	}
	c.manda("/api/workflows/desfazer"+ws, map[string]any{"origem": "projeto", "nome": "Do time", "versao": "", "id": "00000001"}, 200, "Do time")
	if x := lista(ws); x != "dono:Ação & reação:00000001 dono:Primeiro:00000001" {
		t.Fatal(x)
	}
	// a cópia que não se lê aparece pelo nome da pasta, e uma pasta que não é do compasso, não
	dir := regOk(n.pastaWorkflows(origemDono, "", "historico"))(t)
	escrever(t, filepath.Join(dir, "primeiro", "00000001.yaml"), "nome: [")
	escrever(t, filepath.Join(dir, "Pasta Minha", "00000001.yaml"), "nome: x")
	if x := lista(ws); !strings.Contains(x, "dono:primeiro:00000001") || strings.Contains(x, "Minha") {
		t.Fatal(x)
	}
}
