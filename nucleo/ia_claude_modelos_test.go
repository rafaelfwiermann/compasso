package main

// A lista de modelos: o que o dono escolheu não muda quando chega um modelo novo, e a conversa com o Claude Code só diz que
// conferiu quando a Anthropic respondeu.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"testing"
	"time"
)

func idsDe(m ModelosClaude) string {
	var ids []string
	for _, x := range m.Lista {
		s := x.ID
		if x.Effort != "" {
			s += ":" + x.Effort
		}
		if x.Fora {
			s += " fora"
		}
		ids = append(ids, s)
	}
	return strings.Join(ids, ", ") + " | " + m.Padrao
}

func (b *bancada) modelos(rota string, corpo any) (int, respostaModelos, string) {
	b.t.Helper()
	cod, x := b.post("/api/ia/claude/modelos"+rota, corpo)
	var r respostaModelos
	if err := json.Unmarshal([]byte(x), &r); err != nil {
		b.t.Fatal(x)
	}
	return cod, r, x
}

func TestMudarModelos(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	for _, x := range []struct{ corpo, quer, campo string }{
		{`{"ordem":["opus","fable"]}`, "opus, fable, sonnet, haiku | ", ""}, // quem não veio fica no fim
		{`{"padrao":"opus"}`, "opus, fable, sonnet, haiku | opus", ""},
		{`{"modelo":"fable","fora":true}`, "opus, fable fora, sonnet, haiku | opus", ""},
		{`{"modelo":"haiku","effort":"low"}`, "opus, fable fora, sonnet, haiku:low | opus", ""},
		{`{"modelo":"opus","fora":true}`, "", "fora"},
		{`{"padrao":"fable"}`, "", "padrao"},
		{`{"padrao":"claude-x"}`, "", "padrao"},
		{`{"modelo":"nenhum","fora":true}`, "", "modelo"},
		{`{"modelo":"opus","effort":"muito"}`, "", "effort"},
		{`{"ordem":["opus","opus"]}`, "", "ordem"},
		{`{"ordem":["gpt"]}`, "", "ordem"},
		{`{"padrao":"sonnet","modelo":"opus","fora":true}`, "opus fora, fable fora, sonnet, haiku:low | sonnet", ""},
		{`{"modelo":"haiku","effort":""}`, "opus fora, fable fora, sonnet, haiku | sonnet", ""},
		{`{"padrao":""}`, "opus fora, fable fora, sonnet, haiku | ", ""},
	} {
		antes := idsDe(b.n.config().ClaudeModelos)
		cod, r, texto := b.modelos("", json.RawMessage(x.corpo))
		agora := idsDe(b.n.config().ClaudeModelos)
		if x.campo == "" && (cod != 200 || agora != x.quer || idsDe(r.Modelos) != x.quer) {
			t.Fatalf("%s: %d %s, ficou %s", x.corpo, cod, texto, agora)
		}
		if x.campo != "" && (cod != 400 || !strings.Contains(texto, `"campo":"`+x.campo+`"`) || agora != antes) {
			t.Fatalf("%s: %d %s", x.corpo, cod, texto)
		}
	}
	if cod, _, x := b.modelos("", map[string]any{}); cod != 400 {
		t.Fatal(cod, x)
	}
	if idsDe(modelosPadrao) != "fable, opus, sonnet, haiku | " {
		t.Fatal("a mudança estragou o padrão de quem ainda não escolheu:", idsDe(modelosPadrao))
	}
}

func TestModelosEstragadosNoArquivo(t *testing.T) {
	n := NovoNucleo()
	n.Casa = t.TempDir()
	for _, ruim := range []string{`3`, `{}`, `{"lista":[]}`, `{"lista":[{"id":"--x","nome":"X"}]}`, `{"lista":[{"id":"opus","nome":""}]}`,
		`{"lista":[{"id":"opus","nome":"O"},{"id":"opus","nome":"O"}]}`, `{"lista":[{"id":"opus","nome":"O","effort":"x"}]}`,
		`{"lista":[{"id":"opus","nome":"O"}],"padrao":"sonnet"}`, `{"lista":[{"id":"opus","nome":"O","fora":true}],"padrao":"opus"}`} {
		escrever(t, n.arqConfig(), `{"claude_modelos":`+ruim+`}`)
		if m := idsDe(n.config().ClaudeModelos); m != idsDe(modelosPadrao) {
			t.Fatal(ruim, m)
		}
	}
}

