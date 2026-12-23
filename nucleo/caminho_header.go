package main

// O caminho do projeto no header X-Nucleo-Projeto do .mcp.json: como é escrito e como é lido. O Claude Code manda header
// em latin1, que o servidor lia como UTF-8 e que não tem 文 nem Ж: caminho fora do ASCII vai todo em ASCII.

import (
	"net/url"
	"strings"
	"unicode/utf8"
)

// prefixoPct marca o caminho com codificação de porcentagem. Nenhum caminho absoluto do Windows começa assim, então um %
// sem o prefixo é do nome da pasta e não se mexe.
const prefixoPct = "pct:"

// caminhoNoHeader: só com ASCII o caminho vai como é, para o .mcp.json de quem já funciona não ser regravado.
func caminhoNoHeader(p string) string {
	if strings.IndexFunc(p, func(r rune) bool { return r >= utf8.RuneSelf }) < 0 {
		return p
	}
	return prefixoPct + url.PathEscape(p)
}

// caminhoDoHeader lê o que caminhoNoHeader escreve e o .mcp.json antigo, com o caminho cru: em UTF-8 ou, como o Claude
// Code o manda, em latin1 (um byte por letra, que com acento não forma UTF-8 válido).
func caminhoDoHeader(v string) (string, error) {
	if resto, ok := strings.CutPrefix(v, prefixoPct); ok {
		return url.PathUnescape(resto)
	}
	if utf8.ValidString(v) {
		return v, nil
	}
	r := make([]rune, len(v))
	for i := range len(v) {
		r[i] = rune(v[i])
	}
	return string(r), nil
}
