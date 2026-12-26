package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func (c cenaParado) settingsAjudante() string {
	return filepath.Join(c.b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", c.id, c.a.Codigo(), "settings.json")
}

// rotaDoHook: a rota que o hook de fim de turno do ajudante chama, com a marca da abertura dele.
func (c cenaParado) rotaDoHook(evento string) string {
	c.b.t.Helper()
	var st struct {
		Hooks map[string][]struct{ Hooks []hookComando }
	}
	if err := lerJSON(c.settingsAjudante(), &st); err != nil {
		c.b.t.Fatal(err)
	}
	h := st.Hooks[evento][0].Hooks[0]
	if h.Command != c.b.n.Exe || len(h.Args) != 2 || h.Args[0] != "aguardar" {
		c.b.t.Fatalf("hook %s: %+v", evento, h)
	}
	return strings.TrimPrefix(h.Args[1], c.b.n.url())
}

// aguardar faz o que o hook faz: espera, e o que vier sai no canal ("" = saiu sem acordar). Volta com a espera já ligada.
func (c cenaParado) aguardar(rota string) <-chan string {
	c.b.t.Helper()
	ctx, cancelar := context.WithCancel(context.Background())
	c.b.t.Cleanup(cancelar)
	k := c.b.reg(c.r.WS).chave(c.a.ID)
	atual := func() *espera {
		c.b.n.trava.Lock()
		defer c.b.n.trava.Unlock()
		return c.b.n.esperas[k]
	}
	antes, veio := atual(), make(chan string, 1)
	go func() {
		txt, _ := aguardarCliente(ctx, c.b.srv.URL+rota, func() error { return nil })
		veio <- txt
	}()
	for fim := time.Now().Add(10 * time.Second); atual() == antes; time.Sleep(time.Millisecond) {
		if time.Now().After(fim) {
			c.b.t.Fatal("o aguardar não ligou")
		}
	}
	return veio
}

type respostaTool struct {
	txt  string
	erro bool
}

// mandar chama o c-continue sem esperar a resposta.
func (c cenaParado) mandar(args map[string]any) <-chan respostaTool {
	r := make(chan respostaTool, 1)
	c.b.t.Cleanup(c.b.n.Soltar) // o relógio é falso: se o teste falhar, o pedido em curso acaba aqui
	go func() {
		txt, erro := chamar(c.b.t, c.orq, "c-continue", args)
		r <- respostaTool{txt, erro}
	}()
	return r
}

func vem[T any](t *testing.T, c <-chan T) T {
	t.Helper()
	select {
	case v := <-c:
		return v
	case <-time.After(10 * time.Second):
		t.Fatal("não veio")
		panic("")
	}
}

// chamando espera o pedido estar em curso no servidor.
func (c cenaParado) chamando() {
	c.b.t.Helper()
	v := c.b.n.abertura(c.b.reg(c.r.WS), c.a.ID)
	for fim := time.Now().Add(10 * time.Second); time.Now().Before(fim); time.Sleep(time.Millisecond) {
		c.b.n.trava.Lock()
		tem := v.chamada != nil
		c.b.n.trava.Unlock()
		if tem {
			return
		}
	}
	c.b.t.Fatal("o pedido não entrou")
}

// acordou: o hook que o Claude Code manda quando o aguardar sai com 2.
func (c cenaParado) acordou(aviso string) {
	c.b.t.Helper()
	c.disparar("UserPromptSubmit", map[string]any{"prompt": "<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\n" + aviso + "</system-reminder>"})
}

func (c cenaParado) recusado(contem string) {
	c.b.t.Helper()
	r := vem(c.b.t, c.mandar(map[string]any{"id": c.id}))
	if !r.erro || !strings.Contains(r.txt, contem) {
		c.b.t.Fatalf("erro=%t %q, quero %q", r.erro, r.txt, contem)
	}
}

// acorda faz o caminho inteiro, com o ajudante já parado, e devolve o que ele leu e a resposta da ferramenta.
func (c cenaParado) acorda(args map[string]any) (leu, resposta string) {
	c.b.t.Helper()
	veio := c.aguardar(c.rotaDoHook("Stop"))
	r := c.mandar(args)
	select {
	case x := <-r:
		c.b.t.Fatalf("respondeu antes de ele acordar: %+v", x)
	case leu = <-veio:
	case <-time.After(10 * time.Second):
		c.b.t.Fatal("o recado não veio")
	}
	c.acordou(leu)
	x := vem(c.b.t, r)
	if x.erro {
		c.b.t.Fatal(x.txt)
	}
	return leu, x.txt
}

func TestContinuarAcorda(t *testing.T) {
	c := novaCenaParado(t)
	const pedido = "Aviso do compasso (não é erro):\nO orquestrador pede que você continue a task 001-contar-linhas de onde parou. Confira o que já está pronto antes de refazer.\n"
	for i, x := range []struct {
		args map[string]any
		leu  string
	}{
		{map[string]any{"id": "1"}, pedido},
		{map[string]any{"id": c.id, "recado": " Use o banco de teste.\nSó ele. "}, pedido + "Recado do orquestrador: Use o banco de teste.\nSó ele.\n"},
		{map[string]any{"id": "a1"}, pedido},
	} {
		c.disparar("Stop", fundo())
		if txt := c.avisos(); !strings.Contains(txt, "parado — A1 parou sem entregar") { // depois de acordado, a parada seguinte também avisa
			t.Fatal(i, txt)
		}
		leu, resposta := c.acorda(x.args)
		if leu != x.leu || resposta != "A1 voltou a trabalhar na task "+c.id+". O aviso da entrega chega sozinho." {
			t.Fatalf("%d: leu %q\nresposta %q", i, leu, resposta)
		}
		if n := c.recebidas(); n != 0 {
			t.Fatal("contou como mensagem do dono:", n)
		}
		c.recusado("A1 está trabalhando agora")
		deve(t, c.orq, "c-status", nil, "0 parado(s)")
	}
}

func (c cenaParado) recebidas() int {
	_, t := c.b.n.turnoConversa(c.b.reg(c.r.WS), c.a.ID)
	return t.recebida.N - 1 // a pergunta inicial
}

// Dois pedidos juntos acordam uma vez só: o segundo é recusado, antes e depois de o recado sair.
func TestContinuarUmaVezSo(t *testing.T) {
	c := novaCenaParado(t)
	c.disparar("Stop", fundo())
	r := c.mandar(map[string]any{"id": c.id, "recado": "primeiro"})
	c.chamando()
	c.recusado("A1 já recebeu um pedido e ainda não começou")
	rota := c.rotaDoHook("Stop")
	if leu := vem(t, c.aguardarSolto(rota)); !strings.Contains(leu, "primeiro") {
		t.Fatal(leu)
	}
	c.recusado("A1 já recebeu um pedido e ainda não começou")
	segundo := c.aguardar(rota)
	c.acordou("x")
	if x := vem(t, r); x.erro {
		t.Fatal(x.txt)
	}
	select {
	case txt := <-segundo:
		t.Fatal("acordou de novo:", txt)
	default:
	}
}

// aguardarSolto: como o aguardar, para quando o recado já está lá e a espera nem chega a ficar ligada.
func (c cenaParado) aguardarSolto(rota string) <-chan string {
	veio := make(chan string, 1)
	go func() {
		txt, _ := aguardarCliente(context.Background(), c.b.srv.URL+rota, func() error { return nil })
		veio <- txt
	}()
	return veio
}

func TestContinuarRecusa(t *testing.T) {
	stop := func(c cenaParado) { c.disparar("Stop", fundo()) }
	for nome, x := range map[string]struct {
		fazer func(cenaParado) cenaParado
		quero string
	}{
		"trabalhando": {func(c cenaParado) cenaParado { return c }, "A1 está trabalhando agora"},
		"pergunta aberta": {func(c cenaParado) cenaParado {
			c.disparar("PermissionRequest", perguntaDe("Posso?"))
			return c
		}, "A1 está com uma pergunta, um plano ou uma permissão aberta na tela: peça ao dono para responder"},
		"pergunta de subagente depois de parar": {func(c cenaParado) cenaParado {
			stop(c)
			p := perguntaDe("Posso?")
			p["agent_id"] = "sub"
			c.disparar("PermissionRequest", p)
			return c
		}, "aberta na tela"},
		"entregou": {func(c cenaParado) cenaParado {
			aj := conectar(c.b.t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
			deve(c.b.t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
			stop(c)
			return c
		}, "A1 já entregou a task 001-contar-linhas: se falta algo, c-close e delegue de novo"},
		"encerrado": {func(c cenaParado) cenaParado { stop(c); c.b.encerrar(c.r.WS, c.a.ID); return c },
			"A1 já foi fechado: se falta algo na task 001-contar-linhas, delegue de novo"},
		"reaberto": {func(c cenaParado) cenaParado { stop(c); c.b.encerrar(c.r.WS, c.a.ID); return c.reabrir() },
			"A1 foi reaberto pelo dono e conversa com ele"},
		"o dono escreveu": {func(c cenaParado) cenaParado {
			c.disparar("Interrupt", nil)
			c.disparar("UserPromptSubmit", map[string]any{"prompt": "mude isso"})
			stop(c)
			return c
		}, "A1 está conversando com o dono"},
		"o dono recusou com texto": {func(c cenaParado) cenaParado {
			c.disparar("PermissionRequest", perguntaDe("Posso?"))
			c.disparar("PostToolBatch", nil)
			stop(c)
			return c
		}, "A1 está conversando com o dono"},
		"Esc": {func(c cenaParado) cenaParado { c.disparar("Interrupt", nil); return c }, "A1 foi interrompido pelo dono com Esc"},
		"subagente": {func(c cenaParado) cenaParado {
			c.disparar("Stop", map[string]any{"background_tasks": []any{map[string]any{"id": "s1", "type": "subagent", "status": "running"}}})
			return c
		}, "A1 tem um subagente ainda trabalhando"},
		"limite que volta sozinho": {func(c cenaParado) cenaParado { c.bater(); return c },
			"A1 parou pelo limite da conta e continua sozinho quando ele voltar. Não feche nem delegue de novo."},
		"espera cancelada, e o limite não voltou": {func(c cenaParado) cenaParado {
			c.bater()
			c.conversa(regCota(time.Now().Add(time.Hour).Unix(), time.Now()), regTela(telaCancelada, time.Now()))
			return c // sem esperar a olhada: o c-continue lê a conversa
		}, "A1 parou pelo limite da conta, que só volta "},
		"aberto por uma versão antiga": {func(c cenaParado) cenaParado {
			stop(c)
			b, err := os.ReadFile(c.settingsAjudante())
			if err != nil {
				c.b.t.Fatal(err)
			}
			escrever(c.b.t, c.settingsAjudante(), strings.ReplaceAll(string(b), rotaAguardar, "/x"))
			return c
		}, "A1 não tem como ser acordado daqui, porque foi aberto antes desta versão do compasso"},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			x.fazer(novaCenaParado(t)).recusado(x.quero)
		})
	}
}

func TestContinuarAlvo(t *testing.T) {
	c := novaCenaParado(t)
	c.disparar("Stop", fundo())
	nova := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "outra coisa"}, "id: "))[1]
	recusa(t, c.orq, "c-continue", map[string]any{"id": nova}, "nunca foi delegada")
	recusa(t, c.orq, "c-continue", map[string]any{"id": "A9"}, "a M1 não tem o ajudante A9")
	recusa(t, c.orq, "c-continue", map[string]any{"id": "O1"}, `não tem a task "O1"`)
	recusa(t, c.orq, "c-continue", map[string]any{"id": "77"}, `não tem a task "77"`)
	recusa(t, c.orq, "c-continue", map[string]any{"id": c.id, "recado": strings.Repeat("ç", maxRecado+1)}, "recado com 2001 letras, e o máximo é 2000")
	aj := conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID))
	recusa(t, aj, "c-continue", map[string]any{"id": c.id}, "ferramenta de orquestrador")
}

