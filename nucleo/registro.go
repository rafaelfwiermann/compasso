package main

// Registro da v2 (docs/arquitetura-v2.md, seção 2): os tipos, a base comum (abrir, migrar, transação, consulta) e o banco
// do projeto. O banco global está em registro_global.go, e cada assunto do projeto num registro_<assunto>.go.
// Cada escrita é uma transação curta; nada lento roda dentro dela.

import (
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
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
	ArquivadaEm                      string // "" = não está arquivada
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
	Conta                   string // o id; "" = a do programa. Quem precisa dela usa contaDo (contas_limites.go)
	Estado                  string
	PID                     int
	InicioProc              int64
	CodigoSaida             *int
	MotivoFim, FecharEm     string
	Inbox                   string
	CriadoEm, VivoEm, FimEm string
	// Quando entrou na fila; só vale com o Estado: use NaFila. Situação nova de agente faz igual, como a pausa logo abaixo:
	// uma coluna de hora, e não um quinto estado. O CHECK do banco só aceita os quatro, mudá-lo exige refazer a tabela, e a
	// tela antiga segue mostrando um estado que ela conhece.
	FilaEm string
	// Quando foi pausado (use Pausado e Voltando, em registro_pausa.go) e por que não voltou da última vez.
	PausadoEm, PausaFalha string
}

// Os estados do agente: os mesmos do CHECK da tabela agente.
const (
	estadoAbrindo   = "abrindo"
	estadoVivo      = "vivo"
	estadoEncerrado = "encerrado"
	estadoFalhou    = "falhou"
)

// Codigo é o O<n> / A<n> do agente.
func (a RegAgente) Codigo() string {
	if a.Papel == "orquestrador" {
		return fmt.Sprintf("O%d", a.Num)
	}
	return fmt.Sprintf("A%d", a.Num)
}

// RegNovoAgente é o que quem abre o processo escolhe; Slug é o do workspace (vai no sessao_nome).
type RegNovoAgente struct {
	Slug, Terminal, CLI, Modelo, Effort string
	Conta                               string // o id; vazio = a do programa
	Contas                              string // só do orquestrador: as da missão (contasDaMissao, em JSON)
	DoZero                              bool   // no orquestrador: a conversa é nova, e fica nesta Conta e com estas Contas
}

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

// RegUltimaEntrega é a entrega sem o texto da prova: para quem lê a de todas as tasks de uma vez.
type RegUltimaEntrega struct {
	TaskID     int64
	N          int
	Resumo, Em string
	Prova      RegContaProva
}

// RegContaProva: quantas conferências passaram e falharam, e se algo ficou sem conferir. Zerada = nada declarado.
type RegContaProva struct {
	Passaram, Falharam int
	Ressalva           bool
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

// regCompactar regrava um banco fechado, de qualquer programa: o SQLite deixa no arquivo o texto das linhas apagadas.
func regCompactar(caminho string) error {
	return regEmOutro(caminho, "PRAGMA journal_mode=DELETE", "VACUUM") // sem o -wal, que também guardaria sobra
}

// regFoto grava em para uma cópia inteira de um banco, que pode estar aberto em outro programa.
func regFoto(caminho, para string) error {
	return regEmOutro(caminho, "VACUUM INTO '"+strings.ReplaceAll(para, "'", "''")+"'")
}

// regEstragado: o arquivo não é um banco que se consiga ler. Disco cheio e banco preso não contam.
func regEstragado(err error) bool {
	var e *sqlite.Error
	return errors.As(err, &e) && (e.Code()&0xff == sqlite3.SQLITE_CORRUPT || e.Code()&0xff == sqlite3.SQLITE_NOTADB)
}

// regEsquecerPreferencias: o ai-memory guarda o nome das preferências esquecidas, que traz as palavras delas.
func regEsquecerPreferencias(caminho string, paginas []string) error {
	var cs []string
	for _, p := range paginas {
		cs = append(cs, "DELETE FROM profile_entry_ledger WHERE path = '"+strings.ReplaceAll(p, "'", "''")+"'")
	}
	return regEmOutro(caminho, cs...)
}

func regEmOutro(caminho string, comandos ...string) error {
	db, err := sql.Open("sqlite", caminho+"?_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	db.SetMaxOpenConns(1)
	for _, c := range comandos {
		if err == nil {
			_, err = db.Exec(c)
		}
	}
	return errors.Join(err, db.Close())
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

// ---------- banco do projeto ----------

// regMigracoesProjeto: migração nova entra no fim.
func regMigracoesProjeto() []string {
	_, projeto, _ := strings.Cut(regEsquema, "-- @projeto")
	return []string{projeto, regEsquema2, regEsquema3, regEsquema4, regEsquema5}
}

func abrirRegistro(caminho string) (*Registro, error) {
	db, err := regAbrir(caminho, regMigracoesProjeto())
	if err != nil {
		return nil, err
	}
	return &Registro{db}, nil
}

func (r *Registro) Fechar() error { return r.db.Close() }
