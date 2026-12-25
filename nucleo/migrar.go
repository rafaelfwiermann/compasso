package main

// Migração para a v2 (docs/arquitetura-v2.md, 8.1 e D5): o <projeto>\.nucleo vira linhas no registro e arquivos em
// .compasso\missoes\; o .nucleo e o que é do harness antigo vão para .compasso\legado\. Nada é apagado.

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Migracao é o que foi feito; tudo vazio = não havia o que fazer.
type Migracao struct {
	Tasks, Entregas int
	Movidos         []string // caminhos de origem, relativos ao projeto
	Ficou           []string // o que ficou no lugar ou não foi importado, e por quê
}

// migHarness: os nomes que o orq.ps1 e o compasso.exe antigo gravam na raiz do .compasso (vale também "<nome>.*":
// travas e temporários). Lista fechada: nome desconhecido fica onde está. A pasta workflows não entra: hoje é a dos
// workflows do projeto.
var migHarness = []string{"projeto.json", "workspace.json", "config.json", "migracao.json", "catalogo.yaml",
	"caixa.jsonl", "caixa.cursor", "decisor-log.jsonl", "varredura.json", "mass_death.json", "despacho",
	"tasks", "contexto", "sessoes-orq"}

var reMissaoV2 = regexp.MustCompile(`^M[0-9]+$`)

func migDoHarness(nome string) bool {
	nome = strings.ToLower(nome)
	return slices.ContainsFunc(migHarness, func(h string) bool { return nome == h || strings.HasPrefix(nome, h+".") })
}

func migExiste(c string) bool { _, err := os.Lstat(c); return err == nil }

