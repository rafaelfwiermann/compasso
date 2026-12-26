package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// cenaUso: o Nucleo com relógio e leitor falsos. Sem Iniciar: quem dá cada rodada é o teste.
type cenaUso struct {
	t *testing.T
	n *Nucleo

	mu    sync.Mutex
	hora  time.Time
	lidas []string
	falha map[string]error
	volta time.Time // da janela de 5 horas que o programa informa
}

func novaCenaUso(t *testing.T, n *Nucleo) *cenaUso {
	c := &cenaUso{t: t, n: n, hora: time.Date(2030, 1, 1, 12, 0, 0, 0, time.UTC), falha: map[string]error{}}
	l := n.uso.leitor
	l.instalado = func(string) bool { return true }
	l.agora = func() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.hora }
	l.rodar = func(_ context.Context, ia string) (dadosUso, error) {
		c.mu.Lock()
		defer c.mu.Unlock()
		c.lidas = append(c.lidas, ia)
		return dadosUso{janelas: []JanelaUso{{Nome: janela5h, Usado: 40, Volta: c.volta}}}, c.falha[ia]
	}
	return c
}

// cenaComApp: com o app ligado há tempo bastante, sem agente vivo.
func cenaComApp(t *testing.T) *cenaUso {
	n := NovoNucleo()
	n.Casa = t.TempDir()
	c := novaCenaUso(t, n)
	n.vendoApp, n.uso.appDesde = 1, c.hora.Add(-time.Minute)
	return c
}

func (c *cenaUso) passar(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.hora = c.hora.Add(d)
}

// leu dá uma rodada e confere o que ela leu.
func (c *cenaUso) leu(quando string, quer ...string) {
	c.t.Helper()
	c.mu.Lock()
	c.lidas = nil
	c.mu.Unlock()
	c.n.rodadaUso()
	c.n.fila.Wait() // a rodada da volta, que a leitura do Claude começa
	c.mu.Lock()
	defer c.mu.Unlock()
	if !slices.Equal(c.lidas, quer) {
		c.t.Fatalf("%s: leu %v, quero %v", quando, c.lidas, quer)
	}
}

func (c *cenaUso) pedir(f http.HandlerFunc, corpo string) (r respostaUso) {
	c.t.Helper()
	w := httptest.NewRecorder()
	f(w, httptest.NewRequest("POST", "/", strings.NewReader(corpo)))
	if err := json.Unmarshal(w.Body.Bytes(), &r); err != nil || w.Code != 200 {
		c.t.Fatal(w.Code, w.Body.String(), err)
	}
	return r
}

func (c *cenaUso) configurar(corpo string) { c.t.Helper(); c.pedir(c.n.mudarConfigHTTP, corpo) }
func (c *cenaUso) atualizar() respostaUso  { c.t.Helper(); return c.pedir(c.n.lerUsoHTTP, "") }
func (c *cenaUso) uso() respostaUso        { c.t.Helper(); return c.pedir(c.n.usoHTTP, "") }

func TestUsoSoComApp(t *testing.T) {
	c := cenaComApp(t)
	c.n.vendoApp = 0
	c.leu("sem app")
	if r := c.atualizar(); r.Lendo {
		t.Fatalf("sem app, o pedido não fica pendente: %+v", r)
	}
	c.leu("sem app, com pedido")

	c.n.vendoApp, c.n.uso.appDesde = 1, c.hora
	c.leu("o app acabou de chegar")
	c.passar(usoEsperaApp)
	c.leu("app ligado", iasConhecidas...)
	c.leu("nada venceu")

	// o app sai e volta: só lê se venceu
	c.n.uso.appDesde = c.hora
	c.passar(usoEsperaApp)
	c.leu("voltou logo")
}

func TestUsoIntervalo(t *testing.T) {
	c := cenaComApp(t)
	passa := func(d time.Duration) {
		t.Helper()
		c.passar(d - time.Second)
		c.leu(fmt.Sprint("antes de ", d))
		if u := c.uso().IAs[0]; u.Velha {
			t.Fatalf("velha dentro do intervalo de %v", d)
		}
		c.passar(time.Second)
		c.leu(fmt.Sprint("em ", d), iasConhecidas...)
	}
	c.leu("primeira", iasConhecidas...)
	passa(usoSemAgente) // sem agente vivo, os 5 min do padrão viram 15
	c.configurar(`{"uso_a_cada_min":60}`)
	passa(time.Hour) // o do dono, por ser maior
	c.n.processos["x|1"] = &processo{}
	passa(time.Hour)
	c.configurar(`{"uso_a_cada_min":7}`)
	passa(7 * time.Minute)

	c.passar(7*time.Minute + usoFolga)
	if u := c.uso().IAs[0]; u.Velha {
		t.Fatal("velha dentro da folga")
	}
	c.passar(time.Second)
	if u := c.uso().IAs[0]; !u.Velha {
		t.Fatal("passou do intervalo e da folga")
	}
}

