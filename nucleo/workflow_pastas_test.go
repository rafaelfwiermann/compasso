package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func nucleoWorkflow(t *testing.T) (*Nucleo, string) {
	n := NovoNucleo()
	n.Casa = t.TempDir()
	return n, t.TempDir()
}

func wfTexto(nome, entrega string) []byte {
	return []byte("# anotação do dono\nnome: " + nome + "\nformato: 2\nentrega: " + entrega +
		"\npassos:\n  - {nome: A, area: tela, pronto: [b]} # fim\n")
}

// poe cola um arquivo na pasta, como o dono faria à mão.
func poe(t *testing.T, n *Nucleo, origem, projeto, arquivo string, texto []byte) string {
	t.Helper()
	dir, err := n.pastaWorkflows(origem, projeto)
	if err != nil {
		t.Fatal(err)
	}
	arq := filepath.Join(dir, arquivo)
	if err := gravarAtomico(arq, string(texto)); err != nil {
		t.Fatal(err)
	}
	return arq
}

func cria(t *testing.T, n *Nucleo, origem, projeto, nome, entrega string) ItemWorkflow {
	t.Helper()
	it, err := n.gravarWorkflow(origem, projeto, "", wfTexto(nome, entrega))
	if err != nil {
		t.Fatal(err)
	}
	return it
}

// resumo: origem, nome e o que vale no lugar, na ordem da lista.
func resumoWorkflows(t *testing.T, n *Nucleo, projeto string) string {
	t.Helper()
	itens, err := n.listarWorkflows(projeto, nil)
	if err != nil {
		t.Fatal(err)
	}
	var l []string
	for _, it := range itens {
		s := it.Origem + ":" + it.Nome
		if it.Encoberto != "" {
			s += "<" + it.Encoberto
		}
		if len(it.Problemas.Erros) > 0 {
			s += "!"
		}
		l = append(l, s)
	}
	return strings.Join(l, " ")
}

func recusaCom(t *testing.T, err error, quer string) {
	t.Helper()
	if err == nil || !strings.Contains(err.Error(), quer) {
		t.Errorf("queria %q, veio %v", quer, err)
	}
}

func TestWorkflowTresOrigensENomeRepetido(t *testing.T) {
	n, p := nucleoWorkflow(t)
	if got := resumoWorkflows(t, n, p); got != "compasso:Teste rápido" {
		t.Fatal(got)
	}
	cria(t, n, origemDono, p, "Publicação", "x")
	cria(t, n, origemProjeto, p, "Do time", "x")
	_, err := n.gravarWorkflow(origemProjeto, p, "", wfTexto("PUBLICACAO", "x"))
	recusaCom(t, err, "já existe um workflow com este nome em Seus: escolha outro nome ou edite aquele")
	_, err = n.gravarWorkflow(origemDono, p, "", wfTexto("teste rapido", "x"))
	recusaCom(t, err, "nos que vêm com o compasso")

	// colado à mão na pasta: vale o mais próximo, e a lista avisa
	poe(t, n, origemProjeto, p, "qualquer.yml", wfTexto("Publicação", "do projeto"))
	poe(t, n, origemDono, p, "meu teste.yaml", wfTexto("Teste rápido", "meu"))
	quer := "projeto:Do time projeto:Publicação dono:Teste rápido dono:Publicação<projeto compasso:Teste rápido<dono"
	if got := resumoWorkflows(t, n, p); got != quer {
		t.Fatal(got)
	}
	it, err := n.acharWorkflow(p, "publicacao", nil)
	if err != nil || it.Origem != origemProjeto || it.Workflow.Entrega != "do projeto" {
		t.Fatal(it, err)
	}
	_, err = n.acharWorkflow(p, "nada", nil)
	recusaCom(t, err, `não há workflow "nada". Há: Do time, Publicação, Teste rápido`)

	// aberto na própria pasta do usuário: os mesmos arquivos não aparecem duas vezes
	if got := resumoWorkflows(t, n, n.Casa); got != "dono:Teste rápido dono:Publicação compasso:Teste rápido<dono" {
		t.Fatal(got)
	}
}

