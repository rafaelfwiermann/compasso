package main

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

// ---------- 3ª migração ----------

func regMigV2() []string { return []string{regProjetoV1(), regEsquema2} }

// regDadosV2: pelo menos uma linha em cada tabela da versão 2, com agente em cada estado, nulos, acento e aspas.
const regDadosV2 = `
INSERT INTO projeto VALUES (1, 'w-1', '2026-12-20T10:00:00-03:00');
INSERT INTO missao VALUES (1, 1, 'Migração d''água', 'objetivo', 'ativa', '2026-12-20T10:00:00-03:00', NULL, NULL),
	(2, 2, 'Outra', '', 'concluida', '2026-12-20T11:00:00-03:00', '2026-12-21T11:00:00-03:00', NULL);
INSERT INTO agente (id, missao_id, papel, num, sessao_nome, terminal, estado, pid, inicio_proc, criado_em, vivo_em)
	VALUES (1, 1, 'orquestrador', 1, 'orq-p-M1-O1', 'app', 'vivo', 10, 134000000000000000, 'c1', 'v1');
INSERT INTO frente VALUES (1, 1, 1, 'Fila', 'padrao', 0, 'f1');
INSERT INTO etapa VALUES (1, 1, 1, 1, 'Banco', 'migra', '{"passo":"é"}', 'aberta', NULL, NULL), (2, 1, 2, 2, 'Tela', '', NULL, 'feita', 'nota', 'e2');
INSERT INTO task (id, num, codigo, nome, missao_id, criada_por, pedido, estado, motivo, criada_em, atualizada_em, etapa_id) VALUES
	(1, 1, '001-a', '', 1, 1, 'pedido
em duas linhas', 'delegada', NULL, 't1', 't1', 1),
	(2, 2, '002-b', 'nome', 1, 1, 'b', 'done', NULL, 't2', 't2', NULL),
	(3, 3, '003-c', '', 1, NULL, 'c', 'sem_entrega', 'A3 não abriu (prazo)', 't3', 't3', NULL);
INSERT INTO agente (id, missao_id, papel, num, nome, pai_id, task_id, sessao_nome, terminal, cli, modelo, effort, estado, pid, inicio_proc,
	codigo_saida, motivo_fim, fechar_em, inbox, criado_em, vivo_em, fim_em, linha, escolha, conta) VALUES
	(2, 1, 'ajudante', 1, '', 1, 1, 'aj-p-M1-A1', 'app', 'claude', 'opus', 'high', 'abrindo', NULL, NULL, NULL, NULL, NULL, NULL, 'c2', NULL, NULL, '', NULL, ''),
	(3, 1, 'ajudante', 2, 'apelido', 1, 2, 'aj-p-M1-A2', 'wt', 'claude', 'sonnet', 'low', 'encerrado', 12, 5, 0, 'c-close', 'f3', 'inbox', 'c3', 'v3', 'x3', 'linha', '{"a":1}', 'conta'),
	(4, 1, 'ajudante', 3, '', 1, 3, 'aj-p-M1-A3', 'wt', NULL, NULL, NULL, 'falhou', NULL, NULL, NULL, 'prazo', NULL, NULL, 'c4', NULL, 'x4', '', NULL, '');
INSERT INTO sessao VALUES (1, 3, 's-1', 'startup', 'C:\João da Silva\s-1.jsonl', 'copia', 'sonnet', 'a1', 'x1', 'fim', 'k1', 123), (2, 1, 's-2', 'resume', '', NULL, NULL, 'a2', NULL, NULL, NULL, NULL);
INSERT INTO entrega VALUES (1, 2, 3, 1, 'done', 'feito', 'e1', NULL, NULL, '{"ok":true}'), (2, 2, 3, 2, 'done', 'de novo', 'e2', 'l2', 1, NULL);
INSERT INTO mensagem VALUES (1, 1, 3, NULL, 'entrega', 2, '[orq:002] done', 'm1', NULL, NULL, NULL), (2, 1, NULL, 1, 'texto', NULL, 'oi', 'm2', 'm3', 1, 'rewake');
INSERT INTO pergunta VALUES (1, 1, 1, 1, 'pergunta', 'dono', 'qual?', '["a","b"]', 'a', 0, 'p1', 'p2', 0, '', NULL, NULL, NULL, NULL);
`

