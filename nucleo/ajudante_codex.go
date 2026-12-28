package main

// O ajudante em Codex: quando ele pode abrir, com que argumentos e a prova de que os hooks do compasso rodam nele. O lado dos
// hooks é o hook_codex.go; como se sabe que ele parou, turno_codex.go; como é acordado, fila_codex.go. Conferido no 0.180.0
// (codex_real_test.go).
//
// O Codex só roda um hook em que a pessoa confiou, e pula os outros calado. A confiança vai na linha de comando, por hook, e só
// nos nossos: o resumo de cada um quem dá é o app-server. Nada é gravado no ~\.codex.

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// moldeCodex: só o que troca de ajudante para ajudante. O resto (permissão, hooks, MCP) o sessaoCodex põe na frente.
const moldeCodex = "codex -m {modelo} -c model_reasoning_effort={effort} {prompt}"

const (
	envDoHookCodex = "COMPASSO_HOOK" // quem é o agente e a marca da abertura, para o hook-codex
	// guardaDoCodex: o evento que o hook-codex manda no lugar do PreToolUse, em que ele mesmo já decidiu. Prova que a guarda roda
	guardaDoCodex = "CodexPreToolUse"
	prazoExame    = 20 * time.Second
)

// eventosCodex: os hooks do ajudante. Sem PostToolUse, que atrasaria cada comando e só fecharia um pedido de permissão, que com
// a permissão total não existe.
var eventosCodex = []string{"SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "Stop", "Interrupt"}

func ehCodex(exe string) bool { return nomeDoExe(exe) == usoCodex }

// emCodex: o agente roda no Codex, pelo molde da CLI dele.
func (e *espaco) emCodex(a RegAgente) (bool, error) {
	partes, err := moldeDe(e.dir, a.CLI)
	return err == nil && ehCodex(partes[0]), err
}

// clisAbertas: as do clis.json, sem a do Codex enquanto os ajudantes nele estiverem desligados.
func (n *Nucleo) clisAbertas(dir string) (map[string]string, error) {
	moldes, err := lerCLIs(dir)
	if err == nil && !n.config().AjudanteCodex {
		delete(moldes, usoCodex)
	}
	return moldes, err
}

// recusaCodex: por que o ajudante não abre no Codex. O motivo não acaba em ponto: vai no meio do aviso de quem não abriu.
type recusaCodex struct{ motivo string }

func (r recusaCodex) Error() string { return "o ajudante em Codex não abre: " + r.motivo }

func naoAbreCodex(formato string, args ...any) error {
	return recusaCodex{fmt.Sprintf(formato, args...)}
}

// ---------- pode abrir? ----------

// codexServe: a recusa do c-delegate, antes de criar o ajudante, ou quanto já se usou da conta. A abertura confere tudo de novo,
// porque entre as duas pode haver a fila.
func (n *Nucleo) codexServe(e *espaco, terminal, conta, pasta, modelo, effort string) ([]JanelaUso, error) {
	if terminal != "app" {
		return nil, naoAbreCodex("por enquanto ele só abre no terminal do app, e esta missão está no Windows Terminal")
	}
	_, uso, err := n.examinarCodex(e, conta, pasta, modelo, effort)
	return uso.janelas, err
}

type hookDoCodexLido struct {
	Chave   string `json:"key"`
	Evento  string `json:"eventName"`
	Comando string `json:"command"`
	Origem  string `json:"source"`
	Resumo  string `json:"currentHash"`
	Ligado  bool   `json:"enabled"`
}

// assinaturaParaAjudante: o assinaturaDoCodex, com a recusa do projeto em que o dono deixou os arquivos mandarem.
func (n *Nucleo) assinaturaParaAjudante(e *espaco, conta, pasta string) ([]string, error) {
	if n.arquivoManda(e.Caminho) {
		return nil, naoAbreCodex("neste projeto o dono liberou a chave ou o endereço dos arquivos de configuração (Configurações, Cobrança), " +
			"e o ajudante em Codex só usa a assinatura do ChatGPT")
	}
	assinatura, err := n.assinaturaDoCodex(conta, pasta)
	if err != nil {
		return nil, recusaCodex{textoRecusa(err)}
	}
	return assinatura, nil
}

// contaDaAssinatura: quanto já se usou da conta, ou a recusa de uma que cobraria por uso.
func (f *falaCodex) contaDaAssinatura() (uso dadosUso, err error) {
	var conta contaCodex
	if err := f.resultado("account/read", map[string]any{}, &conta); err != nil {
		return uso, err
	}
	if !conta.daAssinatura() { // sem ela, a pergunta do limite só daria erro
		return uso, loginCodex(conta.Account.Tipo)
	}
	linha, err := f.perguntar("account/rateLimits/read", nil)
	if err == nil {
		uso, err = lerUsoCodex(linha)
	}
	switch {
	case err != nil:
		return uso, err
	case uso.usoPago == nil:
		return uso, naoAbreCodex("o Codex não disse se a conta tem créditos pagos, que ele gastaria sozinho depois do limite")
	case *uso.usoPago:
		return uso, naoAbreCodex("a conta do ChatGPT tem créditos pagos, e o Codex os gasta sozinho depois do limite")
	}
	return uso, nil
}

// loginCodex: a conta não está com o login da assinatura, e sim com o deste tipo; vazio, com nenhum.
type loginCodex string

func (l loginCodex) Error() string { return contaNaoServe(string(l)).Error() }

// recusaDe: o que deu errado na conversa com o app-server desta conta, como recusa.
func (n *Nucleo) recusaDe(conta string, err error) error {
	login := loginCodex("")
	if id := idDaConta(usoCodex, conta); id != "" && (errors.As(err, &login) || errors.Is(err, errSemLogin)) {
		return n.config().loginNaoServe(usoCodex, id, login != "")
	}
	switch r := (recusaCodex{}); {
	case errors.As(err, &r):
		return r
	case errors.As(err, &login):
		return contaNaoServe(string(login))
	case errors.Is(err, errSemPrograma):
		return naoAbreCodex("não achei o Codex neste computador")
	case errors.Is(err, errSemLogin):
		return contaNaoServe("")
	case errors.Is(err, errSemConsulta):
		return naoAbreCodex("não consegui conferir o limite e os créditos da conta. Confira a internet")
	case errors.Is(err, context.DeadlineExceeded):
		return naoAbreCodex("o Codex demorou demais para responder")
	case errors.Is(err, errFormato):
		return naoAbreCodex("a versão instalada do Codex não respondeu ao que o compasso precisa saber. Se ela é antiga, atualize o Codex; " +
			"se é nova, o compasso ainda não a conhece")
	}
	return naoAbreCodex("%v", err)
}

// examinarCodex pergunta ao Codex desta conta, sem gastar mensagem, se este ajudante pode abrir, e devolve o -c que confia nos hooks dele
// e quanto já se usou da conta.
func (n *Nucleo) examinarCodex(e *espaco, conta, pasta, modelo, effort string) (confianca string, uso dadosUso, err error) {
	if err := n.contaComPasta(usoCodex, idDaConta(usoCodex, conta), ""); err != nil {
		return "", uso, err
	}
	assinatura, err := n.assinaturaParaAjudante(e, conta, pasta)
	if err != nil {
		return "", uso, err
	}
	var modelos respostaModelosCodex
	var hooks struct {
		Data []struct{ Hooks []hookDoCodexLido }
	}
	ctx, parar := context.WithTimeout(n.ctx, prazoExame)
	defer parar()
	args := slices.Concat([]string{"app-server", "--disable", "plugins", "--disable", "apps"}, assinatura, n.argsHooksCodex())
	err = conversarCodex(ctx, n.envDaConta(separarConta(conta)), args, func(f *falaCodex) (err error) {
		if uso, err = f.contaDaAssinatura(); err != nil {
			return err
		}
		if err := f.resultado("model/list", map[string]int{"limit": maxModelos}, &modelos); err != nil {
			return err
		}
		return f.resultado("hooks/list", map[string]any{"cwds": []string{pasta}}, &hooks)
	})
	if err != nil {
		return "", uso, n.recusaDe(conta, err)
	}
	if err := modelos.serve(modelo, effort); err != nil {
		return "", uso, err
	}
	var lidos []hookDoCodexLido
	for _, d := range hooks.Data {
		lidos = append(lidos, d.Hooks...)
	}
	confianca, err = n.confiarNosHooks(lidos)
	return confianca, uso, err
}

func contaNaoServe(tipo string) error {
	if tipo == "" {
		return naoAbreCodex("o Codex não está conectado. O dono entra na conta em Configurações, Suas IAs, Codex")
	}
	return naoAbreCodex("o Codex não está com o login do ChatGPT (está com %q), e de outro jeito ele cobra por uso", nomeDeFora(tipo))
}

// serve: o modelo que o Codex quer trocar abre com uma pergunta, e ninguém a responderia; o esforço que não existe ele rebaixa
// calado.
func (r respostaModelosCodex) serve(modelo, effort string) error {
	var servem []string
	for _, x := range r.Data {
		if x.ID != modelo {
			if x.Upgrade == "" {
				servem = append(servem, x.ID)
			}
			continue
		}
		if x.Upgrade != "" {
			return naoAbreCodex("o modelo %s abre com um aviso para trocar pelo %s, e o ajudante ficaria parado nele. Use o %s", modelo, x.Upgrade, x.Upgrade)
		}
		if !slices.Contains(x.Efforts, esforcoCodex{effort}) {
			var aceita []string
			for _, e := range x.Efforts {
				aceita = append(aceita, e.Nome)
			}
			return naoAbreCodex("o %s não tem o effort %q. Use %s", modelo, effort, strings.Join(aceita, ", "))
		}
		return nil
	}
	return naoAbreCodex("o modelo %q não está na lista do Codex. Use %s", modelo, strings.Join(servem, ", "))
}

// ---------- os argumentos ----------

// toml: o texto do JSON vale também no TOML.
func toml(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// comandoDoHookCodex: quem roda o hook no Windows é o PowerShell, que sem o & só mostraria o caminho. Nada do agente vai aqui,
// e por isso o resumo de confiança é o mesmo para todos.
func (n *Nucleo) comandoDoHookCodex() string { return "& '" + q(n.Exe) + "' hook-codex" }

func (n *Nucleo) argsHooksCodex() (args []string) {
	for _, ev := range eventosCodex {
		args = append(args, "-c", fmt.Sprintf(`hooks.%s=[{hooks=[{type="command",command=%s}]}]`, ev, toml(n.comandoDoHookCodex())))
	}
	return args
}

// confiarNosHooks: o -c que confia em cada hook nosso, e em mais nenhum. Faltando um, não abre: ele seria pulado calado.
func (n *Nucleo) confiarNosHooks(lidos []hookDoCodexLido) (string, error) {
	var confia []string
	for _, ev := range eventosCodex {
		i := slices.IndexFunc(lidos, func(h hookDoCodexLido) bool {
			return h.Origem == "sessionFlags" && strings.EqualFold(h.Evento, ev) && h.Comando == n.comandoDoHookCodex()
		})
		if i < 0 || !lidos[i].Ligado || lidos[i].Chave == "" || lidos[i].Resumo == "" {
			return "", naoAbreCodex("o Codex não aceitou os hooks do compasso (%s), e sem eles o git commit não fica negado. Se o dono desligou "+
				"os hooks no Codex dele, é preciso ligar; senão, a versão instalada é uma que o compasso ainda não conhece", ev)
		}
		confia = append(confia, fmt.Sprintf("%s={trusted_hash=%s}", toml(lidos[i].Chave), toml(lidos[i].Resumo)))
	}
	return "hooks.state={" + strings.Join(confia, ",") + "}", nil
}

// confiarNaPasta, só nesta sessão: num repositório em que a pessoa nunca abriu o Codex, ele pergunta se confia na pasta e espera.
// Para o orquestrador, que trabalha nela com a mesma permissão, o dono já aceitou. O Codex guarda o caminho em minúsculas, e não se
// sabe se as acentuadas mudam: vão as três formas.
func confiarNaPasta(pasta string) string {
	semAcento := strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			r += 'a' - 'A'
		}
		return r
	}, pasta)
	formas := []string{pasta, strings.ToLower(pasta), semAcento}
	slices.Sort(formas)
	var confia []string
	for _, p := range slices.Compact(formas) {
		confia = append(confia, toml(p)+`={trust_level="trusted"}`)
	}
	return "projects={" + strings.Join(confia, ",") + "}"
}

