package main

// A tabela valendo ao delegar: a linha, a troca com motivo, o recibo, as skills e o que fica guardado com o ajudante.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type cenaTabela struct {
	*bancada
	r   respostaOrq
	orq *mcp.ClientSession
}

// linhasTeste: Construir (com uma skill que existe) e Procurar.
func linhasTeste() Tabela {
	l := linha("Construir")
	l.Descricao, l.NaoE = "peça nova com regras próprias", "troca já descrita"
	l.Modelo, l.Effort, l.Skills = "sonnet", "high", []string{"pintar"}
	p := linha("Procurar")
	p.Modelo, p.Effort = "haiku", "low"
	return comLinhas(l, p)
}

func porSkill(t *testing.T, pasta, nome string) {
	t.Helper()
	escrever(t, filepath.Join(pasta, ".claude", "skills", nome, "SKILL.md"), "---\nname: "+nome+"\n---\n")
}

func novaCenaTabela(t *testing.T, tab Tabela) cenaTabela {
	t.Helper()
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	porSkill(t, b.n.Casa, "pintar")
	porSkill(t, b.projeto, "do-projeto")
	if len(tab.Linhas) > 0 {
		grava(t, b.n, tab)
	}
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	return cenaTabela{b, r, orq}
}

// pedir prepara uma task e devolve os argumentos do c-delegate com os extras.
func (c cenaTabela) pedir(extras map[string]any) map[string]any {
	c.t.Helper()
	id := strings.Fields(deve(c.t, c.orq, "c-prepare-task", map[string]any{"pedido": "Fazer algo"}, "id: "))[1]
	args := map[string]any{"id": id, "task": "# " + id}
	for k, v := range extras {
		args[k] = v
	}
	return args
}

// delegar devolve o recibo, que é o que vem depois da primeira linha da resposta, e o ajudante já vivo.
func (c cenaTabela) delegar(extras map[string]any) (string, RegAgente) {
	c.t.Helper()
	args := c.pedir(extras)
	_, recibo, _ := strings.Cut(deve(c.t, c.orq, "c-delegate", args, " abrindo para "), "\n")
	return recibo, c.ate(c.r.WS, args["id"].(string), "vivo")
}

func (c cenaTabela) minhaTask(a RegAgente) string {
	c.t.Helper()
	return deve(c.t, conectar(c.t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-my-task", nil, "# Protocolo")
}

func (c cenaTabela) guardada(a RegAgente) (g escolhaGuardada, existe bool) {
	c.t.Helper()
	dir, err := c.reg(c.r.WS).dirAgente(a)
	if err != nil {
		c.t.Fatal(err)
	}
	err = lerJSON(arqEscolha(dir), &g)
	if err != nil && !os.IsNotExist(err) {
		c.t.Fatal(err)
	}
	return g, err == nil
}

func TestPrepararListaAsLinhas(t *testing.T) {
	c := novaCenaTabela(t, linhasTeste())
	txt := deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "x"}, "c-delegate(id, task, linha; etapa, se for de uma frente)")
	if quer := "saem dela. Para trocar algum, mande também porque.\n- Construir: peça nova com regras próprias | Não é: troca já descrita\n- Procurar\n\n#"; !strings.Contains(txt, quer) {
		t.Fatal(txt)
	}
}

func TestDelegarPelaLinha(t *testing.T) {
	c := novaCenaTabela(t, linhasTeste())
	recibo, a := c.delegar(map[string]any{"linha": "construir"})
	if recibo != "Linha: Construir. Skills: pintar." || a.CLI != "claude" || a.Modelo != "sonnet" || a.Effort != "high" {
		t.Fatalf("%q %+v", recibo, a)
	}
	c.mu.Lock()
	args := strings.Join(c.cmds[0].Args, " ")
	c.mu.Unlock()
	if !strings.Contains(args, "--model sonnet --effort high") {
		t.Fatal(args)
	}
	if txt := c.minhaTask(a); !strings.Contains(txt, "\n- Antes de começar, carregue as skills: pintar. Se alguma não abrir, siga sem ela e diga na entrega.\n- No fim:") {
		t.Fatal(txt)
	}
	g, _ := c.guardada(a)
	if g.Linha != "construir" || g.Titulo != "Construir" || g.Quem != "orquestrador" || g.De["modelo"] != "linha" || g.Porque != "" {
		t.Fatalf("%+v", g)
	}

	// repetir a linha não é troca; a skill do pedido soma, e a do projeto vale
	recibo, a = c.delegar(map[string]any{"linha": "Construir", "cli": "claude", "modelo": "sonnet", "skills": []string{"do-projeto", "pintar"}})
	if recibo != "Linha: Construir. Skills: do-projeto, pintar." || a.Effort != "high" {
		t.Fatalf("%q %+v", recibo, a)
	}
}

