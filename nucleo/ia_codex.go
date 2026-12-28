package main

// O Codex no compasso: o que o dono escolheu na página dele vira argumento do terminal que ele abre, e o que se pergunta ao
// "codex app-server" (a mesma conversa de limites_codex.go): os modelos, as instruções da pessoa e o plano. Sem escolha, só
// vai a velocidade: cada -c acrescenta um aviso no rodapé dele. Conferido no 0.180.0.
//
// NUNCA mandar forced_login_method: parece garantir a assinatura, mas apaga o login de quem entrou com chave.

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var (
	esforcosCodex  = append(slices.Clone(esforcos), "ultra", "persistent")
	permissaoCodex = map[string][]string{
		permissaoBypass: {"--dangerously-bypass-approvals-and-sandbox"},
		// só leitura, e o resto ele pergunta à pessoa, e não a um modelo que revisa
		permissaoPerguntar: {"-s", "read-only", "-a", "on-request", "-c", `approvals_reviewer="user"`},
	}
	idiomasCodex = map[string]string{"pt": "Responda sempre em português do Brasil.", "en": "Always respond in English.", "es": "Responde siempre en español."}
	// sem 400k: passa da janela dos modelos, e não faria efeito
	opcoesCompactaCodex = []string{"automatico", "200k", "100k"}
	avisosDoCodex       = map[string]string{
		semSinal: "O Codex respondeu com a lista que já tinha, e não deu para saber se é a mais nova. Confira a internet e se você entrou na conta.",
	}
)

// assinaturaCodex: o que desfaz cada campo do config.toml da pessoa. Do projeto, o Codex ignora provedor e endereço.
var assinaturaCodex = []struct{ campo, valor string }{
	{"model_provider", `"openai"`},
	{"openai_base_url", `""`},
	{"chatgpt_base_url", `"https://chatgpt.com/backend-api/"`},
}

const (
	prazoCodex = 10 * time.Second
	// maxInstrucoes: em bytes, já com as barras de escape. A linha de comando do Windows tem 32 mil letras, com tudo o mais.
	maxInstrucoes = 20_000
	entraPorChave = "forced_login_method"
)

func (n *Nucleo) argsCodex(conta, projeto string, e escolhaModelo) (args []string, aviso string, err error) {
	assinatura, err := n.assinaturaDoCodex(conta, projeto)
	if err != nil {
		return nil, "", err
	}
	args = par("-m", e.Modelo)
	if e.Effort != "" {
		args = append(args, "-c", "model_reasoning_effort="+e.Effort)
	}
	mais, aviso := n.opcoesCodex(conta, projeto, n.config().CodexPermissao)
	return slices.Concat(args, mais, assinatura), aviso, nil
}

// opcoesCodex: o que o dono escolheu na página dele, para o avulso e para o ajudante, que tem sempre a permissão total.
func (n *Nucleo) opcoesCodex(conta, projeto, permissao string) (args []string, aviso string) {
	c := n.config()
	opcao := func(chave, valor string) { args = append(args, "-c", chave+"="+valor) }
	args = append(args, permissaoCodex[permissao]...)
	if c.CodexVerbose {
		opcao("tui.collapse_turn_details", "false")
	}
	if tokens := compactarEm[c.CodexCompactar]; tokens > 0 {
		opcao("model_auto_compact_token_limit", strconv.Itoa(tokens))
	}
	// sem dizer nada, a tela do Codex manda o pedido no modo rápido (visto na 0.180.0)
	if c.CodexRapido {
		opcao("service_tier", `"fast"`)
	} else {
		opcao("service_tier", `"default"`)
	}
	if frase := idiomasCodex[c.CodexIdioma]; frase != "" {
		instrucoes, porque := n.somarInstrucoes(conta, projeto, frase)
		if aviso = porque; aviso == "" {
			opcao("developer_instructions", instrucoes)
		}
	}
	return args, aviso
}

