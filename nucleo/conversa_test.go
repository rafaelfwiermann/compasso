package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"
)

// Registros inventados, na forma que o Claude Code 2.1.356 grava.
const horaTeste = "2020-01-02T10:00:00.000Z"

func reg(tipo string, campos map[string]any) string {
	r := map[string]any{"type": tipo, "timestamp": horaTeste, "isSidechain": false}
	for k, v := range campos {
		r[k] = v
	}
	b, _ := json.Marshal(r)
	return string(b)
}

func regUser(origem string, conteudo any, mais ...string) string {
	c := map[string]any{"message": map[string]any{"role": "user", "content": conteudo}}
	if origem != "" {
		c["origin"], c["promptSource"] = map[string]any{"kind": origem}, "typed"
	}
	for _, k := range mais {
		c[k] = true
	}
	return reg("user", c)
}

func regAssist(blocos ...map[string]any) string {
	return reg("assistant", map[string]any{"message": map[string]any{"id": "msg_1", "content": blocos}})
}

func regTexto(s string) string { return regAssist(map[string]any{"type": "text", "text": s}) }

func regFila(op, texto string) string {
	c := map[string]any{"operation": op}
	if texto != "" {
		c["content"] = texto
	}
	return reg("queue-operation", c)
}

func regNaFila(origem, texto string) string {
	return reg("attachment", map[string]any{"attachment": map[string]any{"type": "queued_command", "commandMode": "prompt",
		"origin": map[string]any{"kind": origem}, "prompt": texto}})
}

