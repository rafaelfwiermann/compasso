package main

import (
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/google/uuid"
)

// hooksDe devolve a URL de cada hook http do settings.json apontada para o httptest, e confere o que os torna inofensivos:
// http (falha não bloqueia nem decide) com timeout de 5 s (o máximo que um servidor travado segura a sessão).
func hooksDe(b *bancada, settings string) map[string]string {
	b.t.Helper()
	var st struct {
		Hooks map[string][]struct {
			Matcher string
			Hooks   []struct {
				Type, URL string
				Timeout   int
			}
		}
	}
	if err := lerJSON(settings, &st); err != nil {
		b.t.Fatal(err)
	}
	urls := map[string]string{}
	for ev, grupos := range st.Hooks {
		for _, g := range grupos {
			for _, h := range g.Hooks {
				if !strings.Contains(h.URL, "/interno/espera") {
					if h.Type == "http" {
						urls[ev] = strings.Replace(h.URL, b.n.url(), b.srv.URL, 1)
					}
					continue
				}
				if h.Type != "http" || h.Timeout != 5 || (ev == "PreToolUse") != (g.Matcher == "AskUserQuestion|ExitPlanMode") {
					b.t.Fatalf("hook %s: %+v matcher %q", ev, h, g.Matcher)
				}
				urls[ev] = strings.Replace(h.URL, b.n.url(), b.srv.URL, 1)
			}
		}
	}
	return urls
}

// disparar faz o que o Claude Code faz: POST do JSON do hook na URL dele.
func disparar(b *bancada, urls map[string]string, evento string, corpo map[string]any) {
	b.t.Helper()
	url := urls[evento]
	if url == "" {
		b.t.Fatal("sem hook para", evento)
	}
	if corpo == nil {
		corpo = map[string]any{}
	}
	corpo["hook_event_name"] = evento
	if evento == "SessionEnd" || evento == "SessionStart" { // vão pelo /interno/sessao, que exige a sessão
		corpo["session_id"] = "s-1"
		corpo["transcript_path"] = filepath.Join(b.n.Casa, "s-1.jsonl")
	}
	if cod, resp := b.post(strings.TrimPrefix(url, b.srv.URL), corpo); cod != http.StatusNoContent || resp != "" {
		b.t.Fatalf("%s: o hook não pode responder nada: %d %q", evento, cod, resp)
	}
}

func perguntaDe(texto string) map[string]any {
	return map[string]any{"tool_name": "AskUserQuestion", "tool_input": map[string]any{"questions": []any{map[string]any{"question": texto}}}}
}

func (b *bancada) agente(ws string, id int64) arvoreAgente {
	b.t.Helper()
	for _, a := range b.arvore(ws).Missoes[0].Agentes {
		if a.ID == id {
			return a
		}
	}
	b.t.Fatal("agente fora da árvore:", id)
	return arvoreAgente{}
}

