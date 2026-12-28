package main

// O contrato entre o servidor e a tela: os arquivos de testdata\contrato, gerados daqui a partir do código de verdade e
// lidos também por app\src\test\contrato.test.ts. Se um lado mudar um campo sem o outro, um dos dois testes falha.
//   - um arquivo por resposta (exemplos), com todos os campos preenchidos;
//   - pedidos.json: o que cada POST do app lê do corpo, tirado do código das rotas;
//   - regras.json e precisa.json: as regras que os dois lados repetem.

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

var regravarContrato = flag.Bool("regravar-contrato", false, "grava de novo os arquivos de testdata\\contrato")

const comoRegravar = `
Foi de propósito? Mude também o outro lado (o app lê estes arquivos em app\src\test\contrato.test.ts) e grave de novo:
    cd nucleo; go test . -run TestContrato -regravar-contrato
Depois rode os testes do app: eles dizem o que a tela ainda não acompanhou.`

const (
	wsContrato    = "0f8f0000-0000-4000-8000-000000000001"
	pastaContrato = `C:\Projetos\loja`
)

func horaContrato(minuto int) time.Time { return time.Date(2026, 1, 2, 10, minuto, 0, 0, time.UTC) }

// ---------- os exemplos ----------

// exemplos: cada resposta que a tela lê, pelo nome do arquivo. Todo campo tem de aparecer preenchido em algum lugar dela.
func exemplos() map[string]any {
	sim := true
	modelos := ModelosIA{Padrao: "opus", LidaEm: "2026-01-02T10:00:00Z", Versao: "9.9.9", Lista: []ModeloIA{
		{ID: "opus", Nome: "Opus", Hoje: "Opus 9", Frase: "Inventada.", Efforts: []string{"low", "high"}, Effort: "high", Fora: true, Fixo: true}}}
	problemas := []Problema{{Linha: 3, Pergunta: 1, Passo: 2, Campo: "faz", Texto: "falta dizer o que fazer"}}
	item := ItemWorkflow{Nome: "Vendas", Origem: origemDono, Arquivo: `C:\wf\vendas.yaml`, Versao: "abc123", Texto: "nome: Vendas",
		Workflow: Workflow{Formato: 1, Nome: "Vendas", Entrega: "o total", Perguntas: []PerguntaWorkflow{{"Qual mês?", "o atual"}},
			Passos: []PassoWorkflow{{Nome: "Somar", Area: "dados", Quem: "ajudante", Junto: true, ParaCada: "loja", Modelo: "opus", Effort: "high",
				Skills: []string{"dataviz"}, Faz: "soma tudo", Entrega: "a soma", Pronto: []string{"bate com o caixa"}, Pausa: "Posso seguir?"}}},
		Problemas: Problemas{problemas, problemas}, Encoberto: origemProjeto, Comentarios: true}
	doTime := itemTimeHTTP{"vendas", "abc123", TimePronto{Formato: 1, Nome: "Vendas", Serve: "o total", Projeto: pastaContrato,
		Orquestrador: OrqDoTime{"opus", "high"}, Membros: []MembroTime{{Nome: "Somar", Faz: "soma tudo", CLI: usoClaude, Modelo: "sonnet", Effort: "high",
			Depois: true, Muda: []string{`dados`}, Skills: []string{"dataviz"}, Agente: "revisor", MCPs: []string{"notas"}}}}, "não li", true}
	fonte := fonteCobranca{usoClaude, "projeto", pastaContrato + `\.claude\settings.json`}
	outra := fonteCobranca{usoCodex, "pessoa", `C:\Users\alguem\.codex\config.toml`}
	comando := comandoJSON{`C:\claude\claude.exe`, []string{"--resume", "x"}, []string{"COR=azul"}, pastaContrato}
	escolha := escolhaModelo{Modelo: "opus", Effort: "high", PadraoMudou: true, NaoGuardei: "não guardei o padrão"}
	contas := contasProjeto{Vivos: 4, Trabalham: 2, Parados: 1, Precisam: 1}

	return map[string]any{
		"mensagens": respostaMensagens{MaxTexto: maxTextoDono, Itens: []mensagemAuto{{ID: "entrega", Para: paraOrquestrador, Nome: "Ajudante entregou",
			Quando: "Quando entrega.", Uso: usoAcorda, Campo: "texto_entrega", Custo: "Gasta.", Fixa: "É fixa.", Desligada: true,
			Textos: []textoMensagem{{Caso: "Pronto", Pedacos: []pedacoMensagem{{Texto: "A3", Nome: "ajudante"}}}}}}},
		"arvore": exemploArvore(),
		"projetos": map[string]any{"itens": []projetoJSON{
			{WS: wsContrato, Nome: "loja", Caminho: pastaContrato, UsadoEm: "2026-01-02T10:00:00Z", Existe: true, Aberto: true, Contas: &contas},
			{WS: "0f8f0000-0000-4000-8000-000000000002", Nome: "site", Caminho: `C:\Projetos\site`, UsadoEm: "2026-01-01T10:00:00Z", Motivo: pastaSemAcesso, Erro: "não li"}}},
		"projeto-conferido": pastaConferida{Caminho: pastaContrato, Nome: "loja", WS: wsContrato, Era: `D:\loja`, Existe: true, Motivo: pastaSumiu,
			Recusa: "Essa pasta não serve.", Instalado: true, Grava: []gravaJSON{{".mcp.json", "acrescenta"}}},
		"projeto-aberto": projetoAberto{wsContrato, "loja", pastaContrato, "M3", true},
		"config":         exemploConfig(modelos),
		"extras": respostaExtras{[]ItemExtra{{Tipo: extraMCP, Nome: "plugin:ajuda:notas", Origem: mcpDePlugin, Plugin: "ajuda@loja",
			Descricao: "Inventado.", Ligado: true, Preso: "não muda", Erro: "não abriu", Tokens: 24, ForaDoAjudante: true, DesligadoNoClaude: true,
			TodoAjudante: true, TodoAjudantePreso: "vai sempre"}},
			map[string]string{parteSkills: "demorou", partePlugins: "não listou", parteMCPs: "não li"}, "2026-01-02T10:00:00Z"},
		"decisor": listaDecisor{[]servicoNaTela{{ID: "typesafe", Nome: "TypeSafe", TemChave: true},
			{ID: "openrouter", Nome: "OpenRouter", Erro: errChaveFechada.Error()}}},
		"voz": chaveVozTela{TemChave: true, Erro: errChaveFechada.Error()},
		"uso": respostaUso{Ligado: true, Lendo: true, Teto5h: 80, TetoSemana: 85, IAs: []usoNaTela{
			{UsoIA{IA: usoClaude, Janelas: []JanelaUso{{janela5h, "Opus", 42.5, horaContrato(30)}}, UsoPago: &sim, Quando: horaContrato(0), Velha: true}, 70, 75},
			{UsoIA{IA: usoCodex, Conta: "codex-2-7f3a", SemLeitura: "não está conectado", Ausente: true}, 60, 65}},
			Contas: []usoNaTela{{UsoIA{IA: usoClaude, Conta: "claude-2-7f3a", Janelas: []JanelaUso{{janela5h, "Opus", 12.5, horaContrato(40)}}, UsoPago: &sim,
				Quando: horaContrato(1), Velha: true, SemLeitura: "Sem leitura", Ausente: true}, 50, 55}}},
		"cobranca": respostaCobranca{[]campoPago{{fonte, "env.ANTHROPIC_API_KEY", cobraChave, true}}, []naoLido{{outra, "está na rede: não li"}}},
		"abrir-claude": aberturaClaude{escolha, modosPermissao[permissaoEdicoes], true,
			opcoesClaude(Config{ClaudeVerbose: true, ClaudeAssinar: true}), []string{`CLAUDE_CONFIG_DIR=C:\contas\claude-2-7f3a`}},
		"abrir-outra":     aberturaIA{escolha, []string{"-m", "x"}, []string{`CODEX_HOME=C:\contas\codex-2-7f3a`}, "abriu sem o idioma"},
		"modelos":         respostaModelos{modelos, []string{"Opus"}, true, "a lista pode ser velha"},
		"workflows":       listaWorkflows{[]ItemWorkflow{item}, []WorkflowApagado{{"Compras", origemDono, "20260102", horaContrato(0)}}, true, "não li uma pasta"},
		"propostas":       listaPropostas{[]propostaHTTP{{ItemProposta{item, "def456"}, "M1", "P12", "A3"}}, "não li outra pasta"},
		"workflow-copias": []CopiaWorkflow{{"20260102", horaContrato(0), "nome: Vendas"}},
		"times": listaTimes{[]itemTimeHTTP{doTime}, []propostaTimeHTTP{{doTime, "def456", "M1", "P12", "O2"}}, doTime.Time, pastaContrato,
			tokensAbertura, []string{"dataviz"}, []string{"notas"}, map[string]string{usoCodex: "o Codex está desligado"}, true, "as 5 horas do Claude estão em 92%", "não li uma pasta"},
		"time-de-missao": timeDeMissao{doTime.Time, []string{"Ficou de fora Somar: falhou."}, []avisoDeCampo{{1, "skills", "a skill sumiu não está nesta máquina"}}},
		"recusa-time": corpoDe(func(w http.ResponseWriter) {
			responderTime(w, nil, erroNoCampo{2, "muda", "site também é de Textos"})
		}),
		"recusa-membro": corpoDe(func(w http.ResponseWriter) {
			responder(w, nil, erroDoMembro{"Somar", errors.New("o Codex está desligado")})
		}),
		"recusa-conta":         recusaDaConta(),
		"recusa-tirar":         recusaDeTirar(),
		"recusa":               corpoDe(func(w http.ResponseWriter) { responder(w, nil, erroCampo{"effort", "este modelo não tem esforço"}) }),
		"recusa-workflow":      corpoDe(func(w http.ResponseWriter) { responderWorkflowHTTP(w, nil, erroWorkflow(problemas)) }),
		"orquestrador":         respostaOrq{wsContrato, "loja", 7, "O2", 3, "loja-M3-O2", "Orquestrador", pastaContrato + `\.compasso`, comando, false},
		"orquestrador-pausado": respostaPausada{wsContrato, 3, true},
		"pode-pausar":          podePausarJSON{Agente: 5, Pode: true, Codigo: "trabalhando", Motivo: "A3 está trabalhando", Memoria: 314572800, Processos: 9},
		"evento-abrir":         eventoJSON{"abrir", wsContrato, 9, "loja-M3-A4", 3, &comando},
		"evento-navegador": eventoNavegador{"navegador", wsContrato, 9, &pedidoNavegador{7, "agir", "A4", 3,
			argsNavAgir{[]passoNavegador{{"digitar", "e12", "Maria", "senha", 5}}, "texto"}}},
	}
}