// sessaoCodex confere de novo e devolve o programa, as opções e o que vai a mais no ambiente. A chave do agente e quem ele é
// vão pelo ambiente; na linha de comando, que qualquer programa lê, só os nomes das variáveis.
func (n *Nucleo) sessaoCodex(e *espaco, ab Abertura, pasta string) (exe string, args, env []string, err error) {
	if err := n.cliBarrada(usoCodex); err != nil { // desligado enquanto ele esperava na fila
		return "", nil, nil, recusaCodex{textoRecusa(err)}
	}
	aj := ab.Agente
	conta := cmp.Or(aj.Conta, usoCodex) // a estragada, o exame recusa
	confianca, _, err := n.examinarCodex(e, conta, pasta, aj.Modelo, aj.Effort)
	if err != nil {
		return "", nil, nil, err
	}
	assinatura, err := n.assinaturaDoCodex(conta, pasta)
	if err != nil {
		return "", nil, nil, err
	}
	doDono, aviso := n.opcoesCodex(conta, pasta, permissaoBypass)
	if aviso != "" {
		n.eventoAgente(e, aj, "codex", errors.New(aviso))
	}
	mcp := fmt.Sprintf(`mcp_servers.%s={url=%s,default_tools_approval_mode="approve",http_headers={%s=%s},env_http_headers={%s="COMPASSO_AGENTE",%s="COMPASSO_WS",%s=%s}}`,
		n.nomeMCP(), toml(n.url()+"/mcp"), toml(HeaderProjeto), toml(caminhoNoHeader(e.Caminho)), toml(HeaderAgente), toml(HeaderWS), toml(HeaderChave), toml(envChave))
	// --no-daemon: sem ele fica um servidor do Codex rodando depois que o app fecha
	args = slices.Concat([]string{"--no-daemon"}, doDono, assinatura, n.argsHooksCodex(), []string{"-c", confianca, "-c", mcp, "-c", confiarNaPasta(pasta),
		"-c", "agents.enabled=false",
		// perguntas da abertura e do meio do caminho, que travariam um terminal sem ninguém
		"-c", "check_for_update_on_startup=false", "-c", "notice.hide_rate_limit_model_nudge=true"})
	quem := fmt.Sprintf("ws=%s&agente=%d&ab=%s", e.ID, aj.ID, n.marcar(e, aj.ID))
	return acharCodexUso(), args, []string{envDoHookCodex + "=" + quem}, nil
}

