package main

// As rotas de projetos da Home, com o servidor de verdade, pastas temporárias e agentes de mentira vivos.

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// ---------- ajudas ----------

func (b *bancada) pega(rota string, v any) (int, string) {
	b.t.Helper()
	r, err := http.Get(b.srv.URL + rota)
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	var cru json.RawMessage
	if err := json.NewDecoder(r.Body).Decode(&cru); err != nil {
		b.t.Fatal(err)
	}
	if r.StatusCode == 200 {
		if err := json.Unmarshal(cru, v); err != nil {
			b.t.Fatal(err)
		}
	}
	return r.StatusCode, string(cru)
}

// lista: os projetos por caminho.
func (b *bancada) lista() map[string]projetoJSON {
	b.t.Helper()
	var v struct{ Itens []projetoJSON }
	if cod, corpo := b.pega("/api/projetos", &v); cod != 200 {
		b.t.Fatal(cod, corpo)
	}
	m := map[string]projetoJSON{}
	for _, p := range v.Itens {
		m[p.Caminho] = p
	}
	return m
}

func (b *bancada) confere(pasta string) pastaConferida {
	b.t.Helper()
	var c pastaConferida
	if cod, corpo := b.pega("/api/projeto?caminho="+url.QueryEscape(pasta), &c); cod != 200 {
		b.t.Fatal(cod, corpo)
	}
	return c
}

// pede um dos POST de projeto e confere o código e um pedaço da resposta.
func (b *bancada) pede(acao string, p pedidoProjeto, cod int, contem string) projetoAberto {
	b.t.Helper()
	c, corpo := b.post("/api/projeto/"+acao, p)
	if c != cod || !strings.Contains(corpo, contem) || strings.Contains(corpo, "transição") {
		b.t.Fatalf("%s %+v: %d %s; quero %d com %q", acao, p, c, corpo, cod, contem)
	}
	var v projetoAberto
	if err := json.Unmarshal([]byte(corpo), &v); cod == 200 && err != nil {
		b.t.Fatal(err)
	}
	return v
}

// orqEm abre no app o orquestrador de outro projeto. lugar: os ids se repetem entre os projetos, e o processo é guardado por ele.
func (b *bancada) orqEm(projeto string, lugar int64) (r respostaOrq, pid int) {
	b.t.Helper()
	cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: projeto, Terminal: "app"})
	if err := json.Unmarshal([]byte(corpo), &r); cod != 200 || err != nil {
		b.t.Fatal(cod, corpo)
	}
	pid = b.processo(lugar)
	if cod, corpo := b.ola(r.WS, r.Agente, pid); cod != 200 {
		b.t.Fatal(cod, corpo)
	}
	return r, pid
}

