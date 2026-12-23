package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// cenaPergunta: um orquestrador vivo, com hooks, e o relógio na mão do teste.
type cenaPergunta struct {
	*cenaDialogo
	s    *mcp.ClientSession
	mu   sync.Mutex
	hora time.Time
}

func novaCenaPergunta(t *testing.T) *cenaPergunta {
	t.Helper()
	c := &cenaPergunta{cenaDialogo: novaCenaDialogo(t), hora: time.Now()}
	c.ligarRelogio()
	c.config(`{"pergunta_prazo_s":60}`)
	return c
}

func (c *cenaPergunta) ligarRelogio() {
	c.bancada.n.uso.leitor.agora = func() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.hora }
	c.s = conectar(c.t, c.srv.URL, c.projeto, fmt.Sprint(c.r.Agente))
}

func (c *cenaPergunta) config(corpo string) {
	c.t.Helper()
	if cod, resp := c.mudar(corpo); cod != 200 {
		c.t.Fatal(cod, resp)
	}
}

// passar: o relógio anda e o servidor confere, como faz a cada 5 s.
func (c *cenaPergunta) passar(d time.Duration) {
	c.mu.Lock()
	c.hora = c.hora.Add(d)
	c.mu.Unlock()
	c.bancada.n.conferirPerguntas()
}

func (c *cenaPergunta) ask(args map[string]any, contem string) string {
	c.t.Helper()
	return deve(c.t, c.s, "c-ask", args, contem)
}

// uma pergunta que vence em 1 min.
func (c *cenaPergunta) uma(contem string) {
	c.t.Helper()
	c.ask(map[string]any{"perguntas": []any{map[string]any{"pergunta": "Qual cor?", "opcoes": []string{"azul", "verde"}, "recomendada": "azul"}}}, contem)
}

func (c *cenaPergunta) responder(codigo, resposta, contem string) string {
	c.t.Helper()
	return c.ask(map[string]any{"respostas": []any{map[string]any{"codigo": codigo, "resposta": resposta}}}, contem)
}

func (c *cenaPergunta) p(num int) RegPergunta {
	c.t.Helper()
	return regOk(c.reg(c.r.WS).reg.Pergunta(1, num))(c.t)
}

// quer: "aberta", "parada" (aberta, sem o tempo correr) ou quem decidiu.
func (c *cenaPergunta) quer(num int, estado string) {
	c.t.Helper()
	p := c.p(num)
	tem := p.Por
	if p.Aberta() {
		tem = "aberta"
		if p.VenceEm == "" {
			tem = "parada"
		}
	}
	if tem != estado {
		c.t.Fatalf("%s está %q, quero %q: %+v", p.Codigo(), tem, estado, p)
	}
}

func (c *cenaPergunta) pendentes() []RegMensagem {
	c.t.Helper()
	return regOk(c.reg(c.r.WS).reg.Pendentes(c.r.Agente))(c.t)
}

func (c *cenaPergunta) missaoMD() string {
	c.t.Helper()
	return plLer(c.t, filepath.Join(c.projeto, ".compasso", "dev", "missoes", "M1", "missao.md"))
}

func (c *cenaPergunta) dono(texto string) {
	c.t.Helper()
	c.sinal("UserPromptSubmit", map[string]any{"prompt": texto})
}

func TestPerguntaVenceEAcordaUmaVez(t *testing.T) {
	c := novaCenaPergunta(t)
	c.uma("P1: vence em 1 min, ")
	c.passar(30 * time.Second)
	c.quer(1, "aberta")
	deve(t, c.s, "c-status", nil, "pergunta aberta P1 (vence em 30 s, ")
	if ps := c.arvore(c.r.WS).Missoes[0].Perguntas; len(ps) != 1 || ps[0].VenceEm == "" || ps[0].Por != "" {
		t.Fatalf("árvore: %+v", ps)
	}

	acordou := make(chan string, 1)
	go func() { acordou <- c.aviso(c.r.WS, c.r.Agente) }()
	c.passar(30 * time.Second)
	c.quer(1, "prazo")
	aviso := <-acordou
	plTem(t, aviso, "P1 venceu sem resposta do dono (Qual cor?). Não é resposta dele: é o prazo que ele deixou ligado no compasso. Siga com a recomendada: azul.", "Comece a sua próxima mensagem ao dono dizendo o que foi decidido sem ele")
	c.passar(30 * time.Second)
	c.passar(30 * time.Second)
	if ms := c.pendentes(); len(ms) != 0 {
		t.Fatalf("avisou de novo: %+v", ms)
	}
	plTem(t, c.missaoMD(), "## Decisões\n- P1 ", "Qual cor? — **azul** (prazo; você não respondeu)")

	// até o dono falar, ele não sabe
	deve(t, c.s, "c-status", nil, "decidida pelo prazo, conte ao dono: P1 Qual cor? → azul")
	arvore := func() arvorePergunta { return c.arvore(c.r.WS).Missoes[0].Perguntas[0] }
	if p := arvore(); p.Por != "prazo" || p.Resposta != "azul" || !p.NaoVista || p.SoDono || p.VenceEm != "" {
		t.Fatalf("árvore, decidida pelo prazo: %+v", p)
	}
	c.passar(5 * time.Second)
	c.dono("vi")
	if txt, _ := chamar(t, c.s, "c-status", nil); strings.Contains(txt, "decidida pelo prazo") {
		t.Fatal(txt)
	}
	if p := arvore(); p.Por != "prazo" || p.NaoVista {
		t.Fatalf("árvore, depois de o dono falar: %+v", p)
	}
}

