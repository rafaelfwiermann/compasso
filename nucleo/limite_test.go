package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

const (
	voltouNaHora  = "Your claude.ai usage limit has reset. Continue the task you were working on when the limit was reached; do not repeat work that is already complete."
	voltouAntes   = "Your claude.ai usage is available again before the usage-limit reset. Continue the task you were working on when the limit was reached; do not repeat work that is already complete."
	rateLimitErro = "rate_limit"
)

// Registros na forma que o Claude Code 2.1.337 a 2.1.357 grava.
func regNota(nota any, em time.Time) string {
	return reg("user", map[string]any{"isMeta": true, "usageLimitNote": nota, "timestamp": em.UTC().Format(time.RFC3339Nano),
		"message": map[string]any{"role": "user", "content": "[nota do limite]"}})
}

func regCota(volta any, em time.Time) string {
	return reg("assistant", map[string]any{"error": rateLimitErro, "isApiErrorMessage": true, "timestamp": em.UTC().Format(time.RFC3339Nano),
		"quotaLimits": map[string]any{"status": "rejected", "resetsAt": volta, "rateLimitType": "five_hour"},
		"message":     map[string]any{"id": "m", "content": []any{map[string]any{"type": "text", "text": "You've hit your 5-hour limit"}}}})
}

// regTela: o que o Claude Code escreve na tela, fora da conversa.
func regTela(texto string, em time.Time) string {
	return reg("system", map[string]any{"subtype": "informational", "content": texto, "timestamp": em.UTC().Format(time.RFC3339Nano)})
}

const (
	telaArmada    = "Usage limit reached · set to continue automatically at 11:30pm"
	telaCancelada = "Automatic continue cancelled · /rate-limit-options to wait again"
	telaDesistiu  = "Automatic continue stopped after repeated usage-limit hits · /rate-limit-options to choose what to do next"
	telaVoltou    = "Usage limit reset · Continuing automatically"
	telaMenu      = "<local-command-stdout>Claude Code will continue automatically at 11:30pm. Keep this session open; it may still pause for permission prompts.</local-command-stdout>"
)