func TestContinuarAindaNaoAbriu(t *testing.T) {
	c := novaCenaParado(t)
	e, tk := c.b.reg(c.r.WS), RegTask{Codigo: "002-x"}
	for quero, a := range map[string]RegAgente{
		"A3 ainda está na fila":  {Papel: "ajudante", Num: 3, Estado: "abrindo", FilaEm: "x"},
		"A3 ainda está abrindo":  {Papel: "ajudante", Num: 3, Estado: "abrindo"},
		"A3 já foi fechado":      {Papel: "ajudante", Num: 3, Estado: "falhou"},
		"A3 já foi fechado: se ": {Papel: "ajudante", Num: 3, Estado: "vivo", FecharEm: "x"},
	} {
		if err := e.recusaRegistro(a, tk); err == nil || !strings.Contains(err.Error(), quero) {
			t.Errorf("%v, quero %q", err, quero)
		}
	}
}

func TestContinuarDepoisDoLimite(t *testing.T) {
	const semHora = "Não se sabe a hora em que o limite volta"
	voltou := regCota(time.Now().Add(-time.Second).Unix(), time.Now().Add(-2*time.Second))
	for nome, x := range map[string]struct {
		config []string
		fazer  func(cenaParado)
		hora   bool
	}{
		"cancelada": {nil, func(c cenaParado) { c.conversaNova(voltou, regTela(telaCancelada, time.Now())) }, true},
		"desistiu": {nil, func(c cenaParado) {
			c.notificar(avisoDesistiu, "x")
			c.conversaNova(voltou, regTela(telaDesistiu, time.Now()))
		}, true},
		"desligada":      {[]string{`{"limite_continuar":false}`}, func(c cenaParado) { c.conversaNova(voltou) }, true},
		"sem hora":       {[]string{`{"limite_continuar":false}`}, func(cenaParado) {}, false},
		"falta um Enter": {nil, func(c cenaParado) { c.notificar(avisoEnter, "x") }, false},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			c := novaCenaParado(t, x.config...)
			// o dono falou com ele antes, mas quem o parou foi o limite
			c.disparar("UserPromptSubmit", map[string]any{"prompt": "continue"})
			c.bater()
			x.fazer(c)
			if _, resposta := c.acorda(map[string]any{"id": c.id}); strings.Contains(resposta, semHora) == x.hora {
				t.Fatal(resposta)
			}
			c.quero("")
		})
	}
}

