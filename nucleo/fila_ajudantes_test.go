package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// cenaFila: um servidor com a fila ligada, num computador de mentira. O tempo passa quando o teste manda (passar e rel), e a
// fila só é conferida quando ele manda ou por quem mexe nela.
type cenaFila struct {
	*bancada
	r   respostaOrq
	orq *mcp.ClientSession
	rel *relogioFake // os prazos do olá, do parado e do vigia dos diálogos
	// roda em cada servidor da cena, antes do Iniciar; nil = nada
	aoLigar func(*Nucleo)

	mu    sync.Mutex
	a     Amostra
	falha error
}

func novaCenaFila(t *testing.T, terminal string) *cenaFila {
	t.Helper()
	return novaCenaFilaCom(t, terminal, nil)
}

func novaCenaFilaCom(t *testing.T, terminal string, aoLigar func(*Nucleo)) *cenaFila {
	t.Helper()
	c := &cenaFila{a: Amostra{Total: 16 * gb}, aoLigar: aoLigar}
	c.ligar(t, t.TempDir(), t.TempDir())
	c.config(`{"fila_ligada":true}`)
	c.r, c.orq = c.bancada.orq(pedidoOrq{Terminal: terminal})
	c.passar(tempoRecente) // o orquestrador já pesa na medida
	c.medida(120, 10)
	return c
}

func (c *cenaFila) ligar(t *testing.T, casa, projeto string) {
	c.rel = &relogioFake{}
	c.bancada = novaBancada(t, casa, projeto, func(n *Nucleo) {
		n.Depois = c.rel.depois
		n.Medir = func() (Amostra, error) {
			c.mu.Lock()
			defer c.mu.Unlock()
			return c.a, c.falha
		}
		if c.aoLigar != nil {
			c.aoLigar(n)
		}
	})
}

// reiniciar troca o servidor pelo seguinte, no mesmo banco. antes roda com nenhum dos dois de pé.
func (c *cenaFila) reiniciar(t *testing.T, antes func()) {
	t.Helper()
	velha := c.bancada
	velha.parar()
	antes()
	c.ligar(t, velha.n.Casa, velha.projeto)
	c.orq = conectar(t, c.srv.URL, c.projeto, fmt.Sprint(c.r.Agente))
}

// medida deixa 1 min de leituras com a memória livre em décimos de GB e o processador em uso%.
func (c *cenaFila) medida(decimosGB, uso uint64) {
	for range leiturasJanela {
		c.mu.Lock()
		c.a.Livre = decimosGB * gb / 10
		c.a.Tudo += 100
		c.a.Parado += 100 - uso
		c.mu.Unlock()
		c.n.medir()
	}
}

// passar envelhece o que está gravado: para a fila, é o tempo que passou desde que cada um abriu ou entrou.
func (c *cenaFila) passar(d time.Duration) {
	c.t.Helper()
	reg := c.reg(c.r.WS).reg
	as, err := reg.Agentes(0)
	for _, a := range as {
		for coluna, hora := range map[string]string{"vivo_em": a.VivoEm, "fila_em": a.FilaEm} {
			if h, e := time.Parse(time.RFC3339, hora); e == nil {
				_, e = reg.db.Exec("UPDATE agente SET "+coluna+" = ? WHERE id = ?", h.Add(-d).Format(time.RFC3339), a.ID)
				err = errors.Join(err, e)
			}
		}
	}
	if err != nil {
		c.t.Fatal(err)
	}
}

func (c *cenaFila) config(corpo string) {
	c.t.Helper()
	if cod, x := c.mudar(corpo); cod != 200 {
		c.t.Fatal(cod, x)
	}
}

// pedir delega uma task nova e devolve o id dela e a resposta.
func (c *cenaFila) pedir(pedido string) (id, resposta string) {
	c.t.Helper()
	id = strings.Fields(deve(c.t, c.orq, "c-prepare-task", map[string]any{"pedido": pedido}, "id: "))[1]
	return id, deve(c.t, c.orq, "c-delegate", delegacaoDe(id), "para "+id)
}

func delegacaoDe(id string) map[string]any {
	return map[string]any{"id": id, "task": "# " + id, "cli": "claude", "modelo": "haiku", "effort": "low"}
}

// abrir delega com espaço e espera o olá; entrar delega sem espaço e confere que ficou na fila.
func (c *cenaFila) abrir(pedido string) (string, RegAgente) {
	c.t.Helper()
	id, resposta := c.pedir(pedido)
	if !strings.Contains(resposta, "abrindo para") {
		c.t.Fatal("não abriu:", resposta)
	}
	return id, c.ate(c.r.WS, id, "vivo")
}

func (c *cenaFila) entrar(pedido string) (string, RegAgente) {
	c.t.Helper()
	id, resposta := c.pedir(pedido)
	a := c.ate(c.r.WS, id, "abrindo")
	if !strings.Contains(resposta, " na fila para ") || !a.NaFila() {
		c.t.Fatal("não ficou na fila:", resposta, a)
	}
	return id, a
}