func TestLerLimite(t *testing.T) {
	agora := time.Date(2026, 12, 22, 23, 20, 0, 0, time.UTC)
	ha := func(d time.Duration) time.Time { return agora.Add(-d) }
	volta := agora.Add(10 * time.Minute)
	pouco, depois := ha(5*time.Minute), ha(4*time.Minute)
	nota, cota := regNota("wrap_up", pouco), regCota(volta.Unix(), pouco)
	fala := func(em time.Time) string {
		return strings.Replace(regTexto("feito"), horaTeste, em.Format(time.RFC3339), 1)
	}
	menu := strings.NewReplacer(`\u003c`, "<", `\u003e`, ">").Replace( // o Claude Code não escapa
		reg("user", map[string]any{"timestamp": depois.Format(time.RFC3339), "message": map[string]any{"role": "user", "content": telaMenu}}))
	nada, passou := leituraLimite{}, func(em time.Time) leituraLimite { return leituraLimite{situacao: limiteVoltou, em: em} }
	parado := func(situacao string, em, volta time.Time) leituraLimite {
		return leituraLimite{situacao: situacao, em: em, volta: volta}
	}
	armada := func(em, volta time.Time) leituraLimite {
		return leituraLimite{situacao: limiteEsperando, armada: true, em: em, volta: volta}
	}
	for nome, c := range map[string]struct {
		linhas []string
		quero  leituraLimite
	}{
		"vazia":                                 {nil, nada},
		"sem limite":                            {[]string{fala(pouco)}, passou(pouco)},
		"nota":                                  {[]string{nota, fala(depois)}, parado(limiteEsperando, pouco, time.Time{})},
		"nota e espera":                         {[]string{nota, fala(depois), regTela(telaArmada, depois)}, armada(depois, time.Time{})},
		"nota e volta":                          {[]string{nota, regNota("release", depois), fala(depois)}, passou(depois)},
		"voltou e acabou de novo":               {[]string{regNota("wrap_up", ha(time.Hour)), regNota("release", ha(50*time.Minute)), nota}, parado(limiteEsperando, pouco, time.Time{})},
		"nota e depois o erro":                  {[]string{nota, cota}, parado(limiteEsperando, pouco, volta)},
		"erro e espera":                         {[]string{cota, regTela(telaArmada, pouco)}, armada(pouco, volta)},
		"cancelada":                             {[]string{cota, regTela(telaArmada, pouco), regTela(telaCancelada, depois)}, parado(limiteCancelada, depois, volta)},
		"cancelada, e escolheu esperar no menu": {[]string{cota, regTela(telaCancelada, pouco), menu}, armada(depois, volta)},
		"cancelada, e o dono escreveu no limite": {[]string{cota, regTela(telaArmada, pouco), regTela(telaCancelada, pouco), regUser("human", "continue"), regCota(volta.Unix(), depois)},
			parado(limiteCancelada, depois, volta)},
		"desistiu, na ordem de verdade": {[]string{regCota(volta.Unix(), pouco), regTela(telaVoltou, pouco), regUser("auto-continuation", voltouNaHora), regTela(telaDesistiu, pouco), regCota(volta.Unix(), depois)},
			leituraLimite{situacao: limiteParou, motivo: "o limite acabou várias vezes seguidas", em: depois, volta: volta}},
		"cancelada, trabalhou e acabou de novo":  {[]string{cota, regTela(telaCancelada, pouco), fala(pouco), regCota(volta.Unix(), depois)}, parado(limiteEsperando, depois, volta)},
		"o dono escreveu no limite sem cancelar": {[]string{nota, regTela(telaArmada, pouco), regUser("human", "continue"), regCota(volta.Unix(), depois)}, parado(limiteEsperando, depois, volta)},
		"desistiu": {[]string{cota, regTela(telaDesistiu, depois)},
			leituraLimite{situacao: limiteParou, motivo: "o limite acabou várias vezes seguidas", em: depois, volta: volta}},
		"cancelada, e um comando de fundo o acordou": {[]string{nota, fala(pouco), regTela(telaCancelada, pouco), regUser("", fimDaTarefa), fala(depois)},
			parado(limiteCancelada, pouco, time.Time{})},
		"continuou":                                {[]string{cota, regTela(telaArmada, pouco), regTela(telaVoltou, depois), regUser("", voltouNaHora)}, passou(depois)},
		"continuou e acabou de novo":               {[]string{cota, regTela(telaVoltou, pouco), regCota(volta.Unix(), depois)}, parado(limiteEsperando, depois, volta)},
		"trabalhou depois do erro":                 {[]string{cota, regTela(telaArmada, pouco), fala(depois)}, passou(depois)},
		"compactou depois da nota":                 {[]string{nota, reg("user", map[string]any{"isCompactSummary": true}), fala(depois)}, passou(depois)},
		"nota de outra janela, e nada depois dela": {[]string{regNota("wrap_up", ha(6*time.Hour)), fala(ha(6*time.Hour - time.Minute))}, nada},
		"nota de outra janela":                     {[]string{regNota("wrap_up", ha(6*time.Hour)), fala(depois)}, passou(depois)},
		"nota velha e espera de pé":                {[]string{regNota("wrap_up", ha(6*time.Hour)), fala(ha(6 * time.Hour)), regTela(telaArmada, ha(6*time.Hour))}, armada(ha(6*time.Hour), time.Time{})},
		"nota nova desconhecida":                   {[]string{nota, regNota("outra", depois)}, nada},
		"nota que virou objeto":                    {[]string{nota, regNota(map[string]any{"tipo": "wrap_up"}, depois)}, nada},
		"hora que virou texto":                     {[]string{regCota("23:30", pouco)}, parado(limiteEsperando, pouco, time.Time{})},
		"hora em milissegundos":                    {[]string{regCota(volta.UnixMilli(), pouco)}, parado(limiteEsperando, pouco, time.Time{})},
		"tela com outro texto":                     {[]string{cota, regTela("Conversation recap", depois)}, parado(limiteEsperando, pouco, volta)},
		"linha estragada":                          {[]string{nota, `{"usageLimitNote":`}, parado(limiteEsperando, pouco, time.Time{})},
		"o modelo citou o campo":                   {[]string{regTexto(`"usageLimitNote":"wrap_up" e "error":"rate_limit"`)}, passou(hora(horaTeste))},
		"o dono citou a tela":                      {[]string{cota, regUser("human", telaCancelada)}, parado(limiteEsperando, pouco, volta)},
		"subagente dentro do mesmo":                {[]string{strings.Replace(nota, `"isSidechain":false`, `"isSidechain":true`, 1)}, nada},
		"nota sem hora não se aceita":              {[]string{strings.Replace(nota, `"timestamp"`, `"outro"`, 1)}, nada},
	} {
		txt := strings.Join(append(c.linhas, ""), "\n")
		q, err := lerLimite(strings.NewReader(txt), int64(len(txt)), agora)
		iguais := q.em.Equal(c.quero.em) && q.volta.Equal(c.quero.volta)
		q.em, q.volta = c.quero.em, c.quero.volta
		if err != nil || !iguais || q != c.quero {
			t.Errorf("%s: %+v, quero %+v (horas iguais: %t), erro %v", nome, q, c.quero, iguais, err)
		}
	}
}

