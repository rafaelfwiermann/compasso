package main

// O ajudante novo com as 5 horas do Claude no teto: a regra, e ela funcionando com leitura de uso, relógio e Codex de mentira.

import (
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

var horaTeto = time.Date(2030, 1, 1, 12, 0, 0, 0, time.Local)

func TestTetoDaLeitura(t *testing.T) {
	c := configPadrao
	volta := horaTeto.Add(2 * time.Hour)
	com := func(muda func(*UsoIA, *Config)) tetoClaude {
		u, c := UsoIA{Janelas: []JanelaUso{{Nome: janela5h, Usado: 92, Volta: volta}, {Nome: janelaSemana, Usado: 40}}, Quando: horaTeto}, c
		muda(&u, &c)
		return tetoDaLeitura(u, c)
	}
	for nome, x := range map[string]struct {
		muda  func(*UsoIA, *Config)
		cheio bool
	}{
		"no teto":             {func(*UsoIA, *Config) {}, true},
		"em cima do teto":     {func(u *UsoIA, _ *Config) { u.Janelas[0].Usado = 90 }, true},
		"abaixo":              {func(u *UsoIA, _ *Config) { u.Janelas[0].Usado = 89.9 }, false},
		"o dono subiu o teto": {func(_ *UsoIA, c *Config) { c.UsoTeto5hPct = 95 }, false},
		"leitura velha":       {func(u *UsoIA, _ *Config) { u.Velha = true }, false},
		"leitura que falhou":  {func(u *UsoIA, _ *Config) { u.SemLeitura = "Sem resposta" }, false},
		"leitura desligada":   {func(_ *UsoIA, c *Config) { c.UsoLigado = false }, false},
		"só a semana cheia":   {func(u *UsoIA, _ *Config) { u.Janelas[0].Usado, u.Janelas[1].Usado = 10, 100 }, false},
		"só de um modelo":     {func(u *UsoIA, _ *Config) { u.Janelas[0].Grupo = "Opus" }, false},
	} {
		if got := com(x.muda); got.cheio() != x.cheio {
			t.Errorf("%s: %+v", nome, got)
		}
	}
	// a semana só conta para quem pode ir para o Codex, e as 5 horas vêm antes
	semana := func(u *UsoIA, c *Config) {
		u.Janelas[0].Usado, u.Janelas[1].Usado, c.AjudanteCodex, c.AjudanteCodexNoTeto = 10, 93, true, true
	}
	if got := com(semana); !got.semana || got.frase(horaTeto) != "a semana do Claude está em 93%, e o teto é 90%" {
		t.Errorf("%+v", got)
	}
	if got := com(func(u *UsoIA, c *Config) { semana(u, c); u.Janelas[0].Usado = 95 }); !got.cheio() || got.semana {
		t.Errorf("%+v", got)
	}
	if s := com(func(*UsoIA, *Config) {}).frase(horaTeto); s != "as 5 horas do Claude estão em 92%, e o teto é 90%; volta às 14h" {
		t.Error(s)
	}
	if s := com(func(u *UsoIA, _ *Config) { u.Janelas[0].Volta = time.Time{} }).frase(horaTeto); s != "as 5 horas do Claude estão em 92%, e o teto é 90%" {
		t.Error(s)
	}
}

func TestRegraTeto(t *testing.T) {
	cheio, semana := tetoClaude{usado: 92, teto: 90}, tetoClaude{usado: 92, teto: 90, semana: true}
	com := func(espera, troca, codex bool) Config {
		return Config{FilaLimite5h: espera, AjudanteCodexNoTeto: troca, AjudanteCodex: codex}
	}
	for _, x := range []struct {
		nome                      string
		t                         tetoClaude
		c                         Config
		marcado, examinado, serve bool
		querCodex, querEspera     bool
	}{
		{"com folga", tetoClaude{}, com(true, true, true), true, true, true, false, false},
		{"sem marca", cheio, com(true, true, true), false, false, false, false, true},
		{"marcada", cheio, com(true, true, true), true, true, true, true, false},
		{"marcada, sem saber do Codex", cheio, com(true, true, true), true, false, false, false, true},
		{"marcada, o Codex recusa", cheio, com(true, true, true), true, true, false, false, true},
		{"troca desligada", cheio, com(true, false, true), true, true, true, false, true},
		{"ajudantes em Codex desligados", cheio, com(true, true, false), true, true, true, false, true},
		{"espera desligada, marcada", cheio, com(false, true, true), true, true, true, true, false},
		{"espera desligada, o Codex recusa", cheio, com(false, true, true), true, true, false, false, false},
		{"semana, sem marca", semana, com(true, true, true), false, false, false, false, false},
		{"semana, marcada", semana, com(true, true, true), true, true, true, true, false},
		{"semana, sem saber do Codex", semana, com(true, true, true), true, false, false, false, true},
		{"semana, o Codex recusa", semana, com(true, true, true), true, true, false, false, false},
		{"tudo desligado", cheio, com(false, false, false), true, true, true, false, false},
	} {
		if codex, espera := regraTeto(x.t, x.c, x.marcado, x.examinado, x.serve); codex != x.querCodex || espera != x.querEspera {
			t.Errorf("%s: codex %t, espera %t", x.nome, codex, espera)
		}
	}
}

func TestMarcaNoTeto(t *testing.T) {
	marca, doPadrao := &NoTeto{"gpt-9", "low"}, &NoTeto{"gpt-9", "ultra"}
	tab := comLinhas(LinhaTabela{ID: "sim", Escolha: Escolha{NoTeto: marca}}, LinhaTabela{ID: "nao"})
	tab.Padrao.NoTeto = doPadrao
	da := func(linha string, de ...string) Resolvido {
		r := Resolvido{Linha: linha, De: map[string]string{"cli": "padrão", "modelo": "linha", "effort": "linha"}}
		for i := 0; i < len(de); i += 2 {
			r.De[de[i]] = de[i+1]
		}
		return r
	}
	comSkill := da("sim")
	comSkill.Skills = []string{"pintar"}
	for _, x := range []struct {
		nome   string
		r      Resolvido
		passo  PassoWorkflow
		mcps   []string
		dono   string
		quer   *NoTeto
		porque string
	}{
		{nome: "linha marcada", r: da("sim"), quer: marca},
		{nome: "linha sem marca não herda a do padrão", r: da("nao")},
		{nome: "sem linha, a do padrão", r: Resolvido{De: map[string]string{}}, quer: doPadrao},
		{nome: "o dono pediu a linha", r: da("sim", "linha", "dono"), dono: "usa a linha sim", quer: marca},
		{nome: "o dono pediu o modelo", r: da("sim", "modelo", "dono"), dono: "usa o opus nessa", porque: "o dono pediu com o que ele abre"},
		{nome: "o dono pediu, com o Jev desligado", r: da("sim"), dono: "usa o opus nessa", porque: "o dono pediu com o que ele abre"},
		{nome: "o orquestrador trocou", r: da("sim", "effort", "troca"), porque: "você trocou o que a linha diz"},
		{nome: "passo do workflow", r: da("sim", "modelo", "passo"), passo: PassoWorkflow{Modelo: "opus"}, porque: "o passo do workflow diz com o que ele abre"},
		{nome: "skill", r: comSkill, porque: "a task leva skills, que só existem no Claude"},
		{nome: "mcp", r: da("sim"), mcps: []string{"figma"}, porque: "a task pede MCPs, que só existem no Claude"},
	} {
		if m, porque := marcaNoTeto(tab, x.r, x.passo, x.mcps, x.dono); m != x.quer || porque != x.porque {
			t.Errorf("%s: %v %q", x.nome, m, porque)
		}
	}
}

// ---------- funcionando ----------

type cenaTeto struct {
	*cenaFila
	mu     sync.Mutex
	hora   time.Time
	codex  func(codexFeito)
	evento func(string) eventoJSON
}

// novaCenaTeto: a linha Marcada vai para o Codex no teto, e a Comum espera. O computador está folgado.
func novaCenaTeto(t *testing.T) *cenaTeto {
	t.Helper()
	t.Setenv("CODEX_HOME", "")
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	c := &cenaTeto{hora: horaTeto, codex: instalarCodexFalso(t, codexBom)}
	c.cenaFila = novaCenaFilaCom(t, "app", func(n *Nucleo) {
		n.uso.leitor.instalado = func(ia string) bool { return ia == usoClaude || ia == usoCodex }
		n.uso.leitor.agora = func() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.hora }
	})
	c.evento = c.app()
	m, comum := linha("Marcada"), linha("Comum")
	m.NoTeto = &NoTeto{"gpt-9", "low"}
	grava(t, c.n, comLinhas(m, comum))
	return c
}

