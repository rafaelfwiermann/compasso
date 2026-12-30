package main

// Fechado o projeto, a pasta dele fica solta com o compasso aberto, e nada do que ainda estava andando se perde.

import (
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// soltou: o projeto saiu da memória e a pasta pode mudar de nome. Ela volta ao lugar.
func (b *bancada) soltou(ws string) {
	b.t.Helper()
	if b.n.aberto(ws) != nil {
		b.t.Fatal("o projeto continua carregado")
	}
	b.mudaDeNome(b.projeto, b.projeto+" antiga")
	b.mudaDeNome(b.projeto+" antiga", b.projeto)
}

func (b *bancada) mudaDeNome(de, para string) {
	b.t.Helper()
	if err := os.Rename(de, para); err != nil {
		b.t.Fatal("o servidor não soltou a pasta:", err)
	}
}

func TestProjetoFechadoSoltaAPasta(t *testing.T) {
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), pastaNova(t, "Minha loja"), func(n *Nucleo) { n.Depois = rel.depois })
	v := b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
	b.n.soltarVazios()
	if b.n.aberto(v.WS) == nil {
		t.Fatal("saiu da memória com a aba aberta")
	}
	b.orqEm(b.projeto, 1)
	b.pede("fechar", pedidoProjeto{WS: v.WS}, 200, `"encerrados":1`)
	b.soltou(v.WS)

	// a tela ainda pede a árvore: responde, sem contar como uso, e a pasta continua solta
	regOk(b.n.global.db.Exec("UPDATE workspace SET usado_em = '2026-01-01T10:00:00Z'"))(t)
	b.arvore(v.WS)
	if p := b.lista()[b.projeto]; p.UsadoEm != "2026-01-01T10:00:00Z" {
		t.Fatalf("consultar contou como uso: %+v", p)
	}
	nova := b.projeto + " nova"
	b.mudaDeNome(b.projeto, nova)
	// o prazo do olá vence, e a rodada passa pelo projeto que a tela consultou: ninguém recria a pasta que saiu dali
	rel.vencer(b.n, func(d time.Duration) bool { return d == b.n.Prazo })
	b.n.conferirFila()
	b.n.conferirPerguntas()
	b.n.soltarVazios()
	if migExiste(b.projeto) {
		t.Fatal("o servidor criou de novo a pasta que mudou de nome")
	}
	if b.n.aberto(v.WS) != nil {
		t.Fatal("com a pasta em outro lugar, o projeto ficou na memória")
	}
	if p := b.lista()[b.projeto]; p.Motivo != pastaSumiu {
		t.Fatalf("%+v", p)
	}
	if x := b.pede("procurar", pedidoProjeto{WS: v.WS, Caminho: nova}, 200, ""); x.Caminho != nova {
		t.Fatalf("%+v", x)
	}
	if x := b.pede("abrir", pedidoProjeto{WS: v.WS}, 200, ""); x.WS != v.WS || x.Missao != "M1" {
		t.Fatalf("voltou sem o histórico: %+v", x)
	}
}

// Com alguém de pé (aqui, no Windows Terminal, que fechar a aba não encerra), a pasta fica solta quando o último acaba.
func TestProjetoFechadoSoltaQuandoOUltimoAcaba(t *testing.T) {
	b := novaBancada(t, t.TempDir(), pastaNova(t, "loja"), nil)
	b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
	r, _ := b.orq(pedidoOrq{})
	b.sessao(r.WS, r.Agente, "s-1", "startup")
	b.pede("fechar", pedidoProjeto{WS: r.WS}, 200, `"encerrados":0`)
	b.n.soltarVazios()
	if b.n.aberto(r.WS) == nil {
		t.Fatal("saiu da memória com um agente de pé")
	}
	b.encerrar(r.WS, r.Agente)
	b.n.soltarVazios()
	b.soltou(r.WS)
}