func TestUsoLeDeNovoDepoisDaVolta(t *testing.T) {
	c := cenaComApp(t)
	c.volta = c.hora.Add(4 * time.Minute)
	c.leu("primeira", iasConhecidas...)
	c.passar(4*time.Minute + usoDepoisVolta - time.Second)
	c.leu("ainda não faz 1 min que voltou")
	c.passar(time.Second)
	c.leu("1 min depois da volta", iasConhecidas...)
	// o programa repetiu a hora que já passou: não pode virar leitura sem parar
	c.leu("a mesma volta de novo")
	c.passar(usoSemAgente)
	c.leu("segue o intervalo", iasConhecidas...)
}

func TestUsoAtualizar(t *testing.T) {
	c := cenaComApp(t)
	c.falha[usoCodex], c.falha[usoAntigravity] = errSemConsulta, errGastou
	c.leu("primeira", iasConhecidas...)
	c.passar(usoPiso - time.Second)
	if r := c.atualizar(); r.Lendo {
		t.Fatal("dentro do piso")
	}
	c.leu("pedido dentro do piso")
	c.passar(time.Second)
	c.leu("o recuo do Codex vale sem pedido")
	if r := c.atualizar(); !r.Lendo || len(r.IAs) != 3 {
		t.Fatalf("a resposta sai antes da leitura, dizendo que vai ler: %+v", r)
	}
	c.leu("pedido fura o recuo; quem gastou não volta", usoClaude, usoCodex)
	if c.uso().Lendo {
		t.Fatal("acabou e continua lendo")
	}
	c.atualizar()
	c.leu("clique repetido")
	c.passar(48 * time.Hour)
	c.leu("quem gastou não volta nunca", usoClaude, usoCodex)

	// recém-chegado, o app já pode pedir
	c.passar(usoPiso)
	c.n.uso.appDesde = c.hora
	c.atualizar()
	c.leu("pedido não espera a abertura", usoClaude, usoCodex)
}

func TestUsoAusenteEConfigAntiga(t *testing.T) {
	c := cenaComApp(t)
	escrever(t, c.n.arqConfig(), `{"bypass_orquestrador":false}`) // de antes dos campos uso_*
	c.n.uso.leitor.instalado = func(ia string) bool { return ia != usoCodex }
	c.leu("sem o Codex", usoClaude, usoAntigravity)
	r := c.uso()
	if !r.Ligado || r.Teto5h != 90 || r.TetoSemana != 90 || c.n.config().UsoACadaMin != 5 {
		t.Fatalf("padrões: %+v", r)
	}
	for i, ausente := range []bool{false, true, false} {
		if u := r.IAs[i]; u.IA != iasConhecidas[i] || u.Ausente != ausente || (len(u.Janelas) == 0) != ausente {
			t.Fatalf("%d: %+v", i, u)
		}
	}
	c.n.uso.leitor.instalado = func(string) bool { return true }
	c.leu("instalado com o app aberto", usoCodex)

	// fora da faixa no arquivo: o padrão
	escrever(t, c.n.arqConfig(), `{"uso_a_cada_min":0,"uso_teto_5h_pct":10,"uso_teto_semana_pct":60}`)
	if r := c.uso(); r.Teto5h != 90 || r.TetoSemana != 60 || c.n.config().UsoACadaMin != 5 {
		t.Fatalf("%+v", r)
	}
}

// ---------- pelo servidor, com a leitura presa até o teste soltar ----------

type cenaPresa struct {
	*cenaUso
	b      *bancada
	entrou chan string
	solta  chan struct{}
	saiu   chan error // como acabou cada leitura
}

func novaCenaPresa(t *testing.T) *cenaPresa {
	p := &cenaPresa{entrou: make(chan string, 9), solta: make(chan struct{}), saiu: make(chan error, 9)}
	p.b = novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) {
		p.cenaUso = novaCenaUso(t, n)
		n.uso.leitor.rodar = func(ctx context.Context, ia string) (d dadosUso, err error) {
			p.entrou <- ia
			select {
			case <-p.solta:
				d.janelas = []JanelaUso{{Nome: janelaSemana, Usado: 7}}
			case <-ctx.Done():
				err = ctx.Err()
			}
			p.saiu <- err
			return d, err
		}
	})
	return p
}

func recebe[T any](t *testing.T, que string, c <-chan T) (v T) {
	t.Helper()
	select {
	case v = <-c:
	case <-time.After(paciencia):
		t.Fatal("não aconteceu:", que)
	}
	return v
}