func (c *cenaTeto) andar(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.hora = c.hora.Add(d)
}

// usou: um Claude aberto contou quanto já se usou das 5 horas, que voltam daqui a tanto.
func (c *cenaTeto) usou(pct float64, volta time.Duration) {
	c.n.chegaramVivos(usoClaude, []JanelaUso{{Nome: janela5h, Usado: pct, Volta: c.n.horaLimite().Add(volta).UTC()}})
}

func (c *cenaTeto) delegar(linha string, mais map[string]any) (id, resposta string) {
	c.t.Helper()
	id = strings.Fields(deve(c.t, c.orq, "c-prepare-task", map[string]any{"pedido": "Fazer algo"}, "id: "))[1]
	args := map[string]any{"id": id, "task": "# " + id}
	if linha != "" {
		args["linha"] = linha
	}
	for k, v := range mais {
		args[k] = v
	}
	return id, deve(c.t, c.orq, "c-delegate", args, "para "+id)
}

func (c *cenaTeto) tem(texto string, quer ...string) {
	c.t.Helper()
	for _, q := range quer {
		if !strings.Contains(texto, q) {
			c.t.Fatalf("sem %q em %q", q, texto)
		}
	}
}

// abre espera o app receber o pedido de abrir cada um deles, em qualquer ordem, e devolve com que cli/modelo/effort ficaram.
func (c *cenaTeto) abre(codigos ...string) string {
	c.t.Helper()
	exes := map[int64]string{}
	for range codigos {
		ev := c.evento("abrir")
		exes[ev.Agente] = ev.Comando.Exe
	}
	com := map[string]bool{}
	for _, codigo := range codigos {
		a := c.agente(codigo)
		if exe := exes[a.ID]; exe == "" || ehCodex(exe) != (a.CLI == usoCodex) {
			c.t.Fatalf("abriram %v; %s é %+v", exes, codigo, a)
		}
		com[a.CLI+"/"+a.Modelo+"/"+a.Effort] = true
	}
	return strings.Join(slices.Sorted(maps.Keys(com)), " ")
}

