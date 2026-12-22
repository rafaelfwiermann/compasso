package main

// Registro da v2 (docs/arquitetura-v2.md, seção 2): banco global e banco do projeto.
// Cada escrita é uma transação curta; nada lento roda dentro dela.

import (
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	_ "modernc.org/sqlite"
)

//go:embed esquema.sql
var regEsquema string

// ErrRegTransicao: a mudança pedida não vale no estado atual (errors.Is).
var ErrRegTransicao = errors.New("transição inválida")

type Registro struct{ db *sql.DB }       // <projeto>\.compasso\compasso.db
type RegistroGlobal struct{ db *sql.DB } // ~\.compasso\compasso.db

type RegWorkspace struct{ ID, Caminho, Nome, Slug, CriadoEm, UsadoEm string }

type RegServidor struct {
	ID                                              int64
	PID                                             int
	InicioProc                                      int64
	Porta                                           int
	Exe, Versao, Modo, IniciadoEm, FimEm, MotivoFim string
}

type RegMissao struct {
	ID                               int64
	Num                              int
	Nome, Objetivo, Estado, CriadaEm string
}

type RegTask struct {
	ID                   int64
	Num                  int
	Codigo, Nome         string
	MissaoID, CriadaPor  int64
	Pedido, Estado       string
	Motivo               string
	CriadaEm, Atualizada string
	EtapaID              int64 // 0 = avulsa
}

type RegAgente struct {
	ID, MissaoID            int64
	Papel                   string
	Num                     int
	Nome                    string
	PaiID, TaskID           int64
	SessaoNome, Terminal    string
	CLI, Modelo, Effort     string
	Estado                  string
	PID                     int
	InicioProc              int64
	CodigoSaida             *int
	MotivoFim, FecharEm     string
	Inbox                   string
	CriadoEm, VivoEm, FimEm string
}

// Codigo é o O<n> / A<n> do agente.
func (a RegAgente) Codigo() string {
	if a.Papel == "orquestrador" {
		return fmt.Sprintf("O%d", a.Num)
	}
	return fmt.Sprintf("A%d", a.Num)
}

// RegNovoAgente é o que quem abre o processo escolhe; Slug é o do workspace (vai no sessao_nome).
type RegNovoAgente struct{ Slug, Terminal, CLI, Modelo, Effort string }

type RegSessao struct {
	ID, AgenteID                   int64
	SessionID, Origem, Transcricao string
	Copia, Modelo                  string
	AbertaEm, FechadaEm, MotivoFim string
	CopiadaEm                      string
	Bytes                          int64
}

type RegEntrega struct {
	ID, TaskID, AjudanteID int64
	N                      int
	Estado, Resumo, Em     string
	LidaEm                 string
	LidaPor                int64
	Prova                  *RegProva // nil = entregou sem prova
}

type RegMensagem struct {
	ID, MissaoID, DeID, ParaID int64 // DeID 0 = o servidor; ParaID 0 = o orquestrador da missão
	Tipo                       string
	TaskID                     int64
	Texto, CriadaEm            string
	EntregueEm                 string
	EntregueA                  int64
	Via                        string
}

// ---------- base ----------

func regAbrir(caminho string, migracoes []string) (*sql.DB, error) {
	if err := os.MkdirAll(filepath.Dir(caminho), 0o755); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", caminho+"?_txlock=immediate&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // dentro de uma transação, use só o tx: o db esperaria a conexão para sempre
	err = regCopiar(db, caminho, len(migracoes))
	if err == nil {
		err = regMigrar(db, migracoes)
	}
	if err == nil {
		_, err = db.Exec("PRAGMA journal_mode=WAL") // depois da migração: banco mais novo não é tocado
	}
	if err != nil {
		db.Close()
		return nil, fmt.Errorf("registro %s: %w", caminho, err)
	}
	return db, nil
}

// regMigrar leva o banco até a versão len(migracoes); migracoes[i] sobe de i para i+1.
func regMigrar(db *sql.DB, migracoes []string) error {
	return regTx(db, func(tx *sql.Tx) error {
		var v int
		if err := tx.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
			return err
		}
		if v > len(migracoes) {
			return fmt.Errorf("banco na versão %d e este nucleo só conhece até a %d: atualize o nucleo", v, len(migracoes))
		}
		if v == len(migracoes) {
			return nil
		}
		for _, m := range migracoes[v:] {
			if _, err := tx.Exec(m); err != nil {
				return err
			}
		}
		_, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", len(migracoes)))
		return err
	})
}

func regTx(db *sql.DB, f func(*sql.Tx) error) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := f(tx); err != nil {
		return err
	}
	return tx.Commit()
}

type regQ interface {
	Exec(string, ...any) (sql.Result, error)
	Query(string, ...any) (*sql.Rows, error)
	QueryRow(string, ...any) *sql.Row
}

