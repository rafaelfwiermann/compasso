package main

// O comando que abre a sessão de um agente: o molde do clis.json, as opções do claude e o settings.json com os hooks.

import (
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/google/uuid"
)

// cliPadrao: molde do claude, partido em argumentos por partir(). "worker-{id}" vira o nome da sessão (o texto é o mesmo
// do núcleo antigo, para o clis.json migrado valer).
var cliPadrao = map[string]string{
	"claude": "claude --model {modelo} --effort {effort} --dangerously-skip-permissions -n worker-{id} {prompt}",
}

var (
	reID    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
	reToken = regexp.MustCompile(`^[A-Za-z0-9._\[\]-]{1,40}$`)
	// o que o --model do claude aceita (code.claude.com/docs/en/model-config): apelidos e ids completos, com [1m] opcional
	reModelo = regexp.MustCompile(`^(haiku|sonnet|opus|fable|best|opusplan|default|claude-[a-z0-9.-]{1,60})(\[1m\])?$`)
	esforcos = []string{"low", "medium", "high", "xhigh", "max"} // o --effort do claude só avisa e ignora os outros
)

// semTelaCheia: em tela cheia o Claude Code não deixa histórico no terminal, e o app depende dele. Vai no ambiente, e não
// como "tui" no settings.json, porque vence também o CLAUDE_CODE_NO_FLICKER da pessoa.
const semTelaCheia = "CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1"

// rotaAguardar também diz, no settings.json de um agente já aberto, que ele tem como ser acordado.
const rotaAguardar = "/interno/aguardar"

// chamadaInicial vai na pergunta inicial do ajudante: é como o UserPromptSubmit dela se distingue de uma mensagem do dono.
const chamadaInicial = "Chame a ferramenta c-my-task"

// O primeiro pedido ao ajudante; a sessão que o dono recomeçou no meio leva o recomecouNoMeio e manda seguir.
const (
	pedidoAoAjudante = "Voce e o %s, ajudante da missao M%v no compasso (task %s). %s" + chamadaInicial + " do MCP %s e %s. " +
		"Ao terminar, chame c-deliver."
	sigaDoComeco    = "siga o que ela devolver"
	recomecouNoMeio = "O dono recomecou a sua sessao no meio do trabalho. "
	estavaPausado   = "Voce estava pausado, e o orquestrador pede que siga com a task. "
	sigaDeOndeParou = "continue de onde parou, conferindo antes o que ja esta pronto e se algum comando seu ainda roda"
)

// lerCLIs lê o clis.json da pasta; sem o arquivo, grava o padrão (o dono edita para trocar o molde). O "codex" existe mesmo
// sem estar no arquivo, que pode ser de antes dele.
func lerCLIs(dir string) (map[string]string, error) {
	c := map[string]string{}
	caminho := filepath.Join(dir, "clis.json")
	err := lerJSON(caminho, &c)
	if errors.Is(err, os.ErrNotExist) {
		c, err = maps.Clone(cliPadrao), gravarJSON(caminho, cliPadrao)
	} else if err != nil {
		return nil, fmt.Errorf("clis.json ilegível: %w", err)
	}
	if c[usoCodex] == "" {
		c[usoCodex] = moldeCodex
	}
	return c, err
}

// partir separa o molde em argumentos: espaço divide, aspas simples ou duplas juntam, barra invertida é literal.
// Um "&" na frente (a linha já foi PowerShell) sai.
func partir(linha string) ([]string, error) {
	var out []string
	var b strings.Builder
	var aspas rune
	tem := false
	for _, r := range linha + " " {
		switch {
		case aspas != 0 && r == aspas:
			aspas = 0
		case aspas != 0:
			b.WriteRune(r)
		case r == '\'' || r == '"':
			aspas, tem = r, true
		case r == ' ' || r == '\t':
			if tem {
				out = append(out, b.String())
			}
			b.Reset()
			tem = false
		default:
			b.WriteRune(r)
			tem = true
		}
	}
	if aspas != 0 {
		return nil, errors.New("aspas sem par no molde")
	}
	if len(out) > 0 && out[0] == "&" {
		out = out[1:]
	}
	if len(out) == 0 {
		return nil, errors.New("molde vazio")
	}
	return out, nil
}

func ehClaude(exe string) bool { return nomeDoExe(exe) == "claude" }

func nomeDoExe(exe string) string {
	nome := strings.ToLower(filepath.Base(exe))
	return strings.TrimSuffix(nome, filepath.Ext(nome))
}

