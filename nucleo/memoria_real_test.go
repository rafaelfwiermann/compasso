package main

// Roteiro com o ai-memory de verdade (nucleo\bin\memoria, trazido pelo memoria.ps1). Fora do go test comum; roda também os
// de cópia, restaurar e apagar (memoria_dados_test.go), uns 80 s ao todo:
//
//	$env:COMPASSO_MEMORIA_REAL='1'; go test -count=1 -v -run TestMemoriaReal .
//
// Pastas, perfil e porta são temporários; o ai-memory da pessoa não é tocado.

import (
	"bytes"
	"context"
	"encoding/json"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestMemoriaReal(t *testing.T) {
	if os.Getenv("COMPASSO_MEMORIA_REAL") != "1" {
		t.Skip("só com COMPASSO_MEMORIA_REAL=1")
	}
	ctx, cancelar := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancelar()
	home, _, _ := perfilFalso(t)
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	t.Setenv("AI_MEMORY_DATA_DIR", filepath.Join(home, "da pessoa"))
	t.Setenv("AI_MEMORY_SERVER_URL", "http://127.0.0.1:1")
	n := NovoNucleo()
	n.Casa = home
	var err error
	if n.Exe, err = filepath.Abs(filepath.Join("bin", "nucleo.exe")); err != nil {
		t.Fatal(err)
	}
	m := n.novaMemoria()
	m.porta = portaLivre(t)
	quedas := make(chan any, 10)
	m.evento = func(ev map[string]any) {
		t.Log(ev)
		if ev["acao"] == "caiu" {
			quedas <- ev
		}
	}
	defer m.Parar(false)

	// as pastas têm o mesmo nome, com espaço e acento; os projetos são novos. O último é o que está em uso
	slugs := []string{"loja-antiga", "loja-nova", "loja-em-uso"}
	pastas, casas := map[string]string{}, map[string]string{}
	for _, s := range slugs {
		pastas[s] = filepath.Join(home, s, "Aplicação da loja")
		if err := os.MkdirAll(pastas[s], 0o755); err != nil {
			t.Fatal(err)
		}
		t0 := time.Now()
		casa, e := m.Preparar(ctx, "", pastas[s], s)
		if e.Modo != "nossa" {
			t.Fatal(s, e)
		}
		casas[s] = casa
		t.Log("preparar", s, time.Since(t0).Round(time.Millisecond))
	}

	// rodarComo: um comando do programa como o agente do projeto o abriria
	var extra []string // variáveis a mais
	rodarComo := func(s, entrada string, args ...string) (string, error) {
		var saida bytes.Buffer
		c := m.comando(ctx, pastas[s], &saida, args...)
		c.Env = append(c.Env, "AI_MEMORY_HOME="+casas[s])
		c.Env = append(c.Env, extra...)
		c.Stdin = strings.NewReader(entrada)
		err := c.Run()
		return saida.String(), err
	}
	// escreverPagina: a primeira coisa que um agente novo faz é consultar; depois escreve
	escreverPagina := func(s, pagina, corpo string) {
		t.Helper()
		p := m.Ponte("orquestrador")
		c := m.comando(ctx, pastas[s], nil)
		c.Args, c.Stdout, c.Stderr = p, nil, nil
		c.Env = append(c.Env, "AI_MEMORY_HOME="+casas[s], "CLAUDE_CODE_SESSION_ID="+uuid.NewString())
		ses, err := mcp.NewClient(&mcp.Implementation{Name: "teste", Version: "1"}, nil).Connect(ctx, &mcp.CommandTransport{Command: c}, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ses.Close()
		for _, x := range []mcp.CallToolParams{
			{Name: "memory_query", Arguments: map[string]any{"query": "zebra"}},
			{Name: "memory_write_page", Arguments: map[string]any{"path": pagina, "body": corpo}},
		} {
			r, err := ses.CallTool(ctx, &x)
			if err != nil || r.IsError {
				t.Errorf("%s: %s: %v %+v", s, x.Name, err, r)
				continue
			}
			if b, _ := json.Marshal(r.Content); x.Name == "memory_query" && bytes.Contains(b, []byte("decisions/")) {
				t.Errorf("%s: a consulta trouxe página de outro projeto", s)
			}
		}
	}
	esta := func(s, pagina string) bool {
		_, err := rodarComo(s, "", "read-page", "--workspace", "default", "--project", s, "--path", pagina)
		return err == nil
	}

	// a primeira consulta e a primeira escrita dos dois novos, com outro projeto em uso, sem e com a sessão dele capturada
	escreverPagina(slugs[2], "decisions/uso.md", "# zebra em uso")
	cwd, _ := json.Marshal(pastas[slugs[2]])
	extra = []string{"AI_MEMORY_CAPTURE_OWNER=compasso"}
	for i, pagina := range []string{"decisions/a.md", "decisions/b.md"} {
		if s, err := rodarComo(slugs[2], `{"session_id":"`+uuid.NewString()+`","cwd":`+string(cwd)+`,"source":"startup"}`, "hook", "--event", "session-start", "--agent", "claude-code"); err != nil {
			t.Fatal(err, s)
		}
		extra = nil
		escreverPagina(slugs[i], pagina, "# Nota\na senha do banco é Pagina5521verde")
		for j, s := range slugs {
			if esta(s, pagina) != (i == j) {
				t.Errorf("%s em %s: quero %v", pagina, s, i == j)
			}
		}
	}

	// senhas nos pedidos do dono
	segredos := []string{"Pagina5521verde", "Tucano4471azul", "Jabuti9921x", "Abacate77", "Cotia3310", "Subagente8812", "Cortado8813", "Colega8814"}
	inteiras := []string{"trocar a senha do usuário na tela de login", "trocar a senha e o email do cadastro"}
	sessao := uuid.NewString()
	for _, p := range append([]string{"a senha do banco é Tucano4471azul", `{"senha": "Jabuti9921x"}`, "senha: Abacate77", "a senha e Cotia3310",
		// a resposta de um subagente, que o Claude Code entrega como pedido; a segunda, cortada no meio
		"<task-notification>\n<task-id>a1</task-id>\n<result>Subagente8812\nfim</result>\n</task-notification>",
		"<task-notification>\n<task-id>a2</task-id>\n<result>Cortado8813", "<agent-message from=\"x\">\nColega8814\n</agent-message>"}, inteiras...) {
		b, _ := json.Marshal(map[string]string{"session_id": sessao, "cwd": pastas[slugs[0]], "hook_event_name": "UserPromptSubmit", "prompt": p})
		if s, err := rodarComo(slugs[0], string(b), "hook", "--event", "user-prompt-submit", "--agent", "claude-code"); err != nil {
			t.Fatal(err, s)
		}
	}
	if s, err := rodarComo(slugs[0], `{"session_id":"`+sessao+`","hook_event_name":"Stop"}`, "hook", "--event", "stop", "--agent", "claude-code"); err != nil {
		t.Fatal(err, s)
	}
	achar := func(texto string) (onde []string) {
		_ = filepath.WalkDir(m.dados, func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				if b, err := os.ReadFile(p); err == nil && bytes.Contains(b, []byte(texto)) {
					onde = append(onde, d.Name())
				}
			}
			return nil
		})
		return onde
	}
	naoGravou := func(quando string) {
		t.Helper()
		for _, s := range segredos {
			if onde := achar(s); onde != nil {
				t.Errorf("%s: senha %s gravada em %v", quando, s, onde)
			}
		}
	}
	ate(t, "gravar os pedidos", func() bool { return strings.Contains(strings.Join(achar(inteiras[1]), " "), "memory.sqlite") })
	for _, p := range inteiras {
		t.Logf("%q em %v", p, achar(p))
		if achar(p) == nil {
			t.Errorf("o filtro estragou %q", p)
		}
	}
	naoGravou("aberta")

	// cai de verdade e volta sozinha, com o que foi gravado
	porta := m.vista.Load().porta
	pid := func() int {
		var a memoriaAberta
		if err := lerJSON(m.arqAberta(), &a); err != nil {
			t.Fatal(err)
		}
		return a.PID
	}
	velho := pid()
	if p, err := os.FindProcess(velho); err != nil || p.Kill() != nil {
		t.Fatal("não derrubei", velho, err)
	}
	<-quedas
	t0 := time.Now()
	ate(t, "reabrir", func() bool { return m.Estado("", pastas[slugs[0]]).Modo == "nossa" })
	t.Log("voltou em", time.Since(t0).Round(time.Millisecond))
	if !esta(slugs[0], "decisions/a.md") || m.vista.Load().porta != porta {
		t.Fatal("voltou sem a página ou em outra porta")
	}

	novo := pid()
	m.Parar(false)
	if inicioProc(novo) != 0 || inicioProc(velho) != 0 {
		t.Fatal("sobrou processo")
	}
	ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(porta))
	if err != nil {
		t.Fatal("a porta ficou presa:", err)
	}
	ln.Close()
	naoGravou("fechada")
	token, err := os.ReadFile(filepath.Join(m.dados, "auth-tokens", "default"))
	if err != nil {
		t.Fatal(err)
	}
	t.Log("o token está em", achar(strings.TrimSpace(string(token))))
	if saida, _ := os.ReadFile(m.arqSaida()); bytes.Contains(saida, bytes.TrimSpace(token)) {
		t.Error("token na saída")
	}
	_ = filepath.WalkDir(home, func(p string, d fs.DirEntry, _ error) error {
		if d.IsDir() && (p == n.dados(home) || p == pastas[slugs[0]] || p == pastas[slugs[1]]) {
			return fs.SkipDir
		}
		if !d.IsDir() {
			t.Log("no perfil, fora da pasta da memória:", p)
		}
		return nil
	})
}

