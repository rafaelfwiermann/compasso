package main

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// usoFalso: o que a leitura do Claude diz, e um relógio que o teste adianta.
type usoFalso struct {
	mu      sync.Mutex
	passou  time.Duration
	janelas []JanelaUso
	falha   error
}

func (u *usoFalso) agora() time.Time {
	u.mu.Lock()
	defer u.mu.Unlock()
	return time.Now().Add(u.passou)
}

func (u *usoFalso) ligar(n *Nucleo) {
	l := n.uso.leitor
	l.agora, l.instalado = u.agora, func(ia string) bool { return ia == usoClaude }
	l.rodar = func(context.Context, string) (dadosUso, error) {
		u.mu.Lock()
		defer u.mu.Unlock()
		return dadosUso{janelas: u.janelas}, u.falha
	}
	n.trava.Lock()
	n.vendoApp = 1
	n.trava.Unlock()
}

type cenaVolta struct {
	cenaParado
	u *usoFalso
}

func novaCenaVolta(t *testing.T, config ...string) cenaVolta {
	t.Helper()
	t.Parallel()
	u := &usoFalso{}
	c := cenaVolta{novaCenaParado(t, config...), u}
	t.Cleanup(c.b.n.Soltar)
	c.b.semFila()
	u.ligar(c.b.n)
	c.ajustar = u.ligar
	return c
}

// outro ajudante na mesma missão.
func (c cenaVolta) outro(pedido string) cenaVolta {
	c.b.t.Helper()
	c.id = c.b.delegar(c.orq, pedido)
	c.a = c.b.ate(c.r.WS, c.id, "vivo")
	c.b.sessao(c.r.WS, c.a.ID, fmt.Sprintf("aj-%d", c.a.Num), "startup")
	c.hooks = hooksDe(c.b, c.settingsAjudante())
	c.disparar("UserPromptSubmit", map[string]any{"prompt": chamadaInicial})
	return c
}

func (c cenaVolta) passar(d time.Duration) {
	c.u.mu.Lock()
	defer c.u.mu.Unlock()
	c.u.passou += d
}

// parou no limite e o Claude Code não o espera: volta daqui a tanto (0 = não se sabe).
func (c cenaVolta) parou(volta time.Duration) time.Time {
	c.b.t.Helper()
	em := c.u.agora()
	c.bater()
	linhas := []string{regTela(telaDesistiu, em)}
	hora := em.Add(volta).Truncate(time.Second)
	if volta > 0 {
		linhas = []string{regCota(hora.Unix(), em), linhas[0]}
	}
	c.conversa(linhas...)
	c.olhar()
	c.passar(time.Second) // a leitura tem de ser de depois
	return hora
}

func janelasDaConta(cincoHoras, semana float64, volta5h, voltaSemana time.Time) []JanelaUso {
	return []JanelaUso{{Nome: janela5h, Usado: cincoHoras, Volta: volta5h}, {Nome: janelaSemana, Usado: semana, Volta: voltaSemana}}
}

// ler faz uma leitura agora, sem esperar o que ela provoca.
func (c cenaVolta) ler(janelas ...JanelaUso) {
	c.b.t.Helper()
	c.u.mu.Lock()
	c.u.janelas = janelas
	c.u.mu.Unlock()
	e := c.b.n.uso.leitor.ias[usoClaude]
	e.mu.Lock()
	e.pedida = true
	e.mu.Unlock()
	c.b.n.rodadaUso()
}

func (c cenaVolta) lerComEspaco() {
	c.b.t.Helper()
	c.ler(janelasDaConta(2, 1, c.u.agora().Add(janela5hDura), c.u.agora().Add(7*24*time.Hour))...)
}

// passo deixa correr o intervalo entre um e outro, sem esperar o que ele provoca.
func (c cenaVolta) passo() {
	c.b.t.Helper()
	c.b.n.fila.Wait()
	c.passar(entreAcordados)
	c.rel.soltar(func(d time.Duration) bool { return d == entreAcordados })
}

// quieto espera o que estiver andando e confere que o orquestrador não recebeu nada.
func (c cenaVolta) quieto(quando string) {
	c.b.t.Helper()
	c.b.n.fila.Wait()
	if p := c.b.pendentes(c.r.WS, c.r.Agente); len(p) != 0 {
		c.b.t.Fatalf("%s: %q", quando, p)
	}
}