func regLinhas[T any](q regQ, campos func(*T) []any, consulta string, args ...any) ([]T, error) {
	rows, err := q.Query(consulta, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []T
	for rows.Next() {
		var v T
		if err := rows.Scan(campos(&v)...); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// regUma devolve a 1ª linha, ou sql.ErrNoRows.
func regUma[T any](q regQ, campos func(*T) []any, consulta string, args ...any) (T, error) {
	l, err := regLinhas(q, campos, consulta, args...)
	if err == nil && len(l) == 0 {
		err = sql.ErrNoRows
	}
	if err != nil {
		var zero T
		return zero, err
	}
	return l[0], nil
}

// regNulo grava 0 e "" como NULL.
func regNulo[T comparable](v T) any {
	var zero T
	if v == zero {
		return nil
	}
	return v
}

// regMudou: um UPDATE que não achou linha é erro.
func regMudou(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ---------- banco global ----------

func abrirRegistroGlobal(caminho string) (*RegistroGlobal, error) {
	global, _, _ := strings.Cut(regEsquema, "-- @projeto")
	db, err := regAbrir(caminho, []string{global})
	if err != nil {
		return nil, err
	}
	return &RegistroGlobal{db}, nil
}

func (g *RegistroGlobal) Fechar() error { return g.db.Close() }

const regColWorkspace = "SELECT id, caminho, nome, slug, criado_em, usado_em FROM workspace "

func regCamposWorkspace(w *RegWorkspace) []any {
	return []any{&w.ID, &w.Caminho, &w.Nome, &w.Slug, &w.CriadoEm, &w.UsadoEm}
}

// AbrirWorkspace registra (ou reencontra) a pasta e liga o banco do projeto a ela pelo id.
// Pasta movida mantém o id; pasta copiada (a original ainda existe) ganha um id novo.
func (g *RegistroGlobal) AbrirWorkspace(pasta string, r *Registro) (RegWorkspace, error) {
	var w RegWorkspace
	pasta = filepath.Clean(pasta)
	var id string
	if err := r.db.QueryRow("SELECT workspace_id FROM projeto").Scan(&id); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return w, err
	}
	err := regTx(g.db, func(tx *sql.Tx) error {
		var err error
		w, err = regUma(tx, regCamposWorkspace, regColWorkspace+"WHERE caminho = ?", pasta)
		if errors.Is(err, sql.ErrNoRows) && id != "" {
			w, err = regUma(tx, regCamposWorkspace, regColWorkspace+"WHERE id = ?", id)
			if err == nil {
				if _, e := os.Stat(w.Caminho); e == nil {
					id, err = "", sql.ErrNoRows // cópia
				} else {
					w.Caminho = pasta
				}
			}
		}
		if err == nil {
			w.UsadoEm = agora()
			_, err = tx.Exec("UPDATE workspace SET caminho = ?, usado_em = ? WHERE id = ?", w.Caminho, w.UsadoEm, w.ID)
			return err
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if id == "" {
			id = uuid.NewString()
		}
		nome := filepath.Base(pasta)
		base := slug(nome, "projeto")
		w = RegWorkspace{ID: id, Caminho: pasta, Nome: nome, Slug: base, CriadoEm: agora(), UsadoEm: agora()}
		for i := 2; ; i++ {
			var n int
			if err := tx.QueryRow("SELECT count(*) FROM workspace WHERE slug = ?", w.Slug).Scan(&n); err != nil {
				return err
			}
			if n == 0 {
				break
			}
			w.Slug = fmt.Sprintf("%s-%d", base, i)
		}
		_, err = tx.Exec("INSERT INTO workspace VALUES (?,?,?,?,?,?)", w.ID, w.Caminho, w.Nome, w.Slug, w.CriadoEm, w.UsadoEm)
		return err
	})
	if err != nil {
		return RegWorkspace{}, err
	}
	_, err = r.db.Exec("INSERT INTO projeto VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET workspace_id = excluded.workspace_id", w.ID, agora())
	return w, err
}

// Workspaces lista os usados de `desde` para cá (zero = todos), o mais recente primeiro.
func (g *RegistroGlobal) Workspaces(desde time.Time) ([]RegWorkspace, error) {
	return regLinhas(g.db, regCamposWorkspace, regColWorkspace+"WHERE julianday(usado_em) >= julianday(?) ORDER BY julianday(usado_em) DESC", desde.Format(time.RFC3339))
}

func (g *RegistroGlobal) RenomearWorkspace(id, nome string) error {
	return regMudou(g.db.Exec("UPDATE workspace SET nome = ? WHERE id = ?", nome, id))
}

// RegistrarServidor grava o início de um "serve" e devolve o id da linha.
func (g *RegistroGlobal) RegistrarServidor(s RegServidor) (int64, error) {
	res, err := g.db.Exec("INSERT INTO servidor (pid, inicio_proc, porta, exe, versao, modo, iniciado_em) VALUES (?,?,?,?,?,?,?)",
		s.PID, s.InicioProc, s.Porta, s.Exe, s.Versao, s.Modo, agora())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (g *RegistroGlobal) EncerrarServidor(id int64, motivo string) error {
	return regMudou(g.db.Exec("UPDATE servidor SET fim_em = ?, motivo_fim = ? WHERE id = ? AND fim_em IS NULL", agora(), motivo, id))
}

// ServidoresAbertos são os sem fim gravado, o mais novo primeiro.
func (g *RegistroGlobal) ServidoresAbertos() ([]RegServidor, error) {
	return regLinhas(g.db, func(s *RegServidor) []any {
		return []any{&s.ID, &s.PID, &s.InicioProc, &s.Porta, &s.Exe, &s.Versao, &s.Modo, &s.IniciadoEm, &s.FimEm, &s.MotivoFim}
	}, "SELECT id, pid, inicio_proc, porta, exe, versao, modo, iniciado_em, COALESCE(fim_em,''), COALESCE(motivo_fim,'') FROM servidor WHERE fim_em IS NULL ORDER BY id DESC")
}

// Config devolve "" para chave que não existe.
func (g *RegistroGlobal) Config(chave string) (string, error) {
	var v string
	err := g.db.QueryRow("SELECT valor FROM config WHERE chave = ?", chave).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return v, err
}

func (g *RegistroGlobal) GravarConfig(chave, valor string) error {
	_, err := g.db.Exec("INSERT INTO config VALUES (?,?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor", chave, valor)
	return err
}

// ---------- banco do projeto ----------

func abrirRegistro(caminho string) (*Registro, error) {
	_, projeto, _ := strings.Cut(regEsquema, "-- @projeto")
	db, err := regAbrir(caminho, []string{projeto, regEsquema2})
	if err != nil {
		return nil, err
	}
	return &Registro{db}, nil
}

func (r *Registro) Fechar() error { return r.db.Close() }

// ---------- missão ----------

const regColMissao = "SELECT id, num, nome, objetivo, estado, criada_em FROM missao "

func regCamposMissao(m *RegMissao) []any {
	return []any{&m.ID, &m.Num, &m.Nome, &m.Objetivo, &m.Estado, &m.CriadaEm}
}

func (r *Registro) CriarMissao(nome, objetivo string) (m RegMissao, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		res, err := tx.Exec("INSERT INTO missao (num, nome, objetivo, criada_em) SELECT COALESCE(MAX(num),0)+1, ?, ?, ? FROM missao", nome, objetivo, agora())
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		m, err = regUma(tx, regCamposMissao, regColMissao+"WHERE id = ?", id)
		return err
	})
	return m, err
}

func (r *Registro) Missao(id int64) (RegMissao, error) {
	return regUma(r.db, regCamposMissao, regColMissao+"WHERE id = ?", id)
}

func (r *Registro) Missoes() ([]RegMissao, error) {
	return regLinhas(r.db, regCamposMissao, regColMissao+"ORDER BY num")
}

// Renomear* mudam só o nome legível: num, codigo, sessao_nome e pastas não mudam.
func (r *Registro) RenomearMissao(id int64, nome string) error {
	return regMudou(r.db.Exec("UPDATE missao SET nome = ? WHERE id = ?", nome, id))
}

func (r *Registro) RenomearAgente(id int64, nome string) error {
	return regMudou(r.db.Exec("UPDATE agente SET nome = ? WHERE id = ?", nome, id))
}

func (r *Registro) RenomearTask(id int64, nome string) error {
	return regMudou(r.db.Exec("UPDATE task SET nome = ? WHERE id = ?", nome, id))
}

// NomeLegivel monta "workspace · M1 nome · O1 · A3"; nunca é guardado.
func (r *Registro) NomeLegivel(workspace string, agenteID int64) (string, error) {
	a, err := r.Agente(agenteID)
	if err != nil {
		return "", err
	}
	m, err := r.Missao(a.MissaoID)
	if err != nil {
		return "", err
	}
	s := fmt.Sprintf("%s · M%d %s", workspace, m.Num, m.Nome)
	if a.PaiID != 0 {
		pai, err := r.Agente(a.PaiID)
		if err != nil {
			return "", err
		}
		s += " · " + pai.Codigo()
	}
	return strings.TrimSpace(s + " · " + a.Codigo() + " " + a.Nome), nil
}

// ---------- task ----------

const regColTask = "SELECT id, num, codigo, nome, missao_id, COALESCE(criada_por,0), pedido, estado, COALESCE(motivo,''), criada_em, atualizada_em, COALESCE(etapa_id,0) FROM task "

func regCamposTask(t *RegTask) []any {
	return []any{&t.ID, &t.Num, &t.Codigo, &t.Nome, &t.MissaoID, &t.CriadaPor, &t.Pedido, &t.Estado, &t.Motivo, &t.CriadaEm, &t.Atualizada, &t.EtapaID}
}

// CriarTask cria a task "preparada"; criadaPor é o orquestrador (0 = ninguém).
func (r *Registro) CriarTask(missaoID, criadaPor int64, pedido string) (t RegTask, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		var num int
		if err := tx.QueryRow("SELECT COALESCE(MAX(num),0)+1 FROM task").Scan(&num); err != nil {
			return err
		}
		codigo := fmt.Sprintf("%03d-%s", num, slug(pedido, "task"))
		res, err := tx.Exec("INSERT INTO task (num, codigo, missao_id, criada_por, pedido, estado, criada_em, atualizada_em) VALUES (?,?,?,?,?,'preparada',?,?)",
			num, codigo, missaoID, regNulo(criadaPor), pedido, agora(), agora())
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		t, err = regUma(tx, regCamposTask, regColTask+"WHERE id = ?", id)
		return err
	})
	return t, err
}

func (r *Registro) Task(id int64) (RegTask, error) {
	return regUma(r.db, regCamposTask, regColTask+"WHERE id = ?", id)
}

func (r *Registro) TaskPorCodigo(codigo string) (RegTask, error) {
	return regUma(r.db, regCamposTask, regColTask+"WHERE codigo = ?", codigo)
}

// Tasks de uma missão (0 = todas), em ordem de num.
func (r *Registro) Tasks(missaoID int64) ([]RegTask, error) {
	return regLinhas(r.db, regCamposTask, regColTask+"WHERE ?1 = 0 OR missao_id = ?1 ORDER BY num", missaoID)
}

func regEstadoTask(tx *sql.Tx, id int64, estado, motivo string) error {
	return regMudou(tx.Exec("UPDATE task SET estado = ?, motivo = ?, atualizada_em = ? WHERE id = ?", estado, regNulo(motivo), agora(), id))
}

// ---------- agente ----------

const regColAgente = "SELECT id, missao_id, papel, num, nome, COALESCE(pai_id,0), COALESCE(task_id,0), sessao_nome, terminal, " +
	"COALESCE(cli,''), COALESCE(modelo,''), COALESCE(effort,''), estado, COALESCE(pid,0), COALESCE(inicio_proc,0), codigo_saida, " +
	"COALESCE(motivo_fim,''), COALESCE(fechar_em,''), COALESCE(inbox,''), criado_em, COALESCE(vivo_em,''), COALESCE(fim_em,'') FROM agente "

func regCamposAgente(a *RegAgente) []any {
	return []any{&a.ID, &a.MissaoID, &a.Papel, &a.Num, &a.Nome, &a.PaiID, &a.TaskID, &a.SessaoNome, &a.Terminal,
		&a.CLI, &a.Modelo, &a.Effort, &a.Estado, &a.PID, &a.InicioProc, &a.CodigoSaida,
		&a.MotivoFim, &a.FecharEm, &a.Inbox, &a.CriadoEm, &a.VivoEm, &a.FimEm}
}

func regAgente(q regQ, id int64) (RegAgente, error) {
	a, err := regUma(q, regCamposAgente, regColAgente+"WHERE id = ?", id)
	if err != nil {
		return a, fmt.Errorf("agente %d: %w", id, err)
	}
	return a, nil
}

func (r *Registro) Agente(id int64) (RegAgente, error) { return regAgente(r.db, id) }

// Agentes de uma missão (0 = todas), na ordem em que nasceram.
func (r *Registro) Agentes(missaoID int64) ([]RegAgente, error) {
	return regLinhas(r.db, regCamposAgente, regColAgente+"WHERE ?1 = 0 OR missao_id = ?1 ORDER BY id", missaoID)
}

// AgentesVivos inclui os que ainda estão abrindo.
func (r *Registro) AgentesVivos() ([]RegAgente, error) {
	return regLinhas(r.db, regCamposAgente, regColAgente+"WHERE estado IN ('abrindo','vivo') ORDER BY id")
}

// AjudanteDaTask é o último ajudante criado para a task (sql.ErrNoRows se nunca foi delegada).
func (r *Registro) AjudanteDaTask(taskID int64) (RegAgente, error) {
	return regUma(r.db, regCamposAgente, regColAgente+"WHERE task_id = ? ORDER BY id DESC LIMIT 1", taskID)
}

// regVivo é quem ocupa o lugar: a task, ou (taskID 0) o orquestrador da missão.
func regVivo(q regQ, missaoID, taskID int64) (RegAgente, error) {
	return regUma(q, regCamposAgente, regColAgente+"WHERE estado IN ('abrindo','vivo') AND CASE WHEN ?1 = 0 THEN missao_id = ?2 AND papel = 'orquestrador' ELSE task_id = ?1 END", taskID, missaoID)
}

func regNovo(tx *sql.Tx, missaoID, paiID, taskID int64, papel string, n RegNovoAgente) (RegAgente, error) {
	var a RegAgente
	var missao, num int
	if err := tx.QueryRow("SELECT num FROM missao WHERE id = ?", missaoID).Scan(&missao); err != nil {
		return a, fmt.Errorf("missão %d: %w", missaoID, err)
	}
	if err := tx.QueryRow("SELECT COALESCE(MAX(num),0)+1 FROM agente WHERE missao_id = ? AND papel = ?", missaoID, papel).Scan(&num); err != nil {
		return a, err
	}
	prefixo, letra := "orq", "O"
	if papel == "ajudante" {
		prefixo, letra = "aj", "A"
	}
	res, err := tx.Exec("INSERT INTO agente (missao_id, papel, num, pai_id, task_id, sessao_nome, terminal, cli, modelo, effort, estado, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,'abrindo',?)",
		missaoID, papel, num, regNulo(paiID), regNulo(taskID), fmt.Sprintf("%s-%s-M%d-%s%d", prefixo, n.Slug, missao, letra, num),
		n.Terminal, regNulo(n.CLI), regNulo(n.Modelo), regNulo(n.Effort), agora())
	if err != nil {
		// os índices um_orq_vivo / um_aj_vivo recusam; aqui só se diz quem está no lugar
		vivo, e := regVivo(tx, missaoID, taskID)
		if e == nil {
			return a, fmt.Errorf("M%d já tem %s vivo (%s): feche antes de abrir outro", missao, vivo.Codigo(), vivo.SessaoNome)
		}
		return a, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return a, err
	}
	return regAgente(tx, id)
}

// CriarOrquestrador nasce "abrindo"; só há um vivo por missão, e os anteriores ficam no histórico.
func (r *Registro) CriarOrquestrador(missaoID int64, n RegNovoAgente) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		a, err = regNovo(tx, missaoID, 0, 0, "orquestrador", n)
		return err
	})
	return a, err
}

