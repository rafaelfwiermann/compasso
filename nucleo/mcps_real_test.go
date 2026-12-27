package main

// Com o Claude Code de verdade, contra uma API de mentira: os MCPs negados no settings.json do ajudante não nascem, e os
// outros sim. Rode ao atualizar o Claude, uns 40 s:
//
//	$env:COMPASSO_CLAUDE_REAL='1'; go test -count=1 -v -run TestMCPsNoClaudeReal .
//
// Configuração, projeto e porta são temporários; nada sai para a conta de ninguém. Os MCPs são o próprio binário de teste.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const envMCPDeMentira = "NUCLEO_TESTE_MCP" // o nome dele; a pasta onde anota que nasceu vai no envMCPNasceu
const envMCPNasceu = "NUCLEO_TESTE_MCP_NASCEU"

// mcpDeMentira: um MCP por stdio com uma ferramenta (TestMain).
func mcpDeMentira(nome string) {
	_ = os.WriteFile(filepath.Join(os.Getenv(envMCPNasceu), nome), nil, 0o644)
	s := mcp.NewServer(&mcp.Implementation{Name: nome, Version: "1"}, nil)
	mcp.AddTool(s, &mcp.Tool{Name: "ola"}, func(context.Context, *mcp.CallToolRequest, struct{}) (*mcp.CallToolResult, any, error) {
		return &mcp.CallToolResult{}, nil, nil
	})
	_ = s.Run(context.Background(), &mcp.StdioTransport{})
}

// apiDeMentira: pede o c-my-task, depois o c-deliver, depois encerra o turno.
func apiDeMentira(w http.ResponseWriter, r *http.Request) {
	apiQuePede(w, r, func(ferramentas, feitas int, _ []byte) (string, string) {
		switch {
		case ferramentas <= 3: // os pedidos de lado, sem as ferramentas do agente
		case feitas == 0:
			return "mcp__compasso-dev__c-my-task", "{}"
		case feitas == 1:
			return "mcp__compasso-dev__c-deliver", `{"estado":"done","resumo":"entreguei sem os de fora"}`
		}
		return "", ""
	})
}

