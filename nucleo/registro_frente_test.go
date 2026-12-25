package main

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func regProjetoV1() string {
	_, projeto, _ := strings.Cut(regEsquema, "-- @projeto")
	return projeto
}

// regV1 cria um banco na versão 1 com uma missão e o deixa aberto (o dado ainda no WAL).
func regV1(t *testing.T) (string, *sql.DB) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "compasso.db")
	db := regOk(regAbrir(p, []string{regProjetoV1()}))(t)
	t.Cleanup(func() { db.Close() })
	regOk(db.Exec("INSERT INTO missao (num, nome, criada_em) VALUES (1, 'antiga', ?)", agora()))(t)
	return p, db
}

func regCopiasDe(t *testing.T, p string) []string {
	t.Helper()
	return regOk(filepath.Glob(filepath.Join(filepath.Dir(p), "compasso-v*.db")))(t)
}

// regVersao lê versão e nº de missões sem passar por regAbrir, que migraria.
func regVersao(t *testing.T, p string) (v, missoes int) {
	t.Helper()
	db := regOk(sql.Open("sqlite", p))(t)
	defer db.Close()
	if err := db.QueryRow("SELECT (SELECT user_version FROM pragma_user_version), count(*) FROM missao").Scan(&v, &missoes); err != nil {
		t.Fatal(err)
	}
	return v, missoes
}

func regFormato(t *testing.T, db *sql.DB) []string {
	t.Helper()
	return regOk(regLinhas(db, func(s *string) []any { return []any{s} },
		"SELECT name || ' ' || COALESCE(sql,'') FROM sqlite_master UNION ALL SELECT 'versao ' || user_version FROM pragma_user_version ORDER BY 1"))(t)
}

// Outro processo migra enquanto este copia: ou a cópia é da versão que o nome diz, ou não fica. Ela é o que o dono põe de
// volta para usar a versão anterior.
func TestMigracaoCopiaBateComONome(t *testing.T) {
	p, db := regV1(t)
	outro := regOk(sql.Open("sqlite", p+"?_pragma=busy_timeout(5000)"))(t)
	defer outro.Close()
	fim := make(chan struct{})
	var subindo sync.WaitGroup
	subindo.Go(func() {
		for v := 2; ; v++ {
			select {
			case <-fim:
				return
			default:
				if _, err := outro.Exec(fmt.Sprintf("PRAGMA user_version = %d", v)); err != nil {
					t.Error(err)
					return
				}
			}
		}
	})
	defer subindo.Wait()
	defer close(fim)
	for range 30 {
		if err := regCopiar(db, p, math.MaxInt32); err != nil {
			t.Fatal(err)
		}
		for _, c := range regCopiasDe(t, p) {
			if v, _ := regVersao(t, c); !strings.HasPrefix(filepath.Base(c), fmt.Sprintf("compasso-v%d-", v)) {
				t.Fatalf("%s está na versão %d", filepath.Base(c), v)
			}
		}
	}
}

func TestMigracaoCopiaEFormato(t *testing.T) {
	p, _ := regV1(t)
	r := regOk(abrirRegistro(p))(t)
	defer r.Fechar()
	if n := len(regOk(r.Missoes())(t)); n != 1 {
		t.Fatalf("missões depois de migrar: %d", n)
	}
	copias := regCopiasDe(t, p)
	// o pid no nome: dois processos podem copiar no mesmo milissegundo
	if len(copias) != 1 || !strings.HasPrefix(filepath.Base(copias[0]), "compasso-v1-"+time.Now().Format("20060102")) ||
		!strings.HasSuffix(copias[0], fmt.Sprintf("-%d.db", os.Getpid())) {
		t.Fatalf("cópias: %v", copias)
	}
	if v, n := regVersao(t, copias[0]); v != 1 || n != 1 {
		t.Fatalf("cópia: versão %d, %d missões", v, n)
	}

	novo := filepath.Join(t.TempDir(), "compasso.db")
	rn := regOk(abrirRegistro(novo))(t)
	rn.Fechar()
	rn = regOk(abrirRegistro(novo))(t) // na versão atual: nada a copiar
	defer rn.Fechar()
	if c := regCopiasDe(t, novo); len(c) != 0 {
		t.Fatalf("banco novo ou atual gerou cópia: %v", c)
	}
	if a, b := regFormato(t, r.db), regFormato(t, rn.db); !reflect.DeepEqual(a, b) {
		t.Fatalf("migrado e novo diferem:\n%q\n%q", a, b)
	}
}

