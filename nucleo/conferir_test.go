package main

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

// Registros na forma que o Claude Code 2.1.356 grava, com a hora como segundos do minuto.
func TestLerFim(t *testing.T) {
	hora := func(s string) string { return "2026-12-22T10:00:" + s + "Z" }
	em := func(s string) time.Time { x, _ := time.Parse(time.RFC3339, hora(s)); return x }
	assist := func(s, msg string, bloco map[string]any) string {
		return reg("assistant", map[string]any{"timestamp": hora(s), "message": map[string]any{"id": msg, "content": []any{bloco}}})
	}
	uso := func(s, msg, id string) string {
		return assist(s, msg, map[string]any{"type": "tool_use", "id": id, "name": "Bash", "input": map[string]any{}})
	}
	texto := func(s, msg string) string { return assist(s, msg, map[string]any{"type": "text", "text": "ok"}) }
	fim := func(s, id string) string {
		return reg("user", map[string]any{"timestamp": hora(s), "message": map[string]any{"content": []any{map[string]any{"type": "tool_result", "tool_use_id": id}}}})
	}
	comecou := func(s, id string) string {
		return reg("call-started", map[string]any{"timestamp": hora(s), "toolUseId": id, "name": "Bash", "input": map[string]any{"a": 1}})
	}
	sistema := func(s, sub string) string {
		return reg("system", map[string]any{"timestamp": hora(s), "subtype": sub})
	}
	dono := reg("user", map[string]any{"timestamp": hora("01"), "promptSource": "typed", "origin": map[string]any{"kind": "human"}, "message": map[string]any{"content": "oi"}})
	copia := `{"type":"api-request-blob","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"b"}]}}`

	for nome, c := range map[string]struct {
		linhas   []string
		usos     string // id, F = tem fim, C = começou
		resposta string
		ocupado  bool
	}{
		"nada":                 {nil, "", "", false},
		"só a mensagem":        {[]string{dono}, "", "", true},
		"acabou":               {[]string{dono, texto("02", "m1"), sistema("03", "stop_hook_summary"), sistema("03", "turn_duration")}, "", "02", false},
		"duas abertas":         {[]string{dono, texto("02", "m1"), uso("03", "m1", "a"), uso("04", "m1", "b"), copia}, "a b", "02", true},
		"uma acabou":           {[]string{dono, uso("03", "m1", "a"), uso("04", "m1", "b"), fim("05", "a")}, "aF b", "03", true},
		"só a última resposta": {[]string{dono, uso("02", "m1", "a"), fim("03", "a"), uso("04", "m2", "b")}, "b", "04", true},
		// o call-started não passa pela mesma fila dos outros e pode sair antes do pedido dele
		"começou fora de ordem": {[]string{dono, comecou("03", "a"), uso("02", "m1", "a")}, "aC", "02", true},
		"interrompida": {[]string{dono, uso("02", "m1", "a"), fim("03", "a"),
			reg("user", map[string]any{"timestamp": hora("03"), "message": map[string]any{"content": "[Request interrupted by user]"}})}, "aF", "02", false},
		"comando local depois": {[]string{dono, texto("02", "m1"), regUser("", "<command-name>/model</command-name>")}, "", "02", false},
		"linha quebrada":       {[]string{dono, uso("02", "m1", "a"), `{"type":"assist`}, "a", "02", true},
	} {
		txt := strings.Join(append(c.linhas, ""), "\n")
		f, err := lerFim(strings.NewReader(txt), int64(len(txt)), false)
		var usos []string
		for _, u := range f.usos {
			s := u.id
			if !u.fim.IsZero() {
				s += "F"
			}
			if !u.comecou.IsZero() {
				s += "C"
			}
			usos = append(usos, s)
		}
		resposta := time.Time{}
		if c.resposta != "" {
			resposta = em(c.resposta)
		}
		if err != nil || strings.Join(usos, " ") != c.usos || !f.resposta.Equal(resposta) || f.ocupado != c.ocupado {
			t.Errorf("%s: %q %+v %v", nome, usos, f, err)
		}
	}
	// a conversa do subagente é outra, no arquivo dele
	txt := uso("02", "m1", "a") + "\n"
	if f, err := lerFim(strings.NewReader(txt), int64(len(txt)), true); err != nil || f.usos != nil {
		t.Fatalf("%+v %v", f, err)
	}
}

