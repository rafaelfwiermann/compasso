package main

// Agente que cai ao abrir: abre de novo uma vez, sozinho, e só a segunda queda vira aviso.

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestCaiuAoAbrir(t *testing.T) {
	bom := RegAgente{Estado: "vivo", Terminal: "app"}
	com := func(f func(*RegAgente)) RegAgente { a := bom; f(&a); return a }
	for i, c := range []struct {
		a      RegAgente
		falou  bool
		codigo int
		durou  time.Duration
		quero  bool
	}{
		{bom, false, 1, 250 * time.Millisecond, true},
		{com(func(a *RegAgente) { a.Estado = "abrindo" }), false, 1, 0, true},
		{bom, false, 0, 0, false},
		{bom, false, 1, cedoDemais, false},
		{bom, true, 1, 0, false},
		{com(func(a *RegAgente) { a.Terminal = "wt" }), false, 1, 0, false},
		{com(func(a *RegAgente) { a.FecharEm = "x" }), false, 1, 0, false},
		{com(func(a *RegAgente) { a.Estado, a.FilaEm = "abrindo", "x" }), false, 1, 0, false},
		{com(func(a *RegAgente) { a.Estado = "falhou" }), false, 1, 0, false},
	} {
		if v := caiuAoAbrir(c.a, c.falou, c.codigo, c.durou); v != c.quero {
			t.Errorf("caso %d: %v", i, v)
		}
	}
	if n := NovoNucleo(); esperaDeNovo+30*time.Second >= n.Prazo { // 30 s: ESPERA_PROGRAMA do app
		t.Error("a segunda tentativa não cabe no prazo do olá")
	}
}

// cenaQueda: um agente aberto no app, vivo e sem sinal nenhum do Claude.
type cenaQueda struct {
	*bancada
	r      respostaOrq
	id     int64
	task   string // "" = é o orquestrador
	args   []string
	evento func(string) eventoJSON
	rel    *relogioFake
}

func novaCenaQueda(t *testing.T, papel string) *cenaQueda {
	t.Helper()
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })
	c := &cenaQueda{bancada: b, evento: b.app(), rel: rel}
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	c.r, c.id, c.args = r, r.Agente, r.Comando.Args
	if papel == "ajudante" {
		c.task = b.delegar(orq, "Cair")
		ev := c.evento("abrir")
		c.id, c.args = ev.Agente, ev.Comando.Args
		c.abrir()
	}
	return c
}

func (c *cenaQueda) agente() RegAgente {
	c.t.Helper()
	a, err := c.reg(c.r.WS).reg.Agente(c.id)
	if err != nil {
		c.t.Fatal(err)
	}
	return a
}

func (c *cenaQueda) abrir() {
	c.t.Helper()
	if cod, corpo := c.ola(c.r.WS, c.id, c.processo(c.id)); cod != 200 {
		c.t.Fatal(cod, corpo)
	}
}

// cair mata o processo como quem sai com erro, e espera o servidor tratar.
func (c *cenaQueda) cair(estado string) (pid int) {
	c.t.Helper()
	pid = c.agente().PID
	c.matar(c.id)
	c.espera(c.r.WS, c.id, estado)
	c.n.fila.Wait()
	return pid
}

func (c *cenaQueda) relato(pid int, digitou bool) bool {
	c.t.Helper()
	cod, corpo := c.post("/interno/caiu", quedaNoApp{c.r.WS, c.id, pid, 1, digitou})
	if cod != 200 {
		c.t.Fatal(cod, corpo)
	}
	return strings.Contains(corpo, "true")
}

func (c *cenaQueda) esperar() {
	c.rel.vencer(c.n, func(d time.Duration) bool { return d == esperaDeNovo })
}

// vezes conta as linhas do registro de eventos com a ação.
func (c *cenaQueda) vezes(acao string) (n int) {
	c.t.Helper()
	arqs, _ := filepath.Glob(filepath.Join(dirLog(c.projeto), "eventos-*.jsonl"))
	for _, a := range arqs {
		x, err := os.ReadFile(a)
		if err != nil {
			c.t.Fatal(err)
		}
		n += strings.Count(string(x), `"acao":"`+acao+`"`)
	}
	return n
}

func (c *cenaQueda) avisos(quero int) {
	c.t.Helper()
	if p := c.pendentes(c.r.WS, c.r.Agente); len(p) != quero {
		c.t.Fatalf("quero %d avisos: %q", quero, p)
	}
}

