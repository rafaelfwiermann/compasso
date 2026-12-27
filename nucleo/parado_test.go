package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const toleranciaTeste = 150 * time.Millisecond

type cenaParado struct {
	b     *bancada
	r     respostaOrq
	orq   *mcp.ClientSession
	id    string // da task
	a     RegAgente
	hooks map[string]string
	rel   *relogioFake // a tolerância só vence quando o teste manda

	ajustar func(*Nucleo) // do servidor que reiniciar
}

// config: o que mudar nas Configurações antes de o ajudante abrir.
func novaCenaParado(t *testing.T, config ...string) cenaParado {
	t.Helper()
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Tolerancia, n.Depois = toleranciaTeste, rel.depois })
	for _, c := range config {
		if cod, corpo := b.mudar(c); cod != 200 {
			t.Fatal(cod, corpo)
		}
	}
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := b.delegar(orq, "Contar linhas")
	a := b.ate(r.WS, id, "vivo")
	b.n.fila.Wait() // o registro já diz vivo, mas o olá só acaba depois de conferir se pediram para fechar
	b.sessao(r.WS, a.ID, "aj-1", "startup")
	c := cenaParado{b: b, r: r, orq: orq, id: id, a: a, rel: rel}
	c.hooks = hooksDe(b, c.settingsAjudante())
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "Voce e o A1. " + chamadaInicial + " do MCP compasso-dev."})
	return c
}

