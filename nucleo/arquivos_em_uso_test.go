package main

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// Pares de "Onde mexer" copiados de tasks reais (testdata/onde-mexer/<num da task>.md). quer: o que o aviso tem de dizer;
// perde: o que uma pessoa diria também, e a leitura cautelosa deixa passar. W: = .compasso\dev\trabalho\.
func TestAvisoDeArquivosEmTasksReais(t *testing.T) {
	const raiz = `C:\compasso-dev`
	ler := func(num string) []string {
		b, err := os.ReadFile(filepath.Join("testdata", "onde-mexer", num+".md"))
		if err != nil {
			t.Fatal(err)
		}
		return ondeMexer(string(b), raiz)
	}
	renderer := func(nomes ...string) (out []string) {
		for _, n := range nomes {
			out = append(out, `app\src\renderer\`+n)
		}
		return out
	}
	casos := []struct {
		a, b        string
		quer, perde []string
	}{
		{a: "001", b: "011", quer: []string{`app\src\comum\ipc.ts`, `app\src\preload\index.ts`, `app\src\main\servidor.ts`, `app\src\test\servidor.test.ts`}},
		// nomes soltos depois de um caminho inteiro
		{a: "039", b: "041", quer: append(renderer("index.html", "renderer.ts", "lateral.ts", "lateral.css", "paineis.ts", "paineis.css", "tema.css", "tema.ts"), `app\src\main\index.ts`)},
		{a: "008", b: "022", quer: []string{`nucleo\main.go`}},
		{a: "032", b: "081", quer: []string{`README.md`, `app\README.md`}},
		{a: "048", b: "032", quer: []string{`nucleo\orquestrador.md`}},
		{a: "028", b: "037", quer: []string{`nucleo\registro.go`, `nucleo\registro_test.go`}},
		{a: "062", b: "037", quer: []string{`nucleo\nucleo.go`, `nucleo\registro.go`, `nucleo\nucleo_test.go`}},
		{a: "080", b: "037", quer: []string{`atualizar.ps1`, `nucleo\nucleo_test.go`}},
		{a: "018", b: "019"}, // duas pastas de imagens, uma ao lado da outra
		{a: "072", b: "074"}, // cada uma na sua pasta de saída
		{a: "006", b: "001"}, // só análise
		{a: "204", b: "201"}, // "leia o código em X, sem editar"
		// a mesma pasta de trabalho
		{a: "098", b: "109", quer: []string{`W:linhas-repetidas\app\src\main\ptys.ts`, `W:linhas-repetidas\app\src\renderer\renderer.ts`, `W:linhas-repetidas\app\src\test`}},
		{a: "130", b: "146", quer: []string{`W:fila-medida\nucleo\fila.go`, `W:fila-medida\nucleo\fila_test.go`, `W:fila-medida\nucleo\config.go`, `W:fila-medida\nucleo\config_test.go`}},
		{a: "158", b: "160", quer: []string{`W:fila-tela\app\src\comum\ipc.ts`, `W:fila-tela\app\README.md`}},
		{a: "163", b: "168", quer: []string{`W:largura-terminal\app\src\renderer\emenda.ts`}, perde: []string{`emenda.test.ts ("o teste dele")`}},
		{a: "183", b: "188", quer: []string{`W:limites-leitor\nucleo\limites.go`, `W:limites-leitor\nucleo\limites_test.go`, `W:limites-leitor\nucleo\limites_ligar_test.go`}},
		{a: "174", b: "175", quer: []string{`W:fila-ligada\nucleo\config.go`, `W:fila-ligada\nucleo\config_test.go`, `W:fila-ligada\nucleo\orquestrador.md`,
			`W:fila-ligada\nucleo\espaco.go`, `W:fila-ligada\app\src\renderer\config-ajudantes.ts`, `W:fila-ligada\app\src\main\estado.ts`,
			`W:fila-ligada\README.md`, `W:fila-ligada\app\README.md`, `W:fila-ligada\docs\arquitetura-v2.md`}},
		// pasta de um lado, arquivo do outro
		{a: "203", b: "199", quer: []string{`W:mcp-chave\nucleo (lá: W:mcp-chave\nucleo\chave.go)`, `W:mcp-chave\app\src\main (lá: W:mcp-chave\app\src\main\servidor.ts)`}},
		{a: "139", b: "143", quer: []string{`W:visual-junto\app\src\renderer (lá: W:visual-junto\app\src\renderer\marcas.ts)`, `W:visual-junto\app\DESIGN.md`, `W:visual-junto\app\README.md`}},
		// pastas de trabalho diferentes, ou a árvore principal contra uma delas: cópias à parte
		{a: "141", b: "161"},
		{a: "189", b: "032"},
		{a: "199", b: "001"},
		// "T\..." é um apelido que só o texto explica
		{a: "085", b: "089", perde: []string{`T\nucleo\plano.go`}},
	}
	certos, errados, perdidos := 0, 0, 0
	for _, c := range casos {
		got := coincidencias(ler(c.a), ler(c.b), raiz)
		for i := range got {
			got[i] = strings.ReplaceAll(got[i], `.compasso\dev\trabalho\`, "W:")
		}
		slices.Sort(got)
		slices.Sort(c.quer)
		if !slices.Equal(got, c.quer) {
			t.Errorf("%s × %s:\n  deu  %q\n  quer %q", c.a, c.b, got, c.quer)
		}
		for _, x := range got {
			if slices.Contains(c.quer, x) {
				certos++
			} else {
				errados++
			}
		}
		perdidos += len(c.perde)
	}
	t.Log(fmt.Sprintf("%d pares: %d avisos certos, %d errados, %d perdidos", len(casos), certos, errados, perdidos))
}

func TestOndeMexer(t *testing.T) {
	const raiz = `C:\Meus Projetos\ação`
	secao := func(corpo string) string {
		return "# T\n\n## Contexto\nC:\\Meus Projetos\\ação\\fora.go\n\n## Onde mexer\n" + corpo + "\n\n## Critérios de pronto\n- rodar `fim.go`\n"
	}
	for corpo, quer := range map[string][]string{
		// raiz com espaço e acento, sem crases, nos dois jeitos de barra
		`- C:\Meus Projetos\ação\nucleo\a.go e c:/meus projetos/AÇÃO/nucleo/b.go`: {`nucleo\a.go`, `nucleo\b.go`},
		"- `nucleo/http.go` e `docs\\x.md`.":                                      {`nucleo\http.go`, `docs\x.md`},
		// palavra solta não é arquivo
		"- o e/ou de sempre, a versão 1.1.0, ex. e.g. 22/12/2026, o teste TestX e a função f().": nil,
		"- `a.go`; NÃO mexer em `b.go`. Nunca em `c.go`.":                                        {`a.go`},
		// o projeto inteiro e o que está acima dele não dizem nada
		"- C:\\Meus Projetos\\ação\\ e `C:\\Meus Projetos`": nil,
		"- arquivos novos em `nucleo\\`: `n.go`":            {`nucleo\n.go`},
		"- `nucleo\\*.go`":                                  {`nucleo`},
		"nada — só análise de `a.go`":                       nil,
	} {
		var got []string
		for _, p := range ondeMexer(secao(corpo), raiz) {
			got = append(got, strings.TrimPrefix(p, raiz+`\`))
		}
		if !slices.Equal(got, quer) {
			t.Errorf("%q: %q, quero %q", corpo, got, quer)
		}
	}
	if got := ondeMexer("## Objetivo\nmexer em a.go", raiz); got != nil {
		t.Error(got)
	}
}
