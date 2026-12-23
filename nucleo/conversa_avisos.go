// O que entra na conversa sem ser fala de ninguém (aviso do compasso, abertura do orquestrador), contado ao dono em
// palavras. Quem classifica é a itensFala (conversa.go).
package main

import (
	"cmp"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

var (
	reOrq       = regexp.MustCompile(`\[orq:(\d+)\] (\w+) — `)
	estadoAviso = map[string]string{"parado": "parou", "na_fila": "na fila"} // o que não é estado de task
)

// resumoAbertura conta ao dono o que o compasso pediu ao abrir o orquestrador (perguntaInicial).
func resumoAbertura(texto string) string {
	switch {
	case strings.Contains(texto, "foi reaberta"):
		return "Conversa reaberta. Pedi ao orquestrador para contar o que mudou."
	case strings.Contains(texto, "Objetivo da missao"):
		return "Pedi ao orquestrador para começar o objetivo da missão."
	}
	return "Pedi ao orquestrador para contar onde a missão está."
}

// semCodigo troca o "[orq:001] sem_entrega" dos avisos por palavras.
func semCodigo(texto string) string {
	texto = reOrq.ReplaceAllStringFunc(texto, func(s string) string {
		m := reOrq.FindStringSubmatch(s)
		num, _ := strconv.Atoi(m[1])
		estado := cmp.Or(estadoTask[m[2]], estadoAviso[m[2]])
		if estado != "" {
			estado = " " + estado
		}
		return fmt.Sprintf("Tarefa %d%s: ", num, estado)
	})
	return strings.ReplaceAll(texto, "sem c-deliver", "sem entregar")
}

func resumoAviso(texto string) string {
	for _, re := range []*regexp.Regexp{reCompasso, reSumario} {
		if m := re.FindStringSubmatch(texto); m != nil && strings.TrimSpace(m[1]) != "" {
			return umaLinha(semCodigo(m[1]), maxResumo)
		}
	}
	return umaLinha(reMarcas.ReplaceAllString(texto, " "), maxResumo)
}
