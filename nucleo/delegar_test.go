package main

// Delegar com a tabela vazia, que é como todo mundo começa: resposta, comando e arquivos de antes de ela existir.

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestDelegarComATabelaVazia(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	const id = "001-contar-linhas"
	txt := deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Contar linhas"}, "id: ")
	if quer := "id: " + id + "\n\nEscreva a task no modelo abaixo (troque cada parêntese pelo conteúdo; caminhos completos) e chame " +
		"c-delegate(id, task, cli, modelo, effort; etapa, se for de uma frente). CLIs: claude. " +
		"A fila está desligada: veja a memória e o processador antes de abrir vários.\n\n" + strings.ReplaceAll(modeloTask, "{{ID}}", id); txt != quer {
		t.Fatalf("c-prepare-task:\n%s", txt)
	}
	args := map[string]any{"id": id, "task": "Contar.", "cli": "claude", "modelo": "", "effort": "low"}
	recusa(t, orq, "c-delegate", args, `modelo "" não existe. Use haiku, sonnet`)
	args["modelo"] = "haiku"
	if txt := deve(t, orq, "c-delegate", args, ""); txt != "A1 abrindo para "+id+" (claude/haiku/low). O aviso da entrega chega sozinho: não fique consultando." {
		t.Fatalf("c-delegate: %q", txt)
	}
	a := b.ate(r.WS, id, "vivo")
	b.n.fila.Wait() // o registro já diz vivo, mas o olá ainda grava o acesso.json

	dir := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", id)
	b.mu.Lock()
	cmd := b.cmds[0]
	b.mu.Unlock()
	quer := []string{"--session-id", cmd.Args[1], "--settings", filepath.Join(dir, "A1", "settings.json"), "--model", "haiku", "--effort", "low",
		"--dangerously-skip-permissions", "-n", a.SessaoNome, "Voce e o A1, ajudante da missao M1 no compasso (task " + id + "). " +
			"Chame a ferramenta c-my-task do MCP compasso-dev e siga o que ela devolver. Ao terminar, chame c-deliver.", "--disallowedTools", negadasClaude}
	if cmd.Exe != "claude" || !slices.Equal(cmd.Args, quer) {
		t.Fatalf("%s %q", cmd.Exe, cmd.Args)
	}
	var arqs []string
	_ = filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			rel, _ := filepath.Rel(dir, p)
			arqs = append(arqs, filepath.ToSlash(rel))
		}
		return err
	})
	if !slices.Equal(arqs, []string{"A1/acesso.json", "A1/settings.json", "task.md"}) || conteudo(t, filepath.Join(dir, "task.md")) != "Contar." {
		t.Fatal(arqs)
	}
	if s := conteudo(t, filepath.Join(dir, "A1", "settings.json")); strings.Contains(s, `"on"`) {
		t.Fatal(s)
	}
	txt = deve(t, conectar(t, b.srv.URL, b.projeto, fmt.Sprint(a.ID)), "c-my-task", nil, "Contar.")
	if !strings.Contains(txt, "diga o que precisa.\n- No fim: c-deliver(") {
		t.Fatal(txt)
	}
}
