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

const regOndeFila = "estado = 'abrindo' AND fila_em IS NOT NULL"

// NaFila: criado, mas ainda sem processo nem prazo do olá.
func (a RegAgente) NaFila() bool { return a.Estado == "abrindo" && a.FilaEm != "" }

// DelegarNaFila é o Delegar de quem vai esperar: a task fica "delegada" e o ajudante, com código e lugar garantidos,
// nasce na fila.
func (r *Registro) DelegarNaFila(taskID, paiID int64, n RegNovoAgente) (RegAgente, error) {
	return r.delegar(taskID, paiID, n, true)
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
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if !a.NaFila() {
			return regForaDaFila(a)
		}
		_, err := tx.Exec("UPDATE agente SET fila_em = NULL, criado_em = ? WHERE id = ?", agora(), id)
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

func regForaDaFila(a RegAgente) error {
	return fmt.Errorf("%s não está mais na fila (está %s): %w", a.Codigo(), a.Estado, ErrRegTransicao)
}
