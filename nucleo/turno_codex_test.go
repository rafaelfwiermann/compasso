package main

// O turno do ajudante em Codex pelo arquivo da conversa. Os de testdata\codex são de conversas do Codex 0.180.0 de verdade contra uma
// OpenAI de mentira, só com as linhas de evento.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

var reHoraCodex = regexp.MustCompile(`"timestamp":"([^"]+)"`)

// conversaDoCodex: o exemplo, com a última linha em fim e as outras à mesma distância dela. A hora da volta não muda.
func conversaDoCodex(t *testing.T, nome string, fim time.Time) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "codex", nome+".jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	horas := reHoraCodex.FindAllStringSubmatch(string(b), -1)
	passou := fim.Sub(regOk(time.Parse(time.RFC3339, horas[len(horas)-1][1]))(t))
	return reHoraCodex.ReplaceAllStringFunc(string(b), func(s string) string {
		em := regOk(time.Parse(time.RFC3339, reHoraCodex.FindStringSubmatch(s)[1]))(t)
		return fmt.Sprintf(`"timestamp":%q`, em.Add(passou).UTC().Format(time.RFC3339Nano))
	})
}

func evCodex(em time.Time, payload string) string {
	return fmt.Sprintf(`{"timestamp":%q,"type":"event_msg","payload":%s}`+"\n", em.UTC().Format(time.RFC3339Nano), payload)
}

func comecouCodex(em time.Time) string {
	return evCodex(em, `{"type":"task_started","turn_id":"t"}`)
}

func acabouCodex(em time.Time, erro string) string {
	if erro != "" {
		erro = `,"error":{"message":"SEGREDO da conversa","codex_error_info":` + erro + `}`
	}
	return evCodex(em, `{"type":"task_complete","turn_id":"t"`+erro+`}`)
}

func disseCodex(em time.Time, cliente, texto string) string {
	b, _ := json.Marshal(map[string]any{"type": "item_completed", "item": map[string]any{"type": "UserMessage", "client_id": cliente,
		"content": []any{map[string]string{"type": "text", "text": texto}}}})
	return evCodex(em, string(b))
}

func TestLerTurnoCodex(t *testing.T) {
	fim := time.Now().Truncate(time.Millisecond)
	meio := conversaDoCodex(t, "limite", fim)
	for nome, x := range map[string]struct {
		texto string
		quer  turnoCodex
	}{
		"limite":             {meio, turnoCodex{em: fim, erro: erroLimite}},
		"limite sem a hora":  {conversaDoCodex(t, "limite-sem-hora", fim), turnoCodex{em: fim, erro: erroLimite}},
		"erro 500":           {conversaDoCodex(t, "erro-500", fim), turnoCodex{em: fim, erro: "server_error"}},
		"erro 401":           {conversaDoCodex(t, "erro-401", fim), turnoCodex{em: fim, erro: "authentication_failed"}},
		"acabou bem":         {conversaDoCodex(t, "interrompido-e-recado", fim), turnoCodex{em: fim}},
		"trabalhando":        {meio + comecouCodex(fim.Add(time.Second)), turnoCodex{em: fim.Add(time.Second), ocupado: true}},
		"interrompido":       {evCodex(fim, `{"type":"turn_aborted","reason":"interrupted"}`), turnoCodex{em: fim, aborto: true}},
		"outra interrupção":  {evCodex(fim, `{"type":"turn_aborted","reason":"budget"}`), turnoCodex{em: fim, erro: erroEstranho, nome: "budget"}},
		"erro que não há":    {acabouCodex(fim, `"moon_phase"`), turnoCodex{em: fim, erro: erroEstranho, nome: "moon_phase"}},
		"erro de outro tipo": {acabouCodex(fim, `[1,2]`), turnoCodex{em: fim, erro: erroEstranho}},
		"sem dizer o erro":   {acabouCodex(fim, `null`), turnoCodex{em: fim, erro: erroEstranho}},
		"objeto conhecido":   {acabouCodex(fim, `{"response_stream_disconnected":{"http_status_code":null}}`), turnoCodex{em: fim, erro: "server_error"}},
		// a linha do fim ainda está sendo escrita: vale o que há antes dela
		"cortado no fim":   {comecouCodex(fim) + strings.TrimSpace(acabouCodex(fim, `"other"`))[:90], turnoCodex{em: fim, ocupado: true}},
		"linha estragada":  {comecouCodex(fim) + `{"type":"event_msg","payload":{"type":"task_compl` + "\n", turnoCodex{em: fim, ocupado: true}},
		"formato estranho": {"{\"tipo\":\"fim\"}\nnada\n", turnoCodex{}},
		"o texto não conta": {comecouCodex(fim) + disseCodex(fim, "x", `{"type":"event_msg","payload":{"type":"task_complete"}}`),
			turnoCodex{em: fim, ocupado: true}},
		"vazio": {"", turnoCodex{}},
	} {
		got, ate, err := lerTurnoCodex(strings.NewReader(x.texto), 0, int64(len(x.texto)))
		if !got.em.Equal(x.quer.em) {
			t.Errorf("%s: hora %v, quero %v", nome, got.em, x.quer.em)
		}
		got.em = x.quer.em
		if err != nil || got != x.quer {
			t.Errorf("%s: %+v %v, quero %+v", nome, got, err, x.quer)
		}
		if inteiro := int64(strings.LastIndexByte(x.texto, '\n') + 1); ate > inteiro {
			t.Errorf("%s: pulou a linha que falta acabar: %d de %d", nome, ate, inteiro)
		}
	}
	// continua de onde parou: o que já foi lido não volta
	if got, _, err := lerTurnoCodex(strings.NewReader(meio), int64(len(meio)), int64(len(meio))); err != nil || !got.em.IsZero() {
		t.Error(got, err)
	}
}

