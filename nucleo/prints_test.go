package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// A pasta das imagens: a da missão do agente ou do avulso, e a do projeto sem missão. O .compasso fica fora do git.
func TestPrints(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Projeto: b.projeto})
	aj := b.ate(r.WS, b.delegar(orq, "Olhar"), "vivo")
	pedir := func(q url.Values) (int, string) {
		t.Helper()
		resp, err := http.Get(b.srv.URL + "/api/prints?" + q.Encode())
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		x, _ := io.ReadAll(resp.Body)
		var v struct{ Pasta string }
		if resp.StatusCode != 200 {
			return resp.StatusCode, string(x)
		}
		if err := json.Unmarshal(x, &v); err != nil {
			t.Fatal(err)
		}
		return 200, v.Pasta
	}
	base := b.reg(r.WS).dir
	daMissao := filepath.Join(base, "missoes", "M1", "prints")
	for _, c := range []struct{ agente, missao, quer string }{
		{strconv.FormatInt(r.Agente, 10), "", daMissao},
		{strconv.FormatInt(aj.ID, 10), "", daMissao},
		{"", "M1", daMissao},
		{"", "", filepath.Join(base, "prints")},
	} {
		if cod, pasta := pedir(url.Values{"ws": {r.WS}, "agente": {c.agente}, "missao": {c.missao}}); cod != 200 || pasta != c.quer {
			t.Fatalf("%+v: %d %q", c, cod, pasta)
		}
	}
	for _, q := range []url.Values{
		{"ws": {r.WS}, "agente": {"999"}}, {"ws": {r.WS}, "agente": {"x"}}, {"ws": {r.WS}, "agente": {"-1"}},
		{"ws": {r.WS}, "missao": {"M99"}}, {"ws": {r.WS}, "missao": {`..\..`}}, {"ws": {"nao-existe"}},
	} {
		if cod, corpo := pedir(q); cod == 200 {
			t.Fatalf("%v aceito: %s", q, corpo)
		}
	}
	if g := conteudo(t, filepath.Join(dirLog(b.projeto), ".gitignore")); strings.TrimSpace(g) != "*" {
		t.Fatalf(".gitignore: %q", g)
	}
}
