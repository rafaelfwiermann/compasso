package main

// O Codex e o Antigravity avulsos: sem escolha do dono, a linha de comando é a de sempre; cada escolha é um argumento; o que
// troca a assinatura é desfeito, menos no projeto liberado. E o teto de cada IA, que nasce igual ao que era das três.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

type cenaIA struct {
	*bancada
	ia string
}

// novaCenaIA: sem o Codex da máquina, que o CODEX_HOME dela apontaria.
func novaCenaIA(t *testing.T, ia string) cenaIA {
	t.Setenv("CODEX_HOME", "")
	return cenaIA{novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) {
		n.InstrucoesCodex = func(context.Context, []string, string) (string, error) {
			return "", errors.New("ninguém pediu o idioma")
		}
	}), ia}
}

func (c cenaIA) abrir(corpo map[string]any) (int, aberturaIA, string) {
	c.t.Helper()
	p := map[string]any{"projeto": c.projeto}
	for k, v := range corpo {
		p[k] = v
	}
	cod, x := c.post("/api/ia/"+c.ia+"/abrir", p)
	var a aberturaIA
	if err := json.Unmarshal([]byte(x), &a); err != nil {
		c.t.Fatal(x)
	}
	return cod, a, x
}

// semRapido: sem ele, a tela do Codex manda o pedido no modo rápido, que gasta mais, com a Resposta rápida desligada.
var semRapido = []string{"-c", `service_tier="default"`}

func (c cenaIA) quer(corpo map[string]any, args ...string) aberturaIA {
	c.t.Helper()
	cod, a, x := c.abrir(corpo)
	// vai sempre no Codex; quem testa a velocidade o pede por extenso
	if i := slices.Index(a.Args, semRapido[1]); i > 0 && !slices.Contains(args, semRapido[1]) {
		a.Args = slices.Delete(a.Args, i-1, i+1)
	}
	if cod != 200 || !slices.Equal(a.Args, args) {
		c.t.Fatalf("%v: %d %s\nquero %q", corpo, cod, x, args)
	}
	return a
}

func (c cenaIA) recusa(corpo map[string]any, cod int, partes ...string) {
	c.t.Helper()
	veio, _, x := c.abrir(corpo)
	for _, p := range partes {
		if veio != cod || !strings.Contains(x, p) {
			c.t.Fatalf("%v: %d %s, quero %d com %q", corpo, veio, x, cod, p)
		}
	}
}

func (c cenaIA) lista(corpo string) {
	c.t.Helper()
	if cod, x := c.post("/api/ia/"+c.ia+"/modelos", json.RawMessage(corpo)); cod != 200 {
		c.t.Fatal(corpo, cod, x)
	}
}

// comModelos: a lista que o programa responderia.
func (c cenaIA) comModelos(ms ...ModeloIA) {
	c.t.Helper()
	c.n.LerModelos = func(_ context.Context, ia, _ string) (leituraModelos, error) {
		if ia != c.ia {
			c.t.Errorf("perguntou ao %s", ia)
		}
		return leituraModelos{modelos: ms, busca: buscaFeita}, nil
	}
	if cod, x := c.post("/api/ia/"+c.ia+"/modelos/atualizar", map[string]any{}); cod != 200 || !strings.Contains(x, `"conferida":true`) {
		c.t.Fatal(cod, x)
	}
}

// O que o avulsos.ts monta sozinho com o servidor antigo, sem o --no-daemon e o --no-server; no Codex, mais a velocidade.
func TestSemEscolhaALinhaEADeSempre(t *testing.T) {
	for ia, comTudo := range map[string][]string{
		usoCodex:       {"-m", "x-1", "-c", "model_reasoning_effort=high"},
		usoAntigravity: {"--model", "x-1", "--effort", "high"},
	} {
		c := novaCenaIA(t, ia)
		if a := c.quer(nil); a.Args == nil || a.Aviso != "" {
			t.Fatalf("%+v", a)
		}
		c.quer(map[string]any{"modelo": "x-1", "effort": "high"}, comTudo...)
		c.quer(map[string]any{"modelo": "x-1"}, comTudo[:2]...)
		c.quer(map[string]any{"effort": "high"}, comTudo[2:]...)
	}
}

