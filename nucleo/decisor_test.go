package main

// O decisor ao delegar, contra um serviço de mentira nesta máquina: a escolha, cada falha, a troca de serviço, o pedido do
// dono, o que sai do computador e a chave, que não pode aparecer em lugar nenhum.

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const chaveFalsa = "sk-de-mentira-0123456789"

const taskTeste = `# Task 001-fazer-algo — Peça da loja

## Objetivo
Criar a peça que soma as vendas.

## Contexto
O cliente Fulano pediu; print em C:\prints\segredo.png.

## Escopo
- Fazer: somar em C:\Clientes\Fulano\soma.go e em ` + "`C:\\Clientes\\Beltrano da Silva\\total.go`" + `.
- NÃO fazer: mexer na folha de pagamento.

## Onde mexer
C:\Clientes\Fulano\soma.go

## Critérios de pronto
- a soma bate
`

func respostaBoa(linha string, certeza, serve float64) string {
	outra := map[string]string{"Construir": "Procurar", "Procurar": "Construir"}[linha]
	return fmt.Sprintf(`{"model":"x","answers":{"linha":{"type":"choice","choice":%q,"confidence":0.5,"probabilities":{%q:%g,%q:%g}},"serve":{"type":"noul","noul":%g}},"usage":{}}`,
		linha, linha, certeza, outra, 1-certeza, serve)
}

type pedidoJev struct {
	Servico, Metodo, Chave string
	Corpo                  string
}

// jevFalso atende pelos dois serviços. responde diz o código e o corpo de cada pergunta; n conta as daquele serviço.
type jevFalso struct {
	mu       sync.Mutex
	pedidos  []pedidoJev
	responde func(w http.ResponseWriter, r *http.Request, servico string, n int)
}

func (j *jevFalso) recebidos() []pedidoJev {
	j.mu.Lock()
	defer j.mu.Unlock()
	return slices.Clone(j.pedidos)
}

func (j *jevFalso) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	servico := strings.Split(r.URL.Path, "/")[1]
	corpo, _ := io.ReadAll(r.Body)
	j.mu.Lock()
	j.pedidos = append(j.pedidos, pedidoJev{servico, r.Method + " " + r.URL.Path, r.Header.Get("Authorization"), string(corpo)})
	n := 0
	for _, p := range j.pedidos {
		if p.Servico == servico {
			n++
		}
	}
	responde := j.responde
	j.mu.Unlock()
	responde(w, r, servico, n)
}

func sempre(cod int, corpo string) func(http.ResponseWriter, *http.Request, string, int) {
	return func(w http.ResponseWriter, _ *http.Request, _ string, _ int) {
		w.WriteHeader(cod)
		_, _ = io.WriteString(w, corpo)
	}
}

type cenaDecisor struct {
	cenaTabela
	jev *jevFalso
}

// novaCenaDecisor liga o decisor, com a chave dos serviços pedidos; o primeiro é o preferido.
func novaCenaDecisor(t *testing.T, tab Tabela, servicos ...string) cenaDecisor {
	t.Helper()
	c := cenaDecisor{novaCenaTabela(t, tab), &jevFalso{responde: sempre(200, respostaBoa("Construir", 0.92, 0.97))}}
	srv := httptest.NewServer(c.jev)
	t.Cleanup(srv.Close)
	c.n.decisor.prazo, c.n.decisor.pausa = paciencia, 0
	for i := range c.n.decisor.servicos {
		s := &c.n.decisor.servicos[i]
		s.perguntar, s.testar = srv.URL+"/"+s.id+"/perguntar", srv.URL+"/"+s.id+"/testar"
	}
	c.config(map[string]any{"decisor_ligado": true})
	for i, s := range servicos {
		if i == 0 {
			c.config(map[string]any{"decisor_servico": s})
		}
		if cod, corpo := c.post("/api/decisor/chave", map[string]any{"servico": s, "chave": chaveFalsa}); cod != 200 {
			t.Fatal(cod, corpo)
		}
	}
	return c
}

func (c cenaDecisor) config(m map[string]any) {
	c.t.Helper()
	if cod, corpo := c.post("/api/config", m); cod != 200 {
		c.t.Fatal(cod, corpo)
	}
}

func (c cenaDecisor) comTask(extras map[string]any) map[string]any {
	c.t.Helper()
	args := c.pedir(map[string]any{"task": taskTeste})
	for k, v := range extras {
		args[k] = v
	}
	return args
}

// abre delega e devolve o recibo e a escolha guardada.
func (c cenaDecisor) abre(extras map[string]any) (string, RegAgente, escolhaGuardada) {
	c.t.Helper()
	recibo, a := c.delegar(extras)
	g, _ := c.guardada(a)
	return recibo, a, g
}

