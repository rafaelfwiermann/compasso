package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// cenaDialogo: um orquestrador com hooks e transcrição, e um servidor que pode reiniciar com ele vivo.
type cenaDialogo struct {
	*bancada
	r     respostaOrq
	hooks map[string]string
	rel   *relogioFake // a transcrição só é olhada quando o teste manda
	arq   string
	n     int           // para os ids
	recuo time.Duration // da hora gravada: o que é de uma abertura anterior
}

func novaCenaDialogo(t *testing.T) *cenaDialogo {
	t.Helper()
	c := &cenaDialogo{}
	c.ligar(t, t.TempDir(), t.TempDir())
	c.r, _ = c.orq(pedidoOrq{Terminal: "wt"})
	c.arq = filepath.Join(c.bancada.n.Casa, "s-1.jsonl")
	c.lerHooks()
	c.sinal("SessionStart", map[string]any{"source": "startup"})
	c.estado("|")
	return c
}

func (c *cenaDialogo) ligar(t *testing.T, casa, projeto string) {
	c.rel = &relogioFake{}
	rel := c.rel
	c.bancada = novaBancada(t, casa, projeto, func(n *Nucleo) { n.Depois = rel.depois })
}

func (c *cenaDialogo) lerHooks() {
	c.hooks = hooksDe(c.bancada, filepath.Join(c.r.Dir, "settings.json"))
	c.hooks["SessionStart"] = c.hooks["SessionEnd"]
}

// reiniciar: outro servidor no lugar deste, com os agentes vivos.
func (c *cenaDialogo) reiniciar() {
	c.t.Helper()
	c.parar()
	c.ligar(c.t, c.bancada.n.Casa, c.projeto)
	if _, err := c.bancada.n.espaco(c.projeto); err != nil {
		c.t.Fatal(err)
	}
	c.lerHooks()
}

// olhar deixa passar n olhadas à transcrição.
func (c *cenaDialogo) olhar(n int) {
	for range n {
		c.rel.vencerAte(c.bancada.n, time.Second)
	}
}

func (c *cenaDialogo) sinal(evento string, corpo map[string]any) {
	c.t.Helper()
	if c.hooks[evento] == "" {
		c.t.Log("sem hook para", evento)
		return
	}
	copia := map[string]any{}
	for k, v := range corpo {
		copia[k] = v
	}
	disparar(c.bancada, c.hooks, evento, copia)
}

// estado compara com "pergunta|trava", como a árvore os mostra.
func (c *cenaDialogo) estado(quero string) {
	c.t.Helper()
	if deu := c.situacao(c.r.Agente); deu != quero {
		c.t.Fatalf("situação %q, quero %q", deu, quero)
	}
}

func (c *cenaDialogo) situacao(agente int64) string {
	c.t.Helper()
	resp, err := http.Get(c.srv.URL + "/api/arvore?ws=" + c.r.WS)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	var v struct {
		Missoes []struct{ Agentes []map[string]any }
	}
	b, _ := io.ReadAll(resp.Body)
	if err := json.Unmarshal(b, &v); err != nil {
		c.t.Fatal(err)
	}
	for _, a := range v.Missoes[0].Agentes {
		if a["id"] == float64(agente) {
			s := func(k string) string { x, _ := a[k].(string); return x }
			if a["esperando"] != (s("pergunta") != "") || (s("pergunta") != "") != (s("esperando_desde") != "") {
				c.t.Fatalf("%+v", a)
			}
			return s("pergunta") + "|" + s("trava")
		}
	}
	c.t.Fatal("agente fora da árvore")
	return ""
}

// ---------- o que o Claude Code grava, com a hora de agora ----------

func (c *cenaDialogo) gravar(arq, tipo string, campos map[string]any) {
	c.t.Helper()
	campos["timestamp"] = time.Now().Add(-c.recuo).UTC().Format(time.RFC3339Nano)
	escreverFim(c.t, arq, reg(tipo, campos)+"\n")
}

func escreverFim(t *testing.T, arq, texto string) {
	t.Helper()
	if _, err := os.Stat(arq); err != nil {
		escrever(t, arq, "")
	}
	juntar(t, arq, texto)
}