// somarInstrucoes: a opção toma o lugar da instrução que a pessoa já tem nesta conta, então vão as duas. aviso: por que não deu.
func (n *Nucleo) somarInstrucoes(conta, projeto, frase string) (valor, aviso string) {
	ctx, parar := context.WithTimeout(n.ctx, prazoCodex)
	defer parar()
	dela, err := n.InstrucoesCodex(ctx, n.envDaConta(separarConta(conta)), projeto)
	if err != nil {
		return "", "O Codex abriu sem o idioma escolhido: não consegui ler as instruções que você já tem nele, e não quis passar por cima."
	}
	texto, _ := json.Marshal(strings.TrimSpace(dela + "\n\n" + frase)) // o texto do JSON vale também no TOML
	if len(syscall.EscapeArg(string(texto))) > maxInstrucoes {         // as aspas ainda ganham barra na linha de comando
		return "", "O Codex abriu sem o idioma escolhido: as instruções que você já tem nele são longas demais para ir junto."
	}
	return string(texto), ""
}

// assinaturaDoCodex: os argumentos que desfazem o provedor e o endereço que a pessoa pôs no arquivo desta conta. Nada no projeto
// liberado, nem quando não há o que desfazer.
func (n *Nucleo) assinaturaDoCodex(conta, projeto string) (args []string, err error) {
	if n.arquivoManda(projeto) {
		return nil, nil
	}
	var r respostaCobranca
	pastas := n.pastasCobranca(projeto)
	pastas.codex = n.pastaDaConta(separarConta(conta))
	r.codex(pastas)
	for _, a := range r.Achados {
		if a.Campo == entraPorChave { // aberto assim, o Codex sai da conta do ChatGPT e apaga o login
			return nil, recusado(`Não abri o Codex: %s manda entrar com chave (%s = "api"), e abrir apagaria o seu login do ChatGPT. Tire essa linha ou libere o projeto em Configurações, Cobrança`, a.Arquivo, entraPorChave)
		}
	}
	campos, semLer := r.camposDaPessoa(usoCodex)
	for _, x := range assinaturaCodex {
		if semLer || slices.Contains(campos, x.campo) {
			args = append(args, "-c", x.campo+"="+x.valor)
		}
	}
	return args, nil
}

// consultarCodex faz uma pergunta ao "codex app-server", na conta do programa, e põe o resultado em v. Não gasta mensagem.
func consultarCodex(ctx context.Context, metodo string, params, v any, mais ...string) error {
	return conversarCodex(ctx, nil, append(slices.Clone(argsUsoCodex), mais...), func(f *falaCodex) error { return f.resultado(metodo, params, v) })
}

// conversarCodex abre o app-server com estes argumentos e o encerra quando perguntas volta. envDaConta: o que o faz abrir numa conta
// que não é a do programa.
func conversarCodex(ctx context.Context, envDaConta, args []string, perguntas func(*falaCodex) error) error {
	exe := acharCodexUso()
	if exe == "" {
		return errSemPrograma
	}
	_, err := conversar(ctx, exe, args, append(envLeitura(os.Environ()), envDaConta...), os.TempDir(), func(entrada io.WriteCloser, saida io.Reader) (dadosUso, error) {
		return dadosUso{}, perguntas(novaFalaCodex(entrada, saida))
	})
	return err
}

func resultadoCodex(entrada io.Writer, saida io.Reader, metodo string, params, v any) error {
	return novaFalaCodex(entrada, saida).resultado(metodo, params, v)
}

func (f *falaCodex) resultado(metodo string, params, v any) error {
	linha, err := f.perguntar(metodo, params)
	if err != nil {
		return err
	}
	var r struct{ Result json.RawMessage }
	if json.Unmarshal(linha, &r) != nil || r.Result == nil || json.Unmarshal(r.Result, v) != nil {
		return errFormato // sem o texto dele, que pode ter o e-mail
	}
	return nil
}

// ---------- os modelos ----------

type esforcoCodex struct {
	Nome string `json:"reasoningEffort"`
}

type respostaModelosCodex struct {
	Data []struct {
		ID      string         `json:"id"`
		Nome    string         `json:"displayName"`
		Frase   string         `json:"description"`
		Upgrade string         `json:"upgrade"` // o que ele oferece no lugar deste
		Efforts []esforcoCodex `json:"supportedReasoningEfforts"`
	} `json:"data"`
}