// negadasClaude: o ajudante não commita nem dá push. A regra de deny vale mesmo com --dangerously-skip-permissions.
// shortcut: casa só o comando começando por "git commit|push" (git -C x push, sh -c "git push" passam); upgrade: hook PreToolUse.
const negadasClaude = "Bash(git commit),Bash(git commit *),Bash(git push),Bash(git push *)," +
	"PowerShell(git commit),PowerShell(git commit *),PowerShell(git push),PowerShell(git push *)"

// comBloqueio: no fim, depois do prompt (a opção aceita vários valores e engoliria o prompt se viesse antes).
func comBloqueio(args []string) []string { return append(args, "--disallowedTools", negadasClaude) }

// retomada: a conversa que a abertura continua; vazia = conversa nova.
type retomada struct {
	sessao   string // session_id
	origem   string // a que fica na linha da sessão: "resume" é o que diz que o agente foi reaberto (status.go)
	arquivo  string // a transcrição
	repetida bool   // há outra com o mesmo id noutra pasta do Claude Code: só pelo arquivo ele acha a certa
	segue    bool   // ajudante recomeçado com trabalho a fazer: a pergunta inicial o manda continuar
	pausa    bool   // volta de uma pausa (pausar.go)
}

// comandoAjudante grava o settings.json e monta o comando pelo molde do clis.json. Na retomada, o molde vai sem a pergunta
// inicial, a não ser que ele deva seguir.
func (n *Nucleo) comandoAjudante(e *espaco, t RegTask, ab Abertura, partes []string, volta retomada) (Comando, error) {
	aj := ab.Agente
	pasta, err := e.pastaParaAbrir(aj)
	if err != nil {
		return Comando{}, err
	}
	agente, err := n.agenteDoAjudante(claudeDe(aj), e.Caminho, ab.Dir)
	if err != nil {
		return Comando{}, err
	}
	if err := os.MkdirAll(ab.Dir, 0o755); err != nil {
		return Comando{}, err
	}
	// sem aspas duplas: o PowerShell 5 as perde ao passar o argumento a um programa
	antes, siga := "", sigaDoComeco
	if volta.segue {
		antes, siga = recomecouNoMeio, sigaDeOndeParou
		if volta.pausa {
			antes = estavaPausado
		}
	}
	prompt := fmt.Sprintf(pedidoAoAjudante, aj.Codigo(), ab.Missao, t.Codigo, antes, n.nomeMCP(), siga)
	troca := strings.NewReplacer("worker-{id}", aj.SessaoNome, "{sessao}", aj.SessaoNome, "{modelo}", aj.Modelo, "{effort}", aj.Effort,
		"{id}", t.Codigo, "{prompt}", prompt)
	var args []string
	for _, p := range partes {
		if volta.sessao == "" || volta.segue || !strings.Contains(p, "{prompt}") {
			args = append(args, troca.Replace(p))
		}
	}
	if volta.sessao == "" || volta.segue {
		n.vaiComecar(e, aj.ID)
	}
	exe, args := args[0], args[1:]
	if ehClaude(exe) {
		opcoes, err := n.sessaoClaude(e, ab, volta, volta.pausa && !volta.segue)
		if err != nil {
			return Comando{}, err
		}
		if agente != "" {
			opcoes = append(opcoes, "--agent", agente)
		}
		args = comBloqueio(append(opcoes, args...))
		if pasta != e.Caminho {
			mcp, err := n.mcpDaPasta(e, ab.Dir)
			if err != nil {
				return Comando{}, err
			}
			args = append(mcp, args...) // na frente, como o da memória (ligacao.no)
		}
	}
	var env []string
	if ehCodex(exe) {
		var opcoes []string
		if exe, opcoes, env, err = n.sessaoCodex(e, ab, pasta); err != nil {
			return Comando{}, err
		}
		args = append(opcoes, args...)
	}
	daConta, err := n.envParaAbrir(iaDoExe(exe), aj)
	if err != nil {
		return Comando{}, err
	}
	cmd := n.comando(e, aj, exe, args)
	cmd.Cwd, cmd.Env = pasta, slices.Concat(cmd.Env, daConta, env)
	if n.appNoProjeto(e) != "" {
		cmd.Env = append(cmd.Env, voltaParaCasa)
	}
	return cmd, nil
}

