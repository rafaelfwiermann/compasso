package main

// As migrações do banco do projeto, uma linha da tabela por passo de versão: nada do que havia muda, a falha e a queda no meio
// não deixam rastro, e a cópia de antes abre no servidor anterior. A migração nova entra sozinha. Se criar tabela ou coluna, o
// TestMigracoesTemDado pede a linha dela em regDados: sem dado, a seguinte poderia apagá-la sem ninguém ver.

import (
	"bytes"
	"database/sql"
	"fmt"
	"io"
	"maps"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// regDados[i]: o dado do que nasceu na versão i+1, com agente em cada estado, nulos, acento e aspas. Sempre com o nome das
// colunas: o mesmo texto entra nas versões seguintes, que têm outras.
var regDados = []string{`
INSERT INTO projeto (id, workspace_id, criado_em) VALUES (1, 'w-1', '2026-12-20T10:00:00-03:00');
INSERT INTO missao (id, num, nome, objetivo, estado, criada_em, concluida_em, arquivada_em) VALUES
	(1, 1, 'Migração d''água', 'objetivo', 'ativa', '2026-12-20T10:00:00-03:00', NULL, NULL),
	(2, 2, 'Outra', '', 'concluida', '2026-12-20T11:00:00-03:00', '2026-12-21T11:00:00-03:00', NULL),
	(3, 3, 'Guardada', '', 'arquivada', 'm3', 'n3', 'g3');
INSERT INTO agente (id, missao_id, papel, num, sessao_nome, terminal, estado, pid, inicio_proc, criado_em, vivo_em)
	VALUES (1, 1, 'orquestrador', 1, 'orq-p-M1-O1', 'app', 'vivo', 10, 134000000000000000, 'c1', 'v1');
INSERT INTO task (id, num, codigo, nome, missao_id, criada_por, pedido, estado, motivo, criada_em, atualizada_em) VALUES
	(1, 1, '001-a', '', 1, 1, 'pedido
em duas linhas', 'delegada', NULL, 't1', 't1'),
	(2, 2, '002-b', 'nome', 1, 1, 'b', 'done', NULL, 't2', 't2'),
	(3, 3, '003-c', '', 1, NULL, 'c', 'sem_entrega', 'A3 não abriu (prazo)', 't3', 't3');
INSERT INTO agente (id, missao_id, papel, num, nome, pai_id, task_id, sessao_nome, terminal, cli, modelo, effort, estado, pid,
	inicio_proc, codigo_saida, motivo_fim, fechar_em, inbox, criado_em, vivo_em, fim_em) VALUES
	(2, 1, 'ajudante', 1, '', 1, 1, 'aj-p-M1-A1', 'app', 'claude', 'opus', 'high', 'abrindo', NULL, NULL, NULL, NULL, NULL, NULL, 'c2', NULL, NULL),
	(3, 1, 'ajudante', 2, 'apelido', 1, 2, 'aj-p-M1-A2', 'wt', 'claude', 'sonnet', 'low', 'encerrado', 12, 5, 0, 'c-close', 'f3', 'inbox', 'c3', 'v3', 'x3'),
	(4, 1, 'ajudante', 3, '', 1, 3, 'aj-p-M1-A3', 'wt', NULL, NULL, NULL, 'falhou', NULL, NULL, 3, 'prazo', NULL, NULL, 'c4', NULL, 'x4');
INSERT INTO sessao (id, agente_id, session_id, origem, transcricao, copia, modelo, aberta_em, fechada_em, motivo_fim, copiada_em, bytes) VALUES
	(1, 3, 's-1', 'startup', 'C:\João da Silva\s-1.jsonl', 'copia', 'sonnet', 'a1', 'x1', 'fim', 'k1', 123),
	(2, 1, 's-2', 'resume', '', NULL, NULL, 'a2', NULL, NULL, NULL, NULL);
INSERT INTO entrega (id, task_id, ajudante_id, n, estado, resumo, em, lida_em, lida_por) VALUES
	(1, 2, 3, 1, 'done', 'feito', 'e1', NULL, NULL), (2, 2, 3, 2, 'done', 'de novo', 'e2', 'l2', 1);
INSERT INTO mensagem (id, missao_id, de_id, para_id, tipo, task_id, texto, criada_em, entregue_em, entregue_a, via) VALUES
	(1, 1, 3, NULL, 'entrega', 2, '[orq:002] done', 'm1', NULL, NULL, NULL), (2, 1, NULL, 1, 'texto', NULL, 'oi', 'm2', 'm3', 1, 'rewake');
`, `
INSERT INTO frente (id, missao_id, num, nome, workflow, parada, criada_em) VALUES (1, 1, 1, 'Fila', 'padrao', 0, 'f1'), (2, 1, 2, 'Adiada', '', 1, 'f2');
INSERT INTO etapa (id, frente_id, num, ordem, nome, pronto, passo, estado, nota, fechada_em) VALUES
	(1, 1, 1, 1, 'Banco', 'migra', '{"passo":"é"}', 'aberta', NULL, NULL), (2, 1, 2, 2, 'Tela', '', NULL, 'feita', 'nota', 'e2');
INSERT INTO pergunta (id, missao_id, num, etapa_id, tipo, alvo, texto, opcoes, recomendada, so_dono, criada_em, vence_em, segurada,
	resposta, ok, por, respondida_em, dono_falou_em) VALUES
	(1, 1, 1, 1, 'pergunta', 'dono', 'qual?', '["a","b"]', 'a', 0, 'p1', 'p2', 0, '', NULL, NULL, NULL, NULL),
	(2, 1, 2, NULL, 'pausa', '', 'sigo?', NULL, '', 1, 'p3', NULL, 1, 'pode', 1, 'dono', 'p4', 'p5');
UPDATE task SET etapa_id = 1 WHERE id = 1;
UPDATE entrega SET prova = '{"ok":true}' WHERE id = 1;
UPDATE agente SET linha = 'linha', escolha = '{"a":1}', conta = 'conta' WHERE id = 3;
`, `UPDATE agente SET fila_em = 'q2' WHERE id = 2;`,
	`UPDATE frente SET espera = 'o dono' WHERE id = 1; UPDATE frente SET ideia = 1 WHERE id = 2;`,
	`UPDATE agente SET pausado_em = 'z3', pausa_falha = 'não abriu' WHERE id = 3;`,
}

// regNaVersao cria um banco na versão v, com o dado de todas até ela, e o deixa aberto (o dado ainda no WAL).
func regNaVersao(t *testing.T, v int) (string, *sql.DB) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "compasso.db")
	db := regOk(regAbrir(p, regMigracoesProjeto()[:v]))(t)
	t.Cleanup(func() { db.Close() })
	for i, dado := range regDados[:min(v, len(regDados))] {
		if _, err := db.Exec(dado); err != nil {
			t.Fatalf("o dado da versão %d não entra no banco da versão %d: %v", i+1, v, err)
		}
	}
	return p, db
}

