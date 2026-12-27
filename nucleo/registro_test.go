package main

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var regNovoTeste = RegNovoAgente{Slug: "proj", Terminal: "wt", CLI: "claude", Modelo: "opus", Effort: "high"}

// regOk falha o teste no erro: regOk(r.CriarMissao(...))(t).
func regOk[T any](v T, err error) func(*testing.T) T {
	return func(t *testing.T) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
}

func regTeste(t *testing.T) (*Registro, RegMissao, RegAgente) {
	t.Helper()
	r := regOk(abrirRegistro(filepath.Join(t.TempDir(), "dev", "compasso.db")))(t)
	t.Cleanup(func() { r.Fechar() })
	m := regOk(r.CriarMissao("Limpeza", ""))(t)
	o := regOk(r.CriarOrquestrador(m.ID, regNovoTeste))(t)
	return r, m, o
}

// CriarOrquestrador nasce "abrindo"; só há um vivo por missão, e os anteriores ficam no histórico.
func (r *Registro) CriarOrquestrador(missaoID int64, n RegNovoAgente) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		a, err = regNovo(tx, missaoID, 0, 0, "orquestrador", n)
		return err
	})
	return a, err
}

func regAjudante(t *testing.T, r *Registro, o RegAgente) (RegTask, RegAgente) {
	t.Helper()
	tk := regOk(r.CriarTask(o.MissaoID, o.ID, "desenhar a arquitetura"))(t)
	a := regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t)
	return tk, a
}

func regQuer(t *testing.T, r *Registro, taskID int64, estado string) {
	t.Helper()
	if tk := regOk(r.Task(taskID))(t); tk.Estado != estado {
		t.Fatalf("task %s: estado %s, quero %s", tk.Codigo, tk.Estado, estado)
	}
}

func regInvalida(t *testing.T, err error) {
	t.Helper()
	if !errors.Is(err, ErrRegTransicao) {
		t.Fatalf("quero ErrRegTransicao, veio %v", err)
	}
}

func TestRegistroUmVivo(t *testing.T) {
	r, m, o := regTeste(t)
	if _, err := r.CriarOrquestrador(m.ID, regNovoTeste); err == nil || !strings.Contains(err.Error(), "já tem O1 vivo") {
		t.Fatalf("2º orquestrador: %v", err)
	}
	tk, a := regAjudante(t, r, o)
	if _, err := r.Delegar(tk.ID, o.ID, regNovoTeste); err == nil || !strings.Contains(err.Error(), "já tem A1 vivo") {
		t.Fatalf("2º ajudante: %v", err)
	}
	// o índice vale mesmo por fora das funções
	if _, err := r.db.Exec("INSERT INTO agente (missao_id,papel,num,task_id,sessao_nome,terminal,estado,criado_em) VALUES (?,'ajudante',9,?,'x','wt','vivo','')", m.ID, tk.ID); err == nil {
		t.Fatal("índice um_aj_vivo não recusou")
	}
	// entregue e ainda vivo: não re-delega antes de fechar
	regOk(r.Ola(a.ID, 10, 1))(t)
	regOk(r.Entregar(a.ID, "done", "ok"))(t)
	if _, err := r.Delegar(tk.ID, o.ID, regNovoTeste); err == nil {
		t.Fatal("re-delegou com o ajudante vivo")
	}
	regQuer(t, r, tk.ID, "done")
}