func (c *cenaFila) entregar(a RegAgente) {
	c.t.Helper()
	deve(c.t, conectar(c.t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
}

// naFila: como a tela vê a fila do projeto, na ordem dos agentes ("A2 1 memoria").
func (c *cenaFila) naFila() string {
	c.t.Helper()
	var out []string
	for _, m := range c.arvore(c.r.WS).Missoes {
		for _, a := range m.Agentes {
			if f := a.Fila; f != nil {
				s := fmt.Sprint(a.Codigo, " ", f.Posicao, " ", f.Motivo)
				if f.Demorou {
					s += " demorou"
				}
				if a.Estado != "abrindo" || f.Desde == "" {
					c.t.Fatalf("na fila com estado %q desde %q", a.Estado, f.Desde)
				}
				out = append(out, s)
			}
		}
	}
	return strings.Join(out, ", ")
}

func (c *cenaFila) quer(fila string) {
	c.t.Helper()
	if got := c.naFila(); got != fila {
		c.t.Fatalf("fila: %q, quero %q", got, fila)
	}
}

func (c *cenaFila) abriu(a RegAgente) bool {
	c.bancada.mu.Lock()
	defer c.bancada.mu.Unlock()
	return slices.ContainsFunc(c.abs, func(x Abertura) bool { return x.Agente.ID == a.ID })
}

// eventos do log da fila: "acao agente motivo".
func (c *cenaFila) eventos() (out []string) {
	c.t.Helper()
	b, err := os.ReadFile(arqLog(c.projeto, time.Now()))
	if err != nil {
		c.t.Fatal(err)
	}
	for l := range strings.Lines(string(b)) {
		var ev struct {
			Ev, Acao, Agente, Motivo, Task string
			Livre                          *float64 `json:"livre_gb"`
			Espera                         *int     `json:"espera_s"`
			Recentes, Trabalhando          *int
		}
		if err := json.Unmarshal([]byte(l), &ev); err != nil {
			c.t.Fatal(err)
		}
		if ev.Ev != "fila" {
			continue
		}
		if ev.Espera == nil || *ev.Espera < 0 || ev.Recentes == nil || ev.Trabalhando == nil || ev.Task == "" || (ev.Livre == nil && ev.Motivo != "sumiu") {
			c.t.Fatal("evento sem medida:", l)
		}
		out = append(out, strings.TrimSpace(ev.Acao+" "+ev.Agente[strings.LastIndex(ev.Agente, "-")+1:]+" "+ev.Motivo))
	}
	return out
}

// ---------- regra ----------

func TestMotivosFila(t *testing.T) {
	ligada := configPadrao
	desligada := ligada
	desligada.FilaLigada = false
	for _, x := range []struct {
		nome                  string
		m                     Medida
		c                     Config
		recentes, trabalhando int
		impedidos             []string
		quer                  string
	}{
		{"cabem quatro", medidaDe(76, 15), ligada, 0, 0, make([]string, 6), ",,,,processador,processador"},
		{"apertado sem ninguém: um por vez", medidaDe(5, 100), ligada, 0, 0, make([]string, 3), ",memoria,memoria"},
		{"os recentes pesam", medidaDe(120, 60), ligada, 2, 2, make([]string, 2), "processador,processador"},
		{"sem o app, quem é do terminal passa à frente", medidaDe(120, 10), ligada, 0, 1, []string{"app", "", "app"}, "app,,app"},
		{"sem o app e apertado", medidaDe(23, 10), ligada, 0, 1, []string{"app", "", ""}, "app,memoria,memoria"},
		{"medição falhou", Medida{Erro: errors.New("x")}, ligada, 0, 9, make([]string, 2), ","},
		{"desligada", medidaDe(5, 100), desligada, 9, 9, make([]string, 2), ","},
	} {
		if got := strings.Join(motivosFila(x.m, x.c, x.recentes, x.trabalhando, x.impedidos), ","); got != x.quer {
			t.Errorf("%s: %q, quero %q", x.nome, got, x.quer)
		}
	}
}

// A hora de quem espera desempata os projetos; dentro de um, vale a ordem em que vieram, mesmo com o relógio atrasado.
func TestOrdemDeChegada(t *testing.T) {
	p1, p2 := &espaco{}, &espaco{}
	x := func(e *espaco, id int64, hora string) naFila {
		return naFila{e, RegAgente{ID: id, FilaEm: "2026-12-22T" + hora}}
	}
	got := ordemDeChegada([][]naFila{
		{x(p1, 1, "10:00:05-03:00"), x(p1, 2, "09:00:00-03:00"), x(p1, 3, "10:00:20-03:00")},
		nil,
		{x(p2, 1, "13:00:01Z"), x(p2, 2, "13:00:05Z"), x(p2, 3, "13:00:10Z")}, // o mesmo dia em outro fuso
	})
	var ids []string
	for _, g := range got {
		ids = append(ids, fmt.Sprint(map[*espaco]string{p1: "p", p2: "q"}[g.e], g.a.ID))
	}
	if s := strings.Join(ids, " "); s != "q1 p1 p2 q2 q3 p3" {
		t.Fatal(s)
	}
	if ordemDeChegada(nil) != nil {
		t.Fatal("fila vazia")
	}
}

func TestPorqueEspera(t *testing.T) {
	c := configPadrao
	const reserva = "; a conta reserva espaço para ele e para os que acabaram de abrir"
	for _, x := range []struct{ got, quer string }{
		{porqueEspera(motivoApp, medidaDe(52, 91), c), "o app do compasso não está conectado"},
		{porqueEspera(motivoProcessador, medidaDe(52, 91), c), "processador em 91%, limite 60% (média de 1 min); memória livre 5,2 GB, mínimo 1,6 (10% de 16,0)"},
		{porqueEspera(motivoMemoria, medidaDe(15, 10), c), "processador em 10%, limite 60% (média de 1 min); memória livre 1,5 GB, mínimo 1,6 (10% de 16,0)"},
		{porqueEspera(motivoMemoria, medidaDe(23, 10), c), "processador em 10%, limite 60% (média de 1 min); memória livre 2,3 GB, mínimo 1,6 (10% de 16,0)" + reserva},
		{porqueEspera(motivoProcessador, medidaDe(90, 50), c), "processador em 50%, limite 60% (média de 1 min); memória livre 9,0 GB, mínimo 1,6 (10% de 16,0)" + reserva},
	} {
		if x.got != x.quer {
			t.Errorf("%q, quero %q", x.got, x.quer)
		}
	}
}

// ---------- estados (seção 4 do plano) ----------

// Desligada ou com espaço, a resposta é a mesma, letra por letra.
func TestFilaComEspacoOuDesligada(t *testing.T) {
	c := novaCenaFila(t, "wt")
	for i, ligada := range []string{"false", "true"} {
		c.config(`{"fila_ligada":` + ligada + `}`)
		id, resposta := c.pedir("Contar linhas")
		quer := fmt.Sprintf("A%d abrindo para %s (claude/haiku/low). O aviso da entrega chega sozinho: não fique consultando.", i+1, id)
		if resposta != quer {
			t.Fatalf("fila %s: %q, quero %q", ligada, resposta, quer)
		}
		if a := c.ate(c.r.WS, id, "vivo"); a.FilaEm != "" {
			t.Fatalf("%+v", a)
		}
	}
	// desligada, nem apertado ele espera, nem o status e a árvore falam em fila
	c.config(`{"fila_ligada":false}`)
	c.medida(5, 100)
	id, resposta := c.pedir("Com aperto")
	if !strings.Contains(resposta, "A3 abrindo para") {
		t.Fatal(resposta)
	}
	c.ate(c.r.WS, id, "vivo")
	arv, _ := json.Marshal(c.arvore(c.r.WS))
	if s := deve(t, c.orq, "c-status", nil, "A3"); strings.Contains(s, "fila") || strings.Contains(string(arv), `"fila"`) {
		t.Fatal(s, string(arv))
	}
	if ev := c.eventos(); !slices.Equal(ev, []string{"abriu A2"}) {
		t.Fatal(ev)
	}
}

func TestFilaPrepararDizComoEsta(t *testing.T) {
	c := novaCenaFila(t, "wt")
	args := map[string]any{"pedido": "x"}
	deve(t, c.orq, "c-prepare-task", args, "CLIs: claude. Com o computador apertado, o ajudante espera numa fila e abre sozinho.\n")
	c.config(`{"fila_ligada":false}`)
	deve(t, c.orq, "c-prepare-task", args, "CLIs: claude. A fila está desligada: veja a memória e o processador antes de abrir vários.\n")
}

func TestFilaEsperaEAbreSozinha(t *testing.T) {
	c := novaCenaFila(t, "wt")
	evento := c.app()
	_, a1 := c.abrir("Primeira")
	c.passar(tempoRecente)
	c.medida(52, 91)

	id2, resposta := c.pedir("Segunda")
	const porque = "processador em 91%, limite 60% (média de 1 min); memória livre 5,2 GB, mínimo 1,6 (10% de 16,0)"
	if quer := "A2 na fila para " + id2 + " (claude/haiku/low), 1º de 1: " + porque + ". Ele abre sozinho: não delegue de novo nem fique consultando."; resposta != quer {
		t.Fatalf("%q, quero %q", resposta, quer)
	}
	a2 := c.ate(c.r.WS, id2, "abrindo")
	if evento("na_fila").Agente != a2.ID {
		t.Fatal("evento de outro")
	}
	c.confereTask(c.r.WS, id2, "delegada", "")
	dir := filepath.Join(c.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id2)
	if b, err := os.ReadFile(filepath.Join(dir, "task.md")); err != nil || string(b) != "# "+id2 {
		t.Fatal(err, string(b))
	}
	if existe(filepath.Join(dir, "A2")) {
		t.Fatal("montou o comando de quem espera")
	}
	c.rel.vencerAte(c.n, c.n.Prazo) // sem prazo do olá
	c.quer("A2 1 processador")

	// já entregou e segue aberto: o texto diz quem fechar
	c.passar(4 * time.Minute)
	c.entregar(a1)
	c.abrirSemMedir(a2) // com o A1 fora da conta, ele abriria de qualquer jeito na conferência
	c.passar(tempoRecente)
	_, resposta3 := c.pedir("Terceira")
	if !strings.HasSuffix(resposta3, "1º de 1: "+porque+". Ele abre sozinho: não delegue de novo nem fique consultando. Já entregaram e seguem abertos: A1. O c-close deles libera espaço.") {
		t.Fatal(resposta3)
	}
	status := deve(t, c.orq, "c-status", nil, " · 0 parado(s) · 1 na fila · 1 concluída(s)")
	for _, quer := range []string{" | delegada | A3 claude/haiku/low na fila há ", " s (1º) | ",
		"\nfila de ajudantes: " + porque + ". Já entregaram e seguem abertos: A1. O c-close deles libera espaço.\n"} {
		if !strings.Contains(status, quer) {
			t.Fatalf("sem %q em:\n%s", quer, status)
		}
	}

	// quem abre sai da fila com a hora da abertura, o prazo do olá correndo e sem aviso ao orquestrador
	e := c.reg(c.r.WS)
	a3 := c.agente("A3")
	c.bancada.mu.Lock()
	c.semOla = true
	c.bancada.mu.Unlock()
	c.conferirFila()
	c.quer("A3 1 processador")
	c.passar(tempoRecente)
	c.medida(120, 10)
	c.conferirFila()
	c.quer("")
	for evento("na_fila").Agente != a3.ID { // os do A2 vêm antes
	}
	if a, _ := e.reg.Agente(a3.ID); a.Estado != "abrindo" || a.FilaEm != "" {
		t.Fatalf("%+v", a)
	}
	ate(t, "o abridor receber o A3", func() bool { return c.abriu(a3) })
	if got := c.pendentes(c.r.WS, c.r.Agente); len(got) != 0 {
		t.Fatalf("avisos: %q", got)
	}
	c.rel.vencerAte(c.n, c.n.Prazo)
	if a := c.espera(c.r.WS, a3.ID, "falhou"); a.MotivoFim != "prazo" {
		t.Fatalf("%+v", a)
	}
	if ev := c.eventos(); !slices.Equal(ev, []string{"abriu A1", "entrou A2 processador", "abriu A2 dono", "entrou A3 processador", "abriu A3"}) {
		t.Fatal(ev)
	}
}

// conferirFila e espera quem saiu dela chegar ao abridor. Sem o Wait do servidor: com ele de pé, trabalho de fundo que
// começa no instante em que o Wait volta é pânico.
func (c *cenaFila) conferirFila() {
	c.t.Helper()
	e := c.reg(c.r.WS)
	antes := regOk(e.reg.Fila())(c.t)
	c.n.conferirFila()
	for _, a := range antes {
		ate(c.t, a.Codigo()+" chegar ao abridor", func() bool {
			x, err := e.reg.Agente(a.ID)
			return err == nil && (x.NaFila() || x.Estado != "abrindo" || x.Terminal == "app" || c.abriu(a))
		})
	}
}

func (c *cenaFila) agente(codigo string) RegAgente {
	c.t.Helper()
	as, err := c.reg(c.r.WS).reg.Agentes(0)
	i := slices.IndexFunc(as, func(a RegAgente) bool { return a.Codigo() == codigo })
	if err != nil || i < 0 {
		c.t.Fatal(codigo, err)
	}
	return as[i]
}

// abrirSemMedir é o "Abrir mesmo assim".
func (c *cenaFila) abrirSemMedir(a RegAgente) {
	c.t.Helper()
	cod, corpo := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": a.ID})
	if quer := fmt.Sprintf(`{"agente":%d,"estado":"abrindo"}`+"\n", a.ID); cod != 200 || corpo != quer {
		c.t.Fatalf("%d %q, quero %q", cod, corpo, quer)
	}
	c.espera(c.r.WS, a.ID, "vivo")
}

func TestFilaAbrirMesmoAssim(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(30, 10)
	c.entrar("Dois")
	_, a3 := c.entrar("Três")
	c.entrar("Quatro")
	c.quer("A2 1 memoria, A3 2 memoria, A4 3 memoria")
	c.abrirSemMedir(a3) // só ele, e fora da ordem
	c.quer("A2 1 memoria, A4 2 memoria")
	if cod, corpo := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": a3.ID}); cod != 409 || !strings.Contains(corpo, "A3 não está na fila") {
		t.Fatal(cod, corpo)
	}
	if cod, _ := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": 999}); cod != 404 {
		t.Fatal(cod)
	}
	if cod, _ := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": 5}); cod != 400 {
		t.Fatal(cod)
	}
}

