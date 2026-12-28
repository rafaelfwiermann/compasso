package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const bypass = "--dangerously-skip-permissions"

func (b *bancada) lerConfig() (int, string) {
	b.t.Helper()
	r, err := http.Get(b.srv.URL + "/api/config")
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	return r.StatusCode, strings.TrimSpace(string(x))
}

func (b *bancada) mudar(corpo string) (int, string) {
	b.t.Helper()
	r, err := http.Post(b.srv.URL+"/api/config", "application/json", strings.NewReader(corpo))
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	return r.StatusCode, strings.TrimSpace(string(x))
}

// computador de mentira, de 16 GB e folgado: nenhum teste depende da máquina
func folgada() (Amostra, error) { return Amostra{Livre: 12 * gb, Total: 16 * gb}, nil }

// prova: a linha de cada campo do Config nos testes. Liga e desliga, número, escolha e texto só dizem o padrão: o que aceitam e
// recusam sai da recusa do próprio servidor (regraDe, em contrato_test.go).
type prova struct {
	padrao         string   // em JSON, sem arquivo nenhum; "" = o campo não vai na resposta
	aceita, recusa []string // dos outros tipos, em JSON; aceita, já como volta. O contrato leva os dois à tela
	rota           string   // quem muda o campo, se não é o POST /api/config
}