func TestRegistroNumeracaoENomes(t *testing.T) {
	r, m, o := regTeste(t)
	t1, a1 := regAjudante(t, r, o)
	t2, a2 := regAjudante(t, r, o)
	regOk(r.Encerrar(regOk(r.Ola(o.ID, 1, 1))(t).ID, "saiu", nil))(t)
	o2 := regOk(r.CriarOrquestrador(m.ID, regNovoTeste))(t)
	m2 := regOk(r.CriarMissao("Outra", ""))(t)
	o3 := regOk(r.CriarOrquestrador(m2.ID, regNovoTeste))(t)
	t3, a3 := regAjudante(t, r, o3)
	got := []any{m.Num, m2.Num, o.Num, o2.Num, o3.Num, a1.Num, a2.Num, a3.Num, t1.Codigo, t2.Num, t3.Num,
		o2.SessaoNome, a2.SessaoNome, a3.SessaoNome}
	quer := []any{1, 2, 1, 2, 1, 1, 2, 1, "001-desenhar-arquitetura", 2, 3,
		"orq-proj-M1-O2", "aj-proj-M1-A2", "aj-proj-M2-A1"}
	for i := range quer {
		if got[i] != quer[i] {
			t.Fatalf("item %d: %v, quero %v", i, got[i], quer[i])
		}
	}

	for _, err := range []error{r.RenomearMissao(m.ID, "Faxina"), r.RenomearAgente(a1.ID, "desenho"), r.RenomearTask(t1.ID, "Desenho")} {
		if err != nil {
			t.Fatal(err)
		}
	}
	if tk := regOk(r.Task(t1.ID))(t); tk.Codigo != t1.Codigo || tk.Nome != "Desenho" {
		t.Fatalf("task renomeada: %+v", tk)
	}
	if a := regOk(r.Agente(a1.ID))(t); a.SessaoNome != a1.SessaoNome || a.Num != a1.Num {
		t.Fatalf("agente renomeado: %+v", a)
	}
	if n := regOk(r.NomeLegivel("compasso-dev", a1.ID))(t); n != "compasso-dev · M1 Faxina · O1 · A1 desenho" {
		t.Fatalf("nome legível: %q", n)
	}
	if err := r.RenomearMissao(99, "x"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("renomear o que não existe: %v", err)
	}
}

func TestRegistroEntregaEMensagens(t *testing.T) {
	r, _, o := regTeste(t)
	tk, a := regAjudante(t, r, o)
	_, err := r.Entregar(a.ID, "done", "cedo demais")
	regInvalida(t, err) // abrindo
	regOk(r.Ola(a.ID, 10, 1))(t)
	regOk(r.Ola(a.ID, 10, 1))(t) // repetido: nada muda
	_, err = r.Ola(a.ID, 11, 2)
	regInvalida(t, err)
	if _, err := r.Entregar(a.ID, "talvez", "x"); err == nil {
		t.Fatal("aceitou estado inválido")
	}
	regOk(r.Entregar(a.ID, "blocked", "falta a chave"))(t)
	e := regOk(r.Entregar(a.ID, "done", "feito"))(t)
	if e.N != 2 || len(regOk(r.Entregas(tk.ID))(t)) != 2 {
		t.Fatalf("2ª entrega: %+v", e)
	}
	regQuer(t, r, tk.ID, "done")

	if p := regOk(r.Pendentes(a.ID))(t); len(p) != 0 {
		t.Fatalf("o ajudante recebeu aviso do orquestrador: %+v", p)
	}
	p := regOk(r.EntregarMensagens(o.ID, "rewake"))(t)
	if len(p) != 2 || p[1].Texto != "[orq:001] done — feito" || p[1].DeID != a.ID {
		t.Fatalf("avisos: %+v", p)
	}
	if p := regOk(r.EntregarMensagens(o.ID, "resposta"))(t); len(p) != 0 {
		t.Fatalf("entregou duas vezes: %+v", p)
	}

	if n := len(regOk(r.EntregasNaoLidas(0))(t)); n != 2 {
		t.Fatalf("não lidas: %d", n)
	}
	regOk(r.Entregar(a.ID, "done", "mais uma"))(t)
	if e := regOk(r.LerEntrega(tk.ID, 0, o.ID))(t); e.N != 3 || e.LidaPor != o.ID || e.LidaEm == "" {
		t.Fatalf("ler: %+v", e)
	}
	if p := regOk(r.Pendentes(o.ID))(t); len(p) != 0 {
		t.Fatalf("ler não marcou o aviso: %+v", p)
	}
	if e := regOk(r.LerEntrega(tk.ID, 1, o.ID))(t); e.Resumo != "falta a chave" {
		t.Fatalf("entrega 1 sobrescrita: %+v", e)
	}

	// ler uma entrega vale até ela: a 4 e a 5 seguem com aviso, e as de antes não voltam como não lidas
	regOk(r.Entregar(a.ID, "blocked", "quarta"))(t)
	regOk(r.Entregar(a.ID, "done", "quinta"))(t)
	for _, x := range []struct{ ler, avisos, naoLidas int }{{3, 2, 2}, {4, 1, 1}, {5, 0, 0}} {
		regOk(r.LerEntrega(tk.ID, x.ler, o.ID))(t)
		p, nao := regOk(r.Pendentes(o.ID))(t), regOk(r.EntregasNaoLidas(0))(t)
		if len(p) != x.avisos || len(nao) != x.naoLidas || x.avisos > 0 && !strings.Contains(p[len(p)-1].Texto, "quinta") {
			t.Fatalf("lida a %d: avisos %+v, não lidas %+v", x.ler, p, nao)
		}
	}

	// com entrega, o fim do processo não vira sem_entrega
	regOk(r.Encerrar(a.ID, "saiu", nil))(t)
	regQuer(t, r, tk.ID, "done")
	_, err = r.Entregar(a.ID, "done", "morto")
	regInvalida(t, err)
}