// aviso da volta: o único pendente do orquestrador, já entregue.
func (c cenaVolta) aviso(quero string) {
	c.b.t.Helper()
	for fim := time.Now().Add(10 * time.Second); len(c.b.pendentes(c.r.WS, c.r.Agente)) == 0 && time.Now().Before(fim); {
		time.Sleep(time.Millisecond)
	}
	c.b.n.fila.Wait() // ainda anota quem entrou nele
	if txt, err := c.b.reg(c.r.WS).avisos(c.r.Agente, "resposta"); err != nil || txt != "⚠ "+quero+"\n" {
		c.b.t.Fatalf("%v\n%q, quero\n%q", err, txt, quero)
	}
}

// acordado espera o texto da volta, e o Claude Code começa.
func (c cenaVolta) acordado(veio <-chan string) {
	c.b.t.Helper()
	leu := vem(c.b.t, veio)
	if quero := "Aviso do compasso (não é erro):\nO limite da conta voltou; siga a task " + c.id +
		" de onde parou. Confira o que já está pronto antes de refazer.\n"; leu != quero {
		c.b.t.Fatalf("%q", leu)
	}
	c.acordou(leu)
	c.b.n.fila.Wait()
	c.quero("")
}

func (c cenaVolta) espera() <-chan string {
	c.b.t.Helper()
	return c.aguardar(c.rotaDoHook("StopFailure"))
}

func dorme(t *testing.T, veio <-chan string) {
	t.Helper()
	select {
	case x := <-veio:
		t.Fatalf("acordou: %q", x)
	default:
	}
}

// A semana, com mais de 24 h: guardado, avisado do que vai acontecer, e acordado uma vez só quando a leitura prova a volta.
func TestVoltaDaSemana(t *testing.T) {
	c := novaCenaVolta(t)
	hora := c.parou(3 * 24 * time.Hour)
	quando := horaVolta(hora, c.u.agora())
	c.quero("parou true " + hora.Format(time.RFC3339)) // continua sem ninguém fazer nada
	if txt := c.avisos(); txt != "⚠ [orq:001] parado — A1 parou pelo limite da conta, que só volta "+quando+
		". O compasso o faz continuar depois disso. Não feche nem delegue de novo.\n" {
		t.Fatal(txt)
	}
	deve(t, c.orq, "c-status", nil, "(o compasso o faz continuar quando o limite voltar, "+quando+")")
	veio := c.espera()

	c.lerComEspaco() // a hora não chegou
	c.quieto("antes da hora")
	c.passar(3*24*time.Hour + time.Minute)
	c.ler(janelasDaConta(0, 100, time.Time{}, c.u.agora().Add(time.Hour))...) // passou, mas a leitura ainda mostra a semana cheia
	c.quieto("semana ainda cheia")
	dorme(t, veio)

	c.passar(time.Hour + time.Minute)
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A1. Não chame c-continue para eles.")
	dorme(t, veio)
	c.passo()
	c.acordado(veio)

	for range 2 {
		c.passo()
		c.quieto("a mesma volta")
		c.passar(5 * time.Minute)
		c.lerComEspaco()
	}
	c.quieto("outra leitura")
	if c.recebidas() != 0 {
		t.Fatal("contou como mensagem do dono")
	}
}

// As 5 horas renovaram com a semana cheia: ninguém é acordado, quem tentou sozinho não vira laço, e a hora é a da semana.
func TestVoltaDas5HorasComASemanaCheia(t *testing.T) {
	c := novaCenaVolta(t)
	em := c.u.agora()
	semana := em.Add(50 * time.Hour).Truncate(time.Second)
	c.bater()
	c.conversa(regCota(em.Add(time.Hour).Unix(), em), regTela(telaArmada, em))
	c.olhar()
	c.passar(time.Hour + time.Minute)
	c.ler(janelasDaConta(0, 100, time.Time{}, semana)...)
	c.quieto("semana cheia")
	c.quero("esperando true " + semana.Format(time.RFC3339))
	c.olhar() // a conversa ainda traz a hora das 5 horas
	c.quero("esperando true " + semana.Format(time.RFC3339))

	c.continuar() // o Claude Code tenta, e a semana recusa
	c.avisos()
	c.parou(semana.Sub(c.u.agora()))
	if txt := c.avisos(); strings.Count(txt, "parado — ") != 1 || !strings.Contains(txt, "que só volta "+horaVolta(semana, c.u.agora())) {
		t.Fatal(txt)
	}
	veio := c.espera()
	for range 3 {
		c.passar(5 * time.Minute)
		c.ler(janelasDaConta(3, 100, c.u.agora().Add(time.Hour), semana)...)
		c.quieto("a semana segue cheia")
	}
	dorme(t, veio)
	c.passar(50 * time.Hour)
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A1. Não chame c-continue para eles.")
	c.passo()
	c.acordado(veio)
}

