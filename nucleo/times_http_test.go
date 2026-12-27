package main

// As rotas dos times para a tela: listar, gravar com a recusa no campo, mudou por fora, apagar e desfazer, e o sim ou o não
// numa proposta.

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func (b *bancada) times(t *testing.T, ws string) (v listaTimes) {
	t.Helper()
	r, err := http.Get(b.srv.URL + "/api/times?ws=" + url.QueryEscape(ws))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	if err := json.Unmarshal(x, &v); err != nil || r.StatusCode != 200 {
		t.Fatalf("%d %s", r.StatusCode, x)
	}
	return v
}

func TestTimeRotas(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	escrever(t, filepath.Join(projeto, ".claude", "skills", "pintar", "SKILL.md"), "pintar")
	escrever(t, filepath.Join(casa, ".claude", "commands", "lavar.md"), "lavar")
	escrever(t, filepath.Join(casa, ".claude", "plugins", "cache", "loja", "arte", "1.0", "skills", "riscar", "SKILL.md"), "riscar")
	b := novaBancada(t, casa, projeto, nil)
	ws := regOk(b.n.espaco(projeto))(t).ID
	deve := func(rota string, corpo any, cod int, contem string) {
		t.Helper()
		c, x := b.post(rota+"?ws="+ws, corpo)
		if c != cod || !strings.Contains(x, contem) {
			t.Fatalf("%s: quero %d com %q, veio %d %s", rota, cod, contem, c, x)
		}
	}
	gravar := func(chave, versao string, x TimePronto, cod int, contem string) {
		t.Helper()
		deve("/api/times", map[string]any{"chave": chave, "versao": versao, "time": x}, cod, contem)
	}

	v := b.times(t, ws)
	if len(v.Itens) != 0 || v.Tokens != tokensAbertura || v.Projeto != projeto {
		t.Fatalf("%+v", v)
	}
	for _, s := range []string{"pintar", "lavar", "arte:riscar", "dataviz"} {
		if !slices.Contains(v.Skills, s) {
			t.Errorf("falta a skill %s em %v", s, v.Skills)
		}
	}
	for _, s := range v.Skills {
		if !temSkill(filepath.Join(casa, ".claude"), projeto, s) {
			t.Errorf("oferece %q, que a gravação recusaria", s)
		}
	}
	// o exemplo passa como está, sem a versão do formato, que é o servidor que escreve
	ex := v.Exemplo
	ex.Formato = 0
	gravar("", "", ex, 200, `"gravado":"criar-um-site"`)
	gravar("", "", ex, 400, `"campo":"nome","erro":"já existe um time chamado \"Criar um site\"","membro":0`)
	it := b.times(t, "").Itens[0] // sem projeto (a Home), o mesmo time
	if it.Chave != "criar-um-site" || it.Versao == "" || it.Erro != "" || len(it.Time.Membros) != 5 {
		t.Fatalf("%+v", it)
	}

	// cada recusa diz o campo, e o membro
	for quer, muda := range map[string]func(*TimePronto){
		`"campo":"nome","erro":"diga um, com letras ou números","membro":0`: func(x *TimePronto) { x.Nome = "" },
		`"campo":"serve"`:                                        func(x *TimePronto) { x.Serve = strings.Repeat("a", 201) },
		`"campo":"projeto"`:                                      func(x *TimePronto) { x.Projeto = "loja" },
		`"campo":"orquestrador.modelo"`:                          func(x *TimePronto) { x.Orquestrador.Modelo = "gpt-9" },
		`"campo":"orquestrador.effort"`:                          func(x *TimePronto) { x.Orquestrador.Effort = "" },
		`"campo":"membros"`:                                      func(x *TimePronto) { x.Membros = x.Membros[:1] },
		`"campo":"faz","erro":"não pode ficar vazio","membro":2`: func(x *TimePronto) { x.Membros[1].Faz = " " },
		`também é de Textos, e os dois entram já: separe os lugares, ou um deles entra depois","membro":3`: func(x *TimePronto) { x.Membros[2].Muda = []string{"site"} },
		`"campo":"skills","erro":"a skill sumiu não está nesta máquina","membro":1`:                        func(x *TimePronto) { x.Membros[0].Skills = []string{"pintar", "sumiu"} },
		`"campo":"mcps","erro":"não há MCP \"nao-ha\"`:                                                     func(x *TimePronto) { x.Membros[0].MCPs = []string{"nao-ha"} },
	} {
		x := it.Time
		x.Membros = slices.Clone(x.Membros)
		muda(&x)
		gravar(it.Chave, it.Versao, x, 400, quer)
	}

	// mudou por fora; e o nome novo leva o arquivo junto
	x := it.Time
	x.Serve = "Outro."
	gravar(it.Chave, "velha", x, 409, "o time mudou desde que foi lido")
	x.Nome = "Fazer um site"
	gravar(it.Chave, it.Versao, x, 200, `"gravado":"fazer-um-site"`)
	it = b.times(t, ws).Itens[0]

	// apagar e desfazer
	deve("/api/times/apagar", map[string]any{"chave": it.Chave, "versao": "velha"}, 409, "mudou")
	deve("/api/times/apagar", map[string]any{"chave": it.Chave, "versao": it.Versao}, 200, "{}")
	if len(b.times(t, ws).Itens) != 0 {
		t.Fatal("não apagou")
	}
	deve("/api/times/desfazer", map[string]any{"chave": `..\x`, "versao": it.Versao}, 400, "não existe")
	deve("/api/times/desfazer", map[string]any{"chave": it.Chave, "versao": "outra"}, 400, "não achei a cópia")
	deve("/api/times/desfazer", map[string]any{"chave": it.Chave, "versao": it.Versao}, 200, "{}")
	if v := b.times(t, ws); len(v.Itens) != 1 || v.Itens[0].Versao != it.Versao {
		t.Fatalf("%+v", v.Itens)
	}
	deve("/api/times/desfazer", map[string]any{"chave": it.Chave, "versao": it.Versao}, 400, "já há outro time")

	// com o ajudante enxuto desligado, o gasto é o de antes
	regOk(b.n.mudarConfig(map[string]json.RawMessage{"ajudante_enxuto": json.RawMessage("false")}))(t)
	if v := b.times(t, ws); v.Tokens != tokensAberturaCheio {
		t.Fatal(v.Tokens)
	}
}

