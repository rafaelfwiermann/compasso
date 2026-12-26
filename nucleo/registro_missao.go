package main

// Registro: missões e tasks.

import (
	"database/sql"
	"fmt"
	"slices"
	"strings"
)

// ---------- missão ----------

// Arquivar é o único passo para encerrar uma missão: usa 'arquivada' e arquivada_em; 'concluida' e concluida_em seguem sem uso.
const estadoArquivada = "arquivada"

// missaoArquivada: a recusa de tudo que abriria alguém numa missão arquivada.
func missaoArquivada(num int) error {
	return recusado("a M%d está arquivada: desarquive antes", num)
}

// Codigo é o M<n> da missão.
func (m RegMissao) Codigo() string { return fmt.Sprintf("M%d", m.Num) }

const regColMissao = "SELECT id, num, nome, objetivo, estado, criada_em, COALESCE(arquivada_em,'') FROM missao "

func regCamposMissao(m *RegMissao) []any {
	return []any{&m.ID, &m.Num, &m.Nome, &m.Objetivo, &m.Estado, &m.CriadaEm, &m.ArquivadaEm}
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

// MissaoPorCodigo acha pelo M<n>, sem diferença de maiúscula; sql.ErrNoRows se não há.
func (r *Registro) MissaoPorCodigo(codigo string) (RegMissao, error) {
	ms, err := r.Missoes()
	if err != nil {
		return RegMissao{}, err
	}
	if i := slices.IndexFunc(ms, func(m RegMissao) bool { return strings.EqualFold(codigo, m.Codigo()) }); i >= 0 {
		return ms[i], nil
	}
	return RegMissao{}, sql.ErrNoRows
}

// ArquivarMissao confere, na mesma transação, que ninguém da missão está de pé: daí em diante regNovo e regReabrir
// recusam, e nada abre no meio.
func (r *Registro) ArquivarMissao(id int64) error {
	return regTx(r.db, func(tx *sql.Tx) error {
		m, err := regUma(tx, regCamposMissao, regColMissao+"WHERE id = ?", id)
		if err != nil {
			return err
		}
		if m.Estado == estadoArquivada {
			return recusado("a M%d já está arquivada", m.Num)
		}
		var dePe int
		if err := tx.QueryRow("SELECT count(*) FROM agente WHERE missao_id = ? AND "+regOndeDePe, id).Scan(&dePe); err != nil {
			return err
		}
		if dePe > 0 {
			return recusado("alguém da M%d abriu agora: tente arquivar de novo", m.Num)
		}
		return regMudou(tx.Exec("UPDATE missao SET estado = ?, arquivada_em = ? WHERE id = ?", estadoArquivada, agora(), id))
	})
}

// DesarquivarMissao devolve a missão como estava: arquivar não mudou mais nada dela. sql.ErrNoRows = não estava arquivada.
func (r *Registro) DesarquivarMissao(id int64) error {
	return regMudou(r.db.Exec("UPDATE missao SET estado = 'ativa', arquivada_em = NULL WHERE id = ? AND estado = ?", id, estadoArquivada))
}

// Renomear* mudam só o nome legível: num, codigo, sessao_nome e pastas não mudam.
func (r *Registro) RenomearMissao(id int64, nome string) error {
	return regMudou(r.db.Exec("UPDATE missao SET nome = ? WHERE id = ?", nome, id))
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

func (r *Registro) RenomearTask(id int64, nome string) error {
	return regMudou(r.db.Exec("UPDATE task SET nome = ? WHERE id = ?", nome, id))
}
