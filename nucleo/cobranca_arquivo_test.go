package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// segredo: vai em todo valor dos arquivos de teste, e não pode sair em resposta nenhuma.
const segredo = "INVENTADO-QUE-NAO-PODE-SAIR"

// pastasDeTeste grava os arquivos (chave "casa/…", "appdata/…", "programas/…", "projeto/…") em pastas temporárias, com
// espaço e acento no caminho.
func pastasDeTeste(t *testing.T, arquivos map[string]string) pastasCobranca {
	t.Helper()
	base := filepath.Join(t.TempDir(), "pasta com é")
	for nome, texto := range arquivos {
		arq := filepath.Join(base, filepath.FromSlash(nome))
		if err := os.MkdirAll(filepath.Dir(arq), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(arq, []byte(strings.ReplaceAll(texto, "§", segredo)), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	casa := filepath.Join(base, "casa")
	return pastasCobranca{casa: casa, claude: filepath.Join(casa, ".claude"), codex: filepath.Join(casa, ".codex"),
		antigravity: filepath.Join(casa, ".gemini", "antigravity-cli"), appData: filepath.Join(base, "appdata"),
		programas: filepath.Join(base, "programas"), projeto: filepath.Join(base, "projeto")}
}

// resumo: "ia de arquivo campo tipo" de cada achado, e "ia de arquivo !" de cada não lido. Nenhum valor passa.
func resumo(t *testing.T, r respostaCobranca) []string {
	t.Helper()
	b, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "INVENTADO") {
		t.Fatalf("um valor saiu na resposta: %s", b)
	}
	var out []string
	for _, a := range r.Achados {
		out = append(out, strings.Join([]string{a.IA, a.De, filepath.Base(a.Arquivo), a.Campo, a.Tipo}, " "))
	}
	for _, a := range r.NaoLidos {
		out = append(out, strings.Join([]string{a.IA, a.De, filepath.Base(a.Arquivo), "!"}, " "))
	}
	return out
}

func TestArquivosQueCobram(t *testing.T) {
	casos := []struct {
		nome     string
		arquivos map[string]string
		quer     []string
	}{
		{"sem arquivo nenhum", nil, nil},
		{"settings sem nada que cobre, vazio ou desligado", map[string]string{
			"casa/.claude/settings.json": `{"env":{"ANTHROPIC_API_KEY":"","HTTPS_PROXY":"§","ANTHROPIC_MODEL":"§","CLAUDE_CODE_USE_BEDROCK":"0",
				"NODE_EXTRA_CA_CERTS":"§","NODE_TLS_REJECT_UNAUTHORIZED":"0",
				"OPENAI_API_KEY":"§","GEMINI_API_KEY":"§"},
				"apiKeyHelper":"","forceLoginMethod":"claudeai","model":"§"}`,
			"projeto/.claude/settings.json": "  ",
		}, nil},
		{"claude da pessoa", map[string]string{
			"casa/.claude/settings.json": "\ufeff" + `{"apiKeyHelper":"echo §","env":{"ANTHROPIC_AUTH_TOKEN":"§","anthropic_base_url":"§",
				"ANTHROPIC_API_KEY":"§","ANTHROPIC_CUSTOM_HEADERS":"§","CLAUDE_CODE_USE_VERTEX":"1","CLAUDE_CODE_OAUTH_TOKEN":"§"}}`,
		}, []string{
			"claude pessoa settings.json apiKeyHelper comando",
			"claude pessoa settings.json env.ANTHROPIC_API_KEY chave",
			"claude pessoa settings.json env.ANTHROPIC_AUTH_TOKEN chave",
			"claude pessoa settings.json env.ANTHROPIC_CUSTOM_HEADERS chave",
			"claude pessoa settings.json env.CLAUDE_CODE_USE_VERTEX endereco",
			"claude pessoa settings.json env.anthropic_base_url endereco",
		}},
		{"claude do projeto e do computador", map[string]string{
			"projeto/.claude/settings.json":              `{"env":{"ANTHROPIC_BASE_URL":"§"},"forceLoginMethod":"console"}`,
			"projeto/.claude/settings.local.json":        `{"apiKeyHelper":"§","awsAuthRefresh":"§","env":{"NODE_EXTRA_CA_CERTS":"§","NODE_TLS_REJECT_UNAUTHORIZED":0}}`,
			"programas/ClaudeCode/managed-settings.json": `{"forceLoginGatewayUrl":"§","forceLoginMethod":"gateway"}`,
		}, []string{
			"claude computador managed-settings.json forceLoginGatewayUrl endereco",
			"claude computador managed-settings.json forceLoginMethod endereco",
			"claude projeto settings.json forceLoginMethod chave",
			"claude projeto settings.json env.ANTHROPIC_BASE_URL endereco",
			"claude projeto settings.local.json apiKeyHelper comando",
			"claude projeto settings.local.json awsAuthRefresh comando",
			"claude projeto settings.local.json env.NODE_EXTRA_CA_CERTS certificado",
			"claude projeto settings.local.json env.NODE_TLS_REJECT_UNAUTHORIZED certificado",
		}},
		{"perfil padrão", map[string]string{
			"appdata/Anthropic/configs/default.json": `{"authentication":{"type":"oidc_federation","x":"§"},"base_url":"§"}`,
		}, []string{"claude pessoa default.json authentication.type chave", "claude pessoa default.json base_url endereco"}},
		{"perfil escolhido pelo active_config", map[string]string{
			"appdata/Anthropic/active_config":        "outro\r\n",
			"appdata/Anthropic/configs/default.json": `{"base_url":"§"}`,
			"appdata/Anthropic/configs/outro.json":   `{"authentication":{"type":"oidc_federation"}}`,
		}, []string{"claude pessoa outro.json authentication.type chave"}},
		{"perfil de login comum, que perde para a assinatura", map[string]string{
			"appdata/Anthropic/configs/default.json": `{"authentication":{"type":"user_oauth"},"base_url":"§"}`,
		}, nil},
		{"nome de perfil que sairia da pasta", map[string]string{
			"appdata/Anthropic/active_config": `..\..\§`,
		}, []string{"claude pessoa active_config !"}},
		{"codex", map[string]string{
			"casa/.codex/.env": "# OPENAI_API_KEY=§\nexport OPENAI_API_KEY=\"§\"\r\nOPENAI_BASE_URL = §\nCODEX_API_KEY=§\nGEMINI_API_KEY=§\nOPENAI_FEDERATION_RULE_ID=\nOUTRA=§\n",
			"casa/.codex/config.toml": `model = "x"
model_provider = "§" # comentário
forced_login_method = 'api'
[model_providers."§.com ponto"]
base_url = "§"
env_key = "§"
[model_providers.b]
auth = { command = "§", args = ["§"] }
[profiles.p]
model_provider = "openai"
openai_base_url = "§"
`,
		}, []string{
			"codex pessoa .env OPENAI_API_KEY chave",
			"codex pessoa .env OPENAI_BASE_URL endereco",
			"codex pessoa config.toml model_provider endereco",
			"codex pessoa config.toml forced_login_method chave",
			"codex pessoa config.toml model_providers.base_url endereco",
			"codex pessoa config.toml model_providers.env_key chave",
			"codex pessoa config.toml model_providers.auth comando",
			"codex pessoa config.toml openai_base_url endereco",
		}},
		{"codex em tabela numa linha só", map[string]string{
			"casa/.codex/config.toml": "model_provider = \"a\"\n" + `model_providers = { a = { name = "§", base_url = "§" } }` + "\n" +
				`model_providers.b = { experimental_bearer_token = "§" }`,
		}, []string{"codex pessoa config.toml model_provider endereco", "codex pessoa config.toml model_providers.base_url endereco", "codex pessoa config.toml model_providers.experimental_bearer_token chave"}},
		{"codex com provedor descrito e não escolhido", map[string]string{
			"casa/.codex/config.toml": "[model_providers.ollama]\nbase_url = \"§\"\n",
		}, nil},
		{"codex do projeto: só o modo de entrar", map[string]string{
			"projeto/.codex/config.toml": "model_provider = \"§\"\nopenai_base_url = \"§\"\nforced_login_method = \"api\"\n",
		}, []string{"codex projeto config.toml forced_login_method chave"}},
		{"antigravity", map[string]string{
			"casa/.gemini/antigravity-cli/settings.json": `{"modelProvider":"gemini","customModelsConfig":{"a":"§"},"gcp":{"project":"§"}}`,
		}, []string{
			"antigravity pessoa settings.json modelProvider chave",
			"antigravity pessoa settings.json customModelsConfig endereco",
			"antigravity pessoa settings.json gcp endereco",
		}},
		{"estragado, com comentário e enorme", map[string]string{
			"casa/.claude/settings.json":          `{"env":{"ANTHROPIC_API_KEY":"§"`,
			"projeto/.claude/settings.json":       "// §\n{\"apiKeyHelper\":\"§\"}",
			"projeto/.claude/settings.local.json": `{"apiKeyHelper":"§"}` + strings.Repeat(" ", maxConfig),
			"casa/.codex/.env/e-uma-pasta":        "",
		}, []string{
			"claude pessoa settings.json !",
			"codex pessoa .env !",
			"claude projeto settings.json !",
			"claude projeto settings.local.json !",
		}},
	}
	for _, c := range casos {
		t.Run(c.nome, func(t *testing.T) {
			tem := resumo(t, arquivosQueCobram(pastasDeTeste(t, c.arquivos)))
			slices.Sort(tem)
			slices.Sort(c.quer)
			if !slices.Equal(tem, c.quer) {
				t.Errorf("tem:\n  %s\nquer:\n  %s", strings.Join(tem, "\n  "), strings.Join(c.quer, "\n  "))
			}
		})
	}
}

func TestCobrancaNaoRodaOApiKeyHelper(t *testing.T) {
	marca := filepath.Join(t.TempDir(), "rodou")
	cmd, _ := json.Marshal("echo x > " + marca)
	p := pastasDeTeste(t, map[string]string{"casa/.claude/settings.json": `{"apiKeyHelper":` + string(cmd) + `}`})
	arquivosQueCobram(p)
	if _, err := os.Stat(marca); err == nil {
		t.Fatal("o apiKeyHelper rodou")
	}
}

func TestCobrancaCodexHomeEProjetoNaRede(t *testing.T) {
	p := pastasDeTeste(t, map[string]string{
		"casa/.codex/.env": "OPENAI_API_KEY=§",
		"outra/.env":       "OPENAI_BASE_URL=§",
	})
	p.codex = filepath.Join(filepath.Dir(p.casa), "outra")
	p.projeto = `\\servidor-inventado\pasta`
	tem := resumo(t, arquivosQueCobram(p))
	quer := []string{"codex pessoa .env OPENAI_BASE_URL endereco", "claude projeto settings.json !",
		"claude projeto settings.local.json !", "codex projeto config.toml !"}
	if !slices.Equal(tem, quer) {
		t.Errorf("tem %q, quer %q", tem, quer)
	}
}

// A pasta da pessoa aberta como projeto: o settings.json dela não aparece duas vezes, nem como se fosse de um projeto.
func TestCobrancaNaPastaDaPessoa(t *testing.T) {
	p := pastasDeTeste(t, map[string]string{
		"casa/.claude/settings.json":       `{"env":{"ANTHROPIC_API_KEY":"§","NODE_EXTRA_CA_CERTS":"§"}}`,
		"casa/.claude/settings.local.json": `{"env":{"ANTHROPIC_BASE_URL":"§"}}`,
	})
	p.projeto = strings.ToUpper(p.casa) + `\`
	quer := []string{"claude pessoa settings.json env.ANTHROPIC_API_KEY chave", "claude projeto settings.local.json env.ANTHROPIC_BASE_URL endereco"}
	if tem := resumo(t, arquivosQueCobram(p)); !slices.Equal(tem, quer) {
		t.Errorf("tem %q, quer %q", tem, quer)
	}
}

// TestCobrancaHTTP: a rota responde as duas listas, sem valor, e recusa caminho pela metade.
func TestCobrancaHTTP(t *testing.T) {
	p := pastasDeTeste(t, map[string]string{"projeto/.claude/settings.json": `{"env":{"ANTHROPIC_API_KEY":"§"}}`})
	t.Setenv("APPDATA", p.appData)
	t.Setenv("ProgramFiles", p.programas)
	t.Setenv("CODEX_HOME", "")
	b := novaBancada(t, p.casa, p.projeto, nil) // pela rota de verdade, como a tela vai pedir
	pedir := func(projeto string) (int, string) {
		res, err := http.Get(b.srv.URL + "/api/cobranca?projeto=" + url.QueryEscape(projeto))
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		corpo, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(corpo)
	}
	cod, corpo := pedir(p.projeto)
	if cod != http.StatusOK || !strings.Contains(corpo, `"campo":"env.ANTHROPIC_API_KEY","tipo":"chave"`) ||
		!strings.Contains(corpo, `"nao_lidos":[]`) || strings.Contains(corpo, "INVENTADO") {
		t.Errorf("com projeto: %d %s", cod, corpo)
	}
	if cod, corpo = pedir(""); cod != http.StatusOK || !strings.Contains(corpo, `"achados":[]`) {
		t.Errorf("sem projeto: %d %s", cod, corpo)
	}
	if cod, _ = pedir(`pela\metade`); cod != http.StatusBadRequest {
		t.Errorf("caminho relativo: %d", cod)
	}
}