// corpoDe: o JSON que a função de verdade responde.
func corpoDe(f func(http.ResponseWriter)) (v map[string]any) {
	w := httptest.NewRecorder()
	f(w)
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
		panic(err)
	}
	return v
}

// recusaDaConta leva também o código HTTP: é por ele que a tela sabe que não deve abrir o Claude avulso assim mesmo.
func recusaDaConta() map[string]any {
	w := httptest.NewRecorder()
	responder(w, nil, Config{Contas: map[string][]ContaIA{usoClaude: {{ID: "claude-2-7f3a", Nome: "Pessoal"}}}}.loginNaoServe(usoClaude, "claude-2-7f3a", false))
	return map[string]any{"status": w.Code, "corpo": json.RawMessage(w.Body.Bytes())}
}

// recusaDeTirar traz a lista que a tela mostra, com quem está aberto na conta.
func recusaDeTirar() map[string]any {
	w := httptest.NewRecorder()
	responder(w, nil, recusaDeAbertos([]abertoNaConta{{qualAgente: qualAgente{wsContrato, 3}, Nome: "A1 da M3 (loja)", SemEntrega: true}}))
	return map[string]any{"status": w.Code, "corpo": json.RawMessage(w.Body.Bytes())}
}

func exemploArvore() arvore {
	const antes, depois = "2026-01-02T10:00:00Z", "2026-01-02T11:00:00Z"
	aj := func(id int64, task, estado string) arvoreAgente {
		return arvoreAgente{ID: id, Codigo: fmt.Sprintf("A%d", id), Nome: "Ajudante", Papel: "ajudante", Estado: estado, Terminal: "app",
			SessaoNome: fmt.Sprintf("loja-M3-A%d", id), Pai: 2, Task: task, CriadoEm: antes}
	}
	travou, naFila, saiu, fechado, sozinho := aj(3, "001-a", "vivo"), aj(4, "002-b", "abrindo"), aj(5, "003-c", "falhou"), aj(6, "004-d", "encerrado"), aj(7, "", "vivo")
	travou.Modelo, travou.Effort, travou.PID, travou.AbertoEm, travou.Pasta = "opus", "high", 1234, antes, `C:\copias\a`
	travou.Escolha = "Linha: Telas, 92% (Jev). Segunda: Textos, 5%"
	travou.CLI, travou.Membro = usoCodex, "Somar"
	naFila.Fila = &arvoreFila{Posicao: 2, Motivo: motivoLimiteCodex, Desde: depois, Demorou: true, Volta: depois, Porque: "não cabe no Codex agora"}
	saiu.NaoAbriu, saiu.FimEm = "dono", depois
	fechado.FechamentoPedido, fechado.Motivo, fechado.FimEm = true, "app", depois
	sozinho.Reaberto, sozinho.Limite = true, &arvoreLimite{Situacao: limiteEsperando, Volta: depois, Sozinho: true}
	agentes := []arvoreAgente{
		{ID: 1, Codigo: "O1", Papel: "orquestrador", Estado: "encerrado", CriadoEm: antes, FimEm: depois, Anterior: true},
		{ID: 2, Codigo: "O2", Papel: "orquestrador", Estado: "vivo", CriadoEm: antes, AbertoEm: antes, ParadoDesde: depois}, travou, naFila, saiu, fechado, sozinho}
	for i, situacao := range []string{limiteEnter, limiteParou, limiteCancelada} {
		preso := aj(int64(8+i), "", "vivo")
		preso.Limite = &arvoreLimite{Situacao: situacao}
		agentes = append(agentes, preso)
	}
	pergunta, abrindo := aj(11, "", "vivo"), aj(12, "", "vivo")
	pergunta.Esperando, pergunta.Pergunta, pergunta.EsperandoDesde, pergunta.Trava = true, "Posso apagar?", depois, "incerto"
	abrindo.Trava = "abrindo"
	interrompido, trabalhando, pausado := aj(13, "005-e", "encerrado"), aj(14, "", "vivo"), aj(15, "006-f", "encerrado")
	interrompido.Motivo, interrompido.FimEm = "app", depois
	pausado.FimEm, pausado.Pausado = depois, &arvorePausado{Desde: depois, Falha: porqueNaoAbriu["prazo"], Avisos: 2}
	etapas := []arvoreEtapa{}
	for i, s := range []string{sitAFazer, sitAndando, sitTravou, sitEsperando, sitConferir, sitFeita, sitCancelada} {
		etapas = append(etapas, arvoreEtapa{fmt.Sprintf("F1.%d", i+1), "Etapa", s, 3})
	}
	return arvore{WS: wsContrato, Nome: "loja", Caminho: pastaContrato, Missoes: []arvoreMissao{{
		Codigo: "M3", Nome: "Vendas", Estado: estadoArquivada, ArquivadaEm: depois, Guardavel: true, Contas: &contasDaMissao{"claude-2-7f3a", "codex-2-7f3a"}, Agentes: append(agentes, pergunta, abrindo, interrompido, trabalhando, pausado),
		Tasks: []arvoreTask{
			{Codigo: "001-a", Nome: "Somar", Pedido: "some", Estado: "blocked", Motivo: "parou", Resumo: "Qual mês?", EntregueEm: depois, Prova: &arvoreProva{3, 2, true}},
			{Codigo: "002-b", Estado: "delegada"}, {Codigo: "003-c", Estado: "sem_entrega"}, {Codigo: "004-d", Estado: "done"}, {Codigo: "005-e", Estado: "sem_entrega"},
			{Codigo: "006-f", Estado: "delegada"}},
		Time: &arvoreTime{Nome: "Vendas", Erro: "não li o time.json", Membros: []arvoreMembro{
			{Nome: "Somar", CLI: usoCodex, Modelo: "gpt-9", Effort: "low", Agente: 3},
			{Nome: "Conferir", CLI: usoClaude, Modelo: "opus", Effort: "high", Depois: true, Chamar: true, Falha: "o Claude está desligado"},
			{Nome: "Escrever", CLI: usoClaude, Modelo: "sonnet", Effort: "high", Abre: true}}},
		Frentes: []arvoreFrente{{"F1", "Somar as vendas", true, estEsperando, "testar a soma", etapas}},
		Perguntas: []arvorePergunta{
			{Codigo: "P1", Texto: "Qual cor?", VenceEm: depois},
			{Codigo: "P2", Texto: "Azul?", Por: "prazo", SoDono: true, Resposta: "azul", NaoVista: true},
			{Codigo: "P3", Texto: "Posso seguir?", Tipo: "pausa", Frente: "F1"}},
	}}}
}