// Só as 5 horas: o Claude Code continua sozinho, e o compasso só conta.
func TestVoltaDas5Horas(t *testing.T) {
	c := novaCenaVolta(t)
	a2 := c.outro("Somar linhas")
	em := c.u.agora()
	for _, x := range []cenaVolta{c, a2} {
		x.bater()
		x.conversa(regCota(em.Add(time.Hour).Unix(), em), regTela(telaArmada, em))
		x.olhar()
	}
	c.avisos()
	c.passar(time.Hour + time.Minute)
	c.continuar() // um já voltou, o outro ainda não
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. Continuam sozinhos: A1, A2.")
	a2.continuar()
	c.passo()
	c.passar(5 * time.Minute)
	c.lerComEspaco()
	c.quieto("já contado")
}

// Parou logo antes da volta: o aviso de parado, que sai 2 min depois, não repete o da volta.
func TestVoltaAntesDoAvisoDeParado(t *testing.T) {
	c := novaCenaVolta(t)
	em := c.u.agora()
	c.bater()
	c.conversa(regCota(em.Add(time.Minute).Unix(), em), regTela(telaArmada, em))
	c.olhar()
	c.passar(2 * time.Minute)
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. Continuam sozinhos: A1.")
	if txt := c.avisos(); txt != "" {
		t.Fatal(txt)
	}
	c.continuar()
	c.conversa(regCota(em.Add(time.Minute).Unix(), em), regTela(telaArmada, em), regTela(telaVoltou, c.u.agora()))
	c.disparar("Stop", fundo())
	if txt := c.avisos(); !strings.Contains(txt, "A1 parou sem entregar (terminou o turno") { // a parada seguinte avisa
		t.Fatal(txt)
	}
}

// Um de cada vez, na ordem em que pararam; se o limite acaba de novo no meio, a fila para até a leitura seguinte.
func TestVoltaEmFila(t *testing.T) {
	c := novaCenaVolta(t)
	a2, a3 := c.outro("Somar linhas"), c.outro("Trocar nomes")
	a2.parou(30 * time.Hour)
	c.parou(30 * time.Hour)
	a3.parou(30 * time.Hour)
	c.avisos()
	v1, v2, v3 := c.espera(), a2.espera(), a3.espera()
	c.passar(31 * time.Hour)
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A2, A1, A3. Não chame c-continue para eles.")
	c.passo()
	a2.acordado(v2)
	dorme(t, v1)
	dorme(t, v3)

	a2.parou(2 * time.Hour) // acabou de novo
	c.passo()
	c.b.n.fila.Wait()
	dorme(t, v1)
	c.avisos()
	c.passar(5 * time.Minute)
	c.ler(janelasDaConta(100, 10, c.u.agora().Add(2*time.Hour), c.u.agora().Add(100*time.Hour))...)
	c.quieto("no limite de novo")

	c.passar(2*time.Hour + time.Minute)
	v2 = a2.espera()
	c.lerComEspaco()
	// só o A2 parou de novo: dos outros dois ele já sabe
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A2. Não chame c-continue para eles.")
	c.passo()
	c.acordado(v1)
	dorme(t, v3)
	c.passo()
	a3.acordado(v3)
	c.passo()
	a2.acordado(v2)
}

