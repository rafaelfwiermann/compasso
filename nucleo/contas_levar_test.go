package main

// O que vai para uma conta nova e o que nunca vai, com pastas de mentira; e que o levado vale nos agentes abertos nela.

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// naoVai marca, nas pastas de mentira, tudo o que não pode aparecer em lugar nenhum da conta nova.
const naoVai = "NAO-VAI"

// fotografar: o conteúdo de tudo o que há numa pasta, sem entrar em junções.
func fotografar(t *testing.T, pastas ...string) map[string]string {
	t.Helper()
	m := map[string]string{}
	for _, p := range pastas {
		if err := filepath.WalkDir(p, func(arq string, d fs.DirEntry, err error) error {
			if err == nil && d.Type().IsRegular() {
				m[arq] = lerArq(t, arq)
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
	return m
}

func (b *bancada) levar(corpo map[string]any) levados {
	b.t.Helper()
	cod, x := b.conta("levar", corpo)
	var v levados
	if err := json.Unmarshal([]byte(x), &v); cod != 200 || err != nil {
		b.t.Fatal(cod, x)
	}
	b.semSegredoEm("resposta", x)
	return v
}

func (b *bancada) semSegredoEm(onde, s string) {
	b.t.Helper()
	for _, x := range []string{naoVai, segredoMCP, usoEmail} {
		if strings.Contains(s, x) {
			b.t.Errorf("%s: saiu %q em %s", onde, x, s)
		}
	}
}

func (v levados) item(t *testing.T, nome string) itemLevado {
	t.Helper()
	i := slices.IndexFunc(v.Itens, func(x itemLevado) bool { return x.Nome == nome })
	if i < 0 {
		t.Fatalf("não veio %q: %+v", nome, v)
	}
	return v.Itens[i]
}

func (v levados) quer(t *testing.T, estados string) {
	t.Helper()
	var s []string
	for _, x := range v.Itens {
		if x.Estado != fica {
			s = append(s, x.Nome+"="+x.Estado)
		}
	}
	if got := strings.Join(s, " "); got != estados {
		t.Fatalf("veio  %s\nquero %s\n%+v", got, estados, v.Itens)
	}
}

func deForaDe(it itemLevado) (campos []string) {
	for _, x := range it.Fora {
		campos = append(campos, x.Campo)
	}
	return campos
}

// claudeDaPessoa: um de cada coisa, com login, chave e cobrança por uso.
func claudeDaPessoa(t *testing.T, casa string) (de string) {
	t.Helper()
	de = filepath.Join(casa, ".claude")
	escrever(t, filepath.Join(de, "CLAUDE.md"), "Fale português.\n")
	escrever(t, filepath.Join(de, ".credentials.json"), naoVai)
	escrever(t, filepath.Join(de, "projects", "p", "conversa.jsonl"), naoVai)
	escrever(t, filepath.Join(de, "keybindings.json"), "{}")
	porSkill(t, casa, "t-ata")
	escrever(t, filepath.Join(de, "agents", "t-revisor.md"), "---\nname: t-revisor\ndescription: prova\n---\nx\n")
	escrever(t, filepath.Join(de, "rules", "r.md"), "regra")
	escrever(t, filepath.Join(de, "commands", "c.md"), "comando")
	porJSON(t, filepath.Join(de, "settings.json"), map[string]any{
		"theme": "dark", "model": "opus", "hooks": map[string]any{}, "campoNovo": naoVai, "apiKeyHelper": naoVai, "awsAuthRefresh": naoVai,
		"forceLoginMethod": "console", "forceLoginOrgUUID": naoVai, "modelOverrides": map[string]string{"opus": naoVai}, "otelHeadersHelper": naoVai,
		"availableModels": []string{"opus", "arn:aws:" + naoVai}, "deniedMcpServers": []any{map[string]string{"serverName": "t-negado"}},
		"permissions": map[string]any{"deny": []string{"mcp__t-outro"}},
		"env": map[string]any{"HTTPS_PROXY": "http://proxy", "NODE_EXTRA_CA_CERTS": "ca.pem", "ANTHROPIC_MODEL": "sonnet", "anthropic_api_key": naoVai,
			"ANTHROPIC_BASE_URL": naoVai, "CLAUDE_CODE_USE_BEDROCK": naoVai, "CLAUDE_CONFIG_DIR": naoVai, "MINHA_CHAVE": naoVai,
			"ANTHROPIC_DEFAULT_OPUS_MODEL": "arn:" + naoVai}})
	estranho := umMCP()
	estranho["campoNovo"] = naoVai
	servidores := mcpsJSON("t-notas", "t-negado")["mcpServers"].(map[string]any)
	servidores["t-estranho"] = estranho
	porJSON(t, filepath.Join(casa, ".claude.json"), map[string]any{"mcpServers": servidores, "oauthAccount": map[string]string{"emailAddress": usoEmail, "x": naoVai},
		"customApiKeyResponses": naoVai, "projects": map[string]any{
			"C:/loja": map[string]any{"disabledMcpServers": []string{"t-notas"}, "history": []string{naoVai}, "mcpServers": map[string]any{"so-aqui": map[string]any{"command": naoVai}}},
			"C:/site": map[string]any{"disabledMcpServers": []string{}, "lastSessionId": naoVai}}})
	return de
}

func novaConta(b *bancada, ia string) (id, pasta string) {
	b.t.Helper()
	v := b.mudaConta("adicionar", map[string]any{"ia": ia, "nome": "Pessoal"})
	id = v.Contas[ia][0].ID
	return id, b.n.pastaDaConta(ia, id)
}

const (
	tudoDoClaude  = "CLAUDE.md=%[1]s settings.json=%[1]s .claude.json=%[1]s rules=%[1]s skills=%[1]s agents=%[1]s commands=%[1]s"
	pastaComNomes = "João da Silva"
)

func TestLevarOClaude(t *testing.T) {
	casa := filepath.Join(t.TempDir(), pastaComNomes)
	de := claudeDaPessoa(t, casa)
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, para := novaConta(b, usoClaude)
	antes := fotografar(t, de)
	antes[filepath.Join(casa, ".claude.json")] = lerArq(t, filepath.Join(casa, ".claude.json"))

	v := b.levar(map[string]any{"conta": id})
	v.quer(t, fmt.Sprintf(tudoDoClaude, levaria))
	if x := regOk(os.ReadDir(para))(t); len(x) != 0 {
		t.Fatal("só olhar gravou", x)
	}
	v = b.levar(map[string]any{"conta": id, "fazer": true})
	v.quer(t, fmt.Sprintf(tudoDoClaude, levado))
	ajustes := v.item(t, "settings.json")
	if got, quer := strings.Join(deForaDe(ajustes), " "), "apiKeyHelper availableModels awsAuthRefresh campoNovo env.ANTHROPIC_BASE_URL env.ANTHROPIC_DEFAULT_OPUS_MODEL "+
		"env.CLAUDE_CODE_USE_BEDROCK env.CLAUDE_CONFIG_DIR env.MINHA_CHAVE env.anthropic_api_key forceLoginMethod forceLoginOrgUUID modelOverrides otelHeadersHelper"; got != quer {
		t.Errorf("de fora: %s", got)
	}
	if x := v.item(t, ".claude.json"); !slices.Equal(x.Leva, []string{"t-negado", "t-notas", "MCPs desligados por projeto"}) ||
		!slices.Equal(deForaDe(x), []string{"mcpServers.t-estranho", "projects", "o resto do arquivo"}) {
		t.Errorf("%+v", x)
	}
	if x := v.item(t, "keybindings.json"); x.Estado != fica || x.Motivo == "" {
		t.Errorf("%+v", x)
	}

	// o que chegou: nada de login nem de cobrança, e o segredo do MCP só no arquivo dos MCPs
	for arq, texto := range fotografar(t, para) {
		if strings.Contains(texto, naoVai) || strings.Contains(texto, usoEmail) || strings.Contains(texto, segredoMCP) && filepath.Base(arq) != ".claude.json" {
			t.Error("chegou o que não devia em", arq, texto)
		}
	}
	var s struct {
		Theme, Model string
		Env          map[string]string
	}
	if err := lerJSON(filepath.Join(para, "settings.json"), &s); err != nil || s.Theme != "dark" || s.Model != "opus" || len(s.Env) != 3 {
		t.Fatal(s, err)
	}
	var j struct {
		MCPServers map[string]map[string]any
		Projects   map[string]map[string]any
	}
	if err := lerJSON(filepath.Join(para, ".claude.json"), &j); err != nil || len(j.MCPServers) != 2 || fmt.Sprint(j.Projects) != "map[C:/loja:map[disabledMcpServers:[t-notas]]]" {
		t.Fatal(j, err)
	}
	if x := lerArq(t, filepath.Join(para, "CLAUDE.md")); x != "@~/.claude/CLAUDE.md\n" {
		t.Fatal(x)
	}
	if x := lerArq(t, filepath.Join(para, "skills", "t-ata", "SKILL.md")); !strings.Contains(x, "t-ata") {
		t.Fatal(x)
	}
	for arq, texto := range antes {
		if lerArq(t, arq) != texto {
			t.Error("o original mudou:", arq)
		}
	}
	b.semSegredoEm("log", logDe(t, b.n.Casa))

	// de novo, nada muda
	foto := fotografar(t, para)
	b.levar(map[string]any{"conta": id, "fazer": true}).quer(t, fmt.Sprintf(tudoDoClaude, jaIgual))
	if x := fotografar(t, para); fmt.Sprint(x) != fmt.Sprint(foto) {
		t.Fatal("a segunda vez mudou a conta")
	}

	// a pessoa entrou e mexeu na conta: o login e os MCPs que ela pôs ficam, e nada dela é trocado sem pedir
	regOk(0, mexerNoJSON(filepath.Join(para, ".claude.json"), func(m map[string]any) {
		m["oauthAccount"] = "da conta nova"
		m["mcpServers"].(map[string]any)["so-dela"] = umMCP()
		delete(m["mcpServers"].(map[string]any), "t-notas")
	}))(t)
	escrever(t, filepath.Join(para, "settings.json"), `{"theme":"light","deniedMcpServers":[{"serverName":"t-negado"}],"permissions":{"deny":["mcp__t-outro"]}}`)
	v = b.levar(map[string]any{"conta": id, "fazer": true})
	v.quer(t, "CLAUDE.md=igual settings.json=diferente .claude.json=levado rules=igual skills=igual agents=igual commands=igual")
	if x := lerArq(t, filepath.Join(para, ".claude.json")); !strings.Contains(x, "so-dela") || !strings.Contains(x, "t-notas") || !strings.Contains(x, "da conta nova") {
		t.Fatal(x)
	}
	if x := lerArq(t, filepath.Join(para, "settings.json")); !strings.Contains(x, "light") {
		t.Fatal(x)
	}
	b.levar(map[string]any{"conta": id, "fazer": true, "trocar": []string{"settings.json"}})
	if x, velho := lerArq(t, filepath.Join(para, "settings.json")), lerArq(t, filepath.Join(para, "settings-1.json")); !strings.Contains(x, "dark") || !strings.Contains(velho, "light") {
		t.Fatal(x, velho)
	}
}

// logDe junta o que o servidor registrou.
func logDe(t *testing.T, casa string) string {
	t.Helper()
	var s strings.Builder
	_ = filepath.WalkDir(casa, func(arq string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() && strings.HasSuffix(arq, ".jsonl") && !strings.Contains(arq, `\projects\`) {
			s.WriteString(lerArq(t, arq))
		}
		return nil
	})
	if !strings.Contains(s.String(), `"levar"`) {
		t.Fatal("o log não diz que levou")
	}
	return s.String()
}

func mexerNoJSON(arq string, f func(map[string]any)) error {
	var m map[string]any
	if err := lerJSON(arq, &m); err != nil {
		return err
	}
	f(m)
	return gravarJSON(arq, m)
}

// O MCP que a pessoa negou no settings.json não pode chegar ligado porque só o outro arquivo foi.
func TestLevarNaoReligaMCPNegado(t *testing.T) {
	for nome, prepara := range map[string]func(de, para string){
		"settings.json estragado": func(de, _ string) { escrever(t, filepath.Join(de, "settings.json"), "{"+naoVai) },
		"o da conta não nega":     func(_, para string) { escrever(t, filepath.Join(para, "settings.json"), `{"theme":"light"}`) },
		"o da conta não pergunta": func(de, para string) {
			escrever(t, filepath.Join(de, "settings.json"), `{"permissions":{"ask":["mcp__t-notas__apagar"]}}`)
			escrever(t, filepath.Join(para, "settings.json"), `{"theme":"light"}`)
		},
		"o da conta nega um, e não a ferramenta": func(_, para string) {
			escrever(t, filepath.Join(para, "settings.json"), `{"deniedMcpServers":[{"serverName":"t-negado"}]}`)
		},
	} {
		t.Run(nome, func(t *testing.T) {
			casa := t.TempDir()
			de := claudeDaPessoa(t, casa)
			b := novaBancada(t, casa, t.TempDir(), nil)
			id, para := novaConta(b, usoClaude)
			prepara(de, para)
			for _, fazer := range []bool{false, true} {
				x := b.levar(map[string]any{"conta": id, "fazer": fazer}).item(t, ".claude.json")
				if x.Estado != naoDa || !strings.Contains(x.Motivo, "settings.json") || existe(filepath.Join(para, ".claude.json")) {
					t.Fatalf("%+v", x)
				}
			}
		})
	}
	for conta, quer := range map[string]bool{`{"permissions":{"ask":["mcp__a"]}}`: true, `{"permissions":{"deny":["mcp__a"]}}`: true, `{"permissions":{"allow":["mcp__a"]}}`: false} {
		if negacoesEm([]byte(`{"permissions":{"ask":["mcp__a","Bash(rm *)"]}}`), []byte(conta)) != quer {
			t.Error("pergunta de MCP com a conta em", conta)
		}
	}
	// religado num projeto da conta nova, continua ligado: a pessoa mudou de ideia lá
	orig := []byte(`{"projects":{"C:/loja":{"disabledMcpServers":["a","b"]}}}`)
	if a, err := levarMCPs(orig, []byte(`{"projects":{"C:/loja":{"disabledMcpServers":["a"]}}}`)); err != nil || a.igual || a.soma {
		t.Fatalf("%+v %v", a, err)
	}
}

func TestLevarOCodex(t *testing.T) {
	casa, de := t.TempDir(), filepath.Join(t.TempDir(), "cx")
	t.Setenv("CODEX_HOME", de) // fora da pasta da pessoa, e é a do programa
	escrever(t, filepath.Join(de, "AGENTS.md"), "Fale português.\r\n")
	escrever(t, filepath.Join(de, "auth.json"), naoVai)
	escrever(t, filepath.Join(de, ".env"), naoVai)
	escrever(t, filepath.Join(de, "sessions", "s.jsonl"), naoVai)
	escrever(t, filepath.Join(de, "skills", "s", "SKILL.md"), "x")
	escrever(t, filepath.Join(de, "rules", "default.rules"), "x")
	escrever(t, filepath.Join(de, "config.toml"), "forced_login_method = \"api\" # "+naoVai+"\nmodel = \"gpt-5\"\n\n[mcp_servers.t-notas]\ncommand = \""+segredoMCP+"\"\nenabled = false\n")
	antes := fotografar(t, de)
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, para := novaConta(b, usoCodex)
	b.levar(map[string]any{"conta": id}).quer(t, "AGENTS.md=levaria config.toml=levaria skills=levaria")
	v := b.levar(map[string]any{"conta": id, "fazer": true})
	v.quer(t, "AGENTS.md=levado config.toml=levado skills=levado")
	if x := v.item(t, "config.toml"); !slices.Equal(x.Leva, []string{"model", "mcp_servers.t-notas"}) || !slices.Equal(deForaDe(x), []string{"forced_login_method"}) {
		t.Fatalf("%+v", x)
	}
	if x := v.item(t, "rules"); x.Estado != fica {
		t.Fatalf("%+v", x)
	}
	b.levar(map[string]any{"conta": id, "fazer": true}).quer(t, "AGENTS.md=igual config.toml=igual skills=igual")
	foto := fotografar(t, para)
	if foto[filepath.Join(para, "AGENTS.md")] != "Fale português.\r\n" || len(foto) != 2 || strings.Contains(fmt.Sprint(foto), naoVai) ||
		foto[filepath.Join(para, "config.toml")] != "model = \"gpt-5\"\n\n[mcp_servers.t-notas]\ncommand = \""+segredoMCP+"\"\nenabled = false\n" {
		t.Fatal(foto)
	}
	if fmt.Sprint(fotografar(t, de)) != fmt.Sprint(antes) {
		t.Fatal("o original mudou")
	}
	b.semSegredoEm("log", logDe(t, casa))

	// o compasso aberto de dentro de um terminal da conta: a "do programa" seria ela mesma
	t.Setenv("CODEX_HOME", para)
	if cod, x := b.conta("levar", map[string]any{"conta": id, "fazer": true}); cod != 409 || !strings.Contains(x, "não há de onde levar") {
		t.Fatal(cod, x)
	}
}

// proibicoesCodex: no formato da documentação do Codex, com nomes de pasta, arquivo e site que parecem de chave.
const proibicoesCodex = `default_permissions = "trabalho"

[permissions.trabalho]
extends = ":workspace"

[permissions.trabalho.filesystem]
"~/.ssh" = "deny"
"~/secrets" = "deny"
"~/Documents/passwords.kdbx" = "deny"

[permissions.trabalho.filesystem.":workspace_roots"]
"." = "write"
"**/*secret*" = "deny"

[permissions.trabalho.network.domains]
"passwords.example.com" = "deny"
`

// O que não vai e protegia: o motivo diz o que deixa de valer.
func TestLevarTomlDizOQueDeixaDeProteger(t *testing.T) {
	a := regOk(levarToml([]byte("apps._default.enabled = false\nshell_environment_policy = { exclude = [\"*K*\"], set = { K = \"v\" } }\nprofile = \"p\"\n"+
		"[plugins.\"x@y\"]\nenabled = false\n[profiles.p]\nsandbox_mode = \"read-only\"\nmodel_provider = \"z\"\n"), nil))(t)
	motivos := map[string]string{}
	for _, x := range a.fora {
		motivos[x.Campo] = x.Motivo
	}
	for campo, quer := range map[string]string{"apps": "volta ligado", "plugins": "volta ligado", "shell_environment_policy": "proíbe ou esconde também não foi", "profile": "o que ele proíbe também não foi"} {
		if !strings.Contains(motivos[campo], quer) {
			t.Errorf("%s: %q", campo, motivos[campo])
		}
	}
	casa := t.TempDir()
	t.Setenv("CODEX_HOME", "")
	escrever(t, filepath.Join(casa, ".codex", "config.toml"), proibicoesCodex)
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, para := novaConta(b, usoCodex)
	escrever(t, filepath.Join(para, "config.toml"), "model = \"m\"\n")
	if x := b.levar(map[string]any{"conta": id, "fazer": true}).item(t, "config.toml"); x.Estado != diferente || !strings.Contains(x.Motivo, "proíbe no seu (permissions) também não foi") {
		t.Fatalf("%+v", x)
	}
}

func TestLevarToml(t *testing.T) {
	for nome, c := range map[string]struct{ veio, vai, fora string }{
		"tabela inteira de fora": {"[model_providers.x]\nbase_url = \"u\"\nname = \"n\"\n[tui]\ntheme = \"a\"", "[tui]\ntheme = \"a\"\n", "model_providers"},
		"nome entre aspas e com pontos": {"\"openai_base_url\" = \"u\"\nmodel_providers.x.env_key = \"K\"\n'chatgpt_base_url' = 'u'\npersonality = \"a\"",
			"personality = \"a\"\n", "openai_base_url model_providers chatgpt_base_url"},
		"com provedor, o modelo é dele": {"model_provider = \"azure\"\nmodel = \"m\"\nmodel_reasoning_effort = \"low\"", "model_reasoning_effort = \"low\"\n", "model_provider model"},
		"o provedor de sempre":          {"model_provider = \"openai\"\nmodel = \"m\"", "model = \"m\"\n", "model_provider"},
		"dentro de chaves": {"shell_environment_policy = { inherit = \"all\", set = { K = \"v\" } }\nfeatures = { a = true }",
			"features = { a = true }\n", "shell_environment_policy.set shell_environment_policy"},
		"proibições com nome de chave": {proibicoesCodex, proibicoesCodex, ""},
		"proibições numa linha só":     {"permissions.p.filesystem = { \"~/secrets\" = \"deny\" }", "permissions.p.filesystem = { \"~/secrets\" = \"deny\" }\n", ""},
		"proibições dentro do perfil":  {"[profiles.p.permissions.x.filesystem]\n\"~/secrets\" = \"deny\"", "[profiles.p.permissions.x.filesystem]\n\"~/secrets\" = \"deny\"\n", ""},
		"a parte que não vai":          {"[shell_environment_policy]\ninherit = \"all\"\n[shell_environment_policy.set]\nK = \"v\"", "[shell_environment_policy]\ninherit = \"all\"\n", "shell_environment_policy.set"},
		"texto de várias linhas não é tabela": {"developer_instructions = \"\"\"\n[model_providers]\n# fica \\\"\"\" aqui\n\"\"\"\"\nmodel = \"m\"",
			"developer_instructions = \"\"\"\n[model_providers]\n# fica \\\"\"\" aqui\n\"\"\"\"\nmodel = \"m\"\n", ""},
		"comentário não vai":  {"# chave: K\nmodel = \"m#1\" # K\nnotify = [\n  'a', # K\n  \"b\",\n]", "model = \"m#1\"\nnotify = [\n  'a', \n  \"b\",\n]\n", ""},
		"pasta com barra":     {"[projects.\"C:\\\\meu token\\\\x\"]\ntrust_level = \"trusted\"", "[projects.\"C:\\\\meu token\\\\x\"]\ntrust_level = \"trusted\"\n", ""},
		"MCP que não se sabe": {"[mcp_servers.a]\ncommand = \"x\"\nnovo = 1\n[mcp_servers.a.env]\nK = \"v\"\n[mcp_servers.b]\nurl = \"u\"", "[mcp_servers.b]\nurl = \"u\"\n", "mcp_servers.a"},
		"perfil de provedor":  {"profile = \"p\"\n[profiles.p]\nmodel = \"m\"\nmodel_provider = \"x\"\n[profiles.q]\nmodel = \"m\"", "[profiles.q]\nmodel = \"m\"\n", "profile profiles.p"},
		"perfil que vai":      {"profile = \"q\"\n[profiles.q]\nmodel = \"m\"", "profile = \"q\"\n\n[profiles.q]\nmodel = \"m\"\n", ""},
		"chave escondida":     {"[tui]\na = 1\n[tui.x]\napi_key = \"k\"\nb = 2", "[tui]\na = 1\n\n[tui.x]\nb = 2\n", "tui"},
		"campo novo":          {"campo_novo = 1\nsqlite_home = \"x\"", "", "campo_novo sqlite_home"},
		"lista de tabelas":    {"[[skills.config]]\npath = \"p\"\nenabled = false", "[[skills.config]]\npath = \"p\"\nenabled = false\n", ""},
		"vazio":               {"", "", ""},
	} {
		a, err := levarToml([]byte(c.veio), nil)
		if got := strings.Join(deForaDe(itemLevado{Fora: a.fora}), " "); err != nil || a.texto != c.vai || got != c.fora {
			t.Errorf("%s: %v\n%q\nde fora %q", nome, err, a.texto, got)
		}
		if a.texto != "" {
			if b, err := levarToml([]byte(a.texto), []byte(a.texto)); err != nil || !b.igual {
				t.Errorf("%s: de novo mudou: %q %v", nome, b.texto, err)
			}
		}
		if crlf, err := levarToml([]byte(strings.ReplaceAll(c.veio, "\n", "\r\n")), nil); err != nil || strings.ReplaceAll(crlf.texto, "\r", "") != c.vai {
			t.Errorf("%s com CRLF: %q %v", nome, crlf.texto, err)
		}
	}
	for _, ruim := range []string{"a", "a = ", "= 1", "a = \"x", "a = [1", "a = 1]", "[a", "[a]]", "[[a]", "a = { b = 1", "a = { b }", "a = '''x", "a.\"b = 1", "[a] b = 1"} {
		if a, err := levarToml([]byte(ruim), nil); err == nil || a.texto != "" {
			t.Errorf("%q passou: %q", ruim, a.texto)
		}
	}
}

// As listas do que vai não podem ter nada que o compasso já trata como cobrança.
func TestListasDoQueVaiNaoTemCobranca(t *testing.T) {
	for _, nome := range envClaude {
		if reCobranca.MatchString(nome) || reNuvem.MatchString(nome) || nome == "CLAUDE_CONFIG_DIR" {
			t.Error("env", nome)
		}
	}
	for _, c := range claudeCampos {
		if slices.Contains(camposClaude, c.nome) {
			t.Error(c.nome)
		}
	}
	for c := range chavesDoToml {
		if campo, _, _ := strings.Cut(c, "."); slices.Contains(camposCodex, campo) {
			t.Error(campo)
		}
	}
}

// Um arquivo preso não fica pela metade, não segura os outros e não deixa sobra.
func TestLevarComArquivoPreso(t *testing.T) {
	casa := t.TempDir()
	claudeDaPessoa(t, casa)
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, para := novaConta(b, usoClaude)
	arq := filepath.Join(para, "CLAUDE.md")
	escrever(t, arq, "da conta")
	nome := regOk(windows.UTF16PtrFromString(arq))(t)
	h := regOk(windows.CreateFile(nome, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, 0, 0))(t) // lê, mas não troca
	corpo := map[string]any{"conta": id, "fazer": true, "trocar": []string{"CLAUDE.md"}}
	v := b.levar(corpo)
	_ = windows.CloseHandle(h)
	if x := v.item(t, "CLAUDE.md"); x.Estado != naoDa || !strings.Contains(x.Motivo, "aberto em outro programa") || lerArq(t, arq) != "da conta" {
		t.Fatalf("%+v", x)
	}
	if v.item(t, "settings.json").Estado != levado || v.item(t, "skills").Estado != levado {
		t.Fatalf("%+v", v)
	}
	if sobra, _ := filepath.Glob(filepath.Join(para, "*.tmp")); sobra != nil {
		t.Fatal(sobra)
	}
	if x := porQueNaoDeu(&os.PathError{Err: windows.ERROR_DISK_FULL}); x != "o disco está cheio" {
		t.Fatal(x)
	}
	if v = b.levar(corpo); v.item(t, "CLAUDE.md").Estado != levado {
		t.Fatalf("%+v", v)
	}
}

// O Claude aberto na conta grava o .claude.json enquanto o servidor espera a vez de trocá-lo: vale o dele.
func TestLevarNaoApagaOQueOClaudeGravou(t *testing.T) {
	casa := t.TempDir()
	claudeDaPessoa(t, casa)
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, para := novaConta(b, usoClaude)
	arq := filepath.Join(para, ".claude.json")
	escrever(t, arq, `{"oauthAccount":"velho"}`)
	f := regOk(os.OpenFile(arq, os.O_RDWR, 0))(t) // aberto assim, dá para ler e não para trocar
	veio := make(chan levados, 1)
	go func() { v, _ := b.n.levarParaConta(id, true, nil); veio <- v }()
	for fim := time.Now().Add(paciencia); ; time.Sleep(time.Millisecond) {
		if existe(filepath.Join(para, "settings.json")) { // antes: o temporário visto depois dele é o do .claude.json, já lido
			if s, _ := filepath.Glob(filepath.Join(para, "*.tmp")); len(s) > 0 {
				break
			}
		}
		if time.Now().After(fim) {
			t.Fatal("não tentou trocar")
		}
	}
	regOk(f.WriteAt([]byte(`{"oauthAccount":"novo!"}`), 0))(t)
	x := (<-veio).item(t, ".claude.json") // preso até aqui: nenhuma troca cabe entre a gravação e a conferência seguinte
	regOk(0, f.Close())(t)
	if x.Estado != naoDa || !strings.Contains(x.Motivo, "mudou neste instante") || lerArq(t, arq) != `{"oauthAccount":"novo!"}` {
		t.Fatalf("%+v %s", x, lerArq(t, arq))
	}
	b.levar(map[string]any{"conta": id, "fazer": true})
	if x := lerArq(t, arq); !strings.Contains(x, "novo!") || !strings.Contains(x, "t-notas") {
		t.Fatal(x)
	}
	if sobra, _ := filepath.Glob(filepath.Join(para, "*.tmp")); sobra != nil {
		t.Fatal(sobra)
	}
}

// A pasta da conta que leva para a do programa: trocar gravaria por cima do original.
func TestLevarRecusaContaQueLevaParaFora(t *testing.T) {
	casa := t.TempDir()
	de := claudeDaPessoa(t, casa)
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, para := novaConta(b, usoClaude)
	antes := fotografar(t, de)
	regOk(0, os.Remove(para))(t)
	regOk(0, criarJuncao(para, de))(t)
	for _, fazer := range []bool{false, true} {
		b.naoMudaConta("levar", map[string]any{"conta": id, "fazer": fazer, "trocar": []string{"CLAUDE.md", "settings.json"}}, "leva para outro lugar")
	}
	if fmt.Sprint(fotografar(t, de)) != fmt.Sprint(antes) {
		t.Fatal("o original mudou")
	}
}

// A senha que a pessoa escreveu num campo que vai: a resposta diz o campo, sem o valor. O nome de MCP com e-mail não sai.
func TestLevarMarcaOQuePodeTerSenha(t *testing.T) {
	casa := t.TempDir()
	t.Setenv("CODEX_HOME", "")
	porJSON(t, filepath.Join(casa, ".claude", "settings.json"), map[string]any{
		"theme": "dark", "fileSuggestion": map[string]any{}, "statusLine": map[string]any{"type": "command", "command": "linha --key " + naoVai},
		"hooks":                  map[string]any{"Stop": []any{map[string]any{"hooks": []any{map[string]any{"type": "http", "url": "https://x", "headers": map[string]string{"A": naoVai}}}}}},
		"pluginConfigs":          map[string]any{"p@l": map[string]any{"options": map[string]string{"apiKey": naoVai}}},
		"extraKnownMarketplaces": map[string]any{"l": map[string]any{"source": map[string]any{"source": "git", "url": "https://eu:" + naoVai + "@x/y.git"}}},
		"env":                    map[string]string{"HTTPS_PROXY": "http://eu:" + naoVai + "@proxy", "HTTP_PROXY": "http://proxy"}})
	porJSON(t, filepath.Join(casa, ".claude.json"), map[string]any{"mcpServers": map[string]any{"correio " + usoEmail: umMCP(), "t-notas": umMCP()}})
	escrever(t, filepath.Join(casa, ".codex", "config.toml"), "model = \"m\"\nnotify = [\"x\", \""+naoVai+"\"]\n[permissions.p.network]\nproxy_url = \"http://eu:"+naoVai+"@p\"\n[mcp_servers.t-notas]\ncommand = \"x\"\n")
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, _ := novaConta(b, usoClaude)
	v := b.levar(map[string]any{"conta": id, "fazer": true}) // o levar confere que valor e e-mail não saem
	const semNome = "um campo que parece ter senha ou dado pessoal no nome"
	if x := v.item(t, "settings.json").PodeTerSenha; !slices.Equal(x, []string{"env.HTTPS_PROXY", "extraKnownMarketplaces", "hooks", "pluginConfigs", "statusLine"}) {
		t.Errorf("%q", x)
	}
	if x := v.item(t, ".claude.json"); !slices.Equal(x.PodeTerSenha, []string{semNome, "t-notas"}) || !slices.Equal(x.Leva, x.PodeTerSenha) {
		t.Errorf("%+v", x)
	}
	if v.Aviso != avisoSenha {
		t.Errorf("%q", v.Aviso)
	}
	b.semSegredoEm("log", logDe(t, casa))
	id, _ = novaConta(b, usoCodex)
	if x := b.levar(map[string]any{"conta": id}).item(t, "config.toml").PodeTerSenha; !slices.Equal(x, []string{"notify", "permissions", "mcp_servers.t-notas"}) {
		t.Errorf("%q", x)
	}
	regOk(0, os.Remove(filepath.Join(casa, ".codex", "config.toml")))(t)
	escrever(t, filepath.Join(casa, ".codex", "AGENTS.md"), "x")
	if v := b.levar(map[string]any{"conta": id}); v.Aviso != "" {
		t.Error("avisou sem ter do quê:", v.Aviso)
	}
}

func TestLevarSoLigaPastaDaPessoa(t *testing.T) {
	casa, fora := t.TempDir(), t.TempDir()
	de := filepath.Join(casa, ".claude")
	escrever(t, filepath.Join(fora, "x.md"), "de outro")
	b := novaBancada(t, casa, t.TempDir(), nil)
	id, para := novaConta(b, usoClaude)
	if err := os.MkdirAll(filepath.Join(casa, "minhas"), 0o755); err != nil {
		t.Fatal(err)
	}
	for nome, alvo := range map[string]string{"rules": fora, "skills": casa, "agents": filepath.Join(casa, "minhas")} {
		if err := os.MkdirAll(de, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := criarJuncao(filepath.Join(de, nome), alvo); err != nil {
			t.Fatal(err)
		}
	}
	escrever(t, filepath.Join(de, "commands", "c.md"), "x")
	escrever(t, filepath.Join(para, "commands", "dela.md"), "da conta")
	v := b.levar(map[string]any{"conta": id, "fazer": true})
	v.quer(t, "rules=nao_da skills=nao_da agents=levado commands=nao_da")
	for nome, quer := range map[string]string{"rules": "para fora", "skills": "voltas", "commands": "não mexe"} {
		if x := v.item(t, nome); !strings.Contains(x.Motivo, quer) {
			t.Errorf("%+v", x)
		}
	}
	if lerArq(t, filepath.Join(para, "commands", "dela.md")) != "da conta" {
		t.Fatal("mexeu na pasta da conta")
	}
	// a junção que não nasce não deixa sobra
	if err := criarJuncao(filepath.Join(para, "commands"), de); err == nil {
		t.Fatal("passou por cima de uma pasta")
	}
	if sobra, _ := filepath.Glob(filepath.Join(para, "*.tmp")); sobra != nil {
		t.Fatal(sobra)
	}
}

func TestRotasDeLevar(t *testing.T) {
	casa := t.TempDir()
	claudeDaPessoa(t, casa)
	b := novaBancada(t, casa, t.TempDir(), nil)
	// sem o campo, a resposta é a configuração, e a pasta fica vazia
	cod, x := b.conta("adicionar", map[string]any{"ia": "claude", "nome": "Uma"})
	if quer := regOk(json.Marshal(b.n.config()))(t); cod != 200 || strings.TrimSpace(x) != string(quer) {
		t.Fatal(cod, x)
	}
	uma := b.n.config().Contas[usoClaude][0].ID
	if y := regOk(os.ReadDir(b.n.pastaDaConta(usoClaude, uma)))(t); len(y) != 0 {
		t.Fatal(y)
	}
	cod, x = b.conta("adicionar", map[string]any{"ia": "claude", "nome": "Duas", "levar": true})
	var v contaAdicionada
	if err := json.Unmarshal([]byte(x), &v); cod != 200 || err != nil || len(v.Contas[usoClaude]) != 2 || v.Levado == nil || v.Levado.Conta != v.Contas[usoClaude][1].ID {
		t.Fatal(cod, x)
	}
	v.Levado.quer(t, fmt.Sprintf(tudoDoClaude, levado))
	b.semSegredoEm("adicionar", x)

	b.naoMudaConta("levar", map[string]any{"conta": "claude", "fazer": true}, `"campo":"conta"`)
	b.naoMudaConta("levar", map[string]any{"conta": "claude-9-7f3a"}, "não conheço esta conta")
	b.naoMudaConta("levar", map[string]any{"conta": uma, "trocar": []string{`..\x`}}, `"campo":"trocar"`)
	b.mudaConta("tirar", map[string]any{"conta": uma})
	b.naoMudaConta("levar", map[string]any{"conta": uma, "fazer": true}, "foi tirada")
}

// O que foi levado vale para quem abre na conta, e o que ficou na do programa não.
func TestAgenteUsaOQueHaNaContaDele(t *testing.T) {
	c := novaCenaContas(t)
	claudeDaPessoa(t, c.n.Casa)
	id := "claude-2-7f3a"
	para := c.n.pastaDaConta(usoClaude, id)
	c.projetoUsa(id, "")
	regOk(c.n.mudarConfig(map[string]json.RawMessage{"claude_extras": json.RawMessage(`{"":{"mcp:t-negado":false,"ajudante:t-notas":true}}`)}))(t)

	temSkill := func(conta string) bool { return regOk(c.n.maquina(nil, conta))(t).Skill("t-ata") }
	if temSkill(id) || !temSkill("") {
		t.Fatal("a skill não é a da pasta da conta")
	}
	if _, err := c.n.agenteDasPastas(id, c.projeto, "t-revisor"); err == nil || strings.Contains(c.lerDe("/api/times?ws="+c.wsDoProjeto()), `"t-ata"`) {
		t.Fatal("achou na conta o que só há na do programa", err)
	}
	if x := c.lerDe("/api/times"); !strings.Contains(x, `"t-ata"`) { // sem projeto, vale a padrão, que é a do programa
		t.Fatal(x)
	}
	c.n.LerExtras = func(context.Context, []string, string, map[string]any) doClaude { return doClaude{} }
	if x := c.lerDe("/api/extras?ws=" + c.wsDoProjeto()); strings.Contains(x, `"t-notas"`) {
		t.Fatal(x)
	}
	c.levar(map[string]any{"conta": id, "fazer": true})
	if x := c.lerDe("/api/extras?ws=" + c.wsDoProjeto()); !strings.Contains(x, `"t-notas"`) { // sem esperar o minuto da lista guardada
		t.Fatal("a lista é a de antes de levar:", x)
	}
	regOk(0, mexerNoJSON(filepath.Join(para, ".claude.json"), func(m map[string]any) { m["mcpServers"].(map[string]any)["so-dela"] = umMCP() }))(t)

	if !temSkill(id) {
		t.Fatal("não achou a skill levada")
	}
	if a, err := c.n.agenteDasPastas(id, c.projeto, "t-revisor"); err != nil || a.arquivo != filepath.Join(para, "agents", "t-revisor.md") {
		t.Fatal(a, err)
	}
	if x := c.lerDe("/api/times?ws=" + c.wsDoProjeto()); !strings.Contains(x, `"t-ata"`) || !strings.Contains(x, `"so-dela"`) {
		t.Fatal(x)
	}
	c.abrirOrq(pedidoOrq{})
	if x := negadosEm(t, c.r.Dir); !slices.Equal(x, []string{"t-negado"}) {
		t.Fatal("orquestrador", x)
	}
	task := strings.Fields(deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "Contar"}, "mcps: so-dela"))[1]
	pede := pedidoDe(usoClaude, task)
	pede["skills"] = []string{"t-ata"}
	if x := deve(t, c.orqS, "c-delegate", pede, "abrindo para "+task); strings.Contains(x, "Atenção") {
		t.Fatal(x)
	}
	aj := c.dePe()
	e := c.reg(c.r.WS)
	if x := negadosEm(t, regOk(e.dirAgente(aj))(t)); aj.Conta != id || !slices.Equal(x, []string{"so-dela", "t-negado"}) {
		t.Fatal("ajudante", aj.Conta, x)
	}

	// a página de skills pergunta ao Claude da conta
	var env []string
	c.n.LerExtras = func(_ context.Context, daConta []string, _ string, _ map[string]any) doClaude {
		env = daConta
		return doClaude{}
	}
	if x := c.lerDe("/api/extras?atualizar=1&ws=" + c.r.WS); !strings.Contains(x, "so-dela") || !slices.Equal(env, c.n.envDaConta(usoClaude, id)) {
		t.Fatal(env, x)
	}
	if x := c.lerDe("/api/extras?atualizar=1"); strings.Contains(x, "so-dela") || env != nil {
		t.Fatal(env, x)
	}

	// e a memória da pessoa é a da conta
	escrever(t, filepath.Join(para, "settings.json"), `{"enabledPlugins":{"ai-memory@ai-memory":true}}`)
	m := c.n.novaMemoria()
	if s, fora := m.doDono(c.n.pastaConfigClaude(id), c.projeto); !fora || s.Modo != "do_dono" {
		t.Fatal(s, fora)
	}
	if s, fora := m.doDono(c.n.pastaConfigClaude(""), c.projeto); fora {
		t.Fatal(s)
	}
}

func (c *cenaContas) wsDoProjeto() string {
	c.t.Helper()
	return regOk(c.n.espaco(c.projeto))(c.t).ID
}

func negadosEm(t *testing.T, dir string) (nomes []string) {
	t.Helper()
	var s struct{ DeniedMcpServers []struct{ ServerName string } }
	if err := lerJSON(filepath.Join(dir, "settings.json"), &s); err != nil {
		t.Fatal(err)
	}
	for _, x := range s.DeniedMcpServers {
		nomes = append(nomes, x.ServerName)
	}
	slices.Sort(nomes)
	return nomes
}