// exemploConfig é escrito à mão, e não tirado do padrão: mudar um padrão não muda o contrato.
func exemploConfig(m ModelosIA) Config {
	return Config{BypassOrquestrador: true, PerguntaPrazoLigado: true, PerguntaPrazoS: 60, AbrirMissaoEm: "conversa",
		FilaLigada: true, FilaMemoriaPct: 10, FilaProcessadorPct: 60, FilaAvisoS: 900, LimiteContinuar: true, LimiteAvisar: true, PausadoVolta: true,
		MemoriaLigada: true, ColarImagem: "area", TerminalComum: "gitbash", UsoLigado: true, UsoACadaMin: 5, UsoTeto5hPct: 80, UsoTetoSemanaPct: 85,
		AjudantePermissao: "esperar", F5Reorganiza: true, NavegadorLigado: true, NavegadorAbas: true, NavegadorAgentes: true, NavegadorSites: "lista", NavegadorSitesLista: []string{"exemplo.com.br"}, NavegadorRede: true, ProjetoRetomar: true, ArquivoManda: map[string]bool{chavePasta(pastaContrato): true},
		ClaudeLigado: true, IasOrdem: iasConhecidas, ClaudePermissao: permissaoEdicoes, ClaudeVerbose: true, ClaudeIdioma: "pt",
		ClaudeCompactar: "200k", ClaudeAssinar: true, ClaudeBarra5h: true, ClaudeBarraSemana: true, ClaudeBarraFable: true,
		ClaudeUltimoPadrao: true, ClaudeModelos: m,
		CodexLigado: true, CodexPermissao: permissaoPerguntar, CodexVerbose: true, CodexIdioma: "es", CodexCompactar: "100k", CodexRapido: true,
		CodexBarra5h: true, CodexBarraSemana: true, CodexUltimoPadrao: true, CodexModelos: m, CodexTeto5hPct: 60, CodexTetoSemanaPct: 65,
		AntigravityLigado: true, AntigravityPermissao: permissaoBypass, AntigravityVerbose: true, AntigravityBarra5h: true,
		AntigravityBarraSemana: true, AntigravityUltimoPadrao: true, AntigravityModelos: m, AntigravityTeto5hPct: 70, AntigravityTetoSemanaPct: 75,
		Contas:           map[string][]ContaIA{usoClaude: {{ID: "claude-2-7f3a", Nome: "Pessoal", Teto5hPct: 50, TetoSemanaPct: 55, Tirada: true}}},
		ContasDoPrograma: map[string]string{usoClaude: "Empresa"}, ContaPadrao: map[string]string{usoClaude: "claude-2-7f3a"},
		ContaDoProjeto: map[string]map[string]string{chavePasta(pastaContrato): {usoCodex: "codex"}}, VariasContas: map[string]bool{usoCodex: true},
		DecisorLigado: true, DecisorServico: "typesafe", AjudanteMCPsEnxutos: true, AjudanteCodex: true, AjudanteCodexNoTeto: true, CodexSoSeCouber: true, FilaLimite5h: true,
		AjudanteEnxuto: true, ParadoAvisoMin: 5,
		VozServico: vozGroq, VozTecla: "F8", VozModo: "alternar", VozVocabulario: "compasso", VozModelo: modeloVozRapido,
		ClaudeExtras:  map[string]map[string]bool{"": {"skill:resumir-ata": false}},
		PedirSituacao: true, textosDoDono: textosDoDono{TextoInstrucoes: "um", TextoEntrega: "dois", TextoModeloTask: "três", TextoProtocolo: "quatro"},
		Estragado: "o arquivo tem um erro"}
}