// reabrir o ajudante encerrado, na mesma conversa: a cena volta com os hooks da abertura nova.
func (c cenaParado) reabrir() cenaParado {
	c.b.t.Helper()
	evento := c.b.app()
	if cod, corpo := c.b.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": c.a.ID}); cod != 200 {
		c.b.t.Fatal(cod, corpo)
	}
	evento("abrir")
	if cod, corpo := c.b.ola(c.r.WS, c.a.ID, c.b.processo(c.a.ID)); cod != 200 {
		c.b.t.Fatal(cod, corpo)
	}
	c.b.sessao(c.r.WS, c.a.ID, "aj-1", "resume")
	c.hooks = hooksDe(c.b, filepath.Join(c.b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", c.id, "A1", "settings.json"))
	return c
}

func (c cenaParado) disparar(evento string, corpo map[string]any) {
	c.b.t.Helper()
	disparar(c.b, c.hooks, evento, corpo)
}

// avisos vence a tolerância (o que estiver armado, até ela) e devolve o que chegou ao orquestrador.
func (c cenaParado) avisos() string {
	c.b.t.Helper()
	c.rel.vencerAte(c.b.n, toleranciaTeste)
	txt, err := c.b.reg(c.r.WS).avisos(c.r.Agente, "resposta")
	if err != nil {
		c.b.t.Fatal(err)
	}
	return txt
}

func fundo(ids ...string) map[string]any {
	ts := []any{}
	for _, id := range ids {
		ts = append(ts, map[string]any{"id": id, "type": "shell", "status": "running"})
	}
	return map[string]any{"background_tasks": ts, "session_crons": []any{}}
}

const fimDaTarefa = "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>"

func TestParadoAvisa(t *testing.T) {
	for nome, caso := range map[string]struct {
		motivo string
		fazer  func(cenaParado)
	}{
		"stop":              {"terminou o turno e ficou parado", func(c cenaParado) { c.disparar("Stop", fundo()) }},
		"tipo de erro novo": {"erro da API: coisa_nova", func(c cenaParado) { c.disparar("StopFailure", map[string]any{"error": "coisa_nova"}) }},
		"servidor da api":   {"erro no servidor da API", func(c cenaParado) { c.disparar("StopFailure", map[string]any{"error": "server_error"}) }},
		"o fundo acabou": {"terminou o turno e ficou parado", func(c cenaParado) {
			c.disparar("Stop", fundo("b1"))
			c.disparar("UserPromptSubmit", map[string]any{"prompt": fimDaTarefa})
			c.disparar("Stop", fundo())
		}},
		"o agendado acordou e parou": {"terminou o turno e ficou parado", func(c cenaParado) {
			c.disparar("Stop", map[string]any{"session_crons": []any{map[string]any{"prompt": "ver o build"}}})
			c.disparar("UserPromptSubmit", map[string]any{"prompt": "ver o build"})
			c.disparar("Stop", fundo())
		}},
		"recusado, trabalhou mais e parou": {"terminou o turno e ficou parado", func(c cenaParado) {
			c.disparar("PermissionRequest", perguntaDe("Posso?"))
			c.disparar("PostToolBatch", nil)
			c.disparar("PostToolUse", map[string]any{"tool_name": "Bash"})
			c.disparar("PostToolBatch", nil)
			c.disparar("Stop", fundo())
		}},
		"aprovado, e depois parou": {"terminou o turno e ficou parado", func(c cenaParado) {
			c.disparar("PermissionRequest", perguntaDe("Posso?"))
			c.disparar("PostToolUse", perguntaDe("Posso?"))
			c.disparar("PostToolBatch", nil)
			c.disparar("Stop", fundo())
		}},
		"subagente interno depois do stop": {"terminou o turno e ficou parado", func(c cenaParado) {
			c.disparar("Stop", fundo())
			c.disparar("SubagentStop", map[string]any{"agent_id": "interno"})
		}},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			c := novaCenaParado(t)
			caso.fazer(c)
			quero := "⚠ [orq:001] parado — A1 parou sem entregar (" + caso.motivo + "). "
			if strings.Contains(caso.motivo, "coisa_nova") {
				quero += "Resolvido isso, chame c-continue para ele seguir.\n"
			} else {
				quero += "Para ele seguir, chame c-continue.\n"
			}
			if txt := c.avisos(); txt != quero {
				t.Fatalf("aviso: %q, quero %q", txt, quero)
			}
			deve(t, c.orq, "c-status", nil, "1 parado(s)")
			deve(t, c.orq, "c-status", nil, "parado sem entregar: A1 (task "+c.id+") há ")
			if tk, err := c.b.reg(c.r.WS).reg.TaskPorCodigo(c.id); err != nil || tk.Estado != "delegada" {
				t.Fatal(tk.Estado, err)
			}
			// um aviso só por parada: outro Stop sem ter trabalhado não repete
			c.disparar("Stop", fundo())
			if txt := c.avisos(); txt != "" {
				t.Fatalf("repetiu: %q", txt)
			}
			// voltou a trabalhar: sai do c-status, e a parada seguinte é outra
			c.disparar("PostToolUse", map[string]any{"tool_name": "Bash"})
			if txt := deve(t, c.orq, "c-status", nil, "0 parado(s)"); strings.Contains(txt, "parado sem entregar:") {
				t.Fatal(txt)
			}
			c.disparar("Stop", fundo())
			if txt := c.avisos(); !strings.Contains(txt, "A1 parou sem entregar (terminou o turno") {
				t.Fatalf("segunda parada: %q", txt)
			}
		})
	}
}

// Na hora = sem esperar a tolerância.
func TestParadoNaHora(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Tolerancia = time.Hour })
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := b.delegar(orq, "Contar linhas")
	a := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, a.ID, "aj-1", "startup")
	hooks := hooksDe(b, filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1", "settings.json"))
	disparar(b, hooks, "StopFailure", map[string]any{"error": "billing_error"})
	if txt := b.aviso(r.WS, r.Agente); !strings.Contains(txt, "A1 parou sem entregar (problema de cobrança)") {
		t.Fatal(txt)
	}
}