// O modelo novo entra no fim; ordem, padrão, effort e quem o dono tirou ficam como estavam.
func TestAtualizarModelos(t *testing.T) {
	lidos := leituraModelos{versao: "9.9.9", busca: buscaFeita, modelos: []ModeloClaude{
		{ID: "opus", Nome: "Opus", Hoje: "Opus 9", Efforts: []string{"low", "high"}}, {ID: "fable", Nome: "Fable"}, {ID: "claude-novo-9", Nome: "Novo 9", Frase: "new"}}}
	var erro error
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) {
		n.LerModelos = func(context.Context, string) (leituraModelos, error) { return lidos, erro }
	})
	for _, c := range []string{`{"ordem":["haiku","opus","fable","sonnet"],"padrao":"opus"}`, `{"modelo":"fable","fora":true}`, `{"modelo":"opus","effort":"high"}`} {
		if cod, _, x := b.modelos("", json.RawMessage(c)); cod != 200 {
			t.Fatal(cod, x)
		}
	}
	const quer = "haiku, opus:high, fable fora, sonnet, claude-novo-9 | opus"
	cod, r, x := b.modelos("/atualizar", map[string]any{})
	m := b.n.config().ClaudeModelos
	if cod != 200 || !r.Conferida || r.Aviso != "" || !slices.Equal(r.Novos, []string{"Novo 9"}) || idsDe(m) != quer || m.Versao != "9.9.9" ||
		m.LidaEm == "" || m.Lista[1].Hoje != "Opus 9" || m.Lista[4].Frase != "new" {
		t.Fatal(cod, x, idsDe(m))
	}
	// de novo, e com o novo tirado: nada entra outra vez
	if cod, _, x := b.modelos("", json.RawMessage(`{"modelo":"claude-novo-9","fora":true}`)); cod != 200 {
		t.Fatal(cod, x)
	}
	lidos.busca = buscaFalhou
	if cod, r, x = b.modelos("/atualizar", map[string]any{}); cod != 200 || r.Conferida || !strings.Contains(r.Aviso, "internet") || len(r.Novos) != 0 ||
		idsDe(r.Modelos) != "haiku, opus:high, fable fora, sonnet, claude-novo-9 fora | opus" {
		t.Fatal(cod, x)
	}
	if cod, _, x := b.modelos("", json.RawMessage(`{"modelo":"opus","effort":"max"}`)); cod != 400 || !strings.Contains(x, "low, high") {
		t.Fatal("aceitou um effort que o modelo não tem:", cod, x)
	}
	antes := idsDe(b.n.config().ClaudeModelos)
	for e, diz := range map[error]string{errSemPrograma: "Não achei o Claude Code", context.DeadlineExceeded: "demorou demais", errMudo: "não respondeu"} {
		erro = e
		if cod, _, x := b.modelos("/atualizar", map[string]any{}); cod != 400 || !strings.Contains(x, diz) || idsDe(b.n.config().ClaudeModelos) != antes {
			t.Fatal(cod, x)
		}
	}
}

func TestAdicionarModelo(t *testing.T) {
	var erro error
	var perguntou []string
	preso, solto := make(chan struct{}), make(chan struct{})
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) {
		n.LerModelos = func(_ context.Context, id string) (leituraModelos, error) {
			perguntou = append(perguntou, id)
			if id == "claude-lento-1" {
				close(preso)
				<-solto
			}
			return leituraModelos{}, erro
		}
	})
	if cod, r, x := b.modelos("/adicionar", map[string]any{"id": " Claude-Opus-4-6 "}); cod != 200 || r.Novos[0] != "Opus 4.6" ||
		idsDe(b.n.config().ClaudeModelos) != "fable, opus, sonnet, haiku, claude-opus-4-6 | " || !b.n.config().ClaudeModelos.Lista[4].Fixo {
		t.Fatal(cod, x)
	}
	if cod, _, x := b.modelos("", json.RawMessage(`{"modelo":"claude-opus-4-6","fora":true}`)); cod != 200 {
		t.Fatal(cod, x)
	}
	for id, diz := range map[string]string{"opus": "começa com claude-", "--model": "começa com claude-", "": "começa com claude-", "claude-opus-4-6": "fora da lista"} {
		if cod, _, x := b.modelos("/adicionar", map[string]any{"id": id}); cod != 400 || !strings.Contains(x, diz) || !strings.Contains(x, `"campo":"id"`) {
			t.Fatal(id, cod, x)
		}
	}
	if len(perguntou) != 1 {
		t.Fatal("gastou um pedido à toa:", perguntou)
	}
	erro = erroDoID("not_found")
	if cod, _, x := b.modelos("/adicionar", map[string]any{"id": "claude-opus-9-9"}); cod != 400 || !strings.Contains(x, "não existe") {
		t.Fatal(cod, x)
	}
	erro = nil
	fim := make(chan int)
	go func() {
		cod, _ := b.post("/api/ia/claude/modelos/adicionar", map[string]any{"id": "claude-lento-1"})
		fim <- cod
	}()
	<-preso
	if cod, _, x := b.modelos("/atualizar", map[string]any{}); cod != 409 { // um Claude Code por vez
		t.Fatal(cod, x)
	}
	close(solto)
	if cod := <-fim; cod != 200 {
		t.Fatal(cod)
	}
}

func TestNomeDoModelo(t *testing.T) {
	for id, quer := range map[string]string{"claude-opus-4-6": "Opus 4.6", "claude-opus-5": "Opus 5", "claude-haiku-4-5-20251001": "Haiku 4.5",
		"claude-sonnet-5-6[1m]": "Sonnet 5.6 (1M)", "claude-3-5-haiku-20241022": "claude-3-5-haiku-20241022", "opus": "opus"} {
		if n := nomeDoModelo(id); n != quer {
			t.Error(id, n)
		}
	}
}