// Cada linha da tabela 3.2 do plano: o registro e o item que sai dele.
func TestItensDaLinha(t *testing.T) {
	imagem := map[string]any{"type": "image", "source": map[string]any{"data": "SEGREDO"}}
	txt := func(s string) map[string]any { return map[string]any{"type": "text", "text": s} }
	uso := func(nome string, in map[string]any) string {
		return regAssist(map[string]any{"type": "tool_use", "id": "toolu_1", "name": nome, "input": in})
	}
	fim := func(erro bool) string {
		return regUser("", []any{map[string]any{"type": "tool_result", "tool_use_id": "toolu_1", "is_error": erro, "content": "SEGREDO"}})
	}
	recusado := func(conteudo any) string {
		return regUser("", []any{map[string]any{"type": "tool_result", "tool_use_id": "toolu_1", "is_error": true, "content": conteudo}})
	}
	// o initialPrompt de um agente entra colado antes da pergunta do compasso, e ela segue sendo nossa, não do dono
	nossa := fmt.Sprintf(pedidoAoAjudante, "A3", 1, "002-x", "", "compasso", sigaDoComeco)
	for nome, c := range map[string]struct {
		linha string
		quero []itemConversa
	}{
		"texto do dono":    {regUser("human", "olá"), []itemConversa{{ID: "s:0", Tipo: "dono", Texto: "olá"}}},
		"dono sem origem":  {regUser("", "olá"), []itemConversa{{ID: "s:0", Tipo: "dono", Texto: "olá"}}},
		"dono digita tag":  {regUser("human", "<command-name>/x</command-name>"), []itemConversa{{ID: "s:0", Tipo: "dono", Texto: "<command-name>/x</command-name>"}}},
		"colado":           {regUser("human", "veja\n<pasted_content id=\"ab\">\num\ndois\n</pasted_content id=\"ab\">\nserve?"), []itemConversa{{ID: "s:0", Tipo: "dono", Texto: "veja\n[Texto colado 1]\nserve?", Colado: []string{"um\ndois"}}}},
		"imagem":           {regUser("human", []any{txt("olhe"), imagem, imagem}), []itemConversa{{ID: "s:0", Tipo: "dono", Texto: "olhe", Imagens: 2}}},
		"resposta":         {regTexto("**ok**"), []itemConversa{{ID: "s:0:0", Tipo: "resposta", Texto: "**ok**"}}},
		"erro da API":      {reg("assistant", map[string]any{"isApiErrorMessage": true, "message": map[string]any{"content": []any{txt("caiu")}}}), []itemConversa{{ID: "s:0:0", Tipo: "resposta", Texto: "caiu", Erro: true}}},
		"raciocínio":       {regAssist(map[string]any{"type": "thinking", "thinking": "SEGREDO"}), nil},
		"dois blocos":      {regAssist(txt("a"), txt("b")), []itemConversa{{ID: "s:0:0", Tipo: "resposta", Texto: "a"}, {ID: "s:0:1", Tipo: "resposta", Texto: "b"}}},
		"ferramenta":       {uso("Bash", map[string]any{"command": "x SEGREDO", "description": "Roda os testes"}), []itemConversa{{ID: "toolu_1", Tipo: "uso", Nome: "Bash", Resumo: "Roda os testes"}}},
		"entrada estranha": {uso("X", map[string]any{"description": 3, "questions": "não é lista"}), []itemConversa{{ID: "toolu_1", Tipo: "uso", Nome: "X"}}},
		"pergunta":         {uso("AskUserQuestion", map[string]any{"questions": []any{map[string]any{"question": "Qual banco?"}}}), []itemConversa{{ID: "toolu_1", Tipo: "uso", Nome: "AskUserQuestion", Resumo: "Qual banco?"}}},
		"resultado":        {fim(false), []itemConversa{{ID: "toolu_1", Tipo: "uso-fim"}}},
		"resultado erro":   {fim(true), []itemConversa{{ID: "toolu_1", Tipo: "uso-fim", Erro: true}}},
		// o agente recebe como erro, e a conversa não mostra como falha
		"ainda não":        {recusado(donoFalouDepois(RegPergunta{Num: 3}).Error()), []itemConversa{{ID: "toolu_1", Tipo: "uso-fim", Espera: true}}},
		"ainda não, lista": {recusado([]any{txt(aindaNao + "F1.2 espera F1.1")}), []itemConversa{{ID: "toolu_1", Tipo: "uso-fim", Espera: true}}},
		"na fila":          {regFila("enqueue", "e os testes"), []itemConversa{{ID: "s:0", Tipo: "fila", Texto: "e os testes"}}},
		"fila sem texto":   {regFila("enqueue", ""), nil},
		"fila automática":  {regFila("enqueue", "<task-notification>x"), nil},
		"saiu da fila":     {regFila("remove", "e os testes"), nil},
		"fila absorvida":   {regNaFila("human", "e os testes"), []itemConversa{{ID: "s:0", Tipo: "dono", Texto: "e os testes"}}},
		"aviso na fila":    {regNaFila("task-notification", "<task-notification><summary>Acabou</summary><result>SEGREDO</result></task-notification>"), []itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "task-notification", Resumo: "Acabou"}}},
		"aviso nosso": {regUser("task-notification", "<task-notification><summary>x</summary></task-notification><system-reminder>\nAviso do compasso (não é erro):\nA3 entregou\n</system-reminder>"),
			[]itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "compasso", Resumo: "A3 entregou"}}},
		"reabertura": {regUser("human", "Voce e o O1 da missao M1. Esta conversa foi reaberta. Chame c-status."),
			[]itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "compasso", Resumo: "Conversa reaberta. Pedi ao orquestrador para contar o que mudou."}}},
		"começo com time": {regUser("human", "Voce e o O1 da missao M1. "+fmt.Sprintf(pedirTime, "Três olhares")),
			[]itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "compasso", Resumo: "Abri o time Três olhares para este pedido."}}},
		"aviso sem código": {regUser("task-notification", "<task-notification></task-notification><system-reminder>\nAviso do compasso (não é erro):\n[orq:001] sem_entrega — A1 saiu (código 1) sem c-deliver\n</system-reminder>"),
			[]itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "compasso", Resumo: "Tarefa 1 acabou sem entregar: A1 saiu (código 1) sem entregar"}}},
		"outra sessão":        {regUser("peer", "<cross-session-message from=\"x\">oi</cross-session-message>", "isMeta"), []itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "peer", Resumo: "oi"}}},
		"sistema":             {reg("user", map[string]any{"isMeta": true, "promptSource": "system", "message": map[string]any{"content": "voltou"}}), []itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "sistema", Resumo: "voltou"}}},
		"instrução de skill":  {regUser("", "Base directory", "isMeta"), nil},
		"pergunta do app":     {regUser("human", "Voce e o A1, ajudante. "+chamadaInicial), []itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "compasso", Resumo: "Voce e o A1, ajudante. " + chamadaInicial}}},
		"pergunta colada":     {regUser("human", "Leia o README.\n\n"+nossa), []itemConversa{{ID: "s:0", Tipo: "aviso", Nome: "compasso", Resumo: resumoAviso("Leia o README.\n\n" + nossa)}}},
		"dono cita pergunta":  {regUser("human", "o que é "+nossa), []itemConversa{{ID: "s:0", Tipo: "dono", Texto: "o que é " + nossa}}},
		"resumo de contexto":  {regUser("", "This session continues", "isCompactSummary"), []itemConversa{{ID: "s:0", Tipo: "resumo", Texto: "This session continues"}}},
		"marca do resumo":     {reg("system", map[string]any{"subtype": "compact_boundary", "content": "x"}), nil},
		"interrupção":         {regUser("", []any{txt("[Request interrupted by user for tool use]")}), []itemConversa{{ID: "s:0", Tipo: "interrompida"}}},
		"comando":             {regUser("", "<command-name>/model</command-name>\n<command-args>opus</command-args>"), []itemConversa{{ID: "s:0", Tipo: "comando", Nome: "/model", Texto: "opus"}}},
		"comando em system":   {reg("system", map[string]any{"subtype": "local_command", "content": "<command-name>/clear</command-name>"}), []itemConversa{{ID: "s:0", Tipo: "comando", Nome: "/clear"}}},
		"comando do Windows":  {regUser("", "<bash-input>dir</bash-input>"), []itemConversa{{ID: "s:0", Tipo: "comando", Nome: "!", Texto: "dir"}}},
		"saída de comando":    {regUser("", "<local-command-stdout>SEGREDO</local-command-stdout>"), nil},
		"subagente":           {reg("assistant", map[string]any{"isSidechain": true, "message": map[string]any{"content": []any{txt("x")}}}), nil},
		"attachment qualquer": {reg("attachment", map[string]any{"attachment": map[string]any{"type": "hook_success", "content": "SEGREDO"}}), nil},
	} {
		var nl naoLidos
		itens := itensDaLinha("s:0", []byte(c.linha), &nl)
		for i := range c.quero {
			c.quero[i].Em = horaTeste
		}
		if !reflect.DeepEqual(itens, c.quero) || nl.quebradas != 0 || nl.ignorados != nil {
			t.Errorf("%s:\n deu   %+v\n quero %+v (%+v)", nome, itens, c.quero, nl)
		}
		if b, _ := json.Marshal(itens); bytes.Contains(b, []byte("SEGREDO")) {
			t.Errorf("%s: vazou %s", nome, b)
		}
	}
}

