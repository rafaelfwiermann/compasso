package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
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

func regCota(volta any) string {
	return reg("assistant", map[string]any{"error": rateLimitErro, "isApiErrorMessage": true,
		"quotaLimits": map[string]any{"status": "rejected", "resetsAt": volta, "rateLimitType": "five_hour"},
		"message":     map[string]any{"id": "m", "content": []any{map[string]any{"type": "text", "text": "You've hit your 5-hour limit"}}}})
}

func TestLerLimite(t *testing.T) {
	agora := time.Date(2026, 12, 22, 23, 20, 0, 0, time.UTC)
	ha := func(d time.Duration) time.Time { return agora.Add(-d) }
	volta := agora.Add(10 * time.Minute)
	pouco := ha(5 * time.Minute)
	for nome, c := range map[string]struct {
		linhas []string
		nota   bool
		volta  time.Time
	}{
		"vazia":                       {nil, false, time.Time{}},
		"sem limite":                  {[]string{regTexto("pronto")}, false, time.Time{}},
		"aviso":                       {[]string{regNota("wrap_up", pouco), regTexto("parei")}, true, time.Time{}},
		"aviso e volta":               {[]string{regNota("wrap_up", pouco), regNota("release", ha(time.Minute)), regTexto("segui")}, false, time.Time{}},
		"voltou e acabou de novo":     {[]string{regNota("wrap_up", ha(time.Hour)), regNota("release", ha(50*time.Minute)), regNota("wrap_up", pouco)}, true, time.Time{}},
		"aviso e depois o erro":       {[]string{regNota("wrap_up", pouco), regCota(volta.Unix())}, true, volta},
		"só o erro":                   {[]string{regCota(volta.Unix()), regTexto("x")}, false, volta},
		"erro de um limite passado":   {[]string{regCota(ha(time.Hour).Unix())}, false, time.Time{}},
		"aviso de outra janela":       {[]string{regNota("wrap_up", ha(6*time.Hour)), regTexto("parei")}, false, time.Time{}},
		"nota nova desconhecida":      {[]string{regNota("wrap_up", pouco), regNota("outra", ha(time.Minute))}, false, time.Time{}},
		"nota que virou objeto":       {[]string{regNota("wrap_up", pouco), regNota(map[string]any{"tipo": "wrap_up"}, ha(time.Minute))}, false, time.Time{}},
		"hora que virou texto":        {[]string{regNota("wrap_up", pouco), regCota("23:30")}, true, time.Time{}},
		"hora em milissegundos":       {[]string{regCota(volta.UnixMilli())}, false, time.Time{}},
		"linha estragada":             {[]string{regNota("wrap_up", pouco), `{"usageLimitNote":`}, true, time.Time{}},
		"o modelo citou o campo":      {[]string{regTexto(`"usageLimitNote":"wrap_up" e "quotaLimits":{"resetsAt":1}`)}, false, time.Time{}},
		"subagente dentro do mesmo":   {[]string{strings.Replace(regNota("wrap_up", pouco), `"isSidechain":false`, `"isSidechain":true`, 1)}, false, time.Time{}},
		"nota sem hora não se aceita": {[]string{strings.Replace(regNota("wrap_up", pouco), `"timestamp"`, `"outro"`, 1)}, false, time.Time{}},
	} {
		txt := strings.Join(append(c.linhas, ""), "\n")
		nota, v, err := lerLimite(strings.NewReader(txt), int64(len(txt)), agora)
		if err != nil || nota != c.nota || !v.Equal(c.volta) {
			t.Errorf("%s: nota %t volta %v erro %v", nome, nota, v, err)
		}
	}
}

