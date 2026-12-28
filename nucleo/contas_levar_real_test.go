package main

// Com o Claude Code de verdade, contra uma API de mentira: a conta que recebeu o que a pessoa configurou usa tudo, e o MCP que ela
// desligou nem nasce. Rode ao atualizar o Claude, menos de 1 min:
//
//	$env:COMPASSO_CLAUDE_REAL='1'; go test -count=1 -v -run TestContaLevadaNoClaudeReal .
//
// Pastas, nomes e login são inventados e temporários; nada sai para a conta de ninguém.

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestContaLevadaNoClaudeReal(t *testing.T) {
	if os.Getenv("COMPASSO_CLAUDE_REAL") != "1" {
		t.Skip("só com COMPASSO_CLAUDE_REAL=1")
	}
	iasDaMaquina(t)
	claude := acharClaudeUso()
	if claude == "" {
		t.Fatal("não achei o claude.exe")
	}
	var trava sync.Mutex
	var pedidos strings.Builder
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		corpo, _ := io.ReadAll(r.Body)
		trava.Lock()
		pedidos.Write(corpo)
		trava.Unlock()
		r.Body = io.NopCloser(bytes.NewReader(corpo))
		apiQuePede(w, r, func(int, int, []byte) (string, string) { return "", "" })
	}))
	defer api.Close()

	casa, projeto, nasceu := filepath.Join(t.TempDir(), pastaComNomes), t.TempDir(), t.TempDir()
	de := filepath.Join(casa, ".claude")
	mcp := func(nome string) map[string]any {
		return map[string]any{"command": os.Args[0], "args": []string{nome}, "env": map[string]string{envMCPDeMentira: nome, envMCPNasceu: nasceu}}
	}
	escrever(t, filepath.Join(de, "CLAUDE.md"), "MARCA-instrucoes\n")
	escrever(t, filepath.Join(de, "rules", "r.md"), "MARCA-regra\n")
	escrever(t, filepath.Join(de, "skills", "t-ata", "SKILL.md"), "---\nname: t-ata\ndescription: MARCA-skill\n---\nx\n")
	escrever(t, filepath.Join(de, "commands", "t-comando.md"), "---\ndescription: MARCA-comando\n---\nx\n")
	escrever(t, filepath.Join(de, "agents", "t-revisor.md"), "---\nname: t-revisor\ndescription: MARCA-agente\n---\nx\n")
	porJSON(t, filepath.Join(de, "settings.json"), map[string]any{"disabledMcpjsonServers": mcpsDaMaquina(t, projeto),
		"deniedMcpServers": []any{map[string]string{"serverName": "t-negado"}}})
	porJSON(t, filepath.Join(casa, ".claude.json"), map[string]any{"mcpServers": map[string]any{"t-notas": mcp("t-notas"), "t-negado": mcp("t-negado"), "t-desligado": mcp("t-desligado")},
		"projects": map[string]any{filepath.ToSlash(projeto): map[string]any{"disabledMcpServers": []string{"t-desligado"}}}})

	b := novaBancada(t, casa, projeto, nil)
	id, para := novaConta(b, usoClaude)
	b.levar(map[string]any{"conta": id, "fazer": true})
	ctx, cancelar := context.WithTimeout(t.Context(), time.Minute)
	defer cancelar()
	c := exec.CommandContext(ctx, claude, "-p", "oi", "--model", "opus")
	c.Dir, c.WaitDelay = projeto, 5*time.Second
	c.Env = append(envLeitura(os.Environ()), "USERPROFILE="+casa, "HOME="+casa, "CLAUDE_CONFIG_DIR="+para, "ANTHROPIC_BASE_URL="+api.URL, "ANTHROPIC_AUTH_TOKEN=prova",
		"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1", "DISABLE_AUTOUPDATER=1", "DISABLE_TELEMETRY=1")
	if saida, err := c.CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, saida)
	}
	trava.Lock()
	defer trava.Unlock()
	for _, m := range []string{"MARCA-instrucoes", "MARCA-regra", "MARCA-skill", "MARCA-comando", "MARCA-agente"} {
		if !strings.Contains(pedidos.String(), m) {
			t.Error("não chegou ao Claude:", m)
		}
	}
	var nomes []string
	for _, x := range regOk(os.ReadDir(nasceu))(t) {
		nomes = append(nomes, x.Name())
	}
	if !slices.Equal(nomes, []string{"t-notas"}) {
		t.Error("MCPs que nasceram:", nomes)
	}
}