// regV2 cria um banco na versão 2 com regDadosV2 e o deixa aberto (o dado ainda no WAL).
func regV2(t *testing.T) (string, *sql.DB) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "compasso.db")
	db := regOk(regAbrir(p, regMigV2()))(t)
	t.Cleanup(func() { db.Close() })
	regOk(db.Exec(regDadosV2))(t)
	return p, db
}

func regTextos(t *testing.T, db *sql.DB, consulta string, args ...any) []string {
	t.Helper()
	return regOk(regLinhas(db, func(s *string) []any { return []any{s} }, consulta, args...))(t)
}

// regConteudo: tabela → linhas inteiras, com os tipos. Fora as colunas das migrações seguintes, para comparar com a antiga.
func regConteudo(t *testing.T, db *sql.DB) map[string][]string {
	t.Helper()
	out := map[string][]string{}
	for _, tab := range regTextos(t, db, "SELECT name FROM sqlite_master WHERE type = 'table'") {
		cols := regTextos(t, db, "SELECT 'quote(' || name || ')' FROM pragma_table_info(?) WHERE name NOT IN ('fila_em','ideia','espera','pausado_em','pausa_falha') ORDER BY cid", tab)
		out[tab] = regTextos(t, db, "SELECT "+strings.Join(cols, "||'|'||")+" FROM "+tab+" ORDER BY rowid")
	}
	return out
}

func regIntegro(t *testing.T, db *sql.DB) {
	t.Helper()
	if s := regTextos(t, db, "PRAGMA integrity_check"); !reflect.DeepEqual(s, []string{"ok"}) {
		t.Fatalf("integrity_check: %v", s)
	}
	if s := regTextos(t, db, `SELECT "table" || ' ' || COALESCE(rowid,'') FROM pragma_foreign_key_check`); len(s) != 0 {
		t.Fatalf("foreign_key_check: %v", s)
	}
}

// regMigrou abre p com o código atual e confere que chegou à última versão com o mesmo conteúdo e ninguém na fila.
func regMigrou(t *testing.T, p string, antes map[string][]string) {
	t.Helper()
	r := regOk(abrirRegistro(p))(t)
	defer r.Fechar()
	if v, _ := regVersao(t, p); v != len(regMigracoesProjeto()) {
		t.Fatalf("versão %d", v)
	}
	if depois := regConteudo(t, r.db); !reflect.DeepEqual(antes, depois) {
		t.Fatalf("conteúdo mudou:\n%q\n%q", antes, depois)
	}
	regIntegro(t, r.db)
	if n := regOk(r.ContarFila(0))(t); n != 0 {
		t.Fatalf("%d na fila depois de migrar", n)
	}
	for _, a := range regOk(r.Agentes(0))(t) {
		if a.FilaEm != "" || a.NaFila() {
			t.Fatalf("%s migrou na fila", a.Codigo())
		}
	}
}

func TestFilaMigracaoPreservaTudo(t *testing.T) {
	p, db := regV2(t)
	antes := regConteudo(t, db)
	for tab, linhas := range antes {
		if len(linhas) == 0 {
			t.Fatalf("a tabela %s está sem dado no teste", tab)
		}
	}
	regMigrou(t, p, antes)
	copias := regCopiasDe(t, p)
	if len(copias) != 1 {
		t.Fatalf("cópias: %v", copias)
	}
	copia := regOk(regAbrir(copias[0], regMigV2()))(t) // a volta: o código anterior abre a cópia
	defer copia.Close()
	if c := regConteudo(t, copia); !reflect.DeepEqual(antes, c) {
		t.Fatalf("cópia difere: %q", c)
	}
	regMigrou(t, p, antes) // abrir de novo não muda nada

	novo := regOk(abrirRegistro(filepath.Join(t.TempDir(), "compasso.db")))(t)
	defer novo.Fechar()
	regIntegro(t, novo.db)
	if a, b := regFormato(t, db), regFormato(t, novo.db); !reflect.DeepEqual(a, b) {
		t.Fatalf("migrado e novo diferem:\n%q\n%q", a, b)
	}
}

