package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func conversaDeTeste() string {
	uso := func(id, nome string, in map[string]any) map[string]any {
		return map[string]any{"type": "tool_use", "id": id, "name": nome, "input": in}
	}
	fim := func(id string, erro bool, conteudo any) string {
		return regUser("", []any{map[string]any{"type": "tool_result", "tool_use_id": id, "is_error": erro, "content": conteudo}})
	}
	return strings.Join([]string{
		regUser("human", "Conte as linhas.\n<pasted_content id=\"a\">\num\ndois\n</pasted_content id=\"a\">"),
		regAssist(map[string]any{"type": "text", "text": "Vou contar."}, uso("t1", "Bash", map[string]any{"command": "wc -l", "timeout": 5})),
		fim("t1", false, "2 linhas\nfim"),
		regAssist(uso("t2", "Read", map[string]any{"file_path": "x.png"})),
		fim("t2", true, []any{map[string]any{"type": "text", "text": "não achei"}, map[string]any{"type": "image"}}),
		"linha estragada",
		regTexto("São **duas**."),
		regTexto("Mais alguma coisa?"),
		regUser("", "[Request interrupted by user]"),
		"",
	}, "\n")
}

func TestTextoDaConversa(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "s.jsonl")
	escrever(t, arq, conversaDeTeste())
	l := leitorConversa{ss: []RegSessao{{SessionID: "s", Transcricao: arq}, {SessionID: "t", Transcricao: arq + "nada"}}}
	simples := "Você:\nConte as linhas.\num\ndois\n\nClaude:\nVou contar.\n\n"
	fim := "São **duas**.\n\nMais alguma coisa?\n\nVocê:\n(interrompeu)\n\n--- nova conversa ---"
	if txt, err := l.texto(false); err != nil || txt != simples+fim {
		t.Fatalf("%v\n%s", err, txt)
	}
	quero := simples + "Claude usou Bash:\ncommand: wc -l\ntimeout: 5\n\nBash mostrou:\n2 linhas\nfim\n\n" +
		"Claude usou Read:\nfile_path: x.png\n\nRead (deu erro) mostrou:\nnão achei\n[imagens: 1]\n\nClaude:\n" + fim
	if txt, err := l.texto(true); err != nil || txt != quero {
		t.Fatalf("%v\n%s", err, txt)
	}
}

// Conversa de 10 MB sai inteira.
func TestTextoDaConversaGrande(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "s.jsonl")
	um := regUser("human", "pedido") + "\n" + regTexto(strings.Repeat("resposta ", 60)) + "\n"
	escrever(t, arq, strings.Repeat(um, 10<<20/len(um)))
	l := leitorConversa{ss: []RegSessao{{SessionID: "s", Transcricao: arq}}}
	antes := time.Now()
	txt, err := l.texto(true)
	t.Logf("%d KB em %v", len(txt)>>10, time.Since(antes))
	if err != nil || strings.Count(txt, "Você:\n") != 10<<20/len(um) {
		t.Fatal(err, len(txt))
	}
}

func TestTextoDaConversaPelaRota(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	escrever(t, b.sessao(r.WS, r.Agente, "orq-1", "startup"), regUser("human", "oi")+"\n")
	e := b.reg(r.WS)
	escrever(t, b.n.transcricaoPadrao(usoClaude, e.Caminho, "avulsa-1"), regUser("human", "do avulso")+"\n")
	pedir := func(q url.Values) (int, string) {
		q.Set("ws", r.WS)
		resp, err := http.Get(b.srv.URL + "/api/conversa/texto?" + q.Encode())
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		corpo, _ := io.ReadAll(resp.Body)
		var v struct{ Texto string }
		_ = json.Unmarshal(corpo, &v)
		return resp.StatusCode, v.Texto
	}
	if cod, txt := pedir(url.Values{"agente": {"1"}}); cod != 200 || txt != "Você:\noi" {
		t.Fatal(cod, txt)
	}
	if cod, txt := pedir(url.Values{"sessao": {"avulsa-1"}}); cod != 200 || txt != "Você:\ndo avulso" {
		t.Fatal(cod, txt)
	}
	for _, ruim := range []string{`..\..\segredo`, "a/b", "x.y"} {
		if cod, _ := pedir(url.Values{"sessao": {ruim}}); cod != 400 {
			t.Fatal(ruim, cod)
		}
	}
}