func (p *cenaPresa) http(metodo, rota string) (r respostaUso) {
	p.t.Helper()
	q, _ := http.NewRequest(metodo, p.b.srv.URL+rota, nil)
	resp, err := http.DefaultClient.Do(q)
	if err != nil {
		p.t.Fatal(err)
	}
	defer resp.Body.Close()
	corpo, _ := io.ReadAll(resp.Body)
	if err := json.Unmarshal(corpo, &r); err != nil || resp.StatusCode != 200 {
		p.t.Fatal(resp.StatusCode, string(corpo))
	}
	return r
}

func TestUsoPeloServidor(t *testing.T) {
	p := novaCenaPresa(t)
	evento := p.b.app()
	if r := p.http("GET", "/api/uso"); !r.Ligado || r.Lendo || r.IAs[0].SemLeitura != "Não lida" {
		t.Fatalf("%+v", r)
	}
	if r := p.http("POST", "/api/uso/ler"); !r.Lendo {
		t.Fatalf("%+v", r)
	}
	for _, ia := range iasConhecidas {
		if x := recebe(t, "ler "+ia, p.entrou); x != ia || len(p.entrou) != 0 {
			t.Fatalf("uma por vez, na ordem: %s, quero %s", x, ia)
		}
		if ev := evento(eventoUso); ev.Agente != 0 || ev.WS != "" {
			t.Fatalf("%+v", ev)
		}
		if r := p.http("GET", "/api/uso"); !r.Lendo { // responde com a leitura presa
			t.Fatalf("%+v", r)
		}
		p.solta <- struct{}{}
	}
	evento(eventoUso)
	if r := p.http("GET", "/api/uso"); r.Lendo || r.IAs[2].Janelas[0].Usado != 7 {
		t.Fatalf("%+v", r)
	}

	// desligar encerra a leitura em andamento e não começa a seguinte
	for len(p.saiu) > 0 {
		<-p.saiu
	}
	p.passar(time.Hour)
	p.n.acordarUso()
	recebe(t, "ler de novo", p.entrou)
	evento(eventoUso)
	if cod, corpo := p.b.mudar(`{"uso_ligado":false}`); cod != 200 {
		t.Fatal(cod, corpo)
	}
	if err := recebe(t, "encerrar a leitura", p.saiu); err != context.Canceled {
		t.Fatal(err)
	}
	evento(eventoUso)
	if r := p.http("POST", "/api/uso/ler"); r.Ligado || r.Lendo || r.IAs[0].SemLeitura != "" {
		t.Fatalf("desligada: não lê nem a pedido, e interromper não é falha: %+v", r)
	}
	evento(eventoUso) // o da rodada que acabou
	if len(p.entrou) != 0 {
		t.Fatal("leu desligada")
	}
	// ligar de novo vale na hora
	if cod, corpo := p.b.mudar(`{"uso_ligado":true}`); cod != 200 {
		t.Fatal(cod, corpo)
	}
	recebe(t, "ler ao ligar", p.entrou)
}

func TestUsoPararOServidorEncerraALeitura(t *testing.T) {
	p := novaCenaPresa(t)
	p.b.app()
	p.http("POST", "/api/uso/ler")
	recebe(t, "ler", p.entrou)
	p.b.parar()
	if len(p.saiu) != 1 { // o Parar só volta com a leitura encerrada
		t.Fatal("o servidor parou com a leitura aberta")
	}
	if err := <-p.saiu; err != context.Canceled || len(p.entrou) != 0 {
		t.Fatal(err, len(p.entrou))
	}
}

func TestUsoAcordarEncurtaORecuo(t *testing.T) {
	c := cenaComApp(t)
	l := c.n.uso.leitor
	for _, ia := range iasConhecidas {
		c.falha[ia] = errSemConsulta
	}
	c.leu("1ª falha", iasConhecidas...)
	c.passar(10 * time.Minute)
	c.leu("2ª falha", iasConhecidas...)
	c.passar(20 * time.Minute)
	c.leu("3ª falha", iasConhecidas...)

	// tique normal não solta o recuo
	l.Tique()
	c.passar(usoPulo)
	l.Tique()
	c.leu("acordado, em recuo")

	// dorme; ao acordar a internet ainda não voltou: tenta depois do piso, e o recuo recomeça do primeiro
	c.passar(5 * time.Minute)
	l.Tique()
	c.leu("acabou de acordar")
	c.passar(usoPiso)
	c.leu("piso depois de acordar", iasConhecidas...)
	c.passar(recuoUso[0] - time.Second)
	c.leu("antes do primeiro recuo")
	c.passar(time.Second)
	c.leu("primeiro recuo, de novo", iasConhecidas...)

	l.Tique()
	c.passar(5 * time.Minute)
	clear(c.falha)
	l.Tique()
	c.passar(usoPiso)
	c.leu("acordou com internet", iasConhecidas...)
	if u := c.uso().IAs[0]; u.SemLeitura != "" || u.Velha {
		t.Fatalf("o número não voltou: %+v", u)
	}
}
