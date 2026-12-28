package main

// Nenhuma abertura cai noutra conta calada: o que a tela recebe quando a conta não serve, o cadastro e o contas.json que se perderam, o
// que veio de outro computador, o login que cobra por uso, e tirar uma conta sem ver todos os projetos.

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func (b *bancada) avulsoNaConta(ia string, telaNova bool) (int, string) {
	b.t.Helper()
	return b.post("/api/ia/"+ia+"/abrir", map[string]any{"projeto": b.projeto, "contas": telaNova})
}

func (b *bancada) pedirOrq(p pedidoOrq) (cod int, r respostaOrq, x string) {
	b.t.Helper()
	p.Projeto, p.Terminal = b.projeto, "app"
	cod, x = b.post("/api/orquestrador", p)
	_ = json.Unmarshal([]byte(x), &r)
	return cod, r, x
}

// Só o 409 impede a tela de abrir o Claude avulso com o padrão, que é a conta do programa (modoAvulso, em app\src\main\config.ts).
func TestContaRecusadaRespondeQueNaoAbre(t *testing.T) {
	for nome, x := range map[string]struct {
		estraga  func(*cenaContas)
		telaNova bool
		quer     string
	}{
		"sem login":    {func(c *cenaContas) { c.sairDoClaude("claude-2-7f3a") }, true, "A conta Pessoal está sem login"},
		"pasta sumida": {func(c *cenaContas) { _ = os.RemoveAll(c.n.pastaDaConta(usoClaude, "claude-2-7f3a")) }, true, "A pasta da conta Pessoal sumiu"},
		"escolha estragada": {func(c *cenaContas) {
			p, _ := json.Marshal(c.projeto)
			escrever(c.t, c.n.arqConfig(), `{"contas":`+duasDeCada+`,"conta_do_projeto":{`+string(p)+`:{"claude":7}}}`)
		}, true, "O compasso não reconhece a conta"},
		// ela desiste em 5 s: nem o login, que aqui não há, é conferido antes
		"tela antiga": {func(c *cenaContas) { c.sairDoClaude("claude-2-7f3a") }, false, "Feche e abra o compasso"},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaContas(t)
			c.projetoUsa("claude-2-7f3a", "")
			x.estraga(c)
			if cod, r := c.avulsoNaConta(usoClaude, x.telaNova); cod != 409 || !strings.Contains(r, x.quer) {
				t.Fatal(cod, r)
			}
		})
	}
}

// O servidor sobe e não lê o cadastro: abrir na do programa, ou gravar por cima, trocaria de conta sem ninguém ver.
func TestCadastroQueNaoSeLe(t *testing.T) {
	const naoLeu = "Não consegui ler em que conta cada projeto abre"
	for nome, estraga := range map[string]func(string) string{
		"cortado no meio":                  func(s string) string { return s[:len(s)-30] },
		"conta_do_projeto não é um mapa":   func(string) string { return `{"fila_ligada":false,"contas":` + duasDeCada + `,"conta_do_projeto":7}` },
		"conta_padrao é um texto":          func(string) string { return `{"fila_ligada":false,"contas":` + duasDeCada + `,"conta_padrao":"x"}` },
		"contas não é um mapa de contas":   func(string) string { return `{"fila_ligada":false,"contas":7}` },
		"varias_contas não é liga/desliga": func(string) string { return `{"fila_ligada":false,"contas":` + duasDeCada + `,"varias_contas":1}` },
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaContas(t)
			c.projetoUsa("claude-2-7f3a", "codex-2-7f3a")
			boa, casa := lerArq(t, c.n.arqConfig()), c.n.Casa
			c.parar()
			escrever(t, c.n.arqConfig(), estraga(boa))
			b := novaBancada(t, casa, c.projeto, nil)
			for range 2 { // a segunda leitura já tem a primeira na memória
				if cod, _, x := b.pedirOrq(pedidoOrq{}); cod != 409 || !strings.Contains(x, naoLeu) || !strings.Contains(x, "config.json") {
					t.Fatal(cod, x)
				}
			}
			for _, ia := range []string{usoClaude, usoCodex} {
				if cod, x := b.avulsoNaConta(ia, true); cod != 409 || !strings.Contains(x, naoLeu) {
					t.Fatal(ia, cod, x)
				}
			}
			b.naoMudaConta("adicionar", map[string]any{"ia": "claude", "nome": "Outra"}, naoLeu)
			if err := b.n.levarContaDoProjeto(c.projeto, t.TempDir(), false); !ehRecusaConta(err) {
				t.Error("a pasta mudaria de lugar e deixaria a escolha para trás:", err)
			}
			// outra opção: no arquivo ilegível nada se grava; no outro, o campo estragado continua lá
			antes := lerArq(t, b.n.arqConfig())
			cod, x := b.mudar(`{"claude_verbose":true}`)
			if depois := lerArq(t, b.n.arqConfig()); json.Valid([]byte(antes)) {
				if cod != 200 || !strings.Contains(depois, "claude_verbose") {
					t.Fatal(cod, x, depois)
				}
			} else if cod != 409 || !strings.Contains(x, naoLeu) || depois != antes {
				t.Fatal(cod, x, depois)
			}
			if cod, _, x := b.pedirOrq(pedidoOrq{}); cod != 409 || !strings.Contains(x, naoLeu) {
				t.Fatal(cod, x)
			}

			escrever(t, b.n.arqConfig(), boa) // consertado, vale na hora
			cod, r, x := b.pedirOrq(pedidoOrq{})
			if quer := b.n.envDaConta(usoClaude, "claude-2-7f3a")[0]; cod != 200 || !slices.Contains(r.Comando.Env, quer) {
				t.Fatal(cod, x)
			}
		})
	}
	t.Run("quem nunca teve outra conta segue abrindo", func(t *testing.T) {
		casa, projeto := t.TempDir(), t.TempDir()
		b := novaBancada(t, casa, projeto, func(n *Nucleo) { escrever(t, filepath.Join(n.dados(casa), "config.json"), `{"fila_li`) })
		if cod, _, x := b.pedirOrq(pedidoOrq{}); cod != 200 {
			t.Fatal(cod, x)
		}
		if cod, x := b.mudar(`{"claude_verbose":true}`); cod != 200 {
			t.Fatal(cod, x)
		}
		b.mudaConta("adicionar", map[string]any{"ia": "claude", "nome": "Outra"})
	})
}