func (c *cenaDialogo) arqSub(quem string) string {
	return filepath.Join(strings.TrimSuffix(c.arq, ".jsonl"), "subagents", "agent-"+quem+".jsonl")
}

// chamada: uma ferramenta pedida, no corpo que os hooks levam. O PermissionRequest vai sem o id, como no de verdade.
type chamada struct {
	quem, id, nome string
	in             map[string]any
}

func (k chamada) corpo(comID bool) map[string]any {
	m := map[string]any{"tool_name": k.nome, "tool_input": k.in}
	if k.quem != "" {
		m["agent_id"] = k.quem
	}
	if comID {
		m["tool_use_id"] = k.id
	}
	return m
}

func perguntar(qs ...string) (string, map[string]any) {
	l := []any{}
	for _, q := range qs {
		l = append(l, map[string]any{"question": q, "options": []any{"a", "b"}})
	}
	return "AskUserQuestion", map[string]any{"questions": l}
}

// pedir: uma resposta do modelo com estas ferramentas, gravada na transcrição de quem pediu.
func (c *cenaDialogo) pedir(quem string, usos ...chamada) []chamada {
	c.t.Helper()
	c.n++
	arq := c.arq
	if quem != "" {
		arq = c.arqSub(quem)
	}
	for i := range usos {
		k := &usos[i]
		k.quem, k.id = quem, fmt.Sprintf("toolu_%d_%d", c.n, i)
		c.gravar(arq, "assistant", map[string]any{"isSidechain": quem != "", "message": map[string]any{"id": fmt.Sprintf("msg_%d", c.n),
			"content": []any{map[string]any{"type": "tool_use", "id": k.id, "name": k.nome, "input": k.in}}}})
	}
	return usos
}

// abrir manda os sinais do diálogo, na ordem medida na 2.1.356.
func (c *cenaDialogo) abrir(ks ...chamada) {
	c.t.Helper()
	for _, k := range ks {
		if k.nome == "AskUserQuestion" || k.nome == "ExitPlanMode" { // o matcher do PreToolUse
			c.sinal("PreToolUse", k.corpo(true))
		}
		c.sinal("PermissionRequest", k.corpo(false))
	}
}

func (c *cenaDialogo) resultado(k chamada, erro bool) {
	c.t.Helper()
	arq := c.arq
	if k.quem != "" {
		arq = c.arqSub(k.quem)
	}
	c.gravar(arq, "user", map[string]any{"isSidechain": k.quem != "", "message": map[string]any{
		"content": []any{map[string]any{"type": "tool_result", "tool_use_id": k.id, "is_error": erro, "content": "x"}}}})
}

// acabar: a ferramenta rodou.
func (c *cenaDialogo) acabar(k chamada) {
	c.t.Helper()
	c.sinal("PostToolUse", k.corpo(true))
	c.resultado(k, false)
}

func (c *cenaDialogo) lote(quem string) {
	m := map[string]any{}
	if quem != "" {
		m["agent_id"] = quem
	}
	c.sinal("PostToolBatch", m)
}

func (c *cenaDialogo) dizer(texto string) {
	c.gravar(c.arq, "user", map[string]any{"promptSource": "typed", "origin": map[string]any{"kind": "human"}, "message": map[string]any{"content": texto}})
	c.sinal("UserPromptSubmit", map[string]any{"prompt": texto})
}

func (c *cenaDialogo) interromper(ks ...chamada) {
	c.t.Helper()
	for _, k := range ks {
		c.resultado(k, true)
	}
	c.gravar(c.arq, "user", map[string]any{"message": map[string]any{"content": []any{map[string]any{"type": "text", "text": "[Request interrupted by user for tool use]"}}}})
	c.sinal("Interrupt", map[string]any{"source": "user", "reason": "permission_denied"})
}