// migVivo recusa a migração com worker ou orquestrador do núcleo antigo de pé.
func migVivo(velho string) error {
	arqs := []string{filepath.Join(velho, "janela-wt.pid"), filepath.Join(velho, "orquestrador.pid")}
	ents, err := os.ReadDir(filepath.Join(velho, "tasks"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	for _, e := range ents {
		arqs = append(arqs, filepath.Join(velho, "tasks", e.Name(), "pid"))
	}
	for _, a := range arqs {
		info, err := os.Stat(a)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		b, err := os.ReadFile(a)
		if err != nil {
			return err
		}
		pid, _ := strconv.Atoi(strings.TrimSpace(strings.TrimPrefix(string(b), "\uFEFF")))
		if pid <= 0 {
			continue
		}
		// processo criado depois do arquivo = pid reaproveitado pelo Windows
		if ini := inicioProc(pid); ini != 0 && !procHora(ini).After(info.ModTime().Add(2*time.Second)) {
			return fmt.Errorf("feche os workers do núcleo antigo antes: pid %d vivo (%s)", pid, a)
		}
	}
	return nil
}

// migrar leva o projeto para a v2. Rodar de novo não faz nada; rodada interrompida é completada.
func migrar(projeto string, reg *Registro) (m Migracao, err error) {
	velho := dirNucleo(projeto)
	dir := dirEventos(projeto)
	legado := filepath.Join(dir, "legado")
	if err := migVivo(velho); err != nil {
		return m, err
	}

	mover := func(de, para string) error {
		rel, err := filepath.Rel(projeto, de)
		if err != nil {
			return err
		}
		if migExiste(para) {
			m.Ficou = append(m.Ficou, rel+": já existe no legado")
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(para), 0o755); err != nil {
			return err
		}
		if err := os.Rename(de, para); err != nil {
			return fmt.Errorf("mover %s (feche o que estiver aberto lá e rode de novo): %w", rel, err)
		}
		m.Movidos = append(m.Movidos, rel)
		return nil
	}

	if migExiste(velho) {
		var feito int
		if err := reg.db.QueryRow("SELECT count(*) FROM agente WHERE motivo_fim = 'importado'").Scan(&feito); err != nil {
			return m, err
		}
		if feito == 0 {
			// arquivos antes das linhas: a marca só é gravada com tudo copiado
			if err := migArquivos(velho, dir); err != nil {
				return m, err
			}
			if err := migImportar(projeto, reg, &m); err != nil {
				return Migracao{}, fmt.Errorf("importar %s: %w", velho, err)
			}
		}
		if err := mover(velho, filepath.Join(legado, "nucleo")); err != nil {
			return m, err
		}
	}

	ents, err := os.ReadDir(dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return m, err
	}
	for _, e := range ents {
		if migDoHarness(e.Name()) {
			if err := mover(filepath.Join(dir, e.Name()), filepath.Join(legado, "harness", e.Name())); err != nil {
				return m, err
			}
		}
	}
	// missoes\ é dividida: a v2 usa M<n>; o compasso.exe antigo usava o nome da missão
	missoes, err := os.ReadDir(filepath.Join(dir, "missoes"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return m, err
	}
	for _, e := range missoes {
		de := filepath.Join(dir, "missoes", e.Name())
		antiga := !reMissaoV2.MatchString(e.Name()) || migExiste(filepath.Join(de, "missao.json")) ||
			migExiste(filepath.Join(de, "orquestrador.json")) || migExiste(filepath.Join(de, "caixa.jsonl"))
		if antiga {
			if err := mover(de, filepath.Join(legado, "harness", "missoes", e.Name())); err != nil {
				return m, err
			}
		}
	}
	if len(m.Movidos) > 0 {
		// também cria o .compasso\.gitignore se faltar
		gravarLog(projeto, map[string]any{"ev": "migracao", "tasks": m.Tasks, "entregas": m.Entregas, "movidos": m.Movidos})
	}
	return m, nil
}

// migArquivos: os logs juntos em eventos-legado.jsonl (log.1 primeiro) e o clis.json no lugar novo.
func migArquivos(velho, dir string) error {
	var juntos bytes.Buffer
	for _, nome := range []string{"log.1.jsonl", "log.jsonl"} {
		b, err := os.ReadFile(filepath.Join(velho, nome))
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		juntos.Write(b)
		if len(b) > 0 && b[len(b)-1] != '\n' {
			juntos.WriteByte('\n')
		}
	}
	if juntos.Len() > 0 {
		// sobrescreve: só a migração escreve este arquivo, e os originais seguem inteiros
		if err := migGravar(filepath.Join(dir, "eventos-legado.jsonl"), juntos.Bytes()); err != nil {
			return err
		}
	}
	if clis := filepath.Join(dir, "clis.json"); !migExiste(clis) {
		return migCopiar(filepath.Join(velho, "clis.json"), clis)
	}
	return nil
}

func migGravar(para string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(para), 0o755); err != nil {
		return err
	}
	return os.WriteFile(para, b, 0o644)
}

// migCopiar: origem que não existe não é erro.
func migCopiar(de, para string) error {
	b, err := os.ReadFile(de)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return migGravar(para, b)
}

type migStatus struct {
	Pedido     string `json:"pedido"`
	Estado     string `json:"estado"`
	CLI        string `json:"cli"`
	Modelo     string `json:"modelo"`
	Effort     string `json:"effort"`
	Atualizada string `json:"atualizada"`
}

type migEntrega struct{ de, estado, resumo, em string }

var (
	reMigStatus = regexp.MustCompile(`(?m)^## Status: *(done|blocked|failed)\s*$`)
	reMigResumo = regexp.MustCompile(`(?ms)^## Resumo\r?\n(.*?)(?:^## Detalhes|\z)`)
)

// migEntregas: result-<data>.md em ordem e o result.md (o atual) por último.
func migEntregas(pasta string) ([]migEntrega, error) {
	arqs, err := filepath.Glob(filepath.Join(pasta, "result-*.md")) // já vem em ordem de nome
	if err != nil {
		return nil, err
	}
	var out []migEntrega
	for _, a := range append(arqs, filepath.Join(pasta, "result.md")) {
		info, err := os.Stat(a)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		b, err := os.ReadFile(a)
		if err != nil {
			return nil, err
		}
		e := migEntrega{de: a, em: info.ModTime().Format(time.RFC3339)}
		if s := reMigStatus.FindSubmatch(b); s != nil {
			e.estado = string(s[1])
		}
		if s := reMigResumo.FindSubmatch(b); s != nil {
			e.resumo = strings.TrimSpace(string(s[1]))
		}
		out = append(out, e)
	}
	return out, nil
}

// migImportar grava tudo numa transação; os arquivos copiados dentro dela são poucos e pequenos, e ninguém mais usa o
// banco durante a migração.
func migImportar(projeto string, reg *Registro, m *Migracao) error {
	velho := dirNucleo(projeto)
	ents, err := os.ReadDir(filepath.Join(velho, "tasks")) // em ordem de nome, que é a de num
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	ws := slug(filepath.Base(projeto), "projeto")
	return regTx(reg.db, func(tx *sql.Tx) error {
		var tasks, missao int
		if err := tx.QueryRow("SELECT (SELECT count(*) FROM task), (SELECT COALESCE(MAX(num),0)+1 FROM missao)").Scan(&tasks, &missao); err != nil {
			return err
		}
		if tasks > 0 {
			return errors.New("o registro já tem tasks: a migração roda antes do primeiro uso da v2")
		}
		inserir := func(q string, args ...any) (int64, error) {
			res, err := tx.Exec(q, args...)
			if err != nil {
				return 0, err
			}
			return res.LastInsertId()
		}
		agoraM := agora()
		missaoID, err := inserir("INSERT INTO missao (num, nome, criada_em) VALUES (?, 'Antes das missões', ?)", missao, agoraM)
		if err != nil {
			return err
		}
		agente := func(papel, prefixo string, num int, pai, task any, st migStatus, em string) (int64, error) {
			letra := strings.ToUpper(prefixo[:1])
			return inserir("INSERT INTO agente (missao_id, papel, num, pai_id, task_id, sessao_nome, terminal, cli, modelo, effort, estado, motivo_fim, criado_em, fim_em) "+
				"VALUES (?,?,?,?,?,?,'wt',?,?,?,'encerrado','importado',?,?)",
				missaoID, papel, num, pai, task, fmt.Sprintf("%s-%s-M%d-%s%d", prefixo, ws, missao, letra, num),
				regNulo(st.CLI), regNulo(st.Modelo), regNulo(st.Effort), em, em)
		}
		orq, err := agente("orquestrador", "orq", 1, nil, nil, migStatus{}, agoraM)
		if err != nil {
			return err
		}

		usados, maior, ajudantes := map[int]bool{}, 0, 0
		for _, e := range ents {
			if n, err := strconv.Atoi(strings.SplitN(e.Name(), "-", 2)[0]); err == nil {
				maior = max(maior, n)
			}
		}
		for _, ent := range ents {
			id := ent.Name()
			pasta := filepath.Join(velho, "tasks", id)
			var st migStatus
			if err := lerJSON(filepath.Join(pasta, "status.json"), &st); err != nil {
				m.Ficou = append(m.Ficou, id+": sem status.json legível, não importada")
				continue
			}
			entregas, err := migEntregas(pasta)
			if err != nil {
				return err
			}
			estado, motivo := st.Estado, ""
			switch estado {
			case "preparada", "done", "blocked", "failed":
			case "fila", "cancelada":
				estado = "preparada"
			default: // aberta
				estado, motivo = "sem_entrega", "importada sem result.md"
				if migExiste(filepath.Join(pasta, "result.md")) {
					if ult := entregas[len(entregas)-1].estado; ult != "" {
						estado, motivo = ult, ""
					}
				}
			}
			num, err := strconv.Atoi(strings.SplitN(id, "-", 2)[0])
			if err != nil || num <= 0 || usados[num] {
				maior++
				num = maior
			}
			usados[num] = true
			em := st.Atualizada
			if em == "" {
				em = agoraM
			}
			taskID, err := inserir("INSERT INTO task (num, codigo, missao_id, criada_por, pedido, estado, motivo, criada_em, atualizada_em) VALUES (?,?,?,?,?,?,?,?,?)",
				num, id, missaoID, orq, st.Pedido, estado, regNulo(motivo), em, em)
			if err != nil {
				return fmt.Errorf("task %s: %w", id, err)
			}
			m.Tasks++

			destino := filepath.Join(dirEventos(projeto), "missoes", fmt.Sprintf("M%d", missao), "tasks", id)
			if err := migCopiar(filepath.Join(pasta, "task.md"), filepath.Join(destino, "task.md")); err != nil {
				return err
			}
			run := filepath.Join(pasta, "run.ps1")
			if !migExiste(run) && len(entregas) == 0 {
				continue // nunca delegada
			}
			ajudantes++
			aj, err := agente("ajudante", "aj", ajudantes, orq, taskID, st, em)
			if err != nil {
				return fmt.Errorf("ajudante de %s: %w", id, err)
			}
			if err := migCopiar(run, filepath.Join(destino, fmt.Sprintf("A%d", ajudantes), "run.ps1")); err != nil {
				return err
			}
			for i, ent := range entregas {
				if ent.estado == "" { // result fora do formato
					ent.estado = "done"
					if estado == "blocked" || estado == "failed" {
						ent.estado = estado
					}
				}
				// já lida: senão o briefing do próximo orquestrador traria o histórico inteiro como novidade
				if _, err := inserir("INSERT INTO entrega (task_id, ajudante_id, n, estado, resumo, em, lida_em, lida_por) VALUES (?,?,?,?,?,?,?,?)",
					taskID, aj, i+1, ent.estado, ent.resumo, ent.em, ent.em, orq); err != nil {
					return err
				}
				if err := migCopiar(ent.de, filepath.Join(destino, fmt.Sprintf("entrega-%d.md", i+1))); err != nil {
					return err
				}
				m.Entregas++
			}
		}
		return nil
	})
}