func TestMigracaoSemCopiaNaoMigra(t *testing.T) {
	p, _ := regV1(t)
	// pasta não vazia no lugar do arquivo parcial: o VACUUM INTO não tem como gravar
	obst := filepath.Join(filepath.Dir(p), fmt.Sprintf("compasso-copia-%d.parcial", os.Getpid()), "x")
	if err := os.MkdirAll(obst, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := abrirRegistro(p); err == nil || !strings.Contains(err.Error(), "sem cópia não migro") {
		t.Fatalf("erro: %v", err)
	}
	if v, n := regVersao(t, p); v != 1 || n != 1 || len(regCopiasDe(t, p)) != 0 {
		t.Fatalf("versão %d, %d missões", v, n)
	}
}

func TestMigracaoFalhaNoMeioETresCopias(t *testing.T) {
	p, db := regV1(t)
	antes := regFormato(t, db)
	alheio := filepath.Join(filepath.Dir(p), "compasso-v1-meu.db")
	if err := os.WriteFile(alheio, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	var vistas []string
	for range 5 {
		if _, err := regAbrir(p, []string{regProjetoV1(), regEsquema2 + "SELECT nada FROM nao_existe;"}); err == nil {
			t.Fatal("migração quebrada passou")
		}
		c := regCopiasDe(t, p)
		vistas = append(vistas, c[len(c)-2]) // a mais nova (a última da lista é a alheia)
		time.Sleep(2 * time.Millisecond)
	}
	if v, n := regVersao(t, p); v != 1 || n != 1 {
		t.Fatalf("versão %d, %d missões", v, n)
	}
	if depois := regFormato(t, db); !reflect.DeepEqual(antes, depois) {
		t.Fatalf("esquema mudou: %q", depois)
	}
	if c := regCopiasDe(t, p); !reflect.DeepEqual(c, append(vistas[2:], alheio)) {
		t.Fatalf("ficaram %v, quero as 3 últimas de %v e a alheia", c, vistas)
	}
}

func regPlanoDe(nomes ...string) (p []RegEtapaPlano) {
	for _, n := range nomes {
		p = append(p, RegEtapaPlano{Nome: n})
	}
	return p
}

// regResumo: "F1.2 nome estado" na ordem mostrada.
func regResumo(f RegFrente) (s []string) {
	for _, e := range f.Etapas {
		s = append(s, e.Codigo()+" "+e.Nome+" "+e.Estado)
	}
	return s
}

func regConfere(t *testing.T, f RegFrente, quer ...string) {
	t.Helper()
	if got := regResumo(f); !reflect.DeepEqual(got, quer) {
		t.Fatalf("etapas: %q, quero %q", got, quer)
	}
}

func TestFrenteMudanca(t *testing.T) {
	r, m, _ := regTeste(t)
	f := regOk(r.CriarFrente(m.ID, RegPlano{Nome: "Arquivos", Etapas: []RegEtapaPlano{
		{Nome: "Plano", Pronto: "aprovado", Passo: `{"area":"plano"}`}, {Nome: "Ver"}, {Nome: "Abrir"}, {Nome: "Busca"}}}))(t)
	regConfere(t, f, "F1.1 Plano aberta", "F1.2 Ver aberta", "F1.3 Abrir aberta", "F1.4 Busca aberta")
	plano, ver, busca := f.Etapas[0], f.Etapas[1], f.Etapas[3]
	regOk(r.MudarEtapa(plano.ID, "feita", "ok"))(t)
	regOk(r.MudarEtapa(busca.ID, "cancelada", "sem uso"))(t)

	// some uma feita (fica feita, antes), uma aberta (cancela) e uma cancelada (fica); "ver" é a mesma; entra uma nova
	f = regOk(r.MudarFrente(f.ID, RegPlano{Etapas: regPlanoDe("Editar", "ver")}))(t)
	regConfere(t, f, "F1.1 Plano feita", "F1.5 Editar aberta", "F1.2 ver aberta", "F1.3 Abrir cancelada", "F1.4 Busca cancelada")
	if f.Etapas[2].ID != ver.ID || f.Nome != "Arquivos" || f.Etapas[4].Nota != "sem uso" {
		t.Fatalf("frente: %+v", f)
	}
	// volta ao plano: mantém o estado; vazio não apaga pronto nem passo
	f = regOk(r.MudarFrente(f.ID, RegPlano{Etapas: regPlanoDe("Plano", "Abrir", "ver", "Editar")}))(t)
	regConfere(t, f, "F1.1 Plano feita", "F1.3 Abrir cancelada", "F1.2 ver aberta", "F1.5 Editar aberta", "F1.4 Busca cancelada")
	if e := f.Etapas[0]; e.ID != plano.ID || e.Pronto != "aprovado" || e.Passo != `{"area":"plano"}` {
		t.Fatalf("plano: %+v", e)
	}

	// só parar: etapas intactas; lista vazia também não mexe
	sim, nao := true, false
	g := regOk(r.MudarFrente(f.ID, RegPlano{Parada: &sim, Etapas: []RegEtapaPlano{}}))(t)
	if !g.Parada || !reflect.DeepEqual(regResumo(g), regResumo(f)) {
		t.Fatalf("parada: %+v", g)
	}
	if g = regOk(r.MudarFrente(f.ID, RegPlano{Nome: "Arquivos na tela"}))(t); !g.Parada || g.Nome != "Arquivos na tela" {
		t.Fatalf("renomear: %+v", g)
	}
	if g = regOk(r.MudarFrente(f.ID, RegPlano{Parada: &nao}))(t); g.Parada {
		t.Fatal("continuou parada")
	}

	// plano inválido não muda nada
	for _, ruim := range [][]RegEtapaPlano{regPlanoDe("x", "X"), regPlanoDe("x", " "), {{Nome: "x", Passo: "não é json"}}} {
		if _, err := r.MudarFrente(f.ID, RegPlano{Nome: "outra", Etapas: ruim}); err == nil {
			t.Fatalf("aceitou %v", ruim)
		}
	}
	if g = regOk(r.Frente(m.ID, 1))(t); g.Nome != "Arquivos na tela" || !reflect.DeepEqual(regResumo(g), regResumo(f)) {
		t.Fatalf("plano inválido mudou: %+v", g)
	}
	if _, err := r.CriarFrente(m.ID, RegPlano{Nome: " "}); err == nil {
		t.Fatal("frente sem nome")
	}
	if _, err := r.MudarFrente(99, RegPlano{Nome: "x"}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("frente que não existe: %v", err)
	}
	if _, err := r.Frente(m.ID, 9); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("F9: %v", err)
	}
}

func TestEtapaTasksEProva(t *testing.T) {
	r, m, o := regTeste(t)
	f := regOk(r.CriarFrente(m.ID, RegPlano{Nome: "A", Etapas: regPlanoDe("um")}))(t)
	m2 := regOk(r.CriarMissao("Outra", ""))(t)
	f2 := regOk(r.CriarFrente(m2.ID, RegPlano{Nome: "B", Etapas: regPlanoDe("um")}))(t)
	if f2.Codigo() != "F1" {
		t.Fatalf("numeração por missão: %s", f2.Codigo())
	}
	e := regOk(r.Etapa(m.ID, 1, 1))(t)
	if _, err := r.Etapa(m.ID, 1, 2); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("F1.2: %v", err)
	}
	tk, a := regAjudante(t, r, o)
	avulsa := regOk(r.CriarTask(m.ID, o.ID, "avulsa"))(t)
	if err := r.LigarTask(tk.ID, f2.Etapas[0].ID); err == nil {
		t.Fatal("ligou em etapa de outra missão")
	}
	if err := r.LigarTask(tk.ID, e.ID); err != nil {
		t.Fatal(err)
	}
	f = regOk(r.Frente(m.ID, 1))(t)
	if ts := f.Etapas[0].Tasks; len(ts) != 1 || ts[0].ID != tk.ID || ts[0].EtapaID != e.ID || ts[0].Entrega != nil {
		t.Fatalf("tasks: %+v", ts)
	}

	regOk(r.Ola(a.ID, 10, 1))(t)
	sem := regOk(r.Entregar(a.ID, "blocked", "falta a chave"))(t)
	vazia := regOk(r.Entregar(a.ID, "done", "li", RegProva{}))(t)
	if sem.Prova != nil || vazia.Prova != nil {
		t.Fatalf("sem prova: %+v %+v", sem.Prova, vazia.Prova)
	}
	prova := RegProva{Arquivos: []string{"a.go"}, Provas: []RegProvaItem{{Rodou: "go test", Resultado: "ok", Passou: true}}, NaoConferi: "a tela"}
	ent := regOk(r.Entregar(a.ID, "done", "feito", prova))(t)
	if ent.Prova == nil || !reflect.DeepEqual(*ent.Prova, prova) {
		t.Fatalf("prova: %+v", ent.Prova)
	}
	fs := regOk(r.Frentes(m.ID))(t)
	if u := fs[0].Etapas[0].Tasks[0].Entrega; u == nil || u.N != 3 || u.Prova != (RegContaProva{Passaram: 1, Ressalva: true}) {
		t.Fatalf("última: %+v", u)
	}
	if tk := regOk(r.Task(avulsa.ID))(t); tk.EtapaID != 0 {
		t.Fatalf("avulsa: %+v", tk)
	}
	if err := r.LigarTask(tk.ID, 0); err != nil {
		t.Fatal(err)
	}
	if f = regOk(r.Frente(m.ID, 1))(t); len(f.Etapas[0].Tasks) != 0 {
		t.Fatal("não desligou")
	}

	// fechar, reabrir, cancelar
	v := regOk(r.MudarEtapa(e.ID, "feita", "4 provas"))(t)
	if v.Estado != "feita" || v.Nota != "4 provas" || v.FechadaEm == "" {
		t.Fatalf("feita: %+v", v)
	}
	_, err := r.MudarEtapa(e.ID, "feita", "")
	regInvalida(t, err)
	_, err = r.MudarEtapa(e.ID, "cancelada", "")
	regInvalida(t, err)
	if v = regOk(r.MudarEtapa(e.ID, "aberta", "ainda não"))(t); v.Estado != "aberta" || v.FechadaEm != "" || v.Nota != "ainda não" {
		t.Fatalf("reaberta: %+v", v)
	}
	_, err = r.MudarEtapa(e.ID, "aberta", "")
	regInvalida(t, err)
	if _, err := r.MudarEtapa(e.ID, "andando", ""); err == nil {
		t.Fatal("gravou estado calculado")
	}
	if v = regOk(r.MudarEtapa(e.ID, "cancelada", ""))(t); v.Estado != "cancelada" {
		t.Fatalf("cancelada: %+v", v)
	}
}