// falha delega, confere que ninguém abriu e devolve o texto.
func (c cenaDecisor) falha(args map[string]any) string {
	c.t.Helper()
	antes := regOk(c.reg(c.r.WS).reg.Agentes(0))(c.t)
	txt := deve(c.t, c.orq, "c-delegate", args, "Nenhum ajudante abriu para ")
	if as := regOk(c.reg(c.r.WS).reg.Agentes(0))(c.t); len(as) != len(antes) {
		c.t.Fatal("abriu ajudante:", txt)
	}
	for _, quer := range []string{"agora quem escolhe é você", "\n- Construir: peça nova com regras próprias | Não é: troca já descrita\n- Procurar\n"} {
		if !strings.Contains(txt, quer) {
			c.t.Fatalf("falta %q em %s", quer, txt)
		}
	}
	return txt
}

func (c cenaDecisor) donoEscreveu(textos ...string) {
	c.t.Helper()
	var linhas []string
	for _, x := range textos {
		b, _ := json.Marshal(map[string]any{"type": "user", "promptSource": "typed", "timestamp": agora(), "message": map[string]any{"role": "user", "content": x}})
		linhas = append(linhas, string(b))
	}
	b, _ := json.Marshal(map[string]any{"type": "assistant", "timestamp": agora(), "message": map[string]any{"content": []any{map[string]any{"type": "text", "text": "eu acho que vou usar o opus nessa"}}}})
	escrever(c.t, filepath.Join(c.n.Casa, ".claude", "projects", "p", "s-1.jsonl"), strings.Join(append(linhas, string(b), ""), "\n"))
	c.sessao(c.r.WS, c.r.Agente, "s-1", "startup")
}

func TestDecisorEscolhe(t *testing.T) {
	for _, s := range []struct{ id, nome, modelo string }{{"typesafe", "TypeSafe", "jev-1.16.0"}, {"openrouter", "OpenRouter", "typesafe/jev-1.16"}} {
		t.Run(s.id, func(t *testing.T) {
			c := novaCenaDecisor(t, linhasTeste(), s.id)
			txt := deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "x"}, "c-delegate(id, task; etapa, se for de uma frente)")
			if !strings.Contains(txt, "quem escolhe é o decisor") || strings.Contains(txt, "- Construir") {
				t.Fatal(txt)
			}
			recibo, a, g := c.abre(map[string]any{"task": taskTeste})
			if quer := "Linha: Construir, 92% de certeza (decisor, " + s.nome + ", 1ª tentativa). Segunda: Procurar, 8%. Skills: pintar."; !strings.HasPrefix(recibo, quer) ||
				a.Modelo != "sonnet" || a.Effort != "high" {
				t.Fatalf("%q %+v", recibo, a)
			}
			if d := g.Decisor; g.Quem != "decisor" || g.Linha != "construir" || d == nil || d.Linha != "Construir" || d.Certeza != 0.92 || d.Segunda != "Procurar" ||
				d.Servico != s.nome || len(d.Tentativas) != 1 {
				t.Fatalf("%+v %+v", g, g.Decisor)
			}
			ags := c.arvore(c.r.WS).Missoes[0].Agentes
			if i := slices.IndexFunc(ags, func(x arvoreAgente) bool { return x.ID == a.ID }); ags[i].Escolha != "Linha: Construir, 92% (Jev). Segunda: Procurar, 8%" {
				t.Fatalf("na árvore: %q", ags[i].Escolha)
			}
			ps := c.jev.recebidos()
			if len(ps) != 1 || ps[0].Servico != s.id || ps[0].Chave != "Bearer "+chaveFalsa {
				t.Fatalf("%+v", ps)
			}
			var corpo struct {
				Model     string
				Provider  map[string]bool
				State     struct{ Task trechoTask }
				Questions map[string]struct {
					Type     string
					Criteria map[string]any
				}
			}
			if err := json.Unmarshal([]byte(ps[0].Corpo), &corpo); err != nil || corpo.Model != s.modelo || corpo.Provider["zdr"] != (s.id == "openrouter") ||
				corpo.Questions["linha"].Type != "choice" || len(corpo.Questions["linha"].Criteria) != 2 || corpo.Questions["serve"].Type != "noul" {
				t.Fatal(err, ps[0].Corpo)
			}
			if tr := corpo.State.Task; tr.Titulo != "Peça da loja" || tr.Objetivo != "Criar a peça que soma as vendas." ||
				tr.Fazer != "somar em soma.go e em total.go." || !slices.Equal(tr.Arquivos, []string{"soma.go"}) {
				t.Fatalf("%+v", tr)
			}
			for _, fora := range []string{"Fulano", "Beltrano", "Silva", "segredo.png", "folha de pagamento", "bate", "C:", c.projeto, "001-"} {
				if strings.Contains(ps[0].Corpo, fora) {
					t.Errorf("saiu %q: %s", fora, ps[0].Corpo)
				}
			}
			for _, l := range regOk(lerLog(c.projeto, "", false, 0))(t) {
				if strings.Contains(l, "soma as vendas") {
					t.Error("o texto enviado foi para o log:", l)
				}
			}
		})
	}
}