// preenchidos anota em viu cada campo da resposta, e se ele apareceu preenchido em algum lugar.
func preenchidos(v reflect.Value, caminho string, viu map[string]bool) {
	switch v.Kind() {
	case reflect.Interface, reflect.Pointer:
		if !v.IsNil() {
			preenchidos(v.Elem(), caminho, viu)
		}
	case reflect.Slice:
		for i := range v.Len() {
			preenchidos(v.Index(i), caminho+"[]", viu)
		}
	case reflect.Map:
		for _, k := range v.MapKeys() {
			preenchidos(v.MapIndex(k), caminho+"."+k.String(), viu)
		}
	case reflect.Struct:
		for i := range v.NumField() {
			f := v.Type().Field(i)
			nome, _, _ := strings.Cut(f.Tag.Get("json"), ",")
			switch {
			case f.Anonymous && nome == "":
				preenchidos(v.Field(i), caminho, viu)
			case f.IsExported() && nome != "-":
				if nome == "" {
					nome = f.Name
				}
				c := strings.TrimPrefix(caminho+"."+nome, ".")
				viu[c] = viu[c] || !v.Field(i).IsZero()
				if f.Type != reflect.TypeFor[time.Time]() {
					preenchidos(v.Field(i), c, viu)
				}
			}
		}
	}
}

func TestContratoExemplosCompletos(t *testing.T) {
	for nome, v := range exemplos() {
		viu := map[string]bool{}
		preenchidos(reflect.ValueOf(v), "", viu)
		for _, campo := range slices.Sorted(maps.Keys(viu)) {
			if !viu[campo] {
				t.Errorf("%s: o campo %q está vazio no exemplo. Campo novo? Preencha em exemplos() (contrato_test.go) para a tela ser conferida com ele.%s", nome, campo, comoRegravar)
			}
		}
	}
}

// ---------- os arquivos ----------

func TestContratoComATela(t *testing.T) {
	arquivos := exemplos()
	fonte := lerFonte()
	arquivos["pedidos"], arquivos["eventos"] = pedidosDoApp(t, fonte), tiposDeEvento(fonte)
	arquivos["regras"] = regrasRepetidas()
	arquivos["precisa"] = quemPrecisa(t)
	pasta := filepath.Join("testdata", "contrato")
	for nome, v := range arquivos {
		var agora bytes.Buffer
		enc := json.NewEncoder(&agora)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", "  ")
		if err := enc.Encode(v); err != nil {
			t.Fatal(err)
		}
		arq := filepath.Join(pasta, nome+".json")
		if *regravarContrato {
			if err := os.WriteFile(arq, agora.Bytes(), 0o600); err != nil {
				t.Fatal(err)
			}
			continue
		}
		antes, err := os.ReadFile(arq)
		if err != nil {
			t.Errorf("%v%s", err, comoRegravar)
		} else if !bytes.Equal(antes, agora.Bytes()) {
			t.Errorf("%s: o que o servidor diz à tela mudou.\n%s%s", arq, oQueMudou(antes, agora.Bytes()), comoRegravar)
		}
	}
	achados, _ := filepath.Glob(filepath.Join(pasta, "*.json"))
	for _, arq := range achados {
		if arquivos[strings.TrimSuffix(filepath.Base(arq), ".json")] == nil {
			t.Errorf("%s: nenhum exemplo gera este arquivo; apague-o", arq)
		}
	}
}

