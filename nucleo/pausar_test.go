package main

// Pausar e continuar um agente: o que impede, a corrida com quem começa a trabalhar, o que sobrevive e o que não vira aviso.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func (c cenaParado) pausar(id int64, texto string) (int, string) {
	return c.b.post("/api/agente/pausar", map[string]any{"ws": c.r.WS, "agente": id, "texto": texto})
}

func (c cenaParado) despausar(id int64) (int, string) {
	return c.b.post("/api/agente/continuar", map[string]any{"ws": c.r.WS, "agente": id})
}

// devePausar pausa e confere que o processo acabou.
func (c cenaParado) devePausar(id int64) {
	c.b.t.Helper()
	c.b.mu.Lock()
	velho := c.b.proc[id]
	c.b.mu.Unlock()
	if cod, corpo := c.pausar(id, "nao"); cod != 200 || !strings.Contains(corpo, `"encerrado"`) || strings.Contains(corpo, `"memoria":0`) {
		c.b.t.Fatal(cod, corpo)
	}
	_ = velho.Wait()
	c.b.n.fila.Wait()
	if a := c.reg(id); !a.Pausado() || a.MotivoFim != "" {
		c.b.t.Fatalf("%+v", a)
	}
}

func (c cenaParado) reg(id int64) RegAgente {
	c.b.t.Helper()
	return regOk(c.b.reg(c.r.WS).reg.Agente(id))(c.b.t)
}

func (c cenaParado) naoPausa(id int64, texto, contem string) {
	c.b.t.Helper()
	cod, corpo := c.pausar(id, texto)
	if cod != 409 || !strings.Contains(corpo, contem) || strings.Contains(corpo, "transição") {
		c.b.t.Fatalf("quero 409 com %q: %d %s", contem, cod, corpo)
	}
}

// abre faz o que o app e o Claude Code fazem com o "abrir" de quem volta.
func (c *cenaParado) abre(id int64, sessao, settings string) {
	c.b.t.Helper()
	if cod, corpo := c.b.ola(c.r.WS, id, c.b.processo(id)); cod != 200 {
		c.b.t.Fatal(cod, corpo)
	}
	c.b.sessao(c.r.WS, id, sessao, "resume")
	c.hooks = hooksDe(c.b, settings)
	c.b.n.sinal(c.b.reg(c.r.WS), c.reg(id), c.marca(id), sinalHook{Evento: "SessionStart"}) // o que a rota da sessão faz, com a marca
}

func (c cenaParado) marca(id int64) string {
	v := c.b.n.abertura(c.b.reg(c.r.WS), id)
	c.b.n.trava.Lock()
	defer c.b.n.trava.Unlock()
	return v.marca
}

func (c cenaParado) settingsOrq() string {
	return filepath.Join(c.b.projeto, ".compasso", "dev", "missoes", "M1", "O1", "settings.json")
}

func temPergunta(args []string) bool {
	return slices.ContainsFunc(args, func(s string) bool { return strings.Contains(s, "Voce ") })
}