func hora(s string) time.Time {
	h, _ := time.Parse(time.RFC3339, s)
	return h
}

func TestDescreverLimite(t *testing.T) {
	agora := time.Date(2026, 12, 22, 23, 20, 0, 0, time.Local)
	logo := agora.Add(10 * time.Minute)
	espera := func(sozinho bool, volta time.Time) limiteAgente {
		return limiteAgente{situacao: limiteEsperando, sozinho: sozinho, volta: volta}
	}
	for _, c := range []struct {
		l            limiteAgente
		curto, texto string
	}{
		{espera(true, time.Time{}), "continua sozinho",
			"parou pelo limite da conta e continua sozinho quando ele voltar. Não feche nem delegue de novo."},
		{espera(true, logo), "continua sozinho às 23h30",
			"parou pelo limite da conta e continua sozinho quando ele voltar, às 23h30. Não feche nem delegue de novo."},
		{espera(true, agora.Add(-20*time.Minute)), "continua sozinho em instantes; o limite voltou às 23h",
			"parou pelo limite da conta, que voltou às 23h, e continua sozinho em instantes. Não feche nem delegue de novo."},
		{espera(true, agora.Add(100*time.Minute)), "continua sozinho em 23/12 às 01h",
			"parou pelo limite da conta e continua sozinho quando ele voltar, em 23/12 às 01h. Não feche nem delegue de novo."},
		{espera(false, time.Time{}), "espera você mandar continuar (c-continue)",
			"parou pelo limite da conta e espera você mandar continuar (c-continue)."},
		{espera(false, logo), "espera você mandar continuar (c-continue); o limite volta às 23h30",
			"parou pelo limite da conta e espera você mandar continuar (c-continue). O limite volta às 23h30."},
		{espera(false, agora.Add(-20*time.Minute)), "espera você mandar continuar (c-continue); o limite voltou às 23h",
			"parou pelo limite da conta e espera você mandar continuar (c-continue). O limite voltou às 23h."},
		{espera(false, agora.Add(4*24*time.Hour+40*time.Minute)), "espera você mandar continuar (c-continue); o limite volta em 27/12 às 00h",
			"parou pelo limite da conta, que só volta em 27/12 às 00h. Faltando mais de 24 horas ele não continua sozinho: espera você mandar continuar (c-continue)."},
		{limiteAgente{situacao: limiteEnter}, "o limite voltou; espera você mandar continuar (c-continue)",
			"parou pelo limite da conta e não continuou sozinho: o limite voltou com o computador dormindo. Chame c-continue para ele seguir. Não feche nem delegue de novo."},
		{limiteAgente{situacao: limiteCancelada, volta: logo}, "a espera foi cancelada no terminal dele; espera você mandar continuar (c-continue); o limite volta às 23h30",
			"parou pelo limite da conta e não continua sozinho: a espera foi cancelada no terminal dele. Ele espera você mandar continuar (c-continue). O limite volta às 23h30."},
		{limiteAgente{situacao: limiteParou, motivo: "o login mudou"}, "o login mudou; espera você mandar continuar (c-continue)",
			"parou pelo limite da conta e não continua sozinho: o login mudou. Ele espera você mandar continuar (c-continue)."},
		{limiteAgente{situacao: limiteParou, compasso: true, volta: logo}, "o compasso o faz continuar quando o limite voltar, às 23h30",
			"parou pelo limite da conta, que só volta às 23h30. O compasso o faz continuar depois disso. Não feche nem delegue de novo."},
		{limiteAgente{situacao: limiteParou, compasso: true, volta: agora.Add(-20 * time.Minute)}, "o compasso o faz continuar em instantes; o limite voltou às 23h",
			"parou pelo limite da conta, que voltou às 23h, e o compasso o faz continuar em instantes. Não feche nem delegue de novo."},
		{limiteAgente{situacao: limiteParou}, "o Claude Code desistiu de esperar; espera você mandar continuar (c-continue)",
			"parou pelo limite da conta e não continua sozinho: o Claude Code desistiu de esperar. Ele espera você mandar continuar (c-continue)."},
	} {
		if curto, texto := c.l.descrever(agora); curto != c.curto || texto != c.texto {
			t.Errorf("%q\n%q", curto, texto)
		}
	}
}