func TestParadoNaoAvisa(t *testing.T) {
	stop := func(c cenaParado) { c.disparar("Stop", fundo()) }
	for nome, fazer := range map[string]func(cenaParado){
		"dialogo de subagente aberto": func(c cenaParado) {
			stop(c)
			p := perguntaDe("Posso?")
			p["agent_id"] = "sub"
			c.disparar("PermissionRequest", p)
		},
		"abriu dialogo depois de parar": func(c cenaParado) { stop(c); c.disparar("PermissionRequest", perguntaDe("Posso?")) },
		"recusou o dialogo com texto":   func(c cenaParado) { c.disparar("PermissionRequest", perguntaDe("Posso?")); stop(c) },
		"recusou, na ordem de verdade": func(c cenaParado) {
			c.disparar("PermissionRequest", perguntaDe("Posso?"))
			c.disparar("PostToolBatch", nil)
			stop(c)
		},
		"o dono interrompeu":          func(c cenaParado) { c.disparar("Interrupt", nil); stop(c) },
		"o dono interrompeu no prazo": func(c cenaParado) { stop(c); c.disparar("Interrupt", nil) },
		"o dono conversa": func(c cenaParado) {
			c.disparar("UserPromptSubmit", map[string]any{"prompt": "espere, mude isso"})
			stop(c)
			c.disparar("UserPromptSubmit", map[string]any{"prompt": fimDaTarefa})
			c.disparar("StopFailure", map[string]any{"error": "server_error"})
		},
		"comando em segundo plano": func(c cenaParado) { c.disparar("Stop", fundo("b1")) },
		"subagente em segundo plano": func(c cenaParado) {
			c.disparar("Stop", map[string]any{"background_tasks": []any{map[string]any{"id": "s1", "type": "subagent", "status": "running"}}})
		},
		"agendado": func(c cenaParado) {
			c.disparar("Stop", map[string]any{"session_crons": []any{map[string]any{"prompt": "ver"}}})
		},
		"erro que passa, com fundo": func(c cenaParado) {
			c.disparar("PostToolUse", map[string]any{"tool_name": "Bash", "tool_response": map[string]any{"backgroundTaskId": "b1"}})
			c.disparar("StopFailure", map[string]any{"error": "server_error"})
		},
		"voltou por mensagem de tarefa": func(c cenaParado) { stop(c); c.disparar("UserPromptSubmit", map[string]any{"prompt": fimDaTarefa}) },
		"voltou usando ferramenta":      func(c cenaParado) { stop(c); c.disparar("PostToolUse", map[string]any{"tool_name": "Bash"}) },
		"sessao trocada":                func(c cenaParado) { stop(c); c.disparar("SessionEnd", nil) },
		"entregou": func(c cenaParado) {
			aj := conectar(c.b.t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
			deve(c.b.t, aj, "c-deliver", map[string]any{"estado": "blocked", "resumo": "Qual banco?"}, "Entregue")
			if _, err := c.b.reg(c.r.WS).avisos(c.r.Agente, "resposta"); err != nil {
				c.b.t.Fatal(err)
			}
			stop(c)
		},
		"c-close no prazo": func(c cenaParado) {
			stop(c)
			if _, err := c.b.reg(c.r.WS).reg.PedirFechar(c.a.ID); err != nil {
				c.b.t.Fatal(err)
			}
		},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			c := novaCenaParado(t)
			fazer(c)
			if txt := c.avisos(); txt != "" {
				t.Fatalf("não devia avisar: %q", txt)
			}
			if x := deve(t, c.orq, "c-status", nil, "0 parado(s)"); strings.Contains(x, "parado sem entregar:") {
				t.Fatal(x)
			}
		})
	}
}

// Encerrado não recebe o aviso da parada, e o reaberto (conversa do dono) também não, nem pelo prazo da abertura antiga.
func TestParadoEncerradoEReaberto(t *testing.T) {
	c := novaCenaParado(t)
	c.disparar("Stop", fundo())
	c.b.encerrar(c.r.WS, c.a.ID)
	if txt := c.avisos(); !strings.Contains(txt, "sem c-deliver") || strings.Contains(txt, "parou sem entregar") {
		t.Fatalf("encerrado: %q", txt)
	}

	d := novaCenaParado(t)
	d.disparar("Stop", fundo())
	d.b.encerrar(d.r.WS, d.a.ID)
	if _, err := d.b.reg(d.r.WS).avisos(d.r.Agente, "resposta"); err != nil {
		t.Fatal(err)
	}
	velhos := d.hooks
	d = d.reabrir()
	d.disparar("Stop", fundo())
	disparar(d.b, velhos, "StopFailure", map[string]any{"error": "rate_limit"})
	if txt := d.avisos(); txt != "" {
		t.Fatalf("reaberto: %q", txt)
	}
}