// A pasta do projeto veio de outro computador, com o banco e o contas.json de lá. Aqui há contas com o mesmo número e o mesmo nome.
func TestContaDeOutroComputador(t *testing.T) {
	const fora = "não está no cadastro deste computador"
	aqui := func(t *testing.T, c *cenaContas) *cenaContas {
		casa, projeto := c.n.Casa, c.projeto
		c.parar()
		if err := os.RemoveAll(filepath.Join(casa, ".compasso")); err != nil {
			t.Fatal(err)
		}
		b := &cenaContas{bancada: novaBancada(t, casa, projeto, func(n *Nucleo) { n.Depois = (&relogioFake{}).depois })}
		b.semFila()
		b.config(`{"ajudante_codex":true}`)
		porContas(t, b.n, strings.ReplaceAll(duasDeCada, "7f3a", "b0b0"))
		b.entrarNoClaude("claude-2-b0b0")
		b.noCodex("codex-2-b0b0", contaDoChatGPT)
		b.evento = b.app()
		return b
	}
	t.Run("a conversa do orquestrador", func(t *testing.T) {
		c := novaCenaContas(t)
		c.projetoUsa("claude-2-7f3a", "")
		c.abrirOrq(pedidoOrq{})
		c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
		c.encerrar(c.r.WS, c.r.Agente)
		if cod, _, x := aqui(t, c).pedirOrq(pedidoOrq{}); cod != 409 || !strings.Contains(x, fora) {
			t.Fatal(cod, x)
		}
	})
	t.Run("a conta do Codex no contas.json", func(t *testing.T) {
		c := novaCenaContas(t)
		c.projetoUsa("", "codex-2-7f3a")
		c.abrirOrq(pedidoOrq{})
		c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
		c.encerrar(c.r.WS, c.r.Agente)
		b := aqui(t, c)
		b.abrirOrq(pedidoOrq{})
		id := strings.Fields(deve(t, b.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
		recusa(t, b.orqS, "c-delegate", pedidoDe(usoCodex, id), fora)
	})
	t.Run("o ajudante que estava na fila", func(t *testing.T) {
		c := novaCenaContas(t)
		c.projetoUsa("claude-2-7f3a", "")
		c.abrirOrq(pedidoOrq{})
		e := c.reg(c.r.WS)
		deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "Contar"}, "id: ")
		aj := regOk(e.reg.Delegar(regOk(e.reg.Tasks(1))(t)[0].ID, c.r.Agente,
			RegNovoAgente{Slug: "x", Terminal: "app", CLI: "claude", Modelo: "haiku", Effort: "low", Conta: "claude-2-7f3a"}))(t)
		regOk(e.reg.EntrarNaFila(aj.ID))(t)
		regOk(e.reg.db.Exec("UPDATE agente SET estado = 'abrindo' WHERE id = ?", c.r.Agente))(t) // banco preparado: abre a fila sozinho
		b := aqui(t, c)
		if cod, x := b.post("/api/projeto/abrir", map[string]any{"caminho": c.projeto, "gravar": true}); cod != 200 {
			t.Fatal(cod, x)
		}
		b.n.conferirFila()
		b.n.fila.Wait()
		if a := regOk(regOk(b.n.espaco(c.projeto))(t).reg.Agente(aj.ID))(t); a.Estado != estadoFalhou || a.Conta != "claude-2-7f3a" {
			t.Fatalf("%+v", a)
		}
	})
}