func TestContinuacaoLimite(t *testing.T) {
	for _, s := range []string{voltouNaHora, "\n" + voltouAntes} {
		if !continuacaoLimite(s) || !automatico(s) {
			t.Error("não reconheceu:", s)
		}
	}
	for _, s := range []string{"", "continue", "Your claude.ai usage is high", "O que quer dizer: " + voltouNaHora} {
		if continuacaoLimite(s) {
			t.Error("tomou como automática:", s)
		}
	}
}

// conversa troca o que está escrito na conversa do ajudante.
func (c cenaParado) conversa(linhas ...string) {
	c.b.t.Helper()
	escrever(c.b.t, filepath.Join(c.b.n.Casa, ".claude", "projects", "p", fmt.Sprintf("aj-%d.jsonl", c.a.Num)), strings.Join(append(linhas, ""), "\n"))
}

func (c cenaParado) ocupado() bool {
	_, t := c.b.n.turnoConversa(c.b.reg(c.r.WS), c.a.ID)
	return t.ocupado
}

func TestParadoPeloLimite(t *testing.T) {
	const desligada = `{"limite_continuar":false}`
	stop := func(c cenaParado) { c.disparar("Stop", fundo()) }
	erro := func(c cenaParado) { c.disparar("StopFailure", map[string]any{"error": rateLimitErro}) }
	em := time.Now().Add(time.Minute)       // os casos rodam juntos: tem de ser depois de cada agente abrir
	volta := time.Now().Add(26 * time.Hour) // longe da virada do dia não dá para garantir: a hora exata está no TestDescreverLimite
	for nome, c := range map[string]struct {
		config []string
		linhas []string
		fazer  func(cenaParado)
		quero  string
		status string
	}{
		"encerrou avisado": {nil, []string{regNota("wrap_up", em), regTexto("parei")}, stop,
			"A1 parou pelo limite da conta e continua sozinho quando ele voltar. Não feche nem delegue de novo.", "(continua sozinho)"},
		"erro sem hora": {nil, nil, erro,
			"A1 parou pelo limite da conta e continua sozinho quando ele voltar. Não feche nem delegue de novo.", "(continua sozinho)"},
		"erro com hora": {nil, []string{regCota(time.Now().Add(time.Hour).Unix(), em)}, erro,
			"A1 parou pelo limite da conta e continua sozinho quando ele voltar, ", "(continua sozinho "},
		"erro com fundo aberto": {nil, nil, func(c cenaParado) {
			c.disparar("PostToolUse", map[string]any{"tool_name": "Bash", "tool_response": map[string]any{"backgroundTaskId": "b1"}})
			erro(c)
		}, "A1 parou pelo limite da conta e continua sozinho", "continua sozinho"},
		"semana": {nil, []string{regCota(volta.Unix(), em)}, erro,
			"A1 parou pelo limite da conta, que só volta " + horaVolta(volta, time.Now()) + ". Faltando mais de 24 horas", "espera você mandar continuar (c-continue)"},
		"desligada": {[]string{desligada}, []string{regNota("wrap_up", em)}, stop,
			"A1 parou pelo limite da conta e espera você mandar continuar (c-continue).", "(espera você mandar continuar (c-continue))"},
		// desligar depois de aberto não muda o que o Claude Code dele vai fazer
		"desligada depois de abrir": {nil, nil, func(c cenaParado) { c.b.mudar(desligada); erro(c) }, "continua sozinho quando ele voltar", "continua sozinho"},
		"voltou e parou por outra razão": {nil, []string{regNota("wrap_up", em), regNota("release", em), regTexto("fiz metade")}, stop,
			"A1 parou sem entregar (terminou o turno e ficou parado)", "(terminou o turno e ficou parado)"},
		"formato desconhecido": {nil, []string{regNota(map[string]any{"x": 1}, em), "lixo"}, stop,
			"A1 parou sem entregar (terminou o turno e ficou parado)", "(terminou o turno e ficou parado)"},
		"outro erro no limite": {nil, []string{regNota("wrap_up", em)}, func(c cenaParado) { c.disparar("StopFailure", map[string]any{"error": "server_error"}) },
			"A1 parou sem entregar (erro no servidor da API)", "(erro no servidor da API)"},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			cena := novaCenaParado(t, c.config...)
			cena.conversa(c.linhas...)
			c.fazer(cena)
			if txt := cena.avisos(); !strings.Contains(txt, "[orq:001] parado — ") || !strings.Contains(txt, c.quero) {
				t.Fatalf("aviso: %q, quero %q", txt, c.quero)
			}
			deve(t, cena.orq, "c-status", nil, c.status)
			if txt := cena.avisos(); txt != "" {
				t.Fatalf("repetiu: %q", txt)
			}
		})
	}
}