// Cada caso roda três vezes: com o servidor de pé; com ele reiniciando depois do passo "abrir", e aí nada muda; e reiniciando
// sem o arquivo dos diálogos (guardados.go), quando ele só tem a transcrição e precisa chegar a uma situação que não deixe
// escrever num diálogo. Mal sobe, ele está sempre "incerto".
func TestDialogosAbertos(t *testing.T) {
	nomeP, umaP := perguntar("Qual cor?")
	_, duasP := perguntar("Qual cor?", "Qual fundo?")
	perg := chamada{nome: nomeP, in: umaP}
	ler := func(arq string) chamada { return chamada{nome: "Read", in: map[string]any{"file_path": arq}} }
	bash := func(cmd string) chamada {
		return chamada{nome: "Bash", in: map[string]any{"command": cmd, "description": "d"}}
	}
	plano := chamada{nome: "ExitPlanMode", in: map[string]any{"plan": "# Plano", "planFilePath": `C:\p.md`}}

	type passo struct {
		fazer         func(c *cenaDialogo, ks []chamada)
		quero, depois string // depois = reiniciado sem o arquivo, se for diferente
	}
	for nome, caso := range map[string]struct {
		abrir  func(c *cenaDialogo) []chamada
		aberto string
		volta  string // a situação depois de reiniciar sem o arquivo, em dia com a transcrição
		com    string // e com ele, se não for a mesma de antes
		passos []passo
	}{
		"1a pergunta": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("", perg); c.abrir(ks...); return ks },
			aberto: "Qual cor?|", volta: "Qual cor?|",
			passos: []passo{
				{func(c *cenaDialogo, _ []chamada) { c.dizer("não é resposta") }, "Qual cor?|", ""},
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[0]) }, "|", ""},
			},
		},
		"1b mensagem entra na fila quando a pergunta abre": {
			abrir: func(c *cenaDialogo) []chamada {
				ks := c.pedir("", perg)
				c.sinal("PreToolUse", ks[0].corpo(true))
				c.dizer("primeira")
				c.sinal("PermissionRequest", ks[0].corpo(false))
				c.dizer("segunda")
				return ks
			},
			aberto: "Qual cor?|", volta: "Qual cor?|",
			passos: []passo{{func(c *cenaDialogo, ks []chamada) { c.interromper(ks...) }, "|", ""}},
		},
		"1c subagente pede com a pergunta aberta": {
			abrir: func(c *cenaDialogo) []chamada {
				ks := append(c.pedir("", perg), c.pedir("sub1", bash("dir"))...)
				c.abrir(ks...)
				return ks
			},
			aberto: "Qual cor?|", volta: "Qual cor?|incerto",
			passos: []passo{
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[1]); c.lote("sub1") }, "Qual cor?|", ""},
				{func(c *cenaDialogo, ks []chamada) { c.sinal("SubagentStop", map[string]any{"agent_id": "sub1"}) }, "Qual cor?|", ""},
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[0]) }, "|", ""},
			},
		},
		"2 duas permissões": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("", ler("um"), ler("dois")); c.abrir(ks...); return ks },
			aberto: "permissão para Read: um|", volta: "|incerto",
			passos: []passo{
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[0]) }, "permissão para Read: dois|", "|incerto"},
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[1]); c.lote("") }, "|", ""},
			},
		},
		"permissão e pergunta juntas": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("", ler("um"), perg); c.abrir(ks...); return ks },
			aberto: "permissão para Read: um|", volta: "|incerto",
			passos: []passo{
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[0]); c.olhar(1) }, "Qual cor?|", ""},
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[1]) }, "|", ""},
			},
		},
		"ferramenta de outro bloco acaba": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("", ler("livre"), perg); c.abrir(ks[1]); return ks },
			aberto: "Qual cor?|", volta: "|incerto", com: "Qual cor?|incerto",
			passos: []passo{{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[0]); c.olhar(1) }, "Qual cor?|", ""}},
		},
		"plano": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("", plano); c.abrir(ks...); return ks },
			aberto: "aprovar o plano: # Plano|", volta: "aprovar o plano: # Plano|",
			passos: []passo{
				{func(c *cenaDialogo, _ []chamada) { c.dizer("espere") }, "aprovar o plano: # Plano|", ""},
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[0]) }, "|", ""},
			},
		},
		"pergunta de vários itens": {
			abrir: func(c *cenaDialogo) []chamada {
				ks := c.pedir("", chamada{nome: nomeP, in: duasP})
				c.abrir(ks...)
				return ks
			},
			aberto: "(1 de 2) Qual cor?|", volta: "(1 de 2) Qual cor?|",
			passos: []passo{
				{func(c *cenaDialogo, _ []chamada) { c.dizer("no meio") }, "(1 de 2) Qual cor?|", ""},
				{func(c *cenaDialogo, ks []chamada) { c.acabar(ks[0]) }, "|", ""},
			},
		},
		"recusa com texto, e ele segue trabalhando": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("", bash("apagar")); c.abrir(ks...); return ks },
			aberto: "permissão para Bash: apagar|", volta: "|incerto",
			passos: []passo{
				{func(c *cenaDialogo, ks []chamada) { c.resultado(ks[0], true); c.lote("") }, "|", ""},
				{func(c *cenaDialogo, _ []chamada) { c.abrir(c.pedir("", bash("listar"))...) }, "permissão para Bash: listar|", ""},
			},
		},
		"Esc fecha o do principal e deixa o do subagente": {
			abrir: func(c *cenaDialogo) []chamada {
				ks := append(c.pedir("", perg), c.pedir("sub1", bash("dir"))...)
				c.abrir(ks...)
				return ks
			},
			aberto: "Qual cor?|", volta: "Qual cor?|incerto",
			passos: []passo{
				{func(c *cenaDialogo, ks []chamada) { c.interromper(ks[0]) }, "permissão para Bash: dir|", "|incerto"},
				{func(c *cenaDialogo, ks []chamada) { c.resultado(ks[1], true); c.lote("sub1") }, "|", ""},
			},
		},
		"subagente morto pelo dono": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("sub1", bash("dir")); c.abrir(ks...); return ks },
			aberto: "permissão para Bash: dir|", volta: "|incerto",
			passos: []passo{
				{func(c *cenaDialogo, _ []chamada) {
					c.sinal("Stop", map[string]any{"background_tasks": []any{map[string]any{"id": "sub1"}}})
				}, "permissão para Bash: dir|", "|incerto"},
				{func(c *cenaDialogo, _ []chamada) {
					c.sinal("UserPromptSubmit", map[string]any{"prompt": strings.ReplaceAll(fimDaTarefa, "b1", "sub1")})
				}, "|", ""},
			},
		},
		"subagente que o Stop já não lista": {
			abrir:  func(c *cenaDialogo) []chamada { ks := c.pedir("sub1", bash("dir")); c.abrir(ks...); return ks },
			aberto: "permissão para Bash: dir|", volta: "|incerto",
			passos: []passo{{func(c *cenaDialogo, _ []chamada) { c.sinal("Stop", map[string]any{"background_tasks": []any{}}) }, "|", ""}},
		},
	} {
		for _, modo := range []string{"de pé", "reinicia", "reinicia sem o arquivo"} {
			t.Run(nome+"/"+modo, func(t *testing.T) {
				t.Parallel()
				c := novaCenaDialogo(t)
				ks := caso.abrir(c)
				c.estado(caso.aberto)
				c.olhar(3) // e ficar olhando a transcrição não o esquece
				c.estado(caso.aberto)
				if modo != "de pé" {
					if modo == "reinicia sem o arquivo" {
						c.parar()
						if err := os.Remove(filepath.Join(c.r.Dir, "dialogos.json")); err != nil {
							t.Fatal(err)
						}
					}
					c.reiniciar()
					if s := c.situacao(c.r.Agente); !strings.HasSuffix(s, "|incerto") {
						t.Fatalf("mal subiu e já acha que sabe: %q", s)
					}
					c.olhar(6)
					if modo == "reinicia" {
						c.estado(cmp.Or(caso.com, caso.aberto))
					} else {
						c.estado(caso.volta)
					}
				}
				for i, p := range caso.passos {
					p.fazer(c, ks)
					quero := p.quero
					if modo == "reinicia sem o arquivo" && p.depois != "" {
						quero = p.depois
					}
					if deu := c.situacao(c.r.Agente); deu != quero {
						t.Fatalf("passo %d: situação %q, quero %q", i+1, deu, quero)
					}
				}
			})
		}
	}
}