func TestLimiteNoTurno(t *testing.T) {
	fim := time.Unix(1798326401, 0)
	hora := time.Unix(1798333598, 0) // a do exemplo
	com := conversaDoCodex(t, "limite", fim)
	for nome, x := range map[string]struct {
		texto, situacao string
		volta           time.Time
	}{
		"com a hora":        {com, limiteEsperando, hora},
		"a semana cheia":    {strings.Replace(com, `"used_percent":40.0`, `"used_percent":100.0`, 1), limiteEsperando, time.Unix(1798626398, 0)},
		"sem a hora":        {conversaDoCodex(t, "limite-sem-hora", fim), limiteEsperando, time.Time{}},
		"hora sem sentido":  {strings.Replace(com, "1798333598", "99999999999", 1), limiteEsperando, time.Time{}},
		"voltou":            {com + comecouCodex(fim.Add(time.Hour)), limiteVoltou, time.Time{}},
		"outro erro":        {conversaDoCodex(t, "erro-500", fim), limiteVoltou, time.Time{}},
		"formato estranho":  {"{}\n", "", time.Time{}},
		"cortado no começo": {com[strings.LastIndex(com[:len(com)-1], "\n")+1:], limiteEsperando, time.Time{}},
	} {
		q, err := limiteNoTurno(strings.NewReader(x.texto), int64(len(x.texto)))
		if err != nil || q.situacao != x.situacao || !q.volta.Equal(x.volta) || q.armada {
			t.Errorf("%s: %+v %v", nome, q, err)
		}
	}
}

func TestDonoNoCodex(t *testing.T) {
	fim := time.Now()
	recado := conversaDoCodex(t, "interrompido-e-recado", fim) // interrompeu, escreveu "segue", e o recado do compasso acordou
	aberto := disseCodex(fim, "app", "Voce e o A1. "+chamadaInicial+" do MCP")
	for nome, x := range map[string]struct {
		texto              string
		interrompeu, falou bool
	}{
		"falou depois do Esc":     {recado, false, true},
		"só a pergunta inicial":   {aberto, false, false},
		"só o recado":             {aberto + disseCodex(fim, clienteFila+"1", "siga"), false, false},
		"interrompeu por último":  {aberto + disseCodex(fim, "app", "pare") + evCodex(fim, `{"type":"turn_aborted","reason":"interrupted"}`), true, false},
		"de antes desta abertura": {disseCodex(fim.Add(-2*time.Hour), "app", "oi") + aberto, false, false},
	} {
		i, f, err := donoNoCodex(strings.NewReader(x.texto), int64(len(x.texto)), fim.Add(-time.Hour))
		if err != nil || i != x.interrompeu || f != x.falou {
			t.Errorf("%s: interrompeu=%t falou=%t %v", nome, i, f, err)
		}
	}
}

