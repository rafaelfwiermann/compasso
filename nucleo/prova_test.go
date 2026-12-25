package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProvaPedida(t *testing.T) {
	arq := []string{"a.go"}
	passou := []RegProvaItem{{Rodou: "go test", Resultado: "ok", Passou: true}}
	for _, c := range []struct {
		nome, estado string
		p            RegProva
		recusa       bool
	}{
		{"só leitura", "done", RegProva{}, false},
		{"arquivo sem prova", "done", RegProva{Arquivos: arq}, true},
		{"arquivo em branco", "done", RegProva{Arquivos: []string{" "}}, false},
		{"prova em branco", "done", RegProva{Arquivos: arq, Provas: []RegProvaItem{{Rodou: " "}}}, true},
		{"nada em nao_conferi", "done", RegProva{Arquivos: arq, NaoConferi: "Nada."}, true},
		{"só nao_conferi", "done", RegProva{Arquivos: arq, NaoConferi: "não rodei: sem banco"}, false},
		{"com prova", "done", RegProva{Arquivos: arq, Provas: passou}, false},
		{"travou", "blocked", RegProva{Arquivos: arq}, false},
		{"falhou", "failed", RegProva{Arquivos: arq}, false},
	} {
		dir := t.TempDir()
		_, err := pedirProva(dir, c.estado, c.p.limpa())
		if errors.Is(err, errFaltaProva) != c.recusa {
			t.Errorf("%s: %v", c.nome, err)
		}
		// a segunda, igual, sempre passa: a marca está no disco, não na memória
		if p, err := pedirProva(dir, c.estado, c.p.limpa()); err != nil || c.recusa && p.NaoConferi == "" {
			t.Errorf("%s, de novo: %+v %v", c.nome, p, err)
		}
	}
	// sem onde marcar, não recusa: recusaria para sempre
	if _, err := pedirProva(filepath.Join(t.TempDir(), "não existe"), "done", RegProva{Arquivos: arq}); err != nil {
		t.Error(err)
	}
}

func TestProvaTextos(t *testing.T) {
	if avisoProva(nil)+avisoProva([]RegProva{{Arquivos: []string{"a"}}})+secaoProva(nil) != "" || provaNaArvore(nil) != nil ||
		provaNaArvore(&RegProva{Arquivos: []string{"a"}}) != nil {
		t.Error("sem prova declarada, nada aparece")
	}
	falha := RegProvaItem{Rodou: "npm test", Resultado: "2\nfalhas"}
	p := RegProva{Arquivos: []string{"a.go", "b.go"}, NaoConferi: "a tela", Provas: []RegProvaItem{{"go test", "ok", true}, falha, falha, falha, falha}}
	quero := "\n  prova: 1 de 5 passaram" + strings.Repeat(" · FALHOU: npm test → 2 falhas", 3) + " · e mais 1 · não conferiu: a tela"
	if s := avisoProva([]RegProva{p}); s != quero {
		t.Errorf("aviso: %q", s)
	}
	if s := avisoProva([]RegProva{{NaoConferi: "x"}}); s != "\n  prova: nenhuma · não conferiu: x" {
		t.Errorf("aviso: %q", s)
	}
	p.Provas = p.Provas[:2]
	if s := secaoProva(&p); s != "## Prova\n- passou: go test → ok\n- FALHOU: npm test → 2 falhas\n- não conferido: a tela\n- arquivos: a.go, b.go\n" {
		t.Errorf("seção: %q", s)
	}
	// os nomes que o app lê (ProvaTela, em app\src\comum\ipc.ts)
	if j, err := json.Marshal(arvoreTask{Prova: provaNaArvore(&p)}); err != nil || !strings.Contains(string(j), `"prova":{"passaram":1,"falharam":1,"ressalva":true}`) {
		t.Errorf("árvore: %s %v", j, err)
	}
}

// Pelo MCP: a recusa, a segunda chamada, o aviso, o c-result e a árvore.
func TestProvaEntrega(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	item := func(rodou, deu string, ok bool) map[string]any {
		return map[string]any{"rodou": rodou, "resultado": deu, "passou": ok}
	}
	arqs := []string{"a.go"}

	id := b.delegar(orq, "Mudar arquivo")
	aj := b.ajudante(r, id)
	deve(t, aj, "c-my-task", nil, "nao_conferi")
	// ajudante aberto antes da prova existir: chama sem os campos e passa
	deve(t, aj, "c-deliver", map[string]any{"estado": "done", "resumo": "Do jeito antigo.", "detalhes": "a.go"}, "Entregue (done)")
	if x := b.aviso(r.WS, r.Agente); strings.Contains(x, "prova") {
		t.Fatal("aviso sem prova declarada:", x)
	}
	if tk := b.arvore(r.WS).Missoes[0].Tasks[0]; tk.Prova != nil {
		t.Fatalf("%+v", tk.Prova)
	}
	sem := map[string]any{"estado": "done", "resumo": "Mudei.", "arquivos": arqs}
	recusa(t, aj, "c-deliver", sem, "não disse como conferiu")
	if es := regOk(b.reg(r.WS).reg.Entregas(1))(t); len(es) != 1 {
		t.Fatal("a recusada virou entrega")
	}
	deve(t, aj, "c-deliver", sem, "Entregue (done)")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "done — Mudei.\n  prova: nenhuma · não conferiu: o ajudante não disse como conferiu\n  → leia com c-result") {
		t.Fatal("aviso:", x)
	}

	id2 := b.delegar(orq, "Outra coisa")
	aj2 := b.ajudante(r, id2)
	deve(t, aj2, "c-deliver", map[string]any{"estado": "done", "resumo": "Só li.", "arquivos": arqs, "nao_conferi": "não rodei: sem banco"}, "Entregue")
	deve(t, orq, "c-status", nil, "prova: nenhuma · não conferiu: não rodei: sem banco")
	deve(t, aj2, "c-deliver", map[string]any{"estado": "done", "resumo": "Mudei.", "detalhes": strings.Repeat("texto longo\n", 2000), "arquivos": arqs,
		"provas": []any{item("go test", "ok", true), item("npm test", "2 falhas", false)}, "nao_conferi": "a tela"}, "Entregue")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "prova: 1 de 2 passaram · FALHOU: npm test → 2 falhas · não conferiu: a tela") {
		t.Fatal("aviso:", x)
	}
	if tk := b.arvore(r.WS).Missoes[0].Tasks[1]; tk.Prova == nil || *tk.Prova != (arvoreProva{1, 1, true}) {
		t.Fatalf("%+v", tk.Prova)
	}
	txt := deve(t, orq, "c-result", map[string]any{"id": id2}, "## Prova\n- passou: go test → ok\n- FALHOU: npm test → 2 falhas\n- não conferido: a tela\n- arquivos: a.go\n## Detalhes\n")
	if !strings.Contains(txt, "[cortado:") {
		t.Fatal("a entrega longa deveria vir cortada")
	}
	// sem o arquivo, a prova vem do banco
	if err := os.Remove(filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id2, "entrega-2.md")); err != nil {
		t.Fatal(err)
	}
	deve(t, orq, "c-result", map[string]any{"id": id2}, "- FALHOU: npm test → 2 falhas")
}