func TestResultadoCurto(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := b.delegar(orq, "Contar linhas")
	aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(b.ate(r.WS, id, "vivo").ID))
	ler := func(n int) string {
		b, err := os.ReadFile(filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, fmt.Sprintf("entrega-%d.md", n)))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	sem := func(txt string) string { s, _, _ := strings.Cut(txt, "\n\nAvisos do compasso:"); return s }

	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "curta", "detalhes": strings.Repeat("linha de detalhe\n", 200)}, "Entregue")
	if txt := sem(deve(t, orq, "c-result", map[string]any{"id": id}, "curta")); txt != ler(1) {
		t.Fatalf("curta mudou: %q", txt)
	}

	// uma linha só, sem quebra onde cortar, e com letras de 2 e 4 bytes
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "longa", "detalhes": strings.Repeat("ç🎨", 4000)}, "Entregue")
	txt := sem(deve(t, orq, "c-result", map[string]any{"id": id}, "## Status: done\n## Resumo\nlonga"))
	mostrado, resto, ok := strings.Cut(txt, "\n\n[cortado: faltam ")
	if !ok || !utf8.ValidString(txt) || strings.ContainsRune(txt, utf8.RuneError) || len(mostrado) > maxResultado ||
		!strings.HasPrefix(ler(2), mostrado) || !strings.Contains(resto, `c-result("`+id+`", completo: true) ou o arquivo `) ||
		!strings.Contains(resto, "entrega-2.md]") {
		t.Fatalf("corte: %d %q", len(mostrado), resto)
	}
	var faltam, total int
	if _, err := fmt.Sscanf(resto, "%d de %d", &faltam, &total); err != nil || total != utf8.RuneCountInString(ler(2)) ||
		faltam+utf8.RuneCountInString(mostrado) != total {
		t.Fatal(faltam, total, err)
	}
	if x := sem(deve(t, orq, "c-result", map[string]any{"id": id, "completo": true}, "longa")); x != ler(2) {
		t.Fatal("completo veio cortado:", len(x))
	}
	deve(t, orq, "c-result", map[string]any{"id": id, "n": 2}, `, n: 2, completo: true)`)
	if x := deve(t, orq, "c-status", nil, "0 entrega(s) não lida(s)"); strings.Contains(x, "entrega não lida:") {
		t.Fatal(x)
	}

	// o resumo nunca é cortado
	resumo := strings.Repeat("r", maxResultado+1000)
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": resumo, "detalhes": strings.Repeat("d", 2000)}, "Entregue")
	deve(t, orq, "c-result", map[string]any{"id": id}, resumo)
}

func TestStatusCurto(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	var feitas []string
	for i := range 6 {
		id := b.delegar(orq, fmt.Sprintf("Tarefa numero %d", i))
		a := b.ate(r.WS, id, "vivo")
		aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID))
		deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
		deve(t, orq, "c-result", map[string]any{"id": id}, "ok")
		if i > 0 { // a primeira fica com o ajudante aberto
			b.encerrar(r.WS, a.ID)
		}
		feitas = append(feitas, id)
	}
	pendente := b.delegar(orq, "Ainda rodando")

	curto := deve(t, orq, "c-status", nil, "M1 Primeira missão — 7 task(s): 1 não concluída(s) · 0 entrega(s) não lida(s) · 0 esperando o dono · 0 parado(s) · 6 concluída(s) (c-status com concluidas: true lista)\n"+pendente+" | delegada")
	if !strings.Contains(curto, "concluídas com ajudante aberto: A1 (task "+feitas[0]+")\n") || strings.Contains(curto, "| done") {
		t.Fatal(curto)
	}
	tudo := deve(t, orq, "c-status", map[string]any{"concluidas": true}, pendente+" | delegada")
	for _, id := range feitas {
		if !strings.Contains(tudo, id+" | done") {
			t.Fatal(tudo)
		}
	}

	e := b.reg(r.WS)
	a, err := e.reg.Agente(r.Agente)
	if err != nil {
		t.Fatal(err)
	}
	m, err := e.reg.Missao(a.MissaoID)
	if err != nil {
		t.Fatal(err)
	}
	briefing, err := b.n.briefing(e, m, a, nil, "", "desligada")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(briefing, "- "+pendente+" | delegada") || strings.Contains(briefing, "| done") ||
		!strings.Contains(briefing, "6 concluída(s) fora desta lista") || !strings.Contains(briefing, "Concluídas com ajudante aberto: A1 (task "+feitas[0]+").") {
		t.Fatal(briefing)
	}
}