// O que a transcrição prova sobre um diálogo que não trouxe o id.
func TestFimFechou(t *testing.T) {
	t0 := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	s := func(n int) time.Time { return t0.Add(time.Duration(n) * time.Second) }
	u := func(nome string, em, fim int) usoConversa {
		x := usoConversa{id: nome, nome: nome, em: s(em)}
		if fim > 0 {
			x.fim = s(fim)
		}
		return x
	}
	d := dialogoAberto{ferramenta: "Read", desde: s(10)}
	for nome, c := range map[string]struct {
		f     fimConversa
		quero bool
	}{
		"aberto":                  {fimConversa{resposta: s(8), usos: []usoConversa{u("Read", 9, 0)}}, false},
		"outra ferramenta acabou": {fimConversa{resposta: s(8), usos: []usoConversa{u("Read", 9, 0), u("Grep", 9, 12)}}, false},
		"todas acabaram":          {fimConversa{resposta: s(8), usos: []usoConversa{u("Read", 9, 12), u("Grep", 9, 11)}}, true},
		"a transcrição ainda não tem o pedido":   {fimConversa{resposta: s(3), usos: []usoConversa{u("Read", 3, 4)}}, false},
		"o modelo já respondeu outra vez":        {fimConversa{resposta: s(12)}, true},
		"a mesma ferramenta começou antes dele":  {fimConversa{resposta: s(8), usos: []usoConversa{{id: "x", nome: "Read", comecou: s(9)}}}, false},
		"a mesma ferramenta começou depois dele": {fimConversa{resposta: s(8), usos: []usoConversa{{id: "x", nome: "Read", comecou: s(11)}}}, true},
	} {
		if deu := c.f.fechou(d); deu != c.quero {
			t.Errorf("%s: %t", nome, deu)
		}
	}
}

// O PreToolUse da pergunta pode chegar antes do pedido de outro: a vez na tela é a do PermissionRequest.
func TestOrdemDosDialogos(t *testing.T) {
	var ds dialogosAbertos
	passo := func(ev, quem, id, ferramenta, quero string) {
		t.Helper()
		h := sinalHook{Evento: ev, Subagente: quem, ID: id, Ferramenta: ferramenta}
		ds = ds.sinal(h, h.dialogo(time.Now()))
		var deu []string
		for _, d := range ds {
			deu = append(deu, d.quem+d.ferramenta+d.id)
		}
		if !reflect.DeepEqual(strings.Join(deu, " "), quero) {
			t.Fatalf("%s: %q, quero %q", ev, deu, quero)
		}
	}
	passo("PreToolUse", "", "1", "AskUserQuestion", "AskUserQuestion1")
	passo("PermissionRequest", "s", "", "Bash", "AskUserQuestion1 sBash")
	passo("PermissionRequest", "", "", "AskUserQuestion", "sBash AskUserQuestion1")
	passo("PermissionRequest", "s", "", "Bash", "sBash AskUserQuestion1 sBash") // outro pedido igual é outro diálogo
	passo("Elicitation", "", "", "", "sBash AskUserQuestion1 sBash ")
	passo("PostToolUse", "s", "7", "Bash", "AskUserQuestion1 sBash ")
	passo("ElicitationResult", "", "", "", "AskUserQuestion1 sBash")
	passo("PostToolUse", "", "9", "Bash", "AskUserQuestion1 sBash") // o do principal não é o do subagente
	passo("SubagentStop", "", "", "", "AskUserQuestion1 sBash")
	passo("Stop", "", "", "", "sBash") // o hook não disse o que segue rodando
	passo("SessionStart", "", "", "", "sBash")
	passo("PostToolBatch", "s", "", "", "")
}
