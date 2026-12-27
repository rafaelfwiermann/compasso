package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

func TestEstadoFrente(t *testing.T) {
	etapa := func(estado string, tasks ...string) RegEtapa {
		e := RegEtapa{ID: 1, Estado: estado}
		for _, s := range tasks {
			e.Tasks = append(e.Tasks, RegEtapaTask{RegTask: RegTask{Estado: s}})
		}
		return e
	}
	frente := func(es ...RegEtapa) RegFrente { return RegFrente{Etapas: es} }
	aberta := []RegPergunta{{EtapaID: 1, Tipo: "pergunta"}}
	pausa := []RegPergunta{{EtapaID: 1, Tipo: "pausa"}}
	outra := []RegPergunta{{EtapaID: 9, Tipo: "pergunta"}, {Tipo: "pergunta"}, {EtapaID: 1, RespondidaEm: "x"}}
	for _, c := range []struct {
		nome string
		f    RegFrente
		ps   []RegPergunta
		quer string
	}{
		{"sem etapas", frente(), nil, estDecidido},
		{"só task preparada", frente(etapa("aberta", "preparada")), nil, estDecidido},
		{"ideia", RegFrente{Ideia: true}, nil, estPensado},
		{"ideia com task delegada", RegFrente{Ideia: true, Etapas: []RegEtapa{etapa("aberta", "delegada")}}, nil, estAndamento},
		{"task entregue", frente(etapa("aberta", "done")), nil, estAndamento},
		{"task que travou", frente(etapa("aberta", "blocked")), nil, estAndamento},
		{"uma etapa feita", frente(etapa("feita"), etapa("aberta")), nil, estAndamento},
		{"espera vence andamento", RegFrente{Espera: "testar", Etapas: []RegEtapa{etapa("aberta", "delegada")}}, nil, estEsperando},
		{"espera vence ideia", RegFrente{Ideia: true, Espera: "dizer sim"}, nil, estEsperando},
		{"pergunta aberta", frente(etapa("aberta")), aberta, estEsperando},
		{"pausa", frente(etapa("feita"), RegEtapa{ID: 2, Estado: "aberta"}), pausa, estEsperando},
		{"pergunta de fora ou respondida", frente(etapa("aberta")), outra, estDecidido},
		{"adiada vence espera", RegFrente{Parada: true, Ideia: true, Espera: "x"}, aberta, estAdiado},
		{"tudo feito sem espera", frente(etapa("feita")), nil, estConcluido},
		{"tudo feito com espera", RegFrente{Espera: "testar", Etapas: []RegEtapa{etapa("feita")}}, nil, estEsperando},
		{"tudo feito com pergunta aberta", frente(etapa("feita")), aberta, estEsperando},
		{"adiada com tudo feito e espera", RegFrente{Parada: true, Espera: "x", Etapas: []RegEtapa{etapa("feita")}}, nil, estAdiado},
		{"adiada com tudo feito e pergunta", RegFrente{Parada: true, Etapas: []RegEtapa{etapa("feita")}}, aberta, estAdiado},
		{"adiada com tudo feito e nada", RegFrente{Parada: true, Ideia: true, Etapas: []RegEtapa{etapa("feita")}}, nil, estConcluido},
	} {
		if tem := estadoFrente(c.f, c.ps); tem != c.quer {
			t.Errorf("%s: %q, quero %q", c.nome, tem, c.quer)
		}
	}
}

func TestEstadoNoPlanoENaLista(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	dois := []map[string]any{{"nome": "Um"}, {"nome": "Dois"}}

	deve(t, orq, "c-plan", map[string]any{"nome": "Modo escuro", "ideia": true}, "F1 Modo escuro (0 de 0) · pensado")
	deve(t, orq, "c-plan", map[string]any{"nome": "Arquivos", "etapas": dois}, "· decidido")
	deve(t, orq, "c-plan", map[string]any{"nome": "Menu", "etapas": dois}, "F3 criada")
	deve(t, orq, "c-plan", map[string]any{"nome": "Depois", "parada": true}, "· adiado")
	deve(t, orq, "c-plan", map[string]any{"nome": "Pronta", "etapas": []map[string]any{{"nome": "Só"}}}, "F5 criada")
	deve(t, orq, "c-step", map[string]any{"etapa": "F5.1", "estado": "feita"}, "1 de 1")
	deve(t, orq, "c-step", map[string]any{"etapa": "F3.1", "estado": "feita"}, "1 de 2")
	deve(t, orq, "c-plan", map[string]any{"frente": "F2", "espera": " dizer o\nnome "}, "· esperando você\nfalta do dono: dizer o nome")
	// ausente não mexe
	deve(t, orq, "c-plan", map[string]any{"frente": "F2", "nome": "Arquivos na tela"}, "falta do dono: dizer o nome")
	recusa(t, orq, "c-plan", map[string]any{"frente": "F2", "espera": strings.Repeat("a", maxEspera+1)}, "use até 300")

	quer := "Esperando você:\nF2 Arquivos na tela (0 de 2) · falta: dizer o nome · F2.1 Um: a fazer\n" +
		"Andamento:\nF3 Menu (1 de 2) · F3.2 Dois: a fazer\n" +
		"Pensado:\nF1 Modo escuro\n" +
		"Adiado:\nF4 Depois (0 de 0)\n" +
		"1 frente(s) concluída(s), no missao.md.\n"
	deve(t, orq, "c-status", nil, quer)
	arv := b.arvore(r.WS).Missoes[0].Frentes
	if arv[0].Estado != estPensado || arv[1].Estado != estEsperando || arv[1].Espera != "dizer o nome" || arv[4].Estado != estConcluido {
		t.Fatalf("árvore: %+v", arv)
	}

	deve(t, orq, "c-plan", map[string]any{"frente": "F2", "espera": ""}, "· decidido")
	deve(t, orq, "c-plan", map[string]any{"frente": "F1", "ideia": false}, "· decidido")
	deve(t, orq, "c-status", nil, "Decidido:\nF1 Modo escuro (0 de 0) · sem etapas\nF2 Arquivos na tela")
}