// Delegar cria um ajudante novo "abrindo" para a task e a põe em "delegada". Sem limite de ajudantes.
func (r *Registro) Delegar(taskID, paiID int64, n RegNovoAgente) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		t, err := regUma(tx, regCamposTask, regColTask+"WHERE id = ?", taskID)
		if err != nil {
			return fmt.Errorf("task %d: %w", taskID, err)
		}
		pai, err := regAgente(tx, paiID)
		if err != nil {
			return err
		}
		if pai.Papel != "orquestrador" || pai.MissaoID != t.MissaoID {
			return fmt.Errorf("%s não é da missão do orquestrador que pediu", t.Codigo)
		}
		if a, err = regNovo(tx, t.MissaoID, paiID, taskID, "ajudante", n); err != nil {
			return err
		}
		if t.Estado == "delegada" {
			return fmt.Errorf("%s já está delegada: %w", t.Codigo, ErrRegTransicao)
		}
		return regEstadoTask(tx, taskID, "delegada", "")
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

// regReabrir devolve um agente "encerrado" ou "falhou" a "abrindo", na mesma linha. Ajudante que ainda é
// o último de uma task "sem_entrega" a põe de volta em "delegada".
func regReabrir(tx *sql.Tx, id int64, terminal string) (RegAgente, error) {
	a, err := regAgente(tx, id)
	if err != nil {
		return a, err
	}
	if a.Estado != "encerrado" && a.Estado != "falhou" {
		return a, regRecusa(a, "abrindo")
	}
	var missao, atual int
	if err := tx.QueryRow("SELECT m.num, (SELECT COALESCE(MAX(num),0) FROM agente WHERE missao_id = m.id AND papel = 'orquestrador') FROM missao m WHERE m.id = ?",
		a.MissaoID).Scan(&missao, &atual); err != nil {
		return a, err
	}
	if a.Papel == "orquestrador" && a.Num < atual {
		return a, fmt.Errorf("%s é um orquestrador anterior da M%d e não reabre; o atual é o O%d: %w", a.Codigo(), missao, atual, ErrRegTransicao)
	}
	vivo, err := regVivo(tx, a.MissaoID, a.TaskID)
	switch {
	case err == nil && a.Papel == "ajudante":
		return a, fmt.Errorf("a task está com o %s: %w", vivo.Codigo(), ErrRegTransicao)
	case err == nil:
		return a, fmt.Errorf("M%d já tem %s vivo (%s): %w", missao, vivo.Codigo(), vivo.SessaoNome, ErrRegTransicao)
	case !errors.Is(err, sql.ErrNoRows):
		return a, err
	}
	if _, err := tx.Exec("UPDATE agente SET estado = 'abrindo', terminal = ?, pid = NULL, inicio_proc = NULL, codigo_saida = NULL, motivo_fim = NULL, fechar_em = NULL, vivo_em = NULL, fim_em = NULL WHERE id = ?",
		terminal, id); err != nil {
		return a, err
	}
	if a.Papel == "ajudante" {
		superado, err := regSuperado(tx, a)
		if err != nil {
			return a, err
		}
		if !superado {
			if _, err := tx.Exec("UPDATE task SET estado = 'delegada', motivo = NULL, atualizada_em = ? WHERE id = ? AND estado = 'sem_entrega'", agora(), a.TaskID); err != nil {
				return a, err
			}
		}
	}
	return regAgente(tx, id)
}