// claudeDeModelos responde como o claude.exe 2.1.357: o primeiro initialize traz a lista de antes; o seguinte, a que a busca trouxe.
func claudeDeModelos(t *testing.T, listas ...string) (entrada io.WriteCloser, saida io.Reader) {
	t.Helper()
	recebe, entrada := io.Pipe()
	saida, responde := io.Pipe()
	go func() {
		defer responde.Close()
		linhas := bufio.NewScanner(recebe)
		for vez := 0; linhas.Scan(); {
			var p struct {
				ID      string            `json:"request_id"`
				Request map[string]string `json:"request"`
			}
			if json.Unmarshal(linhas.Bytes(), &p) != nil {
				return
			}
			fmt.Fprintln(responde, `{"type":"system","subtype":"outra coisa"}`)
			switch m := p.Request["model"]; {
			case p.Request["subtype"] == "initialize" && vez >= len(listas):
				return // fechou sem responder
			case p.Request["subtype"] == "initialize":
				fmt.Fprintf(responde, `{"type":"control_response","response":{"subtype":"success","request_id":%q,"response":{"claude_code_version":"2.1.357","models":%s}}}`+"\n", p.ID, listas[vez])
				vez++
			case strings.Contains(m, "9-9"):
				fmt.Fprintf(responde, `{"type":"control_response","response":{"subtype":"error","request_id":%q,"error":"x","error_code":"not_found"}}`+"\n", p.ID)
			default:
				fmt.Fprintf(responde, `{"type":"control_response","response":{"subtype":"success","request_id":%q,"response":{"model":%q}}}`+"\n", p.ID, m)
			}
		}
	}()
	t.Cleanup(func() { _ = entrada.Close(); _ = recebe.Close(); _ = saida.(*io.PipeReader).Close() })
	return entrada, saida
}

func TestFalarModelos(t *testing.T) {
	const velha = `[{"value":"default","resolvedModel":"claude-opus-5-6","displayName":"Default"},{"value":"opus","resolvedModel":"claude-opus-5-6","displayName":"Opus","description":"d","supportedEffortLevels":["max","low","outro"]},{"value":"--ruim","displayName":"x"}]`
	const nova = `[{"value":"opus","resolvedModel":"claude-opus-5-6","displayName":"Opus"},{"value":"claude-opus-9","resolvedModel":"claude-opus-9","displayName":"Opus 9"}]`
	ids := func(l leituraModelos) string { return idsDe(ModelosClaude{Lista: l.modelos}) }
	for _, x := range []struct {
		nome   string
		listas []string
		sinais []string
		quer   string
		busca  string
	}{
		{"espera a busca e pergunta de novo", []string{velha, nova}, []string{"", "", buscaFeita}, "opus, claude-opus-9 | ", buscaFeita},
		{"sem internet", []string{velha, nova}, []string{"", buscaFalhou}, "opus | ", buscaFalhou},
		{"sem conta", []string{velha, nova}, []string{buscaPulada}, "opus | ", buscaPulada},
		{"uma versão que não dá o sinal", []string{velha, nova}, []string{""}, "opus | ", semSinal},
		{"uma versão que não repete o pedido", []string{velha, `[]`}, []string{buscaFeita}, "opus | ", semSinal},
	} {
		entrada, saida := claudeDeModelos(t, x.listas...)
		busca := func() string {
			s := x.sinais[0]
			if len(x.sinais) > 1 {
				x.sinais = x.sinais[1:]
			}
			return s
		}
		l, err := falarModelos(t.Context(), entrada, saida, "", busca, time.Millisecond, 50*time.Millisecond)
		if err != nil || ids(l) != x.quer || l.busca != x.busca || l.versao != "2.1.357" {
			t.Fatalf("%s: %v %s %+v", x.nome, err, ids(l), l)
		}
		if x.busca == buscaFalhou && (l.modelos[0].Hoje != "Opus 5.6" || !slices.Equal(l.modelos[0].Efforts, []string{"low", "max"})) {
			t.Fatalf("%+v", l.modelos[0])
		}
	}
	nada := func() string { t.Fatal("conferir um id não espera a busca"); return "" }
	entrada, saida := claudeDeModelos(t, velha)
	if _, err := falarModelos(t.Context(), entrada, saida, "claude-opus-4-6", nada, 0, 0); err != nil {
		t.Fatal(err)
	}
	entrada, saida = claudeDeModelos(t, velha)
	if _, err := falarModelos(t.Context(), entrada, saida, "claude-opus-9-9", nada, 0, 0); campoDoErro(err) != "id" {
		t.Fatal(err)
	}
	entrada, saida = claudeDeModelos(t) // fecha sem responder
	if _, err := falarModelos(t.Context(), entrada, saida, "", nada, 0, 0); !errors.Is(err, errMudo) {
		t.Fatal(err)
	}
	parado, parar := context.WithCancel(t.Context())
	parar()
	presa, _ := io.Pipe()
	if _, err := falarModelos(parado, io.Discard, presa, "", nada, 0, 0); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
