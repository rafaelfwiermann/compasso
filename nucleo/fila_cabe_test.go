package main

// O Codex só abre a task que cabe: a conta, e ela funcionando com relógio e Codex de mentira.

import (
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

// codexCom: a conta dele com tanto usado; as 5 horas voltam em 2 horas, e a semana em 3 dias.
func codexCom(h5, semana int) codexFeito {
	f := codexBom
	f.Limite = fmt.Sprintf(`{"rateLimits":{"primary":{"usedPercent":%d,"windowDurationMins":300,"resetsAt":%d},"secondary":{"usedPercent":%d,"windowDurationMins":10080,"resetsAt":%d},"credits":{"hasCredits":false,"unlimited":false}}}`,
		h5, horaTeto.Add(2*time.Hour).Unix(), semana, horaTeto.Add(72*time.Hour).Unix())
	f.Modelos = strings.Replace(f.Modelos, `{"reasoningEffort":"low"}`, `{"reasoningEffort":"low"},{"reasoningEffort":"medium"},{"reasoningEffort":"high"}`, 1)
	return f
}

func TestCabeNoCodex(t *testing.T) {
	futuro, depois := horaTeto.Add(time.Hour), horaTeto.Add(2*time.Hour)
	h5 := func(usado float64) JanelaUso { return JanelaUso{Nome: janela5h, Usado: usado, Volta: futuro} }
	sem := func(usado float64) JanelaUso { return JanelaUso{Nome: janelaSemana, Usado: usado, Volta: depois} }
	for _, x := range []struct {
		nome             string
		js               []JanelaUso
		gasto, prometido float64
		so               bool
		quer             string
		volta            time.Time
	}{
		{"sem leitura", nil, 45, 0, true, "", time.Time{}},
		{"72%, a de esforço médio cabe", []JanelaUso{h5(72)}, 15, 0, true, "", time.Time{}},
		{"72%, a de alto não", []JanelaUso{h5(72)}, 25, 0, true, "a task deve gastar até 25% das 5 horas dele, e sobram 18% até o teto; volta às 13h", futuro},
		{"em cima do teto cabe", []JanelaUso{h5(65)}, 25, 0, true, "", time.Time{}},
		{"com os que abriram antes", []JanelaUso{h5(40)}, 15, 40, true, "a task deve gastar até 15% das 5 horas dele, e sobram 10% até o teto, já contando os 40% de quem abriu antes; volta às 13h", futuro},
		{"a conta já passou do teto", []JanelaUso{h5(70)}, 5, 40, true, "a task deve gastar até 5% das 5 horas dele, e sobram 0% até o teto, já contando os 40% de quem abriu antes; volta às 13h", futuro},
		{"a semana no teto", []JanelaUso{h5(5), sem(91)}, 5, 0, true, "o limite da semana dele está em 91%, e o teto é 90%; volta às 14h", depois},
		{"não cabe na semana", []JanelaUso{h5(5), sem(88)}, 25, 0, true, "a task não cabe no que sobra da semana dele, que está em 88%, e o teto é 90%; volta às 14h", depois},
		{"cabe na semana", []JanelaUso{h5(5), sem(86)}, 25, 0, true, "", time.Time{}},
		{"conta só com semana", []JanelaUso{sem(80)}, 45, 0, true, "", time.Time{}},
		{"as duas seguram: a que volta por último", []JanelaUso{h5(95), sem(95)}, 5, 0, true, "o limite da semana dele está em 95%, e o teto é 90%; volta às 14h", depois},
		{"a janela já voltou", []JanelaUso{{Nome: janela5h, Usado: 100, Volta: horaTeto}}, 45, 0, true, "", time.Time{}},
		{"a volta não se sabe", []JanelaUso{{Nome: janela5h, Usado: 95}}, 5, 0, true, "o limite das 5 horas dele está em 95%, e o teto é 90%", time.Time{}},
		{"outra duração só segura no teto", []JanelaUso{{Nome: "30 dias", Usado: 89}}, 45, 90, true, "", time.Time{}},
		{"outra duração no teto", []JanelaUso{{Nome: "30 dias", Usado: 99}}, 5, 0, true, "o limite de 30 dias dele está em 99%, e o teto é 90%", time.Time{}},
		{"o de um modelo não conta", []JanelaUso{{Nome: janela5h, Usado: 100, Grupo: "Spark"}}, 5, 0, true, "", time.Time{}},
		{"desligada, abaixo do teto", []JanelaUso{h5(89), sem(89)}, 45, 90, false, "", time.Time{}},
		{"desligada, no teto", []JanelaUso{h5(90)}, 5, 0, false, "o limite das 5 horas dele está em 90%, e o teto é 90%; volta às 13h", futuro},
	} {
		c := Config{CodexTeto5hPct: 90, CodexTetoSemanaPct: 90, CodexSoSeCouber: x.so}
		if got, volta := cabeNoCodex(x.js, x.gasto, x.prometido, c, horaTeto); got != x.quer || !volta.Equal(x.volta) {
			t.Errorf("%s: %q %v, quero %q %v", x.nome, got, volta, x.quer, x.volta)
		}
	}
	for effort, quer := range map[string]float64{"minimal": 5, "low": 5, "medium": 15, "high": 25, "xhigh": 45, "max": 45, "ultra": 45, "um novo": 45} {
		if got := gastoCodex(effort); got != quer {
			t.Errorf("%s: %v", effort, got)
		}
		if gastoCodex(effort) > usoTetoMinPct { // senão ele nunca abriria, nem com o Codex vazio
			t.Errorf("%s não cabe no menor teto", effort)
		}
	}
}

func TestPrometidoNoCodex(t *testing.T) {
	volta := horaTeto.Add(time.Hour)
	h5 := func(usado float64) JanelaUso { return JanelaUso{Nome: janela5h, Usado: usado, Volta: volta} }
	velha := JanelaUso{Nome: janela5h, Usado: 80, Volta: volta.Add(-5 * time.Hour)}
	for _, x := range []struct {
		nome    string
		abertos []abertoNoCodex
		agora   JanelaUso
		quer    float64
	}{
		{"ninguém", nil, h5(40), 0},
		{"acabou de abrir", []abertoNoCodex{{25, h5(40)}}, h5(40), 25},
		{"já gastou um pedaço", []abertoNoCodex{{25, h5(40)}}, h5(50), 15},
		{"gastou mais que o previsto", []abertoNoCodex{{5, h5(40)}}, h5(60), 0},
		{"dois: desconta desde o mais antigo, uma vez", []abertoNoCodex{{15, h5(50)}, {25, h5(40)}}, h5(55), 25},
		{"a janela renovou: tudo o que se usou é de depois", []abertoNoCodex{{25, velha}}, h5(10), 15},
		{"servidor reiniciado: o gasto inteiro", []abertoNoCodex{{25, JanelaUso{}}}, h5(50), 25},
		{"a hora da volta passou e ele não disse mais nada", []abertoNoCodex{{25, velha}}, velha, 25},
	} {
		if got := prometidoNoCodex(x.abertos, []JanelaUso{x.agora}, horaTeto); got != x.quer {
			t.Errorf("%s: %v, quero %v", x.nome, got, x.quer)
		}
	}
	if got := prometidoNoCodex([]abertoNoCodex{{25, JanelaUso{}}}, nil, horaTeto); got != 25 {
		t.Error("sem leitura:", got)
	}
}

func TestMaisNovas(t *testing.T) {
	v := horaTeto
	lidas := []JanelaUso{{Nome: janela5h, Usado: 50, Volta: v}, {Nome: janelaSemana, Usado: 30, Volta: v}, {Nome: janela5h, Grupo: "Spark", Usado: 1}}
	got := maisNovas(lidas, []JanelaUso{{Nome: janela5h, Usado: 55, Volta: v}, {Nome: janelaSemana, Usado: 20, Volta: v}, {Nome: "30 dias", Usado: 9}, {Nome: janela5h, Grupo: "Spark", Usado: 90}})
	if s := fmt.Sprint(got[0].Usado, got[1].Usado, got[2].Usado, got[3].Usado, len(got)); s != "55 30 1 9 4" || lidas[0].Usado != 50 {
		t.Fatal(s, lidas)
	}
}

// ---------- funcionando ----------

// novaCenaCabe: linhas do Codex por esforço (Leve, Media, Alta), as mesmas marcadas (Leve M…) e uma Comum, do Claude.
func novaCenaCabe(t *testing.T, feito codexFeito) *cenaTeto {
	t.Helper()
	c := novaCenaTeto(t)
	c.codex(feito)
	c.config(`{"ajudante_codex":true,"ajudante_codex_no_teto":true}`)
	ls := []LinhaTabela{linha("Comum")}
	for nome, effort := range map[string]string{"Leve": "low", "Media": "medium", "Alta": "high"} {
		x, m := linha(nome), linha(nome+" M")
		x.CLI, x.Modelo, x.Effort = usoCodex, "gpt-9", effort
		m.NoTeto = &NoTeto{"gpt-9", effort}
		ls = append(ls, x, m)
	}
	grava(t, c.n, comLinhas(ls...))
	return c
}

// conferir a fila até o Codex ter respondido a tudo o que ela perguntou.
func (c *cenaTeto) conferir() {
	c.t.Helper()
	c.n.conferirFila()
	ate(c.t, "o Codex responder", func() bool {
		f := &c.n.tetoFila
		f.mu.Lock()
		defer f.mu.Unlock()
		return len(f.andando) == 0
	})
	c.n.conferirFila()
}

func (c *cenaTeto) usouCodex(pct float64) {
	c.n.chegaramVivos(usoCodex, []JanelaUso{{Nome: janela5h, Usado: pct, Volta: horaTeto.Add(2 * time.Hour).UTC()}})
}

func (c *cenaTeto) fila(codigo string) arvoreFila {
	c.t.Helper()
	f := c.bancada.agente(c.r.WS, c.agente(codigo).ID).Fila
	if f == nil {
		c.t.Fatal(codigo, "não está na fila")
	}
	return *f
}

func TestCodexAbreSoAQueCabe(t *testing.T) {
	c := novaCenaCabe(t, codexCom(72, 55))
	id, r := c.delegar("Alta", nil)
	const porque = "não cabe no Codex agora: a task deve gastar até 25% das 5 horas dele, e sobram 18% até o teto; volta às 14h"
	if quer := "A1 na fila para " + id + " (codex/gpt-9/high), 1º de 1: " + porque + ". Ele abre sozinho: não delegue de novo nem fique consultando.\nLinha: Alta."; r != quer {
		t.Fatalf("%q, quero %q", r, quer)
	}
	if f := c.fila("A1"); f.Motivo != motivoLimiteCodex || f.Porque != porque || f.Volta != horaTeto.Add(2*time.Hour).UTC().Format(time.RFC3339) {
		t.Fatalf("%+v", f)
	}
	c.tem(deve(t, c.orq, "c-status", nil, "na fila"), "fila de ajudantes: "+porque+".\n")
	// a que cabe não espera a de trás
	_, r = c.delegar("Media", nil)
	c.tem(r, "A2 abrindo para", "\nA task deve gastar até 15% das 5 horas do Codex, e sobravam 18% até o teto.")
	if x := c.abre("A2"); x != "codex/gpt-9/medium" {
		t.Fatal(x)
	}
	if x := c.bancada.agente(c.r.WS, c.agente("A2").ID).Escolha; x != "Linha: Media, escolha do orquestrador. A task deve gastar até 15% das 5 horas do Codex, e sobravam 18% até o teto" {
		t.Fatal(x)
	}
	// a do Claude não tem nada com isso
	_, r = c.delegar("Comum", nil)
	c.tem(r, "A3 abrindo para")
	c.abre("A3")

	// no log, os números da conta
	b, err := os.ReadFile(arqLog(c.projeto, time.Now()))
	if err != nil {
		t.Fatal(err)
	}
	c.tem(string(b), `"codex_5h":72`, `"gasto":25`, `"gasto":15`, `"prometido":0`, `"motivo":"limite_codex"`)

	// a volta abre, mesmo sem número novo
	c.andar(2 * time.Hour)
	c.codex(codexCom(0, 55))
	c.conferir()
	if x := c.abre("A1"); x != "codex/gpt-9/high" {
		t.Fatal(x)
	}
}

// Três de uma vez veem as que saíram antes delas, e não o mesmo número.
func TestCodexTresJuntas(t *testing.T) {
	c := novaCenaCabe(t, codexCom(40, 30))
	c.usou(94, 4*time.Hour)
	for i, l := range []string{"Alta M", "Media M", "Media M"} {
		_, r := c.delegar(l, nil)
		if i < 2 {
			c.tem(r, "abrindo para", "Foi para o Codex, como está marcado na tabela, com as 5 horas do Claude em 94%. A task deve gastar até")
		} else {
			c.tem(r, "A3 na fila", "as 5 horas do Claude estão em 94%", "Pela tabela ele pode ir para o Codex, mas não agora: a task deve gastar até 15% das 5 horas dele, "+
				"e sobram 10% até o teto, já contando os 40% de quem abriu antes; volta às 14h. Abre no que liberar primeiro.")
		}
	}
	c.abre("A1", "A2")
	c.quer("A3 1 limite")
	// os abertos gastaram menos do que se esperava, e um saiu
	c.usouCodex(55)
	c.conferir()
	c.quer("A3 1 limite") // 55 + 25 que faltam + 15
	e, a1 := c.reg(c.r.WS), c.agente("A1").ID
	c.n.falhou(e, a1, c.n.abertura(e, a1), "nao_abriu")
	c.conferir()
	if x := c.abre("A3"); x != "codex/gpt-9/medium" {
		t.Fatal(x)
	}

	// juntas na fila, na mesma conferência; iguais, para ser uma pergunta só ao Codex: com duas, a que responde antes abre antes
	c = novaCenaCabe(t, codexCom(95, 30))
	for range 3 {
		c.delegar("Media", nil)
	}
	c.quer("A1 1 limite_codex, A2 2 limite_codex, A3 3 limite_codex")
	c.config(`{"codex_teto_5h_pct":100}`)
	c.codex(codexCom(65, 30))
	c.andar(valeRecusa) // a resposta que segurava vale uns minutos
	c.conferir()
	c.abre("A1", "A2")
	c.quer("A3 1 limite_codex")
	if ev := c.eventos(); strings.Join(ev[len(ev)-2:], ", ") != "abriu A1, abriu A2" {
		t.Fatal(ev)
	}
}

// O defeito que havia: a linha que já é do Codex abria com ele cheio. O teto segura mesmo com a conta e a fila do computador desligadas.
func TestCodexCheioSeguraALinhaDele(t *testing.T) {
	c := novaCenaCabe(t, codexCom(96, 30))
	c.config(`{"codex_so_se_couber":false,"fila_ligada":false}`)
	_, r := c.delegar("Leve", nil)
	c.tem(r, "A1 na fila", "não cabe no Codex agora: o limite das 5 horas dele está em 96%, e o teto é 90%; volta às 14h")
	c.andar(time.Hour)
	c.conferir()
	c.quer("A1 1 limite_codex")
	c.andar(time.Hour)
	c.codex(codexCom(0, 30))
	c.conferir()
	c.abre("A1")
	c.quer("")
}

// Quem espera o Codex abre assim que a configuração que o segura muda, e quem vem depois já segue a nova. Configuração nova entra
// com uma linha.
func TestCodexConfigSoltaQuemEspera(t *testing.T) {
	for _, x := range []struct {
		h5, semana int     // o que o Codex respondeu
		vivo       float64 // o número das 5 horas que chegou depois; 0 = nenhum
		linha      string
		porque     string // por que espera
		muda       string
		depois     string // o segundo, já com a configuração nova
	}{
		{97, 30, 0, "Leve", "o limite das 5 horas dele está em 97%", `{"uso_ligado":false}`, "A2 abrindo para"},                                // sem a leitura, nada espera por ela
		{89, 89, 0, "Alta", "a task não cabe no que sobra da semana dele, que está em 89%", `{"codex_so_se_couber":false}`, "A2 abrindo para"}, // abaixo do teto abre, por mais que gaste
		{50, 30, 80, "Media", "sobram 10% até o teto", `{"codex_teto_5h_pct":95}`, "já contando os 15% de quem abriu antes"},
		{5, 91, 0, "Leve", "o limite da semana dele está em 91%, e o teto é 90%; volta em 04/01 às 12h", `{"codex_teto_semana_pct":95}`, "A2 abrindo para"},
	} {
		t.Run(x.muda, func(t *testing.T) {
			c := novaCenaCabe(t, codexCom(x.h5, x.semana))
			if x.vivo > 0 {
				c.usouCodex(x.vivo)
			}
			_, r := c.delegar(x.linha, nil)
			c.tem(r, "A1 na fila", x.porque)
			c.quer("A1 1 limite_codex")
			c.config(x.muda)
			c.conferir()
			c.abre("A1")
			_, r = c.delegar(x.linha, nil)
			c.tem(r, x.depois)
			// só mudar o teto mantém a conta
			if conta := strings.Contains(r, "deve gastar"); conta != strings.Contains(x.muda, "teto") {
				t.Fatalf("a conta no recibo: %t em %q", conta, r)
			}
		})
	}
}

func TestCodexAbrirAgora(t *testing.T) {
	c := novaCenaCabe(t, codexCom(80, 30))
	c.delegar("Alta", nil)
	c.delegar("Alta", nil)
	if cod, x := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": c.agente("A1").ID}); cod != 200 {
		t.Fatal(cod, x)
	}
	c.abre("A1")
	c.quer("A2 1 limite_codex")
	if x := c.bancada.agente(c.r.WS, c.agente("A1").ID).Escolha; !strings.HasSuffix(x, ". Aberto por “Abrir agora”, sem esperar o limite: pode parar no meio") {
		t.Fatal(x)
	}
	// e pesa na conta dos outros
	c.tem(c.fila("A2").Porque, "sobram 0% até o teto, já contando os 25% de quem abriu antes")
}