// Reabrir continua o mesmo agente (mesmo id e código) no terminal dado; depois vem o Ola, como num novo.
func (r *Registro) Reabrir(id int64, terminal string) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		a, err = regReabrir(tx, id, terminal)
		return err
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

// AbrirOrquestrador reabre o orquestrador da missão (o de maior num) ou, se não há nenhum, cria o O1.
// Reaberto, mantém cli, modelo e effort da linha: de n só vale o Terminal.
func (r *Registro) AbrirOrquestrador(missaoID int64, n RegNovoAgente) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		var id int64
		switch err := tx.QueryRow("SELECT id FROM agente WHERE missao_id = ? AND papel = 'orquestrador' ORDER BY num DESC LIMIT 1", missaoID).Scan(&id); {
		case errors.Is(err, sql.ErrNoRows):
			a, err = regNovo(tx, missaoID, 0, 0, "orquestrador", n)
			return err
		case err != nil:
			return err
		}
		a, err = regReabrir(tx, id, n.Terminal)
		return err
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

// regSuperado: já nasceu outro agente para o mesmo lugar (mesma task, ou orquestrador da mesma missão).
func regSuperado(q regQ, a RegAgente) (bool, error) {
	var n int
	err := q.QueryRow("SELECT count(*) FROM agente WHERE id > ? AND missao_id = ? AND papel = ? AND COALESCE(task_id,0) = ?",
		a.ID, a.MissaoID, a.Papel, a.TaskID).Scan(&n)
	return n > 0, err
}

