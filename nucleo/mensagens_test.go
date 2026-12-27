package main

// As mensagens automáticas: sem texto do dono, saem como saíam; com texto, ele chega uma vez a quem recebe; a lista para a tela
// conta todo envio; e a chave do primeiro pedido ao orquestrador.

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// As frases que viraram constante para a tela poder mostrá-las, como eram antes: mudar uma é mudar o que a IA lê.
func TestMensagensComoEram(t *testing.T) {
	ajudante := RegAgente{Papel: "ajudante", Num: 3}
	for nome, x := range map[string][2]string{
		"aviso": {textoDoAviso("005", "done", "resumo"), "[orq:005] done — resumo"},
		"parado": {textoDoParado("A3", "parou sem entregar (x). Para ele seguir, chame c-continue."),
			"A3 parou sem entregar (x). Para ele seguir, chame c-continue."},
		"atrasado":   {abriuAtrasado, "%s abriu depois do prazo e segue trabalhando"},
		"c-close":    {fechadoAoAbrir, "%s não abriu (c-close)"},
		"sem":        {acabouSemEntregar, "%s %s sem c-deliver"},
		"dono":       {regFechadoPeloDono(ajudante), "A3 foi fechado pelo dono antes de entregar: não refaça sem falar com ele"},
		"segue":      {paradoSegue, "parou sem entregar (%s). Para ele seguir, chame c-continue."},
		"precisa":    {paradoPrecisa, "parou sem entregar (%s). Resolvido isso, chame c-continue para ele seguir."},
		"sem porquê": {paradoSemPorque, "parou, e não sei por quê: o compasso não entendeu o que o Codex gravou. Peça ao dono para olhar o terminal dele; para ele seguir, chame c-continue."},
		"não começou": {codexNaoComecou, "abriu no Codex, mas não começou: a tela dele deve estar parada numa pergunta. " +
			"Peça ao dono para olhar o terminal dele, ou c-close e delegue de novo."},
		"sem guarda": {codexSemGuarda, "não recebeu a task: os hooks do compasso não rodaram no Codex dele, e sem eles o git commit não fica negado. " +
			"Chame c-close e delegue de novo em outra cli. Se repetir, conte ao dono: pode ser uma versão nova do Codex."},
		"demora":        {demoraNaFila, "%s espera há %s para abrir: %s. Ele continua na fila.%s"},
		"libera":        {quemLiberaEspaco, " Já entregaram e seguem abertos: %s. O c-close deles libera espaço."},
		"teto":          {foiParaCodex + semFazerNada, "Foi para o Codex, como está marcado na tabela, %s Você não precisa fazer nada."},
		"teto, os dois": {naoFoiParaCodex, ". Pela tabela ele pode ir para o Codex, mas não agora: %s. Abre no que liberar primeiro"},
		"teto, claude":  {ficouNoClaude, "Abriu no Claude mesmo %s, porque o Codex não podia: %s"},
		"cabe":          {reciboDaConta, "A task deve gastar até %d%% das 5 horas do Codex, e sobravam %d%% até o teto"},
		"não cabe":      {naoCabeNoCodex, "não cabe no Codex agora: %s"},
		"não continuou": {naoContinuouNaVolta, "não continuou depois que o limite voltou: %s"},
		"barrada":       {continuacaoBarrada, "compasso: a task deste ajudante já acabou, por isso ele não continuou sozinho. Para seguir, escreva aqui."},
		"venceu": {avisoVenceu, "%s venceu sem resposta do dono (%s). Não é resposta dele: é o prazo que ele deixou ligado no compasso. " +
			"Siga com a recomendada: %s. Comece a sua próxima mensagem ao dono dizendo o que foi decidido sem ele. Se ele já respondeu na conversa, vale a resposta dele: grave com c-ask."},
		"proposta":   {propostaDoAjudante, "%s propôs um workflow; ainda não vale. %s O texto inteiro: c-workflow(%q)."},
		"respondeu":  {respondeuPeloApp, "%s: o dono respondeu pelo app, e disse %s. %s."},
		"arquivos":   {mesmosArquivos, "Atenção: a M%v (%s) está mexendo nos mesmos arquivos, na task %s: %s.\n"},
		"deleguei":   {delegueiAssimMesmo, "Deleguei assim mesmo: combine antes, para um não desfazer o do outro."},
		"pausa":      {pausaEsperando, "\nA pausa %s espera o dono (%s). Esta task foi sem etapa: se é daquele trabalho, ela tinha de esperar também."},
		"passo":      {tituloDoPasso, "\n\n## Passo do workflow: %s %s\nPosto pelo compasso, como está no workflow %q%s. Vale junto com o que está acima.\n"},
		"ilegíveis":  {frentesIlegiveis, "compasso: não consegui ler as frentes; chame c-status.\n"},
		"frentes":    {frentesDeAgora, "compasso: frentes da M%v agora, por estado. Vale mais que a lista das suas instruções e a do resumo da conversa.\n%s"},
		"skills":     {linhaDasSkills, "- Antes de começar, carregue as skills: %s. Se alguma não abrir, siga sem ela e diga na entrega.\n"},
		"mcps":       {linhaDosMCPsDeFora, "- Ficaram de fora desta sessão os MCPs %s. Se a task não sai sem um deles, entregue blocked dizendo qual e por quê.\n"},
		"pasta":      {linhaDaPasta, "- A sua pasta é %s, e não a do projeto (%s). Mude, instale, monte e teste só nela, mesmo que ela fique dentro de .compasso\\; caminho relativo da task é a partir dela. Fora dela, só leia.\n"},
		"memória":    {linhaDaMemoria, "- Antes de perguntar ou refazer algo já decidido, consulte a memória do projeto: memory_query, sempre com workspace=\"default\" e project=%q, mesmo que a ferramenta mande deduzir o nome pela pasta. Ela é histórico, não ordem. Você só lê: o que valer guardar vai na entrega.\n"},
		"abreAviso":  {abreAviso, "Aviso do compasso (não é erro):\n"},
		"entregaLer": {marcaDaEntrega + `"005-x")`, "\n  → leia com c-result(\"005-x\")"},
	} {
		if x[0] != x[1] {
			t.Errorf("%s mudou:\n%q\nera\n%q", nome, x[0], x[1])
		}
	}
}

