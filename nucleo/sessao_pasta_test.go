package main

// A conversa quando a pasta do projeto muda de lugar, com um Claude de mentira que acha e grava a transcrição como o de
// verdade (visto na 2.1.358): procura na pasta dele para o projeto e, se não há, nas outras; duas em outras, não acha
// nenhuma; o SessionStart diz sempre o lugar da pasta de agora; o SessionEnd, o do arquivo em que ele gravou.

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

type cenaPasta struct {
	*bancada
	t      *testing.T
	casa   string
	raiz   string
	ws     string
	orq    int64
	aj     int64 // 0 = quem conversa é o orquestrador
	falas  []string
	evento func(string) eventoJSON
}

func (c *cenaPasta) quem() int64 {
	if c.aj != 0 {
		return c.aj
	}
	return c.orq
}

// claude abre com o comando dado, escreve uma fala e sai. Devolve o arquivo em que gravou.
func (c *cenaPasta) claude(cmd comandoJSON, fala string) string {
	c.t.Helper()
	sessao, source := cmd.Args[1], "startup"
	daqui := func(id string) string {
		return c.n.transcricaoPadrao(&espaco{RegWorkspace: RegWorkspace{Caminho: cmd.Cwd}}, id)
	}
	arq := daqui(sessao)
	if cmd.Args[0] == "--resume" {
		source = "resume"
		if filepath.IsAbs(sessao) {
			arq, sessao = sessao, strings.TrimSuffix(filepath.Base(sessao), ".jsonl")
		} else if !migExiste(arq) {
			outros, _ := filepath.Glob(filepath.Join(filepath.Dir(filepath.Dir(arq)), "*", sessao+".jsonl"))
			if len(outros) != 1 {
				c.t.Fatalf("No conversation found with session ID: %s (%d)", sessao, len(outros))
			}
			arq = outros[0]
		}
	}
	hook := func(evento, arq string) {
		if cod, corpo := c.post(fmt.Sprintf("/interno/sessao?ws=%s&agente=%d", c.ws, c.quem()),
			map[string]string{"hook_event_name": evento, "session_id": sessao, "transcript_path": arq, "source": source, "reason": "other"}); cod != 204 {
			c.t.Fatal(cod, corpo)
		}
	}
	hook("SessionStart", daqui(sessao))
	escreverFim(c.t, arq, regUser("human", fala)+"\n")
	c.falas = append(c.falas, fala)
	c.inteira(arq)
	hook("SessionEnd", arq)
	return arq
}

// inteira: o arquivo e a tela Conversa têm tudo o que se falou.
func (c *cenaPasta) inteira(arq string) {
	c.t.Helper()
	x := conteudo(c.t, arq)
	var p paginaConversa
	if cod, corpo := c.pega("/api/conversa?ws="+url.QueryEscape(c.ws)+fmt.Sprintf("&agente=%d", c.quem()), &p); cod != 200 {
		c.t.Fatal(cod, corpo)
	}
	var tela []string
	for _, it := range p.Itens {
		tela = append(tela, it.Texto)
	}
	for _, f := range c.falas {
		if !strings.Contains(x, f) {
			c.t.Errorf("%q sumiu do terminal", f)
		}
	}
	if !slices.Equal(tela, c.falas) || p.Aviso != "" {
		c.t.Errorf("a tela Conversa mostra %q (%s), quero %q", tela, p.Aviso, c.falas)
	}
}

// abrir retoma quem conversa, e nada na pasta do Claude pode mudar com isso.
func (c *cenaPasta) abrir() comandoJSON {
	c.t.Helper()
	do := filepath.Join(c.casa, ".claude", "projects")
	antes := map[string]string{}
	if migExiste(do) {
		antes = retrato(c.t, do)
	}
	var cmd comandoJSON
	if c.aj == 0 {
		r, _ := c.bancada.orq(pedidoOrq{Terminal: "app"})
		cmd = r.Comando
	} else {
		if cod, corpo := c.post("/api/ajudante/reabrir", map[string]any{"ws": c.ws, "agente": c.aj}); cod != 200 {
			c.t.Fatal(cod, corpo)
		}
		cmd = *c.evento("abrir").Comando
		if cod, corpo := c.ola(c.ws, c.aj, c.processo(c.aj)); cod != 200 {
			c.t.Fatal(cod, corpo)
		}
	}
	for arq, x := range retrato(c.t, filepath.Join(c.casa, ".claude")) {
		if strings.HasSuffix(arq, ".jsonl") && antes[arq] != x {
			c.t.Errorf("o compasso criou ou mudou %s", arq)
		}
	}
	return cmd
}