func TestOpcoesDoCodex(t *testing.T) {
	c := novaCenaIA(t, usoCodex)
	for _, x := range []struct {
		corpo string
		quer  []string
	}{
		{`{"codex_permissao":"bypass"}`, []string{"--dangerously-bypass-approvals-and-sandbox"}},
		{`{"codex_permissao":"perguntar"}`, []string{"-s", "read-only", "-a", "on-request", "-c", `approvals_reviewer="user"`}},
		{`{"codex_permissao":"padrao","codex_verbose":true}`, []string{"-c", "tui.collapse_turn_details=false"}},
		{`{"codex_verbose":false,"codex_compactar":"200k"}`, []string{"-c", "model_auto_compact_token_limit=200000"}},
		{`{"codex_compactar":"100k"}`, []string{"-c", "model_auto_compact_token_limit=100000"}},
		{`{"codex_compactar":"automatico","codex_rapido":true}`, []string{"-c", `service_tier="fast"`}},
		{`{"codex_rapido":false}`, semRapido},
	} {
		c.config(x.corpo)
		c.quer(nil, x.quer...)
	}
	for _, x := range []struct{ corpo, erro string }{
		{`{"codex_compactar":"400k"}`, "codex_compactar: esperava automatico, 200k ou 100k"}, // passa da janela dele
		{`{"codex_permissao":"edicoes"}`, "codex_permissao: esperava padrao, bypass ou perguntar"},
		{`{"codex_idioma":"fr"}`, "codex_idioma: esperava"}, {`{"codex_rapido":1}`, "codex_rapido: esperava"},
		{`{"codex_teto_5h_pct":49}`, "codex_teto_5h_pct: esperava um número inteiro de %, de 50 a 100"},
		{`{"codex_modelos":{"lista":[]}}`, "codex_modelos: muda por POST /api/ia/codex/modelos"},
		{`{"codex_assinar":true}`, "campo desconhecido: codex_assinar"},
	} {
		if cod, r := c.mudar(x.corpo); cod != 400 || !strings.HasPrefix(r, x.erro) {
			t.Fatal(x.corpo, cod, r)
		}
	}
}

// O idioma toma o lugar da instrução da pessoa: vão as duas. Sem conseguir ler a dela, nenhuma, e o dono fica sabendo.
func TestIdiomaDoCodexNaoApagaAInstrucaoDaPessoa(t *testing.T) {
	c := novaCenaIA(t, usoCodex)
	c.config(`{"codex_idioma":"pt"}`)
	var dela string
	var erro error
	c.n.InstrucoesCodex = func(_ context.Context, _ []string, projeto string) (string, error) {
		if projeto != c.projeto {
			t.Error("leu as de outra pasta:", projeto)
		}
		return dela, erro
	}
	c.quer(nil, "-c", `developer_instructions="Responda sempre em português do Brasil."`)
	dela = "Use \"tabs\".\nC:\\x"
	c.quer(nil, "-c", `developer_instructions="Use \"tabs\".\nC:\\x\n\nResponda sempre em português do Brasil."`)
	dela = strings.Repeat("a", maxInstrucoes+1)
	if a := c.quer(nil); !strings.Contains(a.Aviso, "longas demais") {
		t.Fatal(a.Aviso)
	}
	// curta antes do escape, longa na linha de comando, onde cada aspa vira quatro letras
	dela = strings.Repeat(`"`, maxInstrucoes/3)
	if a := c.quer(nil); !strings.Contains(a.Aviso, "longas demais") {
		t.Fatal(a.Aviso)
	}
	dela, erro = "", errFormato
	if a := c.quer(nil); !strings.Contains(a.Aviso, "sem o idioma escolhido") {
		t.Fatal(a.Aviso)
	}
}