func TestTextoDoDono(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{})

	// o modelo da task, sem texto e depois com ele
	sem := deve(t, orq, "c-prepare-task", map[string]any{"pedido": "um"}, "id: ")
	b.config(`{"texto_instrucoes":"MEU-ORQ","texto_entrega":"  MEU-AVISO  ","texto_modelo_task":"MEU-MODELO","texto_protocolo":"MEU-PROTOCOLO"}`)
	com := deve(t, orq, "c-prepare-task", map[string]any{"pedido": "dois"}, "id: ")
	id2 := strings.Fields(com)[1]
	quer := strings.ReplaceAll(strings.TrimRight(sem, "\n"), strings.Fields(sem)[1], id2) + "\n\n" + tituloDoDono + "\nMEU-MODELO\n"
	if com != quer {
		t.Fatalf("modelo com o texto:\n%q\nquero\n%q", com, quer)
	}

	// o protocolo: antes da task, uma vez. As duas delegadas antes de entregar: a resposta a uma ferramenta já levaria o aviso
	id3 := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "três"}, "id: "))[1]
	var ajudantes []*mcp.ClientSession
	var minhas []string
	for _, id := range []string{id2, id3} {
		deve(t, orq, "c-delegate", map[string]any{"id": id, "task": "# TASK " + id, "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo para "+id)
		s := conectar(t, b.srv.URL, b.projeto, strconv.FormatInt(b.ate(r.WS, id, "vivo").ID, 10))
		ajudantes, minhas = append(ajudantes, s), append(minhas, deve(t, s, "c-my-task", map[string]any{}, "# TASK "+id))
	}
	if strings.Count(minhas[0], "MEU-PROTOCOLO") != 1 || !strings.Contains(minhas[0], "o orquestrador fecha.\n\n"+tituloDoDono+"\nMEU-PROTOCOLO\n\n# TASK "+id2) {
		t.Fatalf("protocolo com o texto:\n%s", minhas[0])
	}

	// o aviso de entrega: duas de uma vez, o texto uma só, no fim, fora do registro e fora do resumo da conversa
	for _, s := range ajudantes {
		deve(t, s, "c-deliver", map[string]any{"estado": "done", "resumo": "feito"}, "Entregue")
	}
	gravados := b.pendentes(r.WS, r.Agente)
	if len(gravados) != 2 || strings.Contains(strings.Join(gravados, ""), "MEU-") {
		t.Fatal("o texto do dono foi gravado no aviso:", gravados)
	}
	aviso := b.aviso(r.WS, r.Agente)
	if strings.Count(aviso, "MEU-AVISO") != 1 || !strings.HasSuffix(aviso, "\")\n\n"+tituloDoDono+"\nMEU-AVISO\n") || strings.Count(aviso, marcaDaEntrega) != 2 {
		t.Fatalf("aviso de entrega:\n%q", aviso)
	}
	if resumo := resumoAviso(aviso); strings.Contains(resumo, "MEU-AVISO") || strings.Contains(resumo, "Acréscimo") || !strings.Contains(resumo, "Tarefa ") {
		t.Fatalf("resumo na conversa: %q", resumo)
	}

	// aviso sem entrega não leva o texto da entrega
	id4 := strings.Fields(deve(t, orq, "c-prepare-task", map[string]any{"pedido": "quatro"}, "id: "))[1]
	deve(t, orq, "c-delegate", map[string]any{"id": id4, "task": "# x", "cli": "claude", "modelo": "haiku", "effort": "low"}, "abrindo para")
	b.encerrar(r.WS, b.ate(r.WS, id4, "vivo").ID)
	if x := b.aviso(r.WS, r.Agente); strings.Contains(x, "MEU-") || !strings.Contains(x, "sem_entrega") {
		t.Fatalf("aviso de fim: %q", x)
	}

	// as instruções do orquestrador: no fim, uma vez
	b.encerrar(r.WS, r.Agente)
	r2, _ := b.orq(pedidoOrq{DoZero: true})
	md := conteudo(t, filepath.Join(r2.Dir, "prompt.md"))
	if strings.Count(md, "MEU-ORQ") != 1 || !strings.HasSuffix(md, "\n\n"+tituloDoDono+"\nMEU-ORQ\n") {
		t.Fatalf("instruções:\n%s", md[max(0, len(md)-600):])
	}

	// limite de tamanho, e só em branco é sem texto
	if cod, x := b.mudar(`{"texto_entrega":"` + strings.Repeat("é", maxTextoDono+1) + `"}`); cod != 400 || !strings.Contains(x, "até 2000 letras") {
		t.Fatal(cod, x)
	}
	b.config(`{"texto_entrega":"` + strings.Repeat("é", maxTextoDono) + `"}`)
	if noFimDoDono("igual\n", " \n ") != "igual\n" || blocoDoDono("") != "" {
		t.Fatal("texto em branco mudou a mensagem")
	}
}