func (n *Nucleo) aberturaDe(e *espaco, m RegMissao, a RegAgente, dir string) Abertura {
	return Abertura{Agente: a, WS: e.ID, Slug: e.Slug, Projeto: e.Caminho, Missao: m.Num, Dir: dir, URL: n.url()}
}

func (n *Nucleo) comando(e *espaco, a RegAgente, exe string, args []string) Comando {
	return Comando{Exe: exe, Args: args, Cwd: e.Caminho,
		Env: []string{"COMPASSO_URL=" + n.url(), "COMPASSO_WS=" + e.ID, "COMPASSO_AGENTE=" + strconv.FormatInt(a.ID, 10), semTelaCheia}}
}

// sessaoClaude grava o settings.json (hooks) e a linha da sessão, e devolve as opções do claude.
func (n *Nucleo) sessaoClaude(e *espaco, ab Abertura, volta retomada, calado bool) ([]string, error) {
	arq := filepath.Join(ab.Dir, "settings.json")
	s := RegSessao{AgenteID: ab.Agente.ID, SessionID: volta.sessao, Origem: volta.origem, Transcricao: volta.arquivo}
	opcao := "--resume"
	if volta.sessao == "" {
		s.SessionID, s.Origem, opcao = uuid.NewString(), "startup", "--session-id"
	}
	qual := s.SessionID
	if volta.repetida { // o --resume também aceita o arquivo; pelo id, ele abriria a versão errada ou não acharia nenhuma
		qual = volta.arquivo
	}
	// Transcricao vazia = o SessionStart ainda não chegou
	if err := e.reg.AbrirSessao(s); err != nil {
		return nil, err
	}
	if err := gravarJSON(arq, n.settings(e, ab.Agente, calado)); err != nil { // depois da sessão: o sinaisDe compara as horas
		return nil, err
	}
	return []string{opcao, qual, "--settings", arq}, nil
}