func TestPerguntaDonoRespondeAntes(t *testing.T) {
	c := novaCenaPergunta(t)
	c.uma("P1: vence")
	c.passar(30 * time.Second)
	c.responder("p1", "verde", "P1: resposta do dono gravada.")
	c.passar(50 * time.Second)
	c.quer(1, "dono")
	if ms := c.pendentes(); len(ms) != 0 {
		t.Fatalf("aviso: %+v", ms)
	}
	plTem(t, c.missaoMD(), "**verde** (você; recomendado era azul)")
	c.responder("P1", "azul", `Antes valia "verde" (a resposta anterior dele)`)
	recusa(t, c.s, "c-ask", map[string]any{"respostas": []any{map[string]any{"codigo": "P1", "segurar": true}}}, "P1 já foi respondida pelo dono (azul)")
}

func TestPerguntaRespostaDepoisDoPrazo(t *testing.T) {
	c := novaCenaPergunta(t)
	for range 3 {
		c.uma("vence")
	}
	c.passar(60 * time.Second)
	if ms := c.pendentes(); len(ms) != 3 {
		t.Fatalf("avisos: %+v", ms)
	}
	// o aviso que ele não leu sairia dizendo o contrário da resposta
	txt := c.responder("P1", "verde", `P1: o dono mudou a decisão. Antes valia "azul" (decidido pelo prazo): ajuste o que já foi feito com isso.`)
	if strings.Contains(txt, "P1 venceu") || !strings.Contains(txt, "P2 venceu") || !strings.Contains(txt, "P3 venceu") {
		t.Fatal(txt)
	}
	c.quer(1, "dono")
	c.responder("P2", "Azul", "P2: o dono confirmou o que já valia.")
	c.ask(map[string]any{"respostas": []any{map[string]any{"codigo": "P3", "segurar": true}}}, `O prazo tinha decidido "azul": pare e ajuste`)
	c.quer(3, "parada")
	plTem(t, c.missaoMD(), "**verde** (você, depois do prazo, que tinha decidido azul)", "**Azul** (você, depois do prazo", "em aberto; recomendado: azul; você pediu para esperar")
}

func TestPerguntaNuncaVence(t *testing.T) {
	c := novaCenaPergunta(t)
	txt := c.ask(map[string]any{"perguntas": []any{
		map[string]any{"pergunta": "Qual cor?", "recomendada": "azul", "so_dono": true},
		map[string]any{"pergunta": "Qual cor?"},
		map[string]any{"pergunta": "Qual cor?", "recomendada": "azul"},
		map[string]any{"pergunta": "Tirar a tela?", "opcoes": []string{"não", "Apagar os dados dela"}, "recomendada": "não"},
	}}, "P1: não vence, só o dono decide.\nP2: não vence, sem recomendada.\nP3: vence em 1 min")
	plTem(t, txt, `P4: não vence, só o dono decide. O compasso marcou so_dono: parece falar de apagar dado ("apagar").`)
	c.ask(map[string]any{"respostas": []any{map[string]any{"codigo": "P3", "segurar": true}}}, "P3: segurada, espera o dono sem prazo.")
	for range 5 {
		c.passar(50 * time.Second)
	}
	for i := range 4 {
		c.quer(i+1, "parada")
	}
	deve(t, c.s, "c-status", nil, "pergunta aberta P3 (não vence, o dono pediu para esperar)")
	plTem(t, c.missaoMD(), "Tirar a tela? — em aberto; recomendado: não; só você decide")
}