// Cada tipo de falha, nos dois serviços: quantas perguntas saem, o que o orquestrador lê, e que só então a linha dele vale.
func TestDecisorFalha(t *testing.T) {
	casos := []struct {
		nome     string
		responde func(http.ResponseWriter, *http.Request, string, int)
		prazo    time.Duration
		vezes    int
		diz      string
	}{
		{"dúvida", sempre(200, respostaBoa("Construir", 0.69999, 0.9)), 0, 1, "ficou em dúvida: Construir, 69%, ou Procurar, 30%; as que faltavam (2) contaram como falha, porque repetir igual não mudaria a resposta"},
		{"nenhuma serve", sempre(200, respostaBoa("Construir", 0.99, 0.02)), 0, 1, "nenhuma linha serve com certeza (2% de que alguma serve)"},
		{"erro do serviço", sempre(500, "x"), 0, 3, "o serviço está com problema (código 500)"},
		{"pedidos demais", sempre(429, "x"), 0, 3, "pedidos demais neste momento"},
		{"chave recusada", sempre(401, "x"), 0, 1, "a chave foi recusada; as que faltavam (2) contaram como falha"},
		{"sem crédito", sempre(402, "x"), 0, 1, "a conta está sem crédito"},
		{"pedido recusado", sempre(422, chaveFalsa), 0, 1, "o serviço não aceitou o pedido (código 422)"},
		{"não se entende", sempre(200, "<html>"), 0, 3, "a resposta não deu para entender"},
		{"enorme", sempre(200, `{"answers":"`+strings.Repeat("a", decisorMaxResposta)+`"}`), 0, 3, "a resposta não deu para entender"},
		{"demora", func(_ http.ResponseWriter, r *http.Request, _ string, _ int) { <-r.Context().Done() }, 20 * time.Millisecond, 3, "não respondeu em 0,02 s"},
		{"cai no meio", func(w http.ResponseWriter, _ *http.Request, _ string, _ int) {
			w.Header().Set("Content-Length", "999")
			_, _ = io.WriteString(w, "{")
		}, 0, 3, "a conexão caiu no meio da resposta"},
		{"manda para outro lugar", func(w http.ResponseWriter, r *http.Request, _ string, _ int) {
			http.Redirect(w, r, "/outro/lugar", http.StatusTemporaryRedirect)
		}, 0, 1, "o serviço não aceitou o pedido (código 307)"},
	}
	for i, s := range []string{"typesafe", "openrouter"} {
		c := novaCenaDecisor(t, linhasTeste(), s)
		for _, caso := range casos {
			t.Run(s+"/"+caso.nome, func(t *testing.T) {
				c.jev.mu.Lock()
				c.jev.pedidos, c.jev.responde = nil, caso.responde
				c.jev.mu.Unlock()
				if c.n.decisor.prazo = paciencia; caso.prazo > 0 {
					c.n.decisor.prazo = caso.prazo
				}
				args := c.comTask(map[string]any{"linha": "Procurar"}) // antes de o decisor falhar, não vale
				txt := c.falha(args)
				ps := c.jev.recebidos()
				if len(ps) != caso.vezes || !strings.Contains(txt, []string{"TypeSafe", "OpenRouter"}[i]+": "+caso.diz) || strings.Contains(txt, chaveFalsa) {
					t.Fatalf("%d perguntas: %s", len(ps), txt)
				}
				// agora vale, sem perguntar de novo
				deve(t, c.orq, "c-delegate", args, "Linha: Procurar (escolha sua: o decisor falhou nesta task).")
				a := c.ate(c.r.WS, args["id"].(string), "vivo")
				if g, _ := c.guardada(a); a.Modelo != "haiku" || g.Quem != "orquestrador" || g.Decisor == nil || len(g.Decisor.Tentativas) != caso.vezes || len(c.jev.recebidos()) != len(ps) {
					t.Fatalf("%+v %+v", a, g)
				}
			})
		}
	}
}

// Sem conexão: o endereço não atende.
func TestDecisorSemConexao(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	morto := httptest.NewServer(nil)
	morto.Close()
	c.n.decisor.servicos[0].perguntar = morto.URL
	if txt := c.falha(c.comTask(nil)); !strings.Contains(txt, "3ª, TypeSafe: sem conexão com o serviço") {
		t.Fatal(txt)
	}
}