func regMensagem(q regQ, m RegMensagem) error {
	_, err := q.Exec("INSERT INTO mensagem (missao_id, de_id, para_id, tipo, task_id, texto, criada_em) VALUES (?,?,?,?,?,?,?)",
		m.MissaoID, regNulo(m.DeID), regNulo(m.ParaID), m.Tipo, regNulo(m.TaskID), m.Texto, agora())
	return err
}

// regAviso manda ao orquestrador da missão um aviso sobre a task do ajudante.
func regAviso(tx *sql.Tx, a RegAgente, de int64, tipo, estado, texto string) error {
	var num int
	if err := tx.QueryRow("SELECT num FROM task WHERE id = ?", a.TaskID).Scan(&num); err != nil {
		return err
	}
	return regMensagem(tx, RegMensagem{MissaoID: a.MissaoID, DeID: de, Tipo: tipo, TaskID: a.TaskID,
		Texto: fmt.Sprintf("[orq:%03d] %s — %s", num, estado, texto)})
}

// regSemEntrega: o ajudante acabou e a task ainda está delegada a ele.
func regSemEntrega(tx *sql.Tx, a RegAgente, tipo, motivo string) error {
	if a.Papel != "ajudante" {
		return nil
	}
	var estado string
	if err := tx.QueryRow("SELECT estado FROM task WHERE id = ?", a.TaskID).Scan(&estado); err != nil {
		return err
	}
	superado, err := regSuperado(tx, a)
	if err != nil || superado || estado != "delegada" {
		return err
	}
	if err := regEstadoTask(tx, a.TaskID, "sem_entrega", motivo); err != nil {
		return err
	}
	return regAviso(tx, a, 0, tipo, "sem_entrega", motivo)
}

// AvisarParado manda ao orquestrador o aviso do ajudante que parou sem entregar. false = a task já não espera por ele
// (entregue, outro ajudante no lugar, ou ele não está mais vivo).
func (r *Registro) AvisarParado(id int64, motivo string) (avisou bool, err error) {
	_, err = r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		var estado string
		if a.Papel != "ajudante" || a.Estado != "vivo" {
			return nil
		}
		if err := tx.QueryRow("SELECT estado FROM task WHERE id = ?", a.TaskID).Scan(&estado); err != nil {
			return err
		}
		superado, err := regSuperado(tx, a)
		if err != nil || superado || estado != "delegada" {
			return err
		}
		avisou = true
		return regAviso(tx, a, 0, "texto", "parado", a.Codigo()+" parou sem entregar ("+motivo+")")
	})
	return avisou && err == nil, err
}