func pastaNova(t *testing.T, partes ...string) string {
	t.Helper()
	p := filepath.Join(append([]string{t.TempDir()}, partes...)...)
	if err := os.MkdirAll(p, 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

// retrato: tudo o que há numa pasta, com a hora e o conteúdo.
func retrato(t *testing.T, pasta string) map[string]string {
	t.Helper()
	m := map[string]string{}
	if err := filepath.WalkDir(pasta, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		i, err := os.Stat(p) // o Info da listagem traz a hora atrasada
		if err != nil {
			return err
		}
		m[p] = fmt.Sprint(i.ModTime().UnixNano())
		if !d.IsDir() {
			x, err := os.ReadFile(p)
			m[p] += "|" + string(x)
			return err
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return m
}

const (
	dadosPergunta = `INSERT INTO missao (id, num, nome, estado, criada_em) VALUES (1, 1, 'Uma', 'ativa', '2026-01-02T10:00:00-03:00'), (2, 2, 'Guardada', 'arquivada', '2026-01-02T10:00:00-03:00');
		INSERT INTO pergunta (missao_id, num, texto, criada_em) VALUES (1, 1, 'Qual cor?', 'p'), (2, 1, 'De missão arquivada', 'p');
		INSERT INTO pergunta (missao_id, num, texto, criada_em, respondida_em, por) VALUES (1, 2, 'Já respondida', 'p', 'r', 'dono');`
	// a task 1 travou; a 2 também, mas o ajudante foi fechado de propósito
	dadosTravado = `INSERT INTO agente (id, missao_id, papel, num, sessao_nome, terminal, estado, criado_em) VALUES (1, 1, 'orquestrador', 1, 'o', 'app', 'encerrado', 'c');
		INSERT INTO task (id, num, codigo, missao_id, pedido, estado, criada_em, atualizada_em) VALUES (1, 1, '001-a', 1, 'a', 'blocked', 't', 't'), (2, 2, '002-b', 1, 'b', 'blocked', 't', 't');
		INSERT INTO agente (id, missao_id, papel, num, task_id, sessao_nome, terminal, estado, criado_em, fechar_em) VALUES
			(2, 1, 'ajudante', 1, 1, 'a1', 'app', 'encerrado', 'c', NULL), (3, 1, 'ajudante', 2, 2, 'a2', 'app', 'encerrado', 'c', 'f');`
)

// projetoParado: um projeto da lista que ninguém abre há 90 dias, e que o servidor não carrega ao subir.
func projetoParado(t *testing.T, casa, pasta, dados string) RegWorkspace {
	t.Helper()
	n := &Nucleo{Canal: "dev"}
	g := regOk(abrirRegistroGlobal(n.bancoDe(casa)))(t)
	defer g.Fechar()
	r := regOk(abrirRegistro(n.bancoDe(pasta)))(t)
	defer r.Fechar()
	w := regOk(g.AbrirWorkspace(pasta, r))(t)
	regOk(r.db.Exec(dados))(t)
	regOk(g.db.Exec("UPDATE workspace SET usado_em = ? WHERE id = ?", time.Now().AddDate(0, 0, -90).Format(time.RFC3339), w.ID))(t)
	return w
}

// ---------- listar ----------

func TestListarProjetosNaoMudaNada(t *testing.T) {
	casa, raiz := t.TempDir(), pastaNova(t, "João & cia #1 100%")
	lixo := pastaNova(t, "temporários")
	t.Setenv("TMP", lixo)
	t.Setenv("TEMP", lixo)
	em := func(nome string) string {
		p := filepath.Join(raiz, nome)
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
		return p
	}
	parado, caiu, antigo, sumiu, vazio := em("parado"), em("caiu"), em("antigo"), em("sumiu"), em("vazio")
	projetoParado(t, casa, parado, dadosPergunta+dadosTravado)
	projetoParado(t, casa, antigo, "PRAGMA user_version = 2")
	projetoParado(t, casa, sumiu, "")
	projetoParado(t, casa, vazio, "")
	for _, p := range []string{sumiu, filepath.Join(vazio, ".compasso")} {
		if err := os.RemoveAll(p); err != nil {
			t.Fatal(err)
		}
	}
	// o servidor que caiu deixa no -wal o que ainda não passou para o banco
	projetoParado(t, casa, caiu, "")
	banco := filepath.Join(caiu, ".compasso", "dev", "compasso.db")
	outro := filepath.Join(t.TempDir(), "compasso.db")
	if err := copiarArquivo(banco, outro); err != nil {
		t.Fatal(err)
	}
	r := regOk(abrirRegistro(outro))(t)
	regOk(r.db.Exec(dadosPergunta))(t)
	if err := os.Remove(banco); err != nil {
		t.Fatal(err)
	}
	for _, fim := range []string{"", "-wal"} {
		if err := copiarArquivo(outro+fim, banco+fim); err != nil {
			t.Fatal(err)
		}
	}
	r.Fechar()

	b := novaBancada(t, casa, em("aberto"), nil)
	b.orqEm(b.projeto, 1)
	discos, global, reg := retrato(t, raiz), regConteudo(t, b.n.global.db), b.reg(b.lista()[b.projeto].WS).reg
	dentro := regConteudo(t, reg.db)

	var l map[string]projetoJSON
	for range 3 {
		l = b.lista()
	}
	for pasta, quer := range map[string]projetoJSON{
		b.projeto: {Existe: true, Aberto: true, Contas: &contasProjeto{Vivos: 1, Trabalham: 1}},
		parado:    {Existe: true, Contas: &contasProjeto{Precisam: 2}},
		caiu:      {Existe: true, Contas: &contasProjeto{Precisam: 1}},
		vazio:     {Existe: true, Contas: &contasProjeto{}},
		sumiu:     {Motivo: "sumiu"},
		antigo:    {Existe: true, Erro: l[antigo].Erro},
	} {
		p := l[pasta]
		if p.WS == "" || p.UsadoEm == "" || p.Nome != filepath.Base(pasta) {
			t.Errorf("%s: %+v", pasta, p)
		}
		p.WS, p.Nome, p.Caminho, p.UsadoEm = "", "", "", ""
		if !reflect.DeepEqual(p, quer) {
			t.Errorf("%s: %+v %+v, quero %+v %+v", pasta, p, p.Contas, quer, quer.Contas)
		}
	}
	if !strings.Contains(l[antigo].Erro, "outra versão do compasso") {
		t.Errorf("formato antigo: %q", l[antigo].Erro)
	}
	for _, p := range []string{parado, caiu, antigo} {
		b.confere(p)
	}
	depois := retrato(t, raiz)
	for p := range depois {
		if depois[p] != discos[p] {
			t.Errorf("listar mexeu em %s", p)
		}
	}
	if len(depois) != len(discos) {
		t.Errorf("listar mexeu no disco: antes %d itens, depois %d", len(discos), len(depois))
	}
	if !reflect.DeepEqual(global, regConteudo(t, b.n.global.db)) || !reflect.DeepEqual(dentro, regConteudo(t, reg.db)) {
		t.Error("listar mudou o banco")
	}
	if sobra, _ := os.ReadDir(lixo); len(sobra) != 0 {
		t.Error("ficou cópia na pasta temporária:", sobra)
	}
	if b.lista()[parado].Aberto {
		t.Error("listar abriu o projeto parado")
	}
}

// A pasta de rede que não responde não segura as outras, nem é tentada de novo enquanto está presa: a lista desiste na
// hora, e o pedido do dono espera a mesma resposta.
func TestPastaPresaNaoSeguraALista(t *testing.T) {
	casa, presa, boa := t.TempDir(), t.TempDir(), t.TempDir()
	projetoParado(t, casa, presa, "")
	projetoParado(t, casa, boa, dadosPergunta)
	rel, solta, tentativas := &relogioFake{}, make(chan struct{}), make(chan bool, 10)
	b := novaBancada(t, casa, t.TempDir(), func(n *Nucleo) {
		n.Depois = rel.depois
		n.VerPasta = func(p string) string {
			if p == presa {
				tentativas <- true
				<-solta
			}
			return ""
		}
	})
	prazo := func(d time.Duration) bool { return d == b.n.PrazoPasta }
	lida := make(chan map[string]projetoJSON)
	go func() { lida <- b.lista() }()
	<-tentativas
	ate(t, "a pasta boa responder", func() bool { return rel.vivos(prazo) == 1 })
	rel.soltar(prazo)
	for range 2 { // a segunda volta sem esperar prazo nenhum
		l := <-lida
		if p := l[presa]; p.Existe || p.Motivo != "fora_do_ar" || p.Contas != nil {
			t.Fatalf("presa: %+v", p)
		}
		if p := l[boa]; !p.Existe || p.Contas == nil || p.Contas.Precisam != 1 {
			t.Fatalf("boa: %+v", p)
		}
		go func() { lida <- b.lista() }()
	}
	<-lida
	if len(tentativas) != 0 {
		t.Fatal("tentou de novo a pasta presa")
	}
	dono := func(d time.Duration) bool { return d == b.n.PrazoDono }
	conferida := make(chan pastaConferida)
	go func() { conferida <- b.confere(presa) }()
	rel.armou(t, b.n.PrazoDono)
	rel.soltar(dono)
	if c := <-conferida; c.Recusa != fraseDaPasta(pastaForaDoAr) || c.Motivo != "fora_do_ar" {
		t.Fatalf("nunca respondeu: %+v", c)
	}
	if len(tentativas) != 0 {
		t.Fatal("o pedido do dono tentou de novo a pasta presa")
	}
	go func() { conferida <- b.confere(presa) }()
	rel.armou(t, b.n.PrazoDono) // ainda presa: este espera, e a resposta chega dentro do prazo dele
	close(solta)
	if c := <-conferida; c.Recusa != "" || !c.Existe {
		t.Fatalf("respondeu no prazo do dono: %+v", c)
	}
}

// Quem demora mais que o prazo da lista, e menos que o do dono, abre.
func TestPastaLentaAbre(t *testing.T) {
	casa, lenta := t.TempDir(), t.TempDir()
	w := projetoParado(t, casa, lenta, "")
	rel, solta, chegou := &relogioFake{}, make(chan struct{}), make(chan bool, 10)
	var devagar atomic.Bool
	b := novaBancada(t, casa, t.TempDir(), func(n *Nucleo) {
		n.Depois = rel.depois
		n.VerPasta = func(p string) string {
			if p == lenta && devagar.Load() {
				chegou <- true
				<-solta
			}
			return ""
		}
	})
	devagar.Store(true)
	aberto := make(chan int)
	go func() {
		cod, _ := b.post("/api/projeto/abrir", pedidoProjeto{WS: w.ID})
		aberto <- cod
	}()
	<-chegou
	rel.soltar(func(d time.Duration) bool { return d == b.n.PrazoPasta }) // passou o prazo da lista: o dono continua
	if n := rel.vivos(func(d time.Duration) bool { return d == b.n.PrazoDono }); n != 1 {
		t.Fatal("prazos do dono armados:", n)
	}
	devagar.Store(false)
	close(solta)
	if cod := <-aberto; cod != 200 {
		t.Fatal("não abriu:", cod)
	}
}

func TestMotivoDaPasta(t *testing.T) {
	boa, arq := t.TempDir(), filepath.Join(t.TempDir(), "arquivo")
	escreverArq(t, arq, "x")
	livre := ""
	for l := 'Z'; l >= 'D' && livre == ""; l-- {
		if raiz, _ := windows.UTF16PtrFromString(string(l) + `:\`); windows.GetDriveType(raiz) == windows.DRIVE_NO_ROOT_DIR {
			livre = string(l) + `:\pasta`
		}
	}
	negada := t.TempDir()
	eu := regOk(windows.GetCurrentProcessToken().GetTokenUser())(t).User.Sid.String()
	if out, err := exec.Command("icacls", negada, "/deny", "*"+eu+":(RX)").CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	t.Cleanup(func() { _ = exec.Command("icacls", negada, "/remove:d", "*"+eu).Run() })
	for pasta, quer := range map[string]string{boa: "", arq: pastaSumiu, filepath.Join(boa, "não há"): pastaSumiu, negada: pastaSemAcesso, livre: pastaForaDoAr} {
		if pasta == "" { // todas as letras em uso
			continue
		}
		if got := motivoDaPasta(pasta); got != quer {
			t.Errorf("%s: %q, quero %q", pasta, got, quer)
		}
	}
}

// Do agente vivo, só o servidor sabe se ele trabalha, espera o dono ou está à toa.
func TestContasDeQuemEstaVivo(t *testing.T) {
	c := novaCenaDialogo(t)
	quer := func(quando string, v contasProjeto) {
		t.Helper()
		if p := c.lista()[c.projeto]; p.Contas == nil || *p.Contas != v {
			t.Fatalf("%s: %+v, quero %+v", quando, p.Contas, v)
		}
	}
	c.sinal("UserPromptSubmit", map[string]any{"prompt": "oi"})
	quer("no turno", contasProjeto{Vivos: 1, Trabalham: 1})
	c.sinal("PermissionRequest", map[string]any{"tool_name": "Bash", "tool_input": map[string]any{"command": "dir"}})
	quer("com um diálogo", contasProjeto{Vivos: 1, Precisam: 1})
	c.sinal("Stop", nil)
	quer("parado", contasProjeto{Vivos: 1, Parados: 1})
}

// ---------- fechar ----------

func TestFecharUmProjetoNaoTocaNoOutro(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	evento := b.app()
	r1, orq := b.orq(pedidoOrq{Terminal: "app"})
	b.sessao(r1.WS, r1.Agente, "s-1", "startup")
	id := b.delegar(orq, "Contar")
	ev := evento("abrir")
	if cod, corpo := b.ola(ev.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 {
		t.Fatal(corpo)
	}
	outro := t.TempDir()
	r2, pid2 := b.orqEm(outro, 1000)
	antes := regConteudo(t, b.reg(r2.WS).reg.db)
	pids := []int{b.reg1(r1.WS, r1.Agente).PID, b.reg1(r1.WS, ev.Agente).PID}

	b.pede("esquecer", pedidoProjeto{WS: r1.WS}, 409, "ainda tem agente aberto")
	b.pede("fechar", pedidoProjeto{WS: r1.WS}, 200, `"encerrados":2`)
	if a := b.ate(r1.WS, id, "encerrado"); a.MotivoFim != "app" || a.FecharEm != "" { // sem o fechar_em, a tela oferece retomar
		t.Fatalf("%+v", a)
	}
	if s, err := b.reg(r1.WS).reg.UltimaSessao(r1.Agente); err != nil || s.Copia == "" {
		t.Fatalf("voltou sem copiar a conversa: %+v %v", s, err)
	}
	ate(t, "os processos do projeto fechado acabarem", func() bool { return inicioProc(pids[0]) == 0 && inicioProc(pids[1]) == 0 })
	if a := b.reg1(r2.WS, r2.Agente); a.Estado != "vivo" || a.PID != pid2 || inicioProc(pid2) == 0 {
		t.Fatalf("o outro projeto foi mexido: %+v", a)
	}
	if !reflect.DeepEqual(antes, regConteudo(t, b.reg(r2.WS).reg.db)) {
		t.Fatal("o banco do outro projeto mudou")
	}
	if l := b.lista(); l[b.projeto].Contas.Vivos != 0 || l[outro].Contas.Vivos != 1 {
		t.Fatalf("%+v", l)
	}
	b.pede("fechar", pedidoProjeto{WS: r1.WS}, 200, `"encerrados":0`)
	b.pede("fechar", pedidoProjeto{WS: "nao-ha"}, 409, "não está mais na lista")
	if cod, corpo := b.post("/api/projeto/fechar", nil); cod != 400 { // sem dizer qual, nunca é "todos"
		t.Fatal(cod, corpo)
	}

	// a rota de sair do app segue encerrando o resto
	if cod, corpo := b.post("/interno/encerrar", nil); cod != 200 || !strings.Contains(corpo, `"encerrados":1`) {
		t.Fatal(cod, corpo)
	}
}

func (b *bancada) reg1(ws string, agente int64) RegAgente {
	b.t.Helper()
	return regOk(b.reg(ws).reg.Agente(agente))(b.t)
}

// O agente do Windows Terminal não é do app: fechar a aba não o encerra, e com ele de pé o projeto não sai da lista.
func TestFecharNaoEncerraOTerminalDeFora(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orq(pedidoOrq{})
	b.pede("fechar", pedidoProjeto{WS: r.WS}, 200, `"encerrados":0`)
	if a := b.reg1(r.WS, r.Agente); a.Estado != "vivo" {
		t.Fatalf("%+v", a)
	}
	b.pede("esquecer", pedidoProjeto{WS: r.WS}, 409, "ainda tem agente aberto")
}

// ---------- conferir e abrir ----------

func TestAbrirPastaNova(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	pasta := pastaNova(t, "João da Silva", "loja #2 100%")
	escreverArq(t, filepath.Join(pasta, ".mcp.json"), `{"mcpServers":{"da-equipe":{"command":"x","args":["é"]}},"outro":1}`)
	antes := retrato(t, pasta)
	quer := []gravaJSON{{".mcp.json", "acrescenta"}, {`.claude\settings.local.json`, "cria"}, {`.compasso\`, "cria"}}
	c := b.confere(pasta)
	if c.WS != "" || !c.Existe || c.Recusa != "" || c.Instalado || c.Nome != "loja #2 100%" || !slices.Equal(c.Grava, quer) {
		t.Fatalf("%+v", c)
	}
	b.pede("abrir", pedidoProjeto{Caminho: pasta}, 409, "Confira o que ele vai gravar")
	if !reflect.DeepEqual(antes, retrato(t, pasta)) || len(b.lista()) != 0 {
		t.Fatal("gravou sem o ok")
	}

	v := b.pede("abrir", pedidoProjeto{Caminho: pasta + `\`, Gravar: true}, 200, "")
	if v.WS == "" || v.Caminho != pasta || v.Missao != "" || v.Retomar {
		t.Fatalf("%+v", v)
	}
	var mcp struct {
		MCPServers map[string]map[string]any
		Outro      int
	}
	if err := lerJSON(filepath.Join(pasta, ".mcp.json"), &mcp); err != nil || mcp.Outro != 1 || mcp.MCPServers["da-equipe"]["command"] != "x" || mcp.MCPServers["compasso-dev"] == nil {
		t.Fatalf("%+v %v", mcp, err)
	}
	var u config
	if err := lerJSON(filepath.Join(b.n.dados(b.n.Casa), arqLancador), &u); err != nil || u.Ultimo != pasta {
		t.Fatalf("%+v %v", u, err)
	}
	if c := b.confere(pasta); c.WS != v.WS || !c.Instalado || len(c.Grava) != 0 {
		t.Fatalf("%+v", c)
	}

	// de novo, pela lista: nada é regravado, o uso é renovado e vem a missão mais recente
	gravados := func() map[string]string {
		m := retrato(t, pasta)
		for p := range m {
			if p == pasta || strings.Contains(p, ".compasso") {
				delete(m, p)
			}
		}
		return m
	}
	arquivos := gravados()
	e := b.reg(v.WS)
	for _, nome := range []string{"Primeira", "Segunda"} {
		regOk(e.reg.CriarMissao(nome, ""))(t)
	}
	regOk(e.reg.db.Exec("UPDATE missao SET criada_em = '2020-01-01T00:00:00Z' WHERE num = 2"))(t)
	regOk(b.n.global.db.Exec("UPDATE workspace SET usado_em = '2020-01-01T00:00:00Z'"))(t)
	if v := b.pede("abrir", pedidoProjeto{WS: v.WS}, 200, ""); v.Missao != "M1" || !v.Retomar {
		t.Fatalf("%+v", v)
	}
	if strings.HasPrefix(b.lista()[pasta].UsadoEm, "2020") {
		t.Error("abrir não renovou o último uso")
	}
	if !reflect.DeepEqual(arquivos, gravados()) {
		t.Error("abrir de novo regravou os arquivos do projeto")
	}
	if cod, corpo := b.mudar(`{"projeto_retomar":false}`); cod != 200 {
		t.Fatal(corpo)
	}
	if v := b.pede("abrir", pedidoProjeto{WS: v.WS}, 200, ""); v.Missao != "M1" || v.Retomar {
		t.Fatalf("com a opção desligada: %+v", v)
	}
}

func TestPastaDoUsuarioNaoViraProjeto(t *testing.T) {
	casa, _, _ := perfilFalso(t)
	if err := os.MkdirAll(casa, 0o755); err != nil {
		t.Fatal(err)
	}
	b := novaBancada(t, casa, t.TempDir(), nil)
	const frase = "a sua pasta de usuário"
	for _, p := range []string{casa, strings.ToUpper(casa) + `\`} {
		if c := b.confere(p); !strings.Contains(c.Recusa, frase) || len(c.Grava) != 0 {
			t.Fatalf("%+v", c)
		}
		b.pede("abrir", pedidoProjeto{Caminho: p, Gravar: true}, 409, frase)
	}
	if cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: casa}); cod != 400 || !strings.Contains(corpo, frase) {
		t.Fatal(cod, corpo)
	}
	if err := prepararProjeto(`C:\n.exe`, portaLivre(t), casa); err == nil || !strings.Contains(err.Error(), frase) {
		t.Fatal(err)
	}
	if migExiste(filepath.Join(casa, ".mcp.json")) || len(b.lista()) != 0 {
		t.Fatal("gravou na pasta do usuário")
	}
	if cod, _ := b.pega("/api/projeto?caminho=relativo", nil); cod != 400 {
		t.Fatal("caminho relativo:", cod)
	}
	if c := b.confere(filepath.Join(casa, "não há")); c.Existe || c.Motivo != "sumiu" || c.Recusa == "" {
		t.Fatalf("%+v", c)
	}
}

// ---------- procurar e esquecer ----------

func TestProjetoQueMudouDeLugar(t *testing.T) {
	casa, raiz := t.TempDir(), t.TempDir()
	velha, nova, copia := filepath.Join(raiz, "loja"), filepath.Join(raiz, "Lojas do João", "loja"), filepath.Join(raiz, "copia")
	outra, semNada, deFora := filepath.Join(raiz, "outra"), filepath.Join(raiz, "sem nada"), filepath.Join(raiz, "de fora")
	loja := projetoParado(t, casa, velha, dadosPergunta)
	projetoParado(t, casa, outra, "")
	projetoParado(t, t.TempDir(), deFora, "") // da lista de outro computador
	for _, p := range []string{semNada, filepath.Dir(nova)} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.CopyFS(copia, os.DirFS(velha)); err != nil {
		t.Fatal(err)
	}
	b := novaBancada(t, casa, t.TempDir(), nil)
	procurar := func(pasta string, cod int, contem string) {
		t.Helper()
		b.pede("procurar", pedidoProjeto{WS: loja.ID, Caminho: pasta}, cod, contem)
	}
	procurar(copia, 409, "essa pasta é uma cópia")
	if c := b.confere(copia); c.WS != "" {
		t.Fatalf("a cópia é um projeto novo: %+v", c)
	}
	if err := os.Rename(velha, nova); err != nil {
		t.Fatal(err)
	}
	procurar(outra, 409, "Essa pasta é de outro projeto, outra. Escolha a de loja.")
	procurar(deFora, 409, "Essa pasta é de outro projeto. Escolha a de loja.")
	procurar(semNada, 409, "não tem o histórico de loja")
	procurar(casa, 409, "a sua pasta de usuário")
	if p := b.lista()[velha]; p.Existe || p.Motivo != "sumiu" {
		t.Fatalf("recusado, continua como estava: %+v", p)
	}
	if c := b.confere(nova); c.WS != loja.ID || c.Era != velha {
		t.Fatalf("%+v", c)
	}
	procurar(nova, 200, "")
	procurar(nova, 200, "") // o segundo clique
	p := b.lista()[nova]
	if p.WS != loja.ID || !p.Existe || p.Contas == nil || p.Contas.Precisam != 1 || b.lista()[velha].WS != "" {
		t.Fatalf("%+v", p)
	}
	if v := b.pede("abrir", pedidoProjeto{WS: loja.ID}, 200, ""); v.Missao != "M1" || v.Caminho != nova {
		t.Fatalf("%+v", v)
	}
	if !instalado(nova, b.n.Porta) {
		t.Fatal("o .mcp.json ficou com a pasta antiga")
	}
}

// Carregado no caminho antigo (a unidade de rede que trocou de letra), o servidor passa a usar o banco do lugar novo.
func TestMudarDePastaComOProjetoCarregado(t *testing.T) {
	fora := ""
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) {
		n.VerPasta = func(p string) string {
			if p == fora {
				return pastaForaDoAr
			}
			return motivoDaPasta(p)
		}
	})
	r, _ := b.orqEm(b.projeto, 1)
	b.pede("fechar", pedidoProjeto{WS: r.WS}, 200, "")
	b.pede("abrir", pedidoProjeto{WS: r.WS}, 200, "") // com a aba aberta e ninguém de pé, ele fica carregado
	nova := filepath.Join(t.TempDir(), "nova")
	regOk(b.reg(r.WS).reg.db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"))(t)
	if err := os.CopyFS(nova, os.DirFS(b.projeto)); err != nil {
		t.Fatal(err)
	}
	b.n.trava.Lock()
	fora = b.projeto
	b.n.trava.Unlock()
	// Abrir pasta no lugar novo dá na mesma que Procurar
	if v := b.pede("abrir", pedidoProjeto{Caminho: nova}, 200, ""); v.WS != r.WS || v.Caminho != nova || v.Missao != "M1" {
		t.Fatalf("%+v", v)
	}
	if e := b.reg(r.WS); e.Caminho != nova || len(b.lista()) != 1 {
		t.Fatalf("%s %+v", e.Caminho, b.lista())
	}
	if err := os.RemoveAll(filepath.Join(b.projeto, ".compasso")); err != nil {
		t.Fatal("o servidor não soltou o banco antigo:", err)
	}
}

func TestEsquecerProjeto(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, _ := b.orqEm(b.projeto, 1)
	b.pede("esquecer", pedidoProjeto{WS: r.WS}, 409, "ainda tem agente aberto")
	if len(b.lista()) != 1 {
		t.Fatal("saiu da lista com agente vivo")
	}
	b.pede("fechar", pedidoProjeto{WS: r.WS}, 200, `"encerrados":1`)
	b.pede("esquecer", pedidoProjeto{WS: r.WS}, 200, r.WS)
	if len(b.lista()) != 0 {
		t.Fatal("continua na lista")
	}
	b.pede("esquecer", pedidoProjeto{WS: r.WS}, 409, "não está mais na lista")
	if !migExiste(b.n.bancoDe(b.projeto)) {
		t.Fatal("apagou o histórico")
	}
	c := b.confere(b.projeto)
	if c.WS != "" { // fora da lista: volta como pasta nova, com o ok de sempre
		t.Fatalf("%+v", c)
	}
	v := b.pede("abrir", pedidoProjeto{Caminho: b.projeto, Gravar: true}, 200, "")
	if v.WS != r.WS || v.Missao != "M1" {
		t.Fatalf("voltou sem o histórico: %+v", v)
	}
	if a := b.reg1(v.WS, r.Agente); a.Estado != "encerrado" {
		t.Fatalf("%+v", a)
	}

	// a pasta que sumiu também sai
	sumiu := filepath.Join(t.TempDir(), "sumiu")
	if err := os.MkdirAll(sumiu, 0o755); err != nil {
		t.Fatal(err)
	}
	b.parar()
	w := projetoParado(t, b.n.Casa, sumiu, "")
	if err := os.RemoveAll(sumiu); err != nil {
		t.Fatal(err)
	}
	b2 := novaBancada(t, b.n.Casa, b.projeto, nil)
	b2.pede("abrir", pedidoProjeto{WS: w.ID}, 409, "Essa pasta não existe mais.")
	b2.pede("esquecer", pedidoProjeto{WS: w.ID}, 200, w.ID)
	if l := b2.lista(); len(l) != 1 || l[b.projeto].WS != r.WS {
		t.Fatalf("%+v", l)
	}
}

// Um projeto usado há pouco, numa pasta de rede fora do ar, não segura a subida; quando ela volta, ele entra sozinho.
func TestPastaForaDoArNaoSeguraASubida(t *testing.T) {
	for _, caso := range []string{"presa", "responde que não"} {
		t.Run(caso, func(t *testing.T) {
			casa, rede, boa := t.TempDir(), t.TempDir(), t.TempDir()
			ids := map[string]string{}
			for _, p := range []string{rede, boa} {
				ids[p] = projetoParado(t, casa, p, "").ID
			}
			g := regOk(abrirRegistroGlobal((&Nucleo{Canal: "dev"}).bancoDe(casa)))(t)
			regOk(g.db.Exec("UPDATE workspace SET usado_em = ?", agora()))(t)
			g.Fechar()

			rel, solta, boaVista := &relogioFake{}, make(chan struct{}), make(chan struct{})
			var fora atomic.Bool
			fora.Store(true)
			b := novaBancada(t, casa, t.TempDir(), func(n *Nucleo) {
				n.Depois = rel.depois
				prazo := func(d time.Duration) bool { return d == n.PrazoPasta }
				n.VerPasta = func(p string) string {
					if p == boa {
						close(boaVista)
					}
					if p != rede || !fora.Load() {
						return ""
					}
					if caso == "presa" { // o prazo vence só para ela: a boa já respondeu
						go func() {
							<-boaVista
							for rel.vivos(prazo) != 1 {
								time.Sleep(time.Millisecond)
							}
							rel.soltar(prazo)
						}()
						<-solta
					}
					return pastaForaDoAr
				}
			})
			if b.n.aberto(ids[rede]) != nil || b.n.aberto(ids[boa]) == nil {
				t.Fatal("ao subir: a de rede entrou, ou a boa ficou de fora")
			}
			tentar := func() { rel.vencer(b.n, func(d time.Duration) bool { return d == olharPastaCada }) }
			tentar()
			if b.n.aberto(ids[rede]) != nil {
				t.Fatal("entrou com a pasta fora do ar")
			}
			fora.Store(false)
			close(solta)
			ate(t, "o projeto entrar", func() bool { tentar(); return b.n.aberto(ids[rede]) != nil })
		})
	}
}

// Tirado da lista enquanto a pasta não respondia, o projeto não volta com ela.
func TestPastaQueVoltaForaDaLista(t *testing.T) {
	casa, rede := t.TempDir(), t.TempDir()
	w := projetoParado(t, casa, rede, "")
	b := novaBancada(t, casa, t.TempDir(), nil)
	if err := b.n.global.EsquecerWorkspace(w.ID); err != nil {
		t.Fatal(err)
	}
	b.n.readotarProjeto(w, true)
	if b.n.aberto(w.ID) != nil {
		t.Fatal("voltou")
	}
}

// Com o missao.md ou o log de um projeto presos, os dos outros seguem.
func TestProjetoPresoNaoSeguraOsOutros(t *testing.T) {
	n, preso := plBanco(t)
	_, outro := plBanco(t)
	tx := regOk(preso.e.reg.db.Begin())(t) // a conexão é uma só: quem ler o banco espera
	fim := make(chan struct{})
	go func() { defer close(fim); n.atualizarMissao(preso.e, preso.m.ID) }()
	t.Cleanup(func() { _ = tx.Rollback(); <-fim })
	ate(t, "o preso pegar a trava", func() bool {
		if preso.e.missaoMD.TryLock() {
			preso.e.missaoMD.Unlock()
			return false
		}
		return true
	})
	n.evento(preso.e.Caminho, map[string]any{"ev": "teste"})
	travasLog.Range(func(_, trava any) bool { // o log de todos os que já gravaram fica preso
		trava.(*sync.Mutex).Lock()
		t.Cleanup(trava.(*sync.Mutex).Unlock)
		return true
	})
	segue := make(chan struct{})
	go func() {
		defer close(segue)
		n.atualizarMissao(outro.e, outro.m.ID)
		n.evento(outro.e.Caminho, map[string]any{"ev": "teste"})
	}()
	select {
	case <-segue:
	case <-time.After(10 * time.Second):
		t.Fatal("o outro projeto ficou preso")
	}
	if !existe(filepath.Join(outro.e.dirMissao(outro.m), "missao.md")) {
		t.Fatal("sem missao.md")
	}
}
