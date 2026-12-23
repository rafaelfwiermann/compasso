package main

// Os diálogos abertos guardados em arquivo, na pasta do agente: o servidor que reinicia com uma permissão na tela não teria
// como saber dela, porque o hook não se repete e na transcrição ela é igual a um comando rodando.

import (
	"errors"
	"os"
	"path/filepath"
	"time"
)

type dialogosEmArquivo struct {
	Marca    string            `json:"marca"` // a da abertura: o de outra não conta
	Dialogos []dialogoGuardado `json:"dialogos"`
}

type dialogoGuardado struct {
	Quem       string    `json:"quem,omitempty"`
	ID         string    `json:"id,omitempty"`
	Ferramenta string    `json:"ferramenta,omitempty"`
	Entrada    string    `json:"entrada"`
	Pergunta   string    `json:"pergunta"`
	Desde      time.Time `json:"desde"`
	Pedido     bool      `json:"pedido"`
}

func (e *espaco) arqDialogos(a RegAgente) (string, error) {
	dir, err := e.dirAgente(a)
	return filepath.Join(dir, "dialogos.json"), err
}

// guardarDialogos grava os de agora; sem nenhum, apaga o arquivo. O incerto fica de fora: quem o acha é a transcrição.
// Fora da trava.
func (n *Nucleo) guardarDialogos(e *espaco, a RegAgente, v *aberturaAgente) {
	v.guarda.Lock() // quem grava por último grava o mais novo
	defer v.guarda.Unlock()
	n.trava.Lock()
	g := dialogosEmArquivo{Marca: v.marca}
	for _, d := range v.dialogos {
		if !d.incerto {
			g.Dialogos = append(g.Dialogos, dialogoGuardado{d.quem, d.id, d.ferramenta, d.entrada, d.pergunta, d.desde, d.pedido})
		}
	}
	n.trava.Unlock()
	arq, err := e.arqDialogos(a)
	if err == nil && len(g.Dialogos) > 0 {
		err = gravarJSON(arq, g)
	} else if err == nil {
		if err = os.Remove(arq); errors.Is(err, os.ErrNotExist) {
			err = nil
		}
	}
	if err != nil {
		n.eventoAgente(e, a, "dialogos", err)
	}
}

// dialogosGuardados: os que o servidor anterior viu nesta abertura. Podem já ter fechado: a transcrição confere.
func (e *espaco) dialogosGuardados(a RegAgente, marca string) (ds dialogosAbertos, _ error) {
	arq, err := e.arqDialogos(a)
	if err != nil || marca == "" {
		return nil, err
	}
	var g dialogosEmArquivo
	if err := lerJSON(arq, &g); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	if g.Marca != marca {
		return nil, nil
	}
	for _, d := range g.Dialogos {
		ds = append(ds, dialogoAberto{quem: d.Quem, id: d.ID, ferramenta: d.Ferramenta, entrada: d.Entrada, pergunta: d.Pergunta, desde: d.Desde, pedido: d.Pedido})
	}
	return ds, nil
}
