package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// O nome, a descrição e o esquema das ferramentas entram no contexto de toda sessão que as carrega: um teto, para descrição nova
// não crescer sem ninguém ver.
func TestPesoDasFerramentas(t *testing.T) {
	_, _, _, orq, _, _ := cenaNav(t) // a lista é a mesma para o ajudante: quem recusa é a chamada
	todas := regOk(orq.ListTools(t.Context(), nil))(t).Tools
	doNavegador := func(nome string) bool { return strings.HasPrefix(nome, prefixoNavegador) }
	for _, x := range []struct {
		quais string
		conta func(nome string) bool
		teto  int // letras
	}{
		{"as de sempre", func(nome string) bool { return !doNavegador(nome) }, 9500}, // 9000 até o c-team, que já entrou com o formato do time fora do esquema (formatoDoTime)
		{"as do navegador", doNavegador, 3100},
		{"o c-ask", func(nome string) bool { return nome == "c-ask" }, 1390},
	} {
		total, partes := 0, []string{}
		for _, f := range todas {
			if x.conta(f.Name) {
				letras := len([]rune(string(regOk(json.Marshal(f))(t))))
				total, partes = total+letras, append(partes, fmt.Sprintf("%s %d", f.Name, letras))
			}
		}
		if total == 0 || total > x.teto {
			t.Errorf("%s: somam %d letras, e o teto é %d: %s", x.quais, total, x.teto, strings.Join(partes, ", "))
		}
	}
}