const noTeto92 = "as 5 horas do Claude estão em 92%, e o teto é 90%; volta às 14h"

func TestTetoEsperaEAbreNaVolta(t *testing.T) {
	c := novaCenaTeto(t)
	c.usou(89, 2*time.Hour)
	c.delegar("Comum", nil)
	if x := c.abre("A1"); x != "claude/sonnet/medium" {
		t.Fatal(x)
	}
	c.usou(92, 2*time.Hour)
	id, r := c.delegar("Comum", nil)
	if quer := "A2 na fila para " + id + " (claude/sonnet/medium), 1º de 1: " + noTeto92 + ". Ele abre sozinho: não delegue de novo nem fique consultando.\nLinha: Comum."; r != quer {
		t.Fatalf("%q, quero %q", r, quer)
	}
	c.delegar("Comum", nil)
	c.quer("A2 1 limite, A3 2 limite") // sem ninguém trabalhando também: não é aperto do computador
	if f := c.bancada.agente(c.r.WS, c.agente("A2").ID).Fila; f.Volta != horaTeto.Add(2*time.Hour).UTC().Format(time.RFC3339) {
		t.Fatalf("%+v", f)
	}
	c.tem(deve(t, c.orq, "c-status", nil, "na fila"), "fila de ajudantes: "+noTeto92+".\n")

	// no meio, com leitura de agora
	c.andar(119 * time.Minute)
	c.usou(95, time.Minute)
	c.conferirFila()
	c.quer("A2 1 limite, A3 2 limite")

	c.andar(time.Minute)
	c.conferirFila()
	c.quer("")
	if x := c.abre("A2", "A3"); x != "claude/sonnet/medium" {
		t.Fatal(x)
	}
	if ev := c.eventos(); !slices.Equal(ev[len(ev)-2:], []string{"abriu A2", "abriu A3"}) { // na ordem
		t.Fatal(ev)
	}
}