var camposDaConfig = map[string]prova{
	"abrir_missao_em":             {padrao: `"terminais"`},
	"ajudante_codex":              {padrao: `false`},
	"ajudante_codex_no_teto":      {padrao: `false`},
	"ajudante_enxuto":             {padrao: `true`},
	"ajudante_mcps_enxutos":       {padrao: `true`},
	"ajudante_permissao":          {padrao: `"recusar"`},
	"antigravity_barra_5h":        {padrao: `true`},
	"antigravity_barra_semana":    {padrao: `true`},
	"antigravity_ligado":          {padrao: `true`},
	"antigravity_modelos":         {padrao: emJSON(semModelos), aceita: umModelo, rota: "/api/ia/antigravity/modelos"},
	"antigravity_permissao":       {padrao: `"padrao"`},
	"antigravity_teto_5h_pct":     {padrao: `90`},
	"antigravity_teto_semana_pct": {padrao: `90`},
	"antigravity_ultimo_padrao":   {padrao: `false`},
	"antigravity_verbose":         {padrao: `false`},
	"arquivo_manda": {aceita: []string{`{"c:\\joão e cia\\p":true}`},
		recusa: []string{`null`, `true`, `[]`, `["C:\\um"]`, `{"um":true}`, `{"":true}`, `{"C:\\um":null}`, `{"C:\\um":"true"}`, `{"C:\\um":1}`}},
	"bypass_orquestrador":   {padrao: `true`},
	"claude_assinar":        {padrao: `true`},
	"claude_barra_5h":       {padrao: `true`},
	"claude_barra_fable":    {padrao: `false`},
	"claude_barra_semana":   {padrao: `true`},
	"claude_compactar":      {padrao: `"automatico"`},
	"claude_extras":         {aceita: []string{`{"":{"skill:resumir-ata":false}}`}, rota: "/api/extras"},
	"claude_idioma":         {padrao: `"padrao"`},
	"claude_ligado":         {padrao: `true`},
	"claude_modelos":        {padrao: emJSON(modelosPadrao), aceita: umModelo, rota: "/api/ia/claude/modelos"},
	"claude_permissao":      {padrao: `"bypass"`},
	"claude_ultimo_padrao":  {padrao: `false`},
	"claude_verbose":        {padrao: `false`},
	"codex_barra_5h":        {padrao: `true`},
	"codex_barra_semana":    {padrao: `true`},
	"codex_compactar":       {padrao: `"automatico"`},
	"codex_idioma":          {padrao: `"padrao"`},
	"codex_ligado":          {padrao: `true`},
	"codex_modelos":         {padrao: emJSON(semModelos), aceita: umModelo, rota: "/api/ia/codex/modelos"},
	"codex_permissao":       {padrao: `"padrao"`},
	"codex_rapido":          {padrao: `false`},
	"codex_so_se_couber":    {padrao: `true`},
	"codex_teto_5h_pct":     {padrao: `90`},
	"codex_teto_semana_pct": {padrao: `90`},
	"codex_ultimo_padrao":   {padrao: `false`},
	"codex_verbose":         {padrao: `false`},
	"colar_imagem":          {padrao: `"arquivo"`},
	"conta_do_projeto":      {aceita: []string{`{"c:\\um":{"claude":"claude-2-7f3a"}}`}, rota: "/api/contas"},
	"conta_padrao":          {aceita: []string{`{"claude":"claude-2-7f3a"}`}, rota: "/api/contas"},
	"contas":                {aceita: []string{`{"claude":[{"id":"claude-2-7f3a","nome":"Pessoal"}]}`}, rota: "/api/contas"},
	"contas_do_programa":    {aceita: []string{`{"claude":"Empresa"}`}, rota: "/api/contas"},
	"decisor_ligado":        {padrao: `false`},
	"decisor_servico":       {padrao: `"openrouter"`},
	"f5_reorganiza":         {padrao: `true`},
	"fila_aviso_s":          {padrao: `900`},
	"fila_ligada":           {padrao: `true`},
	"fila_limite_5h":        {padrao: `true`},
	"fila_memoria_pct":      {padrao: `10`},
	"fila_processador_pct":  {padrao: `60`},
	"ias_ordem": {padrao: `["claude","codex","antigravity"]`, aceita: []string{`["antigravity","claude","codex"]`},
		recusa: []string{`null`, `"claude"`, `[]`, `["gemini"]`, `["claude","claude"]`}},
	"limite_avisar":     {padrao: `true`},
	"limite_continuar":  {padrao: `true`},
	"memoria_ligada":    {padrao: `true`},
	"navegador_abas":    {padrao: `true`},
	"navegador_agentes": {padrao: `true`},
	"navegador_ligado":  {padrao: `true`},
	"navegador_rede":    {padrao: `false`},
	"navegador_sites":   {padrao: `"todos"`},
	"navegador_sites_lista": {padrao: `[]`, aceita: []string{`["exemplo.com.br","xn--ao-zja.com"]`},
		recusa: []string{`null`, `"x.com"`, `["ok.com","https://x.com"]`, `["x.com:8080"]`, `["X.com"]`, `["x.com."]`, `["com"]`, `["10.0.0.1"]`, `["ação.com"]`}},
	"orquestrador_pausado_volta": {padrao: `true`},
	"parado_aviso_min":           {padrao: `2`},
	"pedir_situacao":             {padrao: `true`},
	"pergunta_prazo_ligado":      {padrao: `true`},
	"pergunta_prazo_s":           {padrao: `1800`},
	"projeto_retomar":            {padrao: `true`},
	"terminal_comum":             {padrao: `"novo"`},
	"texto_entrega":              {padrao: `""`},
	"texto_instrucoes":           {padrao: `""`},
	"texto_modelo_task":          {padrao: `""`},
	"texto_protocolo":            {padrao: `""`},
	"uso_a_cada_min":             {padrao: `5`},
	"uso_ligado":                 {padrao: `true`},
	"uso_teto_5h_pct":            {padrao: `90`},
	"uso_teto_semana_pct":        {padrao: `90`},
	"varias_contas":              {padrao: `{}`, aceita: []string{`{"codex":false}`}, rota: "/api/contas"},
	"voz_modelo":                 {padrao: `"whisper-large-v3"`},
	"voz_modo":                   {padrao: `"segurar"`},
	"voz_servico":                {padrao: `"desligada"`},
	"voz_tecla":                  {padrao: `"F9"`},
	"voz_vocabulario":            {padrao: emJSON(vocabularioPadrao)},
}

var umModelo = []string{emJSON(ModelosIA{Lista: []ModeloIA{{ID: "x-1", Nome: "X", Efforts: []string{"low"}}}, Padrao: "x-1"})}

func emJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

