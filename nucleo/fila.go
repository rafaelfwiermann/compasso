package main

// Regra da fila de ajudantes: com a medida (medida.go) e os limites (config.go), o ajudante novo abre ou espera.
// Só funções puras: sem banco, relógio nem Windows.

import (
	"fmt"
	"strings"
)

const (
	gb = 1 << 30
	// o que cada ajudante aberto há pouco (e o novo) ainda vai ocupar e a medida não mostra
	reservaAjudante = 8 * gb / 10 // bytes: medido, de 677 a 861 MB
	pontosAjudante  = 15          // de processador: suposição, entre um leve e um pesado
)

// Por que esperar. Vazio com abrir=false: a medida deixaria abrir, mas há gente na frente.
const (
	motivoMemoria     = "memoria"
	motivoProcessador = "processador"
	motivoMedindo     = "medindo"
)

// regraFila decide por um ajudante. recentes: abertos há pouco, que ainda não pesam por inteiro na medida;
// trabalhando: ajudantes em trabalho agora; esperando: quantos estão na fila na frente deste (0 para o primeiro dela).
func regraFila(m Medida, c Config, recentes, trabalhando, esperando int) (abrir bool, motivo string) {
	if !c.FilaLigada {
		return true, ""
	}
	motivo = aperto(m, c, recentes)
	if esperando > 0 {
		return false, motivo
	}
	// ninguém trabalhando: abre mesmo apertado, senão a fila não anda nunca
	if trabalhando == 0 || motivo == "" {
		return true, ""
	}
	return false, motivo
}

// aperto diz o que falta no computador para mais um ajudante; vazio: cabe, ou não deu para medir.
func aperto(m Medida, c Config, recentes int) string {
	olharProcessador := c.FilaProcessadorPct < 100
	switch {
	case m.Erro != nil:
		return ""
	case m.Livre < uint64(c.FilaMemoriaGB)*gb+reservaAjudante*uint64(recentes+1):
		return motivoMemoria
	case olharProcessador && !m.TemMedia:
		return motivoMedindo
	case olharProcessador && m.Processador+pontosAjudante*recentes > c.FilaProcessadorPct:
		return motivoProcessador
	}
	return ""
}

// fraseMedida: os números por trás da decisão, para o orquestrador e o dono.
func fraseMedida(m Medida, c Config) string {
	if m.Erro != nil {
		return "não consegui medir o computador: " + m.Erro.Error()
	}
	var partes []string
	if c.FilaProcessadorPct < 100 {
		uso := "ainda sendo medido"
		if m.TemMedia {
			uso = fmt.Sprintf("em %d%%", m.Processador)
		}
		partes = append(partes, fmt.Sprintf("processador %s, limite %d%% (média de 1 min)", uso, c.FilaProcessadorPct))
	}
	livre := strings.Replace(fmt.Sprintf("%.1f", float64(m.Livre)/gb), ".", ",", 1)
	partes = append(partes, fmt.Sprintf("memória livre %s GB, mínimo %d", livre, c.FilaMemoriaGB))
	return strings.Join(partes, "; ")
}