func TestFilaMigracaoInterrompida(t *testing.T) {
	p, db := regV2(t)
	antes, formato := regConteudo(t, db), regFormato(t, db)

	// erro depois do ALTER TABLE
	if _, err := regAbrir(p, append(regMigV2(), regEsquema3+"SELECT nada FROM nao_existe;")); err == nil {
		t.Fatal("migração quebrada passou")
	}
	if !reflect.DeepEqual(antes, regConteudo(t, db)) || !reflect.DeepEqual(formato, regFormato(t, db)) {
		t.Fatal("a migração que falhou deixou rastro")
	}

	// processo que morre antes do commit: o banco e o WAL como estão no disco nessa hora
	caiu := filepath.Join(t.TempDir(), "compasso.db")
	tx := regOk(db.Begin())(t)
	regOk(tx.Exec(regEsquema3 + "PRAGMA user_version = 3;"))(t)
	for _, suf := range []string{"", "-wal"} {
		if err := os.WriteFile(caiu+suf, regOk(os.ReadFile(p+suf))(t), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	if v, n := regVersao(t, caiu); v != 2 || n != 2 {
		t.Fatalf("depois da queda: versão %d, %d missões", v, n)
	}
	regMigrou(t, caiu, antes)
	regMigrou(t, p, antes)
}

// Dois processos (é por processo o nome do arquivo parcial da cópia) migram o mesmo banco da versão 2 juntos. Eles copiam
// muitas vezes antes de abrir, para as cópias dos dois caírem no mesmo milissegundo.
func TestFilaMigracaoDuasAberturas(t *testing.T) {
	if p := os.Getenv("NUCLEO_TESTE_MIGRA"); p != "" {
		fmt.Println("pronto")
		_, _ = os.Stdin.Read(make([]byte, 1)) // a largada
		db, err := sql.Open("sqlite", p+"?_pragma=busy_timeout(5000)")
		for range 20 {
			if err == nil {
				err = regCopiar(db, p, 3)
			}
		}
		var r *Registro
		if err == nil {
			r, err = abrirRegistro(p)
		}
		if err == nil {
			_, err = r.CriarMissao(fmt.Sprintf("do processo %d", os.Getpid()), "")
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		os.Exit(0)
	}
	p, db := regV2(t)
	antes := regConteudo(t, db)
	var cmds []*exec.Cmd
	var largadas []io.Closer
	for range 2 {
		c := exec.Command(os.Args[0], "-test.run=^TestFilaMigracaoDuasAberturas$")
		c.Env = append(os.Environ(), "NUCLEO_TESTE_MIGRA="+p)
		c.Stderr = &bytes.Buffer{}
		in, out := regOk(c.StdinPipe())(t), regOk(c.StdoutPipe())(t)
		if err := c.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = c.Process.Kill() })
		if _, err := io.ReadFull(out, make([]byte, len("pronto\n"))); err != nil {
			t.Fatal(err)
		}
		cmds, largadas = append(cmds, c), append(largadas, in)
	}
	for _, l := range largadas {
		l.Close()
	}
	for i, c := range cmds {
		if err := c.Wait(); err != nil {
			t.Fatalf("processo %d: %v %s", i, err, c.Stderr)
		}
	}
	regOk(db.Exec("DELETE FROM missao WHERE nome LIKE 'do processo %'"))(t)
	regMigrou(t, p, antes)
}

func TestFilaBancoNovoNoServidorAnterior(t *testing.T) {
	p, _ := regV2(t)
	r := regOk(abrirRegistro(p))(t)
	defer r.Fechar()
	antes := regConteudo(t, r.db)
	_, err := regAbrir(p, regMigV2())
	ultima := len(regMigracoesProjeto())
	if err == nil || !strings.Contains(err.Error(), fmt.Sprintf("banco na versão %d e este nucleo só conhece até a 2: atualize o nucleo", ultima)) {
		t.Fatalf("o servidor anterior devia recusar, veio %v", err)
	}
	if v, _ := regVersao(t, p); v != ultima || !reflect.DeepEqual(antes, regConteudo(t, r.db)) {
		t.Fatal("recusou mas mexeu")
	}
}

// ---------- a fila ----------

func regEsperando(t *testing.T, r *Registro, o RegAgente) (RegTask, RegAgente) {
	t.Helper()
	tk := regOk(r.CriarTask(o.MissaoID, o.ID, "esperar a vez"))(t)
	return tk, regOk(r.EntrarNaFila(regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t).ID))(t)
}

