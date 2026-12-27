package main

// Regra da fila de ajudantes: com a medida (medida.go) e os limites (config.go), o ajudante novo abre ou espera.
// Só funções puras: sem banco, relógio nem Windows. Quem lê, grava e abre é o fila_ajudantes.go.

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	gb = 1 << 30
	// o que cada ajudante aberto há pouco (e o novo) ainda vai ocupar e a medida não mostra
	reservaAjudante = 8 * gb / 10 // bytes: medido, de 677 a 861 MB
	pontosAjudante  = 15          // de processador: suposição, entre um leve e um pesado
	// quanto tempo um agente aberto leva para pesar por inteiro na medida: medido, de 257 a 677 MB
	tempoRecente = 3 * time.Minute
)

// Por que esperar. Vazio com abrir=false: a medida deixaria abrir, mas há gente na frente.
const (
	motivoMemoria     = "memoria"
	motivoProcessador = "processador"
	motivoMedindo     = "medindo"
	motivoApp         = "app"       // o terminal dele é do app, que não está conectado
	motivoDesligado   = "desligado" // o dono desligou o Claude Code no compasso
	motivoTeto        = "limite"    // as 5 horas do Claude estão no teto (fila_teto.go)
	// só de quem é do Codex: a task não cabe no limite dele (fila_cabe.go), ou ele não pode abrir agora
	motivoLimiteCodex = "limite_codex"
	motivoCodex       = "codex"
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

// motivosFila: por que cada um da fila, na ordem de chegada, ainda espera; vazio = abre agora. impedidos traz, para
// cada um, o motivo que não é do computador (o app, o Claude ou o Codex); vazio = nenhum. Quem abre já pesa na conta do
// seguinte, e só o impedido é pulado.
func motivosFila(m Medida, c Config, recentes, trabalhando int, impedidos []string) []string {
	motivos, presos := make([]string, len(impedidos)), 0
	for i, impedido := range impedidos {
		if impedido != "" {
			motivos[i] = impedido
			continue
		}
		abrir, motivo := regraFila(m, c, recentes, trabalhando, presos)
		if abrir {
			recentes, trabalhando = recentes+1, trabalhando+1
			continue
		}
		motivos[i], presos = motivo, presos+1
	}
	return motivos
}

// aperto diz o que falta no computador para mais um ajudante; vazio: cabe, ou não deu para medir.
func aperto(m Medida, c Config, recentes int) string {
	olharProcessador := c.FilaProcessadorPct < 100
	switch {
	case falhaDaMedida(m) != nil:
		return ""
	case m.Livre < minimoLivre(m, c)+reservaAjudante*uint64(recentes+1):
		return motivoMemoria
	case olharProcessador && !m.TemMedia:
		return motivoMedindo
	case olharProcessador && m.Processador+pontosAjudante*recentes > c.FilaProcessadorPct:
		return motivoProcessador
	}
	return ""
}

// falhaDaMedida: sem o total não há porcentagem, então vale como medida que falhou.
func falhaDaMedida(m Medida) error {
	if m.Erro == nil && m.Total == 0 {
		return errors.New("o Windows não informou o total de memória")
	}
	return m.Erro
}

// minimoLivre: a memória, em bytes, que deve sobrar neste computador.
func minimoLivre(m Medida, c Config) uint64 { return m.Total * uint64(c.FilaMemoriaPct) / 100 }

func emGB(bytes uint64) string {
	return strings.Replace(fmt.Sprintf("%.1f", float64(bytes)/gb), ".", ",", 1)
}

// fraseMedida: os números por trás da decisão, para o orquestrador e o dono.
func fraseMedida(m Medida, c Config) string {
	if err := falhaDaMedida(m); err != nil {
		return "não consegui medir o computador: " + err.Error()
	}
	var partes []string
	if c.FilaProcessadorPct < 100 {
		uso := "ainda sendo medido"
		if m.TemMedia {
			uso = fmt.Sprintf("em %d%%", m.Processador)
		}
		partes = append(partes, fmt.Sprintf("processador %s, limite %d%% (média de 1 min)", uso, c.FilaProcessadorPct))
	}
	partes = append(partes, fmt.Sprintf("memória livre %s GB, mínimo %s (%d%% de %s)",
		emGB(m.Livre), emGB(minimoLivre(m, c)), c.FilaMemoriaPct, emGB(m.Total)))
	return strings.Join(partes, "; ")
}

// porqueEspera: a frase da medida, com o que ela sozinha não explica.
func porqueEspera(motivo string, m Medida, c Config) string {
	switch motivo {
	case motivoApp:
		return "o app do compasso não está conectado"
	case motivoDesligado:
		return "o dono desligou o Claude Code no compasso"
	}
	s := fraseMedida(m, c)
	if motivo == motivoMemoria && m.Livre >= minimoLivre(m, c) || motivo == motivoProcessador && m.Processador <= c.FilaProcessadorPct {
		s += "; a conta reserva espaço para ele e para os que acabaram de abrir"
	}
	return s
}