func TestPausarEContinuarAjudante(t *testing.T) {
	c, evento := cenaApp(t)
	c.disparar("Stop", fundo())
	e := c.b.reg(c.r.WS)
	antes := c.reg(c.a.ID)
	args := conteudo(t, filepath.Join(filepath.Dir(c.settingsAjudante()), "comando.json"))
	chaveVelha := c.b.chave(c.r.WS, fmt.Sprint(c.a.ID))
	c.devePausar(c.a.ID)
	if inicioProc(antes.PID) != 0 {
		t.Fatal("o processo segue vivo")
	}
	if ev := evento("encerrado"); ev.Agente != c.a.ID {
		t.Fatalf("%+v", ev)
	}

	// a task segue dele, ninguém é avisado e ele não conta como de pé
	if txt := c.avisos(); txt != "" {
		t.Fatalf("aviso falso: %q", txt)
	}
	c.b.confereTask(c.r.WS, c.id, "delegada", "")
	if k, err := c.b.n.contar(c.b.n.projetos()); err != nil || k.trabalhando != 0 || k.recentes != 1 { // o recente é o orquestrador
		t.Fatalf("%+v %v", k, err)
	}
	if a := c.b.agente(c.r.WS, c.a.ID); a.Estado != "encerrado" || a.Pausado == nil || a.Pausado.Desde == "" || a.Pausado.Falha != "" {
		t.Fatalf("%+v", a)
	}
	deve(t, c.orq, "c-status", nil, "A1 claude/haiku/low pausado pelo dono há ")
	if md := conteudo(t, filepath.Join(e.dir, "missoes", "M1", "missao.md")); !strings.Contains(md, "andando (A1, pausado)") {
		t.Fatal(md)
	}
	recusa(t, c.orq, "c-delegate", map[string]any{"id": c.id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "está com o A1, que o dono pausou")
	if _, _, err := c.b.n.agenteCom(c.r.WS, fmt.Sprint(c.a.ID), chaveVelha); err == nil {
		t.Fatal("a chave do pausado ainda vale")
	}
	c.naoPausa(c.a.ID, "nao", "A1 já está pausado")

	// dois cliques ao mesmo tempo: um processo só
	var juntos sync.WaitGroup
	for range 4 {
		juntos.Go(func() {
			if cod, corpo := c.despausar(c.a.ID); cod != 200 || !strings.Contains(corpo, `"abrindo"`) {
				t.Error(cod, corpo)
			}
		})
	}
	juntos.Wait()
	ev := evento("abrir")
	if ev.Agente != c.a.ID || ev.Comando.Args[0] != "--resume" || ev.Comando.Args[1] != "aj-1" || temPergunta(ev.Comando.Args) {
		t.Fatalf("%+v", ev.Comando)
	}
	var velho comandoJSON
	if err := json.Unmarshal([]byte(args), &velho); err != nil {
		t.Fatal(err)
	}
	iguais := func(xs []string) (fica []string) { // o que diz modelo, esforço, permissão e bloqueio
		return slices.DeleteFunc(slices.Clone(xs), func(s string) bool {
			return strings.Contains(s, chamadaInicial) || s == "--resume" || s == "--session-id" || s == "aj-1" || len(s) == 36
		})
	}
	if ev.Comando.Cwd != velho.Cwd || !slices.Equal(iguais(ev.Comando.Args), iguais(velho.Args)) {
		t.Fatalf("voltou diferente:\n%q\n%q", velho.Args, ev.Comando.Args)
	}
	if a := c.reg(c.a.ID); !a.Voltando() || a.Codigo() != "A1" {
		t.Fatalf("%+v", a)
	}
	c.abre(c.a.ID, "aj-1", c.settingsAjudante())
	if a := c.reg(c.a.ID); a.Estado != "vivo" || a.PausadoEm != "" || e.reaberto(a) {
		t.Fatalf("%+v reaberto=%v", a, e.reaberto(a))
	}
	if n := len(c.b.n.processos); n != 2 {
		t.Fatalf("%d processos", n)
	}
	if c.b.agente(c.r.WS, c.a.ID).Pausado != nil {
		t.Fatal("ainda diz pausado")
	}
	if url := c.rotaDoHookEm("SessionStart", 1); !strings.Contains(url, rotaAguardar) {
		t.Fatal("voltou parado sem nada que o acorde:", url)
	}

	// ele segue devendo a entrega: parado, o orquestrador sabe uma vez, como de qualquer um
	if txt := c.avisos(); !strings.Contains(txt, "A1 parou sem entregar") {
		t.Fatalf("%q", txt)
	}
	// e pausado de novo depois do aviso, ele não se repete
	escrever(t, filepath.Join(c.b.n.Casa, ".claude", "projects", "p", "aj-1.jsonl"),
		fmt.Sprintf(`{"type":"assistant","timestamp":%q,"message":{"id":"m","content":[{"type":"text","text":"parei"}]}}`+"\n", time.Now().UTC().Format(time.RFC3339)))
	c.devePausar(c.a.ID)
	if cod, corpo := c.despausar(c.a.ID); cod != 200 {
		t.Fatal(cod, corpo)
	}
	evento("abrir")
	c.abre(c.a.ID, "aj-1", c.settingsAjudante())
	if txt := c.avisos(); txt != "" {
		t.Fatalf("aviso repetido: %q", txt)
	}
	deve(t, c.orq, "c-status", nil, "parado sem entregar: A1")
}

// rotaDoHookEm: a rota do hook de comando do grupo i do evento.
func (c cenaParado) rotaDoHookEm(evento string, i int) string {
	c.b.t.Helper()
	var st struct {
		Hooks map[string][]struct{ Hooks []hookComando }
	}
	if err := lerJSON(c.settingsAjudante(), &st); err != nil || len(st.Hooks[evento]) <= i {
		c.b.t.Fatalf("%v %+v", err, st.Hooks[evento])
	}
	return st.Hooks[evento][i].Hooks[0].Args[1]
}

func TestPausarImpedimentos(t *testing.T) {
	subagente := map[string]any{"background_tasks": []any{map[string]any{"id": "s1", "type": "subagent"}}, "session_crons": []any{}}
	agendado := map[string]any{"background_tasks": []any{}, "session_crons": []any{map[string]any{"prompt": "ver o build"}}}
	for nome, caso := range map[string]struct {
		codigo, contem string
		fazer          func(c cenaParado)
	}{
		"trabalhando":     {"trabalhando", "está trabalhando", func(cenaParado) {}},
		"pergunta":        {"pergunta", "pergunta, um plano ou uma permissão", func(c cenaParado) { c.disparar("PermissionRequest", perguntaDe("Posso?")) }},
		"comando fundo":   {"segundo-plano", "comando rodando em segundo plano", func(c cenaParado) { c.disparar("Stop", fundo("b1")) }},
		"subagente":       {"segundo-plano", "subagente trabalhando em segundo plano", func(c cenaParado) { c.disparar("Stop", subagente) }},
		"agendado":        {"agendado", "marcou algo para fazer mais tarde", func(c cenaParado) { c.disparar("Stop", agendado) }},
		"limite":          {"limite", "limite da conta", func(c cenaParado) { c.disparar("StopFailure", map[string]any{"error": "rate_limit"}) }},
		"pedido a chegar": {"trabalhando", "está trabalhando", func(c cenaParado) { c.disparar("Stop", fundo()); c.chamado() }},
		"conferindo": {"conferindo", "sendo conferido", func(c cenaParado) {
			c.disparar("Stop", fundo())
			c.mexer(func(v *aberturaAgente) { v.conf.faltam = 3 })
		}},
		"abrindo o Claude": {"abrindo", "ainda está abrindo", func(c cenaParado) {
			c.disparar("Stop", fundo())
			c.mexer(func(v *aberturaAgente) { v.pronto = false })
		}},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			c, _ := cenaApp(t)
			caso.fazer(c)
			c.naoPausa(c.a.ID, "nao", caso.contem)
			if v := c.pode(c.a.ID); v.Pode || v.Codigo != caso.codigo || !strings.HasPrefix(v.Motivo, "A1 ") || v.Memoria == 0 || v.Processos != 1 {
				t.Fatalf("%+v", v)
			}
			if a := c.reg(c.a.ID); a.Estado != "vivo" || a.PausadoEm != "" || inicioProc(a.PID) == 0 {
				t.Fatalf("foi mexido: %+v", a)
			}
		})
	}
}