func TestCaiAoAbrirEAbreDeNovo(t *testing.T) {
	for _, papel := range []string{"orquestrador", "ajudante"} {
		t.Run(papel, func(t *testing.T) {
			c := novaCenaQueda(t, papel)
			pid := c.cair("abrindo")
			c.evento("encerrado")
			if !c.relato(pid, false) || !c.relato(pid, false) { // o app conta a mesma queda, até repetido
				t.Fatal("o app acharia que falhou")
			}
			c.avisos(0)
			if a := c.arvore(c.r.WS).Missoes[0].Agentes; a[len(a)-1].Estado != "abrindo" {
				t.Fatalf("%+v", a)
			}
			c.esperar()
			ev := c.evento("abrir")
			if ev.Agente != c.id || ev.Missao != 1 || !slices.Equal(ev.Comando.Args, c.args) {
				t.Fatalf("não é o mesmo comando: %+v", ev)
			}
			c.abrir()
			if q, d := c.vezes("caiu_ao_abrir"), c.vezes("abrindo_de_novo"); q != 1 || d != 1 {
				t.Fatal("no registro:", q, d)
			}
			// os hooks do mesmo comando valem na abertura nova
			c.hook()
			if x := c.n.pendente(c.reg(c.r.WS), c.agente()); x.trava != "" {
				t.Fatalf("o hook se perdeu: %+v", x)
			}
			c.avisos(0)
			if c.task != "" {
				aj := conectar(t, c.srv.URL, c.projeto, fmt.Sprint(c.id))
				deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
			}
		})
	}
}

// A segunda abertura é inteira: chave nova, que a de antes não substitui, e o settings.json com que ele abriu na primeira.
func TestSegundaAberturaTemChaveEOpcoes(t *testing.T) {
	for _, papel := range []string{"orquestrador", "ajudante"} {
		t.Run(papel, func(t *testing.T) {
			c := novaCenaQueda(t, papel)
			velha := c.headers(c.r.WS, c.id).chave
			dir, err := c.reg(c.r.WS).dirAgente(c.agente())
			if err != nil {
				t.Fatal(err)
			}
			opcoes := conteudo(t, filepath.Join(dir, "settings.json"))
			if !strings.Contains(opcoes, `"forceLoginMethod"`) || acharGitBash() != "" && !strings.Contains(opcoes, `"statusLine"`) {
				t.Fatal("sem a assinatura ou a linha de status:", opcoes)
			}
			entra := func(chave string) bool {
				return c.cru(fmt.Sprintf("POST /interno/espera?ws=%s&agente=%d", c.r.WS, c.id), chave) != 401
			}
			if !entra(velha) {
				t.Fatal("a chave da primeira vez não valia")
			}
			c.cair("abrindo")
			if entra(velha) {
				t.Fatal("a chave de quem caiu ainda vale na espera")
			}
			c.esperar()
			chaves := []string{velha}
			for _, v := range c.evento("abrir").Comando.Env {
				if chave, ok := strings.CutPrefix(v, envChave+"="); ok {
					chaves = append(chaves, chave)
				}
			}
			if len(chaves) != 2 || !entra(chaves[1]) || entra(velha) {
				t.Fatalf("%d chaves, ou a nova não vale, ou a velha voltou", len(chaves))
			}
			c.abrir()
			if !entra(chaves[1]) {
				t.Fatal("o olá derrubou a chave que o processo recebeu")
			}
			if conteudo(t, filepath.Join(dir, "settings.json")) != opcoes {
				t.Fatal("o settings.json mudou")
			}
			for _, raiz := range []string{c.n.Casa, c.projeto} {
				for arq, x := range retrato(t, raiz) {
					for _, chave := range chaves {
						if strings.Contains(x, chave) {
							t.Error("chave de agente em", arq)
						}
					}
				}
			}
		})
	}
}

// Dois projetos com o orquestrador na espera: fechar um cancela só a dele, e o outro abre no projeto certo.
func TestFecharProjetoNaEsperaNaoTocaNoOutro(t *testing.T) {
	c := novaCenaQueda(t, "orquestrador")
	outro := t.TempDir()
	r2, _ := c.orqEm(outro, 1000)
	c.cair("abrindo")
	c.matar(1000)
	c.espera(r2.WS, r2.Agente, "abrindo")
	c.n.fila.Wait()
	c.pede("fechar", pedidoProjeto{WS: c.r.WS}, 200, `"encerrados":1`)
	c.esperar()
	if ev := c.evento("abrir"); ev.WS != r2.WS || ev.Agente != r2.Agente || ev.Comando.Cwd != outro {
		t.Fatalf("%+v", ev)
	}
	if a := c.agente(); a.Estado != "encerrado" || c.vezes("abrindo_de_novo") != 0 {
		t.Fatalf("%+v", a)
	}
}

