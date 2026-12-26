package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func linhasLog(t *testing.T, projeto string) []map[string]any {
	t.Helper()
	b, err := os.ReadFile(arqLog(projeto, time.Now()))
	if err != nil {
		t.Fatal(err)
	}
	var evs []map[string]any
	for _, l := range strings.Split(strings.TrimRight(string(b), "\n"), "\n") {
		var ev map[string]any
		if err := json.Unmarshal([]byte(l), &ev); err != nil {
			t.Fatalf("linha inválida %q: %v", l, err)
		}
		evs = append(evs, ev)
	}
	return evs
}

func TestLogConcorrente(t *testing.T) {
	projeto := t.TempDir()

	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			gravarLog(projeto, map[string]any{"ev": "tool", "task": fmt.Sprint("t", i), "texto": strings.Repeat("x", 300)})
		}(i)
	}
	wg.Wait()
	evs := linhasLog(t, projeto) // falha se alguma linha estiver misturada/partida
	if len(evs) != 50 {
		t.Fatalf("%d linhas, quero 50", len(evs))
	}
	if ts, _ := evs[0]["ts"].(string); !strings.HasSuffix(ts, "Z") || len(ts) != len("2026-12-21T18:40:02.113Z") {
		t.Fatal("ts:", ts)
	}
}

func TestLogMesesELegado(t *testing.T) {
	ant := agoraLog
	defer func() { agoraLog = ant }()
	projeto := t.TempDir()
	escrever(t, filepath.Join(dirNucleo(projeto), "log.1.jsonl"), `{"n":2}`+"\n")
	escrever(t, filepath.Join(dirNucleo(projeto), "log.jsonl"), `{"n":3}`+"\n")
	escrever(t, filepath.Join(dirEventos(projeto), "eventos-legado.jsonl"), `{"n":1}`+"\n")
	// grava o mês mais novo primeiro: a ordem da leitura é a dos meses, não a de criação
	for _, m := range []struct {
		n   int
		mes time.Month
		ano int
	}{{5, time.January, 2027}, {4, time.December, 2026}} {
		agoraLog = func() time.Time { return time.Date(m.ano, m.mes, 15, 0, 0, 0, 0, time.UTC) }
		gravarLog(projeto, map[string]any{"n": m.n})
	}
	for _, nome := range []string{"eventos-2026-12.jsonl", "eventos-2027-01.jsonl", ".gitignore"} {
		if _, err := os.Stat(filepath.Join(dirEventos(projeto), nome)); err != nil {
			t.Fatal(err)
		}
	}
	ls, err := lerLog(projeto, "", false, 0)
	if err != nil || len(ls) != 5 {
		t.Fatal(ls, err)
	}
	for i, l := range ls {
		if !strings.HasSuffix(l, fmt.Sprintf(`"n":%d}`, i+1)) {
			t.Fatal("fora de ordem:", ls)
		}
	}
}

func TestLogFerramentasEFiltro(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.mudar(`{"memoria_ligada":false}`) // ligada e sem o programa, cada agente aberto deixaria um erro
	projeto := b.projeto
	r, orq := b.orq(pedidoOrq{})
	id := "001-testar-log"
	deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Testar o log"}, "id: "+id)
	args := map[string]any{"id": id, "task": "SEGREDO-DA-TASK " + strings.Repeat("y", 1000), "cli": "gemini", "modelo": "haiku", "effort": "low"}
	recusa(t, orq, "c-delegate", args, "clis.json")
	args["cli"] = "claude"
	deve(t, orq, "c-delegate", args, "abrindo")
	a := b.ate(r.WS, id, "vivo")
	deve(t, conectar(t, b.srv.URL, projeto, fmt.Sprint(a.ID)), "c-deliver", map[string]any{"estado": "done", "resumo": "feito"}, "Entregue")
	deve(t, orq, "c-close", map[string]any{"id": "001"}, "fechando")
	b.ate(r.WS, id, "encerrado")
	deve(t, orq, "c-status", nil, id)
	b.parar() // nada mais grava

	if b, _ := os.ReadFile(arqLog(projeto, time.Now())); strings.Contains(string(b), "SEGREDO-DA-TASK") {
		t.Fatal("texto da task foi para o log")
	}
	var erroDelegate, aberto, fechado, aviso, status bool
	for _, ev := range linhasLog(t, projeto) {
		switch {
		case ev["ev"] == "tool" && ev["tool"] == "c-delegate" && ev["ok"] == false:
			x := ev["args"].(map[string]any)
			erroDelegate = strings.Contains(ev["erro"].(string), "clis.json") && ev["task"] == id &&
				x["task_len"] == float64(len(args["task"].(string))) && x["modelo"] == "haiku"
		case ev["ev"] == "agente" && ev["acao"] == "vivo" && ev["task"] == id:
			aberto = ev["pid"] == float64(a.PID) && ev["agente"] == a.SessaoNome && ev["erro"] == nil
		case ev["ev"] == "agente" && ev["acao"] == "encerrado" && ev["task"] == id:
			fechado = ev["motivo"] == "c-close" && ev["codigo"] == float64(1)
		case ev["ev"] == "aviso":
			aviso = ev["estado"] == "done" && ev["task"] == id
		case ev["ev"] == "tool" && ev["tool"] == "c-status" && ev["ok"] == true:
			status = true
		}
	}
	if !erroDelegate || !aberto || !fechado || !aviso || !status {
		t.Fatalf("eventos faltando: erro=%v aberto=%v fechado=%v aviso=%v status=%v", erroDelegate, aberto, fechado, aviso, status)
	}

	// filtros
	gravarLog(projeto, map[string]any{"ev": "tool", "tool": "c-result", "task": "outra", "ok": false, "erro": "x"})
	if ls, _ := lerLog(projeto, "", true, 50); len(ls) != 2 {
		t.Fatalf("-erros: %d linhas, quero 2: %v", len(ls), ls)
	}
	if ls, _ := lerLog(projeto, "outra", false, 50); len(ls) != 1 || !strings.Contains(ls[0], `"outra"`) {
		t.Fatal("-task:", ls)
	}
	ls, _ := lerLog(projeto, id, false, 2)
	if len(ls) != 2 {
		t.Fatalf("-n 2: %d linhas", len(ls))
	}
	all, _ := lerLog(projeto, id, false, 0)
	if ls[1] != all[len(all)-1] || ls[0] != all[len(all)-2] {
		t.Fatal("-n deveria devolver as últimas")
	}
	if b, _ := os.ReadFile(arqLog(projeto, time.Now())); testing.Verbose() {
		t.Log("\n" + string(b))
	}
}

func TestLogCanalDev(t *testing.T) {
	defer func(c string) { canalLog = c }(canalLog)
	projeto := t.TempDir()
	canalLog = ""
	gravarLog(projeto, map[string]any{"n": 1})
	canalLog = "dev"
	gravarLog(projeto, map[string]any{"n": 2})
	if _, err := os.Stat(filepath.Join(projeto, ".compasso", "dev", "eventos-"+time.Now().UTC().Format("2006-01")+".jsonl")); err != nil {
		t.Fatal(err)
	}
	for canal, quero := range map[string]string{"": `"n":1}`, "dev": `"n":2}`} {
		canalLog = canal
		if ls, err := lerLog(projeto, "", false, 0); err != nil || len(ls) != 1 || !strings.HasSuffix(ls[0], quero) {
			t.Fatalf("canal %q: %v %v", canal, ls, err)
		}
	}
}