func (c cenaParado) mexer(f func(v *aberturaAgente)) {
	v := c.b.n.abertura(c.b.reg(c.r.WS), c.a.ID)
	c.b.n.trava.Lock()
	defer c.b.n.trava.Unlock()
	f(v)
}

// chamado: um c-continue em curso.
func (c cenaParado) chamado() {
	c.mexer(func(v *aberturaAgente) { v.chamada = &pedidoContinuar{comecou: make(chan struct{})} })
}

func (c cenaParado) pode(id int64) (v podePausarJSON) {
	c.b.t.Helper()
	c.b.ler(fmt.Sprintf("/api/agente/pausar?ws=%s&agente=%d", c.r.WS, id), &v)
	return v
}

// O que não depende do que ele está fazendo.
func TestPausarOutrasRecusas(t *testing.T) {
	c, _ := cenaApp(t)
	c.disparar("Stop", fundo())
	for texto, contem := range map[string]string{"sim": "tem texto escrito e não enviado", "talvez": "pode ter texto não enviado", "": "pode ter texto não enviado"} {
		c.naoPausa(c.a.ID, texto, contem)
	}
	if v := c.pode(c.a.ID); !v.Pode || v.Codigo != "" || v.Motivo != "" {
		t.Fatalf("%+v", v)
	}
	if cod, corpo := c.despausar(c.a.ID); cod != 409 || !strings.Contains(corpo, "A1 não está pausado") {
		t.Fatal(cod, corpo)
	}
	if cod, _ := c.pausar(999, "nao"); cod != 404 {
		t.Fatal(cod)
	}

	// a conversa que mudou depois da cópia, e a cópia que não dá para fazer
	dir := filepath.Dir(c.settingsAjudante())
	escrever(t, filepath.Join(dir, "sessoes"), "um arquivo no lugar da pasta")
	c.naoPausa(c.a.ID, "nao", "não consegui guardar a cópia da conversa do A1")
	if err := os.Remove(filepath.Join(dir, "sessoes")); err != nil {
		t.Fatal(err)
	}

	// o turno acabou agora, e o fim dele ainda não está no arquivo
	trans := filepath.Join(c.b.n.Casa, ".claude", "projects", "p", "aj-1.jsonl")
	guardada := conteudo(t, trans)
	escrever(t, trans, `{"type":"user","promptSource":"user","message":{"content":"oi"}}`+"\n")
	c.naoPausa(c.a.ID, "nao", "ainda está sendo gravada")
	c.mexer(func(v *aberturaAgente) { v.conversa.parou = time.Now().Add(-time.Minute) }) // passado o atraso, vale o hook
	c.devePausar(c.a.ID)
	escrever(t, trans, guardada)

	// na fila, abrindo, fechado e outra IA
	e := c.b.reg(c.r.WS)
	for contem, a := range map[string]RegAgente{
		"na fila":            {Estado: estadoAbrindo, FilaEm: "x"},
		"ainda está abrindo": {Estado: estadoAbrindo},
		"voltando da pausa":  {Estado: estadoVivo, PausadoEm: "x"},
		"não está aberto":    {Estado: estadoEncerrado},
		"fora do app":        {Estado: estadoVivo, Terminal: "wt"},
		`usa a CLI "codex"`:  {Estado: estadoVivo, Terminal: "app", Papel: "ajudante", CLI: "codex"},
	} {
		if i := e.impedePeloRegistro(a); !strings.Contains(i.texto, contem) {
			t.Errorf("%q: %+v", contem, i)
		}
	}
}