// valoresDe: cada valor do JSON, pelo caminho dele.
func valoresDe(v any, caminho string, em map[string]string) {
	switch x := v.(type) {
	case map[string]any:
		em[caminho] = "objeto"
		for k, y := range x {
			valoresDe(y, strings.TrimPrefix(caminho+"."+k, "."), em)
		}
	case []any:
		em[caminho] = "lista"
		for i, y := range x {
			valoresDe(y, fmt.Sprintf("%s[%d]", caminho, i), em)
		}
	default:
		b, _ := json.Marshal(x)
		em[caminho] = string(b)
	}
}

func oQueMudou(antes, agora []byte) string {
	var a, b any
	_, _ = json.Unmarshal(antes, &a), json.Unmarshal(agora, &b)
	velhas, novas := map[string]string{}, map[string]string{}
	valoresDe(a, "", velhas)
	valoresDe(b, "", novas)
	indice := regexp.MustCompile(`\[\d+\]`)
	linhas := map[string]bool{}
	for c, x := range velhas {
		if y, tem := novas[c]; !tem {
			linhas["  saiu:  "+indice.ReplaceAllString(c, "[]")] = true
		} else if x != y {
			linhas["  mudou: "+c+": era "+x+", agora é "+y] = true
		}
	}
	for c := range novas {
		if _, tem := velhas[c]; !tem {
			linhas["  novo:  "+indice.ReplaceAllString(c, "[]")] = true
		}
	}
	return strings.Join(slices.Sorted(maps.Keys(linhas)), "\n")
}

// A rota de verdade responde com a estrutura do exemplo: sem isto, o exemplo poderia ser o de uma que ela não usa mais.
func TestContratoRotasRespondemComoOsExemplos(t *testing.T) {
	casa := t.TempDir()
	for _, v := range []string{"APPDATA", "CODEX_HOME", "ProgramFiles"} {
		t.Setenv(v, casa) // nada do que é da pessoa
	}
	b := novaBancada(t, casa, t.TempDir(), nil)
	e := regOk(b.n.espaco(b.projeto))(t)
	escrever(t, filepath.Join(casa, ".codex", "config.toml"), "model_provider = \"outro\"\n")
	regOk(e.reg.CriarMissao("Vendas", ""))(t)
	pasta, abrir := url.QueryEscape(b.projeto), map[string]any{"projeto": b.projeto}
	exemplo := exemplos()
	for _, c := range []struct {
		arquivo, rota string
		corpo         any
	}{
		{"arvore", "/api/arvore?ws=" + e.ID, nil},
		{"projetos", "/api/projetos", nil},
		{"projeto-conferido", "/api/projeto?caminho=" + pasta, nil},
		{"projeto-aberto", "/api/projeto/abrir", map[string]any{"ws": e.ID}},
		{"config", "/api/config", nil},
		{"mensagens", "/api/mensagens", nil},
		{"extras", "/api/extras?ws=" + e.ID, nil},
		{"decisor", "/api/decisor", nil},
		{"voz", "/api/voz", nil},
		{"uso", "/api/uso", nil},
		{"cobranca", "/api/cobranca?projeto=" + pasta, nil},
		{"abrir-claude", "/api/ia/claude/abrir", abrir},
		{"abrir-outra", "/api/ia/antigravity/abrir", abrir},
		{"modelos", "/api/ia/claude/modelos", map[string]any{"padrao": "opus"}},
		{"workflows", "/api/workflows", nil},
		{"propostas", "/api/workflows/propostas", nil},
		{"times", "/api/times?ws=" + e.ID, nil},
	} {
		var cod int
		var corpo string
		if c.corpo != nil {
			cod, corpo = b.post(c.rota, c.corpo)
		} else {
			resp, err := http.Get(b.srv.URL + c.rota)
			if err != nil {
				t.Fatal(err)
			}
			var x bytes.Buffer
			_, _ = x.ReadFrom(resp.Body)
			resp.Body.Close()
			cod, corpo = resp.StatusCode, x.String()
		}
		var veio any
		if err := json.Unmarshal([]byte(corpo), &veio); err != nil || cod != 200 {
			t.Errorf("%s: %d %s", c.rota, cod, corpo)
			continue
		}
		j, _ := json.Marshal(exemplo[c.arquivo])
		var quer any
		_ = json.Unmarshal(j, &quer)
		conhece, tem := map[string]string{}, map[string]string{}
		valoresDe(quer, "", conhece)
		valoresDe(veio, "", tem)
		semIndice := regexp.MustCompile(`\[\d+\]`)
		campos := map[string]bool{}
		for k := range conhece {
			campos[semIndice.ReplaceAllString(k, "[]")] = true
		}
		for k := range tem {
			if k = semIndice.ReplaceAllString(k, "[]"); !campos[k] && !strings.HasPrefix(k, "settings.") { // settings: o do Claude, livre
				t.Errorf("%s respondeu com o campo %q, que não está no exemplo %q (exemplos, em contrato_test.go).%s", c.rota, k, c.arquivo, comoRegravar)
			}
		}
	}
}

// ---------- o que o servidor lê dos pedidos ----------