// Ao trocar a versão do programa (atualizar-memoria.mjs): os ajudantes abrem em bypass, onde o que não está em lista
// nenhuma roda sem perguntar. Ferramenta ou skill nova, ou que sumiu, reprova até alguém decidir em memoria_ligar.go.
func TestMemoriaRealNovidades(t *testing.T) {
	if os.Getenv("COMPASSO_MEMORIA_REAL") != "1" {
		t.Skip("só com COMPASSO_MEMORIA_REAL=1")
	}
	ctx, cancelar := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancelar()
	home, _, _ := perfilFalso(t)
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	n := NovoNucleo()
	n.Casa = home
	var err error
	if n.Exe, err = filepath.Abs(filepath.Join("bin", "nucleo.exe")); err != nil {
		t.Fatal(err)
	}
	m := n.novaMemoria()
	m.porta = portaLivre(t)
	m.evento = func(ev map[string]any) { t.Log(ev) }
	defer m.Parar(false)
	casa, e := m.Preparar(ctx, "", home, "novidades")
	if e.Modo != "nossa" {
		t.Fatal(e)
	}

	// oferecidas: as ferramentas que o agente do papel enxerga, sem o "memory_"
	oferecidas := func(papel string) []string {
		t.Helper()
		c := m.comando(ctx, casa, nil)
		c.Args, c.Stdout, c.Stderr = m.Ponte(papel), nil, nil
		c.Env = append(c.Env, "AI_MEMORY_HOME="+casa)
		ses, err := mcp.NewClient(&mcp.Implementation{Name: "teste", Version: "1"}, nil).Connect(ctx, &mcp.CommandTransport{Command: c}, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ses.Close()
		var nomes []string
		for f, err := range ses.Tools(ctx, nil) {
			if err != nil {
				t.Fatal(err)
			}
			nomes = append(nomes, strings.TrimPrefix(f.Name, "memory_"))
		}
		return nomes
	}
	conferir := func(oque string, tem, decididas, precisa []string) {
		t.Helper()
		for _, x := range tem {
			if !slices.Contains(decididas, x) {
				t.Errorf("%s: %q é nova: libere ou negue em memoria_ligar.go", oque, x)
			}
		}
		for _, x := range precisa {
			if !slices.Contains(tem, x) {
				t.Errorf("%s: %q sumiu do programa e o compasso ainda a libera", oque, x)
			}
		}
	}
	negaOrquestrador := []string{"install_self_routing"}
	conferir("ferramenta do orquestrador", oferecidas("orquestrador"), slices.Concat(usaMemoria, negaOrquestrador), usaMemoria)
	// as duas listas de leitura do perfil core ficam sem regra: não gastam nem mudam nada
	conferir("ferramenta do ajudante", oferecidas("ajudante"), slices.Concat(leMemoria, negaAjudante, []string{"handoff_list", "message_list"}), leMemoria)

	pasta := filepath.Join(home, "skills")
	if err := m.rodar(ctx, m.dados, "install-skills", "--target-dir", pasta); err != nil {
		t.Fatal(err)
	}
	es, err := os.ReadDir(pasta)
	if err != nil {
		t.Fatal(err)
	}
	var skills []string
	for _, s := range es {
		skills = append(skills, s.Name())
	}
	conferir("skill", skills, slices.Concat(skillsMemoria["orquestrador"], []string{"ai-memory-routing-install"}), skillsMemoria["orquestrador"])
}