func TestRegistroFimSemEntrega(t *testing.T) {
	r, _, o := regTeste(t)
	tk, a := regAjudante(t, r, o)
	regOk(r.Ola(a.ID, 10, 1))(t)
	if err := r.AbrirSessao(RegSessao{AgenteID: a.ID, SessionID: "s1", Origem: "startup"}); err != nil {
		t.Fatal(err)
	}
	if err := r.AbrirSessao(RegSessao{AgenteID: a.ID, SessionID: "s1", Origem: "startup", Transcricao: "t.jsonl", Modelo: "opus"}); err != nil {
		t.Fatal(err)
	}
	codigo := 1
	f := regOk(r.Encerrar(a.ID, "saiu", &codigo))(t)
	if f.Estado != "encerrado" || f.MotivoFim != "saiu" || *f.CodigoSaida != 1 {
		t.Fatalf("fim: %+v", f)
	}
	regQuer(t, r, tk.ID, "sem_entrega")
	if p := regOk(r.Pendentes(o.ID))(t); len(p) != 1 || p[0].Tipo != "sem_entrega" || !strings.Contains(p[0].Texto, "A1 saiu (código 1) sem c-deliver") {
		t.Fatalf("aviso: %+v", p)
	}
	if err := r.FecharSessao(a.ID, "s1", "other"); err != nil {
		t.Fatal(err)
	}
	s := regOk(r.Sessoes(a.ID))(t)
	if len(s) != 1 || s[0].Transcricao != "t.jsonl" || s[0].MotivoFim != "processo saiu" {
		t.Fatalf("sessão: %+v", s)
	}
	if len(regOk(r.SessoesSemCopia())(t)) != 1 {
		t.Fatal("sessão sem cópia não listada")
	}
	if err := r.SessaoCopiada(a.ID, "s1", "c.jsonl", 7); err != nil {
		t.Fatal(err)
	}
	if len(regOk(r.SessoesSemCopia())(t)) != 0 {
		t.Fatal("cópia não gravada")
	}

	// copiada na entrega, e o servidor caiu antes de copiar o fim, logo depois
	fim := regOk(time.Parse(time.RFC3339, s[0].FechadaEm))(t)
	if _, err := r.db.Exec("UPDATE sessao SET copiada_em = ?", fim.Add(-time.Millisecond).Format("2006-01-02T15:04:05.000Z07:00")); err != nil {
		t.Fatal(err)
	}
	if len(regOk(r.SessoesSemCopia())(t)) != 1 {
		t.Fatal("cópia mais velha que o fim não listada")
	}

	// encerrado → qualquer coisa é recusado
	_, err := r.Ola(a.ID, 10, 1)
	regInvalida(t, err)
	_, err = r.Encerrar(a.ID, "saiu", nil)
	regInvalida(t, err)
	if f := regOk(r.PedirFechar(a.ID))(t); f.Estado != "encerrado" || f.FecharEm == "" {
		t.Fatalf("c-close em encerrado: %+v", f)
	}
	_, err = r.Falhou(a.ID, "prazo")
	regInvalida(t, err)

	// re-delegar = ajudante novo; c-close em vivo termina como c-close
	a2 := regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t)
	regQuer(t, r, tk.ID, "delegada")
	regOk(r.Ola(a2.ID, 12, 3))(t)
	_, err = r.Falhou(a2.ID, "prazo") // timer que dispara depois do olá
	regInvalida(t, err)
	if f := regOk(r.PedirFechar(a2.ID))(t); f.Estado != "vivo" || f.FecharEm == "" {
		t.Fatalf("pedir fechar: %+v", f)
	}
	if f := regOk(r.Encerrar(a2.ID, "saiu", nil))(t); f.MotivoFim != "c-close" {
		t.Fatalf("motivo: %+v", f)
	}
}