func TestEstadoTudoFeitoEsperandoODono(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	um := []map[string]any{{"nome": "Só"}}

	deve(t, orq, "c-plan", map[string]any{"nome": "Tela", "etapas": um, "espera": "testar a tela"}, "F1 criada")
	if txt := deve(t, orq, "c-step", map[string]any{"etapa": "F1.1", "estado": "feita"}, "1 de 1"); strings.Contains(txt, "concluída") {
		t.Fatalf("disse concluída com o dono devendo: %s", txt)
	}
	deve(t, orq, "c-plan", map[string]any{"nome": "Depois", "etapas": um, "parada": true, "espera": "comprar o domínio"}, "F2 criada")
	deve(t, orq, "c-plan", map[string]any{"nome": "Cor", "etapas": um}, "F3 criada")
	deve(t, orq, "c-ask", map[string]any{"perguntas": []map[string]any{{"pergunta": "Qual cor?", "etapa": "F3.1"}}}, "P1")
	deve(t, orq, "c-step", map[string]any{"etapa": "F3.1", "estado": "feita"}, "1 de 1")

	deve(t, orq, "c-status", nil, "Esperando você:\nF1 Tela (1 de 1) · falta: testar a tela\nF3 Cor (1 de 1)\n"+
		"Adiado:\nF2 Depois (0 de 1) · falta: comprar o domínio\n")
	arv := b.arvore(r.WS).Missoes[0].Frentes
	if arv[0].Estado != estEsperando || arv[0].Espera != "testar a tela" ||
		arv[1].Estado != estAdiado || arv[1].Espera != "comprar o domínio" ||
		arv[2].Estado != estEsperando || arv[2].Espera != "responder P1: Qual cor?" {
		t.Fatalf("árvore: %+v", arv)
	}
}

func TestFrentesDepoisDoResumoDaConversa(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	trans := filepath.Join(t.TempDir(), "s-1.jsonl")
	escrever(t, trans, "linha\n")
	recebe := func(agente int64, evento, source string) string {
		t.Helper()
		url := fmt.Sprintf("%s/interno/sessao?ws=%s&agente=%d", b.srv.URL, r.WS, agente)
		corpo, _ := json.Marshal(map[string]string{"hook_event_name": evento, "session_id": "s-1", "transcript_path": trans, "source": source})
		var saida bytes.Buffer
		if err := hookCliente(url, bytes.NewReader(corpo), &saida); err != nil {
			t.Fatal(err)
		}
		return saida.String()
	}
	if x := recebe(r.Agente, "SessionStart", "compact"); x != "" {
		t.Fatalf("sem frente, sem nada: %q", x)
	}
	deve(t, orq, "c-plan", map[string]any{"nome": "Modo escuro", "ideia": true}, "F1 criada")
	id := b.delegar(orq, "x")
	aj := b.ate(r.WS, id, "vivo")

	for _, source := range []string{"compact", "clear"} {
		plTem(t, recebe(r.Agente, "SessionStart", source), "compasso: frentes da M1 agora", "Pensado:\nF1 Modo escuro\n")
	}
	// na nova e na reaberta a lista já vai no prompt
	for _, source := range []string{"startup", "resume"} {
		if x := recebe(r.Agente, "SessionStart", source); x != "" {
			t.Fatalf("%s repetiu a lista: %q", source, x)
		}
	}
	if x := recebe(aj.ID, "SessionStart", "compact"); x != "" {
		t.Fatalf("o ajudante recebeu a lista: %q", x)
	}
}