func regTextos(t *testing.T, db *sql.DB, consulta string, args ...any) []string {
	t.Helper()
	return regOk(regLinhas(db, func(s *string) []any { return []any{s} }, consulta, args...))(t)
}

// regConteudo: "tabela.coluna" → o valor em cada linha, com o tipo.
func regConteudo(t *testing.T, db *sql.DB) map[string][]string {
	t.Helper()
	out := map[string][]string{}
	for _, tab := range regTextos(t, db, "SELECT name FROM sqlite_master WHERE type = 'table'") {
		for _, col := range regTextos(t, db, "SELECT name FROM pragma_table_info(?)", tab) {
			// tabela vazia não é o mesmo que coluna que não há
			out[tab+"."+col] = append([]string{}, regTextos(t, db, "SELECT quote("+col+") FROM "+tab+" ORDER BY rowid")...)
		}
	}
	return out
}

// regVazio: nenhuma linha tem valor nesta coluna.
func regVazio(valores []string) bool {
	return !slices.ContainsFunc(valores, func(v string) bool { return v != "NULL" && v != "0" && v != "''" })
}

// regPreservou: cada coluna de antes segue igual. Coluna que não havia nasce vazia: senão, quem já estava mudaria de situação.
func regPreservou(t *testing.T, onde string, antes map[string][]string, db *sql.DB) {
	t.Helper()
	depois, linhas := regConteudo(t, db), map[string]bool{}
	for _, col := range slices.Sorted(maps.Keys(antes)) {
		tab, _, _ := strings.Cut(col, ".")
		switch era, ficou := antes[col], depois[col]; {
		case slices.Equal(era, ficou) || linhas[tab]:
		case ficou != nil && len(era) != len(ficou):
			linhas[tab] = true // as outras colunas dela diriam o mesmo
			t.Errorf("%s: a tabela %s tinha %d linhas e ficou com %d", onde, tab, len(era), len(ficou))
		default:
			t.Errorf("%s: %s mudou\nera   %q\nficou %q", onde, col, era, ficou)
		}
	}
	for _, col := range slices.Sorted(maps.Keys(depois)) {
		if _, havia := antes[col]; !havia && !regVazio(depois[col]) {
			t.Errorf("%s: a coluna nova %s já nasceu com valor: %q", onde, col, depois[col])
		}
	}
	if s := regTextos(t, db, "PRAGMA integrity_check"); !slices.Equal(s, []string{"ok"}) {
		t.Errorf("%s: integrity_check: %v", onde, s)
	}
	if s := regTextos(t, db, `SELECT "table" || ' ' || COALESCE(rowid,'') FROM pragma_foreign_key_check`); len(s) != 0 {
		t.Errorf("%s: foreign_key_check: %v", onde, s)
	}
	if t.Failed() {
		t.FailNow() // o que vem depois repetiria
	}
}