func TestLinhaQueNaoSeLe(t *testing.T) {
	var nl naoLidos
	for _, l := range []string{`{"type":"user","mess`, `[1]`, regUser("human", 7), reg("novidade", nil), reg("novidade", nil), ""} {
		if itens := itensDaLinha("s:0", []byte(l), &nl); itens != nil {
			t.Errorf("%q virou %+v", l, itens)
		}
	}
	if nl.quebradas != 3 || nl.ignorados["novidade"] != 2 {
		t.Fatalf("%+v", nl)
	}
}

func TestSemFilaEntregue(t *testing.T) {
	it := func(tipo, texto string) itemConversa { return itemConversa{Tipo: tipo, Texto: texto} }
	for nome, c := range map[string]struct{ de, para []itemConversa }{
		"espera":        {[]itemConversa{it("fila", "a")}, []itemConversa{it("fila", "a")}},
		"entregue":      {[]itemConversa{it("fila", "a"), it("resposta", "x"), it("dono", "a")}, []itemConversa{it("resposta", "x"), it("dono", "a")}},
		"iguais":        {[]itemConversa{it("fila", "a"), it("fila", "a"), it("dono", "a")}, []itemConversa{it("fila", "a"), it("dono", "a")}},
		"dono de antes": {[]itemConversa{it("dono", "a"), it("fila", "a")}, []itemConversa{it("dono", "a"), it("fila", "a")}},
		"voltou":        {[]itemConversa{it("fila", "a"), it("fila", "b"), it(filaVolta, "")}, []itemConversa{}},
		"comando":       {[]itemConversa{it("fila", "/compact"), {Tipo: "comando", Nome: "/compact"}}, []itemConversa{{Tipo: "comando", Nome: "/compact"}}},
	} {
		if deu := semFilaEntregue(c.de); !reflect.DeepEqual(deu, c.para) {
			t.Errorf("%s: %+v", nome, deu)
		}
	}
}