// Os avisos de parado que só o ajudante em Codex dá, depois do código dele.
const (
	codexNaoComecou = "abriu no Codex, mas não começou: a tela dele deve estar parada numa pergunta. " +
		"Peça ao dono para olhar o terminal dele, ou c-close e delegue de novo."
	codexSemGuarda = "não recebeu a task: os hooks do compasso não rodaram no Codex dele, e sem eles o git commit não fica negado. " +
		"Chame c-close e delegue de novo em outra cli. Se repetir, conte ao dono: pode ser uma versão nova do Codex."
)

// ---------- a prova de que começou ----------

// vigiarInicio: o Codex que abre com uma pergunta (rever hooks, confiar na pasta, uma versão nova) espera uma tecla sem dizer a
// ninguém, e nem chega ao c-my-task. Sem hook nenhum dentro da tolerância, o orquestrador é avisado. Daqui sai
// também a vigia dos turnos dele.
func (n *Nucleo) vigiarInicio(e *espaco, a RegAgente, v *aberturaAgente) {
	if codex, err := e.emCodex(a); err != nil || !codex || a.Papel != "ajudante" {
		return
	}
	n.vigiarTurno(e, a.ID, v, olhadaCodex{})
	n.Depois(n.tolerancia(), func() {
		n.fundo(func() {
			n.trava.Lock()
			comecou := v.pronto
			n.trava.Unlock()
			if !comecou {
				n.avisarDoParado(e, a, v, codexNaoComecou)
			}
		})
	})
}

