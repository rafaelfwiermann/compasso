package main

// O time na árvore e o botão do dono: a situação de cada membro, chamar pelo mesmo caminho do orquestrador, o aviso a ele, a recusa
// em palavras do dono e o motivo de quem não abriu.

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTimeNaArvoreEOBotaoDoDono(t *testing.T) {
	c := novaCenaTabela(t, Tabela{})
	salvarTime(t, c.n, timeSite())
	e := c.reg(c.r.WS)
	missao := func() arvoreMissao { t.Helper(); return c.arvore(c.r.WS).Missoes[0] }
	chamar := func(membro string, cod int, contem string) {
		t.Helper()
		x, resp := c.post("/api/time/chamar", map[string]any{"ws": c.r.WS, "missao": "M1", "membro": membro})
		if x != cod || !strings.Contains(resp, contem) || strings.Contains(resp, "c-team") || strings.Contains(resp, "transição") {
			t.Fatalf("chamar %s: %d %s; quero %d com %q", membro, x, resp, cod, contem)
		}
	}
	if m := missao(); m.Time != nil || m.Agentes[0].CLI != usoClaude {
		t.Fatalf("sem time: %+v %+v", m.Time, m.Agentes)
	}
	chamar("Textos", 409, "não tem time aberto")

	abrirSite(t, c.orq, "aberto nesta missão")
	m := missao()
	a1, l := m.Time.Membros[0], m.Time.Membros[2]
	if m.Time.Nome != "Criar um site" || a1.Nome != "Textos" || a1.CLI != usoClaude || a1.Modelo != "sonnet" || a1.Agente == 0 || a1.Chamar ||
		l.Nome != "Conferência" || !l.Depois || !l.Chamar || l.Agente != 0 || l.Falha != "" || l.Abre {
		t.Fatalf("%+v", m.Time)
	}
	if a := m.Agentes[1]; a.Membro != "Textos" || a.CLI != usoClaude || m.Agentes[0].Membro != "" {
		t.Fatalf("%+v", m.Agentes)
	}
	chamar("Textos", 409, "Textos já foi chamado e está com o A1.")
	chamar("Ninguém", 400, "não tem")

	// chamado pelo dono: abre uma vez só, e o orquestrador é avisado
	chamar("Conferência", 200, "{}")
	chamar("Conferência", 409, "Conferência já foi chamado e está com o A3.")
	if x := missao().Time.Membros[2]; x.Agente == 0 || x.Chamar {
		t.Fatalf("%+v", x)
	}
	var avisos []string
	for _, p := range regOk(e.reg.Pendentes(c.r.Agente))(t) {
		avisos = append(avisos, p.Texto)
	}
	s := strings.Join(avisos, "\n")
	if !strings.HasPrefix(s, "O dono chamou Conferência pela tela, e o A3 está abrindo. Não chame de novo") {
		t.Fatalf("%q", s)
	}
	if r := semCodigo(s); r != "Você chamou Conferência, que está abrindo." {
		t.Fatal(r)
	}
	recusa(t, c.orq, "c-team", map[string]any{"chamar": "Conferência"}, "já foi chamado e está com o A3")

	// quem não abriu diz por quê, na árvore, e a nova tentativa que dá certo apaga o motivo
	td := regOk(e.timeDe(regOk(e.reg.Missoes())(t)[0]))(t)
	rm := regOk(e.reg.Missoes())(t)[0]
	task := filepath.Join(e.dirTask(rm, regOk(chamador{e, RegAgente{}, rm}.task(td.Tasks["Layout"]))(t)), "task.md")
	c.encerrar(c.r.WS, c.ate(c.r.WS, td.Tasks["Layout"], "vivo").ID)
	if err := os.Remove(task); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(task, 0o755); err != nil { // uma pasta no lugar do task.md: a delegação falha na hora
		t.Fatal(err)
	}
	chamar("Layout", 200, "{}") // o motivo fica no membro
	if x := missao().Time.Membros[1]; !strings.HasPrefix(x.Falha, "o Windows não deixou ler ou gravar ") || !strings.Contains(x.Falha, "task.md") || strings.Contains(x.Falha, "open ") || !x.Chamar {
		t.Fatalf("%+v", x)
	}
	if err := os.Remove(task); err != nil {
		t.Fatal(err)
	}
	chamar("Layout", 200, "{}")
	if x := missao().Time.Membros[1]; x.Falha != "" || x.Chamar {
		t.Fatalf("%+v", x)
	}

	// o que impede de abrir chega sem o prefixo de quem abre o time
	c.encerrar(c.r.WS, c.ate(c.r.WS, td.Tasks["Layout"], "vivo").ID)
	os.Remove(e.arqTime(rm))
	td.Membros[1].Skills = []string{"skill-que-nao-existe"}
	if err := gravarJSON(e.arqTime(rm), td); err != nil {
		t.Fatal(err)
	}
	x, resp := c.post("/api/time/chamar", map[string]any{"ws": c.r.WS, "missao": "M1", "membro": "Layout"})
	if x != 409 || strings.Contains(resp, "nada foi aberto") || !strings.Contains(resp, "skill-que-nao-existe") {
		t.Fatal(x, resp)
	}

	// o time.json estragado aparece na missão, e o resto da árvore segue
	escrever(t, e.arqTime(rm), "{")
	if m := missao(); m.Time == nil || !strings.Contains(m.Time.Erro, "não consegui ler o time") || len(m.Agentes) < 4 {
		t.Fatalf("%+v", m)
	}
}
