package main

import (
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

// duas pausas, um passo que só começa depois de dois, um passo com condição e prova em todos
const wfRelatorio = `formato: 2
nome: Publicar o relatório do mês
entrega: O relatório conferido e publicado, com a lista do que ficou pendente.
perguntas:
  - pergunta: Qual mês entra no relatório?
    padrao: O último mês fechado.
  - pergunta: Alguma área precisa de atenção?
passos:
  - nome: Juntar os números
    area: analise
    faz: |
      Somar as vendas do mês.
      Anotar de onde veio cada total.
    pronto: o total bate com a planilha
    pausa: Os números estão certos?
  - nome: Montar o texto
    area: codigo
    modelo: sonnet
    effort: high
    skills: [planejar]
    pronto: [o texto cita cada total]
  - nome: Montar os gráficos
    area: tela
    junto: true
    faz: "Só se o relatório tiver gráfico: sem ele, o orquestrador cancela este passo."
    pronto: [cada gráfico tem título]
  - nome: Outro ajudante confere
    area: conferencia
    modelo: opus
    effort: xhigh
    pronto:
      - nenhum total diverge
    pausa: Posso publicar?
  - nome: Publicar e registrar
    area: registro
    quem: orquestrador
    pronto: [o endereço abre]
`

const wfSite = `# comentário de quem escreveu
formato: 2
nome: Atualizar o site
entrega: A página nova no ar.
passos:
  - {nome: Escrever o texto, area: analise, pronto: [o texto tem título]}
  - {nome: Escolher as fotos, area: tela, junto: true, pronto: [há 3 fotos]}
  - nome: Montar a página
    area: codigo
    pronto: [a página abre no navegador]
    pausa: Posso publicar?
`

const wfFotos = `formato: 2
nome: Organizar as fotos
entrega: As fotos separadas por ano.
passos:
  - nome: Separar por ano
    area: codigo
    para_cada: cada pasta de fotos
    modelo: claude-sonnet-5-6
    pronto: [nenhuma foto fica solta]
    pausa: Posso apagar as repetidas?
`

func TestExemplosDeWorkflow(t *testing.T) {
	rapido, err := workflowsEmbutidos.ReadFile("workflows/teste-rapido.yaml")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		texto                    string
		nome                     string
		perguntas, passos, pausa int
	}{
		{string(rapido), "Teste rápido", 1, 3, 1},
		{wfRelatorio, "Publicar o relatório do mês", 2, 5, 2},
		{wfSite, "Atualizar o site", 0, 3, 1},
		{"\ufeff" + strings.ReplaceAll(wfFotos, "\n", "\r\n"), "Organizar as fotos", 0, 1, 1},
	} {
		w, p := lerWorkflow([]byte(c.texto), func(string) bool { return true })
		pausas := 0
		for _, s := range w.Passos {
			if s.Pausa != "" {
				pausas++
			}
		}
		if len(p.Erros)+len(p.Avisos) > 0 || w.Nome != c.nome || len(w.Perguntas) != c.perguntas || len(w.Passos) != c.passos || pausas != c.pausa {
			t.Errorf("%s: erros %v, avisos %v, %d perguntas, %d passos, %d pausas", c.nome, p.Erros, p.Avisos, len(w.Perguntas), len(w.Passos), pausas)
		}
	}
	w, _ := lerWorkflow([]byte(wfRelatorio), nil)
	if s := w.Passos[0]; len(s.Pronto) != 1 || !strings.Contains(s.Faz, "\nAnotar") || s.Skills == nil {
		t.Errorf("pronto sem traço, faz em linhas e lista vazia: %+v", s)
	}
	if !w.Passos[2].Junto || w.Passos[3].Junto {
		t.Error("junto")
	}
}

