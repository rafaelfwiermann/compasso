package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// pedir manda o PermissionRequest como o Claude Code, e devolve a mensagem da recusa; "" = a pergunta aparece.
func pedir(b *bancada, hooks map[string]string, ferramenta string, extra map[string]any) string {
	b.t.Helper()
	corpo := map[string]any{"hook_event_name": "PermissionRequest", "tool_name": ferramenta,
		"tool_input": map[string]any{"command": `rm -rf "$(cat senha-secreta)"`}}
	for k, v := range extra {
		corpo[k] = v
	}
	cod, resp := b.post(strings.TrimPrefix(hooks["PermissionRequest"], b.srv.URL), corpo)
	if cod == 204 && resp == "" {
		return ""
	}
	var r struct {
		Saida struct {
			Evento  string `json:"hookEventName"`
			Decisao struct {
				Behavior, Message string
			} `json:"decision"`
		} `json:"hookSpecificOutput"`
	}
	if err := json.Unmarshal([]byte(resp), &r); err != nil || cod != 200 || r.Saida.Evento != "PermissionRequest" ||
		r.Saida.Decisao.Behavior != "deny" || r.Saida.Decisao.Message == "" {
		b.t.Fatalf("%d %q %v", cod, resp, err)
	}
	return r.Saida.Decisao.Message
}

func (c cenaParado) pedir(ferramenta string, extra map[string]any) string {
	c.b.t.Helper()
	return pedir(c.b, c.hooks, ferramenta, extra)
}

func (c cenaParado) esperando(quero bool) {
	c.b.t.Helper()
	if a := c.b.agente(c.r.WS, c.a.ID); a.Esperando != quero || (a.Pergunta != "") != quero {
		c.b.t.Fatalf("esperando: quero %v, veio %+v", quero, a)
	}
}

func TestPermissaoRecusada(t *testing.T) {
	c := novaCenaParado(t)
	for i, k := range []struct {
		ferramenta string
		extra      map[string]any
	}{{"Bash", nil}, {"PowerShell", nil}, {"Bash", map[string]any{"agent_id": "sub"}}} { // o subagente conta no mesmo turno
		if m := c.pedir(k.ferramenta, k.extra); !strings.Contains(m, "NÃO rodou") || !strings.Contains(m, "por extenso") || !strings.Contains(m, "blocked") {
			t.Fatalf("%d: %q", i+1, m)
		}
		c.esperando(false)
	}
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "entrou na fila"}) // no meio do turno: não zera

	// a quarta aparece, e fecha como qualquer outra
	if m := c.pedir("Bash", nil); m != "" {
		t.Fatal("a quarta foi recusada:", m)
	}
	c.esperando(true)
	c.disparar("PostToolBatch", nil)
	c.esperando(false)

	c.disparar("Stop", nil)
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "de novo"})
	if c.pedir("Bash", nil) == "" {
		t.Fatal("turno novo não zerou a conta")
	}
	c.esperando(false)

	b, err := os.ReadFile(arqLog(c.b.projeto, time.Now()))
	if err != nil {
		t.Fatal(err)
	}
	texto := string(b)
	if n := strings.Count(texto, `"permissao_recusada"`); n != 4 || strings.Contains(texto, "senha-secreta") {
		t.Fatalf("%d recusas no log:\n%s", n, texto)
	}
}

// Quem parou depois da recusa parou sem entregar: não é o dono que recusou, e o orquestrador precisa saber.
func TestPermissaoRecusadaEParou(t *testing.T) {
	c := novaCenaParado(t)
	c.pedir("Bash", nil)
	c.disparar("PostToolBatch", nil)
	c.disparar("Stop", fundo())
	if txt := c.avisos(); !strings.Contains(txt, "A1 parou sem entregar") {
		t.Fatalf("%q", txt)
	}
}

func TestPermissaoQueEspera(t *testing.T) {
	c := novaCenaParado(t)
	for _, f := range []string{"AskUserQuestion", "ExitPlanMode", "mcp__x__y", "Write"} {
		if m := c.pedir(f, nil); m != "" {
			t.Fatal(f, m)
		}
		c.esperando(true)
		c.disparar("PostToolBatch", nil)
	}

	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{Terminal: "wt"})
	if m := pedir(b, hooksDe(b, filepath.Join(r.Dir, "settings.json")), "Bash", nil); m != "" {
		t.Fatal("orquestrador:", m)
	}
	if !b.agente(r.WS, r.Agente).Esperando {
		t.Fatal("o orquestrador não ficou esperando")
	}
}

// A configuração vale na hora, no agente já aberto; o arquivo sem o campo, de antes dela, vale o padrão.
func TestPermissaoConfig(t *testing.T) {
	c := novaCenaParado(t, `{"ajudante_permissao":"esperar"}`)
	if m := c.pedir("Bash", nil); m != "" {
		t.Fatal(m)
	}
	c.esperando(true)
	c.disparar("PostToolBatch", nil)

	if cod, corpo := c.b.mudar(`{"ajudante_permissao":"recusar"}`); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if c.pedir("Bash", nil) == "" {
		t.Fatal("não valeu na hora")
	}
	escrever(t, filepath.Join(c.b.n.Casa, ".compasso", "dev", "config.json"), `{"fila_ligada":false}`)
	if c.pedir("Bash", nil) == "" {
		t.Fatal("config antiga: o padrão é recusar")
	}
}