// Ele começa a trabalhar, ou recebe um aviso, entre a conferência e o fim do processo: não é pausado.
func TestPausarCorrida(t *testing.T) {
	c, evento := cenaApp(t)
	c.disparar("Stop", fundo())
	e, n := c.b.reg(c.r.WS), c.b.n
	trans := filepath.Join(n.Casa, ".claude", "projects", "p", "aj-1.jsonl")
	for nome, meio := range map[string]struct{ fazer, desfazer func() }{
		"começou um turno": {func() { c.disparar("UserPromptSubmit", map[string]any{"prompt": "mais uma coisa"}) }, func() { c.disparar("Stop", fundo()) }},
		"levou um aviso": {func() {
			if !n.vaiAvisar(n.abertura(e, c.a.ID)) {
				t.Fatal("recusou o aviso de quem está aberto")
			}
		}, func() { n.naoAvisou(n.abertura(e, c.a.ID)) }},
		"abriu uma pergunta": {func() { c.disparar("PermissionRequest", perguntaDe("Posso?")) }, func() { c.disparar("Stop", fundo()) }},
		"mexeu na conversa":  {func() { escrever(t, trans, conteudo(t, trans)+"{}\n") }, func() {}},
		"pediram para fechar": {func() {
			regOk(e.reg.db.Exec("UPDATE agente SET fechar_em = 'x' WHERE id = ?", c.a.ID))(t)
		}, func() { regOk(e.reg.db.Exec("UPDATE agente SET fechar_em = NULL WHERE id = ?", c.a.ID))(t) }},
	} {
		p, err := n.prepararPausa(e, c.reg(c.a.ID), "nao")
		if err != nil {
			t.Fatal(nome, err)
		}
		meio.fazer()
		if _, err := n.concluirPausa(e, c.reg(c.a.ID), p); err == nil {
			t.Fatal(nome, ": pausou")
		}
		if a := c.reg(c.a.ID); a.Estado != "vivo" || a.PausadoEm != "" || inicioProc(a.PID) == 0 {
			t.Fatalf("%s: foi mexido: %+v", nome, a)
		}
		meio.desfazer()
	}
	c.devePausar(c.a.ID)
	evento("encerrado")
	if n.vaiAvisar(n.abertura(e, c.a.ID)) {
		t.Fatal("o aviso iria para um processo que já acabou")
	}
}

// Pausas e turnos ao mesmo tempo, sem combinar a ordem: ou ele segue vivo, ou o turno chegou depois do fim.
func TestPausarCorridaSemOrdem(t *testing.T) {
	c, _ := cenaApp(t)
	c.disparar("Stop", fundo())
	e, n := c.b.reg(c.r.WS), c.b.n
	a, v := c.reg(c.a.ID), n.abertura(e, c.a.ID)
	marca := c.marca(c.a.ID)
	for range 40 {
		p, err := n.prepararPausa(e, a, "nao")
		if err != nil {
			t.Fatal(err)
		}
		var antes bool // o turno passou pela trava com o processo ainda vivo
		var juntos sync.WaitGroup
		juntos.Go(func() {
			n.sinal(e, a, marca, sinalHook{Evento: "UserPromptSubmit", Prompt: "oi"})
			n.trava.Lock()
			antes = !v.pausada
			n.trava.Unlock()
		})
		_, err = n.concluirPausa(e, a, p)
		juntos.Wait()
		if err == nil {
			if antes {
				t.Fatal("pausou quem já tinha começado a trabalhar")
			}
			return
		}
		if x := c.reg(c.a.ID); x.Estado != "vivo" || inicioProc(x.PID) == 0 {
			t.Fatalf("recusou e mexeu nele: %+v", x)
		}
		n.sinal(e, a, marca, sinalHook{Evento: "Stop"})
		c.mexer(func(v *aberturaAgente) { v.par.listou = true })
	}
}