// A resposta dada com o servidor fora não tem hook: quem conta é a transcrição.
func TestDialogoRespondidoComOServidorFora(t *testing.T) {
	c := novaCenaDialogo(t)
	nome, in := perguntar("Qual cor?")
	ks := c.pedir("", chamada{nome: nome, in: in})
	c.abrir(ks...)
	c.parar()
	c.reiniciar()
	c.estado("Qual cor?|incerto")
	c.resultado(ks[0], false) // o Claude Code grava um pouco depois de o hook falhar
	c.olhar(1)
	c.estado("|incerto")
	c.olhar(5)
	c.estado("|")
}

// A permissão guardada não ressuscita: aprovada, recusada ou interrompida com o servidor fora, a transcrição a fecha.
func TestPermissaoRespondidaComOServidorFora(t *testing.T) {
	for nome, responder := range map[string]func(c *cenaDialogo, k chamada){
		"aprovada, e o comando roda": func(c *cenaDialogo, k chamada) {
			c.gravar(c.arq, "call-started", map[string]any{"toolUseId": k.id, "name": k.nome, "input": k.in})
		},
		"recusada": func(c *cenaDialogo, k chamada) { c.resultado(k, true) },
		"o turno acabou": func(c *cenaDialogo, k chamada) {
			c.resultado(k, false)
			c.gravar(c.arq, "assistant", map[string]any{"message": map[string]any{"id": "msg_f", "content": []any{map[string]any{"type": "text", "text": "fim"}}}})
		},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaDialogo(t)
			ks := c.pedir("", chamada{nome: "Bash", in: map[string]any{"command": "dir"}})
			c.abrir(ks...)
			c.parar()
			responder(c, ks[0])
			c.reiniciar()
			c.estado("|incerto")
			c.olhar(6)
			c.estado("|")
			if _, err := os.Stat(filepath.Join(c.r.Dir, "dialogos.json")); !os.IsNotExist(err) {
				t.Fatalf("o arquivo sobrou: %v", err)
			}
			c.reiniciar()
			c.olhar(6)
			c.estado("|")
		})
	}
}

