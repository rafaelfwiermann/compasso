package main

// O recado pela fila do Codex: quem é acordado, quem não é e por quê, e que nenhum recado fica para depois.

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// parado: o turno acabou sem entregar.
func (c *cenaTurno) parado() {
	c.t.Helper()
	c.grava(acabouCodex(time.Now(), ""))
	c.manda("Stop", "")
}

// continuar chama o c-continue sem esperar a resposta.
func (c *cenaTurno) continuar(recado string) <-chan respostaTool {
	r := make(chan respostaTool, 1)
	c.t.Cleanup(c.n.Soltar)
	go func() {
		txt, erro := c.orqC("c-continue", map[string]any{"id": c.id, "recado": recado})
		r <- respostaTool{txt, erro}
	}()
	return r
}

// naFila espera um recado chegar à fila do Codex.
func (c *cenaTurno) naFila() recadoFalso {
	c.t.Helper()
	for fim := time.Now().Add(paciencia); time.Now().Before(fim); time.Sleep(5 * time.Millisecond) {
		if _, fila := filaFalsa(); len(fila) > 0 {
			return fila[0]
		}
	}
	c.t.Fatal("o recado não chegou à fila")
	panic("")
}

// pega faz o que o terminal do Codex faz: tira o recado da fila e começa o turno com ele.
func (c *cenaTurno) pega() recadoFalso {
	c.t.Helper()
	r := c.naFila()
	arq, _ := filaFalsa()
	if err := gravarJSON(arq, []recadoFalso{}); err != nil {
		c.t.Fatal(err)
	}
	c.grava(comecouCodex(time.Now()) + disseCodex(time.Now(), r.Cliente, r.Input[0].Text))
	c.manda("UserPromptSubmit", r.Input[0].Text)
	return r
}

// limpa confere que não sobrou recado nem anotação dele.
func (c *cenaTurno) limpa() {
	c.t.Helper()
	if _, fila := filaFalsa(); len(fila) > 0 {
		c.t.Fatalf("sobrou na fila: %+v", fila)
	}
	if _, err := os.Stat(c.reg(c.r.WS).arqFilaCodex()); !os.IsNotExist(err) {
		c.t.Fatal("sobrou o fila-codex.json:", err)
	}
}

func (c *cenaTurno) venceEspera(d time.Duration) {
	c.t.Helper()
	c.rel.armou(c.t, d)
	c.rel.soltar(func(x time.Duration) bool { return x == d })
}

func TestContinuarNoCodex(t *testing.T) {
	c := novaCenaTurno(t)
	if txt, erro := c.orqC("c-continue", map[string]any{"id": c.id}); !erro || !strings.Contains(txt, "está trabalhando agora") {
		t.Fatal(txt)
	}
	c.parado()
	r := c.continuar("use a porta 9")
	posto := c.pega()
	if posto.Conversa != "s-1" || !strings.HasPrefix(posto.Cliente, clienteFila) ||
		posto.Input[0].Text != strings.TrimSpace(textoContinuar(RegTask{Codigo: c.id}, "use a porta 9")) {
		t.Fatalf("%+v", posto)
	}
	if x := vem(t, r); x.erro || !strings.Contains(x.txt, "A1 voltou a trabalhar na task "+c.id) {
		t.Fatal(x.txt)
	}
	c.limpa()
	// não contou como fala do dono: se parar de novo, avisa e pode ser acordado de novo
	c.parado()
	c.quer("aviso", c.tolerar(), "A1 parou sem entregar ("+motivoStop+"). Para ele seguir, chame c-continue.")
	c.reiniciar()
	r = c.continuar("")
	c.pega()
	if x := vem(t, r); x.erro {
		t.Fatal("depois de reiniciar:", x.txt)
	}
	c.limpa()

	// ninguém pegou (a tela com uma pergunta, ou o terminal fechando): o recado sai da fila
	c.parado()
	r = c.continuar("")
	c.naFila()
	c.venceEspera(esperaFilaCodex)
	if x := vem(t, r); !x.erro || !strings.Contains(x.txt, "A1 não respondeu, e o recado foi retirado: nada foi enviado") {
		t.Fatal(x.txt)
	}
	c.limpa()

	// o dono escreveu antes: vale a mensagem dele
	r = c.continuar("")
	c.naFila()
	c.manda("UserPromptSubmit", "deixa que eu digo")
	if x := vem(t, r); !x.erro || !strings.Contains(x.txt, "voltou a trabalhar por outro motivo") || !strings.Contains(x.txt, "não foi enviado") {
		t.Fatal(x.txt)
	}
	c.limpa()
	c.parado()
	if txt, erro := c.orqC("c-continue", map[string]any{"id": c.id}); !erro || !strings.Contains(txt, "está conversando com o dono") {
		t.Fatal(txt)
	}
}