// Faltando mais de 24 horas, o Claude Code não diz nada na conversa e deixa um menu na tela, que segura o recado: o app o
// fecha com um Esc, só depois de o recado sair e só em quem não começou.
func TestVoltaComOMenuAberto(t *testing.T) {
	c := novaCenaVolta(t)
	a2 := c.outro("Somar linhas")
	if _, err := c.b.reg(c.r.WS).reg.db.Exec("UPDATE agente SET terminal = 'app'"); err != nil {
		t.Fatal(err)
	}
	canal, sair := c.b.n.Assinar()
	defer sair()
	fechar := func() (ids []int64) {
		c.rel.soltar(func(d time.Duration) bool { return d == menuSegura })
		for {
			select {
			case ev := <-canal:
				if ev.Tipo == "fechar_menu" {
					ids = append(ids, ev.Agente)
				}
			default:
				return ids
			}
		}
	}
	em := c.u.agora()
	hora := em.Add(30 * time.Hour).Truncate(time.Second)
	for _, x := range []cenaVolta{c, a2} {
		x.bater()
		x.conversa(regCota(hora.Unix(), em))
		x.olhar()
	}
	orq := c.orqParou(regCota(hora.Unix(), em))
	c.avisos()
	c.passar(20 * time.Hour) // faltam 10 horas: quem não começou a esperar segue sem esperar
	c.olhar()
	if l := c.b.n.abertura(c.b.reg(c.r.WS), c.a.ID).lim; l.sozinho || l.situacao != limiteEsperando {
		t.Fatalf("%+v", l)
	}
	c.passar(11 * time.Hour)
	dele, v1, v2 := c.aguardarOrq(), c.espera(), a2.espera()
	c.lerComEspaco()
	vem(t, dele)
	c.b.n.fila.Wait()
	if x := fechar(); !slices.Equal(x, []int64{c.r.Agente}) {
		t.Fatal("orquestrador:", x)
	}
	disparar(c.b, orq, "UserPromptSubmit", map[string]any{"prompt": fimDaTarefa})
	c.passo()
	leu := vem(t, v1)
	if x := fechar(); !slices.Equal(x, []int64{c.a.ID}) {
		t.Fatal("ajudante:", x)
	}
	c.acordou(leu)
	c.passo()
	a2.acordado(v2) // sem menu, começa na hora
	if x := fechar(); len(x) != 0 {
		t.Fatal("Esc em quem trabalha:", x)
	}
}

// O Esc em quem trabalha o interromperia, e em quem o Claude Code espera cancelaria a espera.
func TestFecharMenuSoComMenu(t *testing.T) {
	c := novaCenaVolta(t)
	canal, sair := c.b.n.Assinar()
	defer sair()
	v := c.b.n.abertura(c.b.reg(c.r.WS), c.a.ID)
	menu := limiteAgente{situacao: limiteEsperando}
	for nome, x := range map[string]struct {
		terminal, papel string
		mexer           func()
		quer            bool
	}{
		"menu aberto":                   {"app", "ajudante", func() {}, true},
		"o Claude Code desistiu":        {"app", "ajudante", func() { v.lim.situacao = limiteParou }, true},
		"orquestrador":                  {"app", "orquestrador", func() { v.chamada = nil }, true},
		"o recado não saiu":             {"app", "ajudante", func() { v.chamada.pegou = false }, false},
		"o Claude Code o faz continuar": {"app", "ajudante", func() { v.lim.sozinho = true }, false},
		"trabalhando":                   {"app", "ajudante", func() { v.conversa.ocupado = true }, false},
		"pergunta aberta":               {"app", "ajudante", func() { v.dialogos = dialogosAbertos{{pergunta: "x", desde: time.Now(), pedido: true}} }, false},
		"cancelada":                     {"app", "ajudante", func() { v.lim.situacao = limiteCancelada }, false},
		"falta o Enter":                 {"app", "ajudante", func() { v.lim.situacao = limiteEnter }, false},
		"sem limite":                    {"app", "ajudante", func() { v.lim.situacao = "" }, false},
		"Windows Terminal":              {"wt", "ajudante", func() {}, false},
	} {
		c.b.n.trava.Lock()
		v.lim, v.conversa.ocupado, v.dialogos, v.chamada = menu, false, nil, &pedidoContinuar{pegou: true}
		x.mexer()
		c.b.n.trava.Unlock()
		c.b.n.fecharMenu(c.b.reg(c.r.WS), RegAgente{ID: c.a.ID, Papel: x.papel, Terminal: x.terminal}, v)
		foi := false
		for len(canal) > 0 {
			foi = (<-canal).Tipo == "fechar_menu" || foi
		}
		if foi != x.quer {
			t.Errorf("%s: %t", nome, foi)
		}
	}
}