func TestOpcoesDoAntigravity(t *testing.T) {
	c := novaCenaIA(t, usoAntigravity)
	for _, x := range []struct {
		corpo string
		quer  []string
	}{
		{`{"antigravity_permissao":"bypass"}`, []string{"--dangerously-skip-permissions"}},
		{`{"antigravity_permissao":"edicoes"}`, []string{"--mode", "accept-edits", "--settings", `{"toolPermission":"request-review"}`}},
		{`{"antigravity_permissao":"perguntar"}`, []string{"--settings", `{"agentMode":"","toolPermission":"strict"}`}},
		// um --settings só
		{`{"antigravity_verbose":true}`, []string{"--settings", `{"agentMode":"","toolPermission":"strict","verbosity":"high"}`}},
		{`{"antigravity_permissao":"padrao"}`, []string{"--settings", `{"verbosity":"high"}`}},
		{`{"antigravity_verbose":false}`, nil},
	} {
		c.config(x.corpo)
		c.quer(nil, x.quer...)
	}
	for _, corpo := range []string{`{"antigravity_idioma":"pt"}`, `{"antigravity_compactar":"100k"}`, `{"antigravity_rapido":true}`, `{"antigravity_permissao":"auto"}`} {
		if cod, r := c.mudar(corpo); cod != 400 {
			t.Fatal("aceitou o que ele não tem:", corpo, r)
		}
	}
}

// Quem pôs outro provedor no próprio arquivo volta para a assinatura; no projeto liberado vale o arquivo.
func TestCodexEAntigravityVoltamParaAAssinatura(t *testing.T) {
	libera := func(c cenaIA, sim bool) { c.config(fmt.Sprintf(`{"arquivo_manda":{%q:%t}}`, c.projeto, sim)) }
	c := novaCenaIA(t, usoCodex)
	toml := filepath.Join(c.n.Casa, ".codex", "config.toml")
	escrever(t, toml, "model = \"x\"\n[model_providers.ollama]\nbase_url = \"http://x\"\n")
	c.quer(nil) // descrito, e não escolhido
	escrever(t, toml, "model_provider = \"ollama\"\n")
	c.quer(nil, "-c", `model_provider="openai"`)
	escrever(t, toml, "openai_base_url = \"http://x\"\nchatgpt_base_url = \"http://y\"\n")
	c.quer(nil, "-c", `openai_base_url=""`, "-c", `chatgpt_base_url="https://chatgpt.com/backend-api/"`)
	libera(c, true)
	c.quer(nil)
	libera(c, false)
	escrever(t, toml, strings.Repeat("#", maxConfig+1)) // não deu para ler: por via das dúvidas, a assinatura
	c.quer(nil, "-c", `model_provider="openai"`, "-c", `openai_base_url=""`, "-c", `chatgpt_base_url="https://chatgpt.com/backend-api/"`)
	escrever(t, toml, "")

	// entrar com chave apagaria o login, e o contrário também não se manda: só não abrir
	doProjeto := filepath.Join(c.projeto, ".codex", "config.toml")
	escrever(t, doProjeto, "model_provider = \"x\"\n") // do projeto, o Codex ignora
	c.quer(nil)
	escrever(t, doProjeto, "forced_login_method = \"api\"\n")
	c.recusa(nil, 409, "apagaria o seu login", "forced_login_method", "Cobrança")
	libera(c, true)
	c.quer(nil)

	c = novaCenaIA(t, usoAntigravity)
	settings := filepath.Join(c.n.Casa, ".gemini", "antigravity-cli", "settings.json")
	escrever(t, settings, `{"gcp":{"project":"x"}}`) // não há como desfazer: a tela diz que vale
	c.quer(nil)
	escrever(t, settings, `{"modelProvider":"gemini"}`)
	c.quer(nil, "--settings", `{"modelProvider":""}`)
	c.config(`{"antigravity_verbose":true}`)
	c.quer(nil, "--settings", `{"modelProvider":"","verbosity":"high"}`)
	libera(c, true)
	c.quer(nil, "--settings", `{"verbosity":"high"}`)
}