func TestDelegarTrocaPedeMotivo(t *testing.T) {
	c := novaCenaTabela(t, linhasTeste())
	args := c.pedir(map[string]any{"linha": "Construir", "modelo": "opus", "effort": "max"})
	recusa(t, c.orq, "c-delegate", args, "a linha Construir usa sonnet/high; diga em porque o motivo da troca, ou tire modelo e effort")
	if as, err := c.reg(c.r.WS).reg.Agentes(0); err != nil || len(as) != 1 {
		t.Fatal("a recusa criou agente:", len(as), err)
	}
	args["porque"] = "muda a abertura de todos"
	deve(t, c.orq, "c-delegate", args, "(claude/opus/max). O aviso da entrega chega sozinho: não fique consultando.\n"+
		`Linha: Construir. Skills: pintar. Você trocou modelo e effort da linha: "muda a abertura de todos".`)
	a := c.ate(c.r.WS, args["id"].(string), "vivo")
	if g, _ := c.guardada(a); a.Modelo != "opus" || g.Porque != "muda a abertura de todos" || g.De["modelo"] != "troca" {
		t.Fatalf("%+v %+v", a, g)
	}
	// para uso futuro: linha, quem e motivo também no log
	linhas, err := lerLog(c.projeto, args["id"].(string), false, 0)
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(linhas, func(l string) bool { return strings.Contains(l, `"ev":"escolha"`) })
	var ev struct{ Escolha escolhaGuardada }
	if i < 0 || json.Unmarshal([]byte(linhas[i]), &ev) != nil || ev.Escolha.Linha != "construir" || ev.Escolha.Quem != "orquestrador" || ev.Escolha.Porque == "" {
		t.Fatal(linhas)
	}
}