func TestEspera(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	evento := b.app()
	urls := hooksDe(b, filepath.Join(r.Dir, "settings.json"))
	if urls["Notification"] == "" || urls["Stop"] == "" || urls["SessionEnd"] == "" {
		t.Fatal(urls)
	}
	// SessionStart é command (o Claude Code pula http nele): aqui vai pela rota dele, com a mesma marca
	urls["SessionStart"] = urls["SessionEnd"]

	marcado := func(quero string) arvoreAgente {
		t.Helper()
		a := b.agente(r.WS, r.Agente)
		if a.Esperando != (quero != "") || a.Pergunta != quero || (a.EsperandoDesde == "") != (quero == "") {
			t.Fatalf("quero %q: %+v", quero, a)
		}
		return a
	}

	// um turno normal não marca, e nem publica evento
	disparar(b, urls, "UserPromptSubmit", nil)
	disparar(b, urls, "PostToolUse", map[string]any{"tool_name": "Bash"})
	disparar(b, urls, "Stop", nil)
	marcado("")

	disparar(b, urls, "PreToolUse", perguntaDe("Qual cor?"))
	disparar(b, urls, "PermissionRequest", perguntaDe("Qual cor?"))
	marcado("Qual cor?")
	if ev := evento("espera"); ev.Agente != r.Agente || ev.WS != r.WS {
		t.Fatalf("evento: %+v", ev)
	}
	deve(t, orq, "c-status", nil, "esperando o dono: O1 há ")

	disparar(b, urls, "Interrupt", nil)
	// cada jeito de deixar de esperar
	for _, fim := range []string{"PostToolUse", "PostToolUseFailure", "PostToolBatch", "Stop", "StopFailure", "Interrupt",
		"SessionEnd", "SessionStart"} {
		disparar(b, urls, "PermissionRequest", perguntaDe("Qual cor?"))
		marcado("Qual cor?")
		corpo := perguntaDe("Qual cor?")
		corpo["source"] = "clear"
		disparar(b, urls, fim, corpo)
		if a := b.agente(r.WS, r.Agente); a.Esperando {
			t.Fatalf("%s não limpou: %+v", fim, a)
		}
	}
	// e o que não prova que fechou
	disparar(b, urls, "PermissionRequest", perguntaDe("Qual cor?"))
	for _, ev := range []string{"UserPromptSubmit", "PostToolUse", "ElicitationResult", "SubagentStop"} {
		disparar(b, urls, ev, map[string]any{"prompt": "mensagem que entrou na fila", "tool_name": "Bash"})
		marcado("Qual cor?")
	}
	disparar(b, urls, "Interrupt", nil)

	// o que o dono lê em cada tipo de diálogo
	for quero, h := range map[string]struct {
		ev    string
		corpo map[string]any
	}{
		"(1 de 2) A?":                        {"PermissionRequest", map[string]any{"tool_name": "AskUserQuestion", "tool_input": map[string]any{"questions": []any{map[string]any{"question": "A?"}, map[string]any{"question": "B?"}}}}},
		"aprovar o plano: # Plano\n\n1. ler": {"PermissionRequest", map[string]any{"tool_name": "ExitPlanMode", "tool_input": map[string]any{"plan": "# Plano\n\n1. ler\n"}}},
		"permissão para Bash: echo oi":       {"PermissionRequest", map[string]any{"tool_name": "Bash", "tool_input": map[string]any{"command": "echo oi"}}},
		"permissão para mcp__x__y":           {"PermissionRequest", map[string]any{"tool_name": "mcp__x__y", "tool_input": map[string]any{"command": 3}}},
		"Qual o nome?":                       {"Elicitation", map[string]any{"message": "Qual o nome?"}},
	} {
		disparar(b, urls, h.ev, h.corpo)
		marcado(quero)
		disparar(b, urls, "Stop", nil)
	}

	// o subagente segue depois do Stop do principal: um não limpa o diálogo do outro
	disparar(b, urls, "PermissionRequest", perguntaDe("do principal"))
	disparar(b, urls, "PostToolUse", map[string]any{"agent_id": "sub", "tool_name": "Bash"})
	disparar(b, urls, "SubagentStop", map[string]any{"agent_id": "sub"})
	marcado("do principal")
	disparar(b, urls, "Stop", nil)
	sub := perguntaDe("do subagente")
	sub["agent_id"] = "sub"
	disparar(b, urls, "PermissionRequest", sub)
	disparar(b, urls, "Stop", nil)
	disparar(b, urls, "PostToolUse", map[string]any{"tool_name": "Bash"})
	disparar(b, urls, "UserPromptSubmit", nil) // o aviso de outra tarefa de fundo chega por aqui
	marcado("do subagente")
	disparar(b, urls, "SubagentStop", map[string]any{"agent_id": "sub"})
	marcado("")

	// pergunta longa chega inteira, com as linhas dela
	longa := strings.Repeat("ç🎨", 249) + "\r\n" + strings.Repeat("a", 501)
	disparar(b, urls, "PermissionRequest", perguntaDe(longa))
	marcado(strings.ReplaceAll(longa, "\r\n", "\n"))
	deve(t, orq, "c-status", nil, "ç🎨ç…") // no c-status vai curta

	// texto desmedido: cortado por letra, sem partir caractere
	disparar(b, urls, "Interrupt", nil)
	disparar(b, urls, "PermissionRequest", perguntaDe(strings.Repeat("ç🎨", maxPergunta)))
	if p := b.agente(r.WS, r.Agente).Pergunta; utf8.RuneCountInString(p) != maxPergunta || !utf8.ValidString(p) || strings.ContainsRune(p, utf8.RuneError) || !strings.HasSuffix(p, "…") {
		t.Fatalf("corte: %d %q", utf8.RuneCountInString(p), p)
	}
	// a saída de ferramenta vem inteira no PostToolUse, maior que o limite das outras rotas
	fim := perguntaDe(strings.Repeat("ç🎨", maxPergunta))
	fim["tool_response"] = strings.Repeat("x", 3<<20)
	disparar(b, urls, "PostToolUse", fim)
	marcado("")
}