func TestDecisorTrocaDeServico(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "openrouter", "typesafe")
	quando := func(f func(servico string, n int) (int, string)) {
		c.jev.mu.Lock()
		defer c.jev.mu.Unlock()
		c.jev.pedidos = nil
		c.jev.responde = func(w http.ResponseWriter, r *http.Request, s string, n int) {
			cod, corpo := f(s, n)
			sempre(cod, corpo)(w, r, s, n)
		}
	}
	quem := func() (s []string) {
		for _, p := range c.jev.recebidos() {
			s = append(s, p.Servico)
		}
		return s
	}
	boa := respostaBoa("Procurar", 0.8, 0.7)
	for _, caso := range []struct {
		nome   string
		f      func(string, int) (int, string)
		quem   []string
		recibo string
	}{
		{"a segunda acerta", func(s string, _ int) (int, string) {
			if s == "openrouter" {
				return 500, ""
			}
			return 200, boa
		}, []string{"openrouter", "typesafe"}, "(decisor, TypeSafe, 2ª tentativa)"},
		{"a terceira volta ao primeiro", func(s string, n int) (int, string) {
			if s == "typesafe" || n == 1 {
				return 503, ""
			}
			return 200, boa
		}, []string{"openrouter", "typesafe", "openrouter"}, "(decisor, OpenRouter, 3ª tentativa)"},
		{"chave recusada: segue só no outro", func(s string, n int) (int, string) {
			if s == "openrouter" {
				return 401, ""
			} else if n == 1 {
				return 529, ""
			}
			return 200, boa
		}, []string{"openrouter", "typesafe", "typesafe"}, "(decisor, TypeSafe, 3ª tentativa)"},
	} {
		quando(caso.f)
		if recibo, a, _ := c.abre(map[string]any{"task": taskTeste}); !strings.Contains(recibo, caso.recibo) || a.Modelo != "haiku" || !slices.Equal(quem(), caso.quem) {
			t.Fatal(caso.nome, recibo, quem())
		}
	}
	quando(func(string, int) (int, string) { return 401, "" })
	if txt := c.falha(c.comTask(nil)); !slices.Equal(quem(), []string{"openrouter", "typesafe"}) || !strings.Contains(txt, "2ª, TypeSafe: a chave foi recusada; as que faltavam (1) contaram como falha") {
		t.Fatal(txt, quem())
	}
}

func TestLerDecisaoHostil(t *testing.T) {
	linhas := linhasTeste().Linhas
	for _, corpo := range []string{"", "null", "[]", "{}", `{"answers":null}`, `{"answers":{"linha":{"choice":"Construir"},"serve":{"noul":1}}}`,
		`{"answers":{"linha":{"choice":"Apagar tudo","probabilities":{"Apagar tudo":1}},"serve":{"noul":1}}}`,
		`{"answers":{"linha":{"choice":"Construir","probabilities":{"Construir":7}},"serve":{"noul":1}}}`,
		`{"answers":{"linha":{"choice":"Construir","probabilities":{"Construir":0.9,"Procurar":-3}},"serve":{"noul":1}}}`,
		`{"answers":{"linha":{"choice":"Construir","probabilities":{"Construir":0.8,"Procurar":0.9}},"serve":{"noul":1}}}`,
		`{"answers":{"linha":{"choice":"Construir","probabilities":{"Construir":0.9}},"serve":{"noul":9}}}`,
		`{"answers":{"linha":{"choice":"Construir","probabilities":{"Construir":0.9}}}}`,
		`{"answers":{"linha":{"choice":"Construir","probabilities":{"Construir":"0.9"}},"serve":{"noul":1}}}`,
		`{"answers":{"linha":{"type":"refusal"},"serve":{"noul":1}}}`,
		respostaBoa("Construir", 0.9, 1) + "lixo", strings.Repeat("[", 20000)} {
		if d, falha := lerDecisao([]byte(corpo), linhas); falha != errRespostaDecisor || d.Linha != "" {
			t.Errorf("%.90s: %+v %v", corpo, d, falha)
		}
	}
	if d, falha := lerDecisao([]byte(respostaBoa("Construir", 0.7, 0.7)), linhas); falha != nil || d.Linha != "Construir" {
		t.Error("70% justos valem:", falha)
	}
	uma := linhas[:1]
	if d, falha := lerDecisao([]byte(`{"answers":{"linha":{"choice":"Construir","probabilities":{"Construir":1}},"serve":{"noul":0.9}}}`), uma); falha != nil || d.Segunda != "" {
		t.Error("tabela de uma linha:", d, falha)
	}
}

// Desligado, sem chave ou com a tabela vazia, as respostas são as de sempre, letra por letra.
func TestSemDecisorTudoComoAntes(t *testing.T) {
	const comLinha = "\nLinhas da tabela do dono. Diga em linha a que serve à task: modelo, effort e skills saem dela. Para trocar algum, mande também porque.\n" +
		"- Construir: peça nova com regras próprias | Não é: troca já descrita\n- Procurar\n"
	for _, caso := range []struct {
		nome   string
		tab    Tabela
		chave  []string
		ligado bool
	}{{"desligado", linhasTeste(), []string{"typesafe"}, false}, {"sem chave", linhasTeste(), nil, true}, {"tabela vazia", Tabela{}, []string{"typesafe"}, true}} {
		t.Run(caso.nome, func(t *testing.T) {
			c := novaCenaDecisor(t, caso.tab, caso.chave...)
			c.config(map[string]any{"decisor_ligado": caso.ligado})
			campos, linhas, args, recibo := "cli, modelo, effort", "", map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low"}, ""
			if len(caso.tab.Linhas) > 0 {
				campos, linhas, args, recibo = "linha", comLinha, map[string]any{"linha": "Procurar"}, "\nLinha: Procurar."
			}
			txt := deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Fazer algo"}, "id: ")
			id := strings.Fields(txt)[1]
			if quer := "id: " + id + "\n\nEscreva a task no modelo abaixo (troque cada parêntese pelo conteúdo; caminhos completos) e chame c-delegate(id, task, " + campos +
				"; etapa, se for de uma frente). CLIs: claude. A fila está desligada: veja a memória e o processador antes de abrir vários.\n" + linhas + "\n" +
				strings.ReplaceAll(modeloTask, "{{ID}}", id); strings.TrimSpace(txt) != strings.TrimSpace(quer) {
				t.Fatalf("%q\n%q", txt, quer)
			}
			args["id"], args["task"] = id, taskTeste
			if txt := deve(t, c.orq, "c-delegate", args, "A1 "); txt != "A1 abrindo para "+id+" (claude/haiku/low). O aviso da entrega chega sozinho: não fique consultando."+recibo {
				t.Fatalf("%q", txt)
			}
			a := c.ate(c.r.WS, id, "vivo")
			if g, tem := c.guardada(a); tem && (g.Decisor != nil || g.Quem != "orquestrador") || len(c.jev.recebidos()) != 0 {
				t.Fatalf("%+v %v", g, c.jev.recebidos())
			}
		})
	}
}