func (c cenaVolta) orqParou(linhas ...string) map[string]string {
	c.b.t.Helper()
	orq := hooksDe(c.b, filepath.Join(c.r.Dir, "settings.json"))
	escrever(c.b.t, c.b.sessao(c.r.WS, c.r.Agente, "orq-1", "startup"), strings.Join(append(linhas, ""), "\n"))
	disparar(c.b, orq, "StopFailure", map[string]any{"error": rateLimitErro})
	c.olhar()
	c.passar(time.Second)
	return orq
}

// O orquestrador parado recebe uma mensagem só, que o acorda, e continua antes dos ajudantes.
func TestVoltaOrquestradorPrimeiro(t *testing.T) {
	for _, comeca := range []bool{true, false} {
		t.Run(fmt.Sprint("ele começa: ", comeca), func(t *testing.T) {
			c := novaCenaVolta(t)
			c.parou(30 * time.Hour)
			c.rel.vencerAte(c.b.n, toleranciaTeste) // o aviso da parada fica pendente: ele também parou
			em := c.u.agora()
			orq := c.orqParou(regCota(em.Add(30*time.Hour).Unix(), em), regTela(telaDesistiu, em))
			antes := c.armadas()
			dele, veio := c.aguardarOrq(), c.espera()
			c.seguro(dele, antes)

			c.passar(31 * time.Hour)
			c.lerComEspaco()
			if x := vem(t, dele); x != "Aviso do compasso (não é erro):\n⚠ O limite da conta voltou; siga de onde parou. "+
				"O compasso faz continuar, um de cada vez: A1. Não chame c-continue para eles.\n" {
				t.Fatalf("%q", x)
			}
			c.passo()
			c.b.n.fila.Wait()
			dorme(t, veio) // ele ainda não começou
			if comeca {
				disparar(c.b, orq, "UserPromptSubmit", map[string]any{"prompt": fimDaTarefa})
			} else {
				c.passar(esperaOrquestrador)
			}
			c.passo()
			c.acordado(veio)
			c.quieto("uma mensagem só")
		})
	}
}

// Sozinho na missão, ele é acordado; se o Claude Code já o faz continuar, não recebe nada.
func TestVoltaSoOOrquestrador(t *testing.T) {
	t.Run("parou", func(t *testing.T) {
		c := novaCenaVolta(t)
		em := c.u.agora()
		c.orqParou(regCota(em.Add(30*time.Hour).Unix(), em), regTela(telaDesistiu, em))
		c.passar(31 * time.Hour)
		c.lerComEspaco()
		c.aviso("O limite da conta voltou; siga de onde parou.")
		c.passo()
		c.quieto("repetiu")
	})
	t.Run("espera sozinho", func(t *testing.T) {
		c := novaCenaVolta(t)
		em := c.u.agora()
		c.orqParou(regCota(em.Add(time.Hour).Unix(), em), regTela(telaArmada, em))
		c.passar(time.Hour + time.Minute)
		c.lerComEspaco()
		c.quieto("o Claude Code cuida")
	})
	// quem cancelou a espera dele não é acordado: o aviso sai quando o dono voltar a falar com ele
	t.Run("cancelada", func(t *testing.T) {
		c := novaCenaVolta(t)
		c.parou(30 * time.Hour)
		c.avisos()
		em := c.u.agora()
		orq := c.orqParou(regCota(em.Add(30*time.Hour).Unix(), em), regTela(telaCancelada, em))
		veio := c.espera()
		c.passar(31 * time.Hour)
		c.lerComEspaco()
		c.acordado(veio)
		c.quieto("cancelada")
		disparar(c.b, orq, "UserPromptSubmit", map[string]any{"prompt": "continue"})
		c.passar(5 * time.Minute)
		c.lerComEspaco()
		c.quieto("nada mais parado")
	})
}

