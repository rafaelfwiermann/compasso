package main

// Registro da fila de ajudantes (3ª migração): quem espera para abrir, desde quando, e as duas saídas (abrir ou não).
// Quem decide a hora de sair não é este arquivo. Cada saída confere, na própria transação, se o ajudante ainda está na
// fila: de duas ao mesmo tempo, uma vale e a outra recebe ErrRegTransicao.

import (
	"database/sql"
	_ "embed"
	"fmt"
)

//go:embed esquema-3.sql
var regEsquema3 string

// As mesmas regras do DePe e do NaFila, para o banco.
const (
	regOndeDePe = "estado IN ('" + estadoAbrindo + "','" + estadoVivo + "')"
	regOndeFila = "estado = '" + estadoAbrindo + "' AND fila_em IS NOT NULL"
)

// DePe: ocupa o lugar dele, a task ou a missão. Conta quem ainda abre e quem espera na fila; para "já tem processo" é o
// estadoVivo.
func (a RegAgente) DePe() bool { return a.Estado == estadoVivo || a.Estado == estadoAbrindo }

// NaFila: criado, mas ainda sem processo nem prazo do olá.
func (a RegAgente) NaFila() bool { return a.Estado == estadoAbrindo && a.FilaEm != "" }

// SaiuSemAbrir: saiu da fila sem nunca ter tido processo. Só TirarDaFila deixa "falhou" com fila_em: abrir e reabrir o apagam.
func (a RegAgente) SaiuSemAbrir() bool { return a.Estado == estadoFalhou && a.FilaEm != "" }

// TemAviso: a task já recebeu um aviso com este texto. É o que diz quem tirou da fila: o motivo_fim é "c-close" para os dois.
func (r *Registro) TemAviso(taskID int64, texto string) (tem bool, err error) {
	err = r.db.QueryRow("SELECT EXISTS (SELECT 1 FROM mensagem WHERE task_id = ? AND instr(texto, ?) > 0)", taskID, texto).Scan(&tem)
	return tem, err
}

// EntrarNaFila põe para esperar quem acabou de ser delegado. Só com o task.md já gravado: se o servidor cair antes, fica um
// "abrindo" comum, que o prazo do olá encerra com aviso, em vez de alguém na fila com o texto errado.
func (r *Registro) EntrarNaFila(id int64) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if a.Estado != estadoAbrindo {
			return regRecusa(a, "a fila")
		}
		_, err := tx.Exec("UPDATE agente SET fila_em = criado_em WHERE id = ?", id)
		return err
	})
}

// Fila são os que esperam no projeto, por ordem de chegada. A ordem é a do id: só se entra na fila ao nascer, e a hora
// tem segundos e muda com o relógio do Windows.
func (r *Registro) Fila() ([]RegAgente, error) {
	return regLinhas(r.db, regCamposAgente, regColAgente+"WHERE "+regOndeFila+" ORDER BY id")
}

// ContarFila conta os que esperam numa missão (0 = todas).
func (r *Registro) ContarFila(missaoID int64) (n int, err error) {
	err = r.db.QueryRow("SELECT count(*) FROM agente WHERE "+regOndeFila+" AND (?1 = 0 OR missao_id = ?1)", missaoID).Scan(&n)
	return n, err
}

// AbrirDaFila tira da fila para abrir: segue "abrindo", como quem acabou de ser delegado, e criado_em vira agora.
func (r *Registro) AbrirDaFila(id int64) (RegAgente, error) {
	return r.AbrirDaFilaCom(id, "", "", "", "")
}

// AbrirDaFilaCom abre com outra CLI, modelo e effort: no teto do Claude, o ajudante vai para o Codex. "" = fica o que ele tem. A conta
// é a da CLI nova, e só muda com ela.
func (r *Registro) AbrirDaFilaCom(id int64, cli, modelo, effort, conta string) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if !a.NaFila() {
			return regForaDaFila(a)
		}
		_, err := tx.Exec("UPDATE agente SET fila_em = NULL, criado_em = ?, cli = COALESCE(NULLIF(?, ''), cli), modelo = COALESCE(NULLIF(?, ''), modelo), "+
			"effort = COALESCE(NULLIF(?, ''), effort), conta = CASE ? WHEN '' THEN conta ELSE ? END WHERE id = ?", agora(), cli, modelo, effort, cli, conta, id)
		return err
	})
}

// TirarDaFila tira da fila sem abrir: o ajudante vai para "falhou", já com o fechamento pedido (não há painel a mostrar),
// a task para "sem_entrega", e o aviso vai para a task e para o orquestrador.
// motivo: "c-close" (o orquestrador ou o dono), "app" (o app fechou) ou "sumiu" (o servidor parou).
func (r *Registro) TirarDaFila(id int64, motivo, aviso string) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if motivo != "c-close" && motivo != "app" && motivo != "sumiu" {
			return fmt.Errorf("motivo de saída da fila inválido: %q", motivo)
		}
		if !a.NaFila() {
			return regForaDaFila(a)
		}
		if _, err := tx.Exec("UPDATE agente SET fechar_em = ? WHERE id = ?", agora(), id); err != nil {
			return err
		}
		return regFalhar(tx, a, motivo, aviso)
	})
}

// AvisarDemora manda ao orquestrador, uma vez por ajudante, o aviso de quem espera demais. A mensagem sai em nome dele
// (de_id): quem está na fila nunca abriu e não mandou nenhuma, então já ter uma é já ter avisado, até por outro servidor.
func (r *Registro) AvisarDemora(id int64, texto string) (avisou bool, err error) {
	_, err = r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if !a.NaFila() {
			return regForaDaFila(a)
		}
		var avisado bool
		if err := tx.QueryRow("SELECT EXISTS (SELECT 1 FROM mensagem WHERE de_id = ?)", id).Scan(&avisado); err != nil || avisado {
			return err
		}
		avisou = true
		return regAviso(tx, a, id, "texto", "na_fila", texto)
	})
	return avisou && err == nil, err
}

func regForaDaFila(a RegAgente) error {
	return fmt.Errorf("%s não está mais na fila (está %s): %w", a.Codigo(), a.Estado, ErrRegTransicao)
}