func TestWorkflowVersaoHistoricoEDesfazer(t *testing.T) {
	n, p := nucleoWorkflow(t)
	v1 := cria(t, n, origemDono, p, "Rotina", "v0")
	if b, _ := os.ReadFile(v1.Arquivo); string(b) != string(wfTexto("Rotina", "v0")) || filepath.Base(v1.Arquivo) != "rotina.yaml" {
		t.Fatalf("comentários e ordem ficam: %s\n%s", v1.Arquivo, b)
	}
	atual := v1
	for i := 1; i <= 22; i++ {
		nova, err := n.gravarWorkflow(origemDono, p, atual.Versao, wfTexto("Rotina", fmt.Sprint("v", i)))
		if err != nil {
			t.Fatal(err)
		}
		atual = nova
	}
	_, err := n.gravarWorkflow(origemDono, p, v1.Versao, wfTexto("Rotina", "velho"))
	if !errors.Is(err, errWorkflowMudou) {
		t.Fatal(err)
	}
	_, err = n.gravarWorkflow(origemDono, p, atual.Versao, wfTexto("Outro nome", "x"))
	recusaCom(t, err, "Ele foi apagado ou trocou de nome")
	_, err = n.gravarWorkflow(origemDono, p, atual.Versao, []byte("nome: Rotina\n"))
	var e erroWorkflow
	if !errors.As(err, &e) || len(e) == 0 {
		t.Fatal("texto errado não grava:", err)
	}
	h, err := n.historicoWorkflow(origemDono, p, "ROTINA")
	if err != nil || len(h) != maxCopias || !strings.Contains(h[0].Texto, "v21\n") || !strings.Contains(h[19].Texto, "v2\n") || h[0].Quando.IsZero() {
		t.Fatal(len(h), h, err)
	}
	_, err = n.desfazerWorkflow(origemDono, p, "Rotina", v1.Versao, h[0].ID)
	if !errors.Is(err, errWorkflowMudou) {
		t.Fatal(err)
	}
	volta, err := n.desfazerWorkflow(origemDono, p, "Rotina", atual.Versao, h[0].ID)
	if err != nil || volta.Workflow.Entrega != "v21" {
		t.Fatal(volta.Workflow.Entrega, err)
	}
	if h, _ = n.historicoWorkflow(origemDono, p, "Rotina"); !strings.Contains(h[0].Texto, "v22\n") {
		t.Fatal("a que estava vai para o histórico")
	}
	for _, id := range []string{"99999999", `..\..\x`, ""} {
		_, err = n.desfazerWorkflow(origemDono, p, "Rotina", volta.Versao, id)
		recusaCom(t, err, "não existe")
	}

	// apagar guarda cópia, e dela se volta
	if err := n.apagarWorkflow(origemDono, p, "Rotina", atual.Versao); !errors.Is(err, errWorkflowMudou) {
		t.Fatal(err)
	}
	if err := n.apagarWorkflow(origemDono, p, "Rotina", volta.Versao); err != nil {
		t.Fatal(err)
	}
	if got := resumoWorkflows(t, n, p); got != "compasso:Teste rápido" {
		t.Fatal(got)
	}
	h, _ = n.historicoWorkflow(origemDono, p, "Rotina")
	if r, err := n.desfazerWorkflow(origemDono, p, "Rotina", "", h[0].ID); err != nil || r.Workflow.Entrega != "v21" {
		t.Fatal(r, err)
	}
	recusaCom(t, n.apagarWorkflow(origemCompasso, p, "Teste rápido", ""), "não muda")
	recusaCom(t, n.apagarWorkflow("../x", p, "Rotina", ""), "não existe")
}