// O login por chave ou pelo Console cobra por uso, e a recusa diz isso.
func TestSoLoginDaAssinatura(t *testing.T) {
	const cobra = "está com um login que cobra por uso, e não com o da assinatura"
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "codex-2-7f3a")
	c.abrirOrq(pedidoOrq{})
	id := strings.Fields(deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
	login := func(resposta string) {
		escrever(t, filepath.Join(c.n.pastaDaConta(usoClaude, "claude-2-7f3a"), arqEntrou), resposta)
		c.n.logins.Clear()
	}
	for _, resposta := range []string{`{"loggedIn":true,"authMethod":"console"}`, `{"loggedIn":true,"authMethod":"api_key"}`, `{"loggedIn":true}`} {
		login(resposta)
		if cod, x := c.avulsoNaConta(usoClaude, true); cod != 409 || !strings.Contains(x, "A conta Pessoal "+cobra) {
			t.Fatal(resposta, cod, x)
		}
		if cod, _, x := c.pedirOrq(pedidoOrq{Missao: "Outra"}); cod != 409 || !strings.Contains(x, cobra) {
			t.Fatal(resposta, cod, x)
		}
		recusa(t, c.orqS, "c-delegate", pedidoDe(usoClaude, id), cobra)
	}
	login(`{"loggedIn":true,"authMethod":"api_key","storedClaudeAiLogin":true}`) // a chave fica de fora, e o da assinatura vale
	if cod, x := c.avulsoNaConta(usoClaude, true); cod != 200 {
		t.Fatal(cod, x)
	}
	login(`{}`)
	if cod, x := c.avulsoNaConta(usoClaude, true); cod != 409 || !strings.Contains(x, "não entende") || strings.Contains(x, "sozinho") {
		t.Fatal(cod, x)
	}

	c.noCodex("codex-2-7f3a", `{"account":{"type":"apiKey"}}`)
	if cod, x := c.avulsoNaConta(usoCodex, true); cod != 409 || !strings.Contains(x, "A conta Trabalho "+cobra) {
		t.Fatal(cod, x)
	}
	recusa(t, c.orqS, "c-delegate", pedidoDe(usoCodex, id), "A conta Trabalho "+cobra)
	c.semVazar()
}

func TestSemSaberDoLogin(t *testing.T) {
	for err, quer := range map[error]string{errSemPrograma: "não achei o Codex", errFormato: "não entende", context.DeadlineExceeded: "demorou demais",
		errSemConsulta: "demorou demais", errors.New("não abriu: x"): "o Codex não abriu: x"} {
		if s := semSaberDoLogin("Codex", err); !strings.Contains(s, quer) || strings.Contains(s, "sozinho") || strings.HasSuffix(s, ".") {
			t.Errorf("%v: %q", err, s)
		}
	}
}

func TestContasDaMissaoPerdidas(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("", "codex-2-7f3a")
	c.abrirOrq(pedidoOrq{})
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	arq := filepath.Join(c.r.Dir, arqContas)
	boa := lerArq(t, arq)
	id := strings.Fields(deve(t, c.orqS, "c-prepare-task", map[string]any{"pedido": "x"}, "id: "))[1]
	for _, estraga := range []func(){func() { _ = os.Remove(arq) }, func() { escrever(t, arq, `{`) }} {
		estraga()
		recusa(t, c.orqS, "c-delegate", pedidoDe(usoCodex, id), "fechar o orquestrador e abrir de novo")
		c.encerrar(c.r.WS, c.r.Agente) // o que a recusa manda fazer resolve
		c.abrirOrq(pedidoOrq{})
		if !slices.Contains(c.r.Comando.Args, "--resume") || lerArq(t, arq) != boa {
			t.Fatal(c.r.Comando.Args, lerArq(t, arq))
		}
	}
	if _, aj, _, _ := c.delegar(usoCodex); aj.Conta != "codex-2-7f3a" {
		t.Fatal(aj.Conta)
	}

	// a missão de antes de haver contas não tem o arquivo nem o registro delas: segue nas dos programas, também depois de retomada
	regOk(c.reg(c.r.WS).reg.db.Exec("UPDATE agente SET escolha = NULL WHERE id = ?", c.r.Agente))(t)
	for range 2 {
		_ = os.Remove(arq)
		if _, aj, _, _ := c.delegar(usoCodex); aj.Conta != "" {
			t.Fatal(aj.Conta)
		}
		c.encerrar(c.r.WS, c.r.Agente)
		c.abrirOrq(pedidoOrq{})
	}
}

