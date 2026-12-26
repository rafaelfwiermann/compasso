package main

// O SessionStart se perde (uma tentativa só, com o servidor reiniciando): os outros hooks da abertura fazem o papel dele.

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// aberta: o ajudante vivo há mais de 1 min, sem o SessionStart, e a sessão que a abertura anotou.
func aberta(t *testing.T) (cenaParado, RegSessao) {
	t.Helper()
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Tolerancia, n.Depois = toleranciaTeste, rel.depois })
	r, orq := b.orq(pedidoOrq{Terminal: "wt"})
	id := b.delegar(orq, "Contar linhas")
	a := b.ate(r.WS, id, "vivo")
	b.n.fila.Wait()
	c := cenaParado{b: b, r: r, orq: orq, id: id, a: a, rel: rel}
	c.hooks = hooksDe(b, c.settingsAjudante())
	if _, err := b.reg(r.WS).reg.db.Exec("UPDATE agente SET vivo_em = ? WHERE id = ?", time.Now().Add(-2*time.Minute).Format(time.RFC3339), a.ID); err != nil {
		t.Fatal(err)
	}
	return c, regOk(b.reg(r.WS).reg.Sessoes(a.ID))(t)[0]
}

func (c cenaParado) sessoes() []RegSessao {
	c.b.t.Helper()
	ss, err := c.b.reg(c.r.WS).reg.Sessoes(c.a.ID)
	if err != nil {
		c.b.t.Fatal(err)
	}
	return ss
}

func TestSessionStartPerdido(t *testing.T) {
	for _, reinicia := range []bool{false, true} {
		c, s := aberta(t)
		if reinicia {
			c = c.reiniciar()
		}
		deve(t, c.orq, "c-status", nil, ", sem sessão do Claude")
		arq := filepath.Join(c.b.n.Casa, "x.jsonl")
		c.disparar("PostToolUse", map[string]any{"tool_name": "Bash", "session_id": "de-outro", "transcript_path": arq, "agent_id": "sub"}) // subagente não conta
		c.disparar("UserPromptSubmit", map[string]any{"prompt": "Voce e o A1. " + chamadaInicial, "session_id": s.SessionID, "transcript_path": arq})
		if ss := c.sessoes(); len(ss) != 1 || ss[0].Transcricao != arq || ss[0].Origem != "startup" {
			t.Fatalf("%+v", ss)
		}
		if txt := deve(t, c.orq, "c-status", nil, "| A1 "); strings.Contains(txt, "sem sessão") || strings.Contains(txt, "reaberto") {
			t.Fatal(txt)
		}
		c.recusado("A1 está trabalhando agora")

		// o /clear cujo SessionStart se perdeu: a conversa nova é a que vale, e o hook atrasado da velha não a reabre
		velha := map[string]any{"session_id": s.SessionID, "transcript_path": arq}
		if err := c.b.reg(c.r.WS).reg.FecharSessao(c.a.ID, s.SessionID, "clear"); err != nil {
			t.Fatal(err)
		}
		nova := filepath.Join(c.b.n.Casa, "nova.jsonl")
		c.disparar("UserPromptSubmit", map[string]any{"prompt": "oi", "session_id": "nova", "transcript_path": nova})
		c.disparar("PostToolBatch", velha)
		if ss := c.sessoes(); len(ss) != 2 || ss[0].FechadaEm == "" || ss[1].Transcricao != nova || ss[1].Origem != "clear" {
			t.Fatalf("depois do /clear: %+v", ss)
		}
	}
}

// O caminho que o hook diz pode ser o que o Claude usaria na pasta de agora, e não o arquivo em que ele grava: a conversa que se
// mandou retomar fica com o do registro. E o hook que sobrou de outra abertura não conta.
func TestSessaoPerdidaNaoTrocaOArquivo(t *testing.T) {
	c, s := aberta(t)
	e, certo, outro := c.b.reg(c.r.WS), filepath.Join(c.b.n.Casa, "certo.jsonl"), filepath.Join(c.b.n.Casa, "outro.jsonl")
	corpo := map[string]any{"session_id": s.SessionID, "transcript_path": outro}
	velhos := c.hooks
	c.b.n.marcar(e, c.a.ID)
	disparar(c.b, velhos, "PostToolBatch", corpo)
	if ss := c.sessoes(); ss[0].Transcricao != "" {
		t.Fatalf("hook de outra abertura: %+v", ss)
	}

	c, s = aberta(t)
	e = c.b.reg(c.r.WS)
	if err := e.reg.AbrirSessao(RegSessao{AgenteID: c.a.ID, SessionID: s.SessionID, Origem: "resume", Transcricao: certo}); err != nil {
		t.Fatal(err)
	}
	c.disparar("PostToolBatch", map[string]any{"session_id": s.SessionID, "transcript_path": outro})
	if ss := c.sessoes(); ss[0].Transcricao != certo || ss[0].Origem != "resume" {
		t.Fatalf("%+v", ss)
	}
}

// Quem caiu ao abrir e abriu de novo: o hook que traz a sessão conta como sinal, e a queda seguinte é fim.
func TestSessaoPerdidaDepoisDeCairAoAbrir(t *testing.T) {
	c := novaCenaQueda(t, "ajudante")
	c.cair("abrindo")
	c.esperar()
	c.evento("abrir")
	c.abrir()
	e, a := c.reg(c.r.WS), c.agente()
	dir, err := e.dirAgente(a)
	if err != nil {
		t.Fatal(err)
	}
	ss := regOk(e.reg.Sessoes(a.ID))(t)
	arq := filepath.Join(c.n.Casa, "x.jsonl")
	disparar(c.bancada, hooksDe(c.bancada, filepath.Join(dir, "settings.json")), "UserPromptSubmit", map[string]any{"session_id": ss[0].SessionID, "transcript_path": arq})
	if ss = regOk(e.reg.Sessoes(a.ID))(t); len(ss) != 1 || ss[0].Transcricao != arq || ss[0].Origem != "startup" {
		t.Fatalf("%+v", ss)
	}
	c.cair("encerrado")
	c.avisos(1)
}