// Linha maior que o bloco de leitura, e a última ainda sem fim.
func TestLinhasDeTras(t *testing.T) {
	linhas := []string{"a", "", strings.Repeat("b", 5<<20), "c", strings.Repeat("d", 1<<20-1)}
	txt := strings.Join(linhas, "\n") + "\npela metade"
	for _, fim := range []int{len(txt), len(txt) - len("pela metade")} {
		i := len(linhas)
		err := linhasDeTras(strings.NewReader(txt), int64(fim), func(pos int64, l []byte) bool {
			i--
			if string(l) != linhas[i] || !strings.HasPrefix(txt[pos:], linhas[i]+"\n") {
				t.Fatalf("linha %d: %d letras na posição %d", i, len(l), pos)
			}
			return true
		})
		if err != nil || i != 0 {
			t.Fatal(err, i)
		}
	}
	for _, so := range []string{"", "sem fim", strings.Repeat("x", 3<<20)} {
		if err := linhasDeTras(strings.NewReader(so), int64(len(so)), func(int64, []byte) bool { t.Error("linha?"); return true }); err != nil {
			t.Fatal(err)
		}
	}
}

func TestTurnoConversa(t *testing.T) {
	var c turnoConversa
	t0 := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	passo := func(ev string, h sinalHook, ocupado bool, n int, conferir bool) {
		t.Helper()
		h.Evento = ev
		t0 = t0.Add(time.Second)
		c.sinal(h, t0)
		if c.ocupado != ocupado || c.recebida.N != n || !c.acabou.IsZero() != conferir {
			t.Fatalf("%s: %+v", ev, c)
		}
	}
	final := json.RawMessage(`"pronto"`)
	passo("Stop", sinalHook{Final: final}, false, 0, false) // o servidor não viu o turno começar
	passo("UserPromptSubmit", sinalHook{Prompt: strings.Repeat("ç", 500)}, true, 1, false)
	if c.recebida.Inicio != strings.Repeat("ç", maxInicio) {
		t.Fatal(c.recebida.Inicio)
	}
	comeco := c.desde
	passo("UserPromptSubmit", sinalHook{Prompt: "na fila"}, true, 2, false)
	passo("UserPromptSubmit", sinalHook{Prompt: "<task-notification>"}, true, 2, false)
	passo("Stop", sinalHook{Subagente: "sub"}, true, 2, false)
	passo("SessionStart", sinalHook{}, true, 2, false) // /compact automático
	if c.recebida.Inicio != "na fila" || !c.desde.Equal(comeco) {
		t.Fatalf("%+v", c)
	}
	passo("Stop", sinalHook{Final: final}, false, 2, true)
	passo("PostToolUse", sinalHook{}, true, 2, false)
	passo("Stop", sinalHook{Final: json.RawMessage(`""`)}, false, 2, false)
	for _, ev := range []string{"Interrupt", "StopFailure", "SessionEnd"} {
		passo("PostToolUse", sinalHook{}, true, 2, false)
		passo(ev, sinalHook{}, false, 2, false)
	}

	itens := []itemConversa{{Tipo: "resposta", Em: horaTeste}, {Tipo: "dono", Em: "2020-01-02T11:00:00Z"}}
	hora, _ := time.Parse(time.RFC3339, horaTeste)
	if !temResposta(itens, hora) || temResposta(itens, hora.Add(time.Second)) || !temResposta([]itemConversa{{Tipo: "resposta", Em: "?"}}, hora) {
		t.Fatal("temResposta")
	}
}

// cenaConversa: um orquestrador vivo com a primeira sessão e o arquivo dela.
type cenaConversa struct {
	*bancada
	r   respostaOrq
	arq string
}

func novaCenaConversa(t *testing.T, linhas ...string) cenaConversa {
	t.Helper()
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{Terminal: "wt"})
	c := cenaConversa{b, r, ""}
	c.arq = c.nova("s-1", "startup", linhas...)
	return c
}