// O servidor reinicia entre a parada e a volta, e de novo no meio da fila: ninguém se perde nem é avisado duas vezes.
func TestVoltaDepoisDeReiniciar(t *testing.T) {
	c := novaCenaVolta(t)
	// a parada pela nota não traz a hora, e depois de 5 horas a conversa sozinha não a prova mais
	em := c.u.agora()
	c.conversa(regNota("wrap_up", em), strings.Replace(regTexto("parei"), horaTeste, em.UTC().Format(time.RFC3339Nano), 1))
	c.disparar("Stop", fundo())
	c.olhar()
	c.passar(time.Second)
	semana := em.Add(40 * time.Hour).Truncate(time.Second)
	c.ler(janelasDaConta(60, 100, em.Add(time.Hour), semana)...) // a leitura traz a hora
	c.b.n.fila.Wait()
	c.quero("esperando true " + semana.Format(time.RFC3339))
	c.avisos()

	de := func(n *Nucleo) cenaVolta {
		x := cenaVolta{c.reiniciar(), c.u}
		t.Cleanup(x.b.n.Soltar)
		for range olhadasAoSubir {
			x.rel.vencer(x.b.n, func(d time.Duration) bool { return d == olharDialogo })
		}
		return x
	}
	c.passar(39 * time.Hour)
	c = de(c.b.n)
	c.olhar()
	if x := c.limite(c.a.ID); !strings.HasSuffix(x, semana.Format(time.RFC3339)) {
		t.Fatal("perdeu quem parou: ", x)
	}
	c.passar(2 * time.Hour)
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A1. Não chame c-continue para eles.")

	c = de(c.b.n) // depois do aviso, antes de acordar
	veio := c.aguardar(c.rotaDoHook("Stop"))
	c.passar(time.Minute)
	c.lerComEspaco()
	c.acordado(veio)
	c = de(c.b.n)
	c.passar(5 * time.Minute)
	c.lerComEspaco()
	c.quieto("depois de tudo")
}

// Quem não é acordado, e o que o orquestrador fica sabendo.
func TestVoltaQuemNaoRecebe(t *testing.T) {
	const passou = 31 * time.Hour
	for nome, x := range map[string]struct {
		config []string
		fazer  func(cenaVolta)
		quero  string // "" = nada
	}{
		"já entregou": {nil, func(c cenaVolta) { c.parou(30 * time.Hour); c.entregar() }, ""},
		"o dono voltou a falar com ele": {nil, func(c cenaVolta) {
			c.parou(30 * time.Hour)
			c.disparar("UserPromptSubmit", map[string]any{"prompt": "oi"})
		}, ""},
		"o dono interrompeu": {nil, func(c cenaVolta) {
			c.parou(30 * time.Hour)
			c.disparar("UserPromptSubmit", map[string]any{"prompt": "oi"})
			c.disparar("Interrupt", nil)
		}, ""},
		"pergunta aberta": {nil, func(c cenaVolta) {
			c.parou(30 * time.Hour)
			p := perguntaDe("Posso?")
			p["agent_id"] = "sub"
			c.disparar("PermissionRequest", p)
		}, ""},
		"parou por outra razão": {nil, func(c cenaVolta) { c.disparar("Stop", fundo()) }, ""},
		"cancelada": {nil, func(c cenaVolta) {
			em := c.u.agora()
			c.bater()
			c.conversa(regCota(em.Add(30*time.Hour).Unix(), em), regTela(telaCancelada, em))
			c.olhar()
			c.passar(time.Second)
		}, "O limite da conta voltou. Precisam de você (c-continue): A1 (a espera foi cancelada no terminal dele)."},
		"opção desligada": {[]string{`{"limite_continuar":false}`}, func(c cenaVolta) { c.parou(30 * time.Hour) },
			"O limite da conta voltou. Precisam de você (c-continue): A1 (continuar sozinho está desligado nas Configurações, ou estava quando ele abriu)."},
		"desligada depois de abrir": {nil, func(c cenaVolta) { c.parou(30 * time.Hour); c.b.mudar(`{"limite_continuar":false}`) },
			"O limite da conta voltou. Precisam de você (c-continue): A1 (continuar sozinho está desligado nas Configurações, ou estava quando ele abriu)."},
		"janela fechada": {nil, func(c cenaVolta) { c.parou(30 * time.Hour); c.b.encerrar(c.r.WS, c.a.ID) },
			"O limite da conta voltou. A janela fechou enquanto esperavam; se ainda precisar, delegue de novo: A1 (task 001-contar-linhas)."},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaVolta(t, x.config...)
			x.fazer(c)
			c.avisos()
			veio := make(<-chan string)
			if a, _ := c.b.reg(c.r.WS).reg.Agente(c.a.ID); a.Estado == "vivo" {
				veio = c.espera()
			}
			c.passar(passou)
			c.lerComEspaco()
			if x.quero == "" {
				c.quieto("não era para dizer nada")
			} else {
				c.aviso(x.quero)
			}
			for range 2 {
				c.passo()
				c.passar(5 * time.Minute)
				c.lerComEspaco()
				c.quieto("de novo")
			}
			dorme(t, veio)
		})
	}
}