func TestConcluirTurnoCodex(t *testing.T) {
	agora := time.Now()
	desde := agora.Add(-time.Hour)
	for nome, x := range map[string]struct {
		o       olhadaCodex
		quer    sinalHook
		entendi bool
	}{
		"trabalhando":             {olhadaCodex{turno: turnoCodex{em: desde, ocupado: true}}, sinalHook{}, true},
		"erro é na hora":          {olhadaCodex{turno: turnoCodex{em: agora, erro: "server_error"}}, sinalHook{Evento: "StopFailure", Erro: "server_error"}, true},
		"acabou, o hook já vem":   {olhadaCodex{turno: turnoCodex{em: agora}}, sinalHook{}, true},
		"acabou, e o hook não":    {olhadaCodex{turno: turnoCodex{em: agora.Add(-time.Minute)}}, sinalHook{Evento: "Stop"}, true},
		"Esc sem hook":            {olhadaCodex{turno: turnoCodex{em: agora.Add(-time.Minute), aborto: true}}, sinalHook{Evento: "Interrupt"}, true},
		"o fim é do outro turno":  {olhadaCodex{turno: turnoCodex{em: desde.Add(-time.Second), erro: "server_error"}, mexeu: agora}, sinalHook{}, false},
		"não entende, mas cresce": {olhadaCodex{mexeu: agora.Add(-quietoCodex + time.Second)}, sinalHook{}, false},
		"não entende, e parou":    {olhadaCodex{mexeu: agora.Add(-quietoCodex)}, sinalHook{Evento: "StopFailure", Erro: erroEstranho}, false},
	} {
		h, entendi := x.o.concluir(desde, agora)
		if h.Evento != x.quer.Evento || h.Erro != x.quer.Erro || entendi != x.entendi {
			t.Errorf("%s: %q %q %t", nome, h.Evento, h.Erro, entendi)
		}
	}
}

// ---------- no servidor ----------

// cenaTurno: um ajudante em Codex aberto e trabalhando, com o arquivo da conversa na mão do teste e a leitura do uso de mentira.
type cenaTurno struct {
	*cenaAjCodex
	id   string
	aj   RegAgente
	env  []string
	arq  string
	uso  *usoFalso
	orqC func(ferramenta string, args map[string]any) (string, bool)
}

func (c *cenaTurno) ligarUso() {
	c.uso.ligar(c.n)
	c.n.uso.leitor.instalado = func(ia string) bool { return ia == usoCodex }
}

func novaCenaTurno(t *testing.T) *cenaTurno {
	t.Helper()
	c := &cenaTurno{cenaAjCodex: novaCenaAjCodex(t, "app"), arq: filepath.Join(t.TempDir(), "rollout-1.jsonl"), uso: &usoFalso{}}
	c.ligarUso()
	id, aj, cmd, _ := c.abrir()
	c.id, c.aj, c.env = id, aj, cmd.Env
	c.orqC = func(f string, args map[string]any) (string, bool) { return chamar(t, c.orqS, f, args) }
	escrever(t, c.arq, comecouCodex(time.Now()))
	c.manda("SessionStart", "")
	c.manda("UserPromptSubmit", cmd.Args[len(cmd.Args)-1])
	return c
}

func (c *cenaTurno) manda(evento, prompt string) {
	c.t.Helper()
	c.hook(c.aj, c.env, map[string]any{"hook_event_name": evento, "session_id": "s-1", "transcript_path": c.arq, "prompt": prompt, "source": "startup"})
}

func (c *cenaTurno) grava(linhas string) {
	c.t.Helper()
	f := regOk(os.OpenFile(c.arq, os.O_APPEND|os.O_WRONLY, 0))(c.t)
	defer f.Close()
	regOk(f.WriteString(linhas))(c.t)
}

func (c *cenaTurno) passar(d time.Duration) {
	c.uso.mu.Lock()
	defer c.uso.mu.Unlock()
	c.uso.passou += d
}

func (c *cenaTurno) olhar() {
	c.rel.vencer(c.n, func(d time.Duration) bool { return d == olharTurnoCodex })
}

