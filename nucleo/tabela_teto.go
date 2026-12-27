package main

// A marca "No teto do Claude, abrir no Codex" (NoTeto) guardada: num arquivo ao lado do quem-faz.json, por id de linha. Dentro
// dele, um compasso de antes da marca a apagaria ao salvar a tabela. A cópia do histórico e a tela a levam na própria linha.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
)

func (n *Nucleo) arqMarcas() string { return filepath.Join(n.dados(n.Casa), "quem-faz-teto.json") }

// conferirNoTeto: o que está errado na marca; "" = nada. Se o modelo existe, quem diz é o Codex, ao abrir.
func conferirNoTeto(m *NoTeto) string {
	switch {
	case m == nil:
		return ""
	case m.Modelo == "":
		return "diga o modelo do Codex"
	case m.Effort == "":
		return "diga o esforço do Codex"
	}
	_, msg := conferirModelo(usoCodex, m.Modelo, m.Effort)
	return msg
}

// juntarMarcas põe na tabela do dono as marcas guardadas; "" = a do padrão. A que não serve fica de fora, com registro no log.
func (n *Nucleo) juntarMarcas(t *Tabela) {
	var marcas map[string]*NoTeto
	if err := lerJSON(n.arqMarcas(), &marcas); err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			n.avisarTabela(n.Casa, fmt.Errorf("%s: %w", n.arqMarcas(), err))
		}
		return
	}
	por := func(id string, e *Escolha) {
		m := marcas[id]
		if msg := conferirNoTeto(m); msg != "" {
			n.avisarTabela(n.Casa, fmt.Errorf("%s: %q: %s", n.arqMarcas(), id, msg))
		} else if m != nil {
			e.NoTeto = m
		}
	}
	por("", &t.Padrao)
	for i := range t.Linhas {
		por(t.Linhas[i].ID, &t.Linhas[i].Escolha)
	}
}

// gravarMarcas guarda as marcas à parte e devolve a tabela sem elas.
func (n *Nucleo) gravarMarcas(t Tabela) (Tabela, error) {
	marcas := map[string]*NoTeto{}
	tirar := func(id string, e *Escolha) {
		if e.NoTeto != nil {
			marcas[id], e.NoTeto = e.NoTeto, nil
		}
	}
	t.Linhas = slices.Clone(t.Linhas)
	tirar("", &t.Padrao)
	for i := range t.Linhas {
		tirar(t.Linhas[i].ID, &t.Linhas[i].Escolha)
	}
	if _, err := os.Stat(n.arqMarcas()); len(marcas) == 0 && errors.Is(err, os.ErrNotExist) {
		return t, nil
	}
	return t, gravarJSON(n.arqMarcas(), marcas)
}