func TestWorkflowProposta(t *testing.T) {
	n, p := nucleoWorkflow(t)
	primeira, err := n.guardarProposta(origemDono, p, wfTexto("Novo", "primeira"))
	avisos := primeira.Problemas.Avisos
	if err != nil || len(avisos) != 1 {
		t.Fatal(avisos, err)
	}
	if _, err := n.guardarProposta(origemDono, p, wfTexto("novo", "segunda")); err != nil {
		t.Fatal(err)
	}
	props, err := n.propostas(p, nil)
	if err != nil || len(props) != 1 || props[0].Workflow.Entrega != "segunda" || props[0].Origem != origemDono {
		t.Fatal(props, err)
	}
	if got := resumoWorkflows(t, n, p); got != "compasso:Teste rápido" {
		t.Fatal("proposta não vale:", got)
	}
	_, err = n.guardarProposta(origemDono, p, []byte("oi"))
	recusaCom(t, err, "tem de começar com campos")
	_, err = n.guardarProposta(origemProjeto, p, wfTexto("Teste rápido", "x"))
	recusaCom(t, err, "já existe um workflow com este nome")

	// proposta de mudança no que já existe, na mesma origem
	cria(t, n, origemDono, p, "Velho", "antes")
	if _, err := n.guardarProposta(origemDono, p, wfTexto("Velho", "depois")); err != nil {
		t.Fatal(err)
	}
	if it, _ := n.acharWorkflow(p, "Velho", nil); it.Workflow.Entrega != "antes" {
		t.Fatal(it.Workflow.Entrega)
	}
	_, err = n.guardarProposta(origemProjeto, p, wfTexto("Velho", "x"))
	recusaCom(t, err, "em Seus")
}

func TestWorkflowArquivoEstragado(t *testing.T) {
	n, p := nucleoWorkflow(t)
	poe(t, n, origemProjeto, p, "app-compasso.yaml", []byte("versao: 1\nnome: antigo\natividades: []\n"))
	arq := poe(t, n, origemDono, p, "quebrado.yaml", []byte("nome: Quebrado\n  : x\n"))
	cria(t, n, origemDono, p, "Bom", "x")
	if got := resumoWorkflows(t, n, p); got != "projeto:antigo! dono:Bom dono:quebrado! compasso:Teste rápido" {
		t.Fatal(got)
	}
	it, err := n.acharWorkflow(p, "antigo", nil)
	if err != nil || !strings.Contains(it.Problemas.Erros[0].Texto, "motor antigo") {
		t.Fatal(it.Problemas, err)
	}

	// consertar o estragado pelo compasso: o que havia vai para o histórico
	q, _ := n.acharWorkflow(p, "quebrado", nil)
	novo, err := n.gravarWorkflow(origemDono, p, q.Versao, wfTexto("quebrado", "consertado"))
	if err != nil || novo.Arquivo != arq {
		t.Fatal(novo.Arquivo, err)
	}
	if h, _ := n.historicoWorkflow(origemDono, p, "quebrado"); len(h) != 1 || h[0].Texto != "nome: Quebrado\n  : x\n" {
		t.Fatal(h)
	}

	// o arquivo com o nome que seria usado já guarda outro workflow
	poe(t, n, origemDono, p, "ocupado.yaml", wfTexto("Outra coisa", "x"))
	_, err = n.gravarWorkflow(origemDono, p, "", wfTexto("Ocupado", "x"))
	recusaCom(t, err, "já tem outro workflow")
}