// nomesDaConfig: os campos do config.json, tirados do próprio Config; o estragado só existe na resposta.
func nomesDaConfig() (nomes []string) {
	for _, f := range reflect.VisibleFields(reflect.TypeFor[Config]()) {
		if nome, _, _ := strings.Cut(f.Tag.Get("json"), ","); f.IsExported() && !f.Anonymous && nome != "estragado" {
			nomes = append(nomes, cmp.Or(nome, f.Name))
		}
	}
	return nomes
}

// casos: o que o campo tem de aceitar e de recusar, em JSON.
func (p prova) casos(nome string) (aceita, recusa []string) {
	switch r := regraDe(nome).(type) {
	case string: // liga e desliga
		return []string{`true`, `false`}, []string{`null`, `0`, `1`, `""`, `"sim"`, `"true"`}
	case []string:
		for _, o := range r {
			aceita = append(aceita, emJSON(o))
		}
		return aceita, []string{`null`, `1`, `true`, `""`, `"valor que não existe"`, `[` + aceita[0] + `]`}
	case map[string]int:
		if n, ehTexto := r["letras"]; ehTexto {
			return []string{`""`, emJSON(strings.Repeat("á", n))}, []string{`null`, `1`, emJSON(strings.Repeat("á", n+1))}
		}
		de, ate := r["de"], r["ate"]
		return []string{fmt.Sprint(de), fmt.Sprint(ate)},
			[]string{`null`, fmt.Sprint(de - 1), fmt.Sprint(ate + 1), fmt.Sprintf("%d.5", de), fmt.Sprintf(`"%d"`, de)}
	}
	return p.aceita, p.recusa
}

func valores(t *testing.T, corpo string) map[string]string {
	t.Helper()
	var m map[string]json.RawMessage
	if err := json.Unmarshal([]byte(corpo), &m); err != nil {
		t.Fatal(err, corpo)
	}
	v := map[string]string{}
	for nome, x := range m {
		v[nome] = string(x)
	}
	return v
}

// diferencas: campo a campo, o que veio e o que se esperava.
func diferencas(veio, quero map[string]string) (d []string) {
	for _, nome := range slices.Sorted(maps.Keys(veio)) {
		if _, tem := quero[nome]; !tem {
			d = append(d, fmt.Sprintf("%s veio sem ser esperado: %s", nome, veio[nome]))
		}
	}
	for _, nome := range slices.Sorted(maps.Keys(quero)) {
		if veio[nome] != quero[nome] {
			d = append(d, fmt.Sprintf("%s: veio %.200q, quero %.200q", nome, veio[nome], quero[nome]))
		}
	}
	return d
}

func deFabrica() map[string]string {
	m := map[string]string{}
	for nome, p := range camposDaConfig {
		if p.padrao != "" {
			m[nome] = p.padrao
		}
	}
	return m
}