func regCodigosFila(t *testing.T, r *Registro) (cs []string) {
	t.Helper()
	for _, a := range regOk(r.Fila())(t) {
		cs = append(cs, fmt.Sprintf("M%d%s", a.MissaoID, a.Codigo()))
	}
	return cs
}

func TestFilaOrdemEContagem(t *testing.T) {
	r, m, o := regTeste(t)
	regAjudante(t, r, o) // A1 abre direto: não espera
	tk, a2 := regEsperando(t, r, o)
	m2 := regOk(r.CriarMissao("Outra", ""))(t)
	o2 := regOk(r.CriarOrquestrador(m2.ID, regNovoTeste))(t)
	regEsperando(t, r, o2)
	regEsperando(t, r, o)
	if !a2.NaFila() || a2.Estado != "abrindo" || a2.FilaEm != a2.CriadoEm {
		t.Fatalf("na fila: %+v", a2)
	}
	regQuer(t, r, tk.ID, "delegada")
	// o relógio do Windows andou para trás: a ordem de chegada não muda
	regOk(r.db.Exec("UPDATE agente SET fila_em = '2030-01-01T00:00:00-03:00' WHERE id = ?", a2.ID))(t)
	if got := regCodigosFila(t, r); !reflect.DeepEqual(got, []string{"M1A2", "M2A1", "M1A3"}) {
		t.Fatalf("fila: %v", got)
	}
	for missao, quer := range map[int64]int{0: 3, m.ID: 2, m2.ID: 1} {
		if n := regOk(r.ContarFila(missao))(t); n != quer {
			t.Fatalf("missão %d: %d na fila, quero %d", missao, n, quer)
		}
	}
	if _, err := r.Delegar(tk.ID, o.ID, regNovoTeste); err == nil || !strings.Contains(err.Error(), "já tem A2") {
		t.Fatalf("delegou de novo quem está na fila: %v", err)
	}
}

func TestFilaSairParaAbrir(t *testing.T) {
	r, _, o := regTeste(t)
	tk, a := regEsperando(t, r, o)
	regOk(r.db.Exec("UPDATE agente SET fila_em = 'antes', criado_em = 'antes' WHERE id = ?", a.ID))(t)
	a = regOk(r.AbrirDaFila(a.ID))(t)
	if a.NaFila() || a.FilaEm != "" || a.Estado != "abrindo" || a.CriadoEm == "antes" {
		t.Fatalf("saiu para abrir: %+v", a)
	}
	regQuer(t, r, tk.ID, "delegada")
	_, err := r.AbrirDaFila(a.ID)
	regInvalida(t, err)
	_, err = r.TirarDaFila(a.ID, "c-close", "tarde")
	regInvalida(t, err)
	if f := regCodigosFila(t, r); len(f) != 0 {
		t.Fatalf("fila: %v", f)
	}
	regOk(r.Ola(a.ID, 10, 1))(t) // daqui em diante, um ajudante como os outros
	_, err = r.EntrarNaFila(a.ID)
	regInvalida(t, err)
	regOk(r.Entregar(a.ID, "done", "ok"))(t)
	regQuer(t, r, tk.ID, "done")
}

