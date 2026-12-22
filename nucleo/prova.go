package main

// Prova da entrega: o que o ajudante declara no c-deliver, quando ela é pedida e como aparece para quem lê.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// contar: as conferências que passaram e as que falharam. Sem prova, zero.
func (p *RegProva) contar() (passaram, falharam int) {
	if p == nil {
		return 0, 0
	}
	for _, x := range p.Provas {
		if x.Passou {
			passaram++
		} else {
			falharam++
		}
	}
	return passaram, falharam
}

// reNada: "nada" em nao_conferi não é ressalva.
var reNada = regexp.MustCompile(`(?i)^(nada|nenhum|nenhuma|n/a|-+)?\.?$`)

// limpa tira o que veio em branco.
func (p RegProva) limpa() (l RegProva) {
	for _, a := range p.Arquivos {
		if a = strings.TrimSpace(a); a != "" {
			l.Arquivos = append(l.Arquivos, a)
		}
	}
	for _, x := range p.Provas {
		x.Rodou, x.Resultado = strings.TrimSpace(x.Rodou), strings.TrimSpace(x.Resultado)
		if x.Rodou+x.Resultado != "" {
			l.Provas = append(l.Provas, x)
		}
	}
	if s := strings.TrimSpace(p.NaoConferi); !reNada.MatchString(s) {
		l.NaoConferi = s
	}
	return l
}

var errFaltaProva = errors.New("você mudou arquivos e não disse como conferiu. Chame c-deliver de novo com provas (o que rodou ou olhou, " +
	"o resultado e se passou) ou, se não conferiu, com nao_conferi dizendo o quê e por quê")

// pedirProva: done com arquivo mudado e sem prova é recusado uma vez por ajudante; na segunda passa, com ressalva.
// A marca fica na pasta dele: vale mesmo que o servidor recarregue entre as duas. Sem conseguir marcar, não recusa.
func pedirProva(dir, estado string, p RegProva) (RegProva, error) {
	if estado != "done" || len(p.Arquivos) == 0 || len(p.Provas) > 0 || p.NaoConferi != "" {
		return p, nil
	}
	f, err := os.OpenFile(filepath.Join(dir, "prova-pedida"), os.O_CREATE|os.O_EXCL, 0o644)
	if err == nil {
		_ = f.Close()
		return p, errFaltaProva
	}
	p.NaoConferi = "o ajudante não disse como conferiu"
	return p, nil
}

// avisoProva: a linha da prova no aviso ao orquestrador. "" = nada declarado.
func avisoProva(prova []RegProva) string {
	if len(prova) == 0 || len(prova[0].Provas) == 0 && prova[0].NaoConferi == "" {
		return ""
	}
	p := prova[0]
	passaram, falharam := p.contar()
	s := "\n  prova: nenhuma"
	if n := passaram + falharam; n > 0 {
		s = fmt.Sprintf("\n  prova: %d de %d passaram", passaram, n)
	}
	mostradas := 0
	for _, x := range p.Provas {
		if x.Passou {
			continue
		}
		if mostradas++; mostradas > 3 {
			s += fmt.Sprintf(" · e mais %d", falharam-3)
			break
		}
		s += " · FALHOU: " + umaLinha(x.Rodou+" → "+x.Resultado, 160)
	}
	if p.NaoConferi != "" {
		s += " · não conferiu: " + umaLinha(p.NaoConferi, 200)
	}
	return s
}

// secaoProva: a prova inteira, no arquivo da entrega. "" = nada declarado.
func secaoProva(p *RegProva) string {
	if p == nil || len(p.Arquivos)+len(p.Provas) == 0 && p.NaoConferi == "" {
		return ""
	}
	const tam = 1000 // por campo: o texto longo é dos detalhes
	var b strings.Builder
	b.WriteString("## Prova\n")
	for _, x := range p.Provas {
		s := "passou"
		if !x.Passou {
			s = "FALHOU"
		}
		fmt.Fprintf(&b, "- %s: %s → %s\n", s, umaLinha(x.Rodou, tam), umaLinha(x.Resultado, tam))
	}
	if p.NaoConferi != "" {
		b.WriteString("- não conferido: " + umaLinha(p.NaoConferi, tam) + "\n")
	}
	if len(p.Arquivos) > 0 {
		b.WriteString("- arquivos: " + strings.Join(p.Arquivos, ", ") + "\n")
	}
	return b.String()
}

// arvoreProva é a prova resumida, como o app lê.
type arvoreProva struct {
	Passaram int  `json:"passaram"`
	Falharam int  `json:"falharam"`
	Ressalva bool `json:"ressalva"`
}

func provaNaArvore(p *RegProva) *arvoreProva {
	if p == nil || len(p.Provas) == 0 && p.NaoConferi == "" {
		return nil
	}
	passaram, falharam := p.contar()
	return &arvoreProva{passaram, falharam, p.NaoConferi != ""}
}