func TestTetoLeituraVelhaNaoSegura(t *testing.T) {
	c := novaCenaTeto(t)
	c.usou(92, 4*time.Hour)
	c.delegar("Comum", nil)
	c.andar(5*time.Minute + usoFolga) // lida a cada 5 min, com agente vivo
	c.conferirFila()
	c.quer("A1 1 limite")
	c.andar(time.Second)
	c.conferirFila()
	c.quer("")
	c.abre("A1")
}

func TestTetoDesligarComGenteNaFila(t *testing.T) {
	for _, desliga := range []string{`{"fila_limite_5h":false}`, `{"uso_ligado":false}`, `{"uso_teto_5h_pct":95}`} {
		c := novaCenaTeto(t)
		c.usou(92, 2*time.Hour)
		c.delegar("Comum", nil)
		c.config(desliga)
		c.conferirFila()
		c.quer("")
		c.abre("A1")
		_, r := c.delegar("Comum", nil)
		c.tem(r, "A2 abrindo para")
	}
}

// A chave do limite não depende da fila do computador.
func TestTetoComAFilaDoComputadorDesligada(t *testing.T) {
	c := novaCenaTeto(t)
	c.config(`{"fila_ligada":false}`)
	c.usou(92, 2*time.Hour)
	_, r := c.delegar("Comum", nil)
	c.tem(r, "A1 na fila", noTeto92)
	c.conferirFila()
	c.quer("A1 1 limite")
}

func TestTetoAbrirAgoraFura(t *testing.T) {
	c := novaCenaTeto(t)
	c.config(`{"ajudante_codex":true,"ajudante_codex_no_teto":true}`)
	c.usou(92, 2*time.Hour)
	c.delegar("Comum", nil)
	if cod, x := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": c.agente("A1").ID}); cod != 200 {
		t.Fatal(cod, x)
	}
	if x := c.abre("A1"); x != "claude/sonnet/medium" {
		t.Fatal(x)
	}
}

func TestTetoVaiParaOCodex(t *testing.T) {
	c := novaCenaTeto(t)
	c.usou(92, 2*time.Hour)
	_, r := c.delegar("Marcada", nil) // de fábrica, não troca
	c.tem(r, "A1 na fila")
	if strings.Contains(r, "Codex") {
		t.Fatal(r)
	}
	// ligada, vale para quem já está na fila; só a troca, sem os ajudantes em Codex, não faz nada
	c.config(`{"ajudante_codex_no_teto":true}`)
	c.conferirFila()
	c.quer("A1 1 limite")
	c.config(`{"ajudante_codex":true}`)
	c.n.conferirFila() // pergunta ao Codex no fundo, e com a resposta confere de novo
	if x := c.abre("A1"); x != "codex/gpt-9/low" {
		t.Fatal(x)
	}
	c.quer("")

	id, r := c.delegar("Marcada", nil)
	c.tem(r, "A2 abrindo para "+id+" (codex/gpt-9/low).", "\nFoi para o Codex, como está marcado na tabela, com as 5 horas do Claude em 92%. A task deve gastar até 5% das 5 horas do Codex, e sobravam 84% até o teto. Você não precisa fazer nada.")
	if x := c.abre("A2"); x != "codex/gpt-9/low" {
		t.Fatal(x)
	}
	if x := c.bancada.agente(c.r.WS, c.agente("A2").ID); x.Escolha != "Linha: Marcada, escolha do orquestrador. Foi para o Codex, como está marcado na tabela, com as 5 horas do Claude em 92%. A task deve gastar até 5% das 5 horas do Codex, e sobravam 84% até o teto" || x.Modelo != "gpt-9" {
		t.Fatalf("%+v", x)
	}
	_, r = c.delegar("Comum", nil)
	c.tem(r, "A3 na fila")
	if strings.Contains(r, "Codex") {
		t.Fatal(r)
	}
	// com folga, a marca não faz nada
	c.andar(2 * time.Hour)
	_, r = c.delegar("Marcada", nil)
	c.tem(r, "A4 abrindo para", "(claude/sonnet/medium)")
	if ev := c.eventos(); fmt.Sprint(ev[:4]) != "[entrou A1 limite abriu A1 limite abriu A2 limite entrou A3 limite]" {
		t.Fatal(ev)
	}
}