// apiQuePede responde como a API: escolher diz a ferramenta que o "modelo" chama ("" = só "ok", que encerra o turno) e os argumentos,
// sabendo quantas ferramentas vieram, quantas ele já chamou e o pedido inteiro.
func apiQuePede(w http.ResponseWriter, r *http.Request, escolher func(ferramentas, feitas int, corpo []byte) (nome, args string)) {
	corpo, _ := io.ReadAll(r.Body)
	if strings.HasSuffix(r.URL.Path, "/count_tokens") {
		fmt.Fprint(w, `{"input_tokens":100}`)
		return
	}
	var p struct {
		Model    string
		Stream   bool
		Tools    []any
		Messages json.RawMessage
	}
	if !strings.HasSuffix(r.URL.Path, "/messages") || json.Unmarshal(corpo, &p) != nil {
		http.NotFound(w, r)
		return
	}
	bloco := map[string]any{"type": "text", "text": "ok"}
	fim := "end_turn"
	pede, args := escolher(len(p.Tools), bytes.Count(p.Messages, []byte(`"type":"tool_result"`)), corpo)
	if pede != "" {
		fim, bloco = "tool_use", map[string]any{"type": "tool_use", "id": "toolu_" + strconv.FormatInt(time.Now().UnixNano(), 36), "name": pede, "input": map[string]any{}}
	}
	msg := map[string]any{"id": "msg_1", "type": "message", "role": "assistant", "model": p.Model, "content": []any{}, "stop_reason": nil,
		"stop_sequence": nil, "usage": map[string]int{"input_tokens": 10, "output_tokens": 5}}
	if !p.Stream {
		msg["content"], msg["stop_reason"] = []any{bloco}, fim
		_ = json.NewEncoder(w).Encode(msg)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	ev := func(tipo string, v map[string]any) {
		v["type"] = tipo
		b, _ := json.Marshal(v)
		fmt.Fprintf(w, "event: %s\ndata: %s\n\n", tipo, b)
	}
	ev("message_start", map[string]any{"message": msg})
	delta := map[string]any{"type": "text_delta", "text": "ok"}
	comeco := map[string]any{"type": "text", "text": ""}
	if pede != "" {
		delta, comeco = map[string]any{"type": "input_json_delta", "partial_json": args}, bloco
	}
	ev("content_block_start", map[string]any{"index": 0, "content_block": comeco})
	ev("content_block_delta", map[string]any{"index": 0, "delta": delta})
	ev("content_block_stop", map[string]any{"index": 0})
	ev("message_delta", map[string]any{"delta": map[string]any{"stop_reason": fim, "stop_sequence": nil}, "usage": map[string]int{"output_tokens": 5}})
	ev("message_stop", map[string]any{})
}

func TestMCPsNoClaudeReal(t *testing.T) {
	if os.Getenv("COMPASSO_CLAUDE_REAL") != "1" {
		t.Skip("só com COMPASSO_CLAUDE_REAL=1")
	}
	iasDaMaquina(t)
	claude, err := exec.LookPath("claude.exe")
	if err != nil {
		claude = filepath.Join(os.Getenv("APPDATA"), "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")
	}
	api := httptest.NewServer(http.HandlerFunc(apiDeMentira))
	defer api.Close()

	casa, nasceu := t.TempDir(), t.TempDir()
	cfg := filepath.Join(casa, ".claude")
	t.Setenv("USERPROFILE", casa) // sem CLAUDE_CONFIG_DIR, como os terminais
	t.Setenv("HOME", casa)
	projeto, copia := repositorio(t)
	de := func(nome string) map[string]any {
		// args diferentes: o Claude descarta o MCP de plugin com o mesmo comando de outro já configurado
		return map[string]any{"command": os.Args[0], "args": []string{nome}, "env": map[string]string{envMCPDeMentira: nome, envMCPNasceu: nasceu}}
	}
	com := func(nomes ...string) map[string]any {
		m := map[string]any{}
		for _, n := range nomes {
			m[n] = de(n)
		}
		return m
	}
	// os .mcp.json deste computador, das pastas acima da temporária: nunca são abertos por este teste
	var daMaquina []string
	for _, dir := range atePorCima(projeto)[1:] {
		var l claudeLido
		if _, err := lerDoClaude(".mcp.json", filepath.Join(dir, ".mcp.json"), &l); err != nil {
			t.Fatal(err)
		}
		for nome := range l.MCPServers {
			daMaquina = append(daMaquina, nome)
		}
	}
	porJSON(t, filepath.Join(cfg, "settings.json"), map[string]any{"skipDangerousModePermissionPrompt": true,
		"enableAllProjectMcpServers": true, "disabledMcpjsonServers": daMaquina})
	// a memória da pessoa: um programa chamado ai-memory, com outro nome na lista dela
	memoria := filepath.Join(t.TempDir(), "ai-memory.exe")
	exe, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(memoria, exe, 0o755); err != nil {
		t.Fatal(err)
	}
	daPessoa := com("t-da-pessoa")
	daPessoa["t-memoria"] = map[string]any{"command": memoria, "env": map[string]string{envMCPDeMentira: "t-memoria", envMCPNasceu: nasceu}}
	porJSON(t, filepath.Join(casa, ".claude.json"), map[string]any{"hasCompletedOnboarding": true, "mcpServers": daPessoa,
		"projects": map[string]any{filepath.ToSlash(projeto): map[string]any{"hasTrustDialogAccepted": true, "mcpServers": com("t-so-aqui")}}})

	var limpo []string
	for _, v := range os.Environ() {
		nome, _, _ := strings.Cut(strings.ToUpper(v), "=")
		if !slices.ContainsFunc([]string{"CLAUDE", "ANTHROPIC", "COMPASSO", "AI_MEMORY", "MCP_", "ENABLE_TOOL"}, func(p string) bool { return strings.HasPrefix(nome, p) }) {
			limpo = append(limpo, v)
		}
	}
	limpo = append(limpo, "ANTHROPIC_BASE_URL="+api.URL, "ANTHROPIC_AUTH_TOKEN=prova",
		"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1", "DISABLE_AUTOUPDATER=1", "DISABLE_TELEMETRY=1")
	rodar := func(pasta, entrada string, env []string, args ...string) {
		t.Helper()
		ctx, cancelar := context.WithTimeout(context.Background(), paciencia)
		defer cancelar()
		c := exec.CommandContext(ctx, claude, args...)
		c.Dir, c.Env, c.Stdin, c.WaitDelay = pasta, append(slices.Clone(limpo), env...), strings.NewReader(entrada), 5*time.Second
		if saida, err := c.CombinedOutput(); err != nil {
			t.Fatalf("claude %q: %v\n%s", args, err, saida)
		}
	}

	// o plugin, instalado pelo próprio Claude: é o formato dele que o compasso tem de saber ler
	loja := t.TempDir()
	plugin := filepath.Join(loja, "plugins", "t-ajuda")
	porJSON(t, filepath.Join(loja, ".claude-plugin", "marketplace.json"), map[string]any{"name": "t-loja", "owner": map[string]string{"name": "teste"},
		"plugins": []any{map[string]string{"name": "t-ajuda", "source": "./plugins/t-ajuda", "description": "teste"}}})
	porJSON(t, filepath.Join(plugin, ".claude-plugin", "plugin.json"), map[string]string{"name": "t-ajuda", "version": "1.0.0", "description": "teste"})
	porJSON(t, filepath.Join(plugin, ".mcp.json"), map[string]any{"mcpServers": com("t-tinta")})
	rodar(projeto, "", nil, "plugin", "marketplace", "add", loja)
	rodar(projeto, "", nil, "plugin", "install", "t-ajuda@t-loja")

	b := novaBancada(t, casa, projeto, nil)
	b.n.LerMCPs = mcpsDoClaude // os deste computador também são negados
	b.semFila()
	if cod, corpo := b.mudar(fmt.Sprintf(`{"arquivo_manda":{%q:true}}`, projeto)); cod != 200 { // senão a API de mentira é recusada
		t.Fatal(cod, corpo)
	}
	evento := b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	// daqui em diante o endereço dos agentes é o deste servidor de teste
	u, err := url.Parse(b.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	chave := b.chaveDoServidor()
	b.n.Porta, _ = strconv.Atoi(u.Port())
	escrever(t, arqChave(b.n.dados(b.n.Casa), b.n.Porta), chave)
	servidores := com("t-do-projeto")
	servidores[b.n.nomeMCP()] = entradaMCP(projeto, b.n.Porta)
	porJSON(t, filepath.Join(projeto, ".mcp.json"), map[string]any{"mcpServers": servidores})

	nasceram := func() (s []string) {
		t.Helper()
		es, err := os.ReadDir(nasceu)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range es {
			s = append(s, e.Name())
			if err := os.Remove(filepath.Join(nasceu, e.Name())); err != nil {
				t.Fatal(err)
			}
		}
		return s
	}
	// abre o comando que o app abriria, só que sem tela (-p)
	abrir := func(oque, entrada string, quero []string) Comando {
		t.Helper()
		ev := evento("abrir")
		if ev.Comando == nil {
			t.Fatal(oque, ": sem comando")
		}
		if cod, corpo := b.ola(r.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 {
			t.Fatal(cod, corpo)
		}
		rodar(ev.Comando.Cwd, entrada, ev.Comando.Env, append([]string{"-p"}, ev.Comando.Args...)...)
		if got := nasceram(); !slices.Equal(got, quero) {
			t.Errorf("%s: nasceram %q, quero %q", oque, got, quero)
		}
		return Comando{Args: ev.Comando.Args}
	}
	delegar := func(oque string, extras map[string]any, quero []string) (string, RegAgente) {
		t.Helper()
		id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": oque}, "id: "))[1]
		args := map[string]any{"id": id, "task": "# " + id, "cli": "claude", "modelo": "haiku", "effort": "low"}
		for k, v := range extras {
			args[k] = v
		}
		deve(t, orq, "c-delegate", args, "abrindo para")
		abrir(oque, "", quero)
		deve(t, orq, "c-result", map[string]any{"id": id}, "entreguei sem os de fora")
		return id, b.ate(r.WS, id, "vivo")
	}

	enxuto := []string{"t-do-projeto", "t-memoria"}
	pedido := []string{"t-da-pessoa", "t-do-projeto", "t-memoria", "t-tinta"}
	todos := []string{"t-da-pessoa", "t-do-projeto", "t-memoria", "t-so-aqui", "t-tinta"}
	delegar("de fábrica", nil, enxuto)
	_, aj := delegar("com mcps", map[string]any{"mcps": []string{"t-da-pessoa", "plugin:t-ajuda:t-tinta"}}, pedido)
	delegar("na cópia", map[string]any{"pasta": copia}, enxuto)

	// aberto de novo, na mesma conversa
	sessao, err := b.reg(r.WS).reg.UltimaSessao(aj.ID)
	if err != nil {
		t.Fatal(err)
	}
	b.sessao(r.WS, aj.ID, sessao.SessionID, "startup")
	b.encerrar(r.WS, aj.ID)
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": aj.ID}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if c := abrir("aberto de novo", "siga", pedido); !slices.Contains(c.Args, "--resume") {
		t.Error("não retomou:", c.Args)
	}

	b.n.Porta = 7778 // a chave do servidor, para mudar a configuração, é a de antes
	cod, corpo := b.mudar(`{"ajudante_mcps_enxutos":false}`)
	b.n.Porta, _ = strconv.Atoi(u.Port())
	if cod != 200 {
		t.Fatal(cod, corpo)
	}
	delegar("desligada", nil, todos)
}