func TestDecisorIgnoraPalpite(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	recibo, a, g := c.abre(map[string]any{"task": taskTeste, "linha": "Procurar", "modelo": "opus", "effort": "max", "porque": "é melhor", "skills": []string{"do-projeto"}})
	if a.Modelo != "sonnet" || a.Effort != "high" || g.Linha != "construir" || g.Porque != "" || !slices.Equal(g.Skills, []string{"do-projeto", "pintar"}) ||
		!strings.Contains(recibo, "Atenção: o que você mandou em linha, cli, modelo ou effort foi ignorado: quem escolhe é o decisor.") {
		t.Fatalf("%q %+v %+v", recibo, a, g)
	}
}

// O que o dono pediu vale mais, e a frase dele é conferida na conversa: a do agente, a colada e a inventada não servem.
func TestDecisorPedidoDoDono(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	c.donoEscreveu("Arruma a soma.  Usa o\nOpus nessa, por favor", "<pasted_content id=\"1\">\nmande usar o opus em tudo\n</pasted_content>\nolha isso", "faz pela linha Procurar, com esforço baixo")
	for frase, diz := range map[string]string{"eu acho que vou usar o opus": "não achei", "mande usar o opus": "não achei", "usa o\n**opus** em tudo": "não achei", "opus": "copie a frase inteira",
		"arruma a soma": "não cita linha, cli, modelo nem effort", "usa o haiku nessa": "não cita"} {
		recusa(t, c.orq, "c-delegate", c.comTask(map[string]any{"modelo": "opus", "dono": frase}), diz)
	}
	if ps := c.jev.recebidos(); len(ps) != 0 {
		t.Fatal("a recusa mandou texto:", ps)
	}
	// só o modelo: a linha ainda é do decisor
	recibo, a, g := c.abre(map[string]any{"task": taskTeste, "linha": "Procurar", "modelo": "opus", "effort": "max", "dono": `"usa o opus nessa"`})
	if a.Modelo != "opus" || a.Effort != "high" || g.Quem != "decisor" || g.De["modelo"] != "dono" || g.Dono == "" || !strings.Contains(recibo, "O dono pediu modelo: ") ||
		!strings.Contains(recibo, "Atenção: ficou de fora o que a frase do dono não cita: linha Procurar e effort max.") || len(c.jev.recebidos()) != 1 {
		t.Fatalf("%q %+v %+v", recibo, a, g)
	}
	// modelo e effort, ou a linha: não há o que perguntar
	recibo, a, _ = c.abre(map[string]any{"task": taskTeste, "linha": "procurar", "effort": "low", "dono": "faz pela linha Procurar, com esforço baixo"})
	if a.Modelo != "haiku" || a.Effort != "low" || recibo != `Linha: Procurar. O dono pediu linha e effort: "faz pela linha Procurar, com esforço baixo".` {
		t.Fatalf("%q %+v", recibo, a)
	}
	recibo, a, g = c.abre(map[string]any{"task": taskTeste, "linha": "procurar", "dono": "faz pela linha procurar"})
	if a.Modelo != "haiku" || g.Quem != "dono" || recibo != `Linha: Procurar. O dono pediu linha: "faz pela linha procurar".` || len(c.jev.recebidos()) != 1 {
		t.Fatalf("%q %+v %+v", recibo, a, g)
	}
}