// regMudarAgente roda f com o agente lido na mesma transação e devolve como ele ficou.
func (r *Registro) regMudarAgente(id int64, f func(*sql.Tx, RegAgente) error) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		if a, err = regAgente(tx, id); err != nil {
			return err
		}
		if err = f(tx, a); err != nil {
			return err
		}
		a, err = regAgente(tx, id)
		return err
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

func regRecusa(a RegAgente, para string) error {
	return fmt.Errorf("%s está %s, não pode ir para %s: %w", a.Codigo(), a.Estado, para, ErrRegTransicao)
}

// Ola leva o agente a "vivo". Repetido com o mesmo processo não muda nada. Olá atrasado (agente "falhou")
// revive e devolve a task para "delegada"; se o lugar já foi ocupado ou houve c-close, volta
// "encerrado"/"duplicado" e quem chamou deve matar o processo.
func (r *Registro) Ola(id int64, pid int, inicioProc int64) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if pid <= 0 {
			return fmt.Errorf("olá com pid inválido: %d", pid)
		}
		switch a.Estado {
		case "vivo":
			if a.PID == pid && a.InicioProc == inicioProc {
				return nil
			}
			return regRecusa(a, "vivo de novo com outro processo")
		case "abrindo", "falhou":
		default:
			return regRecusa(a, "vivo")
		}
		atrasado := a.Estado == "falhou"
		if atrasado {
			superado, err := regSuperado(tx, a)
			if err != nil {
				return err
			}
			if superado || a.FecharEm != "" {
				_, err := tx.Exec("UPDATE agente SET estado = 'encerrado', motivo_fim = 'duplicado', pid = ?, inicio_proc = ?, fim_em = ? WHERE id = ?",
					pid, inicioProc, agora(), id)
				return err
			}
		}
		if _, err := tx.Exec("UPDATE agente SET estado = 'vivo', pid = ?, inicio_proc = ?, vivo_em = ?, fim_em = NULL, motivo_fim = NULL WHERE id = ?",
			pid, inicioProc, agora(), id); err != nil {
			return err
		}
		if !atrasado || a.Papel != "ajudante" {
			return nil
		}
		// reaberto de task já entregue: ela fica como está
		res, err := tx.Exec("UPDATE task SET estado = 'delegada', motivo = NULL, atualizada_em = ? WHERE id = ? AND estado = 'sem_entrega'", agora(), a.TaskID)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return err
		}
		return regAviso(tx, a, 0, "abriu_atrasado", "delegada", a.Codigo()+" abriu depois do prazo e segue trabalhando")
	})
}

// Falhou: "abrindo" → "falhou". motivo é "prazo" (sem olá) ou "nao_abriu" (wt/pty falhou).
// Depois do olá devolve ErrRegTransicao: o timer do prazo pode ignorar.
func (r *Registro) Falhou(id int64, motivo string) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if a.Estado != "abrindo" {
			return regRecusa(a, "falhou")
		}
		if motivo != "prazo" && motivo != "nao_abriu" {
			return fmt.Errorf("motivo de falha inválido: %q", motivo)
		}
		return regFalhar(tx, a, motivo, fmt.Sprintf("%s não abriu (%s)", a.Codigo(), motivo))
	})
}

// regFechadoPeloDono é o aviso (e o motivo da task) de quando o dono fecha pela tela quem não entregou.
func regFechadoPeloDono(a RegAgente) string {
	return a.Codigo() + " foi fechado pelo dono antes de entregar: não refaça sem falar com ele"
}

func regFalhar(tx *sql.Tx, a RegAgente, motivo, aviso string) error {
	if _, err := tx.Exec("UPDATE agente SET estado = 'falhou', motivo_fim = ?, fim_em = ? WHERE id = ?", motivo, agora(), a.ID); err != nil {
		return err
	}
	return regSemEntrega(tx, a, "falhou_abrir", aviso)
}

// PedirFechar marca o c-close. Se voltar "vivo", quem chamou mata o processo e o fim chega por Encerrar;
// "abrindo" vira "falhou" na hora e um olá atrasado é recusado como duplicado. Em quem já acabou só grava
// fechar_em, para o app tirar o painel.
func (r *Registro) PedirFechar(id int64) (RegAgente, error) { return r.pedirFechar(id, false) }

func (r *Registro) pedirFechar(id int64, dono bool) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if _, err := tx.Exec("UPDATE agente SET fechar_em = COALESCE(fechar_em, ?) WHERE id = ?", agora(), id); err != nil {
			return err
		}
		if a.Estado == "abrindo" {
			aviso := a.Codigo() + " não abriu (c-close)"
			if dono {
				aviso = regFechadoPeloDono(a)
			}
			return regFalhar(tx, a, "c-close", aviso)
		}
		return nil
	})
}