// Desligado, sem login ou com crédito pago enquanto espera: continua na fila, com o motivo, e abre quando ele voltar a poder.
func TestCodexDeixouDePoder(t *testing.T) {
	c := novaCenaCabe(t, codexCom(95, 30))
	c.delegar("Leve", nil)
	c.config(`{"codex_ligado":false}`)
	c.conferir()
	if f := c.fila("A1"); f.Motivo != motivoCodex || f.Volta != "" || !strings.HasPrefix(f.Porque, "o Codex não pode abrir agora: O Codex está desligado no compasso") {
		t.Fatalf("%+v", f)
	}
	c.config(`{"codex_ligado":true}`)
	c.conferir()
	c.quer("A1 1 limite_codex")

	credito, semLogin, mudo := codexCom(1, 1), codexCom(1, 1), codexCom(1, 1)
	credito.Limite = strings.Replace(credito.Limite, "false", "true", 1)
	semLogin.Conta = `{"account":null}`
	mudo.Limite = ""
	for _, x := range []struct {
		feito codexFeito
		quer  string
	}{{credito, "a conta do ChatGPT tem créditos pagos"}, {semLogin, "o Codex não está conectado"}, {mudo, "a versão instalada do Codex não respondeu"}} {
		c.codex(x.feito)
		c.andar(valeRecusa)
		c.conferir()
		if f := c.fila("A1"); f.Motivo != motivoCodex || !strings.Contains(f.Porque, x.quer) {
			t.Fatalf("%+v", f)
		}
	}
	c.codex(codexCom(1, 1))
	c.andar(valeRecusa)
	c.conferir()
	c.abre("A1")
}