func TestRegistroOlaAtrasado(t *testing.T) {
	r, _, o := regTeste(t)

	// sozinho na task: revive e a task volta para delegada
	tk, a := regAjudante(t, r, o)
	regOk(r.Falhou(a.ID, "prazo"))(t)
	regQuer(t, r, tk.ID, "sem_entrega")
	if v := regOk(r.Ola(a.ID, 10, 1))(t); v.Estado != "vivo" || v.MotivoFim != "" || v.FimEm != "" {
		t.Fatalf("revive: %+v", v)
	}
	regQuer(t, r, tk.ID, "delegada")
	p := regOk(r.Pendentes(o.ID))(t)
	if len(p) != 2 || p[0].Tipo != "falhou_abrir" || p[1].Tipo != "abriu_atrasado" {
		t.Fatalf("avisos: %+v", p)
	}
	regOk(r.Entregar(a.ID, "done", "ok"))(t)

	// já re-delegada: duplicado, mesmo que o novo também já tenha saído
	tk2, velho := regAjudante(t, r, o)
	regOk(r.Falhou(velho.ID, "nao_abriu"))(t)
	novo := regOk(r.Delegar(tk2.ID, o.ID, regNovoTeste))(t)
	regOk(r.Encerrar(novo.ID, "sumiu", nil))(t)
	if d := regOk(r.Ola(velho.ID, 11, 1))(t); d.Estado != "encerrado" || d.MotivoFim != "duplicado" {
		t.Fatalf("duplicado: %+v", d)
	}
	regQuer(t, r, tk2.ID, "sem_entrega")

	// c-close antes do olá
	_, c := regAjudante(t, r, o)
	if f := regOk(r.PedirFechar(c.ID))(t); f.Estado != "falhou" || f.MotivoFim != "c-close" {
		t.Fatalf("c-close abrindo: %+v", f)
	}
	if d := regOk(r.Ola(c.ID, 12, 1))(t); d.MotivoFim != "duplicado" {
		t.Fatalf("olá depois do c-close: %+v", d)
	}
}

func TestRegistroAbrirOrquestrador(t *testing.T) {
	r, m, o1 := regTeste(t)
	regOk(r.Encerrar(o1.ID, "app", nil))(t)
	o2 := regOk(r.CriarOrquestrador(m.ID, regNovoTeste))(t) // o O1 e o O2 da M1 de hoje

	_, err := r.AbrirOrquestrador(m.ID, regNovoTeste)
	regInvalida(t, err) // O2 ainda abrindo
	regOk(r.Ola(o2.ID, 10, 1))(t)
	if _, err := r.AbrirOrquestrador(m.ID, regNovoTeste); err == nil || !strings.Contains(err.Error(), "O2 está vivo") {
		t.Fatalf("2º orquestrador: %v", err)
	}
	if _, err := r.Reabrir(o1.ID, "app"); err == nil || !strings.Contains(err.Error(), "anterior") {
		t.Fatalf("O1 antigo: %v", err)
	}

	codigo := 3
	regOk(r.PedirFechar(o2.ID))(t)
	regOk(r.Encerrar(o2.ID, "saiu", &codigo))(t)
	regOk(r.PedirFechar(o2.ID))(t)
	v := regOk(r.AbrirOrquestrador(m.ID, RegNovoAgente{Slug: "outro", Terminal: "app"}))(t)
	quer := o2
	quer.Terminal = "app"
	if v != quer { // mesma linha, sem nada do processo anterior
		t.Fatalf("reaberto: %+v, quero %+v", v, quer)
	}

	// uma abertura que falhou também reabre
	regOk(r.Falhou(v.ID, "prazo"))(t)
	if v := regOk(r.Reabrir(o2.ID, "wt"))(t); v.Estado != "abrindo" || v.MotivoFim != "" {
		t.Fatalf("depois de falhar: %+v", v)
	}

	m2 := regOk(r.CriarMissao("Outra", ""))(t)
	if o := regOk(r.AbrirOrquestrador(m2.ID, regNovoTeste))(t); o.Codigo() != "O1" || o.Estado != "abrindo" {
		t.Fatalf("missão vazia: %+v", o)
	}
}