func TestValeSoNoQueNaoSeDesfaz(t *testing.T) {
	p := pastasDeTeste(t, map[string]string{
		"casa/.gemini/antigravity-cli/settings.json": `{"modelProvider":"gemini","customModelsConfig":"§","gcp":{"project":"§"}}`,
		"casa/.codex/config.toml":                    "model_provider = \"§\"\n",
	})
	var valem []string
	for _, a := range arquivosQueCobram(p).Achados {
		if a.Vale {
			valem = append(valem, a.IA+" "+a.Campo)
		}
	}
	if !slices.Equal(valem, []string{"antigravity customModelsConfig", "antigravity gcp"}) {
		t.Fatal(valem)
	}
}

func TestModeloDoCodexEDoAntigravity(t *testing.T) {
	c := novaCenaIA(t, usoAntigravity)
	c.comModelos(ModeloIA{ID: "g-4", Nome: "G 4", Efforts: []string{"low", "high"}}, ModeloIA{ID: "puro", Nome: "Puro"})
	c.lista(`{"padrao":"g-4","modelo":"g-4","effort":"high"}`)
	c.quer(nil, "--model", "g-4", "--effort", "high")
	c.quer(map[string]any{"effort": "low"}, "--model", "g-4", "--effort", "low")
	// com esforço que o modelo não tem, o agy não abre
	c.recusa(map[string]any{"effort": "max"}, 400, `"campo":"effort"`, "G 4 aceita low, high")
	c.recusa(map[string]any{"effort": "none"}, 400, `"campo":"effort"`, "não tem o esforço")
	c.recusa(map[string]any{"modelo": "puro", "effort": "low"}, 400, "Puro não tem níveis de esforço")
	c.recusa(map[string]any{"modelo": "--sandbox"}, 400, `"campo":"modelo"`)
	c.recusa(map[string]any{"projeto": "pasta"}, 400, `"campo":"projeto"`)
	if cod, x := c.post("/api/ia/antigravity/modelos", json.RawMessage(`{"modelo":"puro","effort":"low"}`)); cod != 400 {
		t.Fatal(cod, x)
	}
	// a lista nova tirou o nível escolhido: abre com o do modelo
	c.comModelos(ModeloIA{ID: "g-4", Nome: "G 4", Efforts: []string{"low"}})
	c.quer(nil, "--model", "g-4")

	c = novaCenaIA(t, usoCodex)
	c.comModelos(ModeloIA{ID: "gpt-9", Nome: "GPT 9", Efforts: esforcosCodex}, ModeloIA{ID: "gpt-1", Nome: "GPT 1", Efforts: []string{"low"}, Fora: true})
	c.lista(`{"modelo":"gpt-9","effort":"persistent"}`)
	if m := idsDe(c.n.config().CodexModelos); m != "gpt-9:persistent, gpt-1 fora | " {
		t.Fatal(m) // gravado e lido de volta, com o esforço que só ele tem
	}
	c.config(`{"codex_ultimo_padrao":true}`)
	if a := c.quer(map[string]any{"modelo": "gpt-9", "do_menu": true}, "-m", "gpt-9", "-c", "model_reasoning_effort=persistent"); !a.PadraoMudou {
		t.Fatal("o último aberto não virou o padrão")
	}
	if a := c.quer(map[string]any{"modelo": "gpt-1", "do_menu": true}, "-m", "gpt-1"); a.PadraoMudou { // está fora do menu
		t.Fatal("um modelo de fora virou o padrão")
	}
	if p := c.n.config(); p.CodexModelos.Padrao != "gpt-9" || p.ClaudeModelos.Padrao != "" || len(p.AntigravityModelos.Lista) != 0 {
		t.Fatal("mudou a lista de outra IA")
	}
}

func TestCodexEAntigravityDesligados(t *testing.T) {
	for ia, nome := range map[string]string{usoCodex: "Codex", usoAntigravity: "Antigravity"} {
		c := novaCenaIA(t, ia)
		c.config(`{"` + ia + `_ligado":false}`)
		c.recusa(nil, 409, "O "+nome+" está desligado no compasso", "Suas IAs, "+nome)
		if cod, _, x := c.avulso(nil); cod != 200 { // só ele
			t.Fatal(cod, x)
		}
	}
}