func (c *cenaTurno) tolerar() string {
	c.t.Helper()
	c.rel.vencer(c.n, func(d time.Duration) bool { return d == c.n.tolerancia() })
	return c.avisos()
}

func (c *cenaTurno) status() string {
	c.t.Helper()
	txt, erro := c.orqC("c-status", map[string]any{})
	if erro {
		c.t.Fatal(txt)
	}
	return txt
}

func (c *cenaTurno) quer(onde, texto string, partes ...string) {
	c.t.Helper()
	for _, p := range partes {
		if !strings.Contains(texto, p) {
			c.t.Fatalf("%s sem %q: %s", onde, p, texto)
		}
	}
	if strings.Contains(texto, "SEGREDO") {
		c.t.Fatalf("%s com texto da conversa: %s", onde, texto)
	}
}

// reiniciar: outro servidor no lugar deste, com o ajudante vivo e em dia com a conversa.
func (c *cenaTurno) reiniciar() {
	c.t.Helper()
	c.parar()
	c.rel = &relogioFake{}
	b := novaBancada(c.t, c.n.Casa, c.projeto, func(n *Nucleo) {
		n.Depois = c.rel.depois
		c.uso.ligar(n)
		n.uso.leitor.instalado = func(ia string) bool { return ia == usoCodex }
	})
	c.cenaAjCodex.bancada = b
	regOk(b.n.espaco(b.projeto))(c.t)
	b.n.trava.Lock()
	b.n.vendoApp = 1
	b.n.trava.Unlock()
	c.orqS = conectar(c.t, b.srv.URL, b.projeto, fmt.Sprint(c.r.Agente))
	for range olhadasAoSubir {
		c.rel.vencer(c.n, func(d time.Duration) bool { return d == olharDialogo })
	}
}

func (c *cenaTurno) noLimite(volta time.Duration) time.Time {
	c.t.Helper()
	em := time.Now()
	hora := em.Add(volta).Truncate(time.Second)
	c.grava(evCodex(em, fmt.Sprintf(`{"type":"token_count","rate_limits":{"limit_id":"codex","primary":{"used_percent":100.0,"window_minutes":300,"resets_at":%d},"secondary":{"used_percent":40.0,"window_minutes":10080,"resets_at":%d}}}`,
		hora.Unix(), hora.Add(48*time.Hour).Unix())) + acabouCodex(em, `"usage_limit_exceeded"`))
	return hora
}

func TestCodexNoLimiteAvisa(t *testing.T) {
	c := novaCenaTurno(t)
	c.olhar()
	if x := c.tolerar(); x != "" {
		t.Fatal("trabalhando, e avisou:", x)
	}
	hora := c.noLimite(2 * time.Hour)
	c.olhar()
	quando := horaVolta(hora, time.Now())
	c.quer("c-status", c.status(), "parado pelo limite da conta: A1", "o compasso o faz continuar quando o limite voltar, "+quando)
	a := c.agente(c.r.WS, c.aj.ID)
	if a.Limite == nil || a.Limite.Situacao != limiteEsperando || !a.Limite.Sozinho || a.Limite.Volta != hora.Format(time.RFC3339) {
		t.Fatalf("na tela: %+v", a.Limite)
	}
	aviso := c.tolerar()
	c.quer("aviso", aviso, "A1 "+parouLimite+" do Codex, que só volta "+quando+". O compasso o faz continuar depois disso. Não feche nem delegue de novo.")
	c.olhar()
	if x := c.tolerar(); strings.Contains(x, "parou") {
		t.Fatal("avisou de novo:", x)
	}
	c.reiniciar()
	c.quer("c-status depois de reiniciar", c.status(), "parado pelo limite da conta: A1", quando)
	if x := c.tolerar(); strings.Contains(x, "parou") {
		t.Fatal("o servidor novo repetiu:", x)
	}
	txt, erro := c.orqC("c-continue", map[string]any{"id": c.id})
	if !erro {
		t.Fatal(txt)
	}
	c.quer("c-continue", txt, "só volta "+quando, "Nada foi enviado")
	c.config(`{"limite_continuar":false}`) // a mesma chave do Claude
	c.quer("c-status sem continuar", c.status(), "espera você mandar continuar (c-continue)", "o limite volta "+quando)
}