// Toda opção, sem teste próprio: tem padrão que ela mesma aceita, grava, volta do arquivo, não mexe nas outras e recusa o que não
// serve. As mudanças se somam: no fim, nenhuma está no padrão, e a que apagasse as outras apareceria.
func TestCadaCampoGravaEVolta(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Medir = folgada })
	arq := b.n.arqConfig()
	nomes := nomesDaConfig()
	for nome := range camposDaConfig {
		if !slices.Contains(nomes, nome) {
			t.Errorf("%s não está mais no Config: tire a linha dele de camposDaConfig (config_test.go)", nome)
		}
	}
	quero := deFabrica()
	lida := func() map[string]string { return valores(t, emJSON(b.n.config())) }
	if d := diferencas(lida(), quero); d != nil {
		t.Errorf("o padrão não é o de camposDaConfig (config_test.go):\n%s", strings.Join(d, "\n"))
	}
	quero = lida()
	for _, nome := range nomes {
		p, tem := camposDaConfig[nome]
		aceita, recusa := p.casos(nome)
		if errors.Is(new(Config).aplicar(nome, json.RawMessage(`null`)), errCampo) {
			t.Errorf("%s: está no Config e não grava. Acrescente o caso dele em aplicar (config.go)", nome)
			continue
		}
		if quero[nome] != "" && new(Config).aplicar(nome, json.RawMessage(quero[nome])) != nil {
			t.Errorf("%s: o padrão, %s, não é um valor que ele aceita. Ponha um em configPadrao (config.go)", nome, quero[nome])
			continue
		}
		if !tem {
			linha := fmt.Sprintf("%q: {padrao: `%s`}", nome, quero[nome])
			if aceita == nil {
				linha = fmt.Sprintf("%q: {padrao: `%s`, aceita: []string{...}, recusa: []string{...}}, com valores de prova em JSON", nome, quero[nome])
			}
			t.Errorf("%s: opção nova sem prova. Acrescente em camposDaConfig (config_test.go) a linha %s", nome, linha)
			continue
		}
		// o padrão primeiro: o último valor é sempre outro
		if i := slices.Index(aceita, p.padrao); i > 0 {
			aceita[0], aceita[i] = aceita[i], aceita[0]
		}
		if len(aceita) == 0 || aceita[len(aceita)-1] == p.padrao {
			t.Errorf("%s: falta em aceita, de camposDaConfig (config_test.go), um valor diferente do padrão", nome)
			continue
		}
		if p.rota == "" && len(recusa) == 0 {
			t.Errorf("%s: faltam em recusa, de camposDaConfig (config_test.go), os valores que ele não pode aceitar", nome)
		}
		for _, valor := range aceita {
			corpo := fmt.Sprintf(`{%q:%s}`, nome, valor)
			if p.rota != "" {
				if cod, x := b.mudar(corpo); cod != 400 || !strings.HasPrefix(x, nome+": muda p") || !strings.Contains(x, p.rota) {
					t.Errorf("%s: só muda por %s, e o POST /api/config disse %d %s", nome, p.rota, cod, x)
				}
				regOk(b.n.mudarConfig(map[string]json.RawMessage{nome: json.RawMessage(valor)}))(t)
			} else if cod, x := b.mudar(corpo); cod != 200 || valores(t, x)[nome] != valor {
				t.Errorf("%.200s: %d, e a resposta não traz o valor: %.200s", corpo, cod, valores(t, x)[nome])
			}
			quero[nome] = valor
			if d := diferencas(lida(), quero); d != nil {
				t.Errorf("depois de gravar %.200s:\n%s", corpo, strings.Join(d, "\n"))
				quero = lida()
			}
		}
		antes := conteudo(t, arq)
		for _, valor := range recusa {
			if cod, x := b.mudar(fmt.Sprintf(`{%q:%s}`, nome, valor)); cod != 400 || !strings.HasPrefix(x, nome+": esperava ") {
				t.Errorf("%s devia recusar %.200s: %d %.200s", nome, valor, cod, x)
			}
		}
		if conteudo(t, arq) != antes {
			t.Errorf("%s: o pedido recusado gravou", nome)
		}
	}
	n := NovoNucleo() // o servidor que abre depois só tem o arquivo
	n.Casa = b.n.Casa
	if d := diferencas(valores(t, emJSON(n.config())), quero); d != nil {
		t.Errorf("no servidor seguinte:\n%s", strings.Join(d, "\n"))
	}
}