func TestDuasFrentesAoMesmoTempo(t *testing.T) {
	r, m, _ := regTeste(t)
	var wg sync.WaitGroup
	for _, nome := range []string{"Arquivos", "Voz"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			f, err := r.CriarFrente(m.ID, RegPlano{Nome: nome, Etapas: regPlanoDe(nome + " 1")})
			for i := 2; err == nil && i <= 10; i++ {
				f, err = r.MudarFrente(f.ID, RegPlano{Etapas: regPlanoDe(nome+" 1", fmt.Sprint(nome, " ", i))})
			}
			if err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	fs := regOk(r.Frentes(m.ID))(t)
	if len(fs) != 2 || fs[0].Num != 1 || fs[1].Num != 2 || len(fs[0].Etapas) != 10 || len(fs[1].Etapas) != 10 {
		t.Fatalf("frentes: %+v", fs)
	}
	for _, f := range fs {
		for _, e := range f.Etapas {
			if !strings.HasPrefix(e.Nome, f.Nome) || e.FrenteNum != f.Num {
				t.Fatalf("etapa na frente errada: %+v", e)
			}
		}
	}
}

func TestPergunta(t *testing.T) {
	r, m, o := regTeste(t)
	passado := time.Now().Add(-time.Minute).Format(time.RFC3339)
	futuro := time.Now().Add(time.Hour).Format(time.RFC3339)
	f := regOk(r.CriarFrente(m.ID, RegPlano{Nome: "A", Etapas: regPlanoDe("um")}))(t)
	criar := func(p RegPergunta) RegPergunta {
		t.Helper()
		p.MissaoID, p.Texto = m.ID, "qual?"
		return regOk(r.CriarPergunta(p))(t)
	}
	p1 := criar(RegPergunta{EtapaID: f.Etapas[0].ID, Opcoes: RegOpcoes{"sim", "não"}, Recomendada: "sim", VenceEm: passado})
	if p1.Codigo() != "P1" || p1.Tipo != "pergunta" || !p1.Aberta() || p1.VenceEm != passado || p1.Ok != nil || len(p1.Opcoes) != 2 || p1.EtapaID == 0 {
		t.Fatalf("P1: %+v", p1)
	}
	nunca := []RegPergunta{
		criar(RegPergunta{Recomendada: "sim", SoDono: true, VenceEm: passado}),
		criar(RegPergunta{VenceEm: passado}),
		criar(RegPergunta{Tipo: "pausa", Recomendada: "sim", VenceEm: passado}),
		criar(RegPergunta{Tipo: "workflow", Alvo: "Trocar", Recomendada: "sim", VenceEm: passado}),
		criar(RegPergunta{Recomendada: "sim", VenceEm: futuro}),
	}
	for _, p := range nunca {
		_, err := r.VencerPergunta(p.ID, time.Now())
		regInvalida(t, err)
	}
	if _, err := r.db.Exec("UPDATE pergunta SET segurada = 1 WHERE id = ?", p1.ID); err != nil {
		t.Fatal(err)
	}
	_, err := r.VencerPergunta(p1.ID, time.Now())
	regInvalida(t, err)
	regOk(r.db.Exec("UPDATE pergunta SET segurada = 0 WHERE id = ?", p1.ID))(t)

	v := regOk(r.VencerPergunta(p1.ID, time.Now()))(t)
	if v.Resposta != "sim" || v.Por != "prazo" || v.Aberta() {
		t.Fatalf("vencida: %+v", v)
	}
	_, err = r.VencerPergunta(p1.ID, time.Now())
	regInvalida(t, err)
	if ms := regOk(r.Pendentes(o.ID))(t); len(ms) != 1 || ms[0].Tipo != "texto" || !strings.HasPrefix(ms[0].Texto, "P1 venceu sem resposta do dono (qual?). Não é resposta dele: é o prazo que ele deixou ligado no compasso. Siga com a recomendada: sim.") {
		t.Fatalf("aviso: %+v", ms)
	}

	// o dono muda o que o prazo decidiu
	if v = regOk(r.ResponderPergunta(p1.ID, "não", nil))(t); v.Resposta != "não" || v.Por != "dono" {
		t.Fatalf("resposta: %+v", v)
	}
	nao := false
	if v = regOk(r.ResponderPergunta(nunca[2].ID, "ainda não", &nao))(t); v.Ok == nil || *v.Ok {
		t.Fatalf("pausa: %+v", v)
	}
	if _, err := r.ResponderPergunta(p1.ID, "", nil); err == nil {
		t.Fatal("resposta vazia")
	}
	if _, err := r.ResponderPergunta(99, "x", nil); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("P que não existe: %v", err)
	}
	if n, ab := len(regOk(r.Perguntas(m.ID, false))(t)), len(regOk(r.Perguntas(m.ID, true))(t)); n != 6 || ab != 4 {
		t.Fatalf("listas: %d, %d abertas", n, ab)
	}
	if p := regOk(r.Pergunta(m.ID, 4))(t); p.Tipo != "pausa" || p.Resposta != "ainda não" {
		t.Fatalf("P4: %+v", p)
	}
	m2 := regOk(r.CriarMissao("Outra", ""))(t)
	if p := regOk(r.CriarPergunta(RegPergunta{MissaoID: m2.ID, Texto: "x"}))(t); p.Num != 1 {
		t.Fatalf("numeração por missão: %+v", p)
	}
}