func TestErrosDeWorkflow(t *testing.T) {
	const base = `formato: 2
nome: Teste
entrega: Um arquivo
passos:
  - nome: Primeiro
    area: analise
    pronto: [o arquivo existe]
`
	troca := func(de, para string) string { return strings.Replace(base, de, para, 1) }
	mais := func(s string) string { return base + s }
	for nome, c := range map[string]struct{ texto, quer string }{
		"vazio":         {"", "o arquivo está vazio. Comece por formato: 2, nome, entrega e passos"},
		"só texto":      {"oi", "linha 1: o arquivo tem de começar com campos. Exemplo: nome: Meu workflow"},
		"grande":        {mais("# " + strings.Repeat("x", maxBytesWorkflow)), "o arquivo passa de 64 KB. Um workflow diz a ordem do trabalho; ponha o texto longo numa skill e cite em skills: [nome-da-skill]"},
		"motor antigo":  {"versao: 1\nnome: a\natividades: []\n", "linha 1: este arquivo é do motor antigo (tem atividades). Peça ao orquestrador para convertê-lo para o formato 2, que começa com formato: 2"},
		"dois docs":     {mais("---\nnome: b\n"), "linha 8: há dois documentos no arquivo. Um arquivo é um workflow só: apague a linha com --- e o que vem depois"},
		"âncora":        {mais("    faz: &x Somar\n"), `linha 8: passo 1: campo faz: âncora (&) e repetição (*) não são aceitas. Escreva o valor por extenso; se é só texto, ponha entre aspas: "*atenção*"`},
		"asterisco":     {mais("    faz: *atenção* conferir\n"), `linha 8: passo 1: campo faz: um texto que começa com * ou & precisa de aspas. Exemplo: faz: "*atenção* conferir"`},
		"campo de cima": {mais("autor: eu\n"), `linha 8: o campo "autor" não existe. Os campos daqui são: formato, nome, entrega, perguntas, passos`},
		"campo errado":  {mais("    pronto_quando: x\n"), `linha 8: passo 1: o campo "pronto_quando" não existe (quis dizer pronto? Exemplo: pronto: [os 5 casos de teste passaram]). Os campos daqui são: nome, area, quem, junto, para_cada, modelo, effort, skills, faz, entrega, pronto, pausa`},
		"campo duplo":   {mais("    area: tela\n"), `linha 8: passo 1: campo area: o campo "area" aparece duas vezes. Deixe um só`},
		"sem formato":   {troca("formato: 2\n", ""), "linha 1: campo formato: o começo do arquivo tem de dizer que o formato é o 2, e veio 0. Exemplo: formato: 2"},
		"formato texto": {troca("formato: 2", "formato: dois"), "linha 1: campo formato: é um número. Exemplo: formato: 2"},
		"sem nome":      {troca("nome: Teste\n", ""), "linha 1: campo nome: falta o nome, que é como o dono chama o workflow. Exemplo: nome: Conferir as vendas"},
		"nome longo":    {troca("nome: Teste", "nome: "+strings.Repeat("a", 61)), "linha 2: campo nome: no máximo 60 letras. Exemplo: nome: Conferir as vendas"},
		"nome símbolo":  {troca("nome: Teste", "nome: '!!!'"), "linha 2: campo nome: precisa ter pelo menos uma letra ou número. Exemplo: nome: Conferir as vendas"},
		"nome windows":  {troca("nome: Teste", "nome: CON"), `linha 2: campo nome: "CON" é um nome reservado do Windows e não pode virar arquivo. Exemplo: nome: Conferir as vendas`},
		"sem entrega":   {troca("entrega: Um arquivo\n", ""), "linha 1: campo entrega: falta dizer, em uma frase, o que o dono recebe no fim. Exemplo: entrega: O relatório do mês conferido e publicado."},
		"sem passos":    {"formato: 2\nnome: A\nentrega: B\n", "linha 1: campo passos: falta pelo menos um passo. Exemplo: passos: [{nome: Somar as vendas, area: analise, pronto: [o total bate]}]"},
		"sem traço":     {"formato: 2\nnome: A\nentrega: B\npassos:\n  nome: x\n", "linha 5: campo passos: é uma lista, e cada item começa com um traço (- ). Exemplo: passos: [{nome: Somar as vendas, area: analise, pronto: [o total bate]}]"},
		"passo texto":   {mais("  - conferir\n"), "linha 8: passo 2: esperava campos e veio só um texto. Exemplo: - nome: ..."},
		"13 passos":     {base + strings.Repeat("  - {nome: x, area: tela, pronto: [y]}\n", 12), "linha 19: campo passos: são 13 passos e o limite é 12. Junte os que andam juntos ou divida em dois workflows. Exemplo: passos: [{nome: Somar as vendas, area: analise, pronto: [o total bate]}]"},
		"6 perguntas":   {base + "perguntas:\n" + strings.Repeat("  - pergunta: Qual?\n", 6), "linha 14: campo perguntas: são 6 perguntas e o limite é 5. Deixe só as que mudam o resultado e que só o dono sabe. Exemplo: perguntas: [{pergunta: \"Qual mês?\", padrao: O último fechado.}]"},
		"pergunta sem":  {mais("perguntas:\n  - padrao: x\n"), "linha 9: pergunta 1: campo pergunta: falta a pergunta que o dono vai ler. Exemplo: pergunta: Qual mês entra no relatório?"},
		"sem área":      {troca("    area: analise\n", ""), "linha 5: passo 1: campo area: falta a área. Use analise, banco, codigo, tela, conferencia, registro. Exemplo: area: conferencia"},
		"área errada":   {troca("analise", "código"), `linha 6: passo 1: campo area: "código" não existe (quis dizer codigo?). Use analise, banco, codigo, tela, conferencia, registro. Exemplo: area: conferencia`},
		"quem errado":   {mais("    quem: eu\n"), `linha 8: passo 1: campo quem: "eu" não existe. Use ajudante, orquestrador. Exemplo: quem: orquestrador`},
		"modelo":        {mais("    modelo: sonet\n"), `linha 8: passo 1: campo modelo: "sonet" não existe (quis dizer sonnet?). Use haiku, sonnet, opus, fable. Exemplo: modelo: sonnet`},
		"effort":        {mais("    effort: medio\n"), `linha 8: passo 1: campo effort: "medio" não existe (quis dizer medium?). Use low, medium, high, xhigh, max. Exemplo: effort: medium`},
		"orq c/ modelo": {mais("    quem: orquestrador\n    modelo: opus\n"), "linha 9: passo 1: campo modelo: só vale quando quem faz é um ajudante. Exemplo do certo: quem: orquestrador sem modelo"},
		"orq confere":   {strings.Replace(mais("    quem: orquestrador\n"), "analise", "conferencia", 1), "linha 8: passo 1: campo quem: quem confere tem de ser um ajudante, porque o orquestrador participou do trabalho. Exemplo: quem: ajudante"},
		"sem nome p":    {troca("- nome: Primeiro\n    area", "- area"), "linha 5: passo 1: campo nome: falta o nome: use o resultado que o dono reconhece na lateral. Exemplo: nome: Conferir as vendas"},
		"nome repetido": {mais("  - {nome: PRIMEIRO, area: tela, pronto: [plano escrito]}\n"), `linha 8: passo 2: campo nome: "PRIMEIRO" já é o nome do passo 1. O nome aparece na lateral; use um diferente. Exemplo: nome: Conferir as vendas`},
		"junto no 1º":   {mais("    junto: true\n"), "linha 8: passo 1: campo junto: quer dizer ao mesmo tempo que o passo anterior, e este é o primeiro: tire daqui. Exemplo: junto: true, só do segundo passo em diante"},
		"junto e pausa": {mais("    pausa: Posso?\n  - {nome: B, area: tela, junto: true, pronto: [plano escrito]}\n"), "linha 9: passo 2: campo junto: o passo 1 para e espera o ok do dono, então este não pode andar junto com ele. Exemplo do certo: a pausa só no último dos que andam juntos"},
		"junto talvez":  {mais("    junto: talvez\n"), "linha 8: passo 1: campo junto: é true ou false. Exemplo: junto: true"},
		"sem pronto":    {troca("    pronto: [o arquivo existe]\n", ""), "linha 5: passo 1: campo pronto: falta dizer o que se olha para saber que o passo acabou. Exemplo: pronto: [os 5 casos de teste passaram]"},
		"pronto vago":   {troca("o arquivo existe", "funcionar bem"), `linha 7: passo 1: campo pronto: "funcionar bem" não dá para conferir. Troque por um comando ou por algo que se vê. Exemplo: pronto: [os 5 casos de teste passaram]`},
		"pausa sem ?":   {mais("    pausa: sim\n"), `linha 8: passo 1: campo pausa: a pausa é a pergunta que o dono vai ler e precisa ter um ?, e veio "sim". Exemplo: pausa: Posso publicar?`},
		"duas linhas":   {mais("    entrega: |\n      um\n      dois\n"), "linha 8: passo 1: campo entrega: tem de ficar em uma linha só. Exemplo: entrega: O relatório do mês conferido e publicado."},
		"dois-pontos":   {mais("    pausa: Atenção: posso gravar?\n"), `linha 8: passo 1: campo pausa: há dois-pontos no meio do texto. Ponha o texto todo entre aspas. Exemplo: pausa: "Banco: posso gravar?"`},
		"pronto com :":  {troca("[o arquivo existe]", "\n      - saída: ok"), `linha 8: passo 1: campo pronto: há dois-pontos no meio do texto. Ponha o texto todo entre aspas. Exemplo: pronto: "Banco: posso gravar?"`},
		"tab":           {mais("\tpausa: Posso?\n"), `linha 8: passo 1: campo pausa: use espaços, e não TAB, no começo da linha, e aspas no texto que começa com símbolo. Exemplo: faz: "@ todos"`},
		"alinhamento":   {mais("   pausa: Posso?\n"), "linha 8: passo 1: campo pausa: o alinhamento ou as aspas estão errados perto daqui. Os campos do mesmo passo começam na mesma coluna. Exemplo: 4 espaços antes de area: e de pronto:"},
		"skill ruim":    {mais("    skills: ['../x']\n"), `linha 8: passo 1: campo skills: "../x" não é um nome de skill. Exemplo: skills: [planejar]`},
	} {
		_, p := lerWorkflow([]byte(c.texto), nil)
		if len(p.Erros) == 0 {
			t.Errorf("%s: aceito", nome)
		} else if got := p.Erros[0].String(); got != c.quer {
			t.Errorf("%s:\nqueria %s\nveio   %s", nome, c.quer, got)
		}
	}
}