func TestConfig(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Medir = folgada })
	arq := b.n.arqConfig()
	// tudo no padrão, menos o que vier em mudou; motivo: o que a resposta diz do arquivo errado
	quer := func(cod int, corpo, motivo string, mudou map[string]string) {
		t.Helper()
		espera := deFabrica()
		maps.Copy(espera, mudou)
		if motivo != "" {
			espera["estragado"] = emJSON(arq + ": " + motivo)
		}
		if d := diferencas(valores(t, corpo), espera); cod != 200 || d != nil {
			t.Fatalf("%d\n%s", cod, strings.Join(d, "\n"))
		}
	}
	lido := func(motivo string, mudou map[string]string) {
		t.Helper()
		cod, corpo := b.lerConfig()
		quer(cod, corpo, motivo, mudou)
	}
	const ligar, desligar = `{"bypass_orquestrador":true}`, `{"bypass_orquestrador":false}`
	desligado := map[string]string{"bypass_orquestrador": "false"} // o claude_permissao fica no que tinha

	lido("", nil) // sem arquivo
	for _, corpo := range []string{desligar, `{}`} {
		cod, x := b.mudar(corpo)
		quer(cod, x, "", desligado)
		lido("", desligado)
	}

	// o campo de outra versão continua no arquivo, e o BOM do Bloco de Notas não estraga nada
	escrever(t, arq, "\ufeff"+`{"bypass_orquestrador":false,"claude_permissao":"bypass","tema":{"a":1}}`)
	lido("", desligado)
	cod, corpo := b.mudar(ligar)
	quer(cod, corpo, "", nil)
	var m map[string]any
	if err := lerJSON(arq, &m); err != nil || fmt.Sprint(m) != "map[bypass_orquestrador:true claude_permissao:bypass tema:map[a:1]]" {
		t.Fatal(err, m)
	}

	// o pedido inteiro é recusado, e nada é gravado; o valor errado de cada campo é do TestCadaCampoGravaEVolta
	antes := conteudo(t, arq)
	for corpo, erro := range map[string]string{
		`{"outro":1}`:                             "campo desconhecido: outro",
		`{"Bypass_Orquestrador":false}`:           "campo desconhecido: Bypass_Orquestrador",
		`{"bypass_orquestrador":false,"outro":1}`: "campo desconhecido: outro",
		`{"estragado":"x"}`:                       "campo desconhecido: estragado",
		`null`:                                    "esperava um objeto JSON",
		`[1]`:                                     "JSON inválido",
		`{`:                                       "JSON inválido",
	} {
		if cod, resp := b.mudar(corpo); cod != 400 || !strings.HasPrefix(resp, erro) {
			t.Fatalf("%s: %d %q", corpo, cod, resp)
		}
	}
	if conteudo(t, arq) != antes {
		t.Fatal("o pedido recusado gravou:", conteudo(t, arq))
	}

	// valor errado no arquivo: o da última leitura boa, sem mexer nele, e a resposta diz qual é e por quê
	escrever(t, arq, `{"bypass_orquestrador":"nao"}`)
	lido("bypass_orquestrador: esperava true ou false", nil)
	escrever(t, arq, `{"pergunta_prazo_s":86400}`)
	lido("", map[string]string{"pergunta_prazo_s": "86400"})
	escrever(t, arq, `{"pergunta_prazo_s":5}`)
	lido("pergunta_prazo_s: esperava um número inteiro de segundos, de 10 a 86400", map[string]string{"pergunta_prazo_s": "86400"})
	escrever(t, arq, `{"abrir_missao_em":"mapa","colar_imagem":"nada"}`)
	lido("abrir_missao_em: esperava terminais, conversa ou ultima; colar_imagem: esperava arquivo ou area", nil)

	// estragado: a última configuração boa, o arquivo fica como estava; ao gravar, é guardado ao lado
	escrever(t, arq, `{"bypass_orquestrador":false,"claude_permissao":"bypass"}`)
	lido("", desligado)
	for _, ruim := range []string{`{"bypass_orquestrador":true,`, `null`, ``} {
		escrever(t, arq, ruim)
		lido("não é um objeto JSON", desligado)
		if conteudo(t, arq) != ruim {
			t.Fatal("a leitura mexeu no arquivo")
		}
	}
	escrever(t, arq, "lixo do dono")
	cod, corpo = b.mudar(desligar)
	quer(cod, corpo, "", desligado)
	guardados, _ := filepath.Glob(arq + ".estragado-*")
	if len(guardados) != 1 || conteudo(t, guardados[0]) != "lixo do dono" {
		t.Fatal(guardados)
	}
}

// Pedidos ao mesmo tempo: cada um grava o seu campo e nenhum some.
func TestConfigConcorrente(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Add(2)
		go func() {
			defer wg.Done()
			if _, err := b.n.mudarConfig(map[string]json.RawMessage{fmt.Sprintf("x%d", i): json.RawMessage("1")}); err != nil {
				t.Error(err)
			}
		}()
		go func() {
			defer wg.Done()
			if cod, corpo := b.mudar(`{"bypass_orquestrador":false}`); cod != 200 {
				t.Error(cod, corpo)
			}
		}()
	}
	wg.Wait()
	m, err := b.n.camposConfig()
	if err != nil || len(m) != 22 || // e o claude_permissao, que se separa do orquestrador na primeira mudança dele
		b.n.config().BypassOrquestrador {
		t.Fatal(err, len(m), m)
	}
}