// O servidor reinicia e o app fecha: ele segue pausado, sem aviso, e volta para a mesma conversa.
func TestPausadoSobreviveAoServidor(t *testing.T) {
	c, _ := cenaApp(t)
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "o que você acha?"})
	c.disparar("Stop", fundo())
	escrever(t, filepath.Join(c.b.n.Casa, ".claude", "projects", "p", "aj-1.jsonl"),
		fmt.Sprintf(`{"type":"user","timestamp":%q,"promptSource":"user","message":{"content":"o que você acha?"}}`+"\n"+
			`{"type":"assistant","timestamp":%[1]q,"message":{"id":"m","content":[{"type":"text","text":"acho bom"}]}}`+"\n", time.Now().UTC().Add(time.Second).Format(time.RFC3339)))
	c.devePausar(c.a.ID)
	desde := c.reg(c.a.ID).PausadoEm
	if cod, corpo := c.b.post("/interno/encerrar", nil); cod != 200 || !strings.Contains(corpo, `"encerrados":1`) { // só o orquestrador
		t.Fatal(cod, corpo)
	}
	c = c.reiniciar()
	if a := c.reg(c.a.ID); !a.Pausado() || a.PausadoEm != desde || a.PausaFalha != "" {
		t.Fatalf("%+v", a)
	}
	c.b.confereTask(c.r.WS, c.id, "delegada", "")
	if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 0 {
		t.Fatalf("aviso falso: %q", p)
	}
	if cod, corpo := c.despausar(c.a.ID); cod != 409 || !strings.Contains(corpo, "o app não está conectado") || !c.reg(c.a.ID).Pausado() {
		t.Fatal(cod, corpo)
	}
	evento := c.b.app()
	// ele falava com o dono: nem o c-continue manda nele, nem o silêncio vira "parou sem entregar"
	c.r, c.orq = c.b.orq(pedidoOrq{Terminal: "app", Missao: "M1"})
	recusa(t, c.orq, "c-continue", map[string]any{"id": "A1"}, "A1 está pausado e está conversando com o dono")
	if cod, corpo := c.b.post("/api/ajudante/reabrir", map[string]any{"ws": c.r.WS, "agente": c.a.ID}); cod != 200 { // a tela antiga
		t.Fatal(cod, corpo)
	}
	if ev := evento("abrir"); ev.Agente != c.a.ID || ev.Comando.Args[1] != "aj-1" || temPergunta(ev.Comando.Args) {
		t.Fatalf("%+v", ev)
	}
	c.abre(c.a.ID, "aj-1", c.settingsAjudante())
	if txt := c.avisos(); txt != "" {
		t.Fatalf("%q", txt)
	}
	if e := c.b.reg(c.r.WS); e.reaberto(c.reg(c.a.ID)) {
		t.Fatal("virou reaberto")
	}
}

// Não voltou, de qualquer jeito: continua pausado, dono da task, e diz por quê.
func TestPausadoNaoVolta(t *testing.T) {
	c, evento := cenaApp(t)
	c.disparar("Stop", fundo())
	c.devePausar(c.a.ID)
	e, n := c.b.reg(c.r.WS), c.b.n
	segue := func(falha string, avisos int) {
		t.Helper()
		n.fila.Wait()
		if a := c.reg(c.a.ID); !a.Pausado() || a.PausaFalha != falha || a.FecharEm != "" {
			t.Fatalf("%+v", a)
		}
		c.b.confereTask(c.r.WS, c.id, "delegada", "")
		if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != avisos {
			t.Fatalf("%q", p)
		}
	}
	volta := func() {
		t.Helper()
		if cod, corpo := c.despausar(c.a.ID); cod != 200 {
			t.Fatal(cod, corpo)
		}
		evento("abrir")
	}
	volta()
	n.falhou(e, c.a.ID, n.abertura(e, c.a.ID), "prazo")
	segue("não ficou pronto a tempo", 0)
	if a := c.b.agente(c.r.WS, c.a.ID); a.Pausado == nil || a.Pausado.Falha != "não ficou pronto a tempo" {
		t.Fatalf("%+v", a)
	}

	// o processo abriu e caiu antes de o Claude dar sinal; a segunda queda é a que conta (de_novo.go)
	volta()
	if a := c.reg(c.a.ID); a.PausaFalha != "" {
		t.Fatalf("a falha de antes ficou: %+v", a)
	}
	if cod, corpo := c.b.ola(c.r.WS, c.a.ID, c.b.processo(c.a.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	n.firmar(n.abertura(e, c.a.ID))
	c.b.matar(c.a.ID)
	c.b.espera(c.r.WS, c.a.ID, "encerrado")
	segue("o Claude Code fechou ao abrir (código 1)", 0)

	// o app fechou no meio: sem falha
	volta()
	if _, err := n.encerrarNoApp([]*espaco{e}); err != nil {
		t.Fatal(err)
	}
	segue("", 0)

	// pelo c-continue, quem pediu é avisado
	n.chamarPausados(e)
	c.r, c.orq = c.b.orq(pedidoOrq{Terminal: "app", Missao: "M1"})
	deve(t, c.orq, "c-continue", map[string]any{"id": c.id, "recado": "use o \"plano B\"\ne avise"}, "A1 estava pausado e está abrindo de novo")
	recusa(t, c.orq, "c-continue", map[string]any{"id": "A1"}, "está voltando da pausa")
	if ev := evento("abrir"); !slices.ContainsFunc(ev.Comando.Args, func(s string) bool {
		return strings.Contains(s, "Voce estava pausado") && strings.Contains(s, chamadaInicial) && !strings.Contains(s, "plano B")
	}) {
		t.Fatalf("%q", ev.Comando.Args)
	}
	n.falhou(e, c.a.ID, n.abertura(e, c.a.ID), "prazo")
	segue("não ficou pronto a tempo", 1)
	if p := c.b.pendentes(c.r.WS, c.r.Agente); !strings.Contains(p[0], "A1 não voltou da pausa: não ficou pronto a tempo. Ele segue pausado") {
		t.Fatalf("%q", p)
	}

	// e quando volta, recebe o recado inteiro, uma vez
	deve(t, c.orq, "c-continue", map[string]any{"id": c.id}, "abrindo de novo")
	evento("abrir")
	c.abre(c.a.ID, "aj-1", c.settingsAjudante())
	c.naoPausa(c.a.ID, "nao", "ainda está abrindo") // a ordem de seguir ainda não virou turno, e se perderia
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "Voce estava pausado. " + chamadaInicial})
	aj := conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
	deve(t, aj, "c-my-task", nil, "Recado do orquestrador: use o \"plano B\"\ne avise")
	if txt := deve(t, aj, "c-my-task", nil, "Protocolo do ajudante"); strings.Contains(txt, "plano B") {
		t.Fatal(txt)
	}
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")

	// entregue e pausado: nada a continuar, e o c-close o fecha sem abrir
	c.disparar("Stop", fundo())
	c.devePausar(c.a.ID)
	recusa(t, c.orq, "c-continue", map[string]any{"id": c.id}, "já entregou a task")
	deve(t, c.orq, "c-status", nil, "concluídas com ajudante aberto: A1 (task "+c.id+", pausado)")
	deve(t, c.orq, "c-close", map[string]any{"id": c.id}, "A1 estava pausado: fechado sem abrir")
	if a := c.reg(c.a.ID); a.Pausado() || a.Estado != "encerrado" || a.FecharEm == "" || a.MotivoFim != "c-close" {
		t.Fatalf("%+v", a)
	}
	c.b.confereTask(c.r.WS, c.id, "done", "")
}