// Encerrar grava o fim do processo: fecha as sessões abertas e, sem entrega, a task vai para "sem_entrega".
// motivo: "saiu" (vira "c-close" se foi pedido), "app" ou "sumiu"; os dois últimos valem também para "abrindo".
// "dono" é o fim pedido pela tela: grava "c-close" e só o aviso muda.
func (r *Registro) Encerrar(id int64, motivo string, codigoSaida *int) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if motivo != "saiu" && motivo != "app" && motivo != "sumiu" && motivo != "dono" {
			return fmt.Errorf("motivo de fim inválido: %q", motivo)
		}
		if a.Estado != "vivo" && !(a.Estado == "abrindo" && motivo != "saiu") {
			return regRecusa(a, "encerrado")
		}
		dono := motivo == "dono"
		if dono || motivo == "saiu" && a.FecharEm != "" {
			motivo = "c-close"
		}
		if _, err := tx.Exec("UPDATE agente SET estado = 'encerrado', motivo_fim = ?, codigo_saida = ?, fim_em = ? WHERE id = ?", motivo, codigoSaida, agora(), id); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE sessao SET fechada_em = ?, motivo_fim = 'processo saiu' WHERE agente_id = ? AND fechada_em IS NULL", agora(), id); err != nil {
			return err
		}
		como := map[string]string{"saiu": "saiu", "c-close": "foi fechado (c-close)", "app": "parou com o app fechado", "sumiu": "sumiu"}[motivo]
		if codigoSaida != nil {
			como += fmt.Sprintf(" (código %d)", *codigoSaida)
		}
		aviso := a.Codigo() + " " + como + " sem c-deliver"
		if dono {
			aviso = regFechadoPeloDono(a)
		}
		return regSemEntrega(tx, a, "sem_entrega", aviso)
	})
}

// GravarInbox guarda o CLAUDE_CODE_MESSAGING_SOCKET da sessão.
func (r *Registro) GravarInbox(agenteID int64, inbox string) error {
	return regMudou(r.db.Exec("UPDATE agente SET inbox = ? WHERE id = ?", inbox, agenteID))
}

// ---------- sessão ----------

const regColSessao = "SELECT id, agente_id, session_id, origem, transcricao, COALESCE(copia,''), COALESCE(modelo,''), aberta_em, " +
	"COALESCE(fechada_em,''), COALESCE(motivo_fim,''), COALESCE(copiada_em,''), COALESCE(bytes,0) FROM sessao "

func regCamposSessao(s *RegSessao) []any {
	return []any{&s.ID, &s.AgenteID, &s.SessionID, &s.Origem, &s.Transcricao, &s.Copia, &s.Modelo, &s.AbertaEm,
		&s.FechadaEm, &s.MotivoFim, &s.CopiadaEm, &s.Bytes}
}

// AbrirSessao grava o olá ou o SessionStart (AgenteID, SessionID, Origem, Transcricao, Modelo).
// A mesma sessão de novo reabre a linha e renova aberta_em; campo vazio não apaga o que já havia.
func (r *Registro) AbrirSessao(s RegSessao) error {
	_, err := r.db.Exec(`INSERT INTO sessao (agente_id, session_id, origem, transcricao, modelo, aberta_em) VALUES (?,?,?,?,?,?)
		ON CONFLICT(agente_id, session_id) DO UPDATE SET origem = excluded.origem,
		transcricao = CASE excluded.transcricao WHEN '' THEN transcricao ELSE excluded.transcricao END,
		modelo = COALESCE(excluded.modelo, modelo), aberta_em = excluded.aberta_em, fechada_em = NULL, motivo_fim = NULL`,
		s.AgenteID, s.SessionID, s.Origem, s.Transcricao, regNulo(s.Modelo), time.Now().Format("2006-01-02T15:04:05.000Z07:00")) // ms: desempata a UltimaSessao
	return err
}

// FecharSessao não muda sessão já fechada (o SessionEnd e o fim do processo correm juntos).
func (r *Registro) FecharSessao(agenteID int64, sessionID, motivo string) error {
	return regMudou(r.db.Exec("UPDATE sessao SET motivo_fim = CASE WHEN fechada_em IS NULL THEN ? ELSE motivo_fim END, fechada_em = COALESCE(fechada_em, ?) WHERE agente_id = ? AND session_id = ?",
		motivo, agora(), agenteID, sessionID))
}

func (r *Registro) SessaoCopiada(agenteID int64, sessionID, copia string, bytes int64) error {
	return regMudou(r.db.Exec("UPDATE sessao SET copia = ?, bytes = ?, copiada_em = ? WHERE agente_id = ? AND session_id = ?",
		copia, bytes, agora(), agenteID, sessionID))
}

func (r *Registro) Sessoes(agenteID int64) ([]RegSessao, error) {
	return regLinhas(r.db, regCamposSessao, regColSessao+"WHERE agente_id = ? ORDER BY id", agenteID)
}

// UltimaSessao é a que o agente abriu por último e que de fato começou (com transcrição), para o --resume;
// sql.ErrNoRows se nenhuma começou.
func (r *Registro) UltimaSessao(agenteID int64) (RegSessao, error) {
	return regUma(r.db, regCamposSessao, regColSessao+"WHERE agente_id = ? AND transcricao <> '' ORDER BY julianday(aberta_em) DESC, id DESC LIMIT 1", agenteID)
}

// SessoesSemCopia são as que a reconciliação precisa copiar.
func (r *Registro) SessoesSemCopia() ([]RegSessao, error) {
	return regLinhas(r.db, regCamposSessao, regColSessao+"WHERE copiada_em IS NULL ORDER BY id")
}

// ---------- entrega ----------

const regColEntrega = "SELECT e.id, e.task_id, e.ajudante_id, e.n, e.estado, e.resumo, e.em, COALESCE(e.lida_em,''), COALESCE(e.lida_por,0), e.prova FROM entrega e "

func regCamposEntrega(e *RegEntrega) []any {
	return []any{&e.ID, &e.TaskID, &e.AjudanteID, &e.N, &e.Estado, &e.Resumo, &e.Em, &e.LidaEm, &e.LidaPor, &e.Prova}
}

