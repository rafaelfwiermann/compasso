package main

// O mesmo projeto por dois caminhos, o nome curto que outro pegou e as frases que a Home mostra.

import (
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// juncao: um atalho de pasta do Windows, sem pedir administrador.
func juncao(t *testing.T, de, para string) {
	t.Helper()
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", de, para).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	t.Cleanup(func() { os.Remove(de) }) // só o atalho
}

// Aberto por outro caminho, é o mesmo projeto: uma linha só, e quem está de pé nele continua.
func TestMesmoProjetoPorOutroCaminho(t *testing.T) {
	raiz := t.TempDir()
	pasta, atalho := filepath.Join(raiz, "Loja ação"), filepath.Join(raiz, "atalho")
	if err := os.MkdirAll(pasta, 0o755); err != nil {
		t.Fatal(err)
	}
	juncao(t, atalho, pasta)
	caminhos := map[string]string{"atalho de pasta": atalho, "maiúscula com acento": filepath.Join(raiz, "LOJA AÇÃO")}
	rede := `\\localhost\` + strings.Replace(pasta, ":", "$", 1)
	if _, err := os.Stat(rede); err == nil {
		caminhos["rede"] = rede
	} else {
		t.Log("sem o caminho de rede nesta máquina: ", err)
	}
	for nome, outro := range caminhos {
		for _, carregado := range []bool{true, false} {
			t.Run(nome, func(t *testing.T) {
				defer os.RemoveAll(filepath.Join(pasta, ".compasso"))
				casa := t.TempDir()
				w := projetoParado(t, casa, pasta, "")
				b := novaBancada(t, casa, pasta, nil)
				defer b.parar()
				if carregado {
					b.pede("abrir", pedidoProjeto{Caminho: pasta, Gravar: true}, 200, "")
				}
				if c := b.confere(outro); c.WS != w.ID || c.Caminho != pasta || c.Era != "" {
					t.Fatalf("%+v", c)
				}
				// a delegação e a árvore vêm com a pasta, e não com o id
				var a arvore
				if cod, corpo := b.pega("/api/arvore?projeto="+strings.ReplaceAll(strings.ReplaceAll(outro, " ", "%20"), `\`, "%5C"), &a); cod != 200 || a.WS != w.ID {
					t.Fatal(cod, corpo)
				}
				r, _ := b.orqEm(outro, 1)
				v := b.pede("abrir", pedidoProjeto{Caminho: outro}, 200, "")
				if r.WS != w.ID || v.WS != w.ID || v.Caminho != pasta || len(b.lista()) != 1 {
					t.Fatalf("%+v %+v %+v", r, v, b.lista())
				}
				if a := b.reg1(w.ID, r.Agente); a.Estado != "vivo" {
					t.Fatalf("%+v", a)
				}
				if !instalado(pasta, b.n.Porta) {
					t.Error("o .mcp.json ficou com o outro caminho")
				}
				b.pede("fechar", pedidoProjeto{WS: w.ID}, 200, `"encerrados":1`)
			})
		}
	}
}

// O .mcp.json gravado pelo atalho traz a pasta por ele: a ferramenta do agente continua valendo.
func TestFerramentaComAPastaPeloAtalho(t *testing.T) {
	raiz := t.TempDir()
	pasta, atalho := filepath.Join(raiz, "loja"), filepath.Join(raiz, "atalho")
	if err := os.MkdirAll(pasta, 0o755); err != nil {
		t.Fatal(err)
	}
	juncao(t, atalho, pasta)
	b := novaBancada(t, t.TempDir(), pasta, nil)
	r, _ := b.orqEm(pasta, 1)
	h := http.Header{}
	h.Set(HeaderWS, r.WS)
	h.Set(HeaderAgente, "1")
	h.Set(HeaderChave, b.chave(r.WS, "1"))
	for p, vale := range map[string]bool{pasta: true, atalho: true, raiz: false} {
		h.Set(HeaderProjeto, caminhoNoHeader(p))
		if _, err := b.n.quem(h); (err == nil) != vale {
			t.Errorf("%s: %v", p, err)
		}
	}
}

// A lista que já nasceu repetida vira uma linha ao subir, com o histórico; a cópia de verdade fica.
func TestListaRepetidaSeJunta(t *testing.T) {
	casa, raiz := t.TempDir(), t.TempDir()
	pasta, atalho, copia := filepath.Join(raiz, "loja"), filepath.Join(raiz, "atalho"), filepath.Join(raiz, "copia")
	w := projetoParado(t, casa, pasta, dadosPergunta)
	if err := os.CopyFS(copia, os.DirFS(pasta)); err != nil {
		t.Fatal(err)
	}
	juncao(t, atalho, pasta)
	n := &Nucleo{Canal: "dev"}
	g := regOk(abrirRegistroGlobal(n.bancoDe(casa)))(t)
	regOk(g.db.Exec("UPDATE workspace SET criado_em = '2020-01-01T00:00:00Z'"))(t)
	for _, p := range []string{atalho, copia} { // o AbrirWorkspace de antes: outro id, também no banco da pasta
		r := regOk(abrirRegistro(n.bancoDe(p)))(t)
		if x := regOk(g.AbrirWorkspace(p, r))(t); x.ID == w.ID {
			t.Fatal("a lista não nasceu repetida")
		}
		r.Fechar()
	}
	g.Fechar()

	b := novaBancada(t, casa, pasta, nil)
	l := b.lista()
	if len(l) != 2 || l[pasta].WS != w.ID || l[copia].WS == "" {
		t.Fatalf("%+v", l)
	}
	if c := l[pasta].Contas; c == nil || c.Precisam != 1 {
		t.Fatalf("perdeu o histórico: %+v", c)
	}
	if v := b.pede("abrir", pedidoProjeto{Caminho: atalho}, 200, ""); v.WS != w.ID || v.Missao != "M1" {
		t.Fatalf("%+v", v)
	}
}

// A versão anterior não conhece a guarda do nome curto, e o dá a outra pasta: a dona dele ainda abre, com outro nome.
func TestNomeGuardadoQueOutroUsa(t *testing.T) {
	pasta := pastaNova(t, "loja")
	b := novaBancada(t, t.TempDir(), pasta, nil)
	v := b.pede("abrir", pedidoProjeto{Caminho: pasta, Gravar: true}, 200, "")
	for range 2 { // sair e voltar de novo também dá certo
		b.pede("esquecer", pedidoProjeto{WS: v.WS}, 200, "")
		regOk(b.n.global.db.Exec("INSERT OR IGNORE INTO workspace VALUES ('outro', 'D:\\loja', 'loja', 'loja', 'c', '2026-01-01T10:00:00Z')"))(t)
		if x := b.pede("abrir", pedidoProjeto{Caminho: pasta, Gravar: true}, 200, ""); x.WS != v.WS {
			t.Fatalf("%+v", x)
		}
		if s := b.reg(v.WS).Slug; s != "loja-2-dev" {
			t.Fatal(s)
		}
	}
}

// O que não foi escrito para o dono fica no log, e a Home recebe uma frase.
func TestHomeNaoRecebeErroTecnico(t *testing.T) {
	casa, estragada := t.TempDir(), pastaNova(t, "estragada")
	w := projetoParado(t, casa, estragada, "")
	escreverArq(t, (&Nucleo{Canal: "dev"}).bancoDe(estragada), strings.Repeat("isto não é um banco ", 100))
	b := novaBancada(t, casa, t.TempDir(), nil)
	if p := b.lista()[estragada]; p.Contas != nil || !strings.HasPrefix(p.Erro, "Não consegui ler o histórico") {
		t.Errorf("%+v", p)
	}
	b.pede("abrir", pedidoProjeto{WS: w.ID}, 400, "O compasso não conseguiu fazer isso agora.")
	presa := pastaNova(t, "presa") // uma pasta no lugar do arquivo: não dá para gravar
	if err := os.Mkdir(filepath.Join(presa, ".mcp.json"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, corpo := b.post("/api/projeto/abrir", pedidoProjeto{Caminho: presa, Gravar: true}); !strings.Contains(corpo, "ou escolha outra.\"") {
		t.Error(corpo)
	}
	// o segundo de dois pedidos iguais, que já tinha achado o projeto na lista
	v := b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
	e := b.reg(v.WS)
	e.transicao.Lock()
	respostas := make(chan string, 2)
	for range 2 {
		go func() { _, corpo := b.post("/api/projeto/esquecer", pedidoProjeto{WS: v.WS}); respostas <- corpo }()
	}
	e.transicao.Unlock()
	for range 2 {
		if r := <-respostas; strings.Contains(r, "sql") {
			t.Error(r)
		}
	}
}