// Leitura que não prova: nada acontece, e o c-continue segue valendo como hoje.
func TestVoltaSemLeituraBoa(t *testing.T) {
	for nome, fazer := range map[string]func(cenaVolta){
		"falhou": func(c cenaVolta) {
			c.u.falha = errSemConsulta
			c.lerComEspaco()
		},
		"desligada": func(c cenaVolta) {
			c.lerComEspaco()
			c.b.mudar(`{"uso_ligado":false}`)
			c.passar(31 * time.Hour)
			c.b.n.conferirVolta()
		},
		"velha": func(c cenaVolta) { c.lerComEspaco(); c.passar(31 * time.Hour); c.b.n.conferirVolta() },
		"envelheceu": func(c cenaVolta) { // provava a volta, mas ninguém agiu a tempo: o limite pode ter acabado de novo
			c.u.janelas = janelasDaConta(2, 1, c.u.agora().Add(janela5hDura), c.u.agora().Add(48*time.Hour))
			c.b.n.uso.leitor.Ler(usoClaude)
			c.passar(5*time.Minute + usoFolga + time.Second)
			c.b.n.conferirVolta()
		},
		"sem a semana": func(c cenaVolta) { c.ler(JanelaUso{Nome: janela5h, Usado: 3}) },
		"sem as 5 horas": func(c cenaVolta) {
			c.ler(JanelaUso{Nome: janelaSemana, Usado: 3}, JanelaUso{Nome: janela5h, Grupo: "Fable", Usado: 3})
		},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaVolta(t)
			c.parou(30 * time.Hour)
			c.avisos()
			if nome != "desligada" && nome != "velha" {
				c.passar(31 * time.Hour)
			}
			fazer(c)
			c.quieto("sem prova")
			if x := c.limite(c.a.ID); !strings.HasPrefix(x, "parou false") { // a tela para de prometer: precisa de alguém
				t.Fatal(x)
			}
			c.acorda(map[string]any{"id": c.id})
		})
	}
}

// Não deu para acordar (um menu aberto na tela): o orquestrador fica sabendo, uma vez, e a fila anda.
func TestVoltaNaoAcordou(t *testing.T) {
	c := novaCenaVolta(t)
	a2 := c.outro("Somar linhas")
	c.parou(30 * time.Hour)
	a2.parou(30 * time.Hour)
	c.avisos()
	v1, v2 := c.espera(), a2.espera()
	c.passar(31 * time.Hour)
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A1, A2. Não chame c-continue para eles.")
	c.passo()
	vem(t, v1) // levou, e não começou
	c.rel.vencer(c.b.n, func(d time.Duration) bool { return d == esperaAcordar })
	c.aviso("[orq:001] parado — A1 não continuou depois que o limite voltou: recebeu o pedido, mas não começou a trabalhar: " +
		"deve haver um menu aberto na tela dele. Peça ao dono para fechá-lo com Esc no terminal dele: o ajudante segue sozinho depois disso. Não mande de novo")
	c.passo()
	a2.acordado(v2)
	c.passo()
	c.passar(5 * time.Minute)
	c.lerComEspaco()
	c.quieto("não insiste")
}

// O limite de um modelo só segura quem o usa.
func TestVoltaPorModelo(t *testing.T) {
	c := novaCenaVolta(t)
	a2 := c.outro("Somar linhas")
	if err := c.b.reg(c.r.WS).reg.AbrirSessao(RegSessao{AgenteID: a2.a.ID, SessionID: "aj-2", Origem: "startup", Modelo: "claude-fable-5-2"}); err != nil {
		t.Fatal(err)
	}
	c.parou(30 * time.Hour)
	a2.parou(30 * time.Hour)
	c.avisos()
	v1, v2 := c.espera(), a2.espera()
	c.passar(31 * time.Hour)
	doModelo := c.u.agora().Add(48 * time.Hour).Truncate(time.Second)
	c.ler(append(janelasDaConta(1, 1, time.Time{}, doModelo), JanelaUso{Nome: janelaSemana, Grupo: "Fable", Usado: 100, Volta: doModelo})...)
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A1. Não chame c-continue para eles. " +
		"Ainda no limite: A2 (volta " + horaVolta(doModelo, c.u.agora()) + ").")
	c.passo()
	c.acordado(v1)
	c.passo()
	c.b.n.fila.Wait()
	dorme(t, v2)
	c.passar(49 * time.Hour)
	c.lerComEspaco()
	c.aviso("O limite da conta voltou. O compasso faz continuar, um de cada vez: A2. Não chame c-continue para eles.")
	c.passo()
	a2.acordado(v2)
}