func TestRegistroReabrirAjudante(t *testing.T) {
	r, _, o := regTeste(t)
	morre := func(a RegAgente) {
		t.Helper()
		regOk(r.Encerrar(a.ID, "sumiu", nil))(t)
	}
	reabre := func(a RegAgente) {
		t.Helper()
		if v := regOk(r.Reabrir(a.ID, "app"))(t); v.ID != a.ID || v.Codigo() != a.Codigo() || v.Estado != "abrindo" {
			t.Fatalf("reaberto: %+v", v)
		}
		regOk(r.Ola(a.ID, 20, 2))(t)
	}

	// done, blocked e failed ficam; a entrega nova é a n+1
	for _, estado := range []string{"done", "blocked", "failed"} {
		tk, a := regAjudante(t, r, o)
		regOk(r.Ola(a.ID, 10, 1))(t)
		regOk(r.Entregar(a.ID, estado, "1ª"))(t)
		morre(a)
		reabre(a)
		regQuer(t, r, tk.ID, estado)
		if e := regOk(r.Entregar(a.ID, "done", "2ª"))(t); e.N != 2 {
			t.Fatalf("entrega: %+v", e)
		}
		// olá atrasado de um reaberto não desfaz a entrega
		morre(a)
		regOk(r.Reabrir(a.ID, "app"))(t)
		regOk(r.Falhou(a.ID, "prazo"))(t)
		regOk(r.Ola(a.ID, 21, 3))(t)
		regQuer(t, r, tk.ID, "done")
	}

	// sem_entrega volta a delegada, e cair de novo avisa de novo
	tk, a := regAjudante(t, r, o)
	morre(a)
	regOk(r.EntregarMensagens(o.ID, "resposta"))(t)
	reabre(a)
	regQuer(t, r, tk.ID, "delegada")
	morre(a)
	regQuer(t, r, tk.ID, "sem_entrega")
	if p := regOk(r.Pendentes(o.ID))(t); len(p) != 1 || p[0].Tipo != "sem_entrega" {
		t.Fatalf("aviso: %+v", p)
	}

	// outro assumiu e está vivo: não abre
	novo := regOk(r.Delegar(tk.ID, o.ID, regNovoTeste))(t)
	_, err := r.Reabrir(a.ID, "app")
	regInvalida(t, err)
	if !strings.Contains(err.Error(), "a task está com o "+novo.Codigo()) {
		t.Fatalf("recusa: %v", err)
	}
	// outro assumiu e encerrou: só conversa
	morre(novo)
	reabre(a)
	regQuer(t, r, tk.ID, "sem_entrega")
	_, err = r.Entregar(a.ID, "done", "tarde")
	regInvalida(t, err)
	_, err = r.Reabrir(a.ID, "app")
	regInvalida(t, err) // já vivo
}

func TestRegistroUltimaSessao(t *testing.T) {
	r, _, o := regTeste(t)
	abre := func(id, transcricao string) {
		t.Helper()
		if err := r.AbrirSessao(RegSessao{AgenteID: o.ID, SessionID: id, Origem: "resume", Transcricao: transcricao}); err != nil {
			t.Fatal(err)
		}
	}
	quer := func(id string) {
		t.Helper()
		if s := regOk(r.UltimaSessao(o.ID))(t); s.SessionID != id {
			t.Fatalf("última sessão: %s, quero %s", s.SessionID, id)
		}
	}
	antiga := func() { // o formato sem fração que o banco já tem
		t.Helper()
		if _, err := r.db.Exec("UPDATE sessao SET aberta_em = '2000-01-01T00:00:00-03:00'"); err != nil {
			t.Fatal(err)
		}
	}
	abre("s0", "")
	if _, err := r.UltimaSessao(o.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("sessão que não começou: %v", err)
	}
	abre("s1", "1.jsonl")
	antiga()
	abre("s2", "2.jsonl")
	quer("s2")
	antiga()
	abre("s1", "") // voltou para a antiga
	quer("s1")
	abre("s3", "") // pedida, ainda não começou
	quer("s1")
}

func TestRegistroSemLimiteDeAjudantes(t *testing.T) {
	r, m, o := regTeste(t)
	for range 50 {
		regAjudante(t, r, o)
	}
	if n := len(regOk(r.AgentesVivos())(t)); n != 51 {
		t.Fatalf("vivos: %d", n)
	}
	if a := regOk(r.Agentes(m.ID))(t); a[50].Num != 50 {
		t.Fatalf("último: %+v", a[50])
	}
}