// A conversa que não se consegue ler não esconde a parada.
func TestParadoSemConversa(t *testing.T) {
	c := novaCenaParado(t)
	if err := os.Remove(filepath.Join(c.b.n.Casa, ".claude", "projects", "p", "aj-1.jsonl")); err != nil {
		t.Fatal(err)
	}
	c.disparar("Stop", fundo())
	if txt := c.avisos(); !strings.Contains(txt, "A1 parou sem entregar (terminou o turno") {
		t.Fatal(txt)
	}
}

// O limite volta e o ajudante segue: não é o dono falando, e a parada seguinte ainda avisa.
func TestContinuacaoNaoSilencia(t *testing.T) {
	for _, texto := range []string{voltouNaHora, voltouAntes} {
		c := novaCenaParado(t)
		c.disparar("StopFailure", map[string]any{"error": rateLimitErro})
		c.avisos()
		_, antes := c.b.n.turnoConversa(c.b.reg(c.r.WS), c.a.ID)
		c.disparar("UserPromptSubmit", map[string]any{"prompt": texto})
		if _, depois := c.b.n.turnoConversa(c.b.reg(c.r.WS), c.a.ID); !depois.ocupado || depois.recebida != antes.recebida {
			t.Fatalf("%+v → %+v", antes, depois)
		}
		deve(t, c.orq, "c-status", nil, "0 parado(s)")
		c.disparar("Stop", fundo())
		if txt := c.avisos(); !strings.Contains(txt, "A1 parou sem entregar (terminou o turno") {
			t.Fatalf("silenciou: %q", txt)
		}
	}
}

// Quem já entregou não volta a trabalhar, e não fica como ocupado; o reaberto, que conversa com o dono, volta.
func TestContinuacaoDeQuemEntregou(t *testing.T) {
	c := novaCenaParado(t)
	entregar := func() {
		aj := conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
		deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
	}
	continuar := func() (int, string) {
		return c.b.post(strings.TrimPrefix(c.hooks["UserPromptSubmit"], c.b.srv.URL),
			map[string]any{"hook_event_name": "UserPromptSubmit", "prompt": voltouNaHora})
	}
	entregar()
	c.disparar("StopFailure", map[string]any{"error": rateLimitErro})
	if cod, corpo := continuar(); cod != 200 || !strings.Contains(corpo, `"decision":"block"`) || !strings.Contains(corpo, "a task deste ajudante já acabou") {
		t.Fatal(cod, corpo)
	}
	if c.ocupado() {
		t.Fatal("ficou ocupado: nenhum Stop viria")
	}
	// só a continuação é barrada: o dono e o fim de um comando de fundo passam
	c.disparar("UserPromptSubmit", map[string]any{"prompt": fimDaTarefa})
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "continue"})

	c.b.encerrar(c.r.WS, c.a.ID)
	c = c.reabrir()
	c.disparar("StopFailure", map[string]any{"error": rateLimitErro})
	if cod, corpo := continuar(); cod != 204 || corpo != "" || !c.ocupado() {
		t.Fatal("reaberto:", cod, corpo)
	}
}

// Os dois papéis levam a opção como ela está na abertura; ligada é o padrão.
func TestLimiteNoSettings(t *testing.T) {
	for _, liga := range []bool{true, false} {
		c := novaCenaParado(t, fmt.Sprintf(`{"limite_continuar":%t}`, liga))
		for _, dir := range []string{c.r.Dir, filepath.Join(c.b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", c.id, "A1")} {
			var s map[string]any
			if err := lerJSON(filepath.Join(dir, "settings.json"), &s); err != nil || s["autoContinueAtUsageLimit"] != liga {
				t.Fatal(dir, s["autoContinueAtUsageLimit"], err)
			}
		}
	}
	if !configPadrao.LimiteContinuar {
		t.Fatal("o padrão é ligado")
	}
}

// ---------- a situação na árvore ----------

// limite do agente como a tela o vê: "situação sozinho", com a hora se houver; "" = o campo não veio.
func (c cenaParado) limite(id int64) string {
	c.b.t.Helper()
	l := c.b.agente(c.r.WS, id).Limite
	if l == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprintf("%s %t %s", l.Situacao, l.Sozinho, l.Volta))
}

func (c cenaParado) quero(situacao string) {
	c.b.t.Helper()
	if x := c.limite(c.a.ID); x != situacao {
		c.b.t.Fatalf("limite %q, quero %q", x, situacao)
	}
}