func TestParadoVoltou(t *testing.T) {
	parou := time.Date(2030, 1, 1, 12, 0, 0, 0, time.UTC)
	em := func(h float64) time.Time { return parou.Add(time.Duration(h * float64(time.Hour))) }
	livre := janelasDaConta(5, 5, em(33), em(100))
	fable := append(slices.Clone(livre), JanelaUso{Nome: janelaSemana, Grupo: "Claude Fable 5", Usado: 100, Volta: em(90)})
	for nome, x := range map[string]struct {
		p       paradoLimite
		quando  time.Time
		janelas []JanelaUso
		modelo  string
		quer    bool
	}{
		"depois da hora":                        {paradoLimite{Volta: em(2)}, em(3), livre, "", true},
		"antes da hora":                         {paradoLimite{Volta: em(4)}, em(3), livre, "", false},
		"99,9% ainda é espaço":                  {paradoLimite{Volta: em(2)}, em(3), janelasDaConta(99.9, 95, em(4), em(9)), "", true},
		"5 horas cheias":                        {paradoLimite{Volta: em(2)}, em(3), janelasDaConta(100, 5, em(4), em(9)), "", false},
		"semana cheia":                          {paradoLimite{Volta: em(2)}, em(3), janelasDaConta(5, 100, em(4), em(9)), "", false},
		"leitura de antes da parada":            {paradoLimite{}, em(-1), livre, "", false},
		"sem hora, outra janela de 5 horas":     {paradoLimite{}, em(30), livre, "", true},
		"sem hora, a mesma janela":              {paradoLimite{}, em(1), janelasDaConta(99, 5, em(4), em(9)), "", false},
		"sem hora, nenhuma janela em curso":     {paradoLimite{}, em(6), janelasDaConta(0, 5, time.Time{}, em(9)), "", true},
		"já continuou, antes da hora":           {paradoLimite{Volta: em(4), Voltou: true}, em(3), livre, "", true},
		"modelo cheio, de quem o usa":           {paradoLimite{Volta: em(2)}, em(3), fable, "claude-fable-5-2", false},
		"modelo cheio, pelo apelido":            {paradoLimite{Volta: em(2)}, em(3), fable, "Fable[1m]", false},
		"modelo cheio, de quem usa outro":       {paradoLimite{Volta: em(2)}, em(3), fable, "claude-opus-5-6", true},
		"modelo cheio, sem saber o que ele usa": {paradoLimite{Volta: em(2)}, em(3), fable, "", true},
	} {
		x.p.Desde = parou
		if got := x.p.voltou(UsoIA{Quando: x.quando, Janelas: x.janelas}, x.modelo); got != x.quer {
			t.Errorf("%s: %t", nome, got)
		}
	}
	if cheia, volta := limiteCheio(UsoIA{Janelas: janelasDaConta(100, 100, em(1), em(50))}, ""); !cheia || !volta.Equal(em(50)) {
		t.Error("com as duas cheias vale a mais tarde:", volta)
	}
}

// O arquivo estragado não impede o projeto de abrir: a conversa ainda diz quem está parado.
func TestVoltaArquivoEstragado(t *testing.T) {
	c := novaCenaVolta(t)
	hora := c.parou(30 * time.Hour)
	escrever(t, c.b.reg(c.r.WS).arqLimite(), `{"1":`)
	c.cenaParado = c.reiniciar()
	c.quero("parou true " + hora.Format(time.RFC3339))
	if s := conteudo(t, c.b.reg(c.r.WS).arqLimite()); !strings.Contains(s, `"situacao": "parou"`) {
		t.Fatal(s)
	}
}