func TestPedirSituacaoDesligada(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	if !configPadrao.PedirSituacao || configSegura().PedirSituacao {
		t.Fatal("o padrão é ligada, e sem config que se leia não se gasta")
	}
	b.config(`{"pedir_situacao":false}`)
	temPergunta := func(args []string) bool { return strings.HasPrefix(args[len(args)-1], "Voce e o O1") }
	esperaNoComeco := func(dir string) bool {
		var st struct {
			Hooks map[string][]struct{ Hooks []hookComando }
		}
		if err := lerJSON(filepath.Join(dir, "settings.json"), &st); err != nil {
			t.Fatal(err)
		}
		return len(st.Hooks["SessionStart"]) == 2 && slices.Contains(st.Hooks["SessionStart"][1].Hooks[0].Args, "aguardar")
	}

	r, orq := b.orq(pedidoOrq{Objetivo: "Um objetivo", Missao: "Nova"})
	if temPergunta(r.Comando.Args) || !esperaNoComeco(r.Dir) {
		t.Fatalf("abriu pedindo, ou sem quem espere aviso: %q", r.Comando.Args)
	}
	sessao := r.Comando.Args[1]
	// o Claude avisa a sessão, mas sem fala não grava a conversa; fechado assim, abre de novo em vez de recusar
	trans := filepath.Join(b.n.Casa, ".claude", "projects", "p", sessao+".jsonl")
	if cod, corpo := b.post("/interno/sessao?ws="+r.WS+"&agente="+strconv.FormatInt(r.Agente, 10),
		map[string]string{"hook_event_name": "SessionStart", "session_id": sessao, "transcript_path": trans, "source": "startup"}); cod > 299 {
		t.Fatal(cod, corpo)
	}
	b.n.firmar(b.n.abertura(b.reg(r.WS), r.Agente))
	b.matar(r.Agente)
	b.espera(r.WS, r.Agente, "encerrado")
	b.n.fila.Wait()
	r2, _ := b.orq(pedidoOrq{})
	if r2.Comando.Args[0] != "--session-id" || r2.Comando.Args[1] == sessao || temPergunta(r2.Comando.Args) {
		t.Fatalf("reaberto sem conversa: %q", r2.Comando.Args)
	}

	// a entrega chega a quem abriu calado
	id := b.delegar(orq, "Fazer")
	aj := b.ate(r.WS, id, "vivo")
	deve(t, conectar(t, b.srv.URL, b.projeto, strconv.FormatInt(aj.ID, 10)), "c-deliver", map[string]any{"estado": "done", "resumo": "pronto"}, "Entregue")
	trans = b.sessao(r.WS, r.Agente, r2.Comando.Args[1], "startup")
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:001] done") {
		t.Fatalf("aviso a quem abriu calado: %q", x)
	}

	// com conversa gravada e algo a tratar (ajudante de pé), retoma a mesma, ainda calado; o pendente chega ao abrir
	b.encerrar(r.WS, aj.ID)
	id2 := b.delegar(orq, "Outra")
	aj2 := b.ate(r.WS, id2, "vivo")
	b.encerrar(r.WS, r.Agente)
	b.encerrar(r.WS, aj2.ID)
	r3, _ := b.orq(pedidoOrq{})
	if r3.Comando.Args[0] != "--resume" || r3.Comando.Args[1] != r2.Comando.Args[1] || temPergunta(r3.Comando.Args) || !esperaNoComeco(r3.Dir) {
		t.Fatalf("retomada calada: %q (%s)", r3.Comando.Args, trans)
	}
	if x := b.aviso(r.WS, r.Agente); !strings.Contains(x, "[orq:002] sem_entrega") {
		t.Fatalf("o que ficou pendente: %q", x)
	}

	// religada, volta a pedir
	b.encerrar(r.WS, r.Agente)
	b.config(`{"pedir_situacao":true}`)
	r4, _ := b.orq(pedidoOrq{DoZero: true})
	if !temPergunta(r4.Comando.Args) {
		t.Fatalf("ligada: %q", r4.Comando.Args)
	}
}