// fonteGo: as funções e os tipos do servidor, como estão escritos. Muitos corpos são lidos numa estrutura sem nome, de dentro
// da rota: só pelo código se chega a ela.
type fonteGo struct {
	funcoes map[string][]*ast.FuncDecl // o mesmo nome pode ser de dois tipos
	tipos   map[string]ast.Expr
}

func lerFonte() fonteGo {
	f := fonteGo{map[string][]*ast.FuncDecl{}, map[string]ast.Expr{}}
	arqs, _ := filepath.Glob("*.go")
	for _, arq := range arqs {
		if strings.HasSuffix(arq, "_test.go") {
			continue
		}
		lido, err := parser.ParseFile(token.NewFileSet(), arq, nil, parser.SkipObjectResolution)
		if err != nil {
			panic(err)
		}
		for _, d := range lido.Decls {
			switch d := d.(type) {
			case *ast.FuncDecl:
				f.funcoes[d.Name.Name] = append(f.funcoes[d.Name.Name], d)
			case *ast.GenDecl:
				for _, s := range d.Specs {
					if ts, ok := s.(*ast.TypeSpec); ok {
						f.tipos[ts.Name.Name] = ts.Type
					}
				}
			}
		}
	}
	return f
}

// tiposDeEvento: os que o servidor publica. O tipo que vem do estado do agente (Tipo: a.Estado) fica de fora.
func tiposDeEvento(f fonteGo) []string {
	tipos := map[string]bool{}
	for _, d := range slices.Concat(slices.Collect(maps.Values(f.funcoes))...) {
		ast.Inspect(d, func(no ast.Node) bool {
			c, ok := no.(*ast.CompositeLit)
			if !ok || fmt.Sprint(c.Type) != "Evento" {
				return true
			}
			for _, el := range c.Elts {
				kv, ok := el.(*ast.KeyValueExpr)
				if !ok || fmt.Sprint(kv.Key) != "Tipo" {
					continue
				}
				if s, ok := texto(kv.Value); ok {
					tipos[s] = true
				} else if id, ok := kv.Value.(*ast.Ident); ok && id.Name == "eventoUso" {
					tipos[eventoUso] = true
				}
			}
			return true
		})
	}
	return slices.Sorted(maps.Keys(tipos))
}

func texto(e ast.Expr) (string, bool) {
	b, ok := e.(*ast.BasicLit)
	if !ok || b.Kind != token.STRING {
		return "", false
	}
	s, err := strconv.Unquote(b.Value)
	return s, err == nil
}

// pedidosDoApp: por rota, os campos que o servidor lê do corpo. "nada": ele não lê corpo nenhum.
func pedidosDoApp(t *testing.T, f fonteGo) map[string]any {
	type registrada struct {
		padrao *regexp.Regexp
		fixas  int // letras escritas no padrão: a rota mais exata vence
		quem   ast.Expr
	}
	var rs []registrada
	ast.Inspect(f.funcoes["Handler"][0], func(no ast.Node) bool {
		c, ok := no.(*ast.CallExpr)
		if !ok || len(c.Args) != 2 {
			return true
		}
		if s, ok := c.Fun.(*ast.SelectorExpr); ok && s.Sel.Name == "HandleFunc" {
			re, fixas := padraoDaRota(c.Args[0])
			rs = append(rs, registrada{regexp.MustCompile("^" + re + "$"), fixas, c.Args[1]})
		}
		return true
	})
	pedidos := map[string]any{}
	for rota, dono := range donoDaRota {
		if dono != "app" || !strings.HasPrefix(rota, "POST ") {
			continue
		}
		var melhor *registrada
		for i, r := range rs {
			if r.padrao.MatchString(rota) && (melhor == nil || r.fixas > melhor.fixas) {
				melhor = &rs[i]
			}
		}
		if melhor == nil {
			t.Errorf("%s: não achei em Handler (http.go) quem a atende", rota)
			continue
		}
		pedidos[strings.TrimPrefix(rota, "POST ")] = "nada"
		if tipo := f.corpoLido(melhor.quem); tipo != nil {
			pedidos[strings.TrimPrefix(rota, "POST ")] = f.formato(tipo)
		}
	}
	return pedidos
}

// padraoDaRota: "POST /api/ia/"+ia+"/modelos" vira uma expressão em que a parte variável casa com qualquer caminho.
func padraoDaRota(e ast.Expr) (re string, fixas int) {
	if s, ok := texto(e); ok {
		return regexp.QuoteMeta(s), len(s)
	}
	if b, ok := e.(*ast.BinaryExpr); ok {
		x, n := padraoDaRota(b.X)
		y, m := padraoDaRota(b.Y)
		return x + y, n + m
	}
	return `[\w/-]+`, 0
}

// corpoLido: o tipo do v em ler(w, r, &v), em quem atende a rota ou nas funções a que ele passa o pedido; nil = não lê.
func (f fonteGo) corpoLido(quem ast.Node) ast.Expr {
	visto := map[string]bool{}
	for nivel := []ast.Node{quem}; len(nivel) > 0; {
		var proximo []ast.Node
		for _, no := range nivel {
			if tipo := lidoAqui(no); tipo != nil {
				return tipo
			}
			ast.Inspect(no, func(x ast.Node) bool {
				id, ok := x.(*ast.Ident)
				if !ok || visto[id.Name] || id.Name == "ler" || id.Name == "lerAte" || id.Name == "Handler" {
					return true
				}
				visto[id.Name] = true
				for _, d := range f.funcoes[id.Name] {
					if recebePedido(d) {
						proximo = append(proximo, d)
					}
				}
				return true
			})
		}
		nivel = proximo
	}
	return nil
}

func recebePedido(d *ast.FuncDecl) (achou bool) {
	ast.Inspect(d.Type, func(x ast.Node) bool {
		s, ok := x.(*ast.SelectorExpr)
		achou = achou || ok && (s.Sel.Name == "Request" || s.Sel.Name == "HandlerFunc")
		return true
	})
	return achou
}

