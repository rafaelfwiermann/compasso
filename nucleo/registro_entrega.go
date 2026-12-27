package main

// Registro: as entregas dos ajudantes e as mensagens (avisos) ao orquestrador.

import (
	"database/sql"
	"fmt"
)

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
		if a.Papel != "ajudante" || a.Estado != estadoVivo || superado {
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

// LerEntrega é o c-result: a entrega n (0 = a última). Ela e as anteriores ficam lidas, e os avisos da task até ela, entregues; o
// de uma entrega mais nova ainda não foi visto.
func (r *Registro) LerEntrega(taskID int64, n int, leitorID int64) (e RegEntrega, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		e, err = regUma(tx, regCamposEntrega, regColEntrega+"WHERE e.task_id = ?1 AND (?2 = 0 OR e.n = ?2) ORDER BY e.n DESC LIMIT 1", taskID, n)
		if err != nil {
			return fmt.Errorf("entrega da task %d: %w", taskID, err)
		}
		if _, err := tx.Exec("UPDATE entrega SET lida_em = COALESCE(lida_em, ?), lida_por = COALESCE(lida_por, ?) WHERE task_id = ? AND n <= ?", agora(), regNulo(leitorID), taskID, e.N); err != nil {
			return err
		}
		// a mensagem não diz de que entrega é: é até esta se vieram depois dela tantos avisos de entrega quantas são as mais novas
		if _, err := tx.Exec(`UPDATE mensagem SET entregue_em = ?1, entregue_a = ?2, via = 'resposta'
			WHERE task_id = ?3 AND entregue_em IS NULL AND (para_id IS NULL OR para_id = ?4) AND
			(SELECT count(*) FROM mensagem d WHERE d.task_id = ?3 AND d.tipo = 'entrega' AND d.id > mensagem.id) >=
			(SELECT count(*) FROM entrega WHERE task_id = ?3 AND n > ?5)`, agora(), regNulo(leitorID), taskID, leitorID, e.N); err != nil {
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

// regUltimasEntregas: a última entrega de cada task da missão, por task. Não marca como lida, ao contrário do LerEntrega. A
// prova é contada no banco: trazer o texto de todas era quase todo o custo da árvore.
func regUltimasEntregas(q regQ, missaoID int64) (map[int64]*RegUltimaEntrega, error) {
	es, err := regLinhas(q, func(e *RegUltimaEntrega) []any {
		return []any{&e.TaskID, &e.N, &e.Resumo, &e.Em, &e.Prova.Passaram, &e.Prova.Falharam, &e.Prova.Ressalva}
	}, `SELECT e.task_id, e.n, e.resumo, e.em, COALESCE(SUM(p.value ->> 'passou'),0), COALESCE(SUM(NOT p.value ->> 'passou'),0),
		TRIM(COALESCE(e.prova ->> 'nao_conferi','')) <> ''
		FROM task t JOIN entrega e ON e.task_id = t.id LEFT JOIN json_each(e.prova, '$.provas') p
		WHERE t.missao_id = ? AND e.n = (SELECT MAX(n) FROM entrega WHERE task_id = t.id) GROUP BY e.id`, missaoID)
	if err != nil {
		return nil, err
	}
	ultima := map[int64]*RegUltimaEntrega{}
	for i := range es {
		ultima[es[i].TaskID] = &es[i]
	}
	return ultima, nil
}

// EntregasNaoLidas de uma missão (0 = todas).
func (r *Registro) EntregasNaoLidas(missaoID int64) ([]RegEntrega, error) {
	return regLinhas(r.db, regCamposEntrega, regColEntrega+"JOIN task t ON t.id = e.task_id WHERE e.lida_em IS NULL AND (?1 = 0 OR t.missao_id = ?1) ORDER BY e.id", missaoID)
}

// ---------- mensagem ----------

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
		Texto: textoDoAviso(fmt.Sprintf("%03d", num), estado, texto)})
}

// textoDoAviso: o aviso sobre uma task, com o número e a situação dela. reOrq (conversa_avisos.go) lê o começo.
func textoDoAviso(task, estado, texto string) string {
	return "[orq:" + task + "] " + estado + " — " + texto
}

func regCamposMensagem(m *RegMensagem) []any {
	return []any{&m.ID, &m.MissaoID, &m.DeID, &m.ParaID, &m.Tipo, &m.TaskID, &m.Texto, &m.CriadaEm, &m.EntregueEm, &m.EntregueA, &m.Via}
}

// CriarMensagem usa MissaoID, DeID, ParaID, Tipo, TaskID e Texto.
func (r *Registro) CriarMensagem(m RegMensagem) error { return regMensagem(r.db, m) }

// AvisarVolta manda ao orquestrador da missão o aviso da volta do limite. Os de parada pelo limite que ele ainda não leu
// saem: contradiriam este.
func (r *Registro) AvisarVolta(missaoID int64, texto string) error {
	return regTx(r.db, func(tx *sql.Tx) error {
		if _, err := tx.Exec("UPDATE mensagem SET entregue_em = ? WHERE missao_id = ? AND entregue_em IS NULL AND tipo = 'texto' AND instr(texto, ?) > 0",
			agora(), missaoID, parouLimite); err != nil {
			return err
		}
		return regMensagem(tx, RegMensagem{MissaoID: missaoID, Tipo: "texto", Texto: texto})
	})
}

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