func TestListaDasMensagens(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	var r respostaMensagens
	b.ler("/api/mensagens", &r)
	if r.MaxTexto != maxTextoDono || len(r.Itens) < 30 {
		t.Fatal(r.MaxTexto, len(r.Itens))
	}
	ids, campos := map[string]bool{}, []string{}
	for _, m := range r.Itens {
		if ids[m.ID] || m.Nome == "" || m.Quando == "" || (m.Para != paraOrquestrador && m.Para != paraAjudante) ||
			!slices.Contains([]string{usoAbre, usoAcorda, usoJunto, usoNada}, m.Uso) {
			t.Errorf("mensagem torta: %+v", m)
		}
		ids[m.ID] = true
		if (m.Campo == "") == (m.Fixa == "") {
			t.Errorf("%s: ou aceita texto ou diz por que é fixa", m.ID)
		}
		if m.Campo != "" {
			campos = append(campos, m.Campo)
		}
		for _, x := range m.Textos {
			var inteiro strings.Builder
			for _, p := range x.Pedacos {
				inteiro.WriteString(p.Texto)
			}
			// marca mal fechada, número no lugar errado ou frase sem o valor
			if s := inteiro.String(); s == "" || strings.ContainsAny(s, "⟦⟧¦") || strings.Contains(s, "%!") || strings.Contains(s, "{{") ||
				strings.Contains(s, "%s") || strings.Contains(s, "%q") {
				t.Errorf("%s (%s): %q", m.ID, x.Caso, s)
			}
		}
	}
	// as que aceitam são exatamente as opções que existem
	var doDono map[string]any
	j, _ := json.Marshal(textosDoDono{})
	_ = json.Unmarshal(j, &doDono)
	slices.Sort(campos)
	if quer := slices.Sorted(maps.Keys(doDono)); !slices.Equal(campos, quer) {
		t.Fatalf("campos na lista: %q, opções: %q", campos, quer)
	}
	for _, nome := range campos {
		if (&textosDoDono{}).textoDoDono(nome) == nil {
			t.Error("sem campo para", nome)
		}
	}
}

