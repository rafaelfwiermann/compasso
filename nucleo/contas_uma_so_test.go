package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

// Com uma conta por IA, a resposta, a ordem das leituras e o arquivo do teto são, letra por letra, os de antes de haver contas:
// estes textos foram tirados do servidor de antes.
func TestUmaContaSoRespondeComoAntes(t *testing.T) {
	c := cenaComApp(t)
	c.volta = c.hora.Add(2 * time.Hour)
	bruta := func() string {
		w := httptest.NewRecorder()
		c.n.usoHTTP(w, httptest.NewRequest("GET", "/api/uso", nil))
		return w.Body.String()
	}
	const (
		naoLidas = `{"ligado":true,"lendo":false,"teto5h":90,"tetoSemana":90,"ias":[` +
			`{"ia":"claude","semLeitura":"Não lida","teto5h":90,"tetoSemana":90},` +
			`{"ia":"codex","semLeitura":"Não lida","teto5h":90,"tetoSemana":90},` +
			`{"ia":"antigravity","semLeitura":"Não lida","teto5h":90,"tetoSemana":90}]}` + "\n"
		janela = `"janelas":[{"nome":"5 horas","usado":40,"volta":"2030-01-01T14:00:00Z"}],"quando":"2030-01-01T12:00:00Z",`
		lidas  = `{"ligado":true,"lendo":false,"teto5h":90,"tetoSemana":90,"ias":[` +
			`{"ia":"claude","janelas":[{"nome":"5 horas","usado":95,"volta":"2030-01-01T14:00:00Z"}],"quando":"2030-01-01T12:00:00Z","teto5h":90,"tetoSemana":90},` +
			`{"ia":"codex",` + janela + `"teto5h":70,"tetoSemana":90},` +
			`{"ia":"antigravity",` + janela + `"teto5h":90,"tetoSemana":90}]}` + "\n"
	)
	if r := bruta(); r != naoLidas {
		t.Fatal(r)
	}
	c.configurar(`{"codex_teto_5h_pct":70}`)
	c.leu("primeira", iasConhecidas...)
	c.n.chegaramVivos(usoClaude, []JanelaUso{{Nome: janela5h, Usado: 95, Volta: c.volta}})
	if r := bruta(); r != lidas {
		t.Fatal(r)
	}
	c.n.conferirFila()
	if _, err := c.n.contar(nil); err != nil {
		t.Fatal(err)
	}
	arqs, _ := filepath.Glob(filepath.Join(c.n.dados(c.n.Casa), "teto-*"))
	if len(arqs) != 1 || filepath.Base(arqs[0]) != "teto-claude.json" {
		t.Fatal(arqs)
	}
	b, err := os.ReadFile(arqs[0])
	if quer := "{\n  \"usado\": 95,\n  \"volta\": \"2030-01-01T14:00:00Z\",\n  \"quando\": \"2030-01-01T12:00:00Z\"\n}"; err != nil || string(b) != quer {
		t.Fatalf("%q %v", b, err)
	}
	if !slices.Equal(c.n.uso.leitor.vencidas(false), nil) {
		t.Fatal("há o que ler logo depois de ler")
	}
}