func TestCodexParouAvisa(t *testing.T) {
	c := novaCenaTurno(t)
	for _, x := range []struct {
		erro   string
		naHora bool
		quer   string
	}{
		{`"internal_server_error"`, false, "A1 parou sem entregar (erro no servidor da API). Para ele seguir, chame c-continue."},
		{`"unauthorized"`, true, "A1 parou sem entregar (falha de login). Resolvido isso, chame c-continue para ele seguir."},
		{`"context_window_exceeded"`, true, "a conversa não cabe mais no modelo"},
		{`"moon_phase"`, false, "A1 parou, e não sei por quê: o compasso não entendeu o que o Codex gravou"},
	} {
		c.grava(comecouCodex(time.Now()))
		c.manda("UserPromptSubmit", textoContinuar(RegTask{Codigo: c.id}, "")) // o recado do compasso não cala o aviso
		c.grava(acabouCodex(time.Now(), x.erro))
		c.olhar()
		if x.naHora {
			c.rel.vencer(c.n, func(d time.Duration) bool { return d == 0 })
			c.quer(x.erro, c.avisos(), x.quer)
		} else {
			c.quer(x.erro, c.tolerar(), x.quer)
		}
		c.quer(x.erro, c.status(), "parado sem entregar: A1")
		c.olhar()
		if y := c.tolerar(); strings.Contains(y, "parou") {
			t.Fatal("de novo:", y)
		}
	}
	c.manda("UserPromptSubmit", "faz assim") // a mensagem do dono cala
	c.grava(acabouCodex(time.Now(), `"server_overloaded"`))
	c.olhar()
	if y := c.tolerar(); strings.Contains(y, "parou") {
		t.Fatal("conversando com o dono:", y)
	}
}

// O arquivo que não se entende não o deixa trabalhando para sempre, nem com o servidor reiniciado.
func TestCodexFormatoDesconhecido(t *testing.T) {
	for nome, reinicia := range map[string]bool{"de pé": false, "reiniciado": true} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaTurno(t)
			escrever(t, c.arq, "{\"evento\":\"outro formato\"}\n")
			if reinicia {
				c.reiniciar()
			}
			c.olhar()
			if x := c.tolerar(); strings.Contains(x, "parou") {
				t.Fatal("cedo demais:", x)
			}
			c.passar(quietoCodex + time.Minute)
			c.olhar()
			c.quer("aviso", c.tolerar(), "A1 parou, e não sei por quê")
			c.quer("c-status", c.status(), "parado sem entregar: A1", "("+motivoEstranho+")")
			log := strings.Join(regOk(lerLog(c.projeto, "", true, 100))(t), "\n")
			if n := strings.Count(log, "não achei o turno no arquivo da conversa"); n != 1 {
				t.Fatalf("no log %d vezes: %s", n, log)
			}
		})
	}
}

// A janela que a primeira parte deixou: parado há menos de 2 min quando o servidor reinicia.
func TestCodexParadoQuandoOServidorReinicia(t *testing.T) {
	for nome, x := range map[string]struct {
		grava, hook, quer string
	}{
		"sem entregar": {acabouCodex(time.Now(), ""), "Stop", "parou sem entregar (" + motivoStop + "). Para ele seguir, chame c-continue."},
		"erro":         {acabouCodex(time.Now(), `"server_overloaded"`), "", "parou sem entregar (erro no servidor da API)"},
		"com o dono":   {evCodex(time.Now(), `{"type":"turn_aborted","reason":"interrupted"}`), "Interrupt", ""},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaTurno(t)
			c.grava((reHoraCodex.ReplaceAllString(x.grava, `"timestamp":"`+time.Now().Add(time.Second).UTC().Format(time.RFC3339Nano)+`"`)))
			if x.hook != "" {
				c.manda(x.hook, "")
			}
			c.reiniciar()
			got := c.tolerar()
			if x.quer == "" {
				if strings.Contains(got, "parou") {
					t.Fatal(got)
				}
				return
			}
			c.quer("aviso", got, x.quer)
			c.reiniciar()
			if y := c.tolerar(); strings.Contains(y, "parou") {
				t.Fatal("o segundo servidor repetiu:", y)
			}
		})
	}
}