// Cada IA começa com o teto que valia para as três, e daí em diante tem o dela. O campo antigo não muda de nome nem de valor:
// quem volta para a versão anterior não perde nada.
func TestTetoDeCadaIA(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	tetos := func() (s string) {
		t.Helper()
		resp, err := http.Get(b.srv.URL + "/api/uso")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var r respostaUso
		if err := json.NewDecoder(resp.Body).Decode(&r); err != nil {
			t.Fatal(err)
		}
		s = fmt.Sprintf("%d/%d", r.Teto5h, r.TetoSemana)
		for _, u := range r.IAs {
			s += fmt.Sprintf(" %s %d/%d", u.IA, u.Teto5h, u.TetoSemana)
		}
		return s
	}
	quer := func(s string) {
		t.Helper()
		if x := tetos(); x != s {
			t.Fatalf("%s, quero %s", x, s)
		}
	}
	quer("90/90 claude 90/90 codex 90/90 antigravity 90/90")
	const antigo = `{"uso_teto_5h_pct":70}`
	escrever(t, b.n.arqConfig(), antigo)
	quer("70/90 claude 70/90 codex 70/90 antigravity 70/90")
	if conteudo(t, b.n.arqConfig()) != antigo {
		t.Fatal("a leitura mexeu no arquivo")
	}
	b.config(`{"codex_teto_5h_pct":60}`)
	quer("70/90 claude 70/90 codex 60/90 antigravity 70/90")
	b.config(`{"uso_teto_5h_pct":80}`) // o do Claude: os outros ficam
	quer("80/90 claude 80/90 codex 60/90 antigravity 70/90")
	b.config(`{"uso_teto_semana_pct":55,"codex_teto_semana_pct":65}`)
	quer("80/55 claude 80/55 codex 60/65 antigravity 70/90")
	var m map[string]any
	if err := lerJSON(b.n.arqConfig(), &m); err != nil || fmt.Sprint(m["uso_teto_5h_pct"], m["uso_teto_semana_pct"]) != "80 55" {
		t.Fatal(err, m)
	}
	// o valor errado do teto novo não vira 0
	escrever(t, b.n.arqConfig(), `{"uso_teto_5h_pct":70,"codex_teto_5h_pct":7}`)
	if c := b.n.config(); c.CodexTeto5hPct != 60 && c.CodexTeto5hPct != 70 || c.Estragado == "" {
		t.Fatal(c.CodexTeto5hPct, c.Estragado)
	}
}

func TestMudarOTetoDeUmaIAAvisaATela(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	evento := b.app()
	b.config(`{"antigravity_teto_semana_pct":60}`)
	evento(eventoUso)
}

