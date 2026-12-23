package main

// Registro: o banco global, com os projetos usados, os servidores que subiram e a configuração.

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
)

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