func TestAvisosDeWorkflow(t *testing.T) {
	const texto = `formato: 2
nome: A
entrega: B
perguntas: [{pergunta: "Qual a senha?"}]
passos:
  - {nome: C, area: tela, skills: [nao-ha], pronto: [y]}
`
	_, p := lerWorkflow([]byte(texto), func(string) bool { return false })
	var got []string
	for _, a := range p.Avisos {
		got = append(got, a.String())
	}
	quer := "linha 4: pergunta 1: campo pergunta: a pergunta fala em senha, e a resposta fica gravada na missão. Se for a senha em si, tire a pergunta\n" +
		"linha 6: passo 1: campo skills: não achei a skill \"nao-ha\" neste computador\n" +
		"nenhuma pausa: vai do começo ao fim sem o seu ok"
	if len(p.Erros) > 0 || strings.Join(got, "\n") != quer {
		t.Errorf("%v\n%s", p.Erros, strings.Join(got, "\n"))
	}
}

// quem copiar o exemplo de um erro não pode levar outro erro
func TestExemploDosErrosEYAML(t *testing.T) {
	for campo, ex := range exemploDe {
		var v map[string]any
		if err := yaml.Unmarshal([]byte(ex), &v); err != nil || v[campo] == nil {
			t.Errorf("%s: %q: %v", campo, ex, err)
		}
	}
}

