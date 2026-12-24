package main

// Registro: o que a Home pergunta de um projeto (projetos.go), também do que não está aberto, que se lê sem mudar nada nele;
// e a lista dos projetos no banco global.

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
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
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(caminho), RawQuery: opcoes}
	if !strings.HasPrefix(u.Path, "/") { // o caminho de rede já começa com as barras dele
		u.Path = "/" + u.Path
	}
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

// chaveNomeCurto + o nome curto, na config: o id do projeto que o usou e saiu da lista.
const chaveNomeCurto = "nome_curto:"

// EsquecerWorkspace tira o projeto da lista. O banco dele fica na pasta, e abri-la de novo o traz com o mesmo id. O nome
// curto continua dele: é também o da memória entre conversas, e outra pasta que o pegasse leria a dele.
func (g *RegistroGlobal) EsquecerWorkspace(id string) error {
	return regTx(g.db, func(tx *sql.Tx) error {
		if _, err := tx.Exec("INSERT OR REPLACE INTO config SELECT ? || slug, id FROM workspace WHERE id = ?", chaveNomeCurto, id); err != nil {
			return err
		}
		return regMudou(tx.Exec("DELETE FROM workspace WHERE id = ?", id))
	})
}

// regNomeCurto: o que o projeto já teve ou, se é novo, o da pasta, com um número se ele é ou já foi de outro.
func regNomeCurto(tx *sql.Tx, id, pasta string) (string, error) {
	var curto string
	// a versão anterior não conhece a guarda, e pode ter dado o nome a outro que está na lista
	err := tx.QueryRow(`SELECT substr(chave, length(?1) + 1) FROM config WHERE substr(chave, 1, length(?1)) = ?1 AND valor = ?2
		AND substr(chave, length(?1) + 1) NOT IN (SELECT slug FROM workspace)`, chaveNomeCurto, id).Scan(&curto)
	if !errors.Is(err, sql.ErrNoRows) {
		return curto, err
	}
	base := slug(filepath.Base(pasta), "projeto")
	curto = base
	for i := 2; ; i++ {
		var n int
		if err := tx.QueryRow("SELECT (SELECT count(*) FROM workspace WHERE slug = ?1) + (SELECT count(*) FROM config WHERE chave = ?2 || ?1)", curto, chaveNomeCurto).Scan(&n); err != nil {
			return "", err
		}
		if n == 0 {
			return curto, nil
		}
		curto = fmt.Sprintf("%s-%d", base, i)
	}
}