func TestDelegarRecusaModeloErrado(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
	pedir := func(cli, modelo, effort string) map[string]any {
		return map[string]any{"id": id, "task": "# x", "cli": cli, "modelo": modelo, "effort": effort}
	}
	recusa(t, orq, "c-delegate", pedir("claude", "sonet", "low"), `modelo "sonet" não existe. Use haiku, sonnet, opus, fable, best, opusplan ou default`)
	recusa(t, orq, "c-delegate", pedir("claude", "haiku", "alto"), `effort "alto" não existe. Use low, medium, high, xhigh, max`)
	recusa(t, orq, "c-delegate", pedir("claude", "", "low"), `modelo "" não existe`)
	recusa(t, orq, "c-delegate", pedir("claude", "claude-x y", "low"), "não existe")
	recusa(t, orq, "c-delegate", pedir("cloud", "haiku", "low"), `cli "cloud" não está no clis.json. Use: claude`)
	if as, err := b.reg(r.WS).reg.Agentes(0); err != nil || len(as) != 1 {
		t.Fatal("criou agente:", len(as), err)
	}
	for _, m := range []string{"haiku", "sonnet", "opus", "fable", "best", "opusplan", "default", "opus[1m]", "claude-haiku-5-5", "claude-sonnet-4-6[1m]"} {
		if !reModelo.MatchString(m) {
			t.Error("recusou", m)
		}
	}
	deve(t, orq, "c-delegate", pedir("claude", "claude-haiku-5-5", "max"), "abrindo para "+id)
	b.ate(r.WS, id, "vivo")

	// outra CLI do clis.json não passa por essa conferência
	arq := filepath.Join(b.projeto, ".compasso", "dev", "clis.json")
	if err := gravarJSON(arq, map[string]string{"claude": cliPadrao["claude"], "outra": "outra -m {modelo} -e {effort} {prompt}"}); err != nil {
		t.Fatal(err)
	}
	id = strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "y"}, "claude, outra"))[1]
	deve(t, orq, "c-delegate", pedir("outra", "gpt-9", "alto"), "abrindo para "+id)
	b.ate(r.WS, id, "vivo")
}

// emDia: o servidor que subiu olha a conversa até confiar nela.
func (c cenaParado) emDia() {
	c.b.t.Helper()
	for range olhadasAoSubir {
		c.rel.vencer(c.b.n, func(d time.Duration) bool { return d == olharDialogo })
	}
}

