package main

import (
	"slices"
	"strings"
	"testing"
)

func TestTrechoDaTask(t *testing.T) {
	const raiz = `C:\Projetos\loja`
	for _, c := range []struct{ nome, task, titulo, objetivo, fazer, motivo string }{
		{"no modelo", taskTeste, "Peça da loja", "Criar a peça que soma as vendas.", "somar em soma.go e em total.go.", ""},
		{"Fazer em lista, com CRLF", "# Task 001-fazer-algo — A\r\n\r\n## Escopo\r\n- Fazer:\r\n  1. um\r\n  2. dois\r\n- NÃO fazer (nunca): três\r\n\r\n## Contexto\r\nquatro\r\n", "A", "", "1. um 2. dois", ""},
		{"títulos próprios", "# B\n## Objetivo\num\n### Contexto\nsegredo\n## O que fazer\ndois\n## Contexto\n- Fazer: segredo\n", "B", "um", "dois", ""},
		{"Fazer só no Contexto não vale", "# C\n## Objetivo\num\n## Contexto\n- Fazer: segredo\n", "C", "um", "", ""},
		{"só contexto", "# D\n## Contexto\nsegredo\n", "", "", "", "a task está fora do modelo: não achei o Objetivo nem o Fazer"},
	} {
		tr, motivo := trechoDaTask(c.task, raiz)
		if tr.Titulo != c.titulo || tr.Objetivo != c.objetivo || tr.Fazer != c.fazer || motivo != c.motivo {
			t.Errorf("%s: %+v %q", c.nome, tr, motivo)
		}
	}
	tr, _ := trechoDaTask("# T\n## Objetivo\n"+strings.Repeat("palavra ", 1000)+"\n## Onde mexer\n`C:\\Projetos\\loja\\app\\a.go`, `app\\pasta\\`, app\\b.ts", raiz)
	if len([]rune(tr.Objetivo)) != maxTrecho || !slices.Equal(tr.Arquivos, []string{"a.go", "b.ts"}) {
		t.Errorf("%d %v", len([]rune(tr.Objetivo)), tr.Arquivos)
	}
	// o e-mail depois do corte também segura o envio
	if _, motivo := trechoDaTask("# T\n## Objetivo\n"+strings.Repeat("palavra ", 1000)+"fulano@loja.com", raiz); !strings.Contains(motivo, "um e-mail") {
		t.Error(motivo)
	}
}

func TestSemCaminhos(t *testing.T) {
	for entra, sai := range map[string]string{
		`mexer em C:\Users\João\app\tela.ts, e só`: `mexer em tela.ts, e só`,
		"abrir `C:\\Users\\João Silva\\x.go`.":     "abrir x.go.",
		`a pasta C:\Clientes\Fulano.`:              `a pasta (pasta).`,
		`\\servidor\fulano\nota.txt e ~/x/y.md`:    `nota.txt e y.md`,
		`nucleo\decisor.go e app/src/comum/ipc.ts`: `decisor.go e ipc.ts`,
		`ver https://loja.com/fulano?x=1 agora`:    `ver (link) agora`,
		`e/ou, sonnet/high, 22/12/2026`:            `e/ou, sonnet/high, 22/12/2026`,
	} {
		if x := semCaminhos(entra); x != sai {
			t.Errorf("%s: %q, esperava %q", entra, x, sai)
		}
	}
}

func TestDadoPessoal(t *testing.T) {
	for texto, quer := range map[string]string{
		"mande para joão.silva@loja.com.br": "um e-mail", "fulano@loja.com": "um e-mail",
		"no 192.168.46.10:3555": "um IP", "o IP 10.0.0.1.": "um IP", "em fe80::1 ou": "um IP", "2001:db8:0:0:0:0:0:1": "um IP",
		"CPF 123.456.789-09": "um CPF", "cpf 12345678909 dele": "um CPF",
		"12.345.678/0001-95": "um CNPJ", "cnpj 12345678000195": "um CNPJ", "12.ABC.345/01DE-35": "um CNPJ",
		"senha: abc": "uma senha ou token", "SENHA_BANCO=x": "uma senha ou token", "a senha do banco é masterkey1": "uma senha ou token", "senha 1234": "uma senha ou token",
		`"api_key": "x"`: "uma senha ou token", "Bearer abcdefghijk": "uma senha ou token", "ghp_abcdefghijklmnop": "uma senha ou token", "sk-or-v1-abcdefghijkl": "uma senha ou token",
		"use Ab3" + strings.Repeat("xY9", 12):    "uma senha ou token",
		"postgres://u:p@h/b":                     "um texto de conexão",
		"Server=x;Database=y;":                   "um texto de conexão",
		"servidor/3050:C:\\base.fdb":             "um texto de conexão",
		"":                                       "",
		"trocar a senha do usuário na tela":      "",
		"versão 1.27.0 de 22/12/2026, às 10:30":  "",
		"std::fs e a::b, 10:30:15":               "",
		"a janela 10.0.26300 e o pacote @tipo/x": "",
		"TestContratoRotasRespondemComoOsExemplos e 303-decisor-tabela-servidor-jev": "",
		"a chave recusada volta ao outro serviço, e o token some":                    "",
	} {
		if x := dadoPessoal(texto); x != quer {
			t.Errorf("%q: %q, esperava %q", texto, x, quer)
		}
	}
}
