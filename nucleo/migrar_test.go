package main

import (
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

const migMorto = "999999999"

func migEscrever(t *testing.T, raiz string, arqs map[string]string) {
	t.Helper()
	for rel, conteudo := range arqs {
		c := filepath.Join(raiz, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(c), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(c, []byte(conteudo), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// migFoto: arquivo → conteúdo, fora o banco.
func migFoto(t *testing.T, raiz string) map[string]string {
	t.Helper()
	out := map[string]string{}
	err := filepath.WalkDir(raiz, func(c string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), "compasso.db") {
			return err
		}
		b, err := os.ReadFile(c)
		rel, _ := filepath.Rel(raiz, c)
		out[filepath.ToSlash(rel)] = string(b)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// migFixture copia a forma do .nucleo e do .compasso reais.
func migFixture(t *testing.T) (string, *Registro, map[string]string) {
	t.Helper()
	p := t.TempDir()
	status := func(estado string) string {
		return `{"pedido":"p","estado":"` + estado + `","cli":"claude","modelo":"opus","effort":"high","atualizada":"2026-12-21T15:49:35-03:00"}`
	}
	result := func(estado, resumo string) string {
		return "# Resultado — x\n## Status: " + estado + "\n## Resumo\n" + resumo + "\n## Detalhes\nd\n"
	}
	migEscrever(t, p, map[string]string{
		".nucleo/clis.json":                              `{"claude":"claude"}`,
		".nucleo/janela-wt.pid":                          migMorto,
		".nucleo/orquestrador.md":                        "orq",
		".nucleo/orquestrador.ps1":                       "ps",
		".nucleo/paineis.json":                           "{}",
		".nucleo/log.1.jsonl":                            `{"ts":"1","ev":"a"}`, // sem \n no fim
		".nucleo/log.jsonl":                              `{"ts":"2","ev":"b"}` + "\n",
		".nucleo/tasks/001-um/status.json":               status("done"),
		".nucleo/tasks/001-um/task.md":                   "task um",
		".nucleo/tasks/001-um/run.ps1":                   "run um",
		".nucleo/tasks/001-um/pid":                       migMorto,
		".nucleo/tasks/001-um/result-20261221-100000.md": result("blocked", "primeira"),
		".nucleo/tasks/001-um/result.md":                 result("done", "segunda"),
		".nucleo/tasks/002-dois/status.json":             status("aberta"),
		".nucleo/tasks/002-dois/run.ps1":                 "run dois",
		".nucleo/tasks/003-tres/status.json":             status("aberta"),
		".nucleo/tasks/003-tres/result.md":               result("failed", "r3"),
		".nucleo/tasks/004-quatro/status.json":           status("fila"),
		".nucleo/tasks/005-cinco/task.md":                "sem status",

		".compasso/.gitignore":                          "*\n",
		".compasso/projeto.json":                        "{}",
		".compasso/config.json":                         "{}",
		".compasso/caixa.jsonl":                         "c",
		".compasso/decisor-log.jsonl":                   "d",
		".compasso/varredura.json":                      "{}",
		".compasso/contexto/a.md":                       "a",
		".compasso/sessoes-orq/rotacoes.jsonl":          "r",
		".compasso/tasks/001-02-inventario/status.json": "{}",
		".compasso/workflows/w.yaml":                    "w",
		".compasso/missoes/app-v1/missao.json":          "{}",
		".compasso/missoes/M7/missao.md":                "v2",
		".compasso/wt/paineis-M1.json":                  "v2",
		".compasso/dev/x":                               "v2",
		".compasso/desconhecido.txt":                    "?",
	})
	reg := regOk(abrirRegistro(filepath.Join(p, ".compasso", "compasso.db")))(t)
	t.Cleanup(func() { reg.Fechar() })
	return p, reg, migFoto(t, p)
}

func TestMigrar(t *testing.T) {
	p, reg, antes := migFixture(t)
	m := regOk(migrar(p, reg))(t)
	if m.Tasks != 4 || m.Entregas != 3 || len(m.Ficou) != 1 {
		t.Fatalf("resumo: %+v", m)
	}
	depois := migFoto(t, p)

	// nada apagado: cada original está no lugar ou no legado, com o mesmo conteúdo
	ficam := map[string]bool{".compasso/.gitignore": true, ".compasso/missoes/M7/missao.md": true,
		".compasso/wt/paineis-M1.json": true, ".compasso/dev/x": true, ".compasso/desconhecido.txt": true,
		".compasso/workflows/w.yaml": true} // os do projeto valem hoje
	for rel, conteudo := range antes {
		novo := rel
		if r, ok := strings.CutPrefix(rel, ".nucleo/"); ok {
			novo = ".compasso/legado/nucleo/" + r
		} else if !ficam[rel] {
			novo = ".compasso/legado/harness/" + strings.TrimPrefix(rel, ".compasso/")
		}
		if depois[novo] != conteudo {
			t.Errorf("%s devia estar em %s", rel, novo)
		}
	}
	if migExiste(dirNucleo(p)) {
		t.Error(".nucleo continua no lugar")
	}
	base := ".compasso/missoes/M1/tasks/001-um/"
	for novo, velho := range map[string]string{
		base + "task.md":      ".nucleo/tasks/001-um/task.md",
		base + "A1/run.ps1":   ".nucleo/tasks/001-um/run.ps1",
		base + "entrega-1.md": ".nucleo/tasks/001-um/result-20261221-100000.md",
		base + "entrega-2.md": ".nucleo/tasks/001-um/result.md",
		".compasso/clis.json": ".nucleo/clis.json",
	} {
		if depois[novo] != antes[velho] {
			t.Errorf("%s != %s", novo, velho)
		}
	}

	ms := regOk(reg.Missoes())(t)
	if len(ms) != 1 || ms[0].Num != 1 {
		t.Fatalf("missões: %+v", ms)
	}
	var estados []string
	tasks := regOk(reg.Tasks(0))(t)
	for _, tk := range tasks {
		estados = append(estados, tk.Codigo+"="+tk.Estado)
	}
	if want := []string{"001-um=done", "002-dois=sem_entrega", "003-tres=failed", "004-quatro=preparada"}; !reflect.DeepEqual(estados, want) {
		t.Fatalf("estados %v", estados)
	}
	var agentes []string
	for _, a := range regOk(reg.Agentes(0))(t) {
		agentes = append(agentes, a.Codigo()+" "+a.Estado+" "+a.MotivoFim+" "+a.Modelo)
	}
	if want := []string{"O1 encerrado importado ", "A1 encerrado importado opus", "A2 encerrado importado opus", "A3 encerrado importado opus"}; !reflect.DeepEqual(agentes, want) {
		t.Fatalf("agentes %v", agentes)
	}
	es := regOk(reg.Entregas(tasks[0].ID))(t)
	if len(es) != 2 || es[0].Estado != "blocked" || es[1].Resumo != "segunda" || len(regOk(reg.EntregasNaoLidas(0))(t)) != 0 {
		t.Fatalf("entregas %+v", es)
	}

	if got := depois[".compasso/eventos-legado.jsonl"]; got != `{"ts":"1","ev":"a"}`+"\n"+`{"ts":"2","ev":"b"}`+"\n" {
		t.Errorf("legado: %q", got)
	}
	linhas := regOk(lerLog(p, "", false, 0))(t)
	if len(linhas) != 3 || !strings.Contains(linhas[2], `"migracao"`) { // a, b e o evento da própria migração
		t.Errorf("log: %v", linhas)
	}

	// 2ª execução: nada muda
	de := migFoto(t, p)
	m2 := regOk(migrar(p, reg))(t)
	if !reflect.DeepEqual(m2, Migracao{}) || !reflect.DeepEqual(de, migFoto(t, p)) || len(regOk(reg.Tasks(0))(t)) != 4 {
		t.Errorf("2ª execução mudou algo: %+v", m2)
	}
}

func TestMigrarPidVivo(t *testing.T) {
	for _, arq := range []string{".nucleo/tasks/001-um/pid", ".nucleo/janela-wt.pid"} {
		p, reg, _ := migFixture(t)
		migEscrever(t, p, map[string]string{arq: "\uFEFF" + strconv.Itoa(os.Getpid()) + "\r\n"})
		antes := migFoto(t, p)
		if _, err := migrar(p, reg); err == nil || !strings.Contains(err.Error(), "vivo") {
			t.Fatalf("%s: devia recusar, veio %v", arq, err)
		}
		if !reflect.DeepEqual(antes, migFoto(t, p)) || len(regOk(reg.Missoes())(t)) != 0 {
			t.Errorf("%s: recusou mas mexeu", arq)
		}
	}
}