func TestPerguntaOpcaoDesligadaEMudada(t *testing.T) {
	c := novaCenaPergunta(t)
	c.uma("vence em 1 min")
	c.passar(50 * time.Second)
	c.config(`{"pergunta_prazo_ligado":false}`)
	c.quer(1, "parada")
	c.uma("P2: sem prazo correndo agora.")
	c.passar(50 * time.Second)
	c.config(`{"pergunta_prazo_ligado":true}`)
	c.passar(50 * time.Second)
	c.quer(1, "aberta") // recomeçou do zero

	// mais curto que o que já passou: também não vence na hora
	c.config(`{"pergunta_prazo_s":10}`)
	c.passar(5 * time.Second)
	c.quer(1, "aberta")
	c.config(`{"fila_ligada":false}`) // outra opção não recomeça a contagem
	c.passar(5 * time.Second)
	c.quer(1, "prazo")
	c.quer(2, "prazo")
}

func TestPerguntaDonoNaConversa(t *testing.T) {
	c := novaCenaPergunta(t)
	c.uma("vence")
	c.passar(50 * time.Second)
	c.dono("deixa eu ver")
	c.quer(1, "parada")
	c.uma("P2: vence") // aberta no turno em que responde ao dono: ele ainda não a viu
	for range 3 {
		c.passar(50 * time.Second)
	}
	c.quer(1, "parada") // o turno que responde ao dono não acabou
	c.quer(2, "prazo")
	c.sinal("Stop", nil)
	c.passar(time.Second)
	c.quer(1, "aberta")
	c.passar(50 * time.Second)
	c.quer(1, "aberta")

	// o que não é fala do dono não segura
	for _, x := range []string{"Voce e o O1 da missao M1. Esta conversa foi reaberta. Chame c-status.", "<task-notification>\n<task-id>x</task-id>",
		"Aviso do compasso (não é erro):\n⚠ P9 venceu"} {
		c.dono(x)
		c.sinal("Stop", nil)
	}
	c.passar(10 * time.Second)
	c.quer(1, "prazo")
}

func TestPerguntaDonoEscrevendo(t *testing.T) {
	c := novaCenaPergunta(t)
	c.uma("vence")
	quem := map[string]any{"ws": c.r.WS, "agente": c.r.Agente}
	for range 4 {
		c.passar(50 * time.Second)
		if cod, corpo := c.post("/api/orquestrador/escrevendo", quem); cod != 200 {
			t.Fatal(cod, corpo)
		}
	}
	c.quer(1, "aberta")
	c.passar(60 * time.Second)
	c.quer(1, "prazo")
	quem["agente"] = 99
	if cod, corpo := c.post("/api/orquestrador/escrevendo", quem); cod != http.StatusNotFound {
		t.Fatal(cod, corpo)
	}
}

func TestPerguntaTempoParado(t *testing.T) {
	c := novaCenaPergunta(t)
	c.uma("vence")

	// parado pelo limite da conta
	v := c.bancada.n.abertura(c.reg(c.r.WS), c.r.Agente)
	limite := func(s string) {
		c.bancada.n.trava.Lock()
		defer c.bancada.n.trava.Unlock()
		v.lim.situacao = s
	}
	limite(limiteEsperando)
	c.passar(50 * time.Second)
	c.quer(1, "parada")
	c.passar(50 * time.Second)
	limite("")
	c.passar(time.Second)
	c.quer(1, "aberta")

	// o computador dormiu, ou acertaram o relógio
	c.passar(8 * time.Hour)
	c.quer(1, "aberta")
	c.passar(-2 * time.Hour)
	c.passar(50 * time.Second)
	c.quer(1, "aberta")

	// o servidor reiniciou com o orquestrador vivo
	velha := c.bancada
	velha.parar()
	c.mu.Lock()
	c.hora = c.hora.Add(30 * time.Second) // o prazo passou, e o buraco é curto
	c.mu.Unlock()
	c.ligar(t, velha.n.Casa, c.projeto)
	c.ligarRelogio()
	regOk(c.bancada.n.espaco(c.projeto))(t)
	c.bancada.n.conferirPerguntas()
	c.quer(1, "aberta")
	c.passar(50 * time.Second)
	c.quer(1, "aberta")

	// orquestrador fechado
	velha.matar(c.r.Agente)
	c.espera(c.r.WS, c.r.Agente, "encerrado")
	c.passar(50 * time.Second)
	c.quer(1, "parada")
}