func TestDelegarSemLinha(t *testing.T) {
	c := novaCenaTabela(t, linhasTeste())
	recibo, a := c.delegar(map[string]any{"cli": "claude", "modelo": "opus", "effort": "low"})
	if recibo != "Foi sem linha. A tabela do dono tem: Construir, Procurar." || a.Modelo != "opus" {
		t.Fatalf("%q %+v", recibo, a)
	}
	if _, tem := c.guardada(a); tem {
		t.Fatal("sem linha nem skills não há o que guardar")
	}
	recusa(t, c.orq, "c-delegate", c.pedir(nil), `cli "" não está no clis.json. Use: claude`)
	recusa(t, c.orq, "c-delegate", c.pedir(map[string]any{"cli": "claude"}), `modelo "" não existe`)
	recusa(t, c.orq, "c-delegate", c.pedir(map[string]any{"linha": "Pintar"}), `a tabela não tem a linha "Pintar". Use: Construir, Procurar`)
	recusa(t, c.orq, "c-delegate", c.pedir(map[string]any{"linha": "Construir", "cli": "cloud", "porque": "x"}), `cli "cloud" não está no clis.json`)

	vazia := novaCenaTabela(t, Tabela{})
	recusa(t, vazia.orq, "c-delegate", vazia.pedir(map[string]any{"linha": "Construir"}), "a tabela está vazia")
	recusa(t, vazia.orq, "c-delegate", vazia.pedir(map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low", "skills": []string{"a b"}}), "não é um nome válido")
	recibo, a = vazia.delegar(map[string]any{"cli": "claude", "modelo": "haiku", "effort": "low", "skills": []string{"pintar"}})
	if recibo != "Skills: pintar." || !strings.Contains(vazia.minhaTask(a), "carregue as skills: pintar.") {
		t.Fatal(recibo)
	}
}

// O que não há na máquina ou o compasso não sabe aplicar não impede de abrir, e o recibo diz.
func TestDelegarLinhaQuebrada(t *testing.T) {
	tab := linhasTeste()
	tab.Linhas[0].Skills = []string{"sumiu", "pintar"}
	tab.Linhas[0].Conta, tab.Linhas[0].Agente = "segunda", "revisor"
	outra := linha("De fora")
	outra.CLI, outra.Modelo, outra.Effort = "outra", "gpt-9", "high"
	tab.Linhas = append(tab.Linhas, outra)
	c := novaCenaTabela(t, tab)
	recibo, a := c.delegar(map[string]any{"linha": "Construir"})
	if recibo != "Linha: Construir. Skills: pintar. Atenção: a skill sumiu (linha) não está nesta máquina; o ajudante abre sem ela; "+
		"conta (segunda) foi ignorado: o compasso ainda não sabe usar esse campo; agente (revisor) foi ignorado: o compasso ainda não sabe usar esse campo." {
		t.Fatal(recibo)
	}
	if txt := c.minhaTask(a); strings.Contains(txt, "sumiu") {
		t.Fatal(txt)
	}
	recibo, a = c.delegar(map[string]any{"linha": "fora"})
	if recibo != "Linha: De fora. Atenção: a CLI outra (linha) não está nesta máquina; vai com claude sonnet/medium." || a.CLI != "claude" || a.Modelo != "sonnet" {
		t.Fatalf("%q %+v", recibo, a)
	}
}

// Quem espera na fila abre com o que foi escolhido, mesmo que a tabela mude durante a espera.
func TestEscolhaAtravessaAFila(t *testing.T) {
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	c := novaCenaFila(t, "wt")
	porSkill(t, c.n.Casa, "pintar")
	grava(t, c.n, linhasTeste())
	_, a1 := c.abrir("Trabalha")
	c.medida(5, 100)
	id := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Dois"}, "id: "))[1]
	txt := deve(t, c.orq, "c-delegate", map[string]any{"id": id, "task": "x", "linha": "Construir"}, "na fila para "+id+" (claude/sonnet/high)")
	if !strings.HasSuffix(txt, "\nLinha: Construir. Skills: pintar.") {
		t.Fatal(txt)
	}
	grava(t, c.n, comLinhas(linha("Outra coisa")))
	c.entregar(a1)
	c.medida(120, 10)
	c.conferirFila()
	a := c.ate(c.r.WS, id, "vivo")
	if a.Modelo != "sonnet" || a.Effort != "high" {
		t.Fatalf("%+v", a)
	}
	deve(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-my-task", nil, "carregue as skills: pintar.")
}

// Recomeçar e reabrir seguem com a escolha da delegação, e a skill escolhida abre mesmo sendo das que o ajudante perde.
func TestEscolhaSobreviveAReabrir(t *testing.T) {
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	c, evento := cenaApp(t)
	c.b.semFila()
	porSkill(t, c.b.n.Casa, "pintar")
	tab := linhasTeste()
	tab.Linhas[0].Skills = []string{"pintar", "loop"}
	grava(t, c.b.n, tab)
	deve(t, conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "ok"}, "Entregue")
	c.b.encerrar(c.r.WS, c.a.ID)

	id := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Dois"}, "id: "))[1]
	deve(t, c.orq, "c-delegate", map[string]any{"id": id, "task": "x", "linha": "Construir", "modelo": "opus", "porque": "regra nova"}, "Você trocou modelo")
	ev := evento("abrir")
	if cod, corpo := c.b.ola(c.r.WS, ev.Agente, c.b.processo(ev.Agente)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	c.id, c.a = id, c.b.ate(c.r.WS, id, "vivo")
	c.b.sessao(c.r.WS, c.a.ID, "aj-2", "startup")
	grava(t, c.b.n, comLinhas(linha("Outra coisa")))

	confere := func(quando string, args []string) {
		t.Helper()
		if !strings.Contains(strings.Join(args, " "), "--model opus --effort high") {
			t.Fatal(quando, args)
		}
		deve(t, conectar(t, c.b.srv.URL, c.b.projeto, fmt.Sprint(c.a.ID)), "c-my-task", nil, "carregue as skills: pintar, loop.")
		dir, _ := c.b.reg(c.r.WS).dirAgente(c.a)
		var s struct{ SkillOverrides map[string]string }
		if err := lerJSON(filepath.Join(dir, "settings.json"), &s); err != nil || s.SkillOverrides["loop"] != "on" || s.SkillOverrides["schedule"] != "off" {
			t.Fatal(quando, s, err)
		}
	}
	confere("abriu", ev.Comando.Args)
	reabrir := func(rota string) []string {
		t.Helper()
		if cod, corpo := c.b.post(rota, map[string]any{"ws": c.r.WS, "agente": c.a.ID}); cod != 200 {
			t.Fatal(cod, corpo)
		}
		ev := evento("abrir")
		if cod, corpo := c.b.ola(c.r.WS, c.a.ID, c.b.processo(c.a.ID)); cod != 200 {
			t.Fatal(cod, corpo)
		}
		c.b.sessao(c.r.WS, c.a.ID, "aj-2", "resume")
		return ev.Comando.Args
	}
	c.b.mu.Lock()
	velho := c.b.proc[c.a.ID]
	c.b.mu.Unlock()
	confere("recomeçou", reabrir("/api/agente/recomecar"))
	_ = velho.Wait()
	c.b.encerrar(c.r.WS, c.a.ID)
	confere("reabriu", reabrir("/api/ajudante/reabrir"))
}

func TestEscolhaIlegivelAparece(t *testing.T) {
	dir := t.TempDir()
	escrever(t, arqEscolha(dir), "{")
	if l := linhaSkills(dir); !strings.HasPrefix(l, "- As skills desta task não puderam ser lidas") {
		t.Fatal(l)
	}
}

func TestTemSkill(t *testing.T) {
	casa, projeto := filepath.Join(t.TempDir(), "José [x]"), t.TempDir() // colchete é curinga do Glob
	claude := filepath.Join(casa, ".claude")
	porSkill(t, casa, "minha")
	porSkill(t, projeto, "daqui")
	for _, arq := range []string{"commands/antiga.md", "skills/synced/conta/pdf/SKILL.md", "plugins/cache/loja/caixa/1.0.0/skills/abrir/SKILL.md", "plugins/synced/conta/p1/skills/nuvem/SKILL.md"} {
		escrever(t, filepath.Join(claude, filepath.FromSlash(arq)), "x")
	}
	for nome, quer := range map[string]bool{"minha": true, "daqui": true, "antiga": true, "simplify": true, "loop": true, "nao-ha": false, "pdf": false,
		"anthropic-skills:pdf": true, "anthropic-skills:nao-ha": false, "caixa:abrir": true, "caixa:fechar": false, "outra:abrir": false, "nuvem:nuvem": true} {
		if temSkill(claude, projeto, nome) != quer {
			t.Errorf("%s: quero %v", nome, quer)
		}
	}
	if temSkill(claude, "", "daqui") {
		t.Error("sem projeto, a skill dele não conta")
	}
}

// A frase de quem escolheu a linha, nos Detalhes e no Mapa.
func TestEscolhaNaTela(t *testing.T) {
	g := func(linha string, de map[string]string, dono string, d *decisao) escolhaGuardada {
		return escolhaGuardada{Resolvido: Resolvido{Linha: linha, Titulo: linha, De: de, Dono: dono, Decisor: d}}
	}
	jev := &decisao{Linha: "Telas", Certeza: 0.92, Segunda: "Textos", CertezaSegunda: 0.05}
	for quer, x := range map[string]escolhaGuardada{
		"": g("", nil, "", nil),
		"Linha: Telas, 92% (Jev). Segunda: Textos, 5%":                                     g("Telas", map[string]string{"linha": "decisor"}, "", jev),
		"Linha: Telas, 92% (Jev). Segunda: Textos, 5%. Pedido seu: esforço":                g("Telas", map[string]string{"linha": "decisor", "effort": "dono"}, "esforço alto", jev),
		"Linha: Telas, escolha do orquestrador, porque o Jev falhou: a task tem um e-mail": g("Telas", nil, "", &decisao{Motivo: "a task tem um e-mail"}),
		"Linha: Telas, escolha do orquestrador, porque o Jev falhou: OpenRouter: código 500; TypeSafe: sem crédito": g("Telas", nil, "",
			&decisao{Tentativas: []tentativaDecisor{{Servico: "OpenRouter", Falha: "código 500"}, {Servico: "TypeSafe", Falha: "sem crédito"}, {Servico: "OpenRouter", Falha: "código 500"}}}),
		"pedido seu: cli":                       g("", map[string]string{"cli": "dono"}, "no codex", nil),
		"Linha: Telas, pedido seu":              g("Telas", map[string]string{"linha": "dono"}, "linha telas", nil),
		"pedido seu: modelo e esforço":          g("", map[string]string{"cli": "dono", "modelo": "dono", "effort": "dono"}, "opus no alto", nil),
		"Linha: Telas, escolha do orquestrador": g("Telas", nil, "", nil),
	} {
		if veio := x.naTela(); veio != quer {
			t.Errorf("veio %q, quero %q", veio, quer)
		}
	}
}