func TestModelosDoCodex(t *testing.T) {
	ler := func(linhas ...string) (respostaModelosCodex, error) {
		var r respostaModelosCodex
		var pedidos strings.Builder
		err := resultadoCodex(&pedidos, strings.NewReader(strings.Join(linhas, "\n")), "model/list", map[string]int{"limit": 100}, &r)
		if err == nil && !strings.Contains(pedidos.String(), `{"id":1,"method":"model/list","params":{"limit":100}}`) {
			t.Fatal(pedidos.String())
		}
		return r, err
	}
	const oi, aviso = `{"id":0,"result":{}}`, `{"method":"remoteControl/status/changed","params":{}}`
	r, err := ler(oi, aviso, strings.ReplaceAll(`{"id":1,"result":{"data":[
		{"id":"gpt-9","displayName":"GPT-9","description":"Novo.","upgrade":null,"supportedReasoningEfforts":[{"reasoningEffort":"ultra"},{"reasoningEffort":"low"},{"reasoningEffort":"inventado"}]},
		{"id":"gpt-1","displayName":"GPT-1","description":"Velho.","upgrade":"gpt-9","supportedReasoningEfforts":[{"reasoningEffort":"low"}]},
		{"id":"--config","displayName":"x"}]}}`, "\n", ""))
	ms := r.modelos()
	if err != nil || idsDe(ModelosIA{Lista: ms}) != "gpt-9, gpt-1 fora | " || !slices.Equal(ms[0].Efforts, []string{"low", "ultra"}) || ms[0].Nome != "GPT-9" || ms[0].Frase != "Novo." {
		t.Fatal(err, ms)
	}
	for _, ruim := range []string{`{"id":1,"error":{"message":"` + usoEmail + `"}}`, `{"id":1,"result":7}`, `lixo`, ``} {
		if _, err := ler(oi, ruim); !errors.Is(err, errFormato) || strings.Contains(err.Error(), usoEmail) {
			t.Fatal(ruim, err)
		}
	}
	// a hora do que o Codex guardou diz se a lista veio da OpenAI
	agora := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	pasta := t.TempDir()
	for arquivo, quer := range map[string]string{
		`{"fetched_at":"2026-12-24T11:58:00.0418102Z","client_version":"0.180.0"}`: "0.180.0 " + buscaFeita,
		`{"fetched_at":"2026-12-23T11:58:00Z","client_version":"0.180.0"}`:         "0.180.0 " + semSinal,
		`{"client_version":3}`: " " + semSinal, `{`: " " + semSinal,
	} {
		escrever(t, filepath.Join(pasta, "models_cache.json"), arquivo)
		if v, b := guardadoCodex(pasta, agora); v+" "+b != quer {
			t.Fatal(arquivo, v, b)
		}
	}
	if v, b := guardadoCodex(t.TempDir(), agora); v != "" || b != semSinal {
		t.Fatal(v, b)
	}
}

func TestPlanoDoCodexSemEmail(t *testing.T) {
	for conta, quer := range map[string]string{
		`{"type":"chatgpt","email":"` + usoEmail + `","planType":"pro"}`: "pro",
		`{"type":"apiKey"}`: "", `null`: "", `{"type":"chatgpt","planType":"` + usoEmail + `"}`: "",
	} {
		var c contaCodex
		saida := strings.NewReader(`{"id":0,"result":{}}` + "\n" + `{"id":1,"result":{"account":` + conta + `}}`)
		if err := resultadoCodex(&strings.Builder{}, saida, "account/read", map[string]any{}, &c); err != nil || c.plano() != quer {
			t.Fatal(conta, err, c.plano())
		}
	}
}

func TestModelosDoAntigravity(t *testing.T) {
	ms := modelosDoAgy(strings.NewReader("Aviso qualquer\r\ng-4-high\tG 4 (High)\r\ng-4-xhigh\tG 4 (XHigh)\ng-4-low\tG 4 (Low)\n" +
		"claude-x-thinking\tClaude X (Thinking)\nfecha-high\tFecha\n--x-low\tX (Low)\nsem nome\t\n"))
	var s []string
	for _, m := range ms {
		s = append(s, fmt.Sprintf("%s=%s%v", m.ID, m.Nome, m.Efforts))
	}
	if x := strings.Join(s, "; "); x != "g-4=G 4[low high xhigh]; claude-x-thinking=Claude X (Thinking)[]; fecha-high=Fecha[]" {
		t.Fatal(x)
	}
}

// IA nova em iasConhecidas sem o resto: este teste diz o que falta, em vez de ela usar calada a configuração do Claude.
func TestCadaIATemTudo(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	for _, ia := range iasConhecidas {
		if programasUso[ia].nome == "" {
			t.Errorf("%s: falta em programasUso (limites.go)", ia)
		}
		var c Config
		if err := c.aplicar(ia+"_ligado", json.RawMessage("true")); err != nil || !c.ia(ia).ligada {
			t.Errorf("%s: falta o campo %s_ligado (config.go) ou o caso em Config.ia (ia.go): %v", ia, ia, err)
		}
		for _, rota := range []string{"/abrir", "/modelos", "/modelos/atualizar"} {
			if cod, _ := b.post("/api/ia/"+ia+rota, map[string]any{}); cod == http.StatusNotFound {
				t.Errorf("%s: falta a rota /api/ia/%s%s (http.go)", ia, ia, rota)
			}
		}
	}
}