// Abrir, fechar e reabrir em seguida, com a tela pedindo a árvore o tempo todo: nenhum erro, e cada conversa fica guardada.
func TestAbrirEFecharVinteVezes(t *testing.T) {
	for nome, comAjudante := range map[string]bool{"sozinho": false, "com ajudante trabalhando": true} {
		t.Run(nome, func(t *testing.T) {
			b := novaBancada(t, t.TempDir(), pastaNova(t, "loja"), nil)
			b.semFila()
			v := b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
			parar, parou := make(chan struct{}), make(chan struct{})
			// a árvore é pedida sem parar enquanto o projeto abre ou fecha, que é a corrida; no resto, de vez em quando, para o
			// laço não tomar um processador de quem ele acompanha
			var virando atomic.Bool
			virou := make(chan struct{}, 1)
			virar := func(caminho string, p pedidoProjeto, quer string) {
				t.Helper()
				virando.Store(true)
				defer virando.Store(false)
				select {
				case virou <- struct{}{}:
				default:
				}
				b.pede(caminho, p, 200, quer)
			}
			go func() {
				defer close(parou)
				for {
					descanso := 20 * time.Millisecond
					if virando.Load() {
						descanso = 0
					}
					select {
					case <-parar:
						return
					case <-virou:
					case <-time.After(descanso):
					}
					r, err := http.Get(b.srv.URL + "/api/arvore?ws=" + v.WS)
					if err != nil {
						t.Error(err)
						return
					}
					r.Body.Close()
					if r.StatusCode != 200 {
						t.Error("a árvore respondeu", r.Status)
						return
					}
				}
			}()
			evento := b.app()
			tasks := []string{}
			for i := range 20 {
				virar("abrir", pedidoProjeto{WS: v.WS}, v.WS)
				r, _ := b.orqEm(b.projeto, int64(1000+i))
				b.sessao(r.WS, r.Agente, fmt.Sprintf("s-%d", i), "startup")
				quer := `"encerrados":1`
				if comAjudante {
					s := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(r.Agente))
					tasks = append(tasks, b.delegar(s, "Contar"))
					ev := evento("abrir")
					if cod, corpo := b.ola(ev.WS, ev.Agente, b.processo(int64(2000+i))); cod != 200 {
						t.Fatal(corpo)
					}
					b.sessao(r.WS, ev.Agente, fmt.Sprintf("aj-%d", i), "startup")
					quer = `"encerrados":2`
				}
				virar("fechar", pedidoProjeto{WS: v.WS}, quer)
			}
			close(parar)
			<-parou
			b.n.fila.Wait()
			b.n.soltarVazios()
			b.soltou(v.WS)

			copias := map[string]bool{}
			ss := regOk(regLinhas(b.reg(v.WS).reg.db, func(s *RegSessao) []any { return []any{&s.SessionID, &s.Copia} },
				"SELECT session_id, COALESCE(copia, '') FROM sessao WHERE fechada_em IS NOT NULL"))(t)
			for _, s := range ss {
				copias[s.SessionID] = s.Copia != "" && migExiste(filepath.Join(b.reg(v.WS).dir, s.Copia))
			}
			for i := range 20 {
				if !copias[fmt.Sprintf("s-%d", i)] || comAjudante && !copias[fmt.Sprintf("aj-%d", i)] {
					t.Errorf("a conversa da vez %d se perdeu: %v", i, copias)
				}
			}
			for _, x := range tasks {
				if tk, err := b.reg(v.WS).reg.TaskPorCodigo(x); err != nil || tk.Estado != "sem_entrega" {
					t.Errorf("%s: %+v %v", x, tk, err)
				}
			}
		})
	}
}

// Um pedido que pegou o projeto antes de ele sair da memória ainda lê, grava e abre agente.
func TestPedidoNoMeioDoFechar(t *testing.T) {
	b := novaBancada(t, t.TempDir(), pastaNova(t, "loja"), nil)
	v := b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
	r, _ := b.orqEm(b.projeto, 1)
	antes := b.reg(v.WS)
	fechar := func() { t.Helper(); b.pede("fechar", pedidoProjeto{WS: v.WS}, 200, ""); b.soltou(v.WS) }
	reabrir := func() error {
		a, _, err := b.n.abrirAgente(antes, func() (RegAgente, error) { return antes.reg.Reabrir(r.Agente, "app") })
		if err == nil && a.Estado != "abrindo" {
			t.Fatalf("%+v", a)
		}
		return err
	}
	fechar()
	if err := antes.reg.GravarInbox(r.Agente, "x"); err != nil {
		t.Fatal("o trabalho que estava andando se perdeu:", err)
	}
	b.soltou(v.WS)
	if err := reabrir(); err != nil || b.n.aberto(v.WS) != antes {
		t.Fatal("o agente nasceu num projeto que ninguém acompanha:", err)
	}
	fechar()
	b.pede("abrir", pedidoProjeto{WS: v.WS}, 200, "") // aberto de novo: o de antes não vale mais para abrir agente
	if err := reabrir(); !errors.Is(err, ErrRegTransicao) || !strings.Contains(err.Error(), "tente outra vez") {
		t.Fatal(err)
	}
	if a := b.reg1(v.WS, r.Agente); a.Estado == "abrindo" {
		t.Fatalf("%+v", a)
	}
}

