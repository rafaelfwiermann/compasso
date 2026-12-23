package main

import (
	"errors"
	"testing"
)

// medidaDe: medida completa, com a memória livre em décimos de GB (41 = 4,1 GB).
func medidaDe(decimosGB, processador int) Medida {
	return Medida{Livre: uint64(decimosGB) * gb / 10, Total: 16 * gb, Processador: processador, TemMedia: true}
}

// Os números são os medidos em 22/12.
func TestRegraFila(t *testing.T) {
	ligada := configPadrao
	ligada.FilaLigada = true
	semProcessador := ligada
	semProcessador.FilaProcessadorPct = 100
	oitoGB := ligada
	oitoGB.FilaMemoriaGB = 2
	medindo := medidaDe(76, 0)
	medindo.TemMedia = false
	apertadaMedindo := medindo
	apertadaMedindo.Livre = 41 * gb / 10
	falhou := Medida{Erro: errors.New("x")}

	for _, c := range []struct {
		nome                             string
		m                                Medida
		c                                Config
		recentes, trabalhando, esperando int
		motivo                           string // vazio e sem gente na frente: abre
	}{
		{nome: "4,1 GB espera", m: medidaDe(41, 15), c: ligada, trabalhando: 3, motivo: motivoMemoria},
		{nome: "4,8 GB é o mínimo para um", m: medidaDe(49, 15), c: ligada, trabalhando: 3},
		{nome: "99% espera", m: medidaDe(76, 99), c: ligada, trabalhando: 3, motivo: motivoProcessador},
		{nome: "80% abre", m: medidaDe(76, 80), c: ligada, trabalhando: 3},
		{nome: "81% espera", m: medidaDe(76, 81), c: ligada, trabalhando: 3, motivo: motivoProcessador},
		{nome: "recente pesa no processador", m: medidaDe(160, 60), c: ligada, recentes: 2, trabalhando: 2, motivo: motivoProcessador},
		{nome: "ninguém trabalhando abre apertado", m: medidaDe(5, 100), c: ligada},
		{nome: "com gente na fila o novo espera", m: medidaDe(160, 5), c: ligada, esperando: 1},
		{nome: "com gente na fila e apertado diz o motivo", m: medidaDe(41, 5), c: ligada, esperando: 2, motivo: motivoMemoria},
		{nome: "menos de 60 s espera", m: medindo, c: ligada, trabalhando: 1, motivo: motivoMedindo},
		{nome: "medindo e sem memória diz memória", m: apertadaMedindo, c: ligada, trabalhando: 1, motivo: motivoMemoria},
		{nome: "medindo sem ninguém abre", m: medindo, c: ligada},
		{nome: "medição falhou abre", m: falhou, c: ligada, trabalhando: 3},
		{nome: "desligada abre", m: medidaDe(5, 100), c: configPadrao, recentes: 9, trabalhando: 9, esperando: 9},
		{nome: "100 não olha o processador", m: medidaDe(76, 100), c: semProcessador, recentes: 1, trabalhando: 3},
		{nome: "100 não espera a média", m: medindo, c: semProcessador, trabalhando: 3},
		{nome: "8 GB com 3 livres abre", m: medidaDe(30, 15), c: oitoGB, trabalhando: 1},
		{nome: "8 GB com 2,7 livres espera", m: medidaDe(27, 15), c: oitoGB, trabalhando: 1, motivo: motivoMemoria},
	} {
		abrir, motivo := regraFila(c.m, c.c, c.recentes, c.trabalhando, c.esperando)
		quer := c.motivo == "" && (c.esperando == 0 || !c.c.FilaLigada)
		if abrir != quer || motivo != c.motivo {
			t.Errorf("%s: %t %q, quero %t %q", c.nome, abrir, motivo, quer, c.motivo)
		}
	}
}

// 7,6 GB livres e 15%: abrem 4 seguidos, sem a medida mudar, e o 5º espera a memória.
func TestRegraFilaRajada(t *testing.T) {
	c := configPadrao
	c.FilaLigada = true
	abertos := 0
	for ; abertos < 10; abertos++ {
		if abrir, _ := regraFila(medidaDe(76, 15), c, abertos, abertos, 0); !abrir {
			break
		}
	}
	if _, motivo := regraFila(medidaDe(76, 15), c, abertos, abertos, 0); abertos != 4 || motivo != motivoMemoria {
		t.Fatal(abertos, motivo)
	}
}

func TestFraseMedida(t *testing.T) {
	c := configPadrao
	semMedia := medidaDe(52, 0)
	semMedia.TemMedia = false
	sem := c
	sem.FilaProcessadorPct = 100
	for quer, got := range map[string]string{
		"processador em 91%, limite 80% (média de 1 min); memória livre 5,2 GB, mínimo 4":             fraseMedida(medidaDe(52, 91), c),
		"processador ainda sendo medido, limite 80% (média de 1 min); memória livre 5,2 GB, mínimo 4": fraseMedida(semMedia, c),
		"memória livre 5,2 GB, mínimo 4":              fraseMedida(medidaDe(52, 91), sem),
		"não consegui medir o computador: sem acesso": fraseMedida(Medida{Erro: errors.New("sem acesso")}, c),
	} {
		if got != quer {
			t.Errorf("%q, quero %q", got, quer)
		}
	}
}