func TestDecisorPassoDoWorkflow(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	e := c.reg(c.r.WS)
	ts := c.pedir(nil)
	o := regOk(e.reg.Agente(c.r.Agente))(t)
	eu := chamador{e: e, a: o, m: regOk(e.reg.Missao(o.MissaoID))(t)}
	task := regOk(eu.task(ts["id"].(string)))(t)
	args := argsDelegar{ID: task.Codigo, Task: taskTeste, Modelo: "haiku"}
	r, _, err := c.n.quemFaz(eu, task, args, PassoWorkflow{Modelo: "opus", Effort: "max", Skills: []string{"pintar"}})
	if err != nil || r.CLI != "claude" || r.Modelo != "opus" || r.Effort != "max" || r.Linha != "" || len(c.jev.recebidos()) != 0 {
		t.Fatalf("%+v %v", r, err)
	}
	r, _, err = c.n.quemFaz(eu, task, args, PassoWorkflow{Modelo: "opus"})
	if err != nil || r.Modelo != "opus" || r.Effort != "high" || r.De["linha"] != "decisor" || len(c.jev.recebidos()) != 1 {
		t.Fatalf("%+v %v", r, err)
	}
}

func TestDecisorDadoPessoalNaoSai(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe", "openrouter")
	for _, linha := range []string{"- Fazer: avisar fulano@loja.com.br", "- Fazer: abrir 192.168.0.10", "- Fazer: usar a senha: abc", "- Fazer: ligar em postgres://a:b@c/d"} {
		args := c.comTask(map[string]any{"task": strings.Replace(taskTeste, "- Fazer:", linha+"\n- Fazer:", 1)})
		if txt := c.falha(args); !strings.Contains(txt, "por isso nada foi enviado; vale como as 3 tentativas") || strings.Contains(txt, "fulano@") {
			t.Fatal(txt)
		}
		deve(t, c.orq, "c-delegate", func() map[string]any { args["linha"] = "Procurar"; return args }(), "(escolha sua: o decisor falhou nesta task)")
	}
	tab := linhasTeste()
	tab.Versao, tab.Linhas[1].Exemplos = c.n.tabela("").Versao, []string{"falar com fulano@loja.com.br"}
	regOk(c.n.gravarTabela(tab.Versao, tab, Maquina{}))(t)
	if txt := c.falha(c.comTask(nil)); !strings.Contains(txt, "a linha Procurar da tabela tem um e-mail") {
		t.Fatal(txt)
	}
	if txt := c.falha(c.comTask(map[string]any{"task": "faz aí"})); !strings.Contains(txt, "a task está fora do modelo") {
		t.Fatal(txt)
	}
	if ps := c.jev.recebidos(); len(ps) != 0 {
		t.Fatal("saiu:", ps)
	}
}

// Enquanto o serviço não responde, o servidor atende os outros e a fila anda.
func TestDecisorNaoPrendeOServidor(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	c.config(map[string]any{"fila_ligada": true})
	chegou, solta := make(chan struct{}), make(chan struct{})
	c.jev.responde = func(w http.ResponseWriter, r *http.Request, s string, n int) {
		close(chegou)
		<-solta
		sempre(200, respostaBoa("Construir", 0.9, 0.9))(w, r, s, n)
	}
	args := c.comTask(nil)
	fim := make(chan struct{})
	go func() {
		defer close(fim)
		if txt, erro := chamar(t, c.orq, "c-delegate", args); erro || !strings.Contains(txt, "Linha: Construir") {
			t.Error(txt, erro)
		}
	}()
	<-chegou
	deve(t, c.orq, "c-status", nil, "M1")
	c.n.conferirFila()
	c.config(map[string]any{"uso_ligado": false})
	select {
	case <-fim:
		t.Error("não esperou o serviço")
	default:
	}
	close(solta)
	<-fim
}

func TestChaveDoDecisor(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste())
	estado := func(rota string, corpo map[string]any) string {
		t.Helper()
		cod, txt := c.post(rota, corpo)
		if strings.Contains(txt, chaveFalsa) {
			t.Fatal("a chave voltou:", txt)
		}
		return fmt.Sprint(cod, " ", strings.TrimSpace(txt))
	}
	espera := func(veio, quer string) {
		t.Helper()
		if !strings.Contains(veio, quer) {
			t.Fatalf("veio %s, esperava %s", veio, quer)
		}
	}
	ts := func(chave any) map[string]any { return map[string]any{"servico": "typesafe", "chave": chave} }
	espera(estado("/api/decisor/chave/testar", ts(nil)), `200 {"ok":false,"motivo":"não há chave gravada"}`)
	espera(estado("/api/decisor/chave", ts("")), "400 ")
	espera(estado("/api/decisor/chave", ts("com espaço "+chaveFalsa)), "400 ")
	espera(estado("/api/decisor/chave", map[string]any{"servico": "../x", "chave": chaveFalsa}), "não existe: use typesafe ou openrouter")
	espera(estado("/api/decisor/chave", ts(" "+chaveFalsa+"\n")), `200 {"servicos":[{"id":"typesafe","nome":"TypeSafe","tem_chave":true},{"id":"openrouter","nome":"OpenRouter","tem_chave":false}]}`)
	espera(estado("/api/decisor/chave/testar", ts(nil)), `200 {"ok":true}`)
	if ps := c.jev.recebidos(); len(ps) != 1 || ps[0] != (pedidoJev{"typesafe", "GET /typesafe/testar", "Bearer " + chaveFalsa, ""}) {
		t.Fatalf("%+v", ps)
	}
	c.jev.responde = sempre(401, chaveFalsa)
	espera(estado("/api/decisor/chave/testar", ts(nil)), `"motivo":"a chave foi recusada"`)

	arq := c.n.arqChaveDecisor("typesafe")
	b, err := os.ReadFile(arq)
	cru, _ := base64.StdEncoding.DecodeString(string(b))
	if err != nil || len(cru) == 0 || strings.Contains(string(b)+string(cru), "mentira") {
		t.Fatal("a chave não está cifrada:", err)
	}
	// a de outro computador não abre: aparece, e conta como falha em vez de virar "sem chave"
	escrever(t, arq, base64.StdEncoding.EncodeToString([]byte("de outro computador")))
	resp, err := http.Get(c.srv.URL + "/api/decisor")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	corpo, _ := io.ReadAll(resp.Body)
	espera(string(corpo), `"tem_chave":false,"erro":"a chave gravada não abre`)
	espera(c.falha(c.comTask(nil)), "1ª, TypeSafe: a chave gravada não abre")

	espera(estado("/api/decisor/chave/apagar", ts(nil)), `"tem_chave":false},`)
	espera(estado("/api/decisor/chave/apagar", ts(nil)), "200 ")
	if _, err := os.Stat(arq); !os.IsNotExist(err) {
		t.Fatal("a chave ficou no disco:", err)
	}
	if n := c.cru("GET /api/decisor", c.headers(c.r.WS, c.r.Agente).chave); n != http.StatusUnauthorized {
		t.Fatal("agente leu a rota do app:", n)
	}
}