// Lido a cada 5 s, o arquivo estragado vai para o log uma vez; consertado e estragado de novo, outra.
func TestConfigEstragadoNaoEncheOLog(t *testing.T) {
	n := NovoNucleo()
	n.Casa, n.Medir = t.TempDir(), folgada
	arq := n.arqConfig()
	linhas := func() int {
		b, _ := os.ReadFile(arqLog(n.Casa, time.Now()))
		return strings.Count(string(b), `"ev":"config"`)
	}
	for i, texto := range []string{`{`, `{"fila_aviso_s":1,"fila_memoria_pct":0}`} {
		escrever(t, arq, texto)
		for range 5 {
			n.config()
		}
		if l := linhas(); l != i+1 {
			t.Fatal(texto, l)
		}
	}
	escrever(t, arq, `{}`)
	n.config()
	escrever(t, arq, `{`)
	n.config()
	n.config()
	if l := linhas(); l != 3 {
		t.Fatal(l)
	}
}

// O orquestrador segue a configuração na abertura e na reabertura; o ajudante é sempre em bypass.
func TestConfigBypassOrquestrador(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	mudar := func(v bool) {
		t.Helper()
		if cod, corpo := b.mudar(fmt.Sprintf(`{"bypass_orquestrador":%t}`, v)); cod != 200 {
			t.Fatal(cod, corpo)
		}
	}
	abrir := func() (r respostaOrq) {
		t.Helper()
		cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto})
		if err := json.Unmarshal([]byte(corpo), &r); cod != 200 || err != nil {
			t.Fatal(cod, corpo)
		}
		if cod, corpo := b.ola(r.WS, r.Agente, b.processo(r.Agente)); cod != 200 {
			t.Fatal(cod, corpo)
		}
		return r
	}

	mudar(false)
	r := abrir()
	if slices.Contains(r.Comando.Args, bypass) || !slices.Contains(r.Comando.Args, "-n") {
		t.Fatalf("abertura sem bypass: %q", r.Comando.Args)
	}
	orq := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(r.Agente))
	b.ate(r.WS, b.delegar(orq, "Olhar"), "vivo")
	b.mu.Lock()
	aj := b.cmds[len(b.cmds)-1].Args
	b.mu.Unlock()
	if !slices.Contains(aj, bypass) {
		t.Fatalf("ajudante sem bypass: %q", aj)
	}
	b.sessao(r.WS, r.Agente, "s-1", "startup")

	for _, v := range []bool{true, false} {
		b.encerrar(r.WS, r.Agente)
		mudar(v)
		r2 := abrir()
		if r2.Comando.Args[0] != "--resume" || slices.Contains(r2.Comando.Args, bypass) != v {
			t.Fatalf("reabertura com %t: %q", v, r2.Comando.Args)
		}
	}
}