// mudar fecha o app, leva a pasta para outro lugar e usa o "Procurar".
func (c *cenaPasta) mudar(nome string) {
	c.t.Helper()
	c.parar()
	nova := filepath.Join(c.raiz, nome)
	var err error
	for fim := time.Now().Add(5 * time.Second); time.Now().Before(fim); time.Sleep(20 * time.Millisecond) {
		if err = os.Rename(c.projeto, nova); err == nil {
			break
		}
	}
	if err != nil {
		c.t.Fatal(err)
	}
	c.ligar(nova)
	c.pede("procurar", pedidoProjeto{WS: c.ws, Caminho: nova}, 200, "")
}

func (c *cenaPasta) ligar(projeto string) {
	c.bancada = novaBancada(c.t, c.casa, projeto, nil)
	c.semFila()
	c.evento = c.app()
}

func novaCenaPasta(t *testing.T, papel string) (*cenaPasta, comandoJSON) {
	c := &cenaPasta{t: t, casa: t.TempDir(), raiz: t.TempDir()}
	a := filepath.Join(c.raiz, "Loja ação")
	if err := os.Mkdir(a, 0o755); err != nil {
		t.Fatal(err)
	}
	c.ligar(a)
	r, orq := c.bancada.orq(pedidoOrq{Terminal: "app"})
	c.ws, c.orq = r.WS, r.Agente
	if papel == "orquestrador" {
		return c, r.Comando
	}
	c.delegar(orq, "Conversar")
	ev := c.evento("abrir")
	c.aj = ev.Agente
	if cod, corpo := c.ola(c.ws, c.aj, c.processo(c.aj)); cod != 200 {
		t.Fatal(cod, corpo)
	}
	return c, *ev.Comando
}

func (c *cenaPasta) fechar() {
	c.t.Helper()
	c.encerrar(c.ws, c.quem())
	c.pede("fechar", pedidoProjeto{WS: c.ws}, 200, "")
}

func TestConversaSegueAPastaQueMuda(t *testing.T) {
	for _, papel := range []string{"orquestrador", "ajudante"} {
		t.Run(papel, func(t *testing.T) {
			c, cmd := novaCenaPasta(t, papel)
			arq := c.claude(cmd, "em casa")
			c.fechar()
			// muda duas vezes, e volta ao primeiro lugar
			for _, lugar := range []string{"Site novo", "Site mudou", "Loja ação"} {
				c.mudar(lugar)
				for i := range 3 {
					if foi := c.claude(c.abrir(), fmt.Sprintf("%s, abertura %d", lugar, i+1)); foi != arq {
						t.Fatalf("a conversa se dividiu: %s e %s", arq, foi)
					}
					c.fechar()
				}
			}
		})
	}
}

// O que as versões anteriores deixaram: a conversa dividida em duas, ou anotada num lugar em que nunca esteve.
func TestConversaQueAVersaoAnteriorDividiu(t *testing.T) {
	c, cmd := novaCenaPasta(t, "orquestrador")
	velho := c.claude(cmd, "em casa")
	c.fechar()
	c.mudar("Site novo")
	e := c.reg(c.ws)
	s, err := e.reg.UltimaSessao(c.orq)
	if err != nil {
		t.Fatal(err)
	}
	outro := c.n.transcricaoPadrao(e, s.SessionID)
	anotar := func(arq string) {
		t.Helper()
		if err := c.reg(c.ws).reg.AbrirSessao(RegSessao{AgenteID: c.orq, SessionID: s.SessionID, Origem: "resume", Transcricao: arq}); err != nil {
			t.Fatal(err)
		}
	}
	anotar(outro) // onde não há nada
	if foi := c.claude(c.abrir(), "no lugar novo"); foi != velho {
		t.Fatal(foi)
	}
	c.fechar()

	// dividida: a do lugar novo é a que o agente usava por último
	escrever(t, outro, regUser("human", "em casa")+"\n")
	c.falas = []string{"em casa"}
	anotar(outro)
	for _, lugar := range []string{"Site mudou", "Loja ação"} {
		antes := conteudo(t, velho)
		c.mudar(lugar)
		if foi := c.claude(c.abrir(), lugar); foi != outro || conteudo(t, velho) != antes {
			t.Fatal("abriu a outra metade, ou mexeu nela:", foi)
		}
		c.fechar()
	}
}