// olhar deixa passar uma olhada à conversa, sem vencer a tolerância do aviso (que é menor no teste).
func (c cenaParado) olhar() {
	c.b.t.Helper()
	c.rel.vencer(c.b.n, func(d time.Duration) bool { return d == olharLimiteCada })
}

func (c cenaParado) notificar(tipo, texto string) {
	c.b.t.Helper()
	c.disparar("Notification", map[string]any{"notification_type": tipo, "message": texto})
}

// reiniciar: outro servidor no lugar deste, com os agentes vivos.
func (c cenaParado) reiniciar() cenaParado {
	c.b.t.Helper()
	c.b.parar()
	rel := &relogioFake{}
	b := novaBancada(c.b.t, c.b.n.Casa, c.b.projeto, func(n *Nucleo) {
		n.Tolerancia, n.Depois = toleranciaTeste, rel.depois
		if c.ajustar != nil {
			c.ajustar(n)
		}
	})
	if _, err := b.n.espaco(b.projeto); err != nil {
		b.t.Fatal(err)
	}
	c.b, c.rel = b, rel
	c.orq = conectar(b.t, b.srv.URL, b.projeto, fmt.Sprint(c.r.Agente))
	c.hooks = hooksDe(b, c.settingsAjudante())
	return c
}

func (c cenaParado) bater() {
	c.b.t.Helper()
	c.disparar("StopFailure", map[string]any{"error": rateLimitErro})
}

func (c cenaParado) continuar() {
	c.b.t.Helper()
	c.disparar("UserPromptSubmit", map[string]any{"prompt": voltouNaHora})
}

func TestLimiteNaArvore(t *testing.T) {
	c := novaCenaParado(t)
	evento := c.b.app()
	muda := func() {
		t.Helper()
		if ev := evento("limite"); ev.Agente != c.a.ID || ev.WS != c.r.WS {
			t.Fatalf("%+v", ev)
		}
	}
	c.quero("")
	c.bater()
	c.quero("esperando true") // na hora, ainda sem ler a conversa
	muda()
	volta := time.Now().Add(time.Hour).Truncate(time.Second)
	hora := " " + volta.Format(time.RFC3339)
	c.conversa(regCota(volta.Unix(), time.Now()), regTela(telaArmada, time.Now()))
	c.olhar()
	c.quero("esperando true" + hora)
	muda()
	if txt := c.avisos(); !strings.Contains(txt, "continua sozinho quando ele voltar, ") {
		t.Fatal(txt)
	}
	deve(t, c.orq, "c-status", nil, "parado pelo limite da conta: A1 (task "+c.id+") há ")

	// o Esc não dá hook: só a conversa conta
	c.conversa(regCota(volta.Unix(), time.Now()), regTela(telaArmada, time.Now()), regTela(telaCancelada, time.Now()))
	c.olhar()
	c.quero("cancelada false" + hora)
	muda()
	if txt := c.avisos(); strings.Count(txt, "A1 parou pelo limite da conta e não continua sozinho: a espera foi cancelada") != 1 {
		t.Fatal(txt)
	}
	deve(t, c.orq, "c-status", nil, "(a espera foi cancelada no terminal dele; espera você mandar continuar (c-continue); o limite volta ")
	c.olhar()
	if txt := c.avisos(); txt != "" {
		t.Fatal("repetiu:", txt)
	}

	c.disparar("UserPromptSubmit", map[string]any{"prompt": "continue"})
	c.quero("")
	muda()
	c.olhar() // a conversa ainda não tem a mensagem dele
	c.quero("")
	deve(t, c.orq, "c-status", nil, "0 parado(s)")
}

// O modelo avisado encerra o turno sem erro: quem conta é a nota na conversa.
func TestLimitePelaNota(t *testing.T) {
	c := novaCenaParado(t)
	c.conversa(regNota("wrap_up", time.Now()), regTexto("parei"))
	c.disparar("Stop", fundo("b1"))
	c.olhar()
	c.quero("esperando true")
	c.disparar("UserPromptSubmit", map[string]any{"prompt": fimDaTarefa}) // o comando de fundo o acorda no meio do limite
	c.quero("")
	c.disparar("Stop", fundo())
	c.olhar()
	c.quero("esperando true")
	c.conversa(regNota("wrap_up", time.Now()), regTexto("parei"), regNota("release", time.Now()), regTexto("acabei"))
	c.continuar()
	c.disparar("Stop", fundo())
	c.olhar()
	c.quero("")
}