// O servidor seguinte não sabe em quanto estavam as 5 horas quando cada um abriu: conta o gasto inteiro deles.
func TestCodexServidorReiniciado(t *testing.T) {
	c := novaCenaCabe(t, codexCom(50, 30))
	c.delegar("Alta", nil)
	c.abre("A1")
	c.delegar("Alta", nil)
	c.quer("A2 1 limite_codex")
	c.reiniciar(t, func() {})
	c.evento = c.app()
	c.medida(120, 10)
	c.conferir()
	c.quer("A2 1 limite_codex")
	c.tem(c.fila("A2").Porque, "sobram 15% até o teto, já contando os 25% de quem abriu antes")
}

func TestSemanaDoClaudeNoTeto(t *testing.T) {
	c := novaCenaCabe(t, codexCom(60, 30))
	c.n.chegaramVivos(usoClaude, []JanelaUso{{Nome: janela5h, Usado: 10, Volta: horaTeto.Add(time.Hour).UTC()}, {Nome: janelaSemana, Usado: 92, Volta: horaTeto.Add(72 * time.Hour).UTC()}})
	_, r := c.delegar("Alta M", nil)
	c.tem(r, "A1 abrindo para", "(codex/gpt-9/high)", "\nFoi para o Codex, como está marcado na tabela, com a semana do Claude em 92%. A task deve gastar até 25% das 5 horas do Codex, e sobravam 30% até o teto. Você não precisa fazer nada.")
	// sem marca, ninguém espera dias; a marcada que não cabe também não
	_, r = c.delegar("Comum", nil)
	c.tem(r, "A2 abrindo para", "(claude/sonnet/medium)")
	_, r = c.delegar("Alta M", nil)
	c.tem(r, "A3 abrindo para", "(claude/sonnet/medium)", "\nAbriu no Claude mesmo com a semana do Claude em 92%, porque o Codex não podia: a task deve gastar até 25%")
	c.abre("A1", "A2", "A3")
	// a troca desligada volta ao que era
	c.config(`{"ajudante_codex_no_teto":false}`)
	_, r = c.delegar("Alta M", nil)
	c.tem(r, "A4 abrindo para", "(claude/sonnet/medium)")
	if strings.Contains(r, "semana") {
		t.Fatal(r)
	}
	// e, com ela ligada, o teto das 5 horas continua segurando
	c.config(`{"ajudante_codex_no_teto":true}`)
	c.usou(95, time.Hour)
	_, r = c.delegar("Comum", nil)
	c.tem(r, "A5 na fila", "as 5 horas do Claude estão em 95%")
}

// O membro de um time em Codex também só abre se couber, e não troca de IA.
func TestTimeNoCodexSoSeCouber(t *testing.T) {
	c := novaCenaCabe(t, codexCom(88, 30))
	x := timeSite()
	x.Membros[1].CLI, x.Membros[1].Modelo, x.Membros[1].Effort = "codex", "gpt-9", "low"
	salvarTime(t, c.n, x)
	abrirSite(t, c.orq, "Time")
	c.abre("A1")
	c.quer("A2 1 limite_codex")
	c.andar(2 * time.Hour)
	c.codex(codexCom(0, 30))
	c.conferir()
	if s := c.abre("A2"); s != "codex/gpt-9/low" {
		t.Fatal(s)
	}
}