func TestTetoPadraoMarcado(t *testing.T) {
	c := novaCenaTeto(t)
	c.config(`{"ajudante_codex":true,"ajudante_codex_no_teto":true}`)
	tab := c.n.tabela("")
	tab.Padrao.NoTeto = &NoTeto{"gpt-9", "ultra"}
	grava(t, c.n, tab)
	c.usou(92, 2*time.Hour)
	sonnet := map[string]any{"cli": "claude", "modelo": "sonnet", "effort": "low"}
	_, r := c.delegar("", sonnet)
	c.tem(r, "(codex/gpt-9/ultra)", "Foi para o Codex")
	sonnet["dono"] = "usa o sonnet nessa"
	_, r = c.delegar("", sonnet)
	c.tem(r, "A2 na fila", "(claude/sonnet/low)", "O dono marcou o Codex para essa hora, mas este não troca: o dono pediu com o que ele abre.")
}

func TestTetoCodexQueNaoPode(t *testing.T) {
	c := novaCenaTeto(t)
	c.config(`{"ajudante_codex":true,"ajudante_codex_no_teto":true}`)
	c.usou(92, 4*time.Hour)
	cheio := codexBom
	cheio.Limite = strings.Replace(limiteSemPago, `"usedPercent":1`, `"usedPercent":97`, 1)
	credito := codexBom
	credito.Limite = strings.Replace(limiteSemPago, "false", "true", 1)
	semana := codexCom(5, 91)
	for i, x := range []struct {
		feito codexFeito
		conf  string
		quer  string
	}{
		{cheio, `{}`, "o limite das 5 horas dele está em 97%, e o teto é 90%"},
		{semana, `{}`, "o limite da semana dele está em 91%, e o teto é 90%; volta em 04/01 às 12h"},
		{codexBom, `{"codex_ligado":false}`, "O Codex está desligado no compasso"},
		{credito, `{"codex_ligado":true}`, "a conta do ChatGPT tem créditos pagos"},
	} {
		c.codex(x.feito)
		c.config(x.conf)
		_, r := c.delegar("Marcada", nil)
		c.tem(r, fmt.Sprintf("A%d na fila", i+1), "as 5 horas do Claude estão em 92%", "Pela tabela ele pode ir para o Codex, mas não agora: "+x.quer, "Abre no que liberar primeiro.")
	}
	c.codex(codexBom)
	c.conferirFila()
	c.quer("A1 1 limite, A2 2 limite, A3 3 limite, A4 4 limite") // a recusa vale uns minutos: cada pergunta abre um programa
	c.andar(valeRecusa)
	c.usou(93, 4*time.Hour-valeRecusa)
	c.n.conferirFila()
	if x := c.abre("A1", "A2", "A3", "A4"); x != "codex/gpt-9/low" {
		t.Fatal(x)
	}
}

// Quem esperava continua esperando no servidor seguinte, antes da primeira leitura dele, e com a marca.
func TestTetoServidorReiniciado(t *testing.T) {
	c := novaCenaTeto(t)
	c.usou(92, 2*time.Hour)
	c.delegar("Comum", nil)
	c.delegar("Marcada", nil)
	volta := func() {
		c.reiniciar(t, func() {})
		c.evento = c.app()
		c.medida(120, 10)
		c.conferirFila()
	}
	volta()
	c.quer("A1 1 limite, A2 2 limite")
	c.config(`{"ajudante_codex":true,"ajudante_codex_no_teto":true}`)
	c.n.conferirFila()
	if x := c.abre("A2"); x != "codex/gpt-9/low" {
		t.Fatal(x)
	}
	c.quer("A1 1 limite")
	// guardada há tempo demais, é uma leitura velha
	c.andar(usoSemAgente + usoFolga + time.Second)
	volta()
	c.quer("")
	c.abre("A1")
}