// Entregar é o c-deliver: só o ajudante vivo da task entrega. Cada chamada é uma entrega n+1.
// prova é opcional (só a primeira vale).
func (r *Registro) Entregar(ajudanteID int64, estado, resumo string, prova ...RegProva) (e RegEntrega, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		a, err := regAgente(tx, ajudanteID)
		if err != nil {
			return err
		}
		superado, err := regSuperado(tx, a)
		if err != nil {
			return err
		}
		if a.Papel != "ajudante" || a.Estado != "vivo" || superado {
			return fmt.Errorf("c-deliver recusado: %s não é o ajudante vivo de uma task: %w", a.Codigo(), ErrRegTransicao)
		}
		var n int
		if err := tx.QueryRow("SELECT COALESCE(MAX(n),0)+1 FROM entrega WHERE task_id = ?", a.TaskID).Scan(&n); err != nil {
			return err
		}
		pj, err := regProvaJSON(prova)
		if err != nil {
			return err
		}
		res, err := tx.Exec("INSERT INTO entrega (task_id, ajudante_id, n, estado, resumo, em, prova) VALUES (?,?,?,?,?,?,?)", a.TaskID, a.ID, n, estado, resumo, agora(), pj)
		if err != nil {
			return err
		}
		if err := regEstadoTask(tx, a.TaskID, estado, ""); err != nil {
			return err
		}
		if err := regAviso(tx, a, a.ID, "entrega", estado, resumo+avisoProva(prova)); err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		e, err = regUma(tx, regCamposEntrega, regColEntrega+"WHERE e.id = ?", id)
		return err
	})
	if err != nil {
		e = RegEntrega{}
	}
	return e, err
}

// LerEntrega é o c-result: a entrega n (0 = a última), marcada como lida, e os avisos da task como entregues.
func (r *Registro) LerEntrega(taskID int64, n int, leitorID int64) (e RegEntrega, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		e, err = regUma(tx, regCamposEntrega, regColEntrega+"WHERE e.task_id = ?1 AND (?2 = 0 OR e.n = ?2) ORDER BY e.n DESC LIMIT 1", taskID, n)
		if err != nil {
			return fmt.Errorf("entrega da task %d: %w", taskID, err)
		}
		if _, err := tx.Exec("UPDATE entrega SET lida_em = COALESCE(lida_em, ?), lida_por = COALESCE(lida_por, ?) WHERE id = ?", agora(), regNulo(leitorID), e.ID); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE mensagem SET entregue_em = ?, entregue_a = ?, via = 'resposta' WHERE task_id = ? AND entregue_em IS NULL AND (para_id IS NULL OR para_id = ?)",
			agora(), regNulo(leitorID), taskID, leitorID); err != nil {
			return err
		}
		e, err = regUma(tx, regCamposEntrega, regColEntrega+"WHERE e.id = ?", e.ID)
		return err
	})
	if err != nil {
		e = RegEntrega{}
	}
	return e, err
}

func (r *Registro) Entregas(taskID int64) ([]RegEntrega, error) {
	return regLinhas(r.db, regCamposEntrega, regColEntrega+"WHERE e.task_id = ? ORDER BY e.n", taskID)
}

// EntregasNaoLidas de uma missão (0 = todas).
func (r *Registro) EntregasNaoLidas(missaoID int64) ([]RegEntrega, error) {
	return regLinhas(r.db, regCamposEntrega, regColEntrega+"JOIN task t ON t.id = e.task_id WHERE e.lida_em IS NULL AND (?1 = 0 OR t.missao_id = ?1) ORDER BY e.id", missaoID)
}

// ---------- mensagem ----------

func regCamposMensagem(m *RegMensagem) []any {
	return []any{&m.ID, &m.MissaoID, &m.DeID, &m.ParaID, &m.Tipo, &m.TaskID, &m.Texto, &m.CriadaEm, &m.EntregueEm, &m.EntregueA, &m.Via}
}

// CriarMensagem usa MissaoID, DeID, ParaID, Tipo, TaskID e Texto.
func (r *Registro) CriarMensagem(m RegMensagem) error { return regMensagem(r.db, m) }

// Para o agente: as endereçadas a ele e, se for orquestrador, as "ao orquestrador" da missão.
func regPendentes(q regQ, agenteID int64) ([]RegMensagem, error) {
	return regLinhas(q, regCamposMensagem, `SELECT m.id, m.missao_id, COALESCE(m.de_id,0), COALESCE(m.para_id,0), m.tipo, COALESCE(m.task_id,0), m.texto,
		m.criada_em, COALESCE(m.entregue_em,''), COALESCE(m.entregue_a,0), COALESCE(m.via,'')
		FROM mensagem m JOIN agente a ON a.id = ? AND a.missao_id = m.missao_id
		WHERE m.entregue_em IS NULL AND (m.para_id = a.id OR (m.para_id IS NULL AND a.papel = 'orquestrador')) ORDER BY m.id`, agenteID)
}

// Pendentes só lê.
func (r *Registro) Pendentes(agenteID int64) ([]RegMensagem, error) {
	return regPendentes(r.db, agenteID)
}

// EntregarMensagens devolve as pendentes e as marca entregues na mesma transação (ninguém recebe duas vezes).
// via: "rewake", "resposta", "inbox" ou "sendmessage".
func (r *Registro) EntregarMensagens(agenteID int64, via string) (out []RegMensagem, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		if out, err = regPendentes(tx, agenteID); err != nil {
			return err
		}
		for i := range out {
			out[i].EntregueEm, out[i].EntregueA, out[i].Via = agora(), agenteID, via
			if _, err := tx.Exec("UPDATE mensagem SET entregue_em = ?, entregue_a = ?, via = ? WHERE id = ?", out[i].EntregueEm, agenteID, via, out[i].ID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		out = nil
	}
	return out, err
}