// Com o arquivo errado desde que o servidor subiu não há leitura boa: o que amplia permissão, gasta ou decide sem o dono fica
// desligado, a tela é chamada a ler, e gravar outra opção não liga nada de volta nem apaga o que a pessoa escreveu.
func TestConfigEstragadoFicaNoLadoSeguro(t *testing.T) {
	for nome, texto := range map[string]string{
		"vírgula a menos": `{"bypass_orquestrador":false "arquivo_manda":{}}`,
		"valor errado": `{"bypass_orquestrador":"false","limite_continuar":"nao","pergunta_prazo_ligado":0,"claude_permissao":"perguntr",` +
			`"arquivo_manda":[]}`,
	} {
		t.Run(nome, func(t *testing.T) {
			casa := t.TempDir()
			arq := filepath.Join(casa, ".compasso", "dev", "config.json")
			escrever(t, arq, texto)
			b := novaBancada(t, casa, t.TempDir(), nil)
			seguro := func(estragado bool) {
				t.Helper()
				c := b.n.config()
				if c.BypassOrquestrador || c.LimiteContinuar || c.PerguntaPrazoLigado || len(c.ArquivoManda) > 0 || c.ClaudePermissao != permissaoPerguntar ||
					nome != "valor errado" && (c.CodexPermissao != permissaoPerguntar || c.AntigravityPermissao != permissaoPerguntar || c.PausadoVolta) ||
					!c.FilaLigada || strings.HasPrefix(c.Estragado, arq+": ") != estragado {
					t.Fatalf("%+v", c)
				}
			}
			seguro(true)
			if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto}); cod != 200 || strings.Contains(corpo, bypass) {
				t.Fatal(cod, corpo)
			}
			if conteudo(t, arq) != texto {
				t.Fatal("a leitura mexeu no arquivo")
			}

			cod, corpo := b.mudar(`{"f5_reorganiza":false}`)
			copias, _ := filepath.Glob(arq + ".estragado-*")
			if nome == "valor errado" { // continua escrito, e continua errado
				if cod != 200 || len(copias) != 0 || !strings.Contains(conteudo(t, arq), `"perguntr"`) {
					t.Fatal(cod, corpo, copias)
				}
				seguro(true)
				return
			}
			if cod != 200 || len(copias) != 1 || conteudo(t, copias[0]) != texto || b.n.config().F5Reorganiza {
				t.Fatal(cod, corpo, copias)
			}
			seguro(false)
			if m, err := b.n.camposConfig(); err != nil || len(m) != 15 { // os dez no lado seguro, os quatro tetos que cada IA herdou e a mudança: o resto segue o padrão
				t.Fatal(m, err)
			}
		})
	}
}

// O arquivo que nem dá para abrir não é trocado.
func TestConfigSemLerNaoGrava(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	arq := b.n.arqConfig()
	if err := os.MkdirAll(arq, 0o755); err != nil { // uma pasta no lugar dele: não dá para ler
		t.Fatal(err)
	}
	if cod, corpo := b.mudar(`{"f5_reorganiza":false}`); cod != 500 || !strings.Contains(corpo, "não gravei a configuração") {
		t.Fatal(cod, corpo)
	}
	if !b.n.config().F5Reorganiza {
		t.Fatal("mudou sem gravar")
	}
}

// O app aberto fica sabendo na hora, uma vez por mudança: a fila lê o arquivo a cada 5 s.
func TestConfigEstragadoChamaATela(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	evs, sair := b.n.Assinar()
	defer sair()
	arq := b.n.arqConfig()
	for i, x := range []struct {
		texto string
		quero int
	}{{`{}`, 0}, {`{`, 1}, {`{}`, 1}} {
		// inteiro de uma vez: o servidor lê sozinho, e o arquivo pego vazio no meio da gravação conta como estragado
		if err := gravarAtomico(arq, x.texto); err != nil {
			t.Fatal(err)
		}
		b.n.config()
		b.n.config()
		n := 0
		for len(evs) > 0 {
			if ev := <-evs; ev.Tipo == "config" {
				n++
			}
		}
		if n != x.quero {
			t.Fatal(i, n)
		}
	}
}

// Ler a configuração com a trava principal na mão não prende o servidor, nem no dia em que o arquivo estraga e a tela é avisada.
func TestConfigEstragadoComATravaNaMao(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	evs, sair := b.n.Assinar()
	defer sair()
	escrever(t, b.n.arqConfig(), `{"fila_ligada":true,}`)
	lida := make(chan Config, 1)
	b.n.trava.Lock()
	go func() { lida <- b.n.config() }()
	select {
	case c := <-lida:
		b.n.trava.Unlock()
		if c.Estragado == "" {
			t.Fatal("o arquivo não está estragado: o teste não prova nada")
		}
	case <-time.After(paciencia):
		b.n.trava.Unlock() // senão o fim do teste também para
		t.Fatal("preso")
	}
	if ev := <-evs; ev.Tipo != "config" {
		t.Fatalf("%+v", ev)
	}
}
