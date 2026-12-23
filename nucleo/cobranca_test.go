package main

// A assinatura valendo por cima dos arquivos (soAssinatura): o que vai no --settings, a escolha do dono por projeto e o que
// o c-delegate conta. O efeito no Claude Code de verdade foi conferido à mão, com API de mentira.

import (
	"encoding/json"
	"fmt"
	"maps"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// Um null faria o Claude pular o arquivo inteiro, e o que a leitura dos arquivos aponta tem de estar na lista.
func TestSoAssinatura(t *testing.T) {
	var s struct {
		Env map[string]*string
	}
	var campos map[string]any
	for _, v := range []any{&s, &campos} {
		if err := json.Unmarshal([]byte(soAssinatura), v); err != nil {
			t.Fatal(err)
		}
	}
	for nome, v := range s.Env {
		if _, paga := variavelPaga(nome, "ANTHROPIC_", "CLAUDE_CODE_"); v == nil || (*v != "") != (nome == "ANTHROPIC_PROFILE") || !paga {
			t.Errorf("env.%s: valor errado, ou a leitura dos arquivos não o conhece", nome)
		}
	}
	for _, nome := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS", "CLAUDE_CODE_OAUTH_TOKEN",
		"CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_ANTHROPIC_AWS",
		"CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD", "CLAUDE_CODE_USE_GATEWAY", "CLAUDE_CODE_USE_MANTLE"} {
		if s.Env[nome] == nil {
			t.Error("falta env." + nome)
		}
	}
	if campos["apiKeyHelper"] != "" || campos["customHeadersHelper"] != "" || campos["forceLoginMethod"] != "claudeai" {
		t.Error(campos)
	}
	if i := slices.Index(argsUsoClaude, "--settings"); i < 0 || argsUsoClaude[i+1] != soAssinatura {
		t.Error("a leitura de limites não força a assinatura:", argsUsoClaude)
	}
}

// Os campos somam ao que o agente já levava, sem mudar o resto; com a escolha do dono, ele leva só o de antes.
func TestSettingsForcaAAssinatura(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	e, err := b.n.espaco(b.projeto)
	if err != nil {
		t.Fatal(err)
	}
	escolher := func(liga bool) {
		t.Helper()
		// a pasta como a tela pode mandar: outras maiúsculas e barra no fim
		pasta, _ := json.Marshal(strings.ToUpper(b.projeto) + `\`)
		if cod, corpo := b.mudar(fmt.Sprintf(`{"arquivo_manda":{%s:%t}}`, pasta, liga)); cod != 200 {
			t.Fatal(cod, corpo)
		}
	}
	forcados := map[string]any{}
	forcarAssinatura(forcados)
	for _, papel := range []string{"orquestrador", "ajudante"} {
		// a marca da abertura, na URL dos hooks, é da hora: pelo texto, sem ela
		ler := func() (m map[string]any) {
			s := b.n.settings(e, RegAgente{ID: r.Agente, Papel: papel}, false)
			delete(s, "hooks")
			j, _ := json.Marshal(s)
			_ = json.Unmarshal(j, &m)
			return m
		}
		escolher(false)
		com := ler()
		escolher(true)
		sem := ler()
		for nome := range forcados {
			if _, tem := sem[nome]; tem {
				t.Errorf("%s: com a escolha do dono ainda leva %s", papel, nome)
			}
		}
		maps.Copy(sem, forcados)
		if !reflect.DeepEqual(com, sem) {
			t.Errorf("%s:\n%v\nquero\n%v", papel, com, sem)
		}
	}
}

// O c-delegate diz em que arquivo do projeto ignorou, sem o valor; sem achado, ou com a escolha do dono, não diz nada.
func TestDelegarDizOQueIgnorou(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	_, orq := b.orq(pedidoOrq{Terminal: "wt"})
	delegar := func() string {
		t.Helper()
		id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Olhar"}, "id: "))[1]
		txt := deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo para")
		_, linha, _ := strings.Cut(txt, "\n")
		return linha
	}
	// o da pessoa também é ignorado, mas a linha é só do projeto
	escreverArq(t, filepath.Join(b.n.Casa, ".claude", "settings.json"), `{"apiKeyHelper":"`+segredo+`"}`)
	if linha := delegar(); linha != "" {
		t.Fatalf("sem achado: %q", linha)
	}
	do := func(nome string) string { return filepath.Join(b.projeto, ".claude", nome) }
	escreverArq(t, do("settings.json"), `{"apiKeyHelper":"`+segredo+`","env":{"ANTHROPIC_BASE_URL":"`+segredo+`"}}`)
	const quer = `O ajudante abre pela assinatura do dono: a chave, o endereço ou o comando de acesso em .claude\settings.json%s do projeto foi ignorado.`
	if linha := delegar(); linha != fmt.Sprintf(quer, "") {
		t.Fatalf("um arquivo: %q", linha)
	}
	escreverArq(t, do("settings.local.json"), `{"env":{"CLAUDE_CODE_USE_GATEWAY":"1"}}`)
	if linha := delegar(); linha != fmt.Sprintf(quer, ` e .claude\settings.local.json`) {
		t.Fatalf("os dois: %q", linha)
	}
	pasta, _ := json.Marshal(b.projeto)
	b.mudar(fmt.Sprintf(`{"arquivo_manda":{%s:true}}`, pasta))
	if linha := delegar(); linha != "" {
		t.Fatalf("com a escolha do dono: %q", linha)
	}
}

// Cada projeto muda só o seu, e o que não serve não é gravado.
func TestConfigArquivoManda(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	for _, passo := range []struct{ corpo, quer string }{
		{`{"arquivo_manda":{"C:\\Um\\":true}}`, `map[c:\um:true]`},
		{`{"arquivo_manda":{"c:/dois":true}}`, `map[c:\dois:true c:\um:true]`},
		{`{"arquivo_manda":{"C:\\UM":false}}`, `map[c:\dois:true]`},
		{`{"limite_avisar":true}`, `map[c:\dois:true]`},
		{`{"arquivo_manda":{"c:\\dois":false}}`, `map[]`},
	} {
		if cod, corpo := b.mudar(passo.corpo); cod != 200 || fmt.Sprint(b.n.config().ArquivoManda) != passo.quer {
			t.Fatal(passo, cod, corpo)
		}
	}
	antes := conteudo(t, b.n.arqConfig())
	for _, ruim := range []string{`null`, `true`, `["C:\\um"]`, `{"um":true}`, `{"":true}`, `{"C:\\um":null}`, `{"C:\\um":"true"}`} {
		if cod, corpo := b.mudar(`{"arquivo_manda":` + ruim + `}`); cod != 400 || !strings.HasPrefix(corpo, "arquivo_manda: esperava") {
			t.Fatal(ruim, cod, corpo)
		}
	}
	if conteudo(t, b.n.arqConfig()) != antes {
		t.Fatal("o pedido recusado gravou")
	}
	// estragado no arquivo: nenhum projeto, e gravar um conserta
	escreverArq(t, b.n.arqConfig(), `{"arquivo_manda":{"C:\\um":1}}`)
	if b.n.arquivoManda(`C:\um`) {
		t.Fatal("o valor estragado valeu")
	}
	if cod, corpo := b.mudar(`{"arquivo_manda":{"C:\\tres":true}}`); cod != 200 || !b.n.arquivoManda(`C:\tres`) || b.n.arquivoManda(`C:\um`) {
		t.Fatal(cod, corpo)
	}
}