// settings: os hooks do agente (vai no --settings, que soma com os do usuário). O SessionStart só aceita command; o
// aguardar do fim do turno é o que acorda o agente parado, e o timeout enorme existe porque hook morto por tempo não acorda a
// sessão.
// calado: a sessão volta sem pergunta inicial, e sem resposta não há Stop; quem espera os avisos é o SessionStart.
func (n *Nucleo) settings(e *espaco, a RegAgente, calado bool) map[string]any {
	quem := fmt.Sprintf("?ws=%s&agente=%d&ab=%s", e.ID, a.ID, n.marcar(e, a.ID))
	// command + args: o Claude Code chama o exe direto, sem shell. Num texto só ele roda no Git Bash ou, num computador
	// sem ele, no PowerShell, onde a forma com o exe entre aspas é erro de sintaxe.
	cmd := func(sub, rota string, timeout int) map[string]any {
		return map[string]any{"type": "command", "command": n.Exe, "args": []string{sub, n.url() + rota + quem}, "timeout": timeout}
	}
	// a chave vai pelo ambiente do processo, e aqui só o nome da variável
	web := func(rota string) map[string]any {
		return map[string]any{"type": "http", "url": n.url() + rota + quem, "timeout": 5,
			"headers": map[string]string{HeaderChave: "$" + envChave}, "allowedEnvVars": []string{envChave}}
	}
	um := func(h map[string]any) []any { return []any{map[string]any{"hooks": []any{h}}} }
	hooks := map[string]any{
		"SessionStart": um(cmd("hook", "/interno/sessao", 10)),
		"SessionEnd":   um(web("/interno/sessao")),
	}
	// diálogo aberto na tela (testado na 2.1.355, em bypass): PermissionRequest vem antes da pergunta, do plano e do pedido
	// de permissão; o PreToolUse dá o id da pergunta e do plano. O que cada um dos demais fecha está em dialogos.sinal: o
	// Esc só dá Interrupt, e a recusa com texto só dá PostToolBatch. Do Notification só vêm os do limite de uso (o idle_prompt
	// não é espera).
	// A resposta só decide algo na volta do limite de uso (limite.go) e na permissão do ajudante (permissao.go). O timeout (em segundos) descarta o aviso de quem
	// demora: com a máquina cheia 1 s não bastava. É também o máximo que um servidor travado atrasa cada sinal; desligado,
	// recusa na hora.
	aviso := web("/interno/espera")
	so := func(filtro string) []any { return []any{map[string]any{"matcher": filtro, "hooks": []any{aviso}}} }
	hooks["PreToolUse"] = so("AskUserQuestion|ExitPlanMode")
	hooks["Notification"] = so(avisoVoltou + "|" + avisoEnter + "|" + avisoDesistiu)
	for _, ev := range []string{"PermissionRequest", "PostToolUse", "PostToolUseFailure", "PostToolBatch", "Elicitation", "ElicitationResult",
		"UserPromptSubmit", "Stop", "StopFailure", "SubagentStop", "Interrupt"} {
		hooks[ev] = um(aviso)
	}
	espera := cmd("aguardar", rotaAguardar, 604800)
	espera["asyncRewake"] = true
	fimDoTurno := []any{map[string]any{"hooks": []any{espera, aviso}}}
	// o turno que acaba em erro também: quem foi acordado já gastou o aguardar, e sem outro ninguém o acorda de novo
	hooks["Stop"], hooks["StopFailure"] = fimDoTurno, fimDoTurno
	if calado {
		hooks["SessionStart"] = append(hooks["SessionStart"].([]any), um(espera)...)
	}
	// o servidor do canal também aqui: a aprovação do settings.local.json do projeto depende de o Claude Code rodar o Git
	s := map[string]any{"hooks": hooks, "enabledMcpjsonServers": []string{n.nomeMCP()},
		"autoContinueAtUsageLimit": n.config().LimiteContinuar} // vence a configuração da pessoa, ligada ou desligada
	if !n.arquivoManda(e.Caminho) {
		forcarAssinatura(s, n.pastaDaConta(usoClaude, claudeDe(a)))
	}
	maps.Copy(s, opcoesClaude(n.config()))
	n.porStatusLine(s, e.Caminho, "/interno/uso"+quem)
	if a.Papel == "orquestrador" {
		// ele delega pelo c-delegate, onde o dono vê: sem subagente nem workflow (o deny tira a ferramenta da lista; visto na 2.1.357)
		s["disableWorkflows"] = true
		s["permissions"] = map[string]any{"deny": []string{"Agent"}}
		somarExtras(s, escolhasDoClaude(n.config(), e.Caminho), n.nomeMCP(), nil)
	} else {
		enxugar(s, n.config().AjudanteEnxuto)
		if negados := n.mcpsNegados(e, a); len(negados) > 0 {
			s["deniedMcpServers"] = negados
		}
		if app := n.appNoProjeto(e); app != "" {
			nega := s["permissions"].(map[string]any)
			nega["deny"] = append(nega["deny"].([]string), negadasDoApp(app)...)
		}
		pedidas := e.skillsDe(a)
		somarExtras(s, escolhasDoClaude(n.config(), e.Caminho), n.nomeMCP(), pedidas)
		// a skill que a delegação escolheu volta, mesmo sendo das que saem
		fora := s["skillOverrides"].(map[string]string)
		for _, nome := range pedidas {
			if fora[nome] != "" {
				fora[nome] = "on"
			}
		}
	}
	return s
}

// skillsEnxugadas: as que vêm dentro do Claude Code e o ajudante não usa.
const skillsEnxugadas = "update-config keybindings-help fewer-permission-prompts claude-approvals loop schedule eval-builder plugin-authoring init"

// foraDoAjudante: as skills que todo ajudante abre sem.
func foraDoAjudante() []string {
	nomes := strings.Fields(skillsEnxugadas)
	for _, nome := range strings.Fields("android-widget-builder iphone-widget-builder built-in-browser chrome-browser computer-use deep-research google-workspace skill-creator") {
		nomes = append(nomes, "anthropic-skills:"+nome)
	}
	return nomes
}

// enxugar: o que o ajudante não usa e pesa na abertura. Vai junto dos hooks: um segundo --settings apagaria o primeiro.
// Desligado, ele abre como o Claude da pessoa; as duas listas ficam, vazias, para quem soma a elas depois.
func enxugar(s map[string]any, ligado bool) {
	nega, fora := []string{}, map[string]string{}
	if ligado {
		s["autoMemoryEnabled"] = false
		s["enableArtifact"] = false
		s["disableClaudeAiConnectors"] = true
		s["disableWorkflows"] = true
		nega = []string{"ScheduleWakeup", "ReportFindings", "ListAgents"}
		for _, nome := range foraDoAjudante() {
			fora[nome] = "off"
		}
	}
	s["permissions"] = map[string]any{"deny": nega}
	s["skillOverrides"] = fora
}