func TestFilaTirarEFechar(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(30, 10)
	id2, a2 := c.entrar("Dois")
	id3, a3 := c.entrar("Três")
	c.entrar("Quatro")

	// delegar de novo é recusado, e não mexe em nada
	recusa(t, c.orq, "c-delegate", delegacaoDe(id3), id3+" já está na fila com o A3 (2º de 3). Para trocar o texto ou o modelo, c-close e delegue de novo")

	// o orquestrador
	resposta := deve(t, c.orq, "c-close", map[string]any{"id": id3}, "A3 saiu da fila; não chegou a abrir (task "+id3+").")
	if !strings.Contains(resposta, "[orq:003] sem_entrega — A3 saiu da fila (c-close)") {
		t.Fatal(resposta)
	}
	c.quer("A2 1 memoria, A4 2 memoria")
	if a, _ := c.reg(c.r.WS).reg.Agente(a3.ID); a.Estado != "falhou" || a.MotivoFim != "c-close" || a.FecharEm == "" {
		t.Fatalf("%+v", a)
	}
	c.confereTask(c.r.WS, id3, "sem_entrega", "A3 saiu da fila (c-close)")

	// o dono, pela rota de fechar que já existia
	c.fecha(c.r.WS, a2.ID, "falhou")
	c.quer("A4 1 memoria")
	const doDonoNaFila = "A2 foi tirado da fila pelo dono antes de abrir: não refaça sem falar com ele"
	c.confereTask(c.r.WS, id2, "sem_entrega", doDonoNaFila)
	if got := c.pendentes(c.r.WS, c.r.Agente); !slices.Equal(got, []string{"[orq:002] sem_entrega — " + doDonoNaFila}) {
		t.Fatalf("%q", got)
	}

	// a tela sabe que nenhum dos dois abriu e quem tirou; o c-status não diz que falharam
	if o, d := c.bancada.agente(c.r.WS, a3.ID).NaoAbriu, c.bancada.agente(c.r.WS, a2.ID).NaoAbriu; o != "orquestrador" || d != "dono" {
		t.Fatalf("%q %q", o, d)
	}
	estado := deve(t, c.orq, "c-status", map[string]any{}, "| A2 claude/")
	if strings.Contains(estado, "falhou") || strings.Count(estado, " não abriu | ") != 2 {
		t.Fatal(estado)
	}

	// quem saiu não volta, e a task aceita outro
	c.medida(120, 10)
	c.conferirFila()
	if c.abriu(a2) || c.abriu(a3) {
		t.Fatal("abriu quem saiu da fila")
	}
	deve(t, c.orq, "c-delegate", delegacaoDe(id3), "A5 abrindo para "+id3)
	c.ate(c.r.WS, id3, "vivo")
	if ev := c.eventos(); !slices.Contains(ev, "saiu A3 c-close") || !slices.Contains(ev, "saiu A2 c-close") {
		t.Fatal(ev)
	}
}