// conversaNova: o erro com a hora da volta já passada, num ajudante que abriu antes dele.
func (c cenaParado) conversaNova(linhas ...string) {
	c.b.t.Helper()
	if _, err := c.b.reg(c.r.WS).reg.db.Exec("UPDATE agente SET vivo_em = ? WHERE id = ?", time.Now().Add(-time.Minute).Format(time.RFC3339), c.a.ID); err != nil {
		c.b.t.Fatal(err)
	}
	c.conversa(linhas...)
}

// O recado que não chega não fica para depois, e a ferramenta diz.
func TestContinuarNaoChegou(t *testing.T) {
	vencer := func(c cenaParado) {
		c.rel.armou(c.b.t, esperaAcordar) // o pedido entra antes de o prazo dele ser armado
		c.rel.vencer(c.b.n, func(d time.Duration) bool { return d == esperaAcordar })
	}
	comRecado := func(c cenaParado) map[string]any { return map[string]any{"id": c.id, "recado": "x"} }
	confere := func(t *testing.T, r <-chan respostaTool, quero string) {
		t.Helper()
		if x := vem(t, r); !x.erro || !strings.Contains(x.txt, quero) {
			t.Fatalf("%+v, quero %q", x, quero)
		}
	}
	sobrou := func(c cenaParado) {
		c.b.t.Helper()
		e := c.b.reg(c.r.WS)
		if txt, velho := c.b.n.recado(e, c.a, c.b.n.abertura(e, c.a.ID).marca); txt != "" || velho {
			c.b.t.Fatalf("sobrou %q %t", txt, velho)
		}
	}
	t.Run("ninguém esperando", func(t *testing.T) {
		c := novaCenaParado(t)
		c.disparar("Stop", fundo())
		r := c.mandar(comRecado(c))
		c.chamando()
		vencer(c)
		confere(t, r, "A1 não respondeu e nada foi enviado. Tente de novo em um minuto")
		sobrou(c)
		c.acorda(comRecado(c)) // e dá para tentar de novo
	})
	t.Run("levou e não começou", func(t *testing.T) {
		c := novaCenaParado(t)
		c.disparar("Stop", fundo())
		veio := c.aguardar(c.rotaDoHook("Stop"))
		r := c.mandar(comRecado(c))
		vem(t, veio)
		vencer(c)
		confere(t, r, "A1 recebeu o pedido, mas não começou a trabalhar: deve haver um menu aberto")
		sobrou(c)
		c.recusado("A1 já recebeu um pedido e ainda não começou") // o de antes ainda vai acordá-lo
		c.disparar("Stop", fundo())                               // o hook do começo do turno se perdeu
		c.acorda(comRecado(c))
	})
	t.Run("voltou por outro motivo", func(t *testing.T) {
		c := novaCenaParado(t)
		c.disparar("Stop", fundo())
		r := c.mandar(comRecado(c))
		c.chamando()
		c.disparar("UserPromptSubmit", map[string]any{"prompt": "oi"})
		confere(t, r, "A1 voltou a trabalhar por outro motivo antes de o pedido chegar")
		sobrou(c)
	})
	t.Run("morreu, e a abertura nova não herda", func(t *testing.T) {
		c := novaCenaParado(t)
		c.disparar("Stop", fundo())
		velha := c.rotaDoHook("Stop")
		r := c.mandar(comRecado(c))
		c.chamando()
		c.b.encerrar(c.r.WS, c.a.ID)
		c = c.reabrir()
		sobrou(c)
		vencer(c)
		confere(t, r, "A1 foi reaberto pelo dono")
		// o aguardar que sobrou da abertura anterior sai, em vez de tomar o lugar do novo
		novo := c.aguardar(c.rotaDoHook("Stop"))
		resp, err := http.Get(c.b.srv.URL + velha)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusGone {
			x, _ := io.ReadAll(resp.Body)
			t.Fatal(resp.StatusCode, string(x))
		}
		select {
		case <-novo:
			t.Fatal("o novo saiu")
		case <-time.After(50 * time.Millisecond): // a saída dele, se houvesse, já teria sido mandada antes da resposta acima
		}
	})
	t.Run("o servidor saiu", func(t *testing.T) {
		c := novaCenaParado(t)
		c.disparar("Stop", fundo())
		r := c.mandar(comRecado(c))
		c.chamando()
		c.b.n.Soltar()
		confere(t, r, "o servidor do compasso está reiniciando e o pedido não chegou ao A1")
	})
}

