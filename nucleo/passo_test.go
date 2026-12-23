package main

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// ajudante espera o da task ficar vivo e abre a sessão MCP dele.
func (b *bancada) ajudante(r respostaOrq, id string) *mcp.ClientSession {
	b.t.Helper()
	return conectar(b.t, b.srv.URL, b.projeto, fmt.Sprint(b.ate(r.WS, id, "vivo").ID))
}

// naEtapa delega a task (id "" cria uma) com a etapa dada.
func (b *bancada) naEtapa(r respostaOrq, orq *mcp.ClientSession, id, etapa string) (string, *mcp.ClientSession) {
	b.t.Helper()
	if id == "" {
		id = strings.Fields(deve(b.t, orq, "c-prepare-task", map[string]any{"pedido": "Fazer " + etapa}, "id: "))[1]
	}
	args := map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low"}
	if etapa != "" {
		args["etapa"] = etapa
	}
	deve(b.t, orq, "c-delegate", args, "abrindo para "+id)
	return id, b.ajudante(r, id)
}

func entregaCom(passou bool) map[string]any {
	return map[string]any{"estado": "done", "resumo": "Pronto.", "arquivos": []string{"a.go"},
		"provas": []any{map[string]any{"rodou": "go test", "resultado": "saída", "passou": passou}}}
}

func situacoes(v arvore, frente int) (s string) {
	for _, et := range v.Missoes[0].Frentes[frente].Etapas {
		s += et.Codigo + " " + et.Situacao + "|"
	}
	return s
}

// Uma frente do começo ao fim, com outra andando ao lado e uma task avulsa, como o orquestrador e o ajudante chamam.
func TestPassoFrenteInteira(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{Objetivo: "Arrumar."})
	missaoMD := filepath.Join(b.projeto, ".compasso", "dev", "missoes", "M1", "missao.md")
	plTem(t, plLer(t, missaoMD), "# M1 Primeira missão", "> Arrumar.")

	semFrente := deve(t, orq, "c-status", nil, "0 task(s)")
	if strings.Contains(semFrente, "F1") {
		t.Fatal(semFrente)
	}
	etapas := []any{map[string]any{"nome": "Plano", "pronto": "o dono aprovou"}, map[string]any{"nome": "Tela"}}
	deve(t, orq, "c-plan", map[string]any{"nome": "Arquivos", "plano": "# Plano", "etapas": etapas}, "F1 criada.")
	deve(t, orq, "c-plan", map[string]any{"nome": "Busca", "etapas": []any{map[string]any{"nome": "Índice"}}}, "F2 criada.")

	id1, a1 := b.naEtapa(r, orq, "", "F1.1")
	_, a2 := b.naEtapa(r, orq, "", "F2.1")
	avulsa, a3 := b.naEtapa(r, orq, "", "")
	v := b.arvore(r.WS)
	if x, y := situacoes(v, 0), situacoes(v, 1); x != "F1.1 andando|F1.2 a fazer|" || y != "F2.1 andando|" || v.Missoes[0].Frentes[0].Etapas[0].Agente == 0 {
		t.Fatal(x, y)
	}
	plTem(t, deve(t, orq, "c-status", nil, "F1 Arquivos (0 de 2) · F1.1 Plano: andando (A1)\n"), "F2 Busca (0 de 1) · F2.1 Índice: andando (A2)\n", avulsa)
	plTem(t, plLer(t, missaoMD), "- [ ] F1.1 Plano: andando\n  - 001 ", "## Avulsas\n- 003 ")

	// ajudante não mexe em frente
	recusa(t, a1, "c-plan", map[string]any{"nome": "x"}, "ferramenta de orquestrador")
	recusa(t, a1, "c-step", map[string]any{"etapa": "F1.1", "estado": "feita"}, "ferramenta de orquestrador")

	// sem entrega e com prova que falhou: recusa dizendo o que falta
	feita := map[string]any{"etapa": "F1.1", "estado": "feita"}
	recusa(t, orq, "c-step", feita, "F1.1 ainda não pode ser feita: a task 001 está sem entrega pronta (andando)")
	deve(t, a1, "c-deliver", entregaCom(false), "Entregue")
	if x := situacoes(b.arvore(r.WS), 0); x != "F1.1 conferir|F1.2 a fazer|" {
		t.Fatal(x)
	}
	recusa(t, orq, "c-step", feita, "a task 001 tem 1 prova(s) que falharam")

	// refeita: redelegar sem etapa mantém a ligação, e vale a última entrega
	deve(t, orq, "c-close", map[string]any{"id": id1}, "fechando")
	b.ate(r.WS, id1, "encerrado")
	_, a1 = b.naEtapa(r, orq, id1, "")
	recusa(t, orq, "c-step", feita, "sem entrega pronta (andando)")
	deve(t, a1, "c-deliver", entregaCom(true), "Entregue")
	deve(t, orq, "c-step", feita, "F1.1 Plano: feita. F1 Arquivos: 1 de 2 etapas feitas.")
	recusa(t, orq, "c-step", feita, "reabra antes com estado aberta")

	// a outra frente não se mexeu; com nota, fecha mesmo faltando
	deve(t, a2, "c-deliver", map[string]any{"estado": "blocked", "resumo": "Falta a chave."}, "Entregue")
	if x := situacoes(b.arvore(r.WS), 1); x != "F2.1 travou|" {
		t.Fatal(x)
	}
	recusa(t, orq, "c-step", map[string]any{"etapa": "F2.1", "estado": "feita"}, "(travou)")
	deve(t, orq, "c-step", map[string]any{"etapa": "F2.1", "estado": "feita", "nota": "o dono fez à mão"}, "F2 Busca: 1 de 1 etapas feitas; frente concluída.")
	deve(t, orq, "c-step", map[string]any{"etapa": "F1.2", "estado": "cancelada", "nota": "o dono desistiu"}, "F1 Arquivos: 1 de 1 etapas feitas; frente concluída.")
	deve(t, a3, "c-deliver", map[string]any{"estado": "done", "resumo": "Só li."}, "Entregue")
	if txt := deve(t, orq, "c-status", nil, "2 frente(s) concluída(s), no missao.md."); strings.Contains(txt, "F1 ") {
		t.Fatal(txt)
	}
	deve(t, orq, "c-status", map[string]any{"frente": "F1"}, "- [x] F1.1 Plano: feita\n  - pronto quando: o dono aprovou\n  - 001 ")
	plTem(t, plLer(t, missaoMD), "- [x] F2.1 Índice: feita (o dono fez à mão)", "- [ ] F1.2 Tela: cancelada (o dono desistiu)")
	deve(t, orq, "c-rename", map[string]any{"alvo": "003", "nome": "Leitura"}, "Leitura")
	plTem(t, plLer(t, missaoMD), "- 003 Leitura: feita, tasks\\"+avulsa+"\\entrega-1.md")

	// sessão sem agente não tem missão: o c-status segue mostrando todas
	deve(t, conectar(t, b.srv.URL, b.projeto, ""), "c-status", map[string]any{"frente": "F1"}, "sessão sem agente")
}