func regCopiasDe(t *testing.T, p string) []string {
	t.Helper()
	return regOk(filepath.Glob(filepath.Join(filepath.Dir(p), "compasso-v*.db")))(t)
}

// regVersao lê a versão sem passar por regAbrir, que migraria.
func regVersao(t *testing.T, p string) (v int) {
	t.Helper()
	db := regOk(sql.Open("sqlite", p))(t)
	defer db.Close()
	if err := db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func regFormato(t *testing.T, db *sql.DB) []string {
	t.Helper()
	return regTextos(t, db, "SELECT name || ' ' || COALESCE(sql,'') FROM sqlite_master UNION ALL SELECT 'versao ' || user_version FROM pragma_user_version ORDER BY 1")
}

func TestMigracoesTemDado(t *testing.T) {
	for v := 1; v <= len(regMigracoesProjeto()); v++ {
		_, db := regNaVersao(t, v)
		c := regConteudo(t, db)
		for _, col := range slices.Sorted(maps.Keys(c)) {
			if regVazio(c[col]) {
				t.Errorf("versão %d: nenhum dado de teste em %s. Acrescente em regDados, no item da versão que a criou", v, col)
			}
		}
		if t.Failed() {
			return // as seguintes diriam o mesmo
		}
	}
}

func TestMigracoes(t *testing.T) {
	todas := regMigracoesProjeto()
	arqNovo := filepath.Join(t.TempDir(), "compasso.db")
	regOk(regAbrir(arqNovo, todas))(t).Close()
	novo := regOk(regAbrir(arqNovo, todas))(t)
	defer novo.Close()
	if c := regCopiasDe(t, arqNovo); len(c) != 0 {
		t.Errorf("banco novo, ou já na versão atual, gerou cópia: %v", c)
	}
	// da mais nova para a mais velha, até a primeira que cair: é ela a errada, e as mais velhas também passam por ela
	for v := len(todas) - 1; v > 0; v-- {
		if !t.Run(fmt.Sprintf("da %d para a %d", v, v+1), func(t *testing.T) { regPasso(t, v, novo) }) {
			break
		}
	}
}

// regPasso confere a migração que leva da versão v à seguinte, sozinha e como o dono a recebe, junto das que vierem depois.
func regPasso(t *testing.T, v int, novo *sql.DB) {
	todas, inicio := regMigracoesProjeto(), time.Now().Truncate(time.Millisecond)
	p, db := regNaVersao(t, v)
	antes, formato := regConteudo(t, db), regFormato(t, db)
	confere := func(onde, banco string, migracoes []string) {
		t.Helper()
		db := regOk(regAbrir(banco, migracoes))(t)
		defer db.Close()
		if x := regVersao(t, banco); x != len(migracoes) {
			t.Errorf("%s: ficou na versão %d", onde, x)
		}
		regPreservou(t, onde, antes, db)
	}

	// erro depois de tudo o que ela faz
	if _, err := regAbrir(p, append(slices.Clone(todas[:v]), todas[v]+"\n;SELECT nada FROM nao_existe;")); err == nil {
		t.Fatal("a migração quebrada passou")
	}
	if x := regFormato(t, db); !slices.Equal(formato, x) {
		t.Errorf("a migração que falhou deixou rastro:\nera   %q\nficou %q", formato, x)
	}
	regPreservou(t, "depois da migração que falhou", antes, db)

	// processo que morre antes do commit: o banco e o WAL como estão no disco nessa hora
	caiu := filepath.Join(t.TempDir(), "compasso.db")
	tx := regOk(db.Begin())(t)
	regOk(tx.Exec(todas[v] + fmt.Sprintf("\n;PRAGMA user_version = %d;", v+1)))(t)
	for _, suf := range []string{"", "-wal"} {
		if err := os.WriteFile(caiu+suf, regOk(os.ReadFile(p+suf))(t), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	if x := regVersao(t, caiu); x != v {
		t.Errorf("depois da queda: versão %d", x)
	}

	confere("só este passo, no banco que caiu", caiu, todas[:v+1])
	confere("do banco que caiu até a última", caiu, todas)
	confere("deste passo até a última", p, todas)
	confere("aberto de novo", p, todas)
	if a, b := regFormato(t, db), regFormato(t, novo); !slices.Equal(a, b) {
		t.Errorf("migrado e novo diferem:\nmigrado %q\nnovo    %q", a, b)
	}

	// o servidor anterior recusa o banco novo sem mexer nele
	quer := fmt.Sprintf("banco na versão %d e este nucleo só conhece até a %d: atualize o nucleo", len(todas), v)
	if _, err := regAbrir(p, todas[:v]); err == nil || !strings.Contains(err.Error(), quer) {
		t.Errorf("o servidor anterior devia recusar com %q, veio %v", quer, err)
	}
	if x := regVersao(t, p); x != len(todas) {
		t.Errorf("o servidor anterior recusou e deixou na versão %d", x)
	}
	regPreservou(t, "depois da recusa do servidor anterior", antes, db)

	// e abre as cópias: a da tentativa que falhou e a da que deu certo. O pid no nome: dois processos podem copiar no mesmo milissegundo
	copias := regCopiasDe(t, p)
	if len(copias) != 2 {
		t.Errorf("quero 2 cópias, há %v", copias)
	}
	nome := regexp.MustCompile(fmt.Sprintf(`^compasso-v%d-(\d{8}-\d{6}\.\d{3})-%d\.db$`, v, os.Getpid()))
	for _, c := range copias {
		m := nome.FindStringSubmatch(filepath.Base(c))
		if m == nil {
			t.Fatalf("nome da cópia: %s", c)
		}
		if em := regOk(time.ParseInLocation("20060102-150405.000", m[1], time.Local))(t); em.Before(inicio) || em.After(time.Now()) {
			t.Errorf("a cópia diz que é de %v", em)
		}
		if x := regVersao(t, c); x != v {
			t.Errorf("a cópia está na versão %d", x)
		}
		volta := regOk(regAbrir(c, todas[:v]))(t)
		defer volta.Close()
		regPreservou(t, "na cópia "+filepath.Base(c), antes, volta)
	}
}

// Outro processo migra enquanto este copia: ou a cópia é da versão que o nome diz, ou não fica. Ela é o que o dono põe de
// volta para usar a versão anterior.
func TestMigracaoCopiaBateComONome(t *testing.T) {
	p, db := regNaVersao(t, 1)
	outro := regOk(sql.Open("sqlite", p+"?_pragma=busy_timeout(5000)"))(t)
	defer outro.Close()
	fim := make(chan struct{})
	var subindo sync.WaitGroup
	subindo.Go(func() {
		for v := 2; ; v++ {
			select {
			case <-fim:
				return
			default:
				if _, err := outro.Exec(fmt.Sprintf("PRAGMA user_version = %d", v)); err != nil {
					t.Error(err)
					return
				}
			}
		}
	})
	defer subindo.Wait()
	defer close(fim)
	for range 30 {
		if err := regCopiar(db, p, math.MaxInt32); err != nil {
			t.Fatal(err)
		}
		for _, c := range regCopiasDe(t, p) {
			if v := regVersao(t, c); !strings.HasPrefix(filepath.Base(c), fmt.Sprintf("compasso-v%d-", v)) {
				t.Fatalf("%s está na versão %d", filepath.Base(c), v)
			}
		}
	}
}

func TestMigracaoSemCopiaNaoMigra(t *testing.T) {
	p, db := regNaVersao(t, 1)
	antes := regConteudo(t, db)
	// pasta não vazia no lugar do arquivo parcial: o VACUUM INTO não tem como gravar
	obst := filepath.Join(filepath.Dir(p), fmt.Sprintf("compasso-copia-%d.parcial", os.Getpid()), "x")
	if err := os.MkdirAll(obst, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := abrirRegistro(p); err == nil || !strings.Contains(err.Error(), "sem cópia não migro") {
		t.Fatalf("erro: %v", err)
	}
	if v := regVersao(t, p); v != 1 || len(regCopiasDe(t, p)) != 0 {
		t.Fatalf("versão %d", v)
	}
	regPreservou(t, "sem a cópia", antes, db)
}

// Ficam as 3 últimas cópias, e o arquivo de nome parecido que não é nosso.
func TestMigracaoGuardaTresCopias(t *testing.T) {
	p, _ := regNaVersao(t, 1)
	alheio := filepath.Join(filepath.Dir(p), "compasso-v1-meu.db")
	if err := os.WriteFile(alheio, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	var vistas []string
	for range 5 {
		if _, err := regAbrir(p, append(regMigracoesProjeto()[:1:1], "SELECT nada FROM nao_existe;")); err == nil {
			t.Fatal("migração quebrada passou")
		}
		c := regCopiasDe(t, p)
		if len(c) < 2 {
			t.Fatal("subiu sem fazer a cópia")
		}
		vistas = append(vistas, c[len(c)-2]) // a mais nova (a última da lista é a alheia)
		time.Sleep(2 * time.Millisecond)
	}
	if c := regCopiasDe(t, p); !reflect.DeepEqual(c, append(vistas[2:], alheio)) {
		t.Fatalf("ficaram %v, quero as 3 últimas de %v e a alheia", c, vistas)
	}
}

// Dois processos (é por processo o nome do arquivo parcial da cópia) levam juntos o mesmo banco da versão 1 à última. Eles copiam
// muitas vezes antes de abrir, para as cópias dos dois caírem no mesmo milissegundo.
func TestMigracaoDuasAberturas(t *testing.T) {
	if p := os.Getenv("NUCLEO_TESTE_MIGRA"); p != "" {
		fmt.Println("pronto")
		_, _ = os.Stdin.Read(make([]byte, 1)) // a largada
		db, err := sql.Open("sqlite", p+"?_pragma=busy_timeout(5000)")
		for range 20 {
			if err == nil {
				err = regCopiar(db, p, 2)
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
	p, db := regNaVersao(t, 1)
	antes := regConteudo(t, db)
	var cmds []*exec.Cmd
	var largadas []io.Closer
	for range 2 {
		c := exec.Command(os.Args[0], "-test.run=^TestMigracaoDuasAberturas$")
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
	if v := regVersao(t, p); v != len(regMigracoesProjeto()) {
		t.Fatalf("versão %d", v)
	}
	regPreservou(t, "aberto pelos dois", antes, db)
}