// envios: cada lugar do código que manda algo a uma IA, com quantas vezes manda e em que linha da lista isso aparece. Envio novo
// reprova aqui: ponha a mensagem em mensagens_lista.go e declare. "repasse" só leva adiante o que outro montou.
var envios = map[string]struct {
	vezes int
	ids   string
}{
	"Registro.Entregar":        {1, "entrega"},
	"Registro.CriarMensagem":   {1, "repasse"},
	"Registro.AvisarVolta":     {1, "limite-voltou"},
	"regAviso":                 {1, "repasse"},
	"Registro.AvisarParado":    {1, "repasse"},
	"Registro.Ola":             {1, "atrasado"},
	"Registro.Falhou":          {3, "nao-abriu"},
	"regFalhar":                {1, "repasse"},
	"Registro.pedirFechar":     {2, "fechou"},
	"Registro.AvisarNaoVoltou": {1, "nao-voltou"},
	"Nucleo.seguirPausado":     {1, "continue"},
	"Registro.Encerrar":        {1, "fechou"},
	"Registro.TirarDaFila":     {1, "saiu-fila"},
	"Registro.AvisarDemora":    {1, "repasse"},
	"Registro.ResponderOk":     {1, "repasse"},
	"Registro.VencerPergunta":  {1, "venceu"},
	"Nucleo.vigiarInicio":      {1, "codex"},
	"Nucleo.conferirGuarda":    {1, "codex"},
	"Nucleo.continuar":         {1, "continue"},
	"Nucleo.avisarDemora":      {1, "demora"},
	"Nucleo.fecharNaFila":      {1, "saiu-fila"},
	"Nucleo.esvaziarFilaDoApp": {1, "saiu-fila"},
	"Nucleo.reconciliarFila":   {1, "saiu-fila"},
	"Nucleo.sairDaFila":        {1, "repasse"},
	"Nucleo.mudouLimite":       {1, "limite-parou"},
	"Nucleo.avisarDoParado":    {1, "repasse"},
	"Nucleo.avisarVolta":       {1, "limite-voltou"},
	"Nucleo.acordarNaVolta":    {2, "siga nao-continuou"},
	"Nucleo.avisarParado":      {1, "parou limite-parou"},
	"Nucleo.proporWorkflow":    {1, "proposta"},
	"Nucleo.chamarPeloDono":    {1, "dono-chamou"},
	"Nucleo.registrarOk":       {1, "resposta-app"},
	"Nucleo.Handler":           {1, "barrada"},
	"respostaRecusa":           {1, "recusa"},
	"hookDoCodex":              {1, "recusa-codex"},
	"regSemEntrega":            {1, "repasse"},
	"memoria.FimDeSessao":      {1, "repasse"}, // não é mensagem: o motivo do fim, à memória
}

// TestEnvioNovoEntraNaLista conta, no código, quem chama as funções que mandam e quem responde a um hook com texto. Não vê o
// que o compasso junta à resposta de uma ferramenta ou a um comando: esses, ponha na lista à mão.
func TestEnvioNovoEntraNaLista(t *testing.T) {
	mandam := []string{"regAviso", "regMensagem", "CriarMensagem", "AvisarVolta", "AvisarParado", "avisarDoParado", "AvisarDemora",
		"TirarDaFila", "sairDaFila", "ResponderOk", "regFalhar", "regSemEntrega"}
	chaves := []string{`"reason"`, `"message"`, `"permissionDecisionReason"`, `"additionalContext"`, `"systemMessage"`}
	arqs, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	achou := map[string]int{}
	fs := token.NewFileSet()
	for _, arq := range arqs {
		if strings.HasSuffix(arq, "_test.go") {
			continue
		}
		f, err := parser.ParseFile(fs, arq, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range f.Decls {
			fn, ok := d.(*ast.FuncDecl)
			if !ok {
				continue
			}
			nome := fn.Name.Name
			if fn.Recv != nil {
				tipo := fn.Recv.List[0].Type
				if p, ok := tipo.(*ast.StarExpr); ok {
					tipo = p.X
				}
				if id, ok := tipo.(*ast.Ident); ok {
					nome = id.Name + "." + nome
				}
			}
			ast.Inspect(fn, func(x ast.Node) bool {
				switch x := x.(type) {
				case *ast.CallExpr:
					chamada := ""
					switch f := x.Fun.(type) {
					case *ast.Ident:
						chamada = f.Name
					case *ast.SelectorExpr:
						chamada = f.Sel.Name
					}
					// o acordar de um sinal (sem texto) não manda nada
					if slices.Contains(mandam, chamada) || chamada == "acordar" && len(x.Args) > 0 {
						achou[nome]++
					}
				case *ast.KeyValueExpr:
					if k, ok := x.Key.(*ast.BasicLit); ok && slices.Contains(chaves, k.Value) {
						achou[nome]++
					}
				}
				return true
			})
		}
	}
	var r respostaMensagens
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.ler("/api/mensagens", &r)
	for nome, n := range achou {
		if x := envios[nome]; x.vezes != n {
			t.Errorf("%s manda %d vez(es) a uma IA, e o declarado é %d: ponha a mensagem nova em mensagens_lista.go e declare em envios (mensagens_test.go)", nome, n, x.vezes)
		}
	}
	for nome, x := range envios {
		if achou[nome] == 0 {
			t.Errorf("%s não manda mais nada: tire de envios", nome)
		}
		for _, id := range strings.Fields(x.ids) {
			if id != "repasse" && !slices.ContainsFunc(r.Itens, func(m mensagemAuto) bool { return m.ID == id }) {
				t.Errorf("%s: a mensagem %q sumiu da lista", nome, id)
			}
		}
	}
}