// Sem aba aberta (o modo terminal, ou o servidor que reiniciou), a rodada da medida solta o projeto entre um pedido e outro. No
// meio de um que abre agente ela o soltava também, outro pedido o carregava de novo, e o dono recebia "tente outra vez".
func TestProjetoNaoSaiNoMeioDeQuemAbreAgente(t *testing.T) {
	for _, c := range []struct {
		nome, rota string
		corpo      func(ws, projeto string, ajudante int64) any
		para       func(*Nucleo, *espaco) sync.Locker // o que segura o pedido depois de ele pegar o projeto e antes de o agente nascer
	}{
		{"orquestrador", "/api/orquestrador", func(_, projeto string, _ int64) any { return pedidoOrq{Projeto: projeto, Terminal: "app"} },
			func(_ *Nucleo, e *espaco) sync.Locker { return &e.nomes }},
		{"reabrir ajudante", "/api/ajudante/reabrir", func(ws, _ string, aj int64) any { return map[string]any{"ws": ws, "agente": aj} },
			func(n *Nucleo, _ *espaco) sync.Locker { return &n.travaConfig }},
		{"chamar do time", "/api/time/chamar", func(ws, _ string, _ int64) any {
			return map[string]any{"ws": ws, "missao": "M1", "membro": "Conferência"}
		}, func(_ *Nucleo, e *espaco) sync.Locker { return &e.times }},
	} {
		t.Run(c.nome, func(t *testing.T) {
			b := novaBancadaTime(t)
			salvarTime(t, b.n, timeSite())
			b.app()
			r, _ := b.orq(comTime(t, b.n, timeSite().Nome))
			var ajs []RegAgente
			for _, tk := range regOk(b.reg(r.WS).timeDe(regOk(b.reg(r.WS).reg.Missoes())(t)[0]))(t).Tasks {
				ajs = append(ajs, b.ate(r.WS, tk, "vivo"))
			}
			for _, a := range append(ajs, b.reg1(r.WS, r.Agente)) {
				b.sessao(r.WS, a.ID, fmt.Sprint("s-", a.ID), "startup")
				b.encerrar(r.WS, a.ID)
			}
			e := b.reg(r.WS)

			para := c.para(b.n, e)
			para.Lock()
			tx := regOk(e.reg.db.Begin())(t) // ocupa a única conexão: quem espera por ela já está com o projeto na mão
			antes := e.reg.db.Stats().WaitCount
			resposta := make(chan string, 1)
			go func() {
				cod, corpo := b.post(c.rota, c.corpo(r.WS, b.projeto, ajs[0].ID))
				resposta <- fmt.Sprint(cod, " ", corpo)
			}()
			for fim := time.Now().Add(paciencia); e.reg.db.Stats().WaitCount == antes; time.Sleep(time.Millisecond) {
				if time.Now().After(fim) {
					t.Error("o pedido não chegou ao banco")
					break
				}
			}
			_ = tx.Rollback()
			b.n.soltarVazios()
			b.reg(r.WS) // o arrumador dos painéis, ou a árvore da tela
			para.Unlock()
			if x := <-resposta; !strings.HasPrefix(x, "200 ") {
				t.Fatal(x)
			}
			if b.n.aberto(r.WS) != e {
				t.Fatal("o agente nasceu num projeto que ninguém acompanha")
			}

			// acabado o pedido e o agente que ele abriu, o projeto sai da memória como sempre
			b.n.fila.Wait()
			for _, a := range regOk(e.reg.AgentesVivos())(t) {
				if a.Estado == estadoVivo {
					b.encerrar(r.WS, a.ID)
				} else { // no app, é o teste que daria o olá
					b.n.falhou(e, a.ID, b.n.abertura(e, a.ID), "nao_abriu")
				}
			}
			b.n.soltarVazios()
			if b.n.aberto(r.WS) != nil {
				t.Fatal("o projeto ficou preso na memória")
			}
		})
	}
}

// Quem está no meio de um uso guarda só o banco, e não o projeto: fechado na hora em que o coletor passa, o pedido que
// esperava a conexão voltava com "sql: database is closed".
func TestBancoNaoFechaComPedidoNaFila(t *testing.T) {
	rel := &relogioFake{}
	b := novaBancada(t, t.TempDir(), pastaNova(t, "loja"), func(n *Nucleo) { n.Depois = rel.depois })
	v := b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
	b.pede("fechar", pedidoProjeto{WS: v.WS}, 200, "")
	b.n.fila.Wait()
	e := b.reg(v.WS) // carregado como numa consulta da tela
	b.n.fila.Wait()
	db := e.reg.db
	if err := b.n.soltarSeVazio(e); err != nil || b.n.aberto(v.WS) != nil {
		t.Fatal("não saiu da memória:", err)
	}
	tx := regOk(db.Begin())(t) // ocupa a única conexão
	defer tx.Rollback()
	fila := make(chan error, 1)
	go func() {
		_, err := db.Exec("UPDATE missao SET nome = nome")
		fila <- err
	}()
	um := func(d time.Duration) bool { return d == fecharSolto }
	ate := func(oque string, ok func() bool) {
		t.Helper()
		for i := 0; !ok(); i++ {
			select {
			case err := <-fila:
				t.Fatal("o banco fechou com o pedido na fila:", err)
			default:
			}
			if i > 1000 {
				t.Fatal("não aconteceu:", oque)
			}
			runtime.GC()
			time.Sleep(5 * time.Millisecond)
		}
	}
	ate("o pedido entrar na fila", func() bool { return db.Stats().WaitCount > 0 })
	ate("o coletor achar o projeto sem dono", func() bool { return rel.vivos(um) > 0 })
	if err := tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	if err := <-fila; err != nil {
		t.Fatal(err)
	}
	rel.vencer(b.n, um)
	if db.Ping() == nil {
		t.Fatal("o banco não foi fechado depois do prazo")
	}
}