func lidoAqui(no ast.Node) (tipo ast.Expr) {
	// contaHTTP(func(p pedidoConta) ...): ela lê o corpo no tipo do parâmetro
	if c, ok := no.(*ast.CallExpr); ok && fmt.Sprint(c.Fun) == "contaHTTP" {
		return c.Args[0].(*ast.FuncLit).Type.Params.List[0].Type
	}
	nome := ""
	ast.Inspect(no, func(x ast.Node) bool {
		c, ok := x.(*ast.CallExpr)
		if !ok || len(c.Args) < 3 || !slices.Contains([]string{"ler", "lerAte", "lerFalado"}, fmt.Sprint(c.Fun)) {
			return true
		}
		if u, ok := c.Args[2].(*ast.UnaryExpr); ok {
			nome = fmt.Sprint(u.X)
		}
		return true
	})
	if nome == "" {
		return nil
	}
	ast.Inspect(no, func(x ast.Node) bool {
		if v, ok := x.(*ast.ValueSpec); ok && tipo == nil && v.Type != nil && v.Names[0].Name == nome {
			tipo = v.Type
		}
		return true
	})
	return tipo
}

// formato: o tipo como a tela o vê.
func (f fonteGo) formato(e ast.Expr) any {
	switch x := e.(type) {
	case *ast.Ident:
		switch x.Name {
		case "string":
			return "texto"
		case "bool":
			return "sim ou não"
		case "int", "int64", "float64":
			return "número"
		}
		if tipo := f.tipos[x.Name]; tipo != nil {
			return f.formato(tipo)
		}
	case *ast.StarExpr:
		return f.formato(x.X)
	case *ast.ArrayType:
		return []any{f.formato(x.Elt)}
	case *ast.MapType:
		return "campos livres" // o /api/config: os nomes são os do config.json
	case *ast.StructType:
		campos := map[string]any{}
		for _, c := range x.Fields.List {
			if len(c.Names) == 0 {
				if dentro, ok := f.formato(c.Type).(map[string]any); ok {
					maps.Copy(campos, dentro)
				}
			} else if c.Tag != nil {
				tag, _ := strconv.Unquote(c.Tag.Value)
				if nome, _, _ := strings.Cut(reflect.StructTag(tag).Get("json"), ","); nome != "" && nome != "-" {
					campos[nome] = f.formato(c.Type)
				}
			}
		}
		return campos
	}
	return "outro"
}

// ---------- as regras que os dois lados repetem ----------

var (
	reLetras = regexp.MustCompile(`: esperava um texto de até (\d+) letras$`)
	reFaixa  = regexp.MustCompile(`, de (\d+) a (\d+)$`)
	reOpcoes = regexp.MustCompile(`^\w+: esperava (\S+(?:, \S+)*) ou (\S+)$`)
)

// regraDe: o que o campo da configuração aceita, tirado do que o servidor diz ao recusar. nil = é de outro tipo, e quem diz é a
// linha dele em camposDaConfig (config_test.go).
func regraDe(nome string) any {
	err := new(Config).aplicar(nome, json.RawMessage(`7.5`)) // nenhum campo aceita
	if err == nil {
		return nil
	}
	texto := err.Error()
	if strings.HasSuffix(texto, ": esperava true ou false") {
		return "sim ou não"
	}
	if m := reLetras.FindStringSubmatch(texto); m != nil {
		letras, _ := strconv.Atoi(m[1])
		return map[string]int{"letras": letras}
	}
	if m := reFaixa.FindStringSubmatch(texto); m != nil {
		de, _ := strconv.Atoi(m[1])
		ate, _ := strconv.Atoi(m[2])
		return map[string]int{"de": de, "ate": ate}
	}
	if m := reOpcoes.FindStringSubmatch(texto); m != nil {
		return append(strings.Split(m[1], ", "), m[2])
	}
	return nil
}

func regrasRepetidas() map[string]any {
	config := map[string]any{} // só o que a tela muda por POST /api/config: o resto, ela tem de recusar
	for _, nome := range nomesDaConfig() {
		p := camposDaConfig[nome]
		if p.rota != "" {
			continue
		}
		if config[nome] = regraDe(nome); config[nome] == nil {
			config[nome] = map[string][]json.RawMessage{"aceita": crus(p.aceita), "recusa": crus(p.recusa)}
		}
	}
	esforcosPorIA, ids := map[string][]string{}, map[string]bool{}
	for _, ia := range iasConhecidas {
		esforcosPorIA[ia] = esforcosDe(ia)
	}
	for _, id := range []string{"opus", "claude-opus-9[1m]", "a.b_c:d/e@f-g", "-x", "com espaço", "á", strings.Repeat("a", 100), strings.Repeat("a", 101)} {
		ids[id] = reIDModelo.MatchString(id)
	}
	times := map[string]any{"membros_min": minMembros, "membros_max": maxMembros, "letras_do_membro": maxNomeMembro, "letras_da_parte": maxFazTime,
		"caminhos": maxMuda, "letras_do_nome": maxTitulo, "letras_do_serve": maxTexto, "skills": maxSkill}
	return map[string]any{"times": times, "config": config, "esforcos": esforcosPorIA, "ids_de_modelo": ids, "id_de_conta": reConta.String(),
		"queda_ao_abrir_ms": cedoDemais.Milliseconds(), "letras_da_pergunta": maxPergunta, "letras_da_resposta": maxTextoPergunta,
		"cobranca": map[string]any{"variaveis": semCobranca, "so_assinatura": soAssinatura, "certificados": certificados}}
}

func crus(valores []string) (v []json.RawMessage) {
	for _, x := range valores {
		v = append(v, json.RawMessage(x))
	}
	return v
}