// Arquivo dos diálogos estragado: vale a transcrição, na dúvida "incerto", e o log diz.
func TestDialogosGuardadosEstragados(t *testing.T) {
	c := novaCenaDialogo(t)
	c.abrir(c.pedir("", chamada{nome: "Bash", in: map[string]any{"command": "dir"}})...)
	c.parar()
	if err := os.WriteFile(filepath.Join(c.r.Dir, "dialogos.json"), []byte(`{"marca`), 0o644); err != nil {
		t.Fatal(err)
	}
	c.reiniciar()
	c.olhar(6)
	c.estado("|incerto")
	logs, _ := filepath.Glob(filepath.Join(c.projeto, ".compasso", "eventos*.jsonl"))
	if len(logs) != 1 || strings.Count(conteudo(t, logs[0]), `"acao":"dialogos"`) != 1 {
		t.Fatalf("log: %q", logs)
	}
}

// Desde quando o orquestrador está parado: vazio enquanto abre ou trabalha, e igual depois de o servidor reiniciar.
func TestParadoDesde(t *testing.T) {
	c := &cenaDialogo{}
	c.ligar(t, t.TempDir(), t.TempDir())
	c.r, _ = c.orq(pedidoOrq{Terminal: "wt"})
	c.arq = filepath.Join(c.bancada.n.Casa, "s-1.jsonl")
	c.lerHooks()
	parado := func(quero bool) string {
		t.Helper()
		e, err := c.bancada.n.espaco(c.projeto)
		if err != nil {
			t.Fatal(err)
		}
		v, err := c.bancada.n.arvore(e)
		if err != nil {
			t.Fatal(err)
		}
		s := v.Missoes[0].Agentes[0].ParadoDesde
		if (s != "") != quero {
			t.Fatalf("parado_desde %q, quero parado=%t", s, quero)
		}
		return s
	}
	parado(false)
	evento := c.app()
	c.sinal("SessionStart", map[string]any{"source": "startup"})
	evento("espera")
	parado(true)
	c.reiniciar()
	c.olhar(6)
	parado(true) // nenhuma mensagem ainda: não há transcrição

	evento = c.app()
	c.dizer("faça")
	evento("espera") // a tela fica sabendo
	parado(false)
	c.reiniciar()
	parado(false)
	c.olhar(6)
	parado(false)
	evento = c.app()
	c.sinal("Stop", nil)
	evento("espera")
	parado(true)
	c.gravar(c.arq, "assistant", map[string]any{"message": map[string]any{"id": "msg_f", "content": []any{map[string]any{"type": "text", "text": "fim"}}}})
	c.reiniciar()
	parado(true)
	c.dizer("mais")
	c.sinal("Interrupt", nil)
	parado(true)
}