func TestFilaSairSemAbrir(t *testing.T) {
	r, _, o := regTeste(t)
	for _, motivo := range []string{"c-close", "app", "sumiu"} {
		tk, a := regEsperando(t, r, o)
		if _, err := r.TirarDaFila(a.ID, "prazo", "x"); err == nil || !regOk(r.Agente(a.ID))(t).NaFila() {
			t.Fatalf("motivo inválido: %v", err)
		}
		aviso := a.Codigo() + " saiu (" + motivo + ")"
		a = regOk(r.TirarDaFila(a.ID, motivo, aviso))(t)
		if a.Estado != "falhou" || a.MotivoFim != motivo || a.FecharEm == "" || a.FimEm == "" || a.NaFila() {
			t.Fatalf("%s: %+v", motivo, a)
		}
		if x := regOk(r.Task(tk.ID))(t); x.Estado != "sem_entrega" || x.Motivo != aviso {
			t.Fatalf("task: %+v", x)
		}
		if ms := regOk(r.Pendentes(o.ID))(t); ms[len(ms)-1].Tipo != "falhou_abrir" || !strings.Contains(ms[len(ms)-1].Texto, aviso) {
			t.Fatalf("aviso: %+v", ms)
		}
		avisos := len(regOk(r.Pendentes(o.ID))(t))
		_, err := r.TirarDaFila(a.ID, motivo, aviso)
		regInvalida(t, err)
		_, err = r.AbrirDaFila(a.ID)
		regInvalida(t, err)
		if n := len(regOk(r.Pendentes(o.ID))(t)); n != avisos {
			t.Fatalf("sair duas vezes avisou de novo: %d, eram %d", n, avisos)
		}
		// reaberto, abre direto: não volta para a fila
		if a = regOk(r.Reabrir(a.ID, "app"))(t); a.NaFila() || a.FilaEm != "" {
			t.Fatalf("reaberto: %+v", a)
		}
		regOk(r.Falhou(a.ID, "prazo"))(t)
		regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t) // a task pode ser delegada de novo
	}
	if _, err := r.TirarDaFila(999, "app", "x"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("agente que não existe: %v", err)
	}
}

// Quatro saídas ao mesmo tempo, por duas conexões: uma só vale, e o estado final é o dela.
func TestFilaSaidasAoMesmoTempo(t *testing.T) {
	p := filepath.Join(t.TempDir(), "compasso.db")
	r1, r2 := regOk(abrirRegistro(p))(t), regOk(abrirRegistro(p))(t)
	t.Cleanup(func() { r1.Fechar(); r2.Fechar() })
	m := regOk(r1.CriarMissao("Limpeza", ""))(t)
	o := regOk(r1.CriarOrquestrador(m.ID, regNovoTeste))(t)
	for range 25 {
		tk, a := regEsperando(t, r1, o)
		saidas := []func() (RegAgente, error){
			func() (RegAgente, error) { return r1.AbrirDaFila(a.ID) },
			func() (RegAgente, error) { return r2.AbrirDaFila(a.ID) },
			func() (RegAgente, error) { return r1.TirarDaFila(a.ID, "c-close", "saiu") },
			func() (RegAgente, error) { return r2.TirarDaFila(a.ID, "app", "saiu") },
		}
		ficou, erros := make([]RegAgente, len(saidas)), make([]error, len(saidas))
		largada, fim := make(chan struct{}), sync.WaitGroup{}
		for i, f := range saidas {
			fim.Go(func() { <-largada; ficou[i], erros[i] = f() })
		}
		close(largada)
		fim.Wait()
		valeu := -1
		for i, err := range erros {
			switch {
			case err == nil && valeu >= 0:
				t.Fatalf("valeram a %d e a %d", valeu, i)
			case err == nil:
				valeu = i
			default:
				regInvalida(t, err)
			}
		}
		if valeu < 0 {
			t.Fatal("nenhuma valeu")
		}
		if x := regOk(r1.Agente(a.ID))(t); !reflect.DeepEqual(x, ficou[valeu]) || x.NaFila() {
			t.Fatalf("ficou %+v, quem valeu devolveu %+v", x, ficou[valeu])
		}
		regQuer(t, r1, tk.ID, map[bool]string{true: "delegada", false: "sem_entrega"}[valeu < 2])
	}
}