func TestAvisoLimite(t *testing.T) {
	agora := time.Date(2026, 12, 22, 23, 20, 0, 0, time.Local)
	for _, c := range []struct {
		sozinho bool
		volta   time.Time
		texto   string
	}{
		{true, time.Time{}, "parou pelo limite da conta e continua sozinho quando ele voltar. Não feche nem delegue de novo."},
		{true, agora.Add(10 * time.Minute), "parou pelo limite da conta e continua sozinho quando ele voltar, às 23h30. Não feche nem delegue de novo."},
		{true, agora.Add(100 * time.Minute), "parou pelo limite da conta e continua sozinho quando ele voltar, em 23/12 às 01h. Não feche nem delegue de novo."},
		{false, time.Time{}, "parou pelo limite da conta e espera alguém mandar continuar no terminal dele."},
		{false, agora.Add(10 * time.Minute), "parou pelo limite da conta e espera alguém mandar continuar no terminal dele. O limite volta às 23h30."},
		{true, agora.Add(4*24*time.Hour + 40*time.Minute), "parou pelo limite da conta, que só volta em 27/12 às 00h. Faltando mais de 24 horas ele não continua sozinho: " +
			"espera alguém mandar continuar no terminal dele."},
	} {
		curto, texto := avisoLimite(c.sozinho, c.volta, agora)
		if texto != c.texto || strings.Contains(curto, "continua sozinho") != strings.Contains(texto, "Não feche") {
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
	escrever(c.b.t, filepath.Join(c.b.n.Casa, ".claude", "projects", "p", "aj-1.jsonl"), strings.Join(append(linhas, ""), "\n"))
}

func (c cenaParado) ocupado() bool {
	_, t := c.b.n.turnoConversa(c.b.reg(c.r.WS), c.a.ID)
	return t.ocupado
}

func TestParadoPeloLimite(t *testing.T) {
	const desligada = `{"limite_continuar":false}`
	stop := func(c cenaParado) { c.disparar("Stop", fundo()) }
	erro := func(c cenaParado) { c.disparar("StopFailure", map[string]any{"error": rateLimitErro}) }
	volta := time.Now().Add(26 * time.Hour) // longe da virada do dia não dá para garantir: a hora exata está no TestAvisoLimite
	for nome, c := range map[string]struct {
		config []string
		linhas []string
		fazer  func(cenaParado)
		quero  string
		status string
	}{
		"encerrou avisado": {nil, []string{regNota("wrap_up", time.Now()), regTexto("parei")}, stop,
			"A1 parou pelo limite da conta e continua sozinho quando ele voltar. Não feche nem delegue de novo.", "(limite da conta; continua sozinho)"},
		"erro sem hora": {nil, nil, erro,
			"A1 parou pelo limite da conta e continua sozinho quando ele voltar. Não feche nem delegue de novo.", "(limite da conta; continua sozinho)"},
		"erro com hora": {nil, []string{regCota(time.Now().Add(time.Hour).Unix())}, erro,
			"A1 parou pelo limite da conta e continua sozinho quando ele voltar, ", "(limite da conta; continua sozinho)"},
		"erro com fundo aberto": {nil, nil, func(c cenaParado) {
			c.disparar("PostToolUse", map[string]any{"tool_name": "Bash", "tool_response": map[string]any{"backgroundTaskId": "b1"}})
			erro(c)
		}, "A1 parou pelo limite da conta e continua sozinho", "continua sozinho"},
		"semana": {nil, []string{regCota(volta.Unix())}, erro,
			"A1 parou pelo limite da conta, que só volta " + horaVolta(volta, time.Now()) + ". Faltando mais de 24 horas", "espera alguém mandar continuar"},
		"desligada": {[]string{desligada}, []string{regNota("wrap_up", time.Now())}, stop,
			"A1 parou pelo limite da conta e espera alguém mandar continuar no terminal dele.", "(limite da conta; espera alguém mandar continuar)"},
		// desligar depois de aberto não muda o que o Claude Code dele vai fazer
		"desligada depois de abrir": {nil, nil, func(c cenaParado) { c.b.mudar(desligada); erro(c) }, "continua sozinho quando ele voltar", "continua sozinho"},
		"voltou e parou por outra razão": {nil, []string{regNota("wrap_up", time.Now()), regNota("release", time.Now()), regTexto("fiz metade")}, stop,
			"A1 parou sem entregar (terminou o turno e ficou parado)", "(terminou o turno e ficou parado)"},
		"formato desconhecido": {nil, []string{regNota(map[string]any{"x": 1}, time.Now()), "lixo"}, stop,
			"A1 parou sem entregar (terminou o turno e ficou parado)", "(terminou o turno e ficou parado)"},
		"outro erro no limite": {nil, []string{regNota("wrap_up", time.Now())}, func(c cenaParado) { c.disparar("StopFailure", map[string]any{"error": "server_error"}) },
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