// O que abriu com o servidor fora aparece, mesmo que a transcrição só o mostre depois de ele subir.
func TestDialogoAbertoComOServidorFora(t *testing.T) {
	c := novaCenaDialogo(t)
	c.reiniciar()
	nome, in := perguntar("Qual cor?")
	c.pedir("", chamada{nome: nome, in: in})
	c.olhar(1)
	c.estado("Qual cor?|incerto")
	c.olhar(5)
	c.estado("Qual cor?|")
}

// Sem conseguir ler a transcrição, o servidor segue sem saber, diz isso uma vez no log e volta a tentar.
func TestDialogoSemLerATranscricao(t *testing.T) {
	c := novaCenaDialogo(t)
	nome, in := perguntar("Qual cor?")
	c.pedir("", chamada{nome: nome, in: in})
	caminho, err := syscall.UTF16PtrFromString(c.arq)
	if err != nil {
		t.Fatal(err)
	}
	preso, err := syscall.CreateFile(caminho, syscall.GENERIC_READ, 0, nil, syscall.OPEN_EXISTING, 0, 0) // ninguém mais abre
	if err != nil {
		t.Fatal(err)
	}
	c.reiniciar()
	c.olhar(10)
	c.estado("|incerto")
	if err := syscall.CloseHandle(preso); err != nil {
		t.Fatal(err)
	}
	c.olhar(6)
	c.estado("Qual cor?|")
	logs, _ := filepath.Glob(filepath.Join(c.projeto, ".compasso", "eventos*.jsonl"))
	n := 0
	for _, l := range logs {
		n += strings.Count(conteudo(t, l), `"acao":"conferir"`)
	}
	if n != 1 {
		t.Fatalf("%d avisos no log em %q", n, logs)
	}
}

// Aprovado um comando demorado, nenhum hook avisa: vale o call-started da transcrição, e só o da mesma chamada.
func TestPermissaoAprovada(t *testing.T) {
	for _, reinicia := range []bool{false, true} {
		t.Run(fmt.Sprintf("reinicia=%t", reinicia), func(t *testing.T) {
			c := novaCenaDialogo(t)
			in := map[string]any{"command": "ping", "description": "d"}
			comecou := func(k chamada, in map[string]any) {
				c.gravar(c.arq, "call-started", map[string]any{"toolUseId": k.id, "name": k.nome, "input": in})
			}
			antes := c.pedir("", chamada{nome: "Bash", in: in})
			comecou(antes[0], in) // a mesma chamada, já aprovada uma vez
			c.acabar(antes[0])
			c.lote("")
			ks := c.pedir("", chamada{nome: "Bash", in: in}, chamada{nome: "Bash", in: map[string]any{"command": "outro"}})
			c.abrir(ks[0])
			aberto, livre := "permissão para Bash: ping|", "|"
			if reinicia {
				c.reiniciar()
				c.olhar(6)
				aberto, livre = aberto+"incerto", "|incerto" // o segundo ainda não rodou, e não se sabe se está na tela
			}
			c.olhar(1)
			c.estado(aberto)
			comecou(ks[1], ks[1].in)
			aberto = strings.TrimSuffix(aberto, "incerto") // só sobra o primeiro
			c.olhar(1)
			c.estado(aberto)
			comecou(ks[0], map[string]any{"description": "d", "command": "ping"})
			c.olhar(1)
			if reinicia {
				livre = "|" // os dois começaram
			}
			c.estado(livre)
		})
	}
}