func TestContinuarNoCodexRecusa(t *testing.T) {
	c := novaCenaTurno(t)
	c.parado()
	for nome, x := range map[string]struct {
		f    func(*codexFeito)
		quer string
	}{
		"crédito":      {func(f *codexFeito) { f.Limite = strings.Replace(limiteSemPago, "false", "true", 1) }, "a conta do ChatGPT tem créditos pagos"},
		"chave de API": {func(f *codexFeito) { f.Conta = `{"account":{"type":"apiKey"}}` }, "não está com o login do ChatGPT"},
		"sem login":    {func(f *codexFeito) { f.Conta = `{"account":null}` }, "o Codex não está conectado"},
		"limite cheio": {func(f *codexFeito) {
			f.Limite = strings.Replace(limiteSemPago, `"usedPercent":1`, `"usedPercent":100`, 1)
		}, "o limite da conta do Codex está cheio"},
	} {
		f := codexBom
		x.f(&f)
		c.codex(f)
		txt, erro := c.orqC("c-continue", map[string]any{"id": c.id})
		if !erro || !strings.Contains(txt, "A1 não foi acordado: ") || !strings.Contains(txt, x.quer) || !strings.Contains(txt, "Nada foi enviado") {
			t.Errorf("%s: %s", nome, txt)
		}
		c.limpa()
	}
	velho := codexBom // uma versão sem a fila
	velho.SemFila = "add"
	c.codex(velho)
	if txt, erro := c.orqC("c-continue", map[string]any{"id": c.id}); !erro || !strings.Contains(txt, "não deu para saber se o recado chegou") {
		t.Error(txt)
	}
	c.n.fila.Wait()
	c.limpa()
	c.codex(codexBom)
	c.manda("Interrupt", "")
	if txt, erro := c.orqC("c-continue", map[string]any{"id": c.id}); !erro || !strings.Contains(txt, "foi interrompido pelo dono") {
		t.Error(txt)
	}
}