// O servidor que sobe com o ajudante já parado o acorda do mesmo jeito, e lê na conversa o que não viu.
func TestContinuarDepoisDeReiniciar(t *testing.T) {
	logo := func(texto string) string { // os casos rodam juntos: tem de ser depois de cada ajudante abrir
		return strings.Replace(texto, horaTeste, time.Now().Add(time.Minute).UTC().Format(time.RFC3339Nano), 1)
	}
	inicial := logo(regUser("human", "Voce e o A1. "+chamadaInicial))
	for nome, x := range map[string]struct {
		linhas []string
		quero  string // "" = acorda
	}{
		"parado":                  {[]string{inicial, logo(regTexto("parei"))}, ""},
		"o dono interrompeu":      {[]string{inicial, logo(regUser("", "[Request interrupted by user]"))}, "A1 foi interrompido pelo dono com Esc"},
		"o dono conversa":         {[]string{inicial, logo(regUser("human", "e agora?")), logo(regTexto("isso"))}, "A1 está conversando com o dono"},
		"conversa de outra época": {[]string{regUser("human", "antes de abrir"), inicial, logo(regTexto("parei"))}, ""},
	} {
		t.Run(nome, func(t *testing.T) {
			t.Parallel()
			c := novaCenaParado(t)
			c.conversa(x.linhas...)
			c.disparar("Stop", fundo())
			c = c.reiniciar()
			c.recusado("A1 pode ter uma pergunta aberta na tela, e o servidor, que acabou de subir, ainda não sabe")
			for range olhadasAoSubir {
				c.rel.vencer(c.b.n, func(d time.Duration) bool { return d == olharDialogo })
			}
			if x.quero != "" {
				c.recusado(x.quero)
				return
			}
			c.acorda(map[string]any{"id": c.id})
		})
	}
}

