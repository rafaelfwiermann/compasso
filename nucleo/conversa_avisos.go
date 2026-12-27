// O que entra na conversa sem ser fala de ninguém (aviso do compasso, abertura do orquestrador), contado ao dono em
// palavras. Quem classifica é a itensFala (conversa.go).
package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

var (
	reOrq       = regexp.MustCompile(`\[orq:(\d+)\] (\w+) — `)
	reAbriTime  = regexp.MustCompile(`O time "(.+)" ja esta abrindo`)        // o pedirTime
	estadoAviso = map[string]string{"parado": "parou", "na_fila": "na fila"} // o que não é estado de task
)

// resumoAbertura conta ao dono o que o compasso pediu ao abrir o orquestrador (perguntaInicial).
func resumoAbertura(texto string) string {
	if m := reAbriTime.FindStringSubmatch(texto); m != nil {
		return "Abri o time " + m[1] + " para este pedido."
	}
	switch {
	case strings.Contains(texto, "foi reaberta"):
		return "Conversa reaberta. Pedi ao orquestrador para contar o que mudou."
	case strings.Contains(texto, "Objetivo da missao"):
		return "Pedi ao orquestrador para começar o objetivo da missão."
	}
	return "Pedi ao orquestrador para contar onde a missão está."
}

// paraODono: o que no aviso é ordem para o agente ou nome de ferramenta, e o que o dono lê no lugar. Aviso novo com um
// desses entra aqui e no TestAvisoSemNomeInterno.
var paraODono = []struct {
	re   *regexp.Regexp
	vira string
}{
	// a pergunta: o resto do aviso diz ao orquestrador o que fazer com a resposta
	{regexp.MustCompile(`(P\d+): o dono respondeu pelo app, e disse (pode seguir|ainda não)( \("(?:[^"\\]|\\.)*"\))?\.[^\n]*`), "$1: você respondeu “$2”$3."},
	{regexp.MustCompile(`(P\d+) venceu sem resposta do dono (\(.*?\))\. Não é resposta dele[^\n]*?Siga com a recomendada: ([^\n]*?)\. Comece a sua próxima mensagem[^\n]*`), "$1 venceu sem a sua resposta $2. Vale a recomendada: $3."},
	{regexp.MustCompile(`(?s)ainda não vale\. Mostre ao dono.*?O texto inteiro: c-workflow\("[^"]*"\)\.`), "ainda não vale sem o seu ok."},
	{regexp.MustCompile(`\s*→ leia com c-result\("[^"]*"\)`), ""},
	{regexp.MustCompile(` \(c-close\)`), ""},
	{regexp.MustCompile(`sem c-deliver`), "sem entregar"},
	{regexp.MustCompile(`espera você mandar continuar \(c-continue\)`), "espera o orquestrador mandar continuar"},
	{regexp.MustCompile(`Precisam de você \(c-continue\)`), "Esperam o orquestrador mandar continuar"},
	{regexp.MustCompile(` ?(Para ele seguir, chame c-continue|Resolvido isso, chame c-continue para ele seguir|Chame c-continue para ele seguir|Não chame c-continue para eles|Não feche nem delegue de novo)\.`), ""},
	{regexp.MustCompile(`; siga de onde parou|; se ainda precisar, delegue de novo| Delegue de novo se ainda precisar|: não refaça sem falar com ele`), ""},
	{regexp.MustCompile(`O c-close deles libera espaço`), "Fechar os painéis deles libera espaço"},
	{regexp.MustCompile(`pelo dono`), "por você"},
	{regexp.MustCompile(`O dono chamou (.+) pela tela, e o A\d+ (está abrindo|está na fila)\.[^\n]*`), "Você chamou $1, que $2."},
}

// semCodigo troca o "[orq:001] sem_entrega" e os nomes internos dos avisos por palavras. O agente recebe o texto como está.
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
	for _, t := range paraODono {
		texto = t.re.ReplaceAllString(texto, t.vira)
	}
	return texto
}

func resumoAviso(texto string) string {
	for _, re := range []*regexp.Regexp{reCompasso, reSumario} {
		if m := re.FindStringSubmatch(texto); m != nil && strings.TrimSpace(m[1]) != "" {
			doCompasso, _, _ := strings.Cut(m[1], tituloDoDono) // o resumo é o do aviso, sem o acréscimo do dono
			return umaLinha(semCodigo(strings.TrimSpace(doCompasso)), maxResumo)
		}
	}
	return umaLinha(reMarcas.ReplaceAllString(texto, " "), maxResumo)
}

// recusaEsperada: o tool_result é de uma recusa de caminho normal (aindaNao).
func recusaEsperada(conteudo json.RawMessage) bool {
	bs, err := blocosDe(conteudo)
	texto, _ := falaDe(bs)
	return err == nil && strings.HasPrefix(texto, aindaNao)
}