func TestTimePropostaPelaTela(t *testing.T) {
	c := novaCenaWorkflow(t)
	b := c.bancada
	propor := func(x TimePronto) {
		t.Helper()
		deve(t, c.s, "c-team", paraFerramenta(t, x), "Guardado como proposta")
	}
	decidir := func(p propostaTimeHTTP, corpo map[string]any, cod int, contem string) {
		t.Helper()
		v := map[string]any{"chave": p.Chave, "versao": p.Versao, "versao_atual": p.VersaoAtual, "ok": true}
		for k, x := range corpo {
			v[k] = x
		}
		if got, x := b.post("/api/times/proposta?ws="+c.r.WS, v); got != cod || !strings.Contains(x, contem) {
			t.Fatalf("quero %d com %q, veio %d %s", cod, contem, got, x)
		}
	}
	propor(timeSite())
	v := b.times(t, c.r.WS)
	if len(v.Itens) != 0 || len(v.Propostas) != 1 {
		t.Fatalf("%+v", v)
	}
	p := v.Propostas[0]
	if p.Missao != "M1" || p.Pergunta != "P1" || p.Quem != "O1" || p.VersaoAtual != "" || len(p.Time.Membros) != 3 {
		t.Fatalf("%+v", p)
	}
	decidir(p, map[string]any{"ok": nil}, 400, "falta ok")
	decidir(p, map[string]any{"chave": `..\x`}, 400, "não existe")
	decidir(p, map[string]any{"versao": "velha"}, 409, "já foi decidida")
	decidir(p, nil, 200, "{}") // o botão da tela é o dono: não precisa ele ter escrito
	if v := b.times(t, c.r.WS); len(v.Itens) != 1 || len(v.Propostas) != 0 || len(c.arvore(c.r.WS).Missoes[0].Perguntas) != 0 {
		t.Fatalf("%+v", v)
	}

	mudado := timeSite()
	mudado.Serve = "Outro."
	propor(mudado)
	p = b.times(t, c.r.WS).Propostas[0]
	if p.VersaoAtual == "" || p.Pergunta != "P2" {
		t.Fatalf("%+v", p)
	}
	decidir(p, map[string]any{"ok": false, "resposta": "não"}, 200, "{}")
	if v := b.times(t, c.r.WS); v.Itens[0].Time.Serve != "Um site pequeno." || len(v.Propostas) != 0 || len(c.arvore(c.r.WS).Missoes[0].Perguntas) != 0 {
		t.Fatalf("%+v", v)
	}
}