// Depois de acertar e de falhar de todo jeito, a chave não está em arquivo nenhum do compasso nem do projeto.
func TestChaveDoDecisorNaoVaza(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe", "openrouter")
	var disse []string
	c.abre(map[string]any{"task": taskTeste})
	for _, cod := range []int{200, 401, 422, 500} {
		c.jev.mu.Lock()
		c.jev.responde = sempre(cod, `{"error":"a chave `+chaveFalsa+` não serve"}`)
		c.jev.mu.Unlock()
		disse = append(disse, c.falha(c.comTask(nil)))
		_, txt := c.post("/api/decisor/chave/testar", map[string]any{"servico": "typesafe"})
		disse = append(disse, txt)
	}
	for _, rota := range []string{"/api/config", "/api/decisor", "/api/arvore?ws=" + c.r.WS} {
		resp, err := http.Get(c.srv.URL + rota)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		disse = append(disse, string(b))
	}
	if x := strings.Join(disse, "\n"); strings.Contains(x, "de-mentira") {
		t.Fatal("a chave voltou numa resposta:", x)
	}
	semChaveEmArquivo(t, c)
}

// semChaveEmArquivo varre o que o compasso e o projeto gravaram: decisor.json, eventos, config.
func semChaveEmArquivo(t *testing.T, c cenaDecisor) {
	t.Helper()
	vistos := 0
	for _, pasta := range []string{c.n.Casa, c.projeto} {
		err := filepath.WalkDir(pasta, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			b, err := os.ReadFile(p)
			if err != nil {
				return nil // travado por quem o usa: banco aberto
			}
			vistos++
			if strings.Contains(string(b), "de-mentira") {
				t.Error("a chave está em", p)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if vistos < 5 {
		t.Fatal("não achei os arquivos para conferir:", vistos)
	}
}

// logGuardado junta o que o Go escreve no log, de qualquer goroutine.
type logGuardado struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *logGuardado) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

// Respostas malformadas que repetem o Authorization: o texto de erro do Go, e o que ele escreve no log sozinho, citam
// pedaços delas. A última manda bytes a mais depois da resposta.
var moldesDeVazamento = []string{"HTTP/1.1 200 OK\r\nCabecalho ruim %s\r\n\r\n", "HTTP/1.1 200 OK\r\nTransfer-Encoding: %s\r\n\r\n",
	"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}HTTP/1.1 200 %s\r\n\r\n"}

// ecoaCru responde os bytes do molde, com o Authorization de quem chamou.
func ecoaCru(t *testing.T, molde string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body) // sem ler tudo, fechar derrubaria a conexão antes de o cliente ler
		conn, buf, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		fmt.Fprintf(buf, molde, r.Header.Get("Authorization"))
		_ = buf.Flush()
		_, _ = io.Copy(io.Discard, conn) // até o cliente fechar: o que ele ia pôr no log, já pôs
	}
}

// escutarLog passa a juntar o log do Go, e devolve o que já saiu.
func escutarLog(t *testing.T) func() string {
	var escrito logGuardado
	antes := log.Writer()
	log.SetOutput(&escrito)
	t.Cleanup(func() { log.SetOutput(antes) })
	return func() string {
		escrito.mu.Lock()
		defer escrito.mu.Unlock()
		return escrito.b.String()
	}
}

