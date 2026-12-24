package main

// Registro: o que a Home pergunta de um projeto (projetos.go), também do que não está aberto, que se lê sem mudar nada nele;
// e a lista dos projetos no banco global.

import (
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"
)

// lerRegistro abre o banco de um projeto sem criar, migrar nem deixar arquivo ao lado dele. fechar solta tudo.
func lerRegistro(caminho string) (r *Registro, fechar func(), err error) {
	if _, err := os.Stat(caminho); err != nil {
		return nil, nil, err
	}
	copia := ""
	// immutable não olha o -wal, e o modo só leitura comum criaria um. Se o servidor caiu e deixou dado nele, lê numa cópia
	opcoes := "mode=ro&immutable=1"
	if st, err := os.Stat(caminho + "-wal"); err == nil && st.Size() > 0 {
		if copia, err = os.MkdirTemp("", "compasso-leitura-"); err != nil {
			return nil, nil, err
		}
		para := filepath.Join(copia, "compasso.db")
		if err := errors.Join(copiarArquivo(caminho, para), copiarArquivo(caminho+"-wal", para+"-wal")); err != nil {
			return nil, nil, errors.Join(err, os.RemoveAll(copia))
		}
		caminho, opcoes = para, "mode=rw"
	}
	// file: com o caminho escapado, porque um # ou um % no nome da pasta mudaria o endereço
	u := url.URL{Scheme: "file", Path: "/" + filepath.ToSlash(caminho), RawQuery: opcoes}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, nil, err
	}
	db.SetMaxOpenConns(1)
	return &Registro{db}, func() {
		db.Close()
		if copia != "" {
			os.RemoveAll(copia)
		}
	}, nil
}

// VersaoAtual: o formato do banco é o que este servidor conhece. O antigo só muda quando o dono abre o projeto.
func (r *Registro) VersaoAtual() (bool, error) {
	var v int
	err := r.db.QueryRow("PRAGMA user_version").Scan(&v)
	return v == len(regMigracoesProjeto()), err
}

// WorkspaceID: de que projeto da lista é este banco; "" = de nenhum ainda.
func (r *Registro) WorkspaceID() (id string, err error) {
	err = r.db.QueryRow("SELECT workspace_id FROM projeto").Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return id, err
}

// PerguntasAbertas conta as do projeto que ninguém respondeu, fora das missões arquivadas.
func (r *Registro) PerguntasAbertas() (n int, err error) {
	err = r.db.QueryRow("SELECT count(*) FROM pergunta p JOIN missao m ON m.id = p.missao_id WHERE p.respondida_em IS NULL AND m.estado <> ?",
		estadoArquivada).Scan(&n)
	return n, err
}

// Travados: os ajudantes que entregaram "blocked" e esperam o dono. É a regra do "travado" em app\src\main\estado.ts: não
// conta o que foi fechado de propósito, nem o que o dono já reabriu para conversar.
func (r *Registro) Travados() ([]int64, error) {
	return regLinhas(r.db, func(id *int64) []any { return []any{id} }, `SELECT a.id FROM agente a
		JOIN task t ON t.id = a.task_id JOIN missao m ON m.id = a.missao_id
		WHERE t.estado = 'blocked' AND m.estado <> ? AND a.id = (SELECT MAX(id) FROM agente WHERE task_id = t.id)
		AND (a.estado = 'vivo' AND julianday(a.vivo_em) <= julianday((SELECT em FROM entrega WHERE task_id = t.id ORDER BY n DESC LIMIT 1))
			OR a.estado IN ('encerrado','falhou') AND a.fechar_em IS NULL AND NOT (a.estado = 'falhou' AND a.fila_em IS NOT NULL))`, estadoArquivada)
}

// MoverWorkspace aponta o projeto para a pasta nova; o id, que é quem liga o histórico, fica.
func (g *RegistroGlobal) MoverWorkspace(id, pasta string) error {
	return regMudou(g.db.Exec("UPDATE workspace SET caminho = ? WHERE id = ?", filepath.Clean(pasta), id))
}

// EsquecerWorkspace tira o projeto da lista. O banco dele fica na pasta, e abri-la de novo o traz com o mesmo id.
func (g *RegistroGlobal) EsquecerWorkspace(id string) error {
	return regMudou(g.db.Exec("DELETE FROM workspace WHERE id = ?", id))
}
