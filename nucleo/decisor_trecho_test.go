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
		"use Ab3" + strings.Repeat("xY9", 12): "uma senha ou token",
		"postgres://u:p@h/b":                  "um texto de conexão",
		"Server=x;Database=y;":                "um texto de conexão",
		"servidor/3050:C:\\base.fdb":          "um texto de conexão",
		"ligar no (11) 98765-4321":            "um telefone", "+55 11 98765-4321": "um telefone", "cel 98765-4321": "um telefone", "11 3333-4444": "um telefone",
		"RG 12.345.678-9": "um RG", "CPF 123-456-789-09": "um CPF", "cpf 123/456/789/09": "um CPF",
		"cartão 4111 1111 1111 1111": "um número de cartão", "3782-822463-10005": "um número de cartão",
		"de 2020-2026, linhas 1200-1300":    "",
		"":                                  "",
		"trocar a senha do usuário na tela": "",
		"versão 1.27.0 de 22/12/2026, às 10:30":                                      "",
		"std::fs e a::b, 10:30:15":                                                   "",
		"a janela 10.0.26300 e o pacote @tipo/x":                                     "",
		"TestContratoRotasRespondemComoOsExemplos e 303-decisor-tabela-servidor-jev": "",
		"a chave recusada volta ao outro serviço, e o token some":                    "",
	} {
		if x := dadoPessoal(texto); x != quer {
			t.Errorf("%q: %q, esperava %q", texto, x, quer)
		}
	}
}

// As entradas da revisão de segurança: senha e caminho não saem, e a frase comum passa como é.
func TestTrechoEscondeSenhaECaminho(t *testing.T) {
	comuns := []string{"arrumar a tela de senha", "campo senha obrigatório", "e/ou", "26/12/2026", "TCP/IP", "versão 1.2/1.3",
		"data no formato dd/mm/aaaa", "desenhar o botão novo", "trocar a senha. Depois somar", "avisar a secretaria de saúde", "criar a chave estrangeira"}
	casos := map[string]string{
		"a senha do banco é masterkey":                        "a senha (oculto)",
		"usuário sysdba senha masterkey":                      "usuário sysdba senha (oculto)",
		"isql -user sysdba -password masterkey":               "isql -user sysdba -password (oculto)",
		"a senha é Trocar@Tudo":                               "a senha (oculto)",
		"senha (masterkey)":                                   "senha (oculto)",
		"a senha do banco (ex. masterkey)":                    "a senha (oculto)",
		"usar o dbPassword masterkey":                         "usar o dbPassword (oculto)",
		"senha masterkey. Depois somar":                       "senha (oculto). Depois somar",
		"a senha é\nmasterkey":                                "a senha (oculto) (oculto)",
		"a senha:\nmasterkey":                                 "a senha: (oculto)",
		"a chave de api abcdefgh":                             "a chave de api (oculto)",
		"token do robô 3f2b8c1d9e7a4f60b1c2d3e4f5a6b7c8":      "token (oculto)",
		"token do robô 3f2b8c1d-9e7a-4f60-b1c2-d3e4f5a6b7c8":  "token (oculto)",
		"ver clientes/joao-silva/contratos":                   "ver (pasta)",
		"abrir Users/joao/Desktop":                            "abrir (pasta)",
		"ler $HOME/joao/notas":                                "ler (pasta)",
		"ler %USERPROFILE% e ~joao":                           "ler (pasta) e (pasta)",
		"ver **C:/Clientes/joao/fulano**":                     "ver **(pasta)**",
		"ver <C:/Clientes/joao/fulano>":                       "ver <(pasta)>",
		"ver =C:/Clientes/joao/fulano":                        "ver =(pasta)",
		"ver `C:/Clientes/Prefeitura de Itu/notas`":           "ver (pasta)",
		"ver **C:/Clientes/joao/soma.go**":                    "ver **soma.go**",
		"em 26/12/2026, ver clientes/joao/x.go e 1.2/1.3/1.4": "em 26/12/2026, ver x.go e 1.2/1.3/1.4",
	}
	for _, c := range comuns {
		casos[c] = c
	}
	for entra, sai := range casos {
		if tr, motivo := trechoDaTask("# T\n## Objetivo\n"+entra, `C:\Projetos\loja`); motivo != "" || tr.Objetivo != sai {
			t.Errorf("%q: %q %q, esperava %q", entra, tr.Objetivo, motivo, sai)
		}
	}
}
