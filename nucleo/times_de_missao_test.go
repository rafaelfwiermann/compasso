package main

// "Guardar como time": quem entra e quem fica de fora, o corte do texto, e a rota numa missão comum e numa que veio de um time.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestEncurtarNaoPartePalavra(t *testing.T) {
	for _, c := range []struct {
		s, fim, quer string
		max          int
	}{
		{"Escrever   os\ntextos", "", "Escrever os textos", 40},
		{"Escrever os textos", "", "Escrever os", 14},
		{"Escrever os textos", "…", "Escrever os…", 14},
		{"Escrever os textos", "", "Escrever os", 11},
		{"inconstitucional", "…", "incon…", 6},
	} {
		if x := encurtar(c.s, c.max, c.fim); x != c.quer {
			t.Errorf("%q em %d: %q, quero %q", c.s, c.max, x, c.quer)
		}
	}
}

func TestEscolherMembros(t *testing.T) {
	feito := func(num int, nome, estado string, entrega int64) ajudado {
		return ajudado{MembroTime: MembroTime{Nome: nome, Faz: "f " + nome}, task: RegTask{ID: int64(num), Num: num, Estado: estado}, entrega: entrega}
	}
	var todos []ajudado
	for i := 1; i <= 8; i++ {
		todos = append(todos, feito(i, fmt.Sprint("N", i), "done", int64(i)))
	}
	todos = append(todos,
		feito(9, "N3", "done", 20), // refeito: conta uma vez, e passa a ser o mais recente
		feito(10, "Parado", "blocked", 30),
		feito(11, "N4", "failed", 31), // falhou ao refazer quem já tinha entregado: vale a entrega
		ajudado{MembroTime: MembroTime{Nome: "Depois"}})
	vem, fora := escolherMembros(todos)
	var nomes []string
	for _, a := range vem {
		nomes = append(nomes, fmt.Sprint(a.Nome, "/", a.task.Num))
	}
	if s := strings.Join(nomes, " "); s != "N4/4 N5/5 N6/6 N7/7 N8/8 N3/9" {
		t.Fatal(s)
	}
	plTem(t, strings.Join(fora, "\n"), "Ficou de fora Parado: travou e não entregou pronto.", "Ficou de fora Depois: não foi chamado nesta missão.",
		"ficaram os que entregaram por último. De fora: N1, N2.")
}

func (b *bancada) deMissao(t *testing.T, ws, missao string, cod int) (v timeDeMissao, corpo string) {
	t.Helper()
	r, err := http.Get(b.srv.URL + "/api/times/de-missao?ws=" + ws + "&missao=" + missao)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	if r.StatusCode != cod {
		t.Fatalf("%d %s", r.StatusCode, x)
	}
	_ = json.Unmarshal(x, &v)
	return v, string(x)
}

func TestTimeDeMissao(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	salvarTime(t, c.n, timeSite())
	entregar := func(a RegAgente, estado string) {
		t.Helper()
		deve(t, conectar(t, c.srv.URL, c.projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": estado, "resumo": "x"}, "Entregue")
	}
	c.deMissao(t, c.r.WS, "M9", 400)
	abrirSite(t, c.orq, "aberto nesta missão")
	e := c.reg(c.r.WS)
	m := regOk(e.reg.Missoes())(t)[0]
	if _, x := c.deMissao(t, c.r.WS, "M1", 409); !strings.Contains(x, "entregou pronto") || c.arvore(c.r.WS).Missoes[0].Guardavel {
		t.Fatal(x)
	}
	td := regOk(e.timeDe(m))(t)
	entregar(c.ate(c.r.WS, td.Tasks["Textos"], "vivo"), "done")
	entregar(c.ate(c.r.WS, td.Tasks["Layout"], "vivo"), "blocked")
	// um ajudante de fora do time, com o mesmo nome de um membro
	id := strings.Fields(deve(t, c.orq, "c-prepare-task", map[string]any{"pedido": "Textos"}, "id: "))[1]
	deve(t, c.orq, "c-delegate", map[string]any{"id": id, "task": "# T\n\n## Objetivo\nRevisar\nos textos.\n\n## Contexto\nnada", "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo para")
	entregar(c.ate(c.r.WS, id, "vivo"), "done")
	if !c.arvore(c.r.WS).Missoes[0].Guardavel {
		t.Fatal("a árvore não diz que dá para guardar")
	}

	antes := nomesNoDisco(t, c.n.pastaTimes())
	v, _ := c.deMissao(t, c.r.WS, "M1", 200)
	x := v.Time
	if x.Nome != "Criar um site" || x.Serve != "Um site pequeno." || len(x.Membros) != 2 || x.Membros[0].Nome != "Textos" || x.Membros[0].Faz != "Escrever os textos." ||
		!slices.Equal(x.Membros[0].Muda, []string{`site\textos`}) || x.Membros[1].Nome != "Textos" || x.Membros[1].Faz != "Revisar os textos." || x.Membros[1].CLI != usoClaude || x.Membros[1].Modelo == "" {
		t.Fatalf("%+v", x)
	}
	plTem(t, strings.Join(v.Notas, "\n"), `com o time "Criar um site"`, "Ficou de fora Layout: travou", "Ficou de fora Conferência: não foi chamado", `ficou "só lê"`)
	if nomesNoDisco(t, c.n.pastaTimes()) != antes {
		t.Fatal("gravou antes de o dono salvar")
	}

	// o que a gravação recusaria chega como aviso, sem recusar: skill que sumiu e IA desligada
	td = regOk(e.timeDe(m))(t)
	td.Membros[0].Skills = []string{"sumiu"}
	if err := gravarJSON(e.arqTime(m), td); err != nil {
		t.Fatal(err)
	}
	v, _ = c.deMissao(t, c.r.WS, "M1", 200)
	if len(v.Avisos) != 1 || v.Avisos[0].Membro != 1 || v.Avisos[0].Campo != "skills" {
		t.Fatalf("%+v", v.Avisos)
	}
}