// Quem parou antes de o servidor reiniciar é avisado pelo novo, uma vez só, por mais que ele reinicie; quem não deve a
// entrega, conversa com o dono ou espera algo que o acorda, não.
func TestParadoDepoisDeReiniciar(t *testing.T) {
	// depois de o ajudante abrir (conversaNova), e com o < como o Claude Code o escreve
	logo := strings.NewReplacer(horaTeste, time.Now().Add(-30*time.Second).UTC().Format(time.RFC3339Nano), `\u003c`, "<", `\u003e`, ">").Replace
	uso := func(resultado map[string]any) string {
		return reg("user", map[string]any{"toolUseResult": resultado, "message": map[string]any{"content": []any{map[string]any{"type": "tool_result", "tool_use_id": "u1", "content": "ok"}}}})
	}
	inicial, parei := regUser("human", "Voce e o A1. "+chamadaInicial), regTexto("parei")
	comando, sub := uso(map[string]any{"backgroundTaskId": "b1"}), uso(map[string]any{"isAsync": true, "status": "async_launched", "agentId": "s1"})
	nada := func(cenaParado) {}
	for nome, x := range map[string]struct {
		linhas []string
		antes  func(cenaParado) // de reiniciar
		avisa  bool
	}{
		"parado":                 {[]string{inicial, parei}, nada, true},
		"o comando acabou":       {[]string{inicial, comando, regUser("task-notification", fimDaTarefa), parei}, nada, true},
		"o comando foi parado":   {[]string{inicial, comando, uso(map[string]any{"message": "ok", "task_id": "b1"}), parei}, nada, true},
		"comando rodando":        {[]string{inicial, comando, parei}, nada, false},
		"subagente rodando":      {[]string{inicial, sub, parei}, nada, false},
		"trabalhando":            {[]string{inicial}, nada, false},
		"o dono conversa":        {[]string{inicial, regUser("human", "e agora?"), parei}, nada, false},
		"o dono interrompeu":     {[]string{inicial, regUser("", "[Request interrupted by user]")}, nada, false},
		"já entregou":            {[]string{inicial, parei}, func(c cenaParado) { c.entregar(); c.avisos() }, false},
		"nenhum turno no começo": {nil, nada, false},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			c := novaCenaParado(t)
			var ls []string
			for _, l := range x.linhas {
				ls = append(ls, logo(l))
			}
			c.conversaNova(ls...)
			x.antes(c)
			c = c.reiniciar()
			c.emDia()
			txt := c.avisos()
			if !x.avisa {
				if txt != "" {
					t.Fatalf("não devia avisar: %q", txt)
				}
				deve(t, c.orq, "c-status", nil, "0 parado(s)")
				return
			}
			if strings.Count(txt, "A1 parou sem entregar (terminou o turno e ficou parado)") != 1 {
				t.Fatalf("aviso: %q", txt)
			}
			for range 2 { // e o c-status segue dizendo
				c = c.reiniciar()
				c.emDia()
				if txt := c.avisos(); txt != "" {
					t.Fatalf("repetiu: %q", txt)
				}
				deve(t, c.orq, "c-status", nil, "parado sem entregar: A1")
			}
		})
	}
}

// O hook que chega ao servidor novo antes de ele acabar de ler a conversa vale mais que ela.
func TestParadoReiniciouEVoltouATrabalhar(t *testing.T) {
	c := novaCenaParado(t)
	c.conversa(strings.Replace(regTexto("parei"), horaTeste, time.Now().Add(time.Second).UTC().Format(time.RFC3339Nano), 1))
	c = c.reiniciar()
	c.disparar("UserPromptSubmit", map[string]any{"prompt": fimDaTarefa})
	c.emDia()
	if txt := c.avisos(); txt != "" {
		t.Fatalf("avisou de quem trabalha: %q", txt)
	}
}

// O aviso que sai na hora pode ter hora mais velha que a do fim do turno na conversa: é a mesma parada.
func TestParadoAvisadoNaHoraNaoRepeteAoReiniciar(t *testing.T) {
	c := novaCenaParado(t)
	c.disparar("StopFailure", map[string]any{"error": "billing_error"})
	if txt := c.avisos(); !strings.Contains(txt, "problema de cobrança") {
		t.Fatal(txt)
	}
	c.conversa(strings.Replace(regTexto("erro"), horaTeste, time.Now().Add(2*time.Second).UTC().Format(time.RFC3339Nano), 1))
	c = c.reiniciar()
	c.emDia()
	if txt := c.avisos(); txt != "" {
		t.Fatalf("repetiu: %q", txt)
	}
}

// O tempo do aviso é o das Configurações: 2 minutos de fábrica, de 1 a 30, e o hook do fim do turno arma com ele.
func TestParadoUsaOTempoDasConfiguracoes(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	if d := b.n.tolerancia(); d != 2*time.Minute {
		t.Fatal("de fábrica:", d)
	}
	regOk(b.n.mudarConfig(map[string]json.RawMessage{"parado_aviso_min": json.RawMessage("7")}))(t)
	if d := b.n.tolerancia(); d != 7*time.Minute {
		t.Fatal("do dono:", d)
	}
	var c Config
	for _, ruim := range []string{"0", "31", "1.5", `"5"`, "null"} {
		if c.aplicar("parado_aviso_min", json.RawMessage(ruim)) == nil {
			t.Error("aceitou", ruim)
		}
	}
}