var protocoloDoCodex = protocolo{extra: "- Antes de começar, leia o CLAUDE.md e o AGENTS.md da sua pasta, os que existirem: são as regras do projeto.\n" +
	"- git commit e git push são negados aqui, e o dono não responde perguntas nesta sessão: faltou uma decisão dele, entregue blocked com a pergunta.\n"}

// conferirGuarda, no c-my-task: a task só sai para o Codex em que o hook que nega o commit já rodou. Ele roda antes de cada ferramenta, esta
// inclusive, então quem chegou aqui sem ele está sem guarda.
func (n *Nucleo) conferirGuarda(c chamador) error {
	v := n.abertura(c.e, c.a.ID)
	n.trava.Lock()
	guardado, contar := v.guardado, !v.semGuarda
	v.semGuarda = v.semGuarda || !guardado
	n.trava.Unlock()
	if guardado {
		return nil
	}
	if contar {
		n.eventoAgente(c.e, c.a, "sem_guarda", errors.New("o hook PreToolUse do compasso não rodou no Codex"))
		n.avisarDoParado(c.e, c.a, v, codexSemGuarda)
	}
	return errors.New("a task não foi entregue a você: os hooks do compasso não rodaram neste Codex. Não faça nada e encerre o turno; o orquestrador já foi avisado")
}
