package main

// c-rename e o renomear do app: muda o nome legível de missão, agente ou task.

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

type argsRenomear struct {
	Alvo string `json:"alvo" jsonschema:"M1, O2, A3 ou o número da task (005)"`
	Nome string `json:"nome" jsonschema:"o nome novo, em uma linha"`
}

var reAlvo = regexp.MustCompile(`^([MOA]?)([0-9]+)$`)

// renomear muda só o nome legível. O e A são contados por missão: valem na missão m.
func (n *Nucleo) renomear(e *espaco, m RegMissao, a argsRenomear) (string, error) {
	nome := strings.Join(strings.Fields(a.Nome), " ")
	if nome == "" || len([]rune(nome)) > 80 {
		return "", errors.New("nome vazio ou com mais de 80 letras")
	}
	alvo := reAlvo.FindStringSubmatch(strings.ToUpper(strings.TrimSpace(a.Alvo)))
	if alvo == nil {
		return "", fmt.Errorf("alvo %q: use M1, O2, A3 ou o número da task (005)", a.Alvo)
	}
	num, _ := strconv.Atoi(alvo[2])
	novo := ""
	switch alvo[1] {
	case "M":
		e.nomes.Lock()
		defer e.nomes.Unlock()
		ms, err := e.reg.Missoes()
		if err != nil {
			return "", err
		}
		for _, x := range ms {
			if x.Num == num {
				if err := e.renomearMissao(x, ms, nome); err != nil {
					return "", err
				}
				m = x
				novo = fmt.Sprintf("%s · M%d %s", e.Nome, num, nome)
			}
		}
	case "":
		ts, err := e.reg.Tasks(0)
		if err != nil {
			return "", err
		}
		for _, x := range ts {
			if x.Num == num {
				if err := e.reg.RenomearTask(x.ID, nome); err != nil {
					return "", err
				}
				m.ID = x.MissaoID
				novo = x.Codigo + " · " + nome
			}
		}
	default:
		if m.ID == 0 {
			return "", fmt.Errorf("diga a missão de %s", a.Alvo)
		}
		as, err := e.reg.Agentes(m.ID)
		if err != nil {
			return "", err
		}
		for _, x := range as {
			if x.Codigo() == alvo[0] {
				if err := e.reg.RenomearAgente(x.ID, nome); err != nil {
					return "", err
				}
				if novo, err = e.reg.NomeLegivel(e.Nome, x.ID); err != nil {
					return "", err
				}
			}
		}
	}
	if novo == "" {
		return "", fmt.Errorf("%s não existe", a.Alvo)
	}
	n.atualizarMissao(e, m.ID)
	n.publicar(Evento{Tipo: "renomeado", WS: e.ID})
	return novo, nil
}
