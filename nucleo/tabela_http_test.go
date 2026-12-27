package main

// As rotas da tabela: o que a tela lê, e cada recusa com o status e a frase dela.

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func (b *bancada) ler(rota string, v any) {
	b.t.Helper()
	r, err := http.Get(b.srv.URL + rota)
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	if r.StatusCode != 200 || json.Unmarshal(x, v) != nil {
		b.t.Fatal(rota, r.StatusCode, string(x))
	}
}

func TestRotasDaTabela(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	lida := func(rota string) (v tabelaHTTP) {
		t.Helper()
		c.ler(rota, &v)
		return v
	}
	recusa := func(rota string, corpo any, cod int, texto string) {
		t.Helper()
		if x, resp := c.post(rota, corpo); x != cod || !strings.Contains(resp, texto) || strings.Contains(resp, "transição") {
			t.Fatalf("quero %d com %q: %d %s", cod, texto, x, resp)
		}
	}
	v := lida("/api/tabela")
	if v.Versao != 0 || v.Linhas == nil || len(v.Linhas) != 0 || v.Padrao.Modelo != "sonnet" || v.Historico || len(v.Avisos) != 0 || v.Erro != "" {
		t.Fatalf("%+v", v)
	}

	nova := linhasTeste()
	cod, corpo := c.post("/api/tabela", nova)
	var gravada tabelaHTTP
	if err := json.Unmarshal([]byte(corpo), &gravada); cod != 200 || err != nil || gravada.Versao != 1 || gravada.Linhas[0].ID != "construir" || !gravada.Historico {
		t.Fatal(cod, corpo)
	}
	recusa("/api/tabela", nova, 409, "a tabela mudou desde que você leu")

	// a linha e o campo, e nada gravado
	nova = gravada.Tabela
	nova.Linhas[1].Modelo = "sonet"
	recusa("/api/tabela", nova, 400, `linha 2 (Procurar): modelo: \"sonet\" não existe`)
	nova.Linhas[1].Modelo = "haiku"
	nova.Linhas[1].Skills = []string{"do-projeto"}
	recusa("/api/tabela", nova, 400, "linha 2 (Procurar): skills: a skill do-projeto não está nesta máquina")
	nova.Linhas[1].Skills, nova.Linhas[1].CLI, nova.Linhas[1].Effort = nil, "outra", "low"
	recusa("/api/tabela?ws="+c.r.WS, nova, 400, "linha 2 (Procurar): cli: a CLI outra não está nesta máquina")
	recusa("/api/tabela", map[string]any{"versao": 1}, 400, "padrão: cli: não pode ficar vazio")
	recusa("/api/tabela", "x", 400, "JSON inválido")
	if v = lida("/api/tabela"); v.Versao != 1 {
		t.Fatal(v.Versao)
	}

	// com o projeto, a skill dele vale; e o campo que ainda não se aplica vira aviso
	nova.Linhas[1].CLI, nova.Linhas[1].Skills, nova.Linhas[1].Conta = "", []string{"do-projeto"}, "segunda"
	if cod, corpo = c.post("/api/tabela?ws="+c.r.WS, nova); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if v = lida("/api/tabela"); len(v.Avisos["procurar"]) != 2 || !strings.HasPrefix(v.Avisos["procurar"][0], "a skill do-projeto") || !strings.HasPrefix(v.Avisos["procurar"][1], "conta (segunda) foi ignorada: a conta é a do projeto") {
		t.Fatalf("%q", v.Avisos)
	}

	var h []CopiaTabela
	c.ler("/api/tabela/historico", &h)
	if len(h) != 2 || h[0].Versao != 1 || h[1].Versao != 0 {
		t.Fatalf("%+v", h)
	}
	recusa("/api/tabela/desfazer", map[string]any{"versao": 1, "id": h[0].ID}, 409, "a tabela mudou")
	recusa("/api/tabela/desfazer", map[string]any{"versao": 2, "id": "nada"}, 400, "não existe")
	if cod, corpo = c.post("/api/tabela/desfazer", map[string]any{"versao": 2, "id": h[0].ID}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if v = lida("/api/tabela"); v.Versao != 3 || v.Linhas[1].Conta != "" || len(v.Avisos) != 0 {
		t.Fatalf("%+v", v)
	}

	escrever(t, c.n.arqTabela(c.n.Casa), "{")
	if v = lida("/api/tabela"); !strings.Contains(v.Erro, "quem-faz.json estragado") || len(v.Linhas) != 0 {
		t.Fatalf("%+v", v)
	}
}