func TestLimiteNotificado(t *testing.T) {
	const desistiu = "Automatic continue stopped after repeated usage-limit hits"
	parado := func(t *testing.T) cenaParado {
		c := novaCenaParado(t)
		c.bater()
		c.avisos()
		return c
	}
	t.Run("falta um Enter", func(t *testing.T) {
		c := parado(t)
		c.conversa(regCota(time.Now().Add(time.Hour).Unix(), time.Now().Add(-time.Second)))
		c.notificar(avisoEnter, "x")
		c.notificar(avisoEnter, "x")
		c.quero("falta-enter false")
		if txt := c.avisos(); strings.Count(txt, "parado — ") != 1 || !strings.Contains(txt, "Chame c-continue para ele seguir.") {
			t.Fatal(txt)
		}
		c.olhar() // a conversa ainda diz que ele espera
		if x := c.limite(c.a.ID); !strings.HasPrefix(x, "falta-enter false") {
			t.Fatal(x)
		}
		c.notificar(avisoVoltou, "x")
		c.continuar()
		c.quero("")
		c.notificar(avisoEnter, "x") // atrasado
		c.quero("")
		if txt := c.avisos(); txt != "" {
			t.Fatal(txt)
		}
	})
	t.Run("desistiu", func(t *testing.T) {
		c := parado(t)
		c.notificar(avisoDesistiu, desistiu)
		c.notificar(avisoDesistiu, desistiu)
		c.quero("parou false")
		if txt := c.avisos(); strings.Count(txt, "parado — ") != 1 || !strings.Contains(txt, "não continua sozinho: o limite acabou várias vezes seguidas.") {
			t.Fatal(txt)
		}
	})
	// o aviso de parado ainda não tinha saído: um só, já com a situação nova
	t.Run("desistiu antes do aviso", func(t *testing.T) {
		c := novaCenaParado(t)
		c.bater()
		c.notificar(avisoDesistiu, desistiu)
		if txt := c.avisos(); strings.Count(txt, "parado — ") != 1 || !strings.Contains(txt, "não continua sozinho") {
			t.Fatal(txt)
		}
	})
	// a ordem medida: a desistência chega antes do erro
	t.Run("desistiu ao acabar de novo", func(t *testing.T) {
		c := parado(t)
		c.continuar()
		c.notificar(avisoVoltou, "x")
		c.notificar(avisoDesistiu, desistiu)
		c.bater()
		c.conversa(regCota(1, time.Now()), regTela(telaVoltou, time.Now()), regTela(telaDesistiu, time.Now()), regCota(1, time.Now()))
		c.olhar()
		c.quero("parou false")
		if txt := c.avisos(); strings.Count(txt, "parado — ") != 1 || !strings.Contains(txt, "não continua sozinho: o limite acabou várias vezes seguidas.") {
			t.Fatal(txt)
		}
	})
	// voltou, acabou de novo na hora, e o aviso da volta chega por último
	t.Run("fora de ordem", func(t *testing.T) {
		c := parado(t)
		c.conversa(regCota(1, time.Now()), regTela(telaVoltou, time.Now()), regCota(1, time.Now()), regTela(telaArmada, time.Now()))
		c.continuar()
		c.bater()
		c.notificar(avisoVoltou, "x")
		c.olhar()
		c.quero("esperando true")
	})
	t.Run("sem ter visto a parada", func(t *testing.T) {
		c := novaCenaParado(t)
		c.disparar("Stop", fundo())
		c.notificar(avisoEnter, "x")
		c.quero("falta-enter false")
		c.notificar(avisoVoltou, "x")
		c.quero("")
	})
	// nem o Notification nem a olhada desarmam o aviso de parado
	t.Run("aviso de parado", func(t *testing.T) {
		c := novaCenaParado(t)
		c.disparar("Stop", fundo())
		c.notificar(avisoVoltou, "x")
		c.notificar("idle_prompt", "x")
		c.olhar()
		if txt := c.avisos(); strings.Count(txt, "A1 parou sem entregar (terminou o turno") != 1 {
			t.Fatal(txt)
		}
	})
}

func TestLimiteDesligado(t *testing.T) {
	c := novaCenaParado(t, `{"limite_continuar":false}`)
	c.bater()
	c.quero("esperando false")
	// o dono escolheu esperar no menu do limite: aí ele continua
	c.conversa(regCota(1, time.Now()), regTela(telaArmada, time.Now()))
	c.olhar()
	c.quero("esperando true")
}