func (c cenaConversa) nova(id, source string, linhas ...string) string {
	c.t.Helper()
	escrever(c.t, filepath.Join(c.n.Casa, ".claude", "projects", "p", id+".jsonl"), strings.Join(append(linhas, ""), "\n"))
	return c.sessao(c.r.WS, c.r.Agente, id, source)
}

func juntar(t *testing.T, arq, texto string) {
	t.Helper()
	f, err := os.OpenFile(arq, os.O_APPEND|os.O_WRONLY, 0)
	if err == nil {
		_, err = f.WriteString(texto)
		err = errors.Join(err, f.Close())
	}
	if err != nil {
		t.Fatal(err)
	}
}

func (c cenaConversa) url(agente int64, param, pos string) string {
	return fmt.Sprintf("%s/api/conversa?ws=%s&agente=%d&%s=%s", c.srv.URL, c.r.WS, agente, param, url.QueryEscape(pos))
}

func (c cenaConversa) pagina(param, pos string) (p paginaConversa) {
	c.t.Helper()
	resp, err := http.Get(c.url(c.r.Agente, param, pos))
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if err := json.Unmarshal(b, &p); resp.StatusCode != 200 || err != nil || !bytes.Contains(b, []byte(`"itens":[`)) {
		c.t.Fatalf("%d %s", resp.StatusCode, b)
	}
	return p
}

func resumir(itens []itemConversa) string {
	var s []string
	for _, it := range itens {
		s = append(s, it.Tipo+" "+it.Texto)
	}
	return strings.Join(s, "|")
}

func (c cenaConversa) confere(p paginaConversa, quero, aviso string) {
	c.t.Helper()
	if resumir(p.Itens) != quero || p.Aviso != aviso {
		c.t.Fatalf("deu %q aviso %q, quero %q %q", resumir(p.Itens), p.Aviso, quero, aviso)
	}
}

func TestConversaHTTP(t *testing.T) {
	c := novaCenaConversa(t, regUser("human", "oi"), `{"type":"user", quebrada`, reg("novidade", nil), regTexto("olá"))
	juntar(t, c.arq, regTexto("depois")[:20])
	p := c.pagina("depois", "")
	c.confere(p, "dono oi|resposta olá", "")
	if p.Antes != "" || p.Ocupado || p.Recebida.N != 0 {
		t.Fatalf("%+v", p)
	}
	// a linha partida só aparece inteira
	juntar(t, c.arq, regTexto("depois")[20:]+"\n")
	p = c.pagina("depois", p.Depois)
	c.confere(p, "resposta depois", "")

	// o que os hooks dizem volta na hora, mesmo que tenha mudado entre um pedido e outro
	urls := hooksDe(c.bancada, filepath.Join(c.r.Dir, "settings.json"))
	disparar(c.bancada, urls, "UserPromptSubmit", map[string]any{"prompt": "faça"})
	p = c.pagina("depois", p.Depois)
	c.confere(p, "", "")
	if !p.Ocupado || p.Recebida != (recebidaConversa{1, "faça"}) {
		t.Fatalf("%+v", p)
	}
	disparar(c.bancada, urls, "Stop", map[string]any{"last_assistant_message": map[string]any{"outro": "formato"}}) // não derruba o hook
	if p = c.pagina("depois", p.Depois); p.Ocupado {
		t.Fatalf("%+v", p)
	}

	// /clear: a mesma conversa segue na sessão nova, e para trás passa de uma para a outra
	juntar(t, c.arq, regTexto("fim da 1")+"\n")
	arq2 := c.nova("s-2", "clear", regUser("human", "nova"))
	p = c.pagina("depois", p.Depois)
	c.confere(p, "resposta fim da 1|nova-sessao |dono nova", "")
	c.confere(c.pagina("depois", ""), "dono oi|resposta olá|resposta depois|resposta fim da 1|nova-sessao |dono nova", "")

	// o arquivo sumiu: avisa e não perde a posição
	if err := os.Remove(arq2); err != nil {
		t.Fatal(err)
	}
	pos := p.Depois
	p = c.pagina("depois", pos)
	c.confere(p, "", "sem-arquivo")
	if strings.Join(strings.Split(p.Depois, ":")[:2], ":") != strings.Join(strings.Split(pos, ":")[:2], ":") {
		t.Fatal(pos, p.Depois)
	}

	for _, u := range []string{c.url(c.r.Agente, "depois", "lixo"), c.url(c.r.Agente, "antes", `C:\x:0`), c.url(c.r.Agente, "antes", "s-1:-5"),
		c.url(c.r.Agente, "antes", "s-1:0") + "&depois=s-1:0"} {
		if resp, err := http.Get(u); err != nil || resp.StatusCode != 400 {
			t.Fatal(u, resp, err)
		}
	}
	req, _ := http.NewRequest("GET", c.url(c.r.Agente, "depois", ""), nil)
	req.Header.Set("Origin", "http://exemplo.invalid")
	if resp, err := http.DefaultClient.Do(req); err != nil || resp.StatusCode != 403 {
		t.Fatal(resp, err)
	}
}