func TestWorkflowArquivoMalicioso(t *testing.T) {
	n, p := nucleoWorkflow(t)
	grande := append(wfTexto("Grande", "x"), []byte(strings.Repeat("#", maxBytesWorkflow))...)
	arq := poe(t, n, origemProjeto, p, "grande.yaml", grande)
	if err := os.Mkdir(filepath.Join(filepath.Dir(arq), "pasta.yaml"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := resumoWorkflows(t, n, p); got != "projeto:grande! projeto:pasta! compasso:Teste rápido" {
		t.Fatal(got)
	}
	// sem ler não há cópia: não se grava por cima
	_, err := n.gravarWorkflow(origemProjeto, p, "x", wfTexto("grande", "x"))
	recusaCom(t, err, "passa de 64 KB")
	if st, _ := os.Stat(arq); st.Size() != int64(len(grande)) {
		t.Fatal("o arquivo grande mudou")
	}

	for i := range maxWorkflows {
		poe(t, n, origemDono, p, fmt.Sprintf("w%02d.yaml", i), wfTexto(fmt.Sprint("W", i), "x"))
	}
	_, err = n.gravarWorkflow(origemDono, p, "", wfTexto("Mais um", "x"))
	recusaCom(t, err, "que é o limite")
	poe(t, n, origemDono, p, "z.yaml", wfTexto("Z", "x"))
	itens, err := n.listarWorkflows(p, nil)
	recusaCom(t, err, "só os primeiros foram lidos")
	if len(itens) != 2+maxWorkflows+1 {
		t.Fatal(len(itens))
	}
}

// uma junção no projeto (o git e um .zip conseguem trazer link) não pode levar a leitura nem a gravação para fora
func TestWorkflowNaoSegueAtalho(t *testing.T) {
	n, p := nucleoWorkflow(t)
	fora := t.TempDir()
	if err := os.WriteFile(filepath.Join(fora, "segredo.yaml"), wfTexto("Segredo", "x"), 0o600); err != nil {
		t.Fatal(err)
	}
	atalho := func(onde string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(onde), 0o755); err != nil {
			t.Fatal(err)
		}
		if out, err := exec.Command("cmd", "/c", "mklink", "/J", onde, fora).CombinedOutput(); err != nil {
			t.Fatal(string(out), err)
		}
	}
	dados := n.dados(p)
	atalho(filepath.Join(dados, "workflows"))
	itens, err := n.listarWorkflows(p, nil)
	recusaCom(t, err, "é um atalho")
	if len(itens) != 1 {
		t.Fatal(itens)
	}
	_, err = n.gravarWorkflow(origemProjeto, p, "", wfTexto("Meu", "x"))
	recusaCom(t, err, "é um atalho")

	// o histórico e as propostas também
	if err := os.Remove(filepath.Join(dados, "workflows")); err != nil {
		t.Fatal(err)
	}
	atalho(filepath.Join(dados, "workflows", "propostas"))
	atalho(filepath.Join(dados, "workflows", "historico"))
	_, err = n.guardarProposta(origemProjeto, p, wfTexto("Meu", "x"))
	recusaCom(t, err, "é um atalho")
	it := cria(t, n, origemProjeto, p, "Meu", "x")
	_, err = n.gravarWorkflow(origemProjeto, p, it.Versao, wfTexto("Meu", "y"))
	recusaCom(t, err, "é um atalho")
	if sobras, _ := os.ReadDir(fora); len(sobras) != 1 {
		t.Fatal("gravou fora do projeto:", sobras)
	}
}

// A lista lê cada pasta uma vez, e não uma por proposta: com workflows grandes, mais propostas quase não pesam. Conta a
// memória pedida, que não depende do relógio.
func TestWorkflowPropostasLeemAPastaUmaVez(t *testing.T) {
	n, p := nucleoWorkflow(t)
	grande := "\n#" + strings.Repeat("x", maxBytesWorkflow/2)
	for i := range 10 {
		poe(t, n, origemProjeto, p, fmt.Sprintf("w%d.yaml", i), append(wfTexto(fmt.Sprint("W", i), "x"), grande...))
	}
	pesa := func(quantas int) uint64 {
		t.Helper()
		var antes, depois runtime.MemStats
		runtime.ReadMemStats(&antes)
		props, err := n.propostas(p, nil)
		runtime.ReadMemStats(&depois)
		if err != nil || len(props) != quantas || props[0].VersaoAtual == "" {
			t.Fatal(len(props), err)
		}
		return depois.TotalAlloc - antes.TotalAlloc
	}
	for i := range 10 {
		if _, err := n.guardarProposta(origemProjeto, p, wfTexto(fmt.Sprint("W", i), "y")); err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			pesa(1) // o que só se carrega na primeira vez
		}
	}
	dez := pesa(10)
	for i := 1; i < 10; i++ {
		if err := n.decidirProposta(origemProjeto, p, fmt.Sprint("W", i), versaoTexto(wfTexto(fmt.Sprint("W", i), "y")), "", false); err != nil {
			t.Fatal(err)
		}
	}
	if uma := pesa(1); dez > 3*uma {
		t.Fatalf("10 propostas pediram %d bytes, e 1 pediu %d", dez, uma)
	}
}