// ---------- a marca guardada ----------

func TestMarcasDaTabela(t *testing.T) {
	n := nucleoTabela(t)
	escrever(t, n.arqTabela(n.Casa), `{"versao":3,"padrao":{"cli":"claude","modelo":"sonnet","effort":"low","skills":[]},"linhas":[{"id":"velha","titulo":"Velha"}]}`)
	tab := n.tabela("") // de um compasso de antes da marca
	if tab.Versao != 3 || tab.Linhas[0].NoTeto != nil || tab.Padrao.NoTeto != nil {
		t.Fatalf("%+v", tab)
	}
	tab.Linhas[0].NoTeto, tab.Padrao.NoTeto = &NoTeto{"gpt-9", "low"}, &NoTeto{"gpt-9", "ultra"}
	tab = grava(t, n, tab)
	b, _ := os.ReadFile(n.arqTabela(n.Casa))
	if tab.Linhas[0].NoTeto == nil || strings.Contains(string(b), "no_teto") {
		t.Fatalf("%+v %s", tab, b)
	}
	confere := func(quando string, linha, padrao *NoTeto) {
		t.Helper()
		tab := n.tabela("")
		if fmt.Sprint(tab.Linhas[0].NoTeto, tab.Padrao.NoTeto) != fmt.Sprint(linha, padrao) {
			t.Fatalf("%s: %v %v", quando, tab.Linhas[0].NoTeto, tab.Padrao.NoTeto)
		}
	}
	confere("gravou", &NoTeto{"gpt-9", "low"}, &NoTeto{"gpt-9", "ultra"})
	// o compasso antigo salva a tabela só com o que conhece
	escrever(t, n.arqTabela(n.Casa), strings.Replace(string(b), `"titulo": "Velha"`, `"titulo": "Outro nome"`, 1))
	confere("o antigo salvou", &NoTeto{"gpt-9", "low"}, &NoTeto{"gpt-9", "ultra"})
	// tirar a marca e desfazer
	tab = n.tabela("")
	tab.Linhas[0].NoTeto = nil
	tab = grava(t, n, tab)
	confere("tirou", nil, &NoTeto{"gpt-9", "ultra"})
	h := regOk(n.historicoTabela())(t)
	regOk(n.desfazerTabela(tab.Versao, h[0].ID))(t)
	confere("desfez", &NoTeto{"gpt-9", "low"}, &NoTeto{"gpt-9", "ultra"})
	// a que não serve fica de fora, e a tabela continua valendo
	escrever(t, n.arqMarcas(), `{"velha":{"modelo":"gpt 9","effort":"low"},"":{"modelo":"gpt-9","effort":"low"}}`)
	confere("estragada", nil, &NoTeto{"gpt-9", "low"})
	escrever(t, n.arqMarcas(), `lixo`)
	confere("ilegível", nil, nil)

	for quer, m := range map[string]*NoTeto{"no teto: diga o modelo do Codex": {}, "no teto: diga o esforço do Codex": {Modelo: "gpt-9"}, `no teto: "a b" não é um nome válido`: {"a b", "low"}} {
		tab := comLinhas(linha("Banco"))
		tab.Linhas[0].NoTeto = m
		if err := func() error { arrumarTabela(&tab); return validarTabela(tab, Maquina{}) }(); err == nil || err.Error() != "linha 1 (Banco): "+quer {
			t.Error(err)
		}
		tab.Linhas[0].NoTeto, tab.Padrao.NoTeto = nil, m
		if err := validarTabela(tab, Maquina{}); err == nil || err.Error() != "padrão: "+quer {
			t.Error(err)
		}
	}
}