func TestPassoErros(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	recusa(t, orq, "c-step", map[string]any{"etapa": "F1.1", "estado": "feita"}, "ainda não tem frente")
	deve(t, orq, "c-plan", map[string]any{"nome": "Arquivos", "etapas": []any{map[string]any{"nome": "Um"}, map[string]any{"nome": "Dois"}}}, "F1 criada")
	recusa(t, orq, "c-step", map[string]any{"etapa": "F1.9", "estado": "feita"}, "F1 não tem a etapa 9; há: F1.1 Um; F1.2 Dois")
	recusa(t, orq, "c-step", map[string]any{"etapa": "F1.1", "estado": "pronta"}, "use feita, cancelada ou aberta")
	recusa(t, orq, "c-status", map[string]any{"frente": "F7"}, "não tem F7; há: F1")

	id := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "Fazer"}, "id: "))[1]
	args := map[string]any{"id": id, "task": "x", "cli": "claude", "modelo": "haiku", "effort": "low", "etapa": "F1.9"}
	recusa(t, orq, "c-delegate", args, "não tem a etapa 9")
	e := b.reg(r.WS)
	if as := regOk(e.reg.Agentes(1))(t); len(as) != 1 {
		t.Fatalf("delegação recusada abriu ajudante: %+v", as)
	}
	args["etapa"] = "F1.1"
	deve(t, orq, "c-delegate", args, "abrindo")
	b.ate(r.WS, id, "vivo")

	// recusada por já ter ajudante: a task não muda de etapa
	args["etapa"] = "F1.2"
	recusa(t, orq, "c-delegate", args, "já tem A1 vivo")
	if x := situacoes(b.arvore(r.WS), 0); x != "F1.1 andando|F1.2 a fazer|" {
		t.Fatal(x)
	}

	// etapa fechada não recebe task, nem a que já era dela, até reabrir
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando")
	b.ate(r.WS, id, "encerrado")
	deve(t, orq, "c-step", map[string]any{"etapa": "F1.1", "estado": "cancelada"}, "F1.1 Um: cancelada")
	delete(args, "etapa")
	recusa(t, orq, "c-delegate", args, `F1.1 está cancelada: reabra com c-step(etapa: "F1.1", estado: "aberta")`)
	deve(t, orq, "c-step", map[string]any{"etapa": "F1.1", "estado": "aberta"}, "F1.1 Um: aberta. F1 Arquivos: 0 de 2")
	args["etapa"] = "F1.2" // de outra etapa: muda
	deve(t, orq, "c-delegate", args, "abrindo")
	b.ate(r.WS, id, "vivo")
	if x := situacoes(b.arvore(r.WS), 0); x != "F1.1 a fazer|F1.2 andando|" {
		t.Fatal(x)
	}

	// quem reabre a missão recebe as frentes no briefing
	b.encerrar(r.WS, r.Agente)
	r, _ = b.orq(pedidoOrq{DoZero: true})
	plTem(t, plLer(t, filepath.Join(r.Dir, "prompt.md")), "\n## Frentes\nF1 Arquivos (0 de 2) · F1.2 Dois: andando (A2)\n\n## Tasks\n")
}
