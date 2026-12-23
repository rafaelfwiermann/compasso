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
	semTotal := medidaDe(5, 100)
	semTotal.Total = 0
	medindo := medidaDe(76, 0)
	medindo.TemMedia = false
	apertadaMedindo := medindo
	apertadaMedindo.Livre = 23 * gb / 10
	falhou := Medida{Erro: errors.New("x")}

	for _, c := range []struct {
		nome                             string
		m                                Medida
		c                                Config
		recentes, trabalhando, esperando int
		motivo                           string // vazio e sem gente na frente: abre
	}{
		{nome: "16 GB com 2,3 livres espera", m: medidaDe(23, 40), c: ligada, trabalhando: 3, motivo: motivoMemoria},
		{nome: "16 GB com 2,5 livres abre", m: medidaDe(25, 40), c: ligada, trabalhando: 3},
		{nome: "99% espera", m: medidaDe(76, 99), c: ligada, trabalhando: 3, motivo: motivoProcessador},
		{nome: "60% abre", m: medidaDe(25, 60), c: ligada, trabalhando: 3},
		{nome: "61% espera", m: medidaDe(25, 61), c: ligada, trabalhando: 3, motivo: motivoProcessador},
		{nome: "recente pesa no processador", m: medidaDe(160, 60), c: ligada, recentes: 2, trabalhando: 2, motivo: motivoProcessador},
		{nome: "ninguém trabalhando abre apertado", m: medidaDe(5, 100), c: ligada},
		{nome: "com gente na fila o novo espera", m: medidaDe(160, 5), c: ligada, esperando: 1},
		{nome: "com gente na fila e apertado diz o motivo", m: medidaDe(23, 5), c: ligada, esperando: 2, motivo: motivoMemoria},
		{nome: "menos de 60 s espera", m: medindo, c: ligada, trabalhando: 1, motivo: motivoMedindo},
		{nome: "medindo e sem memória diz memória", m: apertadaMedindo, c: ligada, trabalhando: 1, motivo: motivoMemoria},
		{nome: "medindo sem ninguém abre", m: medindo, c: ligada},
		{nome: "medição falhou abre", m: falhou, c: ligada, trabalhando: 3},
		{nome: "desligada abre", m: medidaDe(5, 100), c: configPadrao, recentes: 9, trabalhando: 9, esperando: 9},
		{nome: "100 não olha o processador", m: medidaDe(76, 100), c: semProcessador, recentes: 1, trabalhando: 3},
		{nome: "100 não espera a média", m: medindo, c: semProcessador, trabalhando: 3},
		{nome: "sem o total é medida que falhou", m: semTotal, c: ligada, trabalhando: 3},
	} {
		abrir, motivo := regraFila(c.m, c.c, c.recentes, c.trabalhando, c.esperando)
		quer := c.motivo == "" && (c.esperando == 0 || !c.c.FilaLigada)
		if abrir != quer || motivo != c.motivo {
			t.Errorf("%s: %t %q, quero %t %q", c.nome, abrir, motivo, quer, c.motivo)
		}
	}
}

// O mínimo é 10% do total mais 0,8 GB do ajudante novo: no byte exato abre.
func TestRegraFilaLimiteDeMemoria(t *testing.T) {
	c := configPadrao
	c.FilaLigada = true
	for _, total := range []uint64{8, 16, 32} {
		limite := total*gb/10 + reservaAjudante
		for _, x := range []struct {
			livre uint64
			abre  bool
		}{{limite, true}, {limite + gb/10, true}, {limite - 1, false}, {limite - gb/10, false}} {
			m := Medida{Livre: x.livre, Total: total * gb, Processador: 15, TemMedia: true}
			if abrir, _ := regraFila(m, c, 0, 1, 0); abrir != x.abre {
				t.Errorf("%d GB com %d bytes livres: abrir %t", total, x.livre, abrir)
			}
		}
	}
}

// Quantos abrem seguidos com memória de sobra: cada recém-aberto conta 15 pontos de processador. Com ninguém trabalhando,
// o primeiro abre sempre.
func TestRegraFilaSequencia(t *testing.T) {
	c := configPadrao
	c.FilaLigada = true
	for _, x := range []struct{ processador, jaTrabalhando, quer int }{
		{0, 0, 5}, {15, 0, 4}, {45, 0, 2}, {46, 0, 1}, {61, 0, 1}, {100, 0, 1},
		{45, 1, 2}, {46, 1, 1}, {61, 1, 0},
	} {
		n := 0
		for ; n < 10; n++ {
			if abrir, _ := regraFila(medidaDe(120, x.processador), c, n, x.jaTrabalhando+n, 0); !abrir {
				break
			}
		}
		if n != x.quer {
			t.Errorf("processador %d%%, %d trabalhando: abriram %d, quero %d", x.processador, x.jaTrabalhando, n, x.quer)
		}
	}
}

// 7,6 GB livres e 15%: abrem 4 seguidos, sem a medida mudar, e o 5º espera o processador.
func TestRegraFilaRajada(t *testing.T) {
	c := configPadrao
	c.FilaLigada = true
	abertos := 0
	for ; abertos < 10; abertos++ {
		if abrir, _ := regraFila(medidaDe(76, 15), c, abertos, abertos, 0); !abrir {
			break
		}
	}
	if _, motivo := regraFila(medidaDe(76, 15), c, abertos, abertos, 0); abertos != 4 || motivo != motivoProcessador {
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
		"processador em 91%, limite 60% (média de 1 min); memória livre 5,2 GB, mínimo 1,6 (10% de 16,0)":             fraseMedida(medidaDe(52, 91), c),
		"processador ainda sendo medido, limite 60% (média de 1 min); memória livre 5,2 GB, mínimo 1,6 (10% de 16,0)": fraseMedida(semMedia, c),
		"memória livre 5,2 GB, mínimo 1,6 (10% de 16,0)":                                                              fraseMedida(medidaDe(52, 91), sem),
		"não consegui medir o computador: sem acesso":                                                                 fraseMedida(Medida{Erro: errors.New("sem acesso")}, c),
	} {
		if got != quer {
			t.Errorf("%q, quero %q", got, quer)
		}
	}
}