// hook: o Claude mandou o primeiro sinal, com a marca que está no settings.json.
func (c *cenaQueda) hook() {
	c.t.Helper()
	dir, err := c.reg(c.r.WS).dirAgente(c.agente())
	if err != nil {
		c.t.Fatal(err)
	}
	disparar(c.bancada, hooksDe(c.bancada, filepath.Join(dir, "settings.json")), "UserPromptSubmit", nil)
}

func TestCaiDuasVezesEAvisa(t *testing.T) {
	c := novaCenaQueda(t, "ajudante")
	c.cair("abrindo")
	c.esperar()
	c.evento("abrir")
	c.abrir()
	pid := c.cair("encerrado")
	if c.relato(pid, false) {
		t.Fatal("tentaria uma terceira vez")
	}
	c.avisos(1)
	c.esperar()
	if c.vezes("abrindo_de_novo") != 1 {
		t.Fatal("abriu a terceira")
	}
}

// Falou com o compasso, por hook ou ferramenta: a queda é fim, como sempre.
func TestCaiDepoisDeFalarNaoTenta(t *testing.T) {
	for nome, falar := range map[string]func(*cenaQueda){
		"hook": func(c *cenaQueda) {
			c.hook()
		},
		"ferramenta": func(c *cenaQueda) {
			deve(c.t, conectar(c.t, c.srv.URL, c.projeto, fmt.Sprint(c.id)), "c-my-task", nil, "Protocolo")
		},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaQueda(t, "ajudante")
			falar(c)
			if pid := c.cair("encerrado"); c.relato(pid, false) {
				t.Fatal("tentaria")
			}
			c.avisos(1)
		})
	}
}

// Fechado durante a espera, pelo dono, pelo orquestrador ou com o app: nada abre.
func TestFecharNaEsperaCancela(t *testing.T) {
	for nome, x := range map[string]struct{ rota, estado string }{
		"dono": {"/api/ajudante/fechar", "falhou"}, "app": {"/interno/encerrar", "encerrado"},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaQueda(t, "ajudante")
			c.cair("abrindo")
			if cod, corpo := c.post(x.rota, map[string]any{"ws": c.r.WS, "agente": c.id}); cod != 200 {
				t.Fatal(cod, corpo)
			}
			c.esperar()
			if a := c.agente(); a.Estado != x.estado || c.vezes("abrindo_de_novo") != 0 {
				t.Fatalf("%+v", a)
			}
		})
	}
}

// O dono digitou: ele estava olhando. Vale chegue o relato do app antes ou depois do fim do processo.
func TestDonoDigitouNaoTenta(t *testing.T) {
	c := novaCenaQueda(t, "ajudante")
	if pid := c.cair("abrindo"); c.relato(pid, true) {
		t.Fatal("tentaria")
	}
	if a := c.agente(); a.Estado != "falhou" {
		t.Fatalf("%+v", a)
	}
	c.avisos(1)
	c.esperar()

	d := novaCenaQueda(t, "ajudante")
	if d.relato(d.agente().PID, true) {
		t.Fatal("tentaria")
	}
	d.cair("encerrado")
	d.avisos(1)
	if c.vezes("abrindo_de_novo")+d.vezes("abrindo_de_novo") != 0 {
		t.Fatal("abriu")
	}
}

// O processo sai antes do olá: só o app viu. Depois do relato, o fim do processo que chega atrasado não abre outro.
func TestQuedaQueSoOAppViu(t *testing.T) {
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })
	evento := b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	c := &cenaQueda{bancada: b, r: r, evento: evento, rel: rel, task: b.delegar(orq, "Cair antes do olá")}
	c.id = evento("abrir").Agente
	if !c.relato(4321, false) {
		t.Fatal("não tentou")
	}
	c.esperar()
	evento("abrir")
	c.abrir()

	d := novaCenaQueda(t, "ajudante")
	pid := d.agente().PID
	if !d.relato(pid, false) { // o relato na frente do fim
		t.Fatal("não tentou")
	}
	d.matar(d.id)
	d.mu.Lock()
	velho := d.proc[d.id]
	d.mu.Unlock()
	_ = velho.Wait()
	d.n.fila.Wait()
	d.esperar()
	d.evento("abrir")
	d.abrir()
	d.avisos(0)
	if d.vezes("caiu_ao_abrir") != 1 || d.vezes("abrindo_de_novo") != 1 {
		t.Fatal("abriu dois")
	}
	if d.relato(99999, false) { // de um processo que não é o dele
		t.Fatal("derrubou quem está de pé")
	}
	if a := d.agente(); a.Estado != "vivo" {
		t.Fatalf("%+v", a)
	}
}
