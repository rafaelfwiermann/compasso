package main

// Fechar, cancelar e reabrir etapa (c-step), e em que etapa entra a task delegada.

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

type argsPasso struct {
	Etapa  string `json:"etapa" jsonschema:"F3.2"`
	Estado string `json:"estado" jsonschema:"feita, cancelada ou aberta (reabre)"`
	Nota   string `json:"nota,omitempty" jsonschema:"o que foi conferido, ou por que fecha com algo faltando"`
}

// passo é o c-step.
func (n *Nucleo) passo(c chamador, a argsPasso) (string, error) {
	estado, nota := strings.ToLower(strings.TrimSpace(a.Estado)), strings.TrimSpace(a.Nota)
	if !slices.Contains([]string{"feita", "cancelada", "aberta"}, estado) {
		return "", fmt.Errorf("estado %q: use feita, cancelada ou aberta", a.Estado)
	}
	et, err := c.e.acharEtapa(c.m, a.Etapa)
	if err != nil {
		return "", err
	}
	q, err := c.e.quadro(c.m)
	if err != nil {
		return "", err
	}
	if err := q.conferirPasso(et, estado, nota); err != nil {
		return "", err
	}
	faltas := faltaNaEtapa(et, true)
	if et.Estado == "aberta" && estado == "feita" && nota == "" && len(faltas) > 0 {
		return "", fmt.Errorf("%s ainda não pode ser feita: %s. Resolva ou, se está feita mesmo assim, chame de novo com nota dizendo por quê",
			et.Codigo(), strings.Join(faltas, "; "))
	}
	if et, err = c.e.reg.MudarEtapa(et.ID, estado, nota, et.passo().Pausa); errors.Is(err, ErrRegTransicao) && estado != "aberta" {
		return "", fmt.Errorf("%w (para mudar uma etapa fechada, reabra antes com estado aberta)", err)
	} else if err != nil {
		return "", err
	}
	n.atualizarMissao(c.e, c.m.ID)
	n.publicar(Evento{Tipo: "frente", WS: c.e.ID})
	if q, err = c.e.quadro(c.m); err != nil {
		return "", err
	}
	f := q.daEtapa(et)
	feitas, total, _ := contagem(f, q.Perguntas)
	txt := fmt.Sprintf("%s %s: %s. %s %s: %d de %d etapas feitas", et.Codigo(), et.Nome, et.Estado, f.Codigo(), f.Nome, feitas, total)
	if estadoFrente(f, q.Perguntas) == estConcluido {
		txt += "; frente concluída"
	}
	txt += "."
	if f.Workflow == "" {
		return txt, nil
	}
	if estado == "feita" && len(faltas) > 0 { // sem entrega não chega aqui: é prova que falhou, e a nota diz por que vale
		txt += " Atenção: " + strings.Join(faltas, "; ") + "."
	}
	return txt + q.oQueVem(f, et), nil
}

// faltaNaEtapa: as tasks que valem (as não refeitas) sem entrega done ou, com provas, com prova que falhou na última entrega.
func faltaNaEtapa(et RegEtapa, provas bool) (faltas []string) {
	for _, t := range et.Tasks {
		if refeita(t, et.Tasks) {
			continue
		}
		falharam := 0
		if t.Entrega != nil {
			falharam = t.Entrega.Prova.Falharam
		}
		switch {
		case t.Estado != "done":
			faltas = append(faltas, fmt.Sprintf("a task %03d está sem entrega pronta (%s)", t.Num, estadoTask[t.Estado]))
		case provas && falharam > 0:
			faltas = append(faltas, fmt.Sprintf("a task %03d tem %d prova(s) que falharam", t.Num, falharam))
		}
	}
	return faltas
}

// etapaDaTask: a etapa pedida no c-delegate ou, sem pedido, a que a task já tem. ID 0 = avulsa.
// Etapa fechada é recusada: ela apareceria como feita com um ajudante trabalhando nela.
func (e *espaco) etapaDaTask(m RegMissao, t RegTask, codigo string) (et RegEtapa, err error) {
	if strings.TrimSpace(codigo) != "" {
		et, err = e.acharEtapa(m, codigo)
	} else if t.EtapaID != 0 {
		var fs []RegFrente
		fs, err = e.reg.Frentes(m.ID)
		for _, f := range fs {
			if i := slices.IndexFunc(f.Etapas, func(x RegEtapa) bool { return x.ID == t.EtapaID }); i >= 0 {
				et = f.Etapas[i]
			}
		}
	}
	if err == nil && et.ID != 0 && et.Estado != "aberta" {
		err = fmt.Errorf("%s está %s: reabra com c-step(etapa: %q, estado: \"aberta\") ou passe outra etapa", et.Codigo(), et.Estado, et.Codigo())
	}
	return et, err
}