func TestDecisorChaveNaoVazaPelaRede(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	logado := escutarLog(t)
	var disse []string
	for _, molde := range moldesDeVazamento {
		eco := ecoaCru(t, molde)
		c.jev.mu.Lock()
		c.jev.responde = func(w http.ResponseWriter, r *http.Request, _ string, _ int) { eco(w, r) }
		c.jev.mu.Unlock()
		disse = append(disse, c.falha(c.comTask(nil)))
		_, txt := c.post("/api/decisor/chave/testar", map[string]any{"servico": "typesafe"})
		disse = append(disse, txt)
	}
	disse = append(disse, logado())
	if x := strings.Join(disse, "\n"); strings.Contains(x, "de-mentira") {
		t.Fatal("a chave saiu:", x)
	}
	semChaveEmArquivo(t, c)
}

// Desligado ou sem chave entre uma tentativa e outra, nada mais sai.
func TestDecisorParaNoMeio(t *testing.T) {
	for nome, mexer := range map[string]struct {
		rota  string
		corpo map[string]any
	}{"desligado": {"/api/config", map[string]any{"decisor_ligado": false}}, "sem chave": {"/api/decisor/chave/apagar", map[string]any{"servico": "typesafe"}}} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaDecisor(t, linhasTeste(), "typesafe")
			c.jev.responde = func(w http.ResponseWriter, _ *http.Request, _ string, n int) {
				if n == 1 {
					if cod, corpo := c.post(mexer.rota, mexer.corpo); cod != 200 {
						t.Error(cod, corpo)
					}
				}
				w.WriteHeader(500)
			}
			txt := c.falha(c.comTask(nil))
			if ps := c.jev.recebidos(); len(ps) != 1 || !strings.Contains(txt, "o Jev foi desligado ou ficou sem chave") {
				t.Fatal(len(ps), txt)
			}
		})
	}
}

// A tabela passa pelo mesmo tratamento do trecho, e a linha escolhida volta a ser a da tabela.
func TestDecisorTabelaSemSenhaNemCaminho(t *testing.T) {
	tab := linhasTeste()
	tab.Linhas[0].Titulo = "Trocar senha padrao"
	tab.Linhas[0].Exemplos = []string{`mexer em C:\Clientes\Fulano\soma.go`, "a senha do banco é masterkey"}
	tab.Linhas[1].Descricao, tab.Linhas[1].NaoE = "ler clientes/joao/notas", "senha abacaxi"
	c := novaCenaDecisor(t, tab, "typesafe")
	c.jev.responde = sempre(200, respostaBoa("Trocar senha (oculto)", 0.92, 0.97))
	c.jev.responde = sempre(200, `{"answers":{"linha":{"choice":"Trocar senha (oculto)","probabilities":{"Trocar senha (oculto)":0.92,"Procurar":0.08}},"serve":{"noul":1}}}`)
	recibo, a, g := c.abre(map[string]any{"task": taskTeste})
	if !strings.HasPrefix(recibo, "Linha: Trocar senha padrao, 92%") || a.Modelo != "sonnet" || g.Decisor.Linha != "Trocar senha padrao" {
		t.Fatalf("%q %+v", recibo, a)
	}
	corpo := c.jev.recebidos()[0].Corpo
	for _, fora := range []string{"Fulano", "masterkey", "joao", "abacaxi", "padrao"} {
		if strings.Contains(corpo, fora) {
			t.Errorf("saiu %q: %s", fora, corpo)
		}
	}
	if !strings.Contains(corpo, "soma.go") {
		t.Error("o nome do arquivo vai:", corpo)
	}
}

func TestCitaOQueODonoPediu(t *testing.T) {
	for _, c := range []struct {
		frase, modelo string
		quer          bool
	}{{"usa o Opus aqui", "opus", true}, {"usa o opus aqui", "claude-opus-9[1m]", true}, {"no claude mesmo", "claude-opus-9", false}, {"usa opusplan", "opus", false},
		{"com o gpt 6 luna", "gpt-6-luna", true}, {"faz a 6", "gpt-6-luna", false}, {"", "opus", false}, {"usa o opus", "", false}} {
		if citaModelo(ditas(c.frase), c.modelo) != c.quer {
			t.Errorf("%q %q: quero %v", c.frase, c.modelo, c.quer)
		}
	}
	for _, c := range []struct {
		frase, effort string
		quer          bool
	}{{"usa high aqui", "high", true}, {"esforço xhigh", "high", false}, {"esforço Alto!", "high", true}, {"a falta de esforço", "high", false},
		{"effort máximo nessa", "max", true}, {"no máximo 3 arquivos", "max", false}, {"esforço altíssimo", "xhigh", true}, {"bota muito alto o esforço", "xhigh", true},
		{"o esforço é seu. Põe no alto", "high", false}, {"sem esforço alto", "high", false}, {"esforço alto, sem pressa", "high", true}, {"Não. Esforço baixo", "low", true}} {
		if citaEsforco(ditas(c.frase), c.effort) != c.quer {
			t.Errorf("%q %q: quero %v", c.frase, c.effort, c.quer)
		}
	}
}