func TestDonoFalou(t *testing.T) {
	dono, esc, aviso := regUser("human", "oi"), regUser("", "[Request interrupted by user]"), regUser("task-notification", fimDaTarefa)
	depois := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	for nome, x := range map[string]struct {
		linhas             []string
		inicio             time.Time
		interrompeu, falou bool
	}{
		"vazia":                          {},
		"só avisos":                      {linhas: []string{aviso, regTexto("ok")}},
		"escreveu, e um aviso o acordou": {linhas: []string{dono, regTexto("ok"), aviso}, falou: true},
		"Esc":                            {linhas: []string{dono, esc}, interrompeu: true},
		"Esc e depois escreveu":          {linhas: []string{esc, dono, regTexto("ok")}, falou: true},
		"a volta do limite":              {linhas: []string{regUser("auto-continuation", voltouNaHora), regUser("", voltouAntes)}},
		"antes de abrir":                 {linhas: []string{dono, esc}, inicio: depois},
		"linha estragada":                {linhas: []string{dono, `{"type":`}, falou: true},
	} {
		txt := strings.Join(append(x.linhas, ""), "\n")
		interrompeu, falou, err := donoFalou(strings.NewReader(txt), int64(len(txt)), x.inicio)
		if err != nil || interrompeu != x.interrompeu || falou != x.falou {
			t.Errorf("%s: %t %t %v", nome, interrompeu, falou, err)
		}
	}
}

