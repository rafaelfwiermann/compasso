package main

// Registro: o agente pausado (5ª migração). O estado é "encerrado", que é o que uma tela antiga mostra; o que o separa de quem
// acabou é a hora da pausa. A task fica como estava, e nada disso gera aviso de quem parou, caiu ou sumiu.

import (
	"database/sql"
	_ "embed"
	"fmt"
)

//go:embed esquema-5.sql
var regEsquema5 string

// Pausado: sem processo, com a conversa guardada, à espera de continuar.
func (a RegAgente) Pausado() bool { return a.Estado == estadoEncerrado && a.PausadoEm != "" }

// Voltando: o processo novo já foi pedido, e o Claude ainda não deu sinal. Se não der, ele torna a ficar pausado.
func (a RegAgente) Voltando() bool { return a.DePe() && a.PausadoEm != "" }

// Pausar leva quem está vivo a pausado. encerrar roda dentro da transação e é quem confere pela última vez e mata o processo:
// se ela recusar, nada muda; e nunca fica gravado como pausado alguém que ainda tem processo.
func (r *Registro) Pausar(id int64, encerrar func() error) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if a.Estado != estadoVivo || a.FecharEm != "" {
			return regRecusa(a, "pausado")
		}
		if _, err := tx.Exec("UPDATE agente SET pausado_em = ? WHERE id = ?", agora(), id); err != nil {
			return err
		}
		if err := regPorPausado(tx, id, nil, ""); err != nil {
			return err
		}
		return encerrar()
	})
}

// regPorPausado: a hora da pausa não muda, nem quando ele tenta voltar e não consegue.
func regPorPausado(tx *sql.Tx, id int64, codigoSaida *int, falha string) error {
	if _, err := tx.Exec("UPDATE agente SET estado = 'encerrado', motivo_fim = NULL, codigo_saida = ?, fim_em = ?, pausa_falha = ? WHERE id = ?",
		codigoSaida, agora(), falha, id); err != nil {
		return err
	}
	_, err := tx.Exec("UPDATE sessao SET fechada_em = ?, motivo_fim = 'pausou' WHERE agente_id = ? AND fechada_em IS NULL", agoraMs(), id)
	return err
}

// Voltou: o Claude deu sinal, e a pausa acabou.
func (r *Registro) Voltou(id int64) error {
	_, err := r.db.Exec("UPDATE agente SET pausado_em = NULL, pausa_falha = '' WHERE id = ? AND estado = 'vivo'", id)
	return err
}

// GuardarFalha: por que o pausado nem chegou a ser aberto de novo.
func (r *Registro) GuardarFalha(id int64, falha string) error {
	_, err := r.db.Exec("UPDATE agente SET pausa_falha = ? WHERE id = ? AND estado = 'encerrado' AND pausado_em IS NOT NULL", falha, id)
	return err
}

const naoVoltouDaPausa = "%s não voltou da pausa: %s. Ele segue pausado, com a conversa guardada: tente c-continue de novo ou fale com o dono"

// AvisarNaoVoltou conta ao orquestrador, que tinha mandado continuar, que o ajudante segue pausado.
func (r *Registro) AvisarNaoVoltou(id int64) error {
	_, err := r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		return regAviso(tx, a, 0, "texto", "pausado", fmt.Sprintf(naoVoltouDaPausa, a.Codigo(), a.PausaFalha))
	})
	return err
}

// EsperaEntrega: a task ainda é deste ajudante e ele não a entregou, esteja ele de pé ou pausado.
func (r *Registro) EsperaEntrega(a RegAgente) (bool, error) { return regEsperaEntrega(r.db, a) }

// regFalhaAoVoltar: por que o processo de quem voltava da pausa acabou. Com o app fechado não há falha a mostrar.
func regFalhaAoVoltar(motivo string, codigo *int) string {
	switch {
	case motivo == "app":
		return ""
	case codigo != nil:
		return fmt.Sprintf("o Claude Code fechou ao abrir (código %d)", *codigo)
	}
	return "o Claude Code fechou ao abrir"
}

// Orquestrador: o atual da missão, o de maior número. sql.ErrNoRows se ela não tem.
func (r *Registro) Orquestrador(missaoID int64) (RegAgente, error) {
	return regUma(r.db, regCamposAgente, regColAgente+"WHERE missao_id = ? AND papel = 'orquestrador' ORDER BY num DESC LIMIT 1", missaoID)
}