// quemPrecisa: uma missão por caso, a árvore que a tela recebe e quantos o servidor diz, na Home, que precisam do dono.
func quemPrecisa(t *testing.T) map[string]any {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	e := regOk(b.n.espaco(b.projeto))(t)
	const cedo, entregou, tarde = "2026-01-02T10:00:00Z", "2026-01-02T11:00:00Z", "2026-01-02T12:00:00Z"
	rodar := func(sql string, args ...any) { t.Helper(); regOk(e.reg.db.Exec(sql, args...))(t) }
	vivo := func(id int64, d dialogosAbertos, l limiteAgente) {
		v := b.n.abertura(e, id)
		b.n.trava.Lock()
		defer b.n.trava.Unlock()
		v.pronto, v.dialogos, v.lim = true, d, l
	}
	dialogo := dialogosAbertos{{pergunta: "Posso apagar?", desde: horaContrato(0)}}
	// ajudante: o da task da missão. fechar e fila: "" = não.
	type ajudante struct{ estado, vivoEm, fechar, fila string }
	casos := []struct {
		nome, task string
		aj         *ajudante
		orq        string // o estado do orquestrador
		dialogos   dialogosAbertos
		lim        limiteAgente
		mais       string
	}{
		{nome: "travou e fechou sozinho", task: "blocked", aj: &ajudante{estado: "encerrado", vivoEm: cedo}},
		{nome: "travou e segue aberto", task: "blocked", aj: &ajudante{estado: "vivo", vivoEm: cedo}},
		{nome: "travou e foi reaberto para conversar", task: "blocked", aj: &ajudante{estado: "vivo", vivoEm: tarde}},
		{nome: "travou e foi fechado de propósito", task: "blocked", aj: &ajudante{estado: "encerrado", vivoEm: cedo, fechar: tarde}},
		{nome: "travou, voltou para a fila e saiu dela", task: "blocked", aj: &ajudante{estado: "falhou", vivoEm: cedo, fila: tarde}},
		{nome: "travou e está abrindo de novo", task: "blocked", aj: &ajudante{estado: "abrindo", vivoEm: cedo}},
		{nome: "travou e tem um diálogo na tela", task: "blocked", aj: &ajudante{estado: "vivo", vivoEm: cedo}, dialogos: dialogo},
		{nome: "entregou", task: "done", aj: &ajudante{estado: "encerrado", vivoEm: cedo}},
		{nome: "ajudante com um diálogo na tela", task: "delegada", aj: &ajudante{estado: "vivo", vivoEm: cedo}, dialogos: dialogo},
		{nome: "desistiu do limite", task: "delegada", aj: &ajudante{estado: "vivo", vivoEm: cedo}, lim: limiteAgente{situacao: limiteParou}},
		{nome: "continua sozinho depois do limite", task: "delegada", aj: &ajudante{estado: "vivo", vivoEm: cedo}, lim: limiteAgente{situacao: limiteEsperando, sozinho: true}},
		{nome: "orquestrador com um diálogo na tela", orq: "vivo", dialogos: dialogo},
		{nome: "duas perguntas abertas e uma respondida", mais: `INSERT INTO pergunta (missao_id, num, texto, criada_em, respondida_em, por)
			VALUES (?1, 1, 'Qual cor?', 'x', NULL, NULL), (?1, 2, 'Qual mês?', 'x', NULL, NULL), (?1, 3, 'Já foi', 'x', 'x', 'prazo')`},
		{nome: "arquivada, com travado e pergunta", task: "blocked", aj: &ajudante{estado: "encerrado", vivoEm: cedo}, mais: `
			INSERT INTO pergunta (missao_id, num, texto, criada_em) VALUES (?1, 1, 'Qual cor?', 'x');
			UPDATE missao SET estado = 'arquivada', arquivada_em = '` + tarde + `' WHERE id = ?1`},
	}
	precisam, antes := map[string]int{}, 0
	for i, c := range casos {
		m := i + 1
		orq, aj := m*10, m*10+1
		vazio := func(s string) any {
			if s == "" {
				return nil
			}
			return s
		}
		rodar("INSERT INTO missao (id, num, nome, criada_em) VALUES (?1, ?1, ?2, ?3)", m, c.nome, cedo)
		if c.orq == "" {
			c.orq = "encerrado"
		}
		rodar("INSERT INTO agente (id, missao_id, papel, num, sessao_nome, terminal, estado, criado_em, vivo_em) VALUES (?1, ?2, 'orquestrador', 1, 'o' || ?2, 'app', ?3, ?4, ?4)", orq, m, c.orq, cedo)
		quem := orq
		if c.aj != nil {
			quem = aj
			codigo := fmt.Sprintf("%03d-t", m)
			rodar("INSERT INTO task (id, num, codigo, missao_id, pedido, estado, criada_em, atualizada_em) VALUES (?1, ?1, ?2, ?1, 'p', ?3, ?4, ?4)", m, codigo, c.task, cedo)
			rodar(`INSERT INTO agente (id, missao_id, papel, num, pai_id, task_id, sessao_nome, terminal, estado, criado_em, vivo_em, fechar_em, fila_em)
				VALUES (?1, ?2, 'ajudante', 1, ?3, ?2, 'a' || ?2, 'app', ?4, ?5, ?6, ?7, ?8)`, aj, m, orq, c.aj.estado, cedo, c.aj.vivoEm, vazio(c.aj.fechar), vazio(c.aj.fila))
			if c.task == "blocked" || c.task == "done" {
				rodar("INSERT INTO entrega (task_id, ajudante_id, n, estado, resumo, em) VALUES (?1, ?2, 1, ?3, 'Qual mês?', ?4)", m, aj, c.task, entregou)
			}
		}
		if c.mais != "" {
			rodar(c.mais, m)
		}
		vivo(int64(quem), c.dialogos, c.lim)
		contas := regOk(b.n.contas(e.reg, e))(t)
		precisam[fmt.Sprintf("M%d", m)], antes = contas.Precisam-antes, contas.Precisam
	}
	v := regOk(b.n.arvore(e))(t)
	v.WS, v.Nome, v.Caminho = wsContrato, "loja", pastaContrato // o resto não muda de uma vez para outra
	return map[string]any{"arvore": v, "precisam": precisam}
}