// O ajudante: encerrar limpa, reabrir começa limpo, e o hook atrasado da abertura antiga não marca a nova.
func TestEsperaDoAjudante(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := b.delegar(orq, "Contar linhas")
	a1 := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, a1.ID, "aj-1", "startup")
	settings := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1", "settings.json")
	velhos := hooksDe(b, settings)
	disparar(b, velhos, "PermissionRequest", perguntaDe("Posso apagar?"))
	if a := b.agente(r.WS, a1.ID); !a.Esperando || a.AbertoEm == "" || b.agente(r.WS, r.Agente).Esperando {
		t.Fatalf("ajudante: %+v", a)
	}
	deve(t, orq, "c-status", nil, "esperando o dono: A1 (task "+id+") há ")
	deve(t, orq, "c-status", nil, "na tela dele: Posso apagar?")

	b.encerrar(r.WS, a1.ID)
	if a := b.agente(r.WS, a1.ID); a.Esperando || a.Pergunta != "" || a.EsperandoDesde != "" {
		t.Fatalf("encerrado ainda espera: %+v", a)
	}

	evento := b.app()
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": a1.ID}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	evento("abrir")
	if a := b.agente(r.WS, a1.ID); a.Esperando || a.AbertoEm != "" { // abrindo: a abertura anterior não conta
		t.Fatalf("abrindo: %+v", a)
	}
	if cod, corpo := b.ola(r.WS, a1.ID, b.processo(a1.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	novos := hooksDe(b, settings)
	if a := b.agente(r.WS, a1.ID); a.Esperando || a.AbertoEm == "" || novos["Stop"] == velhos["Stop"] {
		t.Fatalf("reaberto: %+v", a)
	}
	disparar(b, velhos, "PermissionRequest", perguntaDe("atrasada"))
	if a := b.agente(r.WS, a1.ID); a.Esperando {
		t.Fatalf("hook antigo marcou a abertura nova: %+v", a)
	}
	disparar(b, novos, "PermissionRequest", perguntaDe("nova"))
	disparar(b, velhos, "Stop", nil) // nem limpa
	if a := b.agente(r.WS, a1.ID); a.Pergunta != "nova" {
		t.Fatalf("hook antigo limpou a abertura nova: %+v", a)
	}

	// agente que o servidor não conhece: responde erro, que o Claude Code trata como não bloqueante
	if cod, _ := b.post(fmt.Sprintf("/interno/espera?ws=%s&agente=999&ab=%s", r.WS, uuid.NewString()), map[string]any{}); cod != 401 {
		t.Fatal(cod)
	}
}

// A entrega vai na árvore sem contar como lida.
func TestArvoreEntrega(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := b.delegar(orq, "Contar linhas")
	a1 := b.ate(r.WS, id, "vivo")
	if k := b.arvore(r.WS).Missoes[0].Tasks[0]; k.Resumo != "" || k.EntregueEm != "" {
		t.Fatalf("sem entrega: %+v", k)
	}
	aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a1.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "blocked", "resumo": "Qual banco?"}, "Entregue")
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	if k := b.arvore(r.WS).Missoes[0].Tasks[0]; k.Resumo != "10 linhas" || k.EntregueEm == "" {
		t.Fatalf("última entrega: %+v", k)
	}
	deve(t, orq, "c-status", nil, "entrega não lida: "+id+" nº 2")
}