// O servidor que não conseguiu tirar o recado, ou que caiu com ele na fila, o tira depois.
func TestRecadoNoCodexNaoFica(t *testing.T) {
	c := novaCenaTurno(t)
	c.parado()
	semTirar := codexBom
	semTirar.SemFila = "delete"
	c.codex(semTirar)
	r := c.continuar("")
	c.naFila()
	c.venceEspera(esperaFilaCodex)
	if x := vem(t, r); !x.erro || !strings.Contains(x.txt, "não deu para saber se o recado chegou") {
		t.Fatal(x.txt)
	}
	c.n.fila.Wait()
	if _, fila := filaFalsa(); len(fila) != 1 {
		t.Fatalf("%+v", fila)
	}
	c.codex(codexBom)
	c.rel.vencer(c.n, func(d time.Duration) bool { return d == esperasFim[0] })
	c.limpa()

	e := c.reg(c.r.WS)
	arq, _ := filaFalsa()
	escrever(t, arq, `[{"id":"q1","clientUserMessageId":"compasso-velho","threadId":"s-1"},{"id":"q2","clientUserMessageId":"do dono","threadId":"s-1"}]`)
	escrever(t, e.arqFilaCodex(), `{"compasso-velho":"s-1"}`)
	c.reiniciar()
	c.n.fila.Wait()
	if _, fila := filaFalsa(); len(fila) != 1 || fila[0].Cliente != "do dono" {
		t.Fatalf("%+v", fila)
	}
	if _, err := os.Stat(filepath.Join(e.dir, "fila-codex.json")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}

func (c *cenaTurno) ler(usado float64, volta time.Time) {
	c.t.Helper()
	c.uso.mu.Lock()
	c.uso.janelas = []JanelaUso{{Nome: janela5h, Usado: usado, Volta: volta}}
	c.uso.mu.Unlock()
	l := c.n.uso.leitor.ias[usoCodex]
	l.mu.Lock()
	l.pedida = true
	l.mu.Unlock()
	c.n.rodadaUso()
}

func TestVoltaDoLimiteNoCodex(t *testing.T) {
	c := novaCenaTurno(t)
	hora := c.noLimite(2 * time.Hour)
	c.olhar()
	c.tolerar()
	c.passar(time.Hour)
	c.ler(100, hora)
	c.n.fila.Wait()
	if _, fila := filaFalsa(); len(fila) > 0 {
		t.Fatal("acordou antes da hora")
	}
	c.reiniciar()
	c.avisos()
	c.passar(time.Hour + 2*time.Minute)
	c.ler(3, c.uso.agora().Add(janela5hDura))
	c.rel.armou(t, entreAcordados)
	c.quer("aviso", c.avisos(), "O limite da conta do Codex voltou. O compasso faz continuar, um de cada vez: A1. Não chame c-continue para eles.")
	c.rel.soltar(func(d time.Duration) bool { return d == entreAcordados })
	if r := c.pega(); r.Input[0].Text != strings.TrimSpace(textoSiga(RegTask{Codigo: c.id})) {
		t.Fatalf("%+v", r)
	}
	c.n.fila.Wait()
	c.limpa()
	if x := c.status(); strings.Contains(x, "parado pelo limite") {
		t.Fatal(x)
	}
	c.parado() // o recado da volta também não é fala do dono
	c.quer("aviso", c.tolerar(), "A1 parou sem entregar ("+motivoStop+")")
}

// A conta que passou a ter crédito, e a opção desligada: não é acordado, e o orquestrador sabe por quê.
func TestVoltaNoCodexSemAcordar(t *testing.T) {
	volta := func(t *testing.T) *cenaTurno {
		c := novaCenaTurno(t)
		c.noLimite(time.Hour)
		c.olhar()
		c.tolerar()
		c.passar(time.Hour + 2*time.Minute)
		return c
	}
	t.Run("crédito", func(t *testing.T) {
		c := volta(t)
		f := codexBom
		f.Limite = strings.Replace(limiteSemPago, "false", "true", 1)
		c.codex(f)
		c.ler(3, c.uso.agora().Add(janela5hDura))
		c.rel.armou(t, entreAcordados)
		c.avisos()
		c.rel.vencer(c.n, func(d time.Duration) bool { return d == entreAcordados })
		c.quer("aviso", c.avisos(), "A1 não continuou depois que o limite voltou: não foi acordado: a conta do ChatGPT tem créditos pagos")
		c.limpa()
	})
	t.Run("desligado", func(t *testing.T) {
		c := volta(t)
		c.config(`{"limite_continuar":false}`)
		c.ler(3, c.uso.agora().Add(janela5hDura))
		c.rel.armou(t, entreAcordados)
		c.quer("aviso", c.avisos(), "Precisam de você (c-continue): A1 (continuar sozinho está desligado nas Configurações)")
		c.limpa()
	})
}