func TestFecharEArquivarPausado(t *testing.T) {
	c, _ := cenaApp(t)
	c.disparar("Stop", fundo())
	c.devePausar(c.a.ID)
	arquivar := func() (int, string) { return c.b.arquivar(c.r.WS, "M1", true) }
	if cod, corpo := arquivar(); cod != 409 || !strings.Contains(corpo, "A1 pausado") {
		t.Fatal(cod, corpo)
	}
	c.b.fecha(c.r.WS, c.a.ID, "encerrado") // pela tela, sem entregar
	c.b.confereTask(c.r.WS, c.id, "sem_entrega", "A1"+doDono)
	if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 1 || !strings.Contains(p[0], "A1"+doDono) {
		t.Fatalf("%q", p)
	}
	// o orquestrador pausado é fechado junto com a missão
	regOk(c.b.reg(c.r.WS).avisos(c.r.Agente, "resposta"))(t)
	c.orqParado()
	c.devePausar(c.r.Agente)
	if cod, corpo := arquivar(); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if a := c.reg(c.r.Agente); a.Pausado() || a.FecharEm == "" {
		t.Fatalf("%+v", a)
	}
}

// orqParado: o orquestrador falou uma vez e está à espera.
func (c cenaParado) orqParado() {
	c.b.t.Helper()
	c.b.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	hooks := hooksDe(c.b, c.settingsOrq())
	disparar(c.b, hooks, "UserPromptSubmit", map[string]any{"prompt": "Voce e o O1 da missao M1. Chame c-status."})
	disparar(c.b, hooks, "Stop", fundo())
}

// O orquestrador pausado volta sozinho com a entrega, calado, e o aviso chega a ele pelo hook. A falha não vira laço.
func TestOrquestradorPausadoVoltaComAviso(t *testing.T) {
	c, evento := cenaApp(t)
	c.orqParado()
	c.devePausar(c.r.Agente)
	e, n := c.b.reg(c.r.WS), c.b.n
	if a := c.b.agente(c.r.WS, c.r.Agente); a.Pausado == nil {
		t.Fatalf("%+v", a)
	}
	if segue, _, err := n.orquestradorSegue(e, c.reg(c.r.Agente).MissaoID); !segue || err != nil {
		t.Fatal("o prazo das perguntas pararia:", segue, err)
	}
	evento("encerrado")

	aj := conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "blocked", "resumo": "Qual mês?"}, "Entregue")
	ev := evento("abrir")
	if ev.Agente != c.r.Agente || !slices.Equal(ev.Comando.Args[:2], []string{"--resume", "orq-1"}) || temPergunta(ev.Comando.Args) {
		t.Fatalf("%+v", ev.Comando)
	}
	// falhou: continua pausado, e o mesmo aviso não o chama de novo
	n.falhou(e, c.r.Agente, n.abertura(e, c.r.Agente), "prazo")
	n.fila.Wait()
	n.avisar(e, c.reg(c.r.Agente).MissaoID)
	n.fila.Wait()
	if a := c.reg(c.r.Agente); !a.Pausado() || a.PausaFalha != "não ficou pronto a tempo" {
		t.Fatalf("%+v", a)
	}
	// um aviso novo chama
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	if ev := evento("abrir"); ev.Agente != c.r.Agente {
		t.Fatalf("%+v", ev)
	}
	c.abre(c.r.Agente, "orq-1", c.settingsOrq())
	if txt := c.b.aviso(c.r.WS, c.r.Agente); !strings.Contains(txt, "Qual mês?") || !strings.Contains(txt, "10 linhas") {
		t.Fatalf("%q", txt)
	}
	// o aviso ainda não virou turno: pausar agora o perderia
	c.naoPausa(c.r.Agente, "nao", "O1 está trabalhando")
	hooks := hooksDe(c.b, c.settingsOrq())
	disparar(c.b, hooks, "UserPromptSubmit", map[string]any{"prompt": "Aviso do compasso"})
	disparar(c.b, hooks, "Stop", fundo())
	c.devePausar(c.r.Agente)
}

