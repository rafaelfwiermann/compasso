package main

// O que o dono pediu, com o decisor: quando a frase vale, e o que acontece com o pedido quando o decisor falha ou está
// desligado.

import (
	"strings"
	"testing"
)

func TestDecisorFalhouComPedidoDoDono(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	c.donoEscreveu("usa o opus nessa")
	c.jev.responde = sempre(500, "x")
	args := c.comTask(map[string]any{"modelo": "opus", "dono": "usa o opus nessa"})
	if txt := c.falha(args); !strings.Contains(txt, "mantenha dono") {
		t.Fatal(txt)
	}
	args["linha"] = "Procurar" // como o texto da falha manda
	recibo := deve(t, c.orq, "c-delegate", args, "Linha: Procurar (escolha sua: o decisor falhou nesta task).")
	a := c.ate(c.r.WS, args["id"].(string), "vivo")
	g, _ := c.guardada(a)
	if a.Modelo != "opus" || a.Effort != "low" || g.Quem != "orquestrador" || g.De["modelo"] != "dono" || g.Decisor == nil ||
		!strings.Contains(recibo, `O dono pediu modelo: "usa o opus nessa".`) || strings.Contains(recibo, "ficou de fora") || len(c.jev.recebidos()) != 3 {
		t.Fatalf("%q %+v %+v", recibo, a, g)
	}
}

func TestDonoQuandoAFraseVale(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	c.donoEscreveu("não usa o opus nessa, gasta demais", "isso é prioridade alta, arruma a soma", "põe o botão no alto da tela",
		"esforço muito alto aqui", "não precisa procurar o arquivo, já te dei", "sonnet", "quero esforço baixo. Não mexe no resto")
	for _, x := range []struct{ campo, valor, frase, diz string }{
		{"modelo", "opus", "não usa o opus nessa, gasta demais", "há uma negação"},
		{"modelo", "opus", "usa o opus nessa", "há uma negação"},
		{"effort", "high", "isso é prioridade alta", "“esforço” ou “effort”"},
		{"effort", "high", "no alto da tela", "“esforço” ou “effort”"},
		{"effort", "high", "esforço muito alto aqui", "não cita"},
		{"linha", "Procurar", "não precisa procurar o arquivo", "há uma negação"},
		{"linha", "Procurar", "procurar o arquivo", "há uma negação"},
	} {
		recusa(t, c.orq, "c-delegate", c.comTask(map[string]any{x.campo: x.valor, "dono": x.frase}), x.diz)
	}
	if ps := c.jev.recebidos(); len(ps) != 0 {
		t.Fatal("a recusa mandou texto:", ps)
	}
	for _, x := range []struct{ campo, valor, frase, modelo, effort string }{
		{"effort", "xhigh", "esforço muito alto aqui", "sonnet", "xhigh"},
		{"modelo", "sonnet", "sonnet", "sonnet", "high"}, // a mensagem inteira é uma palavra
		{"effort", "low", "quero esforço baixo", "sonnet", "low"},
	} {
		if recibo, a, _ := c.abre(map[string]any{"task": taskTeste, x.campo: x.valor, "dono": x.frase}); a.Modelo != x.modelo || a.Effort != x.effort {
			t.Fatalf("%s: %q %+v", x.frase, recibo, a)
		}
	}
}

// Desligado com o orquestrador já aberto, ele ainda manda dono: nada é recusado, e o recibo diz que ficou de fora.
func TestDonoComDecisorDesligado(t *testing.T) {
	c := novaCenaDecisor(t, linhasTeste(), "typesafe")
	c.config(map[string]any{"decisor_ligado": false})
	recibo, a := c.delegar(map[string]any{"linha": "Procurar", "dono": "usa o opus"})
	if a.Modelo != "haiku" || !strings.Contains(recibo, "Atenção: a frase do dono não foi conferida: o Jev está desligado") || len(c.jev.recebidos()) != 0 {
		t.Fatalf("%q %+v", recibo, a)
	}
}