// Fechar o app esvazia a fila dele antes de encerrar os ajudantes: ninguém abre com o lugar deles. O do terminal segue.
func TestFilaFecharOApp(t *testing.T) {
	c := novaCenaFila(t, "app")
	evento := c.app()
	id1, _ := c.pedir("Trabalha")
	a1 := c.ate(c.r.WS, id1, "abrindo")
	evento("abrir")
	if cod, corpo := c.ola(c.r.WS, a1.ID, c.processo(a1.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	c.medida(30, 10)
	id2, a2 := c.entrar("Dois")
	c.outroTerminal("wt", a1.ID) // um orquestrador do terminal teria ajudantes assim
	_, a3 := c.entrar("Três")
	c.outroTerminal("wt", a3.ID)
	c.quer("A2 1 memoria, A3 2 memoria")
	if cod, corpo := c.post("/interno/encerrar", map[string]any{}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	c.quer("A3 1 memoria")
	const aviso = "A2 estava na fila e não abriu: o app foi fechado. Delegue de novo se ainda precisar"
	c.confereTask(c.r.WS, id2, "sem_entrega", aviso)
	if a, _ := c.reg(c.r.WS).reg.Agente(a2.ID); a.Estado != "falhou" || a.MotivoFim != "app" {
		t.Fatalf("%+v", a)
	}
	if x := c.bancada.agente(c.r.WS, a2.ID).NaoAbriu; x != "app" {
		t.Fatalf("%q", x)
	}
	if got := c.pendentes(c.r.WS, c.r.Agente); !slices.Equal(got, []string{"[orq:002] sem_entrega — " + aviso}) {
		t.Fatalf("%q", got)
	}
}

// Fechar o app grava quem parou por causa dele: é o que a tela mostra como "interrompido".
func TestFecharAppGravaQuemParou(t *testing.T) {
	c := novaCenaFila(t, "app")
	evento := c.app()
	abrir := func(pedido, sessao string) RegAgente {
		id, _ := c.pedir(pedido)
		a := c.ate(c.r.WS, id, "abrindo")
		evento("abrir")
		if cod, corpo := c.ola(c.r.WS, a.ID, c.processo(a.ID)); cod != 200 {
			t.Fatal(cod, corpo)
		}
		c.sessao(c.r.WS, a.ID, sessao, "startup")
		return a
	}
	a1, a2 := abrir("Um", "aj-1"), abrir("Dois", "aj-2")
	if cod, corpo := c.post("/interno/encerrar", map[string]any{}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	for _, x := range []RegAgente{a1, a2} {
		if got := c.bancada.agente(c.r.WS, x.ID); got.Estado != "encerrado" || got.Motivo != "app" {
			t.Fatalf("a tela não sabe que foi o app: %+v", got)
		}
	}
}

func (c *cenaFila) outroTerminal(terminal string, id int64) {
	c.t.Helper()
	if _, err := c.reg(c.r.WS).reg.db.Exec("UPDATE agente SET terminal = ? WHERE id = ?", terminal, id); err != nil {
		c.t.Fatal(err)
	}
}

// Com o orquestrador de pé a fila continua no servidor seguinte, que só decide depois de readotar os vivos.
func TestFilaReiniciarComOrquestrador(t *testing.T) {
	c := novaCenaFila(t, "wt")
	_, a1 := c.abrir("Trabalha")
	c.medida(30, 10)
	_, a2 := c.entrar("Dois")
	c.entrar("Três")
	c.reiniciar(t, func() { c.a.Livre = 12 * gb })
	c.rel.vencerAte(c.n, c.n.Prazo) // não ganharam prazo do olá
	c.quer("A2 1 medindo, A3 2 medindo")
	if a, _ := c.reg(c.r.WS).reg.Agente(a1.ID); a.Estado != "vivo" {
		t.Fatalf("%+v", a)
	}
	c.medida(30, 10)
	c.conferirFila()
	c.quer("A2 1 memoria, A3 2 memoria")
	c.medida(120, 10)
	c.conferirFila()
	c.quer("")
	c.espera(c.r.WS, a2.ID, "vivo")
}

// Sem o orquestrador, quem esperava sai com aviso, que chega quando a missão reabrir.
func TestFilaReiniciarSemOrquestrador(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(30, 10)
	id2, a2 := c.entrar("Dois")
	c.reiniciar(t, func() {
		c.a.Livre = 12 * gb
		c.matar(c.r.Agente)
		_ = c.proc[c.r.Agente].Wait()
	})
	c.quer("")
	const aviso = "A2 estava na fila e não abriu: o compasso parou. Delegue de novo se ainda precisar"
	c.confereTask(c.r.WS, id2, "sem_entrega", aviso)
	if a, _ := c.reg(c.r.WS).reg.Agente(a2.ID); a.Estado != "falhou" || a.MotivoFim != "sumiu" {
		t.Fatalf("%+v", a)
	}
	if x := c.bancada.agente(c.r.WS, a2.ID).NaoAbriu; x != "parou" {
		t.Fatalf("%q", x)
	}
	c.conferirFila()
	if c.abriu(a2) {
		t.Fatal("abriu de surpresa")
	}
	r, _ := c.bancada.orq(pedidoOrq{Terminal: "wt"})
	if got := c.pendentes(r.WS, r.Agente); !slices.Equal(got, []string{"[orq:002] sem_entrega — " + aviso}) {
		t.Fatalf("%q", got)
	}
	if ev := c.eventos(); !slices.Contains(ev, "saiu A2 sumiu") {
		t.Fatal(ev)
	}
}

func TestFilaDesligarComGenteEsperando(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(5, 100)
	id2, a2 := c.entrar("Dois")
	_, a3 := c.entrar("Três")
	c.config(`{"fila_ligada":false}`)
	recusa(t, c.orq, "c-delegate", delegacaoDe(id2), "já está na fila com o A2")
	c.conferirFila()
	c.quer("")
	c.espera(c.r.WS, a2.ID, "vivo")
	c.espera(c.r.WS, a3.ID, "vivo")
}

// ---------- ninguém fica preso (seção 5) ----------

// Com o computador apertado para sempre, ou com um limite impossível, anda um por vez. Quem entregou e segue aberto não
// segura a fila.
func TestFilaApertoPermanente(t *testing.T) {
	for _, limite := range []string{`{"fila_memoria_pct":5}`, `{"fila_memoria_pct":50}`} {
		c := novaCenaFila(t, "wt")
		c.config(limite)
		c.medida(5, 100)
		_, a := c.abrir("Um")
		var fila []RegAgente
		for i := range 3 {
			_, x := c.entrar(fmt.Sprint("Mais ", i))
			fila = append(fila, x)
		}
		for _, x := range fila {
			c.conferirFila()
			if c.abriu(x) {
				t.Fatal(x.Codigo(), "abriu com outro trabalhando")
			}
			c.entregar(a)
			c.conferirFila()
			a = c.espera(c.r.WS, x.ID, "vivo")
		}
		c.quer("")
	}
}

// O único ajudante aberto parado, ou com uma pergunta para o dono, não segura a fila.
func TestFilaParadoOuPerguntandoNaoSegura(t *testing.T) {
	for _, evento := range []string{"Stop", "PermissionRequest"} {
		c := novaCenaFila(t, "wt")
		id, a1 := c.abrir("Trabalha")
		c.sessao(c.r.WS, a1.ID, "aj-1", "startup")
		hooks := hooksDe(c.bancada, filepath.Join(c.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "A1", "settings.json"))
		c.medida(30, 10)
		_, a2 := c.entrar("Dois")
		c.conferirFila()
		c.quer("A2 1 memoria")
		disparar(c.bancada, hooks, evento, perguntaDe("Qual cor?"))
		c.rel.vencerAte(c.n, c.n.tolerancia())
		c.conferirFila()
		c.quer("")
		c.espera(c.r.WS, a2.ID, "vivo")
	}
}

// Quem espera demais gera um aviso, uma vez por ajudante, mesmo que o servidor reinicie ou o prazo mude. Ele segue na fila.
func TestFilaDemora(t *testing.T) {
	c := novaCenaFila(t, "wt")
	evento := c.app()
	_, a1 := c.abrir("Trabalha por horas")
	c.medida(52, 96)
	_, a2 := c.entrar("Dois")
	evento("na_fila")
	c.passar(14 * time.Minute)
	c.conferirFila()
	c.quer("A2 1 processador")
	c.passar(time.Minute)
	c.conferirFila()
	c.quer("A2 1 processador demorou")
	evento("na_fila")
	const aviso = "[orq:002] na_fila — A2 espera há 15 min para abrir: processador em 96%, limite 60% (média de 1 min); memória livre 5,2 GB, mínimo 1,6 (10% de 16,0). Ele continua na fila."
	if got := c.aviso(c.r.WS, c.r.Agente); !strings.Contains(got, aviso+"\n") {
		t.Fatal(got)
	}
	c.confereTask(c.r.WS, "002-dois", "delegada", "")

	nenhum := func(quando string) {
		t.Helper()
		c.conferirFila()
		if got := c.pendentes(c.r.WS, c.r.Agente); len(got) != 0 {
			t.Fatalf("%s: %q", quando, got)
		}
	}
	c.passar(time.Hour)
	nenhum("uma hora depois")
	c.config(`{"fila_aviso_s":86400}`)
	nenhum("prazo maior")
	c.quer("A2 1 processador")
	c.config(`{"fila_aviso_s":60}`)
	nenhum("prazo menor")
	c.quer("A2 1 processador demorou")
	c.reiniciar(t, func() {})
	c.medida(52, 96)
	nenhum("outro servidor")
	c.quer("A2 1 processador demorou")

	// cada um tem o seu, com quem fechar
	c.entregar(a1)
	c.abrirSemMedir(a2)
	c.entrar("Três")
	c.passar(time.Minute)
	c.conferirFila()
	if got := c.pendentes(c.r.WS, c.r.Agente); !slices.ContainsFunc(got, func(s string) bool {
		return strings.HasPrefix(s, "[orq:003] na_fila — A3 espera há 1 min para abrir: ") &&
			strings.HasSuffix(s, " Ele continua na fila. Já entregaram e seguem abertos: A1. O c-close deles libera espaço.")
	}) {
		t.Fatalf("%q", got)
	}
}

func TestFilaMedicaoFalhou(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(5, 100)
	_, a2 := c.entrar("Dois")
	c.mu.Lock()
	c.falha = errors.New("sem acesso")
	c.mu.Unlock()
	c.n.medir()
	c.conferirFila()
	c.quer("")
	c.espera(c.r.WS, a2.ID, "vivo")
	c.abrir("Três")
}

// Sem o app, quem abre nele espera sem falhar, sem barrar os do terminal e sem segurar o servidor de pé.
func TestFilaSemOApp(t *testing.T) {
	c := novaCenaFila(t, "app")
	id1, resposta := c.pedir("No app")
	if !strings.Contains(resposta, "1º de 1: o app do compasso não está conectado. Ele abre sozinho") {
		t.Fatal(resposta)
	}
	a1 := c.ate(c.r.WS, id1, "abrindo")
	c.quer("A1 1 app")
	if cod, corpo := c.post("/api/ajudante/abrir-agora", map[string]any{"ws": c.r.WS, "agente": a1.ID}); cod != 409 || !strings.Contains(corpo, "o app não está conectado") {
		t.Fatal(cod, corpo)
	}
	c.outroTerminal("wt", c.r.Agente)
	_, a2 := c.abrir("No terminal")
	c.quer("A1 1 app")
	c.n.vida.mu.Lock()
	for k := range c.n.vida.vivos {
		if strings.Contains(k, c.r.WS+"|"+fmt.Sprint(a1.ID)+"|") || k == "fila" {
			t.Error("quem espera conta como vivo:", k)
		}
	}
	c.n.vida.mu.Unlock()

	evento := c.app()
	c.conferirFila()
	if ev := evento("abrir"); ev.Agente != a1.ID || ev.Comando == nil {
		t.Fatalf("%+v, quero o A1 (o A2 é %d)", ev, a2.ID)
	}
	c.quer("")
}

// O servidor que está saindo não tira ninguém da fila: quem abre é o próximo.
func TestFilaServidorSaindo(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(30, 10)
	_, a2 := c.entrar("Dois")
	c.medida(120, 10)
	c.n.vida.mu.Lock()
	c.n.vida.saiu = true
	c.n.vida.mu.Unlock()
	c.conferirFila()
	c.quer("A2 1 medindo")
	c.reiniciar(t, func() {})
	c.medida(120, 10)
	c.conferirFila()
	c.espera(c.r.WS, a2.ID, "vivo")
}

// O servidor caiu entre tirar da fila e abrir: o prazo do olá, no servidor seguinte, avisa.
func TestFilaCaiuEntreSairEAbrir(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(30, 10)
	id2, a2 := c.entrar("Dois")
	if _, err := c.reg(c.r.WS).reg.AbrirDaFila(a2.ID); err != nil {
		t.Fatal(err)
	}
	c.reiniciar(t, func() {})
	c.rel.vencerAte(c.n, c.n.Prazo)
	if a := c.espera(c.r.WS, a2.ID, "falhou"); a.MotivoFim != "prazo" {
		t.Fatalf("%+v", a)
	}
	c.confereTask(c.r.WS, id2, "sem_entrega", "A2 não abriu: não ficou pronto a tempo. Delegue de novo se ainda precisar")
	if got := c.pendentes(c.r.WS, c.r.Agente); !slices.Equal(got, []string{"[orq:002] sem_entrega — A2 não abriu: não ficou pronto a tempo. Delegue de novo se ainda precisar"}) {
		t.Fatalf("%q", got)
	}
}

// O servidor pode cair antes de gravar o task.md: até lá ele não está na fila, e o servidor seguinte não o abre com o texto
// da delegação anterior.
func TestFilaCaiuAntesDoTaskMD(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(30, 10)
	id := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Dois"}, "id: "))[1]
	e := c.reg(c.r.WS)
	tk := regOk(e.reg.TaskPorCodigo(id))(t)
	o := regOk(e.reg.Agente(c.r.Agente))(t)
	var a RegAgente
	_, err := c.n.delegarNaFila(chamador{e: e, a: o, m: regOk(e.reg.Missao(o.MissaoID))(t)}, tk, RegNovoAgente{Slug: e.Slug, Terminal: "wt", CLI: "claude"}, func(RegAgente) error {
		a = regOk(e.reg.AjudanteDaTask(tk.ID))(t)
		return errors.New("caiu")
	}, "")
	if err == nil || a.Estado != "abrindo" || a.NaFila() {
		t.Fatalf("%v, antes do task.md: %+v", err, a)
	}
	c.confereTask(c.r.WS, id, "sem_entrega", "A2 não abriu: o terminal dele não chegou a abrir. Delegue de novo se ainda precisar")
}

// O clis.json mudou durante a espera e o comando não pode mais ser montado: ele falha com aviso e o próximo anda.
func TestFilaComandoNaoMonta(t *testing.T) {
	c := novaCenaFila(t, "wt")
	_, a1 := c.abrir("Trabalha")
	c.medida(5, 100)
	clis := filepath.Join(c.projeto, ".compasso", "dev", "clis.json")
	gravar := func(m map[string]string) {
		if err := gravarJSON(clis, m); err != nil {
			t.Fatal(err)
		}
	}
	gravar(map[string]string{"claude": cliPadrao["claude"], "outra": cliPadrao["claude"]})
	id2 := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Dois"}, "id: "))[1]
	args := delegacaoDe(id2)
	args["cli"] = "outra"
	deve(t, c.orq, "c-delegate", args, "na fila para "+id2+" (outra/")
	_, a3 := c.entrar("Três")
	gravar(cliPadrao)
	c.entregar(a1)
	c.conferirFila()
	c.quer("A3 1 memoria") // apertado, sai um por vez
	if a := c.ate(c.r.WS, id2, "falhou"); a.MotivoFim != "nao_abriu" {
		t.Fatalf("%+v", a)
	}
	c.confereTask(c.r.WS, id2, "sem_entrega", "A2 não abriu: o terminal dele não chegou a abrir. Delegue de novo se ainda precisar")
	// quem saiu da fila para abrir e não conseguiu falhou de verdade
	for _, a := range c.arvore(c.r.WS).Missoes[0].Agentes {
		if a.NaoAbriu != "" {
			t.Fatalf("%+v", a)
		}
	}
	// quem abre no fundo marca "falhou" antes de escrever o motivo: ver o estado não garante a linha no log
	ate(t, "o motivo ir para o log", func() bool {
		b, _ := os.ReadFile(arqLog(c.projeto, time.Now()))
		return strings.Contains(string(b), `cli \"outra\" não está no clis.json`)
	})
	c.conferirFila()
	c.espera(c.r.WS, a3.ID, "vivo")
}

// Erro que se repete a cada conferência vai para o log uma vez.
func TestFilaErroUmaVezNoLog(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(30, 10)
	c.entrar("Dois")
	for _, erro := range []error{errors.New("x"), errors.New("x"), nil, errors.New("x")} {
		c.n.registrarErroFila(erro)
	}
	// o aviso de demora que não grava é um deles, e sai quando der
	c.passar(time.Hour)
	c.medida(5, 100)
	db := c.reg(c.r.WS).reg.db
	regOk(db.Exec("CREATE TRIGGER cheio BEFORE INSERT ON mensagem BEGIN SELECT RAISE(FAIL, 'disco cheio'); END"))(t)
	for range 3 {
		c.conferirFila()
	}
	regOk(db.Exec("DROP TRIGGER cheio"))(t)
	c.conferirFila()
	c.quer("A2 1 memoria demorou")
	if got := c.pendentes(c.r.WS, c.r.Agente); len(got) != 1 {
		t.Fatalf("%q", got)
	}
	b, _ := os.ReadFile(arqLog(c.n.Casa, time.Now()))
	if n := strings.Count(string(b), `"acao":"conferir"`); n != 3 {
		t.Fatal(n, string(b))
	}
	if b, _ := os.ReadFile(arqLog(c.projeto, time.Now())); strings.Contains(string(b), "avisar_demora") {
		t.Fatal(string(b))
	}
}

// O relógio do Windows voltou: ele segue no lugar, e o texto não diz que espera há "-7200 s".
func TestFilaRelogioVoltou(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.medida(5, 100)
	c.entrar("Dois")
	c.passar(-2 * time.Hour)
	c.conferirFila()
	c.quer("A2 1 memoria")
	deve(t, c.orq, "c-status", nil, "A2 claude/haiku/low na fila há ", "(1º)")
}

// ---------- ao mesmo tempo ----------

// Dez delegações juntas: abrem as que a conta deixa, na ordem de chegada, e as outras esperam na ordem.
func TestFilaDezDeUmaVez(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.medida(76, 15) // cabem 4
	var ids []string
	for i := range 10 {
		ids = append(ids, strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": fmt.Sprint("tarefa ", i)}, "id: "))[1])
	}
	var todas sync.WaitGroup
	for _, id := range ids {
		todas.Go(func() { deve(t, c.orq, "c-delegate", delegacaoDe(id), "para "+id) })
	}
	todas.Wait()
	c.quer("A5 1 processador, A6 2 processador, A7 3 processador, A8 4 processador, A9 5 processador, A10 6 processador")
	for i := range 4 {
		c.espera(c.r.WS, c.agente(fmt.Sprint("A", i+1)).ID, "vivo")
	}
	for i := range 6 { // com todos já pesando na medida, abre um de cada vez, na ordem
		c.passar(tempoRecente)
		c.medida(25, 15) // cabe um só
		c.conferirFila()
		c.espera(c.r.WS, c.agente(fmt.Sprint("A", i+5)).ID, "vivo")
		if resto := strings.Count(c.naFila(), "memoria"); resto != 5-i {
			t.Fatalf("depois do A%d esperam %d", i+5, resto)
		}
	}
}

// O c-close no instante em que ele sairia da fila: ou abre e fecha, ou sai da fila. Um aviso só.
func TestFilaFecharNoInstanteDeAbrir(t *testing.T) {
	c := novaCenaFila(t, "wt")
	c.abrir("Trabalha")
	c.fechado = true
	saiu, abriu := 0, 0
	for i := range 12 {
		c.passar(tempoRecente)
		c.medida(20, 10)
		id, a := c.entrar(fmt.Sprint("Corrida ", i))
		c.medida(120, 10)
		var dois sync.WaitGroup
		dois.Go(func() {
			if i%2 == 0 { // às vezes a conferência chega antes
				time.Sleep(time.Millisecond)
			}
			c.n.conferirFila()
		})
		var resposta string
		dois.Go(func() { resposta = deve(t, c.orq, "c-close", map[string]any{"id": id}, a.Codigo()) })
		dois.Wait()
		var fim RegAgente
		ate(t, a.Codigo()+" acabar", func() bool {
			fim, _ = c.reg(c.r.WS).reg.Agente(a.ID)
			// fechado antes do olá, ele ainda chega ao abridor
			return fim.Estado == "encerrado" || fim.Estado == "falhou" && (fim.FilaEm != "" || c.abriu(a))
		})
		tk, _ := c.reg(c.r.WS).reg.TaskPorCodigo(id)
		if tk.Estado != "sem_entrega" {
			t.Fatalf("%s: %+v", id, tk)
		}
		naFila := strings.Contains(resposta, "saiu da fila")
		if naFila {
			saiu++
		} else {
			abriu++
		}
		if naFila == c.abriu(a) || naFila != (fim.FilaEm != "") || naFila == strings.Contains(resposta, "fechando") {
			t.Fatalf("resposta %q, abriu %v, ficou %+v", resposta, c.abriu(a), fim)
		}
		c.quer("")
		ms := regTextos(t, c.reg(c.r.WS).reg.db, "SELECT texto FROM mensagem WHERE task_id = ?", tk.ID)
		if len(ms) != 1 || !strings.Contains(ms[0], "sem_entrega") {
			t.Fatalf("avisos do %s: %q", a.Codigo(), ms)
		}
	}
	t.Logf("saíram da fila %d, abriram e fecharam %d", saiu, abriu)
}

// A pasta do ajudante sumiu enquanto ele esperava: o motivo diz isso, e o que fazer.
func TestFilaPastaSumiu(t *testing.T) {
	c := novaCenaFila(t, "wt")
	_, a1 := c.abrir("Trabalha")
	c.medida(5, 100)
	pasta := filepath.Join(c.projeto, "cópia de trabalho")
	if err := os.Mkdir(pasta, 0o755); err != nil {
		t.Fatal(err)
	}
	id := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Dois"}, "id: "))[1]
	args := delegacaoDe(id)
	args["pasta"] = pasta
	deve(t, c.orq, "c-delegate", args, "na fila para "+id)
	if err := os.Remove(pasta); err != nil {
		t.Fatal(err)
	}
	c.entregar(a1)
	c.conferirFila()
	if a := c.ate(c.r.WS, id, "falhou"); a.MotivoFim != "nao_abriu" {
		t.Fatalf("%+v", a)
	}
	c.confereTask(c.r.WS, id, "sem_entrega", "A2 não abriu: a pasta de trabalho dele não existe mais; crie a pasta de novo no mesmo lugar. Delegue de novo se ainda precisar")
}