// Um projeto que não responde não para o servidor, e a conta não sai sem se saber se há alguém nela.
func TestTirarComBancoPreso(t *testing.T) {
	c := novaCenaContas(t)
	c.abrirOrq(pedidoOrq{})
	preso := regOk(c.reg(c.r.WS).reg.db.Conn(t.Context()))(t) // a única conexão: quem quer ler espera
	type resposta struct {
		cod int
		x   string
	}
	pedir := func(f func() (int, string)) chan resposta {
		r := make(chan resposta, 1)
		go func() { cod, x := f(); r <- resposta{cod, x} }()
		return r
	}
	tirar := pedir(func() (int, string) { return c.conta("tirar", map[string]any{"conta": "claude-2-7f3a"}) })
	c.rel.armou(t, c.n.PrazoDono)
	select {
	case <-pedir(func() (int, string) { return 200, c.lerDe("/api/config") }):
	case <-time.After(paciencia):
		_ = preso.Close()
		t.Fatal("o servidor parou com o banco de um projeto preso")
	}
	// quem abre no meio é recusado, e o segundo pedido de tirar também
	if err := c.n.contaPronta(usoClaude, "claude-2-7f3a", ""); err == nil || !strings.Contains(textoRecusa(err), "A conta Pessoal está sendo tirada agora") {
		t.Error(err)
	}
	if _, err := c.n.envParaAbrir(usoClaude, RegAgente{Papel: "ajudante", Num: 1, Conta: "claude-2-7f3a"}); !ehRecusaConta(err) {
		t.Error(err)
	}
	c.naoMudaConta("tirar", map[string]any{"conta": "claude-2-7f3a"}, "já está sendo tirada")
	c.rel.soltar(func(d time.Duration) bool { return d == c.n.PrazoDono })
	if r := <-tirar; r.cod != 409 || !strings.Contains(r.x, "não consegui ver se há terminal aberto nesta conta em: "+filepath.Base(c.projeto)) {
		t.Fatal(r)
	}
	if err := preso.Close(); err != nil {
		t.Fatal(err)
	}
	if err := c.n.contaPronta(usoClaude, "claude-2-7f3a", ""); err != nil {
		t.Fatal("recusada, a conta continua servindo:", err)
	}
	if v := c.mudaConta("tirar", map[string]any{"conta": "claude-2-7f3a"}); !v.Contas[usoClaude][0].Tirada {
		t.Fatalf("%+v", v.Contas)
	}
}

// O projeto que o servidor não carregou (pasta fora do ar quando ele subiu, ou sem uso há 30 dias) pode ter terminal de pé.
func TestTirarComProjetoNaoCarregado(t *testing.T) {
	c := novaCenaContas(t)
	c.projetoUsa("claude-2-7f3a", "")
	c.abrirOrq(pedidoOrq{})
	c.sessao(c.r.WS, c.r.Agente, "orq-1", "startup")
	casa, projeto, nome := c.n.Casa, c.projeto, filepath.Base(c.projeto)
	c.parar()
	motivo := pastaForaDoAr
	b := novaBancada(t, casa, projeto, func(n *Nucleo) {
		n.VerPasta, n.Depois = func(string) string { return motivo }, (&relogioFake{}).depois
	})
	tirar := map[string]any{"conta": "claude-2-7f3a"}
	b.naoMudaConta("tirar", tirar, "não consegui ver se há terminal aberto nesta conta em: "+nome)
	motivo = "" // voltou, e ainda não foi carregado
	b.naoMudaConta("tirar", tirar, "Feche antes: O1 da M1 ("+nome+")")
	c.matar(c.r.Agente) // o registro ainda o diz vivo
	_ = c.proc[c.r.Agente].Wait()
	if v := b.mudaConta("tirar", tirar); !v.Contas[usoClaude][0].Tirada || b.n.aberto(c.r.WS) != nil {
		t.Fatalf("%+v", v.Contas)
	}
	b.mudaConta("voltar", tirar)
	motivo = pastaSumiu // apagada: não há a quem perguntar
	b.mudaConta("tirar", tirar)
}