// O app fechando não traz o orquestrador de volta com os avisos de quem ele mesmo fechou; o próximo app traz.
func TestOrquestradorPausadoEsperaOApp(t *testing.T) {
	c, _ := cenaApp(t)
	c.orqParado()
	c.devePausar(c.r.Agente)
	if cod, corpo := c.b.post("/interno/encerrar", nil); cod != 200 || !strings.Contains(corpo, `"encerrados":1`) {
		t.Fatal(cod, corpo)
	}
	c.b.n.fila.Wait()
	if a := c.reg(c.r.Agente); !a.Pausado() || a.PausaFalha != "" || len(c.b.pendentes(c.r.WS, c.r.Agente)) != 1 {
		t.Fatalf("%+v", a)
	}
	c = c.reiniciar()
	if a := c.reg(c.r.Agente); !a.Pausado() {
		t.Fatalf("%+v", a)
	}
	if ev := c.b.app()("abrir"); ev.Agente != c.r.Agente {
		t.Fatalf("%+v", ev)
	}
}

// Fechado e aberto só o projeto, com o app conectado o tempo todo.
func TestOrquestradorPausadoEsperaOProjeto(t *testing.T) {
	c, evento := cenaApp(t)
	c.orqParado()
	c.devePausar(c.r.Agente)
	if cod, corpo := c.b.post("/api/projeto/fechar", map[string]any{"ws": c.r.WS}); cod != 200 || !strings.Contains(corpo, `"encerrados":1`) {
		t.Fatal(cod, corpo)
	}
	c.b.n.fila.Wait()
	if a := c.reg(c.r.Agente); !a.Pausado() {
		t.Fatalf("%+v", a)
	}
	if cod, corpo := c.b.post("/api/projeto/abrir", map[string]any{"ws": c.r.WS}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if ev := evento("abrir"); ev.Agente != c.r.Agente {
		t.Fatalf("%+v", ev)
	}
}

// Aberto pela missão, como o app antigo faz, o pausado volta do mesmo jeito.
func TestOrquestradorPausadoPelaMissao(t *testing.T) {
	c, _ := cenaApp(t)
	c.orqParado()
	c.devePausar(c.r.Agente)
	r, _ := c.b.orq(pedidoOrq{Terminal: "app", Missao: "M1"})
	if r.Agente != c.r.Agente || !slices.Equal(r.Comando.Args[:2], []string{"--resume", "orq-1"}) || temPergunta(r.Comando.Args) {
		t.Fatalf("%+v", r)
	}
	if a := c.reg(c.r.Agente); !a.Voltando() {
		t.Fatalf("%+v", a)
	}
}

// Tudo o que o agente abriu sai com ele, e a memória medida é a do conjunto.
func TestPausarLevaTudoEMede(t *testing.T) {
	c, evento := cenaApp(t)
	c.disparar("Stop", fundo())
	c.devePausar(c.a.ID)
	if cod, corpo := c.despausar(c.a.ID); cod != 200 {
		t.Fatal(cod, corpo)
	}
	evento("abrir")
	arq := filepath.Join(t.TempDir(), "neto") // a volta: um processo que abre outro, que abre outro (agente_test.go)
	c.b.env = []string{"PROC_HELPER=", "ANCORA_HELPER=ancora", "ANCORA_ARQ=" + arq}
	c.abre(c.a.ID, "aj-1", c.settingsAjudante())
	c.disparar("Stop", fundo())
	escrever(t, arq+".ja", "")
	neto := 0
	ate(t, "abrir o neto", func() bool { // recém-gravado, o arquivo pode estar preso por outro programa
		x, _ := os.ReadFile(arq)
		neto, _ = strconv.Atoi(string(x))
		return neto != 0
	})
	v := c.pode(c.a.ID)
	// sem console, como no GitHub, o Windows põe um conhost junto
	if v.Processos < 2 || v.Memoria < 2<<20 {
		t.Fatalf("%+v", v)
	}
	a := c.reg(c.a.ID)
	c.devePausar(c.a.ID)
	for _, p := range []int{a.PID, neto} {
		for fim := time.Now().Add(paciencia); inicioProc(p) != 0; time.Sleep(5 * time.Millisecond) {
			if time.Now().After(fim) {
				t.Fatal("sobrou o processo", p)
			}
		}
	}
	if v := c.pode(c.a.ID); v.Memoria != 0 || v.Processos != 0 || v.Codigo != "pausado" {
		t.Fatalf("%+v", v)
	}
}

// O banco da versão 4 sobe para a 5 sem perder nada, também com queda no meio, e ninguém migra pausado.
func TestPausaMigracaoPreservaTudo(t *testing.T) {
	v4 := append(regMigV2(), regEsquema3, regEsquema4)
	p := filepath.Join(t.TempDir(), "compasso.db")
	db := regOk(regAbrir(p, v4[:3]))(t) // os dados de teste não conhecem as colunas da 4
	regOk(db.Exec(regDadosV2))(t)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db = regOk(regAbrir(p, v4))(t)
	regOk(db.Exec("UPDATE frente SET espera = 'o dono'"))(t)
	antes, formato := regConteudo(t, db), regFormato(t, db)
	if _, err := regAbrir(p, append(slices.Clone(v4), regEsquema5+"SELECT nada FROM nao_existe;")); err == nil {
		t.Fatal("migração quebrada passou")
	}
	if !slices.Equal(formato, regFormato(t, db)) {
		t.Fatal("a migração que falhou deixou rastro")
	}
	// processo que morre antes do commit: o banco e o WAL como estão no disco nessa hora
	caiu := filepath.Join(t.TempDir(), "compasso.db")
	tx := regOk(db.Begin())(t)
	regOk(tx.Exec(regEsquema5 + "PRAGMA user_version = 5;"))(t)
	for _, suf := range []string{"", "-wal"} {
		if err := os.WriteFile(caiu+suf, regOk(os.ReadFile(p+suf))(t), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	if v, _ := regVersao(t, caiu); v != 4 {
		t.Fatalf("depois da queda: versão %d", v)
	}
	regMigrou(t, caiu, antes)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	for range 2 { // e de novo, já na 5
		regMigrou(t, p, antes)
	}
	r := regOk(abrirRegistro(p))(t)
	defer r.Fechar()
	for _, a := range regOk(r.Agentes(0))(t) {
		if a.PausadoEm != "" || a.PausaFalha != "" {
			t.Fatalf("migrou pausado: %+v", a)
		}
	}
	if x := regTextos(t, r.db, "SELECT espera FROM frente"); !slices.Equal(x, []string{"o dono"}) {
		t.Fatalf("%q", x)
	}
	copias := regCopiasDe(t, p)
	ultima := copias[len(copias)-1]
	if v, _ := regVersao(t, ultima); v != 4 {
		t.Fatalf("a cópia de antes da 5 está na versão %d", v)
	}
	volta := regOk(regAbrir(ultima, v4))(t) // a cópia de segurança é a de antes, inteira
	defer volta.Close()
	if x := regConteudo(t, volta); !reflect.DeepEqual(x, antes) {
		t.Fatalf("a cópia difere do banco de antes: %q", x)
	}
}

// Com a chave desligada o aviso espera e a árvore o conta; religada, o orquestrador volta. A abertura automática do app
// não tira ninguém da pausa.
func TestOrquestradorPausadoNaoVoltaSozinho(t *testing.T) {
	c, evento := cenaApp(t)
	c.orqParado()
	c.devePausar(c.r.Agente)
	evento("encerrado")
	ligar := func(v any) (int, string) {
		return c.b.post("/api/config", map[string]any{"orquestrador_pausado_volta": v})
	}
	if cod, corpo := ligar("sim"); cod != 400 {
		t.Fatal(cod, corpo)
	}
	if cod, corpo := ligar(false); cod != 200 || !strings.Contains(corpo, `"orquestrador_pausado_volta":false`) {
		t.Fatal(cod, corpo)
	}
	aj := conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	c.b.n.fila.Wait()
	if a := c.b.agente(c.r.WS, c.r.Agente); a.Pausado == nil || a.Pausado.Avisos != 1 || !c.reg(c.r.Agente).Pausado() {
		t.Fatalf("%+v", a.Pausado)
	}

	// o app abrindo por conta própria: nada abre, e a resposta diz de que missão se trata
	for _, missao := range []string{"", "M1"} {
		cod, corpo := c.b.post("/api/orquestrador", map[string]any{"projeto": c.b.projeto, "missao": missao, "terminal": "app", "automatico": true})
		if cod != 200 || !strings.Contains(corpo, `"pausado":true`) || !strings.Contains(corpo, `"missao":1`) || !c.reg(c.r.Agente).Pausado() {
			t.Fatal(missao, cod, corpo)
		}
	}

	if cod, corpo := ligar(true); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if ev := evento("abrir"); ev.Agente != c.r.Agente {
		t.Fatalf("%+v", ev)
	}
	// voltando, o segundo pedido automático também não é recusa
	if cod, corpo := c.b.post("/api/orquestrador", map[string]any{"projeto": c.b.projeto, "terminal": "app", "automatico": true}); cod != 200 || !strings.Contains(corpo, `"pausado":true`) {
		t.Fatal(cod, corpo)
	}
}
