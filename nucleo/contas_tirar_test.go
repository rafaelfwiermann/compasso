package main

// Tirar uma conta sem beco sem saída: pausado ou arquivado não segura, a recusa lista quem está aberto, o dono manda fechar
// junto, e o log do app recebe o id no lugar do nome.

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

const contaPessoal = "claude-2-7f3a"

type respostaDeTirar struct {
	Erro    string `json:"erro"`
	ErroLog string `json:"erro_log"`
	Abertos []struct {
		WS         string `json:"ws"`
		Agente     int64  `json:"agente"`
		Nome       string `json:"nome"`
		SemEntrega bool   `json:"sem_entrega"`
	} `json:"abertos"`
}

func lerDeTirar(t *testing.T, x string) (r respostaDeTirar) {
	t.Helper()
	if err := json.Unmarshal([]byte(x), &r); err != nil {
		t.Fatal(err, x)
	}
	return r
}

// cenaDaPessoal: a missão M1 na conta Pessoal, com o orquestrador de pé e a conversa gravada.
func cenaDaPessoal(t *testing.T) *cenaContas {
	t.Helper()
	c := novaCenaContas(t)
	c.projetoUsa(contaPessoal, "")
	c.abrirOrq(pedidoOrq{})
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	return c
}

// recusaContinuar: abrir de novo a missão da conta tirada não abre nada, e a resposta leva o texto com o nome e o do log.
func (c *cenaContas) recusaContinuar() {
	c.t.Helper()
	cod, x := c.post("/api/orquestrador", pedidoOrq{Projeto: c.projeto, Missao: "M1", Terminal: "app"})
	r := lerDeTirar(c.t, x)
	if cod != http.StatusConflict || !strings.Contains(r.Erro, "conta Pessoal, que foi tirada") {
		c.t.Fatal(cod, x)
	}
	if !strings.Contains(r.ErroLog, "conta "+contaPessoal+", que foi tirada") || strings.Contains(r.ErroLog, "Pessoal") || strings.Contains(r.ErroLog, "transição") {
		c.t.Errorf("o do log leva o id, e não o nome: %q", r.ErroLog)
	}
}

func TestTirarComOrquestradorPausado(t *testing.T) {
	c := cenaDaPessoal(t)
	c.hook(c.r.WS, c.r.Agente, sinalHook{Evento: "Stop"})
	if cod, x := c.post("/api/agente/pausar", map[string]any{"ws": c.r.WS, "agente": c.r.Agente, "texto": "nao"}); cod != 200 {
		t.Fatal(cod, x)
	}
	c.mudaConta("tirar", map[string]any{"conta": contaPessoal})
	cod, x := c.post("/api/agente/continuar", map[string]any{"ws": c.r.WS, "agente": c.r.Agente})
	if cod != http.StatusConflict || !strings.Contains(x, "foi tirada") {
		t.Fatal(cod, x)
	}
	if a := regOk(c.reg(c.r.WS).reg.Agente(c.r.Agente))(t); !a.Pausado() {
		t.Fatalf("recusado, segue pausado: %+v", a)
	}
}

func TestTirarComMissaoArquivada(t *testing.T) {
	c := cenaDaPessoal(t)
	if cod, x := c.arquivar(c.r.WS, "M1", true); cod != 200 {
		t.Fatal(cod, x)
	}
	c.mudaConta("tirar", map[string]any{"conta": contaPessoal})
}

func TestTirarListaEFechaTudo(t *testing.T) {
	c := cenaDaPessoal(t)
	_, aj, _, _ := c.delegar(usoClaude)
	tirar := map[string]any{"conta": contaPessoal}
	cod, x := c.conta("tirar", tirar)
	r := lerDeTirar(t, x)
	if cod != http.StatusConflict || len(r.Abertos) != 2 || !strings.HasPrefix(r.Erro, "Ainda há") || !strings.HasSuffix(r.Erro, ").") {
		t.Fatal(cod, x)
	}
	orq, a1 := r.Abertos[0], r.Abertos[1]
	if orq.Agente != c.r.Agente || orq.WS != c.r.WS || !strings.HasPrefix(orq.Nome, "O1 da M1 (") || orq.SemEntrega ||
		a1.Agente != aj.ID || !strings.HasPrefix(a1.Nome, "A1 da M1 (") || !a1.SemEntrega {
		t.Fatalf("%+v", r.Abertos)
	}
	// perguntar não muda nada
	cod, x = c.conta("abertos", tirar)
	if v := lerDeTirar(t, x); cod != 200 || len(v.Abertos) != 2 || c.n.config().Contas[usoClaude][0].Tirada {
		t.Fatal(cod, x)
	}
	// o dono só viu o ajudante: ninguém fecha
	tirar["fechar"] = []any{map[string]any{"ws": c.r.WS, "agente": aj.ID}}
	cod, x = c.conta("tirar", tirar)
	if v := lerDeTirar(t, x); cod != http.StatusConflict || len(v.Abertos) != 2 {
		t.Fatal(cod, x)
	}
	for _, id := range []int64{c.r.Agente, aj.ID} {
		if a := regOk(c.reg(c.r.WS).reg.Agente(id))(t); a.Estado != estadoVivo || a.FecharEm != "" {
			t.Fatalf("recusado, ninguém fecha: %+v", a)
		}
	}
	tirar["fechar"] = []any{map[string]any{"ws": c.r.WS, "agente": aj.ID}, map[string]any{"ws": c.r.WS, "agente": c.r.Agente}}
	if v := c.mudaConta("tirar", tirar); !v.Contas[usoClaude][0].Tirada {
		t.Fatalf("%+v", v.Contas)
	}
	for _, id := range []int64{c.r.Agente, aj.ID} {
		if a := regOk(c.reg(c.r.WS).reg.Agente(id))(t); a.DePe() || a.temProcesso() {
			t.Fatalf("ficou de pé: %+v", a)
		}
	}
	c.recusaContinuar()
	// posta de volta, a conversa é a mesma
	c.mudaConta("voltar", map[string]any{"conta": contaPessoal})
	cod, x = c.post("/api/orquestrador", pedidoOrq{Projeto: c.projeto, Missao: "M1", Terminal: "app"})
	var volta respostaOrq
	if err := json.Unmarshal([]byte(x), &volta); cod != 200 || err != nil || volta.Agente != c.r.Agente ||
		!strings.Contains(strings.Join(volta.Comando.Args, " "), "--resume orq-1") {
		t.Fatal(cod, x, err)
	}
}
