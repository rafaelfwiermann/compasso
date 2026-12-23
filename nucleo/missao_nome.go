// Nome de missão: a busca por nome e o renomear usam o mesmo critério, para duas missões não atenderem pelo mesmo.
package main

import (
	"fmt"
	"strings"
)

// missaoAtende: m responde por nome (o código ou o nome, sem diferença de maiúsculas). nome já sem espaços sobrando.
func missaoAtende(m RegMissao, nome string) bool {
	return strings.EqualFold(nome, fmt.Sprintf("M%d", m.Num)) || (nome != "" && strings.EqualFold(nome, m.Nome))
}

// renomearMissao recusa o nome de outra missão e o código de missão. O próprio nome sempre pode, mesmo repetido
// em banco antigo.
func (e *espaco) renomearMissao(m RegMissao, ms []RegMissao, nome string) error {
	if !strings.EqualFold(nome, m.Nome) {
		for _, x := range ms {
			if x.ID != m.ID && missaoAtende(x, nome) {
				return recusado("a M%d (%s) já usa o nome %q: escolha outro nome", x.Num, x.Nome, nome)
			}
		}
		alvo := reAlvo.FindStringSubmatch(strings.ToUpper(nome))
		if alvo != nil && alvo[1] == "M" && !missaoAtende(m, nome) {
			return recusado("%q é código de missão e não pode ser nome: escolha outro", nome)
		}
	}
	return e.reg.RenomearMissao(m.ID, nome)
}
