package main

import (
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// vivo manda o corpo como um Claude mandaria e devolve o código da resposta.
func (c *cenaUso) vivo(corpo string) int {
	c.t.Helper()
	w := httptest.NewRecorder()
	c.n.vivosHTTP(w, httptest.NewRequest("POST", "/interno/uso", strings.NewReader(corpo)))
	return w.Code
}

// manda: as 5 horas e a semana (em %; negativo = a janela falta), com a volta contada da hora da cena de quando ela começou.
func (c *cenaUso) manda(h5, semana float64, volta5h, voltaSemana time.Time) {
	c.t.Helper()
	var js []string
	for _, x := range []struct {
		nome  string
		usado float64
		volta time.Time
	}{{"five_hour", h5, volta5h}, {"seven_day", semana, voltaSemana}} {
		if x.usado >= 0 {
			js = append(js, fmt.Sprintf(`"%s":{"used_percentage":%v,"resets_at":%d}`, x.nome, x.usado, x.volta.Unix()))
		}
	}
	if cod := c.vivo("{" + strings.Join(js, ",") + "}"); cod != 204 {
		c.t.Fatal("recusou o número vivo:", cod)
	}
}

// claude: "5 horas=40 semana=50", e se o servidor o dá como velho.
func (c *cenaUso) claude() string { c.t.Helper(); return c.daIA(0) }

func (c *cenaUso) daIA(i int) string {
	c.t.Helper()
	u := c.uso().IAs[i]
	var s []string
	for _, j := range u.Janelas {
		s = append(s, fmt.Sprintf("%s%s=%v", j.Nome, j.Grupo, j.Usado))
	}
	if u.Velha {
		s = append(s, "velha")
	}
	return strings.Join(s, " ")
}

func (c *cenaUso) mostra(quando, quer string) {
	c.t.Helper()
	if tem := c.claude(); tem != quer {
		c.t.Fatalf("%s: %q, quero %q", quando, tem, quer)
	}
}

func TestVivoSoAceitaNumeroMaisNovo(t *testing.T) {
	c := cenaComApp(t)
	volta, semana := c.hora.Add(2*time.Hour), c.hora.Add(50*time.Hour)
	c.volta = volta
	c.manda(30, 50, volta, semana)
	c.mostra("antes de qualquer leitura", "5 horas=30 semana=50")
	c.passar(time.Second)
	c.leu("a primeira leitura não é adiada", iasConhecidas...)
	c.mostra("a leitura que começou depois vale", "5 horas=40")

	c.passar(time.Minute)
	c.manda(41.5, 50, volta, semana)
	c.mostra("uma sessão respondeu", "5 horas=41.5 semana=50")
	if q := c.uso().IAs[0].Quando; !q.Equal(c.hora) {
		t.Fatal("a hora mostrada não é a do número vivo:", q)
	}
	c.passar(time.Minute)
	c.manda(33, 49, volta, semana)
	c.mostra("outra, parada com número velho", "5 horas=41.5 semana=50")
	if q := c.uso().IAs[0].Quando; q.Equal(c.hora) {
		t.Fatal("o número velho renovou a hora")
	}
	c.manda(42, -1, volta.Add(-time.Second), semana) // a mesma janela, com a hora um pouco diferente
	c.mostra("a segunda sessão passou a primeira; sem a semana, ela fica", "5 horas=42 semana=50")

	// a janela voltou: some, e só a nova a traz de volta
	c.passar(2 * time.Hour)
	c.mostra("voltou", "semana=50 velha")
	c.manda(42, 50, volta, semana)
	c.mostra("a parada repete a janela que acabou", "semana=50 velha")
	nova := c.hora.Add(5 * time.Hour)
	c.manda(1, 51, nova, semana)
	c.mostra("janela nova", "5 horas=1 semana=51")
	c.manda(42, 51, volta, semana)
	c.mostra("a antiga depois da nova", "5 horas=1 semana=51")
}

func TestVivoRecusaOQueNaoEntende(t *testing.T) {
	c := cenaComApp(t)
	hora := func(d time.Duration) int64 { return c.hora.Add(d).Unix() }
	j := func(usado string, volta any) string {
		return fmt.Sprintf(`{"five_hour":{"used_percentage":%s,"resets_at":%v}}`, usado, volta)
	}
	for _, corpo := range []string{
		"", "oi", "[]", "{}", `{"five_hour":null}`, `{"five_hour":{}}`, `{"five_hour":"30"}`,
		j("-1", hora(time.Hour)), j("100.1", hora(time.Hour)), j("1e999", hora(time.Hour)), j(`"30"`, hora(time.Hour)), j("null", hora(time.Hour)),
		j("30", 0), j("30", -5), j("30", `"amanhã"`), j("30", "null"), j("30", hora(7*time.Hour)), // além das 5 horas
		fmt.Sprintf(`{"five_hour":{"used_percentage":30,"resets_at":%d},"seven_day":{"used_percentage":300,"resets_at":%d}}`, hora(time.Hour), hora(time.Hour)),
	} {
		if cod := c.vivo(corpo); cod != 400 {
			t.Errorf("%s: %d", corpo, cod)
		}
	}
	c.mostra("nada disso entrou", "")
}

func TestVivoComALeituraDesligada(t *testing.T) {
	c := cenaComApp(t)
	volta := c.hora.Add(time.Hour)
	c.configurar(`{"uso_ligado":false}`)
	c.manda(30, 50, volta, volta)
	c.configurar(`{"uso_ligado":true}`)
	c.mostra("chegou com ela desligada", "")
	c.manda(31, 50, volta, volta)
	c.mostra("ligada de novo", "5 horas=31 semana=50")
}

// Com número vivo chegando a leitura completa espera até 15 min; sem ele, volta ao intervalo do dono.
func TestVivoEspacaALeitura(t *testing.T) {
	c := cenaComApp(t)
	c.n.processos["x|1"] = &processo{} // há agente: 5 min
	volta := c.hora.Add(4 * time.Hour)
	c.volta = volta
	outras := []string{usoCodex, usoAntigravity}
	c.leu("primeira", iasConhecidas...)
	usado := 40.0
	mais := func() { usado++; c.manda(usado, 50, volta, volta.Add(48*time.Hour)) }
	for range 2 {
		c.passar(4 * time.Minute)
		mais()
		c.passar(time.Minute)
		c.leu("com número vivo", outras...)
	}
	c.passar(5 * time.Minute)
	c.leu("15 min da leitura do Claude", iasConhecidas...)

	c.passar(time.Minute)
	mais()
	c.passar(4 * time.Minute)
	c.leu("ainda espaçada", outras...)
	c.passar(time.Minute)
	c.leu("5 min sem número novo", usoClaude)

	// conta cheia, ou o compasso acordando quem parou: a leitura é a prova, e não espera
	for nome, prepara := range map[string]func(){
		"cheia":     func() { c.manda(100, 50, volta, volta.Add(48*time.Hour)) },
		"acordando": func() { mais(); c.n.uso.acordando = true },
	} {
		c.passar(time.Hour / 4)
		c.leu(nome+": em dia", iasConhecidas...)
		c.passar(time.Minute)
		prepara()
		c.passar(4 * time.Minute)
		c.leu(nome, iasConhecidas...)
		c.n.uso.acordando = false
	}
}

// O programa falhou, mas o número é de agora. O que só ele traz some quando fica velho, e nada disso vale como prova da volta.
func TestVivoQuandoALeituraFalha(t *testing.T) {
	c := cenaComApp(t)
	c.n.processos["x|1"] = &processo{}
	volta := c.hora.Add(4 * time.Hour)
	c.volta = volta
	l := c.n.uso.leitor
	c.leu("primeira", iasConhecidas...)
	l.ias[usoClaude].dados.janelas = append(l.ias[usoClaude].dados.janelas, JanelaUso{Nome: janelaSemana, Grupo: "Opus", Usado: 70})
	c.falha[usoClaude] = errSemConsulta
	c.passar(5 * time.Minute)
	c.leu("falhou", iasConhecidas...)
	c.mostra("falhou", "5 horas=40 semanaOpus=70 velha")
	c.passar(time.Minute)
	c.manda(45, 50, volta, volta)
	c.mostra("número de agora", "5 horas=45 semana=50 semanaOpus=70")
	if u := l.Ultima(usoClaude); u.SemLeitura != "" {
		t.Fatal("há número, e a frase diz que não:", u.SemLeitura)
	}
	if _, serve := c.n.leituraDaVolta(usoClaude); serve || l.Lida(usoClaude).SemLeitura == "" {
		t.Fatal("o número vivo passou por leitura completa")
	}
	c.passar(20 * time.Minute)
	c.mostra("ninguém respondeu mais", "5 horas=45 semana=50 semanaOpus=70 velha")
	if l.Ultima(usoClaude).SemLeitura == "" {
		t.Fatal("sem número de agora, a falha tem de aparecer")
	}
	c.manda(46, 51, volta, volta)
	c.mostra("o do modelo já tem 26 min", "5 horas=46 semana=51")

	l.ias[usoClaude].erro = errGastou
	c.manda(47, 51, volta, volta)
	c.mostra("parou de ler, e o vivo segue", "5 horas=47 semana=51")
	c.passar(time.Hour)
	c.leu("mas não lê mais", usoCodex, usoAntigravity)
}

// O que chega durante a leitura só fica se for mais novo do que ela trouxe.
func TestVivoDuranteALeitura(t *testing.T) {
	e := &estadoUso{}
	inicio := time.Date(2030, 1, 1, 12, 0, 0, 0, time.UTC)
	volta := inicio.Add(time.Hour)
	for _, x := range []struct {
		usado float64
		em    time.Time
		fica  bool
	}{{50, inicio.Add(-time.Second), false}, {50, inicio.Add(time.Second), true}, {39, inicio.Add(time.Second), false}} {
		e.dados = dadosUso{janelas: []JanelaUso{{Nome: janela5h, Usado: 40, Volta: volta}}}
		e.vivas = map[string]vivaUso{janela5h: {JanelaUso{Nome: janela5h, Usado: x.usado, Volta: volta}, x.em}}
		e.soltarVivas(inicio)
		if _, fica := e.vivas[janela5h]; fica != x.fica {
			t.Errorf("%v%% às %v: ficou %v", x.usado, x.em, fica)
		}
	}
}

// Do Claude ao app: cada agente manda com a chave dele, a de outro não passa, e o app fica sabendo.
func TestVivoPeloServidor(t *testing.T) {
	b, r, a1, a2 := cenaChave(t)
	b.n.uso.leitor.instalado = func(string) bool { return true }
	evento := b.app()
	volta := time.Now().Add(time.Hour).Unix()
	envia := func(a RegAgente, chave string, usado int) error {
		t.Setenv(envChave, chave)
		t.Setenv("USERPROFILE", b.n.Casa)
		return mandarVivos(t.Context(), fmt.Sprintf("%s/interno/uso?ws=%s&agente=%d&ab=1", b.srv.URL, r.WS, a.ID),
			fmt.Appendf(nil, `{"rate_limits":{"five_hour":{"used_percentage":%d,"resets_at":%d}}}`, usado, volta))
	}
	if err := envia(a1, b.headers(r.WS, a2.ID).chave, 90); err == nil || !strings.Contains(err.Error(), "401") {
		t.Fatal("aceitou a chave de outro:", err)
	}
	for i, a := range []RegAgente{a1, a2} {
		if err := envia(a, b.headers(r.WS, a.ID).chave, 20+i); err != nil {
			t.Fatal(err)
		}
		evento(eventoUso)
		if j, _ := b.n.uso.leitor.Ultima(usoClaude).daConta(janela5h); j.Usado != float64(20+i) {
			t.Fatalf("%s mandou %d e ficou %v", a.Codigo(), 20+i, j.Usado)
		}
	}
}

func TestLimparVivos(t *testing.T) {
	n := NovoNucleo()
	n.Casa = t.TempDir()
	dir := dirVivos(n.dados(n.Casa))
	velho, novo := filepath.Join(dir, "velho.json"), filepath.Join(dir, "novo.json")
	antes := time.Now().Add(-8 * 24 * time.Hour)
	if err := errors.Join(os.MkdirAll(dir, 0o755), os.WriteFile(velho, nil, 0o644), os.WriteFile(novo, nil, 0o644), os.Chtimes(velho, antes, antes)); err != nil {
		t.Fatal(err)
	}
	n.limparVivos()
	if existe(velho) || !existe(novo) {
		t.Fatal("velho:", existe(velho), "novo:", existe(novo))
	}
}