func TestConversaDeOutroAgente(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	c := cenaConversa{b, r, ""}
	a := b.ate(r.WS, b.delegar(orq, "Contar"), "vivo")
	p := c.pagina("depois", "") // nenhuma sessão ainda
	c.confere(p, "", "sem-arquivo")
	b.sessao(r.WS, a.ID, "do-ajudante", "startup")
	c.nova("s-1", "startup", regUser("human", "primeira"))
	c.confere(c.pagina("depois", p.Depois), "dono primeira", "")
	for _, param := range []string{"depois", "antes"} {
		resp, err := http.Get(c.url(r.Agente, param, "do-ajudante:0"))
		if err != nil || resp.StatusCode != 400 {
			t.Fatal(param, resp, err)
		}
	}
}

// antes, de página em página, chega ao começo sem repetir nem perder; depois também, partindo do começo.
func TestConversaPaginas(t *testing.T) {
	var linhas []string
	const total = 2*maxItens + 50
	for i := range total {
		linhas = append(linhas, regUser("human", fmt.Sprint(i)))
	}
	c := novaCenaConversa(t, linhas...)
	vistos := []itemConversa{}
	p := c.pagina("depois", "")
	for voltas := 1; ; voltas++ {
		vistos = append(p.Itens, vistos...)
		if p.Antes == "" {
			if voltas != 3 {
				t.Fatal("páginas:", voltas)
			}
			break
		}
		p = c.pagina("antes", p.Antes)
	}
	adiante, pos := []itemConversa{}, "s-1:0"
	for len(adiante) < total {
		p = c.pagina("depois", pos)
		adiante, pos = append(adiante, p.Itens...), p.Depois
	}
	if len(vistos) != total || vistos[0].Texto != "0" || !reflect.DeepEqual(vistos, adiante) {
		t.Fatal(len(vistos), len(adiante))
	}
}

func TestConversaEspera(t *testing.T) {
	c := novaCenaConversa(t, regUser("human", "oi"))
	e := c.reg(c.r.WS)
	a, err := e.reg.Agente(c.r.Agente)
	if err != nil {
		t.Fatal(err)
	}
	p := c.pagina("depois", "")
	type volta struct {
		p   paginaConversa
		err error
	}
	pedir := func(ctx context.Context, prazo time.Duration) chan volta {
		ch := make(chan volta, 1)
		go func() {
			p, err := c.n.conversa(ctx, e, a, p.Depois, "", prazo)
			ch <- volta{p, err}
		}()
		return ch
	}
	receber := func(ch chan volta) volta {
		t.Helper()
		select {
		case v := <-ch:
			return v
		case <-time.After(paciencia):
			t.Fatal("a espera não acabou")
			return volta{}
		}
	}
	// novidade
	ch := pedir(t.Context(), time.Hour)
	juntar(t, c.arq, regTexto("chegou")+"\n")
	v := receber(ch)
	if v.err != nil {
		t.Fatal(v.err)
	}
	c.confere(v.p, "resposta chegou", "")
	// o prazo venceu sem nada
	p = v.p
	if v = receber(pedir(t.Context(), time.Nanosecond)); v.err != nil || len(v.p.Itens) != 0 || v.p.Depois != p.Depois {
		t.Fatalf("%+v", v)
	}
	// quem pediu desistiu
	ctx, cancelar := context.WithCancel(t.Context())
	ch = pedir(ctx, time.Hour)
	cancelar()
	if v = receber(ch); !errors.Is(v.err, context.Canceled) {
		t.Fatalf("%+v", v)
	}
	// o servidor está saindo
	ch = pedir(t.Context(), time.Hour)
	c.n.Soltar()
	if v = receber(ch); v.err != nil {
		t.Fatal(v.err)
	}
}