func TestRegistroVersao(t *testing.T) {
	p := filepath.Join(t.TempDir(), "compasso.db")
	r := regOk(abrirRegistro(p))(t)
	regOk(r.CriarMissao("fica", ""))(t)
	r.Fechar()
	r = regOk(abrirRegistro(p))(t) // reabrir não migra de novo
	if len(regOk(r.Missoes())(t)) != 1 {
		t.Fatal("perdeu a missão ao reabrir")
	}
	var modo string
	if err := r.db.QueryRow("PRAGMA journal_mode").Scan(&modo); err != nil || modo != "wal" {
		t.Fatalf("journal_mode %q %v", modo, err)
	}
	nova := len(regMigracoesProjeto()) + 1
	if _, err := r.db.Exec(fmt.Sprintf("PRAGMA user_version = %d", nova)); err != nil {
		t.Fatal(err)
	}
	r.Fechar()
	if _, err := abrirRegistro(p); err == nil || !strings.Contains(err.Error(), fmt.Sprintf("versão %d", nova)) {
		t.Fatalf("banco mais novo aceito: %v", err)
	}
}

func TestRegistroGlobal(t *testing.T) {
	dir := t.TempDir()
	g := regOk(abrirRegistroGlobal(filepath.Join(dir, "global", "compasso.db")))(t)
	defer g.Fechar()
	abre := func(pasta string) (RegWorkspace, *Registro) {
		t.Helper()
		if err := os.MkdirAll(pasta, 0o755); err != nil {
			t.Fatal(err)
		}
		r := regOk(abrirRegistro(filepath.Join(dir, "db-"+filepath.Base(filepath.Dir(pasta))+".db")))(t)
		t.Cleanup(func() { r.Fechar() })
		return regOk(g.AbrirWorkspace(pasta, r))(t), r
	}
	a, ra := abre(filepath.Join(dir, "um", "compasso-dev"))
	b, _ := abre(filepath.Join(dir, "dois", "compasso-dev"))
	if a.Slug != "compasso-dev" || b.Slug != "compasso-dev-2" || a.ID == b.ID {
		t.Fatalf("slugs: %+v %+v", a, b)
	}
	if de := regOk(g.AbrirWorkspace(a.Caminho, ra))(t); de.ID != a.ID {
		t.Fatalf("reabrir: %+v", de)
	}

	// cópia (a original existe) ganha id novo; pasta movida mantém o id
	copia := filepath.Join(dir, "copia")
	_ = os.MkdirAll(copia, 0o755)
	c := regOk(g.AbrirWorkspace(copia, ra))(t)
	if c.ID == a.ID {
		t.Fatal("cópia roubou o workspace")
	}
	movida := filepath.Join(dir, "movida")
	if err := os.Rename(copia, movida); err != nil {
		t.Fatal(err)
	}
	if mv := regOk(g.AbrirWorkspace(movida, ra))(t); mv.ID != c.ID || mv.Slug != c.Slug || mv.Caminho != movida {
		t.Fatalf("movida: %+v", mv)
	}

	if n := len(regOk(g.Workspaces(time.Now().Add(-time.Hour)))(t)); n != 3 {
		t.Fatalf("workspaces: %d", n)
	}
	if n := len(regOk(g.Workspaces(time.Now().Add(time.Hour)))(t)); n != 0 {
		t.Fatalf("workspaces no futuro: %d", n)
	}

	id := regOk(g.RegistrarServidor(RegServidor{PID: 1, InicioProc: 2, Porta: 7778, Exe: "n.exe", Versao: "v", Modo: "wt"}))(t)
	if s := regOk(g.ServidoresAbertos())(t); len(s) != 1 || s[0].Porta != 7778 {
		t.Fatalf("servidores: %+v", s)
	}
	if err := g.EncerrarServidor(id, "ocioso"); err != nil {
		t.Fatal(err)
	}
	if len(regOk(g.ServidoresAbertos())(t)) != 0 {
		t.Fatal("servidor não encerrado")
	}
}

func TestDePe(t *testing.T) {
	for estado, quero := range map[string]bool{estadoAbrindo: true, estadoVivo: true, estadoEncerrado: false, estadoFalhou: false, "": false} {
		if a := (RegAgente{Estado: estado, FilaEm: "h"}); a.DePe() != quero {
			t.Errorf("%q: %v", estado, a.DePe())
		}
	}
}

func TestMissaoPorCodigo(t *testing.T) {
	r, m, _ := regTeste(t)
	if x := regOk(r.MissaoPorCodigo("m1"))(t); x.ID != m.ID {
		t.Fatalf("%+v", x)
	}
	for _, c := range []string{"", "M2", "1", m.Nome} {
		if _, err := r.MissaoPorCodigo(c); !errors.Is(err, sql.ErrNoRows) {
			t.Errorf("%q: %v", c, err)
		}
	}
}