// arquivo feito para travar o servidor: repetição que cresce sem fim e milhares de campos iguais
func TestWorkflowMalicioso(t *testing.T) {
	bomba := "a: &a [x,x,x,x,x,x,x,x,x]\n"
	for c := 'b'; c <= 'j'; c++ {
		ant := "*" + string(c-1)
		bomba += string(c) + ": &" + string(c) + " [" + strings.Repeat(ant+",", 8) + ant + "]\n"
	}
	for nome, texto := range map[string]string{
		"repetição":    bomba,
		"iguais":       strings.Repeat("nome: a\n", 7000),
		"iguais fundo": "nome: {" + strings.Repeat("a: 1,", 10000) + "}",
		"desconhecido": strings.Repeat("x", 100) + ": 1\n" + strings.Repeat("? [a]\n: 1\n", 100),
		"fundo":        "nome: " + strings.Repeat("[", 60000),
		"erros demais": func() string {
			s := ""
			for i := range 500 {
				s += "c" + strings.Repeat("x", i%7) + string(rune('a'+i%26)) + string(rune('a'+i/26)) + ": 1\n"
			}
			return s
		}(),
	} {
		_, p := lerWorkflow([]byte(texto), nil)
		tamanho := 0
		for _, e := range p.Erros {
			tamanho += len(e.String())
		}
		if len(p.Erros) == 0 || len(p.Erros) > maxProblemas || tamanho > 16<<10 {
			t.Errorf("%s: %d erros, %d bytes", nome, len(p.Erros), tamanho)
		}
	}
}