func TestConversaFormato(t *testing.T) {
	c := novaCenaConversa(t, regTexto("de antes"), reg("resposta-nova", nil))
	e := c.reg(c.r.WS)
	a, _ := e.reg.Agente(c.r.Agente)
	por := func(acabou time.Time) {
		v := c.n.abertura(e, a.ID)
		c.n.trava.Lock()
		defer c.n.trava.Unlock()
		v.conversa.desde, v.conversa.acabou = acabou.Add(-time.Minute), acabou
	}
	por(time.Now().Add(time.Hour)) // ainda no atraso normal do arquivo
	p := c.pagina("depois", "")
	c.confere(p, "resposta de antes", "")
	por(time.Now().Add(-time.Hour))
	// a resposta que há é de antes deste turno (a hora dos registros é fixa, e o turno é de agora)
	p = c.pagina("depois", p.Depois)
	c.confere(p, "", "formato")
	b, _ := json.Marshal(map[string]any{"type": "assistant", "timestamp": time.Now().UTC().Format(time.RFC3339Nano),
		"message": map[string]any{"content": []any{map[string]any{"type": "text", "text": "agora sim"}}}})
	juntar(t, c.arq, string(b)+"\n")
	c.confere(c.pagina("depois", p.Depois), "resposta agora sim", "")
}

// 50 MB: o normal (muito registro que não é conversa, imagens) e o pior (nenhum item: lê tudo). O tempo sai no -v; o
// limite daqui é folgado, para não depender de máquina livre.
func TestConversaGrande(t *testing.T) {
	if testing.Short() {
		t.Skip()
	}
	lixo := reg("attachment", map[string]any{"attachment": map[string]any{"type": "hook_success", "content": strings.Repeat("x\\\"", 1000)}})
	imagem := regUser("human", []any{map[string]any{"type": "image", "source": map[string]any{"data": strings.Repeat("A", 6<<20)}}})
	for nome, conversa := range map[string][]string{"normal": {regUser("human", "oi"), regTexto(strings.Repeat("resposta ", 50))}, "sem itens": nil} {
		var b strings.Builder
		if conversa != nil {
			b.WriteString(imagem + "\n")
		}
		for b.Len() < 50<<20 {
			b.WriteString(strings.Repeat(lixo+"\n", 5))
			for _, l := range conversa {
				b.WriteString(l + "\n")
			}
		}
		arq := filepath.Join(t.TempDir(), "g.jsonl")
		if err := os.WriteFile(arq, []byte(b.String()), 0o600); err != nil {
			t.Fatal(err)
		}
		l := leitorConversa{ss: []RegSessao{{SessionID: "s", Transcricao: arq}}}
		ini := time.Now()
		itens, _, fim, err := l.paraTras(0, -1)
		levou := time.Since(ini)
		if err != nil || fim != int64(b.Len()) || (len(itens) >= maxItens) != (conversa != nil) {
			t.Fatal(err, len(itens), fim)
		}
		t.Logf("%s: %d MB, %d itens em %v", nome, b.Len()>>20, len(itens), levou)
		if levou > 10*time.Second {
			t.Errorf("%s: %v", nome, levou)
		}
	}
}

