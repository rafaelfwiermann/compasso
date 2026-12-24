package main

import (
	"bufio"
	"cmp"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

const (
	plT1 = "2026-12-22T10:00:00-03:00"
	plT2 = "2026-12-22T11:00:00-03:00"
	plT3 = "2026-12-22T12:00:00-03:00"
)

func plTask(num int, estado, criada string) RegEtapaTask {
	return RegEtapaTask{RegTask: RegTask{ID: int64(num), Num: num, Codigo: fmt.Sprintf("%03d-x", num), Nome: "t", Estado: estado, CriadaEm: criada, Atualizada: criada}}
}

func TestPlanoSituacao(t *testing.T) {
	aberta := []RegPergunta{{EtapaID: 7}}
	respondida := []RegPergunta{{EtapaID: 7, RespondidaEm: plT2}}
	outraEtapa := []RegPergunta{{EtapaID: 8}}
	blocked := plTask(1, "blocked", plT1)
	blocked.Entrega = &RegEntrega{Em: plT2}
	failed := plTask(1, "failed", plT1)
	sumiu := plTask(1, "sem_entrega", plT1)
	for _, c := range []struct {
		nome, estado string
		ps           []RegPergunta
		tasks        []RegEtapaTask
		quero        string
		task         int
	}{
		{nome: "sem task", quero: sitAFazer},
		{nome: "só preparada", tasks: []RegEtapaTask{plTask(1, "preparada", plT1)}, quero: sitAFazer},
		{nome: "delegada", tasks: []RegEtapaTask{plTask(1, "delegada", plT1)}, quero: sitAndando, task: 1},
		{nome: "blocked", tasks: []RegEtapaTask{blocked}, quero: sitTravou, task: 1},
		{nome: "failed", tasks: []RegEtapaTask{failed}, quero: sitTravou, task: 1},
		{nome: "sem entrega", tasks: []RegEtapaTask{sumiu}, quero: sitTravou, task: 1},
		{nome: "todas done", tasks: []RegEtapaTask{plTask(1, "done", plT1), plTask(2, "done", plT1)}, quero: sitConferir, task: 2},
		{nome: "done e preparada", tasks: []RegEtapaTask{plTask(1, "done", plT1), plTask(2, "preparada", plT1)}, quero: sitAFazer},
		{nome: "done e delegada", tasks: []RegEtapaTask{plTask(1, "done", plT1), plTask(2, "delegada", plT1)}, quero: sitAndando, task: 2},
		{nome: "travada e outra andando", tasks: []RegEtapaTask{blocked, plTask(2, "delegada", plT1)}, quero: sitTravou, task: 1},
		{nome: "paralela pronta não esconde", tasks: []RegEtapaTask{blocked, plTask(2, "done", plT1)}, quero: sitTravou, task: 1},
		{nome: "refeita andando", tasks: []RegEtapaTask{blocked, plTask(2, "delegada", plT3)}, quero: sitAndando, task: 2},
		{nome: "refeita e pronta", tasks: []RegEtapaTask{blocked, plTask(2, "done", plT3)}, quero: sitConferir, task: 2},
		{nome: "refeita ainda preparada", tasks: []RegEtapaTask{sumiu, plTask(2, "preparada", plT3)}, quero: sitAFazer},
		{nome: "pergunta sem task", ps: aberta, quero: sitEsperando},
		{nome: "pergunta vence travada", ps: aberta, tasks: []RegEtapaTask{blocked}, quero: sitEsperando, task: 1},
		{nome: "pergunta, travada e andando", ps: aberta, tasks: []RegEtapaTask{blocked, plTask(2, "delegada", plT1)}, quero: sitEsperando, task: 2},
		{nome: "pergunta vence conferir", ps: aberta, tasks: []RegEtapaTask{plTask(1, "done", plT1)}, quero: sitEsperando},
		{nome: "respondida", ps: respondida, quero: sitAFazer},
		{nome: "pergunta de outra etapa", ps: outraEtapa, quero: sitAFazer},
		{nome: "feita vence tudo", estado: "feita", ps: aberta, tasks: []RegEtapaTask{blocked}, quero: sitFeita},
		{nome: "cancelada vence tudo", estado: "cancelada", ps: aberta, tasks: []RegEtapaTask{plTask(1, "delegada", plT1)}, quero: sitCancelada},
	} {
		s, tk := situacaoEtapa(RegEtapa{ID: 7, Estado: cmp.Or(c.estado, "aberta"), Tasks: c.tasks}, c.ps)
		num := 0
		if tk != nil {
			num = tk.Num
		}
		if s != c.quero || num != c.task {
			t.Errorf("%s: %q task %d, quero %q task %d", c.nome, s, num, c.quero, c.task)
		}
	}
}

func plBanco(t *testing.T) (*Nucleo, chamador) {
	t.Helper()
	r, m, o := regTeste(t)
	e := &espaco{reg: r, dir: t.TempDir()}
	e.Caminho = t.TempDir()
	return NovoNucleo(), chamador{e: e, a: o, m: m}
}

func plLer(t *testing.T, arq string) string {
	t.Helper()
	return string(regOk(os.ReadFile(arq))(t))
}

func plTem(t *testing.T, texto string, partes ...string) {
	t.Helper()
	for _, p := range partes {
		if !strings.Contains(texto, p) {
			t.Errorf("falta %q em:\n%s", p, texto)
		}
	}
}

func TestPlanoCriarMudarReabrir(t *testing.T) {
	n, c := plBanco(t)
	etapas := func(nomes ...string) (out []argsEtapa) {
		for _, x := range nomes {
			out = append(out, argsEtapa{Nome: x})
		}
		return out
	}
	txt := regOk(n.planejar(c, argsPlano{Nome: "Arquivos\nna  tela", Plano: "v1", Etapas: []argsEtapa{{Nome: "Ver **.md**", Pronto: "abre com um clique"}, {Nome: "Ação\r\n## título <!-- x"}}}))(t)
	plTem(t, txt, "F1 criada.", "F1 Arquivos na tela (0 de 2)", "F1.1 Ver **.md**: a fazer", "pronto quando: abre com um clique", `F1.2 Ação ## título \<!-- x: a fazer`)

	plano := c.e.arqPlano(c.m, 1)
	regOk(n.planejar(c, argsPlano{Frente: "F1", Plano: "v1"}))(t) // igual: não guarda versão
	if existe(strings.TrimSuffix(plano, ".md") + "-1.md") {
		t.Fatal("plano igual gerou versão")
	}
	regOk(n.planejar(c, argsPlano{Frente: "f1", Plano: "v2"}))(t)
	regOk(n.planejar(c, argsPlano{Frente: "1", Plano: "v3"}))(t)
	base := strings.TrimSuffix(plano, ".md")
	if a, b, d := plLer(t, base+"-1.md"), plLer(t, base+"-2.md"), plLer(t, plano); a != "v1\n" || b != "v2\n" || d != "v3\n" {
		t.Fatalf("versões: %q %q %q", a, b, d)
	}

	// mesma etapa (sem contar maiúscula) mantém número e tasks; a que sumiu é cancelada
	et := regOk(c.e.acharEtapa(c.m, "F1.1"))(t)
	tk, _ := regAjudante(t, c.e.reg, c.a)
	if err := c.e.reg.LigarTask(tk.ID, et.ID); err != nil {
		t.Fatal(err)
	}
	regOk(n.planejar(c, argsPlano{Frente: "F1", Etapas: etapas("Busca", "ver **.MD**")}))(t)
	f := regOk(c.e.reg.Frente(c.m.ID, 1))(t)
	var viu []string
	for _, x := range f.Etapas {
		viu = append(viu, fmt.Sprintf("%s %s %d", x.Codigo(), x.Estado, len(x.Tasks)))
	}
	if got := strings.Join(viu, "|"); got != "F1.3 aberta 0|F1.1 aberta 1|F1.2 cancelada 0" {
		t.Fatalf("etapas: %s", got)
	}

	// a cancelada que volta ao plano continua cancelada, com aviso; reaberta, volta a valer
	nome2 := f.Etapas[2].Nome
	txt = regOk(n.planejar(c, argsPlano{Frente: "F1", Etapas: etapas("Busca", "Ver **.md**", nome2)}))(t)
	plTem(t, txt, "F1.2 está no plano mas continua cancelada")
	regOk(c.e.reg.MudarEtapa(f.Etapas[2].ID, "aberta", ""))(t)
	arv, _, err := c.e.arvoreFrentes(c.m)
	if err != nil {
		t.Fatal(err)
	}
	if x := arv[0].Etapas; x[2].Situacao != sitAFazer || x[1].Situacao != sitAndando || x[1].Agente == 0 || x[0].Agente != 0 {
		t.Fatalf("árvore: %+v", x)
	}

	// parada
	sim := true
	regOk(n.planejar(c, argsPlano{Nome: "Menu", Parada: &sim}))(t)
	res := regOk(c.e.resumoFrentes(c.m, time.Now()))(t)
	plTem(t, res, "F1 Arquivos na tela (0 de 3) · F1.1 Ver **.md**: andando (A1)\n", "F2 Menu (0 de 0) · parada\n")
	md := plLer(t, filepath.Join(c.e.dirMissao(c.m), "missao.md"))
	plTem(t, md, "## Paradas", "### F2 Menu (0 de 0)", "### F1 Arquivos na tela (0 de 3) · plano: frentes\\F1.md", "andando (A1)\n")
	if strings.Contains(md, " <!-- x") {
		t.Error("nome virou comentário HTML")
	}
}

func TestPlanoErros(t *testing.T) {
	n, c := plBanco(t)
	falha := func(a argsPlano, parte string) {
		t.Helper()
		if _, err := n.planejar(c, a); err == nil || !strings.Contains(err.Error(), parte) {
			t.Errorf("%+v: erro %v, quero %q", a, err, parte)
		}
	}
	falha(argsPlano{}, "precisa de nome")
	falha(argsPlano{Frente: "F1"}, "ainda não tem frente")
	falha(argsPlano{Nome: strings.Repeat("á", maxNome+1)}, "use até 120")
	falha(argsPlano{Nome: "x", Etapas: []argsEtapa{{Nome: "a"}, {Nome: " \n "}}}, "etapa 2 sem nome")
	falha(argsPlano{Nome: "x", Etapas: []argsEtapa{{Nome: "Ação"}, {Nome: "b"}, {Nome: "AÇÃO"}}}, "etapas 1 e 3")
	if fs := regOk(c.e.reg.Frentes(c.m.ID))(t); len(fs) != 0 {
		t.Fatalf("recusado e gravou: %+v", fs)
	}
	regOk(n.planejar(c, argsPlano{Nome: strings.Repeat("á", maxNome)}))(t)
	falha(argsPlano{Frente: "F1"}, "nada a mudar")
	falha(argsPlano{Frente: "F9", Nome: "y"}, "há: F1")
	falha(argsPlano{Frente: "F1.2", Nome: "y"}, "o ponto é da etapa")
	for codigo, parte := range map[string]string{"F1": "como F3.2", "F1.4": "há: nenhuma", "F2.1": "há: F1"} {
		if _, err := c.e.acharEtapa(c.m, codigo); err == nil || !strings.Contains(err.Error(), parte) {
			t.Errorf("acharEtapa(%s): %v", codigo, err)
		}
	}
}

func TestPlanoMissaoMD(t *testing.T) {
	ok, nao := true, false
	aj := RegAgente{ID: 1, Papel: "ajudante", Num: 59, TaskID: 60, Estado: "vivo"}
	pronta := plTask(49, "done", plT1)
	pronta.Codigo, pronta.Nome = "049-plano", "Plano"
	pronta.Entrega = &RegEntrega{N: 2, Prova: &RegProva{Provas: []RegProvaItem{{Passou: true}, {Passou: false}}, NaoConferi: "a tela"}}
	andando := plTask(60, "delegada", plT2)
	andando.Nome = "Ver .md\n<!-- e texto"
	avulsa := plTask(52, "done", plT1)
	avulsa.Codigo, avulsa.Nome, avulsa.Pedido = "052-x", "", "Configurações\nem tela cheia"
	avulsa.Entrega = &RegEntrega{N: 1, Prova: &RegProva{Provas: []RegProvaItem{{Passou: true}}}}
	q := quadro{
		M: RegMissao{Num: 1, Nome: "Primeira missão", Objetivo: "Linha um\n\n## não é título"},
		Frentes: []RegFrente{
			{Num: 1, Nome: "Cofre", Etapas: []RegEtapa{
				{FrenteNum: 1, Num: 1, Nome: "Guardar", Estado: "feita", Nota: "conferido na tela"},
				{FrenteNum: 1, Num: 2, Nome: "Sair", Estado: "cancelada"}}},
			{Num: 3, Nome: "Arquivos na tela", Etapas: []RegEtapa{
				{ID: 31, FrenteNum: 3, Num: 1, Nome: "Plano", Estado: "aberta", Tasks: []RegEtapaTask{pronta}},
				{ID: 32, FrenteNum: 3, Num: 2, Nome: "Ver .md e texto", Estado: "aberta", Pronto: "abre", Tasks: []RegEtapaTask{andando}},
				{ID: 33, FrenteNum: 3, Num: 3, Nome: "Busca", Estado: "aberta"}}},
		},
		Perguntas: []RegPergunta{
			{Num: 1, EtapaID: 33, Texto: "Executar programas?", Recomendada: "não", Resposta: "Sim", Por: "dono", RespondidaEm: plT3},
			{Num: 2, Texto: "Abrir arquivo?", Recomendada: "sim", Resposta: "sim", Por: "prazo", RespondidaEm: plT2},
			{Num: 3, Texto: "Pausa?", Ok: &nao, Resposta: "amanhã", Por: "dono", RespondidaEm: plT2},
			{Num: 4, Texto: "Fluxo?", Ok: &ok, Por: "dono", RespondidaEm: plT2},
			{Num: 5, Texto: "Cor?", Recomendada: "azul", VenceEm: plT3},
		},
		Agentes: []RegAgente{aj},
		Avulsas: []RegEtapaTask{avulsa},
		Planos:  map[int]bool{3: true},
	}
	quero := `# M1 Primeira missão
Gerado pelo compasso a cada mudança. Não edite; anotações vão no fim, abaixo da marca.

## Objetivo
> Linha um
>
> ## não é título

## Em andamento
### F3 Arquivos na tela (0 de 3) · plano: frentes\F3.md
- [ ] F3.1 Plano: conferir
  - 049 Plano: feita, 1 de 2 provas passaram, com ressalva, tasks\049-plano\entrega-2.md
- [ ] F3.2 Ver .md e texto: andando
  - 060 Ver .md \<!-- e texto: andando (A59)
- [ ] F3.3 Busca: a fazer

## Decisões
- P1 22/12 12:00 (F3.3) Executar programas? — **Sim** (você; recomendado era não)
- P2 22/12 11:00 Abrir arquivo? — **sim** (prazo; você não respondeu)
- P3 22/12 11:00 Pausa? — **não: amanhã** (você)
- P4 22/12 11:00 Fluxo? — **sim** (você)
- P5 Cor? — em aberto; recomendado: azul; vence 22/12 12:00

## Concluídas
### F1 Cofre (1 de 1)
- [x] F1.1 Guardar: feita (conferido na tela)
- [ ] F1.2 Sair: cancelada

## Avulsas
- 052 Configurações em tela cheia: feita, 1 prova, tasks\052-x\entrega-1.md

`
	if got := q.markdown(); got != quero {
		t.Errorf("veio:\n%s", got)
	}
	arv, ps := q.arvore()
	if len(arv) != 2 || arv[1].Etapas[1].Agente != 1 || len(ps) != 2 || ps[0].Codigo != "P2" || ps[0].VenceEm != "" || ps[1].VenceEm != plT3 {
		t.Errorf("árvore: %+v %+v", arv, ps)
	}
	plTem(t, q.resumo(regOk(time.Parse(time.RFC3339, plT2))(t)), "F3 Arquivos na tela (0 de 3) · F3.1 Plano: conferir; F3.2 Ver .md e texto: andando (A59)\n",
		"pergunta aberta P5 (vence em 60 min, ", "decidida pelo prazo, conte ao dono: P2 Abrir arquivo? → sim\n", "1 frente(s) concluída(s)")
}

func TestPlanoMantemTextoAntigo(t *testing.T) {
	n, c := plBanco(t)
	arq := filepath.Join(c.e.dirMissao(c.m), "missao.md")
	refazer := func() string {
		n.atualizarMissao(c.e, c.m.ID)
		return plLer(t, arq)
	}
	// o cabeçalho antigo, sem nada do dono, some
	if err := gravarAtomico(arq, "# Limpeza\n\n\n"); err != nil {
		t.Fatal(err)
	}
	if md := refazer(); !strings.HasSuffix(md, marcaNotas+"\n") {
		t.Fatalf("cabeçalho antigo ficou:\n%s", md)
	}
	// texto do dono fica, uma vez só, e não muda nas gravações seguintes
	nota := "# Limpeza\r\n\r\nnão apagar: ligar para o João\r\n"
	if err := gravarAtomico(arq, "\ufeff"+nota); err != nil {
		t.Fatal(err)
	}
	a := refazer()
	regOk(c.e.reg.CriarTask(c.m.ID, c.a.ID, "outra"))(t)
	b := refazer()
	if !strings.HasSuffix(a, marcaNotas+"\n"+nota) || !strings.HasSuffix(b, marcaNotas+"\n"+nota) || strings.Count(b, "João") != 1 || a == b {
		t.Fatalf("antes:\n%s\ndepois:\n%s", a, b)
	}
	// sem mudança, não regrava
	antes := regOk(os.Stat(arq))(t)
	refazer()
	if depois := regOk(os.Stat(arq))(t); !os.SameFile(antes, depois) || !antes.ModTime().Equal(depois.ModTime()) {
		t.Fatal("regravou sem mudança")
	}
}

// TestPlanoHelperPrende é o outro processo de TestPlanoArquivoPreso: abre o arquivo e segura até o stdin fechar.
func TestPlanoHelperPrende(t *testing.T) {
	arq := os.Getenv("PLANO_PRENDER")
	if arq == "" {
		return
	}
	var modo uint32
	if os.Getenv("PLANO_LEITURA") != "" {
		modo = syscall.FILE_SHARE_READ
	}
	p := regOk(syscall.UTF16PtrFromString(arq))(t)
	regOk(syscall.CreateFile(p, syscall.GENERIC_READ, modo, nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0))(t)
	fmt.Println("preso")
	_, _ = io.Copy(io.Discard, os.Stdin)
	os.Exit(0)
}

func TestPlanoArquivoPreso(t *testing.T) {
	// sem leitura: nem dá para ler o que há; só com leitura: lê, mas o rename falha
	for _, leitura := range []string{"", "1"} {
		n, c := plBanco(t)
		arq := filepath.Join(c.e.dirMissao(c.m), "missao.md")
		n.atualizarMissao(c.e, c.m.ID)
		antes := plLer(t, arq)

		cmd := exec.Command(os.Args[0], "-test.run=^TestPlanoHelperPrende$")
		cmd.Env = append(os.Environ(), "PLANO_PRENDER="+arq, "PLANO_LEITURA="+leitura)
		entrada := regOk(cmd.StdinPipe())(t)
		saida := regOk(cmd.StdoutPipe())(t)
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		solto := false
		soltar := func() {
			if !solto {
				solto = true
				_ = entrada.Close()
				_ = cmd.Wait()
			}
		}
		defer soltar()
		if l := regOk(bufio.NewReader(saida).ReadString('\n'))(t); strings.TrimSpace(l) != "preso" {
			t.Fatalf("helper: %q", l)
		}

		txt := regOk(n.planejar(c, argsPlano{Nome: "Frente presa"}))(t) // a operação não falha
		plTem(t, txt, "F1 criada.")
		if err := c.e.gravarMissaoMD(c.m.ID); err == nil {
			t.Errorf("leitura=%q: gravou por cima de arquivo preso", leitura)
		}
		soltar()
		if got := plLer(t, arq); got != antes {
			t.Errorf("leitura=%q: mudou preso:\n%s", leitura, got)
		}
		if sobras := regOk(filepath.Glob(filepath.Join(c.e.dirMissao(c.m), "*.tmp")))(t); len(sobras) != 0 {
			t.Errorf("sobrou %v", sobras)
		}
		linhas, err := lerLog(c.e.Caminho, "", false, 50)
		if err != nil || !strings.Contains(strings.Join(linhas, "\n"), `"ev":"missao_md"`) {
			t.Errorf("sem registro no log: %v %v", err, linhas)
		}
		n.atualizarMissao(c.e, c.m.ID) // a próxima tentativa grava
		plTem(t, plLer(t, arq), "Frente presa")
	}
}

func TestPlanoOitentaAvulsas(t *testing.T) {
	n, c := plBanco(t)
	for i := range 80 {
		regOk(c.e.reg.CriarTask(c.m.ID, c.a.ID, fmt.Sprintf("pedido %d\ncom %s", i, strings.Repeat("texto longo ", 30))))(t)
	}
	n.atualizarMissao(c.e, c.m.ID)
	md := plLer(t, filepath.Join(c.e.dirMissao(c.m), "missao.md"))
	_, avulsas, _ := strings.Cut(md, "## Avulsas\n")
	if got := strings.Count(avulsas, ": preparada\n"); got != 80 {
		t.Fatalf("avulsas: %d\n%s", got, md)
	}
	for _, l := range strings.Split(md, "\n") {
		if len([]rune(l)) > 160 {
			t.Fatalf("linha longa: %q", l)
		}
	}
}