// "abrindo" até o primeiro sinal: com um aviso de abertura na tela, o Claude Code não manda nenhum.
func TestTravaAbrindo(t *testing.T) {
	c := &cenaDialogo{}
	c.ligar(t, t.TempDir(), t.TempDir())
	c.r, _ = c.orq(pedidoOrq{Terminal: "wt"})
	c.lerHooks()
	c.estado("|abrindo")
	c.reiniciar()
	c.olhar(6)
	c.estado("|abrindo")
	evento := c.app()
	c.sinal("SessionStart", map[string]any{"source": "startup"})
	evento("espera") // a tela fica sabendo
	c.estado("|")
	c.reiniciar()
	c.estado("|incerto")
	c.olhar(6)
	c.estado("|")
}

// O agente que morre com a pergunta aberta não espera ninguém; reaberto, a pergunta velha segue na transcrição sem
// resposta e não conta, nem o hook atrasado da abertura velha, com ou sem reinício do servidor.
func TestDialogoDeAberturaAnterior(t *testing.T) {
	for _, reinicia := range []bool{false, true} {
		t.Run(fmt.Sprintf("reinicia=%t", reinicia), func(t *testing.T) {
			c := novaCenaDialogo(t)
			talvez := func() {
				if reinicia {
					c.reiniciar()
					c.olhar(6)
				}
			}
			nome, in := perguntar("Qual cor?")
			c.recuo = time.Minute
			ks := c.pedir("", chamada{nome: nome, in: in})
			c.recuo = 0
			c.abrir(ks...)
			c.estado("Qual cor?|")
			c.encerrar(c.r.WS, c.r.Agente)
			c.estado("|")
			talvez()
			c.estado("|")
			velhos := c.hooks

			c.r, _ = c.orq(pedidoOrq{Terminal: "wt"})
			c.lerHooks()
			c.estado("|abrindo")
			c.sinal("SessionStart", map[string]any{"source": "resume"})
			c.estado("|")
			talvez()
			c.estado("|")
			_, rota, _ := strings.Cut(velhos["PermissionRequest"], "/interno")
			velho := c.srv.URL + "/interno" + rota
			disparar(c.bancada, map[string]string{"PermissionRequest": velho}, "PermissionRequest", ks[0].corpo(false))
			c.estado("|")
			novas := c.pedir("", chamada{nome: nome, in: in})
			c.abrir(novas...)
			disparar(c.bancada, map[string]string{"Stop": velho}, "Stop", nil)
			c.estado("Qual cor?|")
		})
	}
}

// "Trabalhando" depois de reiniciar no meio do turno, sem o aviso falso de que o formato da transcrição mudou.
func TestOcupadoDepoisDeReiniciar(t *testing.T) {
	c := novaCenaDialogo(t)
	ocupado := func(quero bool) {
		t.Helper()
		resp, err := http.Get(fmt.Sprintf("%s/api/conversa?ws=%s&agente=%d", c.srv.URL, c.r.WS, c.r.Agente))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var p paginaConversa
		if err := json.NewDecoder(resp.Body).Decode(&p); err != nil || p.Ocupado != quero || p.Aviso != "" {
			t.Fatalf("%v %+v", err, p)
		}
	}
	c.dizer("faça")
	c.reiniciar()
	ocupado(true)
	c.sinal("Stop", map[string]any{"last_assistant_message": "pronto"}) // a transcrição ainda não o tem
	ocupado(false)
	c.olhar(6)
	ocupado(false)

	c.dizer("outra")
	c.reiniciar()
	c.gravar(c.arq, "assistant", map[string]any{"message": map[string]any{"id": "msg_f", "content": []any{map[string]any{"type": "text", "text": "fim"}}}})
	c.olhar(1) // o Stop saiu com o servidor fora
	ocupado(false)
}