// Os avisos como o compasso os escreve, e o que o dono lê na conversa: sem nome de ferramenta nem ordem para o agente.
func TestAvisoSemNomeInterno(t *testing.T) {
	agora := time.Date(2026, 12, 23, 10, 0, 0, 0, time.Local)
	avisos := map[string]string{
		"⚠ [orq:001] done — Somei.\n  → leia com c-result(\"001-somar\")":                                                                                    "⚠ Tarefa 1 feita: Somei.",
		"⚠ [orq:002] sem_entrega — A2 foi fechado (c-close) sem c-deliver":                                                                                   "⚠ Tarefa 2 acabou sem entregar: A2 foi fechado sem entregar",
		"⚠ [orq:002] falhou_abrir — A2 não abriu (c-close)":                                                                                                  "A2 não abriu",
		"⚠ [orq:002] sem_entrega — A2 não abriu: o compasso não conseguiu ler o que precisava para abrir o terminal dele. Delegue de novo se ainda precisar": "não abriu: o compasso não conseguiu ler o que precisava para abrir o terminal dele.",
		"⚠ [orq:002] sem_entrega — A2 não abriu: não ficou pronto a tempo. Delegue de novo se ainda precisar":                                                "não abriu: não ficou pronto a tempo.",
		"⚠ [orq:002] sem_entrega — A2 não abriu: o terminal dele não chegou a abrir. Delegue de novo se ainda precisar":                                      "não abriu: o terminal dele não chegou a abrir.",
		"⚠ [orq:003] parado — A3 parou sem entregar (caiu). Para ele seguir, chame c-continue.":                                                              "A3 parou sem entregar (caiu).",
		"⚠ [orq:003] parado — A3 parou sem entregar (login). Resolvido isso, chame c-continue para ele seguir.":                                              "A3 parou sem entregar (login).",
		"⚠ " + fmt.Sprintf(saiuFechado, "A4"):                                                                                                                "⚠ A4 saiu da fila",
		"⚠ " + fmt.Sprintf(saiuDono, "A4"):                                                                                                                   "⚠ A4 foi tirado da fila por você antes de abrir",
		"⚠ " + fmt.Sprintf(saiuApp, "A4"):                                                                                                                    "⚠ A4 estava na fila e não abriu: o app foi fechado.",
		"⚠ A5 espera há 2 min para abrir. Já entregaram e seguem abertos: A1. O c-close deles libera espaço.":                                                "Fechar os painéis deles libera espaço.",
		"O limite da conta voltou; siga de onde parou. Precisam de você (c-continue): A1.":                                                                   "O limite da conta voltou. Esperam o orquestrador mandar continuar: A1.",
		"O limite da conta voltou. O compasso faz continuar, um de cada vez: A2. Não chame c-continue para eles.":                                            "um de cada vez: A2.",

		"⚠ P4: o dono respondeu pelo app, e disse ainda não (\"falta o total\"). F1.1 reabriu com o que ele disse: ajuste e feche de novo com c-step, e a pausa volta.": "⚠ P4: você respondeu “ainda não” (\"falta o total\").",
		"⚠ P5" + venceu + " sem resposta do dono (Qual cor (a do topo)?). Não é resposta dele: é o prazo que ele deixou ligado no compasso. Siga com a recomendada: Azul. " +
			"Comece a sua próxima mensagem ao dono dizendo o que foi decidido sem ele. Se ele já respondeu na conversa, vale a resposta dele: grave com c-ask.": "⚠ P5 venceu sem a sua resposta (Qual cor (a do topo)?). Vale a recomendada: Azul.",
		"⚠ A6 propôs um workflow; ainda não vale. " + mostrarAoDono(RegPergunta{Num: 2, Texto: "Criar o workflow?\n1. Somar"}) + " O texto inteiro: c-workflow(\"Rotina\").": "⚠ A6 propôs um workflow; ainda não vale sem o seu ok.",
	}
	for _, l := range []limiteAgente{{sozinho: true}, {compasso: true}, {situacao: limiteEnter}, {situacao: limiteCancelada}, {situacao: limiteParou},
		{compasso: true, volta: agora.Add(time.Hour)}, {volta: agora.Add(48 * time.Hour)}, {}} {
		_, texto := l.descrever(agora)
		avisos["⚠ A7 "+texto] = "A7 "
	}
	interno := regexp.MustCompile(`\bc-[a-z]|(?i)não feche|delegue|chame |siga com|mostre ao`)
	for aviso, quero := range avisos {
		deu := resumoAviso("Aviso do compasso (não é erro):\n" + aviso)
		if !strings.Contains(deu, quero) || interno.MatchString(deu) {
			t.Errorf("%q\n deu   %q\n quero %q", aviso, deu, quero)
		}
	}
}
