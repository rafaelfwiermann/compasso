package main

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

// O ajudante leva as chaves que encolhem a abertura, sem perder nenhum hook; o orquestrador leva só os hooks, o MCP aprovado, a assinatura e a trava:
// sem subagente nem workflow, que o ajudante (só o subagente) continua tendo.
func TestEnxugarSoNoAjudante(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	e, err := b.n.espaco(b.projeto)
	if err != nil {
		t.Fatal(err)
	}
	settings := func(papel string) map[string]json.RawMessage {
		j, err := json.Marshal(b.n.settings(e, RegAgente{ID: r.Agente, Papel: papel}, false))
		if err != nil {
			t.Fatal(err)
		}
		var m map[string]json.RawMessage
		if err := json.Unmarshal(j, &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
	chaves := func(m map[string]json.RawMessage) (s []string) {
		for k := range m {
			s = append(s, k)
		}
		slices.Sort(s)
		return s
	}
	orq, aj := settings("orquestrador"), settings("ajudante")
	delete(orq, "statusLine") // só num computador com Git Bash (linha_test.go)
	if x := chaves(orq); !slices.Equal(x, []string{"apiKeyHelper", "autoContinueAtUsageLimit", "customHeadersHelper", "disableWorkflows",
		"enabledMcpjsonServers", "env", "forceLoginMethod", "hooks", "permissions"}) {
		t.Fatal("orquestrador:", x)
	}
	if w, p := string(orq["disableWorkflows"]), string(orq["permissions"]); w != "true" || p != `{"deny":["Agent"]}` {
		t.Error("a trava do orquestrador:", w, p)
	}
	for k, v := range map[string]string{"autoMemoryEnabled": "false", "enableArtifact": "false", "disableClaudeAiConnectors": "true",
		"disableWorkflows": "true", "permissions": `{"deny":["ScheduleWakeup","ReportFindings","ListAgents"]}`} {
		if string(aj[k]) != v {
			t.Errorf("%s = %s, quero %s", k, aj[k], v)
		}
	}
	for _, m := range []map[string]json.RawMessage{orq, aj} {
		if x, quer := string(m["enabledMcpjsonServers"]), `["`+b.n.nomeMCP()+`"]`; x != quer {
			t.Errorf("enabledMcpjsonServers = %s, quero %s", x, quer)
		}
	}
	var skills map[string]string
	if err := json.Unmarshal(aj["skillOverrides"], &skills); err != nil || len(skills) != 17 || skills["loop"] != "off" || skills["anthropic-skills:skill-creator"] != "off" {
		t.Fatal("skillOverrides:", skills, err)
	}
	var hooks map[string]json.RawMessage
	if err := json.Unmarshal(aj["hooks"], &hooks); err != nil {
		t.Fatal(err)
	}
	for _, ev := range []string{"SessionStart", "SessionEnd", "PreToolUse", "PermissionRequest", "PostToolUse", "UserPromptSubmit", "Stop", "Interrupt"} {
		if !strings.Contains(string(hooks[ev]), "/interno/") {
			t.Error("o ajudante perdeu o hook", ev)
		}
	}
}

// Desligada, o ajudante abre como o Claude da pessoa, e a delegação ainda soma as skills e os MCPs às listas, vazias.
func TestEnxugarDesligado(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	e := regOk(b.n.espaco(b.projeto))(t)
	regOk(b.n.mudarConfig(map[string]json.RawMessage{"ajudante_enxuto": json.RawMessage("false")}))(t)
	s := b.n.settings(e, RegAgente{ID: r.Agente, Papel: "ajudante"}, false)
	for _, k := range []string{"autoMemoryEnabled", "enableArtifact", "disableClaudeAiConnectors", "disableWorkflows"} {
		if _, tem := s[k]; tem {
			t.Errorf("%s continuou no settings", k)
		}
	}
	j, err := json.Marshal([]any{s["permissions"], s["skillOverrides"]})
	if err != nil || string(j) != `[{"deny":[]},{}]` {
		t.Error("as listas:", string(j), err)
	}
}
