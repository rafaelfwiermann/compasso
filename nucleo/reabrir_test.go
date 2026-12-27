package main

// Reabrir a conversa de um ajudante.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// Ajudante reaberto: mesmo agente e conversa, com o bloqueio, sem pergunta e sem mexer no task.md; e cada recusa.
func TestReabrirAjudante(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	reabrir := func(id int64) (int, string) {
		return b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": id})
	}
	recusado := func(id int64, texto string) {
		t.Helper()
		if cod, corpo := reabrir(id); cod != 409 || !strings.Contains(corpo, texto) || strings.Contains(corpo, "transição") {
			t.Fatalf("quero 409 com %q: %d %s", texto, cod, corpo)
		}
	}
	id := b.delegar(orq, "Contar linhas")
	a1 := b.ate(r.WS, id, "vivo")
	trans := b.sessao(r.WS, a1.ID, "aj-1", "startup")
	recusado(a1.ID, "A1 já está aberto")
	recusado(r.Agente, "é o orquestrador da M1")
	if cod, corpo := reabrir(999); cod != 404 {
		t.Fatal(cod, corpo)
	}
	aj := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a1.ID))
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "10 linhas"}, "Entregue")
	deve(t, orq, "c-result", map[string]any{"id": id}, "10 linhas")
	b.encerrar(r.WS, a1.ID)
	recusado(a1.ID, "o app não está conectado")
	b.espera(r.WS, a1.ID, "encerrado")

	evento := b.app()
	md := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id, "task.md")
	antes := conteudo(t, md)
	if cod, corpo := reabrir(a1.ID); cod != 200 || strings.TrimSpace(corpo) != fmt.Sprintf(`{"agente":%d,"estado":"abrindo"}`, a1.ID) {
		t.Fatal(cod, corpo)
	}
	ev := evento("abrir")
	quer := []string{"--resume", "aj-1", "--settings", filepath.Join(filepath.Dir(md), "A1", "settings.json"), "--model", "haiku", "--effort", "low",
		"--dangerously-skip-permissions", "-n", a1.SessaoNome, "--disallowedTools", negadasClaude}
	if ev.Agente != a1.ID || ev.Missao != 1 || ev.Comando == nil || !slices.Equal(ev.Comando.Args, quer) {
		t.Fatalf("evento abrir: %+v", ev)
	}
	if fs, _ := filepath.Glob(filepath.Join(filepath.Dir(md), "task*.md")); len(fs) != 1 || conteudo(t, md) != antes {
		t.Fatal("o task.md mudou:", fs)
	}
	if cod, corpo := b.ola(r.WS, a1.ID, b.processo(a1.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	deve(t, orq, "c-status", nil, "concluídas com ajudante aberto: A1 (task "+id+", reaberto)")
	deve(t, orq, "c-status", map[string]any{"concluidas": true}, id+" | done | A1 claude/haiku/low vivo (reaberto)")
	recusa(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "já tem A1 vivo")
	if conteudo(t, md) != antes {
		t.Fatal("o c-delegate recusado mexeu no task.md")
	}
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "11 linhas"}, "Entregue")
	deve(t, orq, "c-result", map[string]any{"id": id, "n": 2}, "11 linhas")

	// fechado, o c-close de novo só avisa o app para tirar o painel
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A1")
	b.espera(r.WS, a1.ID, "encerrado")
	evento("encerrado")
	deve(t, orq, "c-close", map[string]any{"id": id}, "A1 já estava encerrado")
	if ev := evento("encerrado"); ev.Agente != a1.ID {
		t.Fatalf("%+v", ev)
	}

	// outro assumiu a task
	deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "A2 abrindo")
	a2 := b.ate(r.WS, id, "vivo")
	recusado(a1.ID, "a task está com o A2")
	b.encerrar(r.WS, a2.ID)
	recusado(a2.ID, "A2 não tem conversa gravada")

	// c-close com o A2 atual: o A1, já encerrado, perde o painel junto
	deve(t, orq, "c-close", map[string]any{"id": id}, "A2 já estava encerrado")
	saiu := map[int64]bool{}
	for !saiu[a1.ID] || !saiu[a2.ID] {
		saiu[evento("encerrado").Agente] = true
	}
	for _, x := range []int64{a1.ID, a2.ID} {
		if a, err := b.reg(r.WS).reg.Agente(x); err != nil || a.FecharEm == "" {
			t.Fatal("sem pedido de fechamento:", a.Codigo(), err)
		}
	}

	// transcrição apagada: sem cópia recusa; com cópia, ela volta. O antigo reaberto e vivo o c-close não fecha.
	copia := filepath.Join(filepath.Dir(md), "A1", "sessoes", "aj-1.jsonl")
	guardada := conteudo(t, copia)
	if err := errors.Join(os.Remove(trans), os.Remove(copia)); err != nil {
		t.Fatal(err)
	}
	recusado(a1.ID, "a conversa do A1 não existe mais")
	escrever(t, copia, guardada)
	if cod, corpo := reabrir(a1.ID); cod != 200 || conteudo(t, trans) != guardada {
		t.Fatal(cod, corpo)
	}
	if cod, corpo := b.ola(r.WS, a1.ID, b.processo(a1.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	deve(t, orq, "c-close", map[string]any{"id": id}, "A1 segue aberto")
	if a, err := b.reg(r.WS).reg.Agente(a1.ID); err != nil || a.Estado != "vivo" || a.FecharEm != "" {
		t.Fatalf("o A1 reaberto foi mexido: %+v %v", a, err)
	}
	b.encerrar(r.WS, a1.ID)
	b.espera(r.WS, a1.ID, "encerrado")

	// outra CLI não retoma
	escrever(t, filepath.Join(b.projeto, ".compasso", "dev", "clis.json"), `{"claude":"codex {prompt}"}`)
	recusado(a1.ID, "só o claude")
}

// Um ajudante que caiu sem entregar volta com a task; e o que sobrou da abertura anterior não atinge a nova.
func TestReabrirNaoHerdaAAberturaVelha(t *testing.T) {
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Depois = rel.depois })
	r, orq := b.orq(pedidoOrq{})
	evento := b.app()
	id := b.delegar(orq, "Cair")
	a := b.ate(r.WS, id, "vivo")
	b.sessao(r.WS, a.ID, "aj-1", "startup")
	e := b.reg(r.WS)
	velha := b.n.abertura(e, a.ID)
	b.encerrar(r.WS, a.ID)
	b.espera(r.WS, a.ID, "encerrado")
	if tk, _ := e.reg.TaskPorCodigo(id); tk.Estado != "sem_entrega" {
		t.Fatal(tk.Estado)
	}

	// 1ª reabertura: ninguém dá olá, e o c-close a encerra antes do prazo dela
	reabrir := func() {
		t.Helper()
		if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": r.WS, "agente": a.ID}); cod != 200 {
			t.Fatal(cod, corpo)
		}
		evento("abrir")
	}
	reabrir()
	if tk, _ := e.reg.TaskPorCodigo(id); tk.Estado != "delegada" {
		t.Fatal(tk.Estado)
	}
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando A1")
	b.espera(r.WS, a.ID, "falhou")
	velhos := rel.armados(b.n.Prazo)
	// a hora da abertura não tem os milissegundos: este processo só é "de antes" 1 s depois de nascer
	time.Sleep(time.Until(procHora(inicioProc(os.Getpid())).Add(time.Second)))
	reabrir()
	for _, vence := range velhos { // o da 1ª inclusive, e não o da 2ª
		vence()
	}
	b.n.fila.Wait()
	if x := b.espera(r.WS, a.ID, "abrindo"); x.MotivoFim != "" {
		t.Fatalf("%+v", x)
	}
	// um processo de antes desta abertura não passa por ela
	if cod, corpo := b.ola(r.WS, a.ID, os.Getpid()); cod != 400 {
		t.Fatal(cod, corpo)
	}
	if cod, corpo := b.ola(r.WS, a.ID, b.processo(a.ID)); cod != 200 {
		t.Fatal(cod, corpo)
	}

	// o fim da 1ª abertura chega de novo, atrasado: nem encerra o reaberto nem o tira da conta
	um := 1
	b.n.fim(e, a.ID, velha, "saiu", &um)
	b.n.fila.Wait()
	if x := b.reg1(r.WS, a.ID); x.Estado != "vivo" {
		t.Fatalf("%+v", x)
	}
	v := b.n.vida
	conta := func() []string {
		v.mu.Lock()
		defer v.mu.Unlock()
		var ks []string
		for k := range v.vivos {
			if strings.HasPrefix(k, e.chave(a.ID)+"|") {
				ks = append(ks, k)
			}
		}
		return ks
	}
	if ks := conta(); !slices.Equal(ks, []string{b.n.abertura(e, a.ID).chave}) {
		t.Fatalf("conta de vivos: %q", ks)
	}
	b.encerrar(r.WS, a.ID)
	ate(t, "a conta zerar", func() bool { return len(conta()) == 0 })
}
