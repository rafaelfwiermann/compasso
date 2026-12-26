package main

import (
	"fmt"
	"strings"
	"sync"
	"testing"
)

func TestNomeDeMissaoNaoRepete(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Missao: "Limpeza"})
	b.orq(pedidoOrq{Missao: "Faxina Geral"})
	api := func(alvo, nome string) (int, string) {
		return b.post("/api/renomear", map[string]string{"ws": r.WS, "alvo": alvo, "nome": nome})
	}

	// app e linha de comando (POST /api/renomear), com maiúsculas e espaços diferentes
	if cod, corpo := api("M1", "  faxina   GERAL "); cod != 409 || !strings.Contains(corpo, "a M2 (Faxina Geral) já usa o nome") || !strings.Contains(corpo, "escolha outro nome") {
		t.Fatal(cod, corpo)
	}
	// c-rename
	recusa(t, orq, "c-rename", map[string]any{"alvo": "M1", "nome": "Faxina Geral"}, "a M2 (Faxina Geral) já usa")
	recusa(t, orq, "c-rename", map[string]any{"alvo": "M1", "nome": "m2"}, "a M2 (Faxina Geral) já usa")
	recusa(t, orq, "c-rename", map[string]any{"alvo": "M1", "nome": "M7"}, "código de missão")
	// o próprio nome e só maiúsculas
	deve(t, orq, "c-rename", map[string]any{"alvo": "M1", "nome": "Limpeza"}, "M1 Limpeza")
	deve(t, orq, "c-rename", map[string]any{"alvo": "M1", "nome": " LIMPEZA "}, "M1 LIMPEZA")

	// outro projeto pode ter o mesmo nome
	e, err := b.n.espaco(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	m := regOk(e.reg.CriarMissao("Qualquer", ""))(t)
	if _, err := b.n.renomear(e, m, argsRenomear{Alvo: "M1", Nome: "Faxina Geral"}); err != nil {
		t.Fatal(err)
	}

	// banco antigo com repetidos: segue funcionando, e renomear uma resolve
	reg := b.reg(r.WS).reg
	m1 := regOk(reg.Missoes())(t)[0]
	if err := reg.RenomearMissao(m1.ID, "Faxina Geral"); err != nil {
		t.Fatal(err)
	}
	deve(t, orq, "c-rename", map[string]any{"alvo": "M1", "nome": "faxina geral"}, "M1 faxina geral")
	deve(t, orq, "c-rename", map[string]any{"alvo": "M1", "nome": "Limpeza"}, "M1 Limpeza")

	// dois pedidos ao mesmo tempo pelo mesmo nome novo: só um passa
	for i := range 20 {
		nome := fmt.Sprintf("Corrida %d", i)
		var wg sync.WaitGroup
		var cods [2]int
		for k, alvo := range []string{"M1", "M2"} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				cods[k], _ = api(alvo, nome)
			}()
		}
		wg.Wait()
		if cods[0]+cods[1] != 200+409 {
			t.Fatal(nome, cods)
		}
	}
}

// O banco falhando não vira "diga a missão", que mandaria o dono repetir o que ele já disse.
func TestRenomearComBancoFalhando(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	if _, err := b.reg(r.WS).reg.db.Exec("ALTER TABLE missao RENAME COLUMN objetivo TO sumiu"); err != nil {
		t.Fatal(err)
	}
	cod, corpo := b.post("/api/renomear", map[string]string{"ws": r.WS, "missao": "M1", "alvo": "O1", "nome": "Novo"})
	if cod == 200 || strings.Contains(corpo, "diga a missão") || !strings.Contains(corpo, "objetivo") {
		t.Fatal(cod, corpo)
	}
}