// Quem entrega ou encerra sai; quem o dono reabriu para conversar aparece, sem aviso ao orquestrador.
func TestLimiteSome(t *testing.T) {
	c := novaCenaParado(t)
	c.bater()
	aj := conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
	c.quero("")
	c.conversa(regCota(1, time.Now()), regTela(telaArmada, time.Now()))
	c.b.encerrar(c.r.WS, c.a.ID)
	c.quero("")
	c = c.reabrir()
	c.quero("") // a espera não sobrevive ao --resume
	c.bater()
	c.quero("esperando true")
	c.avisos()
	c.notificar(avisoDesistiu, "x")
	c.quero("parou false")
	if txt := c.avisos(); txt != "" {
		t.Fatal(txt)
	}
}

// O orquestrador também para; dois agentes ao mesmo tempo não se misturam; e o servidor que sobe acha os dois como estavam.
func TestLimiteDoisAgentesEReinicio(t *testing.T) {
	c := novaCenaParado(t)
	orq := hooksDe(c.b, filepath.Join(c.r.Dir, "settings.json"))
	conversaOrq := c.b.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	volta := time.Now().Add(time.Hour).Truncate(time.Second)
	hora := " " + volta.Format(time.RFC3339)
	c.conversa(regCota(volta.Unix(), time.Now()), regTela(telaArmada, time.Now()))
	escrever(t, conversaOrq, regCota(volta.Unix(), time.Now())+"\n"+regTela(telaArmada, time.Now())+"\n"+regTela(telaCancelada, time.Now())+"\n")
	c.bater()
	if x := c.limite(c.r.Agente); x != "" {
		t.Fatal(x)
	}
	disparar(c.b, orq, "StopFailure", map[string]any{"error": rateLimitErro})
	c.olhar()
	confere := func() {
		t.Helper()
		c.quero("esperando true" + hora)
		if x := c.limite(c.r.Agente); x != "cancelada false"+hora {
			t.Fatal(x)
		}
		deve(t, c.orq, "c-status", nil, "parado pelo limite da conta: O1 há ")
	}
	confere()
	c.avisos()

	c = c.reiniciar()
	confere()
	c.olhar()
	confere()
	if txt := c.avisos(); txt != "" {
		t.Fatal("avisou de novo:", txt)
	}
	// o que muda depois de subir é avisado
	c.conversa(regCota(volta.Unix(), time.Now()), regTela(telaArmada, time.Now()), regTela(telaDesistiu, time.Now()))
	c.olhar()
	c.quero("parou false" + hora)
	if txt := c.avisos(); strings.Count(txt, "não continua sozinho") != 1 {
		t.Fatal(txt)
	}
}

// O servidor estava fora quando a hora passou: a espera que segue de pé muito depois é a do Enter.
func TestLimiteReinicioDepoisDaHora(t *testing.T) {
	c := novaCenaParado(t)
	for _, x := range []struct {
		ha    time.Duration
		quero string
	}{{time.Minute, "esperando true"}, {demoraVolta + time.Minute, "falta-enter false"}} {
		volta := time.Now().Add(-x.ha)
		a, err := c.b.reg(c.r.WS).reg.Agente(c.a.ID)
		if err != nil {
			t.Fatal(err)
		}
		inicio, _ := time.Parse(time.RFC3339, a.VivoEm)
		q := leituraLimite{situacao: limiteEsperando, armada: true, em: inicio, volta: volta}
		var l limiteAgente
		l.ler(q, true, inicio)
		l.recuperada(time.Now())
		if got := fmt.Sprintf("%s %t", l.situacao, l.sozinho); got != x.quero || !l.contado {
			t.Errorf("há %s: %q, quero %q", x.ha, got, x.quero)
		}
	}
}

func TestLimiteSemLerAConversa(t *testing.T) {
	c := novaCenaParado(t)
	c.bater()
	c.conversa("lixo", `{"type":"system","content":{"x":1}}`)
	c.olhar()
	c.quero("esperando true")
	arq := filepath.Join(c.b.n.Casa, ".claude", "projects", "p", "aj-1.jsonl")
	caminho, err := syscall.UTF16PtrFromString(arq)
	if err != nil {
		t.Fatal(err)
	}
	preso, err := syscall.CreateFile(caminho, syscall.GENERIC_READ, 0, nil, syscall.OPEN_EXISTING, 0, 0) // ninguém mais abre
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(preso)
	c.olhar()
	c.olhar()
	c.quero("esperando true")
	n := 0
	logs, _ := filepath.Glob(filepath.Join(c.b.projeto, ".compasso", "eventos*.jsonl"))
	for _, l := range logs {
		for _, linha := range strings.Split(conteudo(t, l), "\n") {
			if strings.Contains(linha, `"acao":"limite"`) && strings.Contains(linha, `"erro"`) {
				n++
			}
		}
	}
	if n != 1 {
		t.Fatalf("%d erros no log em %q", n, logs)
	}
}