// O hook que acorda vai nos dois fins de turno do ajudante, junto do que conta a parada; a URL traz a marca da abertura.
func TestHookQueAcordaOAjudante(t *testing.T) {
	c := novaCenaParado(t)
	for _, ev := range []string{"Stop", "StopFailure"} {
		if rota := c.rotaDoHook(ev); !strings.HasPrefix(rota, rotaAguardar+"?ws="+c.r.WS+"&agente=") || !strings.Contains(rota, "&ab=") {
			t.Fatal(ev, rota)
		}
		if c.hooks[ev] == "" {
			t.Fatal(ev, "sem o hook que conta a parada")
		}
	}
	if n := strings.Count(conteudo(t, c.settingsAjudante()), `"asyncRewake": true`); n != 2 {
		t.Fatal(n, "hooks acordam")
	}
}

// O dono pode cancelar o c-continue no meio, e o servidor não fica sabendo: a entrega que chega enquanto ele espera não vai na
// resposta, que talvez ninguém leia. Fica para o fim do turno ou a próxima ferramenta.
func TestContinuarNaoGastaOsAvisos(t *testing.T) {
	c := novaCenaParado(t)
	c.disparar("Stop", fundo())
	e := c.b.reg(c.r.WS)
	if err := e.reg.CriarMensagem(RegMensagem{MissaoID: c.a.MissaoID, Tipo: "texto", Texto: "ENTREGA DE OUTRO"}); err != nil {
		t.Fatal(err)
	}
	if _, resposta := c.acorda(map[string]any{"id": c.id}); strings.Contains(resposta, "ENTREGA DE OUTRO") {
		t.Fatal(resposta)
	}
	deve(t, c.orq, "c-status", nil, "ENTREGA DE OUTRO")
}