func TestPerguntaEntradaInvalida(t *testing.T) {
	c := novaCenaPergunta(t)
	uma := func(p map[string]any) map[string]any { return map[string]any{"perguntas": []any{p}} }
	resp := func(p map[string]any) map[string]any { return map[string]any{"respostas": []any{p}} }
	for _, x := range []struct {
		args   map[string]any
		contem string
	}{
		{map[string]any{}, "nada a registrar"},
		{uma(map[string]any{"pergunta": " "}), "perguntas[0] sem texto"},
		{uma(map[string]any{"pergunta": strings.Repeat("a", maxTextoPergunta+1)}), "use até 2000"},
		{uma(map[string]any{"pergunta": "Qual?", "etapa": "F1.1"}), "ainda não tem frente"},
		{resp(map[string]any{"codigo": "A1", "resposta": "x"}), `código "A1"`},
		{resp(map[string]any{"codigo": "P9", "resposta": "x"}), "a M1 não tem a pergunta P9"},
		{resp(map[string]any{"codigo": "P9"}), "passe resposta ou segurar"},
		{resp(map[string]any{"codigo": "P9", "resposta": "x", "segurar": true}), "um dos dois"},
		// a resposta errada não deixa a pergunta boa pela metade
		{map[string]any{"perguntas": []any{map[string]any{"pergunta": "Qual?"}}, "respostas": []any{map[string]any{"codigo": "P9", "resposta": "x"}}}, "não tem a pergunta P9"},
	} {
		recusa(t, c.s, "c-ask", x.args, x.contem)
	}
	if ps := regOk(c.reg(c.r.WS).reg.Perguntas(1, false))(t); len(ps) != 0 {
		t.Fatalf("gravou: %+v", ps)
	}
	deve(t, c.s, "c-plan", map[string]any{"nome": "Tela", "etapas": []any{map[string]any{"nome": "Cor"}}}, "F1 criada")
	c.ask(uma(map[string]any{"pergunta": "Qual cor?", "etapa": "F1.1"}), "P1: não vence")
	deve(t, c.s, "c-status", map[string]any{"frente": "F1"}, "P1 (F1.1) Qual cor? — em aberto")
}

func TestPerguntaSoDoOrquestrador(t *testing.T) {
	c := novaCenaPergunta(t)
	c.semFila()
	id := c.delegar(c.s, "Contar linhas")
	a := c.ate(c.r.WS, id, "vivo")
	recusa(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-ask", map[string]any{"perguntas": []any{map[string]any{"pergunta": "x"}}}, "ferramenta de orquestrador")
}

func TestAssuntoDoDono(t *testing.T) {
	for assunto, textos := range map[string][]string{
		"dinheiro":                     {"Pago o plano maior?", "Quanto pode GASTAR?", "Compro o domínio?", "Fica R$ 30 por mês, sigo?", "Qual o preço?"},
		"publicar ou enviar para fora": {"Publico a versão nova?", "Envio o relatório para a equipe?", "Mando por e-mail?", "Faço o push?", "Coloco em produção?"},
		"apagar dado":                  {"Apago os antigos?", "Posso excluir a pasta?", "Removo as cópias?", "Limpar o histórico?", "Sobrescrevo o arquivo?"},
		"banco em uso":                 {"Rodo a migração agora?", "Mexo no banco?", "Atualizo a base de dados?"},
		"regra de negócio":             {"Qual regra vale para o atraso?", "Como é o cálculo do total?", "O contrato permite?"},
		"senha ou acesso":              {"Troco a senha?", "Dou acesso a todos?", "Crio um token novo?", "Que permissão ele tem?"},
		"": {"Qual cor uso no cartão?", "Botão à esquerda ou à direita?", "Abro numa página nova ou na mesma?", "Mostro 10 ou 20 por vez?",
			"Tema claro ou escuro?", "O nome fica Início ou Painel?", "Comprimento máximo de 80 letras?", "Uso o ícone exclusivo da tela?", "Começo pela lateral ou pelo topo?"},
	} {
		for _, x := range textos {
			if tem, palavra := assuntoDoDono(x); tem != assunto {
				t.Errorf("%q: %q (%q), quero %q", x, tem, palavra, assunto)
			}
		}
	}
}

// A descrição entra no contexto de toda sessão do orquestrador.
func TestPerguntaDescricaoCurta(t *testing.T) {
	c := novaCenaPergunta(t)
	ts := regOk(c.s.ListTools(t.Context(), nil))(t).Tools
	i := slices.IndexFunc(ts, func(x *mcp.Tool) bool { return x.Name == "c-ask" })
	b := regOk(json.Marshal(ts[i]))(t)
	t.Logf("c-ask: %d letras de descrição, %d com o esquema", len([]rune(ts[i].Description)), len([]rune(string(b))))
	if len(b) > 1400 {
		t.Errorf("c-ask com %d bytes: %s", len(b), b)
	}
}