func (r respostaModelosCodex) modelos() (ms []ModeloIA) {
	for _, x := range r.Data {
		if !reIDModelo.MatchString(x.ID) {
			continue
		}
		// o que tem substituto abre com uma pergunta antes da conversa: entra fora do menu
		m := ModeloIA{ID: x.ID, Nome: cmp.Or(umaLinha(x.Nome, 60), x.ID), Frase: umaLinha(x.Frase, 200), Fora: x.Upgrade != ""}
		for _, e := range esforcosCodex {
			if slices.Contains(x.Efforts, esforcoCodex{e}) {
				m.Efforts = append(m.Efforts, e)
			}
		}
		ms = append(ms, m)
	}
	return ms
}

func lerModelosCodex(ctx context.Context, pasta string) (l leituraModelos, err error) {
	var r respostaModelosCodex
	// a lista é a da assinatura, mesmo que a pessoa use outro provedor
	err = consultarCodex(ctx, "model/list", map[string]int{"limit": maxModelos}, &r, "-c", `model_provider="openai"`)
	if l.modelos = r.modelos(); err == nil && len(l.modelos) == 0 {
		err = errFormato
	}
	if errors.Is(err, errFormato) {
		err = errors.New("O Codex não respondeu à pergunta dos modelos. Atualize o Codex e tente de novo")
	}
	if err == nil {
		l.versao, l.busca = guardadoCodex(pasta, time.Now())
	}
	return l, err
}

// guardadoCodex: sem internet ou sem conta, o Codex responde com a lista que vem nele, sem dizer. A que veio da OpenAI ele
// guarda com a hora, e só busca outra depois de 5 min. O arquivo é interno dele: sem entendê-lo, não se sabe.
func guardadoCodex(pasta string, agora time.Time) (versao, busca string) {
	var c struct {
		Quando time.Time `json:"fetched_at"`
		Versao string    `json:"client_version"`
	}
	b, _ := lerPequeno(filepath.Join(pasta, "models_cache.json"))
	if json.Unmarshal(b, &c) != nil || agora.Sub(c.Quando) > 10*time.Minute {
		return umaLinha(c.Versao, 40), semSinal
	}
	return umaLinha(c.Versao, 40), buscaFeita
}

// ---------- as instruções e o plano ----------

// lerInstrucoesCodex: as que valem para a pessoa neste projeto; "" = nenhuma.
func lerInstrucoesCodex(ctx context.Context, envDaConta []string, projeto string) (string, error) {
	var r struct {
		Config struct {
			Instrucoes string `json:"developer_instructions"`
		} `json:"config"`
	}
	err := conversarCodex(ctx, envDaConta, argsUsoCodex, func(f *falaCodex) error {
		return f.resultado("config/read", map[string]string{"cwd": projeto}, &r)
	})
	return r.Config.Instrucoes, err
}

// contaCodex: do account/read, que traz também o e-mail, só saem o tipo e o plano. "" = não se sabe.
type contaCodex struct {
	Account struct {
		Tipo  string `json:"type"`
		Plano string `json:"planType"`
	} `json:"account"`
}

// daAssinatura: a do ChatGPT; qualquer outra cobra por uso.
func (c contaCodex) daAssinatura() bool { return c.Account.Tipo == "chatgpt" }

func (c contaCodex) plano() string {
	if !c.daAssinatura() {
		return ""
	}
	return nomeDeFora(c.Account.Plano)
}

// planoCodexHTTP: GET /api/ia/codex/plano. Precisa de internet; sem resposta, fica sem plano.
func (n *Nucleo) planoCodexHTTP(w http.ResponseWriter, _ *http.Request) {
	ctx, parar := context.WithTimeout(n.ctx, prazoCodex)
	defer parar()
	var c contaCodex
	if err := consultarCodex(ctx, "account/read", map[string]any{}, &c); err != nil {
		responder(w, nil, fmt.Errorf("O Codex não disse o plano: %w", err))
		return
	}
	responder(w, map[string]string{"plano": c.plano()}, nil)
}
