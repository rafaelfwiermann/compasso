package main

// Levar para uma conta nova o que a pessoa já configurou na do programa: instruções, skills, agentes, configurações e MCPs. Vai o que
// está nas listas daqui, e a resposta diz o que ficou de fora. O login, a cobrança por uso e as conversas nunca vão. A conta do programa
// só é lida, e o que já há na conta nova só é trocado quando o pedido diz o nome do arquivo.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

// o estado de cada item
const (
	levaria   = "levaria" // só olhando: ainda não está na conta, ou será trocado
	levado    = "levado"
	jaIgual   = "igual"
	diferente = "diferente" // já há outro na conta; só vai se o pedido disser o nome dele em trocar
	naoDa     = "nao_da"    // o motivo diz por quê
	fica      = "fica"      // existe na do programa, e não vai
)

type itemLevado struct {
	Nome   string   `json:"nome"`
	Tipo   string   `json:"tipo"` // arquivo ou pasta
	Estado string   `json:"estado"`
	Motivo string   `json:"motivo,omitempty"`
	Leva   []string `json:"leva,omitempty"` // os nomes dos campos e dos MCPs, nunca os valores
	Fora   []deFora `json:"fora,omitempty"`
	// dos que vão, os que podem ter uma senha escrita pela pessoa. No env, com o nome da variável (env.HTTPS_PROXY)
	PodeTerSenha []string `json:"pode_ter_senha,omitempty"`
}

type deFora struct {
	Campo  string `json:"campo"`
	Motivo string `json:"motivo"`
}

type levados struct {
	Conta string       `json:"conta"`
	Itens []itemLevado `json:"itens"`
	Aviso string       `json:"aviso,omitempty"` // só se algum item pode ter senha
	Erro  string       `json:"erro,omitempty"`  // só ao adicionar: a conta existe, e nada foi levado
}

// contaAdicionada: sem o pedido de levar, é a configuração de sempre.
type contaAdicionada struct {
	Config
	Levado *levados `json:"levado,omitempty"`
}

const (
	foraLogin        = "É de login, cobrança por uso ou endereço, e nunca vai."
	foraDesconhecido = "Não está na lista do que o compasso leva."
	foraMCP          = "Este MCP tem um campo que o compasso não conhece, e pela metade ele poderia abrir com mais do que você deixou."
	foraModelo       = "O modelo é de outro provedor, e a assinatura não o tem."

	avisoSenha = "Login e chave de cobrança nunca vão. Mas a senha que você escreveu dentro de um hook, plugin, linha de status, MCP ou proxy vai junto, neste mesmo computador."
)

// ---------- as listas ----------

// camposClaude: o que vai do settings.json. O env e os modelos ainda passam por uma conferência.
var camposClaude = strings.Fields(`
	$schema advisorModel agent agentPushNotifEnabled allowedHttpHookUrls allowedMcpServers alwaysThinkingEnabled askUserQuestionTimeout
	attribution autoCompactEnabled autoConnectIde autoContinueAtUsageLimit autoInstallIdeExtension autoMemoryDirectory autoMemoryEnabled
	autoMode autoScrollEnabled autoUpdatesChannel availableModels awaySummaryEnabled axScreenReader claudeMdExcludes cleanupPeriodDays
	defaultShell deniedMcpServers diffTool disableAgentView disableAllHooks disableArtifact disableAutoMode disableBundledSkills
	disableClaudeAiConnectors disableDeepLinkRegistration disableRemoteControl disableSkillShellExecution disableWorkflows
	disabledMcpjsonServers editorMode effortLevel emojiCompletionEnabled enableAllProjectMcpServers enableArtifact enabledMcpjsonServers
	enabledPlugins env externalEditorContext extraKnownMarketplaces fallbackModel feedbackSurveyRate
	fileCheckpointingEnabled fileSuggestion footerLinksRegexes hooks httpHookAllowedEnvVars includeCoAuthoredBy includeGitInstructions
	inputNeededNotifEnabled language minimumVersion model outputStyle permissionExplainerEnabled permissions plansDirectory pluginConfigs
	preferredNotifChannel prefersReducedMotion prUrlTemplate remoteControlAtStartup respectGitignore respondToBashCommands sandbox
	showClearContextOnPlanAccept showThinkingSummaries showTurnDuration skillListingBudgetFraction skillListingMaxDescChars skillOverrides
	skipDangerousModePermissionPrompt skipWebFetchPreflight skippedMarketplaces skippedPlugins spinnerTipsEnabled spinnerTipsOverride
	spinnerVerbs statusLine subagentStatusLine syntaxHighlightingDisabled teammateMode terminalProgressBarEnabled theme tui
	useAutoModeDuringPlan verbose viewMode vimInsertModeRemaps voice voiceEnabled wheelScrollAccelerationEnabled
	workflowKeywordTriggerEnabled workflowSizeGuideline worktree`)

// envClaude: as variáveis do env do settings.json que vão, com as de certificado. O resto pode ser chave com qualquer nome.
var envClaude = append(strings.Fields(`
	ANTHROPIC_DEFAULT_FABLE_MODEL ANTHROPIC_DEFAULT_HAIKU_MODEL ANTHROPIC_DEFAULT_OPUS_MODEL ANTHROPIC_DEFAULT_SONNET_MODEL ANTHROPIC_MODEL
	ANTHROPIC_SMALL_FAST_MODEL BASH_DEFAULT_TIMEOUT_MS BASH_MAX_OUTPUT_LENGTH BASH_MAX_TIMEOUT_MS CLAUDE_AUTOCOMPACT_PCT_OVERRIDE
	CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR CLAUDE_CODE_AUTO_COMPACT_WINDOW CLAUDE_CODE_DISABLE_1M_CONTEXT
	CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN CLAUDE_CODE_DISABLE_AUTO_MEMORY
	CLAUDE_CODE_DISABLE_BACKGROUND_TASKS CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS
	CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC CLAUDE_CODE_DISABLE_TERMINAL_TITLE CLAUDE_CODE_EFFORT_LEVEL
	CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS CLAUDE_CODE_GIT_BASH_PATH
	CLAUDE_CODE_MAX_OUTPUT_TOKENS CLAUDE_CODE_NO_FLICKER CLAUDE_CODE_SHELL CLAUDE_CODE_SUBAGENT_MODEL CLAUDE_CODE_USE_POWERSHELL_TOOL
	DISABLE_AUTOUPDATER DISABLE_ERROR_REPORTING DISABLE_TELEMETRY DISABLE_UPDATES ENABLE_TOOL_SEARCH HTTPS_PROXY HTTP_PROXY
	MAX_MCP_OUTPUT_TOKENS MAX_THINKING_TOKENS MCP_TIMEOUT MCP_TOOL_TIMEOUT NO_PROXY SLASH_COMMAND_TOOL_CHAR_BUDGET USE_BUILTIN_RIPGREP`), certificados...)

var (
	modelosClaude = strings.Fields("advisorModel availableModels fallbackModel model")
	// camposMCPClaude: como no Codex, o servidor vai inteiro ou não vai
	camposMCPClaude   = strings.Fields("alwaysLoad args command env headers headersHelper oauth timeout type url")
	camposOAuthClaude = strings.Fields("authServerMetadataUrl callbackPort clientId scopes")
	// negadosNoProjeto: o que a pessoa desligou num projeto, no .claude.json. Sem isso, o MCP que vai abriria ligado lá
	negadosNoProjeto = strings.Fields("disabledMcpServers disabledMcpjsonServers")

	// comSenhaClaude: roda comando ou fala com um serviço, e a pessoa pode ter escrito uma senha ali. Nos outros campos, só dentro de um endereço
	comSenhaClaude    = strings.Fields("fileSuggestion hooks pluginConfigs statusLine subagentStatusLine")
	reSenhaNoEndereco = regexp.MustCompile(`://[^/\s"']*@|"headers"`)

	pastasQueVao = map[string][]string{usoClaude: {"rules", "skills", "agents", "commands"}, usoCodex: {"skills"}}
	trocaveis    = map[string][]string{usoClaude: {"CLAUDE.md", "settings.json", ".claude.json"}, usoCodex: {"AGENTS.md", "config.toml"}}
	// queFicam: o que a pessoa pode ter e estranhar a falta
	queFicam = map[string][][2]string{
		usoClaude: {{"keybindings.json", foraDesconhecido}, {"output-styles", foraDesconhecido}, {"themes", foraDesconhecido}, {"workflows", foraDesconhecido},
			{"plugins", "Vai só a lista dos ligados: o Claude pode ter de baixar cada um de novo na conta nova."}},
		usoCodex: {{"AGENTS.override.md", foraDesconhecido}, {"hooks.json", foraDesconhecido}, {"plugins", foraDesconhecido}, {"prompts", foraDesconhecido},
			{"rules", "Os comandos que você liberou ou proibiu no Codex não vão: a conta nova começa sem essa lista."}},
	}
)

// ---------- levar ----------

// levada é uma passada. de é a pasta da conta do programa, que só se lê; para, a da conta nova.
type levada struct {
	de, para string
	fazer    bool
	trocar   []string
	itens    []itemLevado
}

// levarParaConta diz o que levaria ou, com fazer, leva. Repetida, dá no mesmo. trocar: os arquivos que podem ser trocados na conta.
func (n *Nucleo) levarParaConta(conta string, fazer bool, trocar []string) (v levados, err error) {
	c := n.config()
	ia, id, err := c.contaDoPedido(conta)
	if err == nil && id == "" {
		err = erroCampo{"conta", "é da conta do programa que as coisas vão: escolha outra"}
	}
	if err == nil {
		err = n.contaComPasta(ia, id, "")
	}
	for _, nome := range trocar {
		if err == nil && !slices.Contains(trocaveis[ia], nome) {
			err = erroCampo{"trocar", "só dá para trocar " + strings.Join(trocaveis[ia], ", ")}
		}
	}
	if err != nil {
		return v, err
	}
	n.levando.Lock()
	defer n.levando.Unlock()
	l := &levada{de: n.pastaDaConta(ia, ""), para: n.pastaDaConta(ia, id), fazer: fazer, trocar: trocar, itens: []itemLevado{}}
	serve, err := n.podeLigar(l.de)
	if err != nil {
		return v, recusado("não consegui conferir as pastas das contas: %s", porQueNaoDeu(err))
	}
	if existe(l.de) {
		if real, err := caminhoReal(l.de); err != nil || estaEm(real, serve.contas) {
			return v, recusado("a pasta que o %s usa fora do compasso não se lê ou é a de uma conta do compasso (veja a variável CODEX_HOME do Windows): não há de onde levar",
				programasUso[ia].nome)
		}
	}
	if real, err := caminhoReal(l.para); err != nil || chavePasta(real) != chavePasta(filepath.Join(serve.contas, id)) {
		return v, recusado("a pasta desta conta não se lê ou leva para outro lugar, e levar gravaria lá: em %s, troque a ligação por uma pasta comum", n.pastaDasContas())
	}
	if ia == usoClaude {
		l.doClaude(n.Casa)
	} else {
		l.arquivo("AGENTS.md", filepath.Join(l.de, "AGENTS.md"), func(orig, atual []byte) (arquivoNovo, error) {
			return arquivoNovo{texto: string(orig), igual: bytes.Equal(orig, atual)}, nil
		})
		l.arquivo("config.toml", filepath.Join(l.de, "config.toml"), levarToml)
	}
	for _, nome := range pastasQueVao[ia] {
		l.pasta(nome, serve)
	}
	for _, x := range queFicam[ia] {
		if existe(filepath.Join(l.de, x[0])) {
			l.itens = append(l.itens, itemLevado{Nome: x[0], Tipo: tipoDe(filepath.Join(l.de, x[0])), Estado: fica, Motivo: x[1]})
		}
	}
	if fazer {
		n.levadas.Store(id, time.Now())
		estados := map[string]string{} // só os nomes fixos daqui: campo, MCP e erro podem ter o que é da pessoa
		for _, it := range l.itens {
			estados[it.Nome] = it.Estado
		}
		n.evento(n.Casa, map[string]any{"ev": "contas", "acao": "levar", "conta": id, "itens": estados})
	}
	v = levados{Conta: id, Itens: l.itens}
	if slices.ContainsFunc(l.itens, func(it itemLevado) bool { return len(it.PodeTerSenha) > 0 }) {
		v.Aviso = avisoSenha
	}
	return v, nil
}

func tipoDe(p string) string {
	if st, err := os.Stat(p); err == nil && st.IsDir() {
		return "pasta"
	}
	return "arquivo"
}

// doClaude: os MCPs só vão se o que a pessoa negou no settings.json também está na conta.
func (l *levada) doClaude(casa string) {
	_, claudeJSON := arquivosDoClaude(casa, "")
	l.arquivo("CLAUDE.md", filepath.Join(l.de, "CLAUDE.md"), levarInstrucoes)
	ajustes, serve := l.arquivo("settings.json", filepath.Join(l.de, "settings.json"), levarAjustes)
	if serve {
		orig, err := lerDaPessoa(filepath.Join(l.de, "settings.json"))
		serve = errors.Is(err, os.ErrNotExist) || err == nil && (vazio(orig) || negacoesEm(orig, ajustes))
	}
	l.arquivo(".claude.json", claudeJSON, func(orig, atual []byte) (arquivoNovo, error) {
		a, err := levarMCPs(orig, atual)
		if err == nil && len(a.leva) > 0 && !serve {
			err = errors.New("o settings.json não foi, e nele pode haver MCP que você negou ou que só abre perguntando: resolva o settings.json primeiro")
		}
		return a, err
	})
}

// arquivoNovo: o que um arquivo da conta passaria a ser. Sem nada em texto, não há o que levar.
type arquivoNovo struct {
	texto string
	igual bool // o que há na conta já serve
	soma  bool // só acrescenta ao que há na conta, sem trocar nada
	leva  []string
	fora  []deFora
	senha []string
}

func (a *arquivoNovo) levar(nome string) { a.leva = juntarNome(a.leva, nome) }

func (a *arquivoNovo) marcarSenha(nome string) { a.senha = juntarNome(a.senha, nome) }

func juntarNome(lista []string, nome string) []string {
	if nome = nomeQueSai(nome); slices.Contains(lista, nome) {
		return lista
	}
	return append(lista, nome)
}

// nomeQueSai: o nome é da pessoa, e na resposta não pode sair um e-mail nem uma senha.
func nomeQueSai(nome string) string {
	if nome = umaLinha(nome, 100); dadoPessoal(nome) != "" {
		return "um campo que parece ter senha ou dado pessoal no nome"
	}
	return nome
}

func (a *arquivoNovo) deixar(campo, motivo string) {
	if x := (deFora{nomeQueSai(campo), motivo}); !slices.Contains(a.fora, x) {
		a.fora = append(a.fora, x)
	}
}

// arquivo leva um arquivo, inteiro ou nada. atual é nil se a conta não o tem. Devolve o que fica valendo na conta, e false se não deu
// para ler ou gravar.
func (l *levada) arquivo(nome, origem string, montar func(orig, atual []byte) (arquivoNovo, error)) (ficou []byte, ok bool) {
	it := itemLevado{Nome: nome, Tipo: "arquivo"}
	defer func() {
		if it.Estado != "" {
			l.itens = append(l.itens, it)
		}
	}()
	falhou := func(motivo string) ([]byte, bool) {
		it.Estado, it.Motivo = naoDa, motivo
		return nil, false
	}
	orig, err := lerDaPessoa(origem)
	if errors.Is(err, os.ErrNotExist) || err == nil && vazio(orig) {
		return nil, true
	} else if err != nil {
		return falhou("Não li o seu " + nome + ": " + porQueNaoDeu(err) + ".")
	}
	destino := filepath.Join(l.para, nome)
	atual, err := lerDaPessoa(destino)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return falhou("Não li o " + nome + " que já há na conta: " + porQueNaoDeu(err) + ".")
	}
	tem := atual
	if vazio(tem) {
		tem = nil
	}
	a, err := montar(orig, tem)
	it.Leva, it.Fora, it.PodeTerSenha = a.leva, a.fora, a.senha
	switch {
	case err != nil:
		return falhou("O " + nome + " não vai: " + err.Error() + ".")
	case a.texto == "":
		if len(a.fora) > 0 {
			it.Estado, it.Motivo = fica, "Não há nada nele que possa ir."
		}
		return atual, true
	case a.igual:
		it.Estado = jaIgual
		return atual, true
	case tem != nil && !a.soma && !slices.Contains(l.trocar, nome):
		it.Estado, it.Motivo = diferente, "A conta já tem um "+nome+" diferente, e ele não foi trocado."
		if slices.Contains(a.leva, "permissions") {
			it.Motivo += " O que você proíbe no seu (permissions) também não foi."
		}
		return atual, true
	case !l.fazer:
		it.Estado = levaria
		return []byte(a.texto), true
	}
	err = nil                                   // sem o "não existe" da leitura
	if atual != nil && nome != ".claude.json" { // o trocado fica ao lado, como settings-1.json; o .claude.json tem o e-mail da conta
		err = guardarAoLado(destino, string(atual))
	}
	if err == nil {
		err = gravarSeNaoMudou(destino, a.texto, atual) // o programa aberto na conta grava nele
	}
	if errors.Is(err, errMudou) {
		return falhou("O " + nome + " da conta mudou neste instante: tente de novo.")
	} else if err != nil {
		return falhou("Não gravei o " + nome + ": " + porQueNaoDeu(err) + ". O que havia na conta continua lá.")
	}
	it.Estado = levado
	return []byte(a.texto), true
}

func vazio(b []byte) bool { return len(bytes.TrimSpace(b)) == 0 }

func lerDaPessoa(arq string) ([]byte, error) {
	st, err := os.Stat(arq)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() {
		return nil, fs.ErrInvalid
	}
	b, err := lerArquivo(arq)
	return semBOM(b), err
}

// porQueNaoDeu: sem o caminho nem o texto do Windows, que vem na língua dele.
func porQueNaoDeu(err error) string {
	switch {
	case errors.Is(err, windows.ERROR_DISK_FULL), errors.Is(err, windows.ERROR_HANDLE_DISK_FULL):
		return "o disco está cheio"
	case errors.Is(err, fs.ErrPermission), errors.Is(err, windows.ERROR_SHARING_VIOLATION), errors.Is(err, windows.ERROR_LOCK_VIOLATION):
		return "está aberto em outro programa, ou o Windows não dá permissão"
	case errors.Is(err, fs.ErrInvalid):
		return "não é um arquivo comum"
	}
	var cod windows.Errno
	if errors.As(err, &cod) {
		return fmt.Sprintf("o Windows não deixou (erro %d)", uint32(cod))
	}
	return "o Windows não deixou"
}

// ---------- pastas ----------

// ligacoes: as pastas de verdade em que o que se liga pode estar, e a das contas, em que não pode.
type ligacoes struct {
	casa, programa, contas string
}

func (n *Nucleo) podeLigar(programa string) (r ligacoes, err error) {
	if r.casa, err = caminhoReal(n.Casa); err != nil {
		return r, err
	}
	if r.contas, err = caminhoReal(n.pastaDasContas()); err != nil {
		return r, err
	}
	r.programa, err = caminhoReal(programa)
	if errors.Is(err, os.ErrNotExist) {
		r.programa, err = programa, nil
	}
	return r, err
}

// naoServe: por que esta pasta da pessoa não pode ser ligada; "" = pode.
func (r ligacoes) naoServe(pasta string) string {
	real, err := caminhoReal(pasta)
	switch {
	case err != nil:
		return "Não abri a sua: " + porQueNaoDeu(err) + "."
	case ehDeRede(real):
		return "A sua fica na rede, e o Windows não deixa ligar."
	case estaEm(real, r.contas) || estaEm(r.contas, real):
		return "A sua leva de volta à pasta das contas, e daria voltas sem fim."
	case !estaEm(real, r.casa) && !estaEm(real, r.programa):
		return "A sua leva para fora da sua pasta de usuário, e o compasso não liga o que pode não ser seu."
	}
	return ""
}

// pasta liga a da pessoa na conta: o que ela mudar numa aparece na outra. A que já há na conta não é trocada: seria apagar.
func (l *levada) pasta(nome string, pode ligacoes) {
	sua, dela := filepath.Join(l.de, nome), filepath.Join(l.para, nome)
	if st, err := os.Stat(sua); errors.Is(err, os.ErrNotExist) || err == nil && !st.IsDir() {
		return
	}
	it := itemLevado{Nome: nome, Tipo: "pasta", Estado: levaria}
	_, err := os.Lstat(dela)
	alvo, _ := os.Readlink(dela)
	switch motivo := pode.naoServe(sua); {
	case err == nil && alvo != "" && chavePasta(alvo) == chavePasta(sua):
		it.Estado = jaIgual
	case err == nil:
		it.Estado, it.Motivo = naoDa, "A conta já tem uma pasta "+nome+", e o compasso não mexe nela: trocar seria apagar o que há dentro."
	case !errors.Is(err, os.ErrNotExist):
		it.Estado, it.Motivo = naoDa, "Não consegui ver a da conta: "+porQueNaoDeu(err)+"."
	case motivo != "":
		it.Estado, it.Motivo = naoDa, motivo
	case l.fazer:
		if err := criarJuncao(dela, sua); err != nil {
			it.Estado, it.Motivo = naoDa, "Não consegui ligar a pasta: "+porQueNaoDeu(err)+"."
		} else {
			it.Estado = levado
		}
	}
	l.itens = append(l.itens, it)
}

// ---------- os arquivos do Claude ----------

// importaInstrucoes: a conta lê o CLAUDE.md da pessoa, e segue o que ela mudar nele. Com ~, serve com espaço e acento no nome do usuário.
const importaInstrucoes = "@~/.claude/CLAUDE.md"

func levarInstrucoes(_, atual []byte) (arquivoNovo, error) {
	jaImporta := slices.ContainsFunc(strings.Split(string(atual), "\n"), func(l string) bool { return strings.TrimSpace(l) == importaInstrucoes })
	return arquivoNovo{texto: importaInstrucoes + "\n", igual: jaImporta}, nil
}

type camposJSON = map[string]json.RawMessage

// umObjeto: sem o erro do json, que repete pedaços do arquivo.
func umObjeto(b []byte) (m camposJSON, err error) {
	if json.Unmarshal(b, &m) != nil || m == nil {
		return nil, errors.New("ele não é um JSON válido")
	}
	return m, nil
}

func levarAjustes(orig, atual []byte) (a arquivoNovo, err error) {
	s, err := umObjeto(orig)
	if err != nil {
		return a, err
	}
	vai := camposJSON{}
	for _, campo := range ordenadas(s) {
		switch {
		case !slices.Contains(camposClaude, campo):
			a.deixar(campo, motivoDoCampo(campo))
			continue
		case campo == "env":
			env, err := umObjeto(s[campo])
			if err != nil {
				return a, errors.New("o env dele está estragado")
			}
			for _, nome := range ordenadas(env) {
				if motivo := envNaoVai(nome, env[nome]); motivo != "" {
					a.deixar("env."+nome, motivo)
					delete(env, nome)
				} else if bytes.ContainsRune(env[nome], '@') {
					a.marcarSenha("env." + nome)
				}
			}
			if len(env) == 0 {
				continue
			}
			if s[campo], err = json.Marshal(env); err != nil {
				return a, err
			}
		case slices.Contains(modelosClaude, campo) && !saoModelos(s[campo]):
			a.deixar(campo, foraModelo)
			continue
		}
		vai[campo] = s[campo]
		a.levar(campo)
		if comando := slices.Contains(comSenhaClaude, campo) && !mesmoJSON(s[campo], []byte("{}")); comando || campo != "env" && reSenhaNoEndereco.Match(s[campo]) {
			a.marcarSenha(campo)
		}
	}
	if len(vai) == 0 {
		return a, nil
	}
	b, err := json.MarshalIndent(vai, "", "  ")
	a.texto, a.igual = string(b), mesmoJSON(b, atual)
	return a, err
}

func motivoDoCampo(campo string) string {
	conhecido := slices.ContainsFunc(claudeCampos, func(c struct{ nome, tipo string }) bool { return c.nome == campo })
	if conhecido || strings.HasPrefix(campo, "forceLogin") || campo == "modelOverrides" || strings.HasPrefix(campo, "fastMode") || campo == "otelHeadersHelper" {
		return foraLogin
	}
	return foraDesconhecido
}

func envNaoVai(nome string, valor json.RawMessage) string {
	up := strings.ToUpper(nome)
	switch {
	case reCobranca.MatchString(up) || reNuvem.MatchString(up):
		return foraLogin
	case !slices.Contains(envClaude, up):
		return "Pode ser uma chave: das variáveis, só vão as que o compasso conhece."
	case strings.HasSuffix(up, "_MODEL") && !saoModelos(valor):
		return foraModelo
	}
	return ""
}

// saoModelos: um nome ou uma lista de nomes que a assinatura entende. O de outro provedor vem noutro formato.
func saoModelos(v json.RawMessage) bool {
	var um string
	var lista []string
	if json.Unmarshal(v, &um) == nil {
		lista = []string{um}
	} else if json.Unmarshal(v, &lista) != nil {
		return false
	}
	return !slices.ContainsFunc(lista, func(m string) bool { return !reModelo.MatchString(m) })
}

func mesmoJSON(a, b []byte) bool {
	var x, y any
	return json.Unmarshal(a, &x) == nil && json.Unmarshal(b, &y) == nil && reflect.DeepEqual(x, y)
}

// negacoesEm: o que o settings.json da pessoa nega de MCP também está no da conta. O que só abre perguntando pode lá estar negado.
func negacoesEm(pessoa, conta []byte) bool {
	type ajustes struct {
		AllowedMcpServers json.RawMessage
		DeniedMcpServers  []any
		Permissions       struct{ Deny, Ask []any }
	}
	var p, c ajustes
	if json.Unmarshal(pessoa, &p) != nil || !vazio(conta) && json.Unmarshal(conta, &c) != nil {
		return false
	}
	tem := func(lista []any, x any) bool {
		return slices.ContainsFunc(lista, func(y any) bool { return reflect.DeepEqual(x, y) })
	}
	for _, x := range p.DeniedMcpServers {
		if !tem(c.DeniedMcpServers, x) {
			return false
		}
	}
	deMCP := func(x any) bool { s, _ := x.(string); return strings.HasPrefix(s, "mcp__") }
	for _, x := range p.Permissions.Deny {
		if deMCP(x) && !tem(c.Permissions.Deny, x) {
			return false
		}
	}
	for _, x := range p.Permissions.Ask {
		if deMCP(x) && !tem(c.Permissions.Ask, x) && !tem(c.Permissions.Deny, x) {
			return false
		}
	}
	return p.AllowedMcpServers == nil || mesmoJSON(p.AllowedMcpServers, c.AllowedMcpServers)
}

// levarMCPs põe no .claude.json da conta os MCPs da pessoa e o que ela desligou em cada projeto. O resto do arquivo da conta, que tem o
// login dela, fica como está.
func levarMCPs(orig, atual []byte) (a arquivoNovo, err error) {
	da, err := umObjeto(orig)
	if err != nil {
		return a, err
	}
	conta := camposJSON{}
	if atual != nil {
		if conta, err = umObjeto(atual); err != nil {
			return a, errors.New("o que já há na conta não é um JSON válido")
		}
	}
	var seus, dela, projetos, projetosDela camposJSON
	for _, x := range []struct {
		de    camposJSON
		campo string
		para  *camposJSON
	}{{da, "mcpServers", &seus}, {conta, "mcpServers", &dela}, {da, "projects", &projetos}, {conta, "projects", &projetosDela}} {
		if v := x.de[x.campo]; v != nil && json.Unmarshal(v, x.para) != nil {
			return a, fmt.Errorf("o %s dele está estragado", x.campo)
		}
		if *x.para == nil {
			*x.para = camposJSON{}
		}
	}
	a.igual, a.soma = true, true
	for _, nome := range ordenadas(seus) {
		if !mcpInteiro(seus[nome]) {
			a.deixar("mcpServers."+nome, foraMCP)
			continue
		}
		a.levar(nome)
		a.marcarSenha(nome)
		if ja, tem := dela[nome]; !tem || !mesmoJSON(ja, seus[nome]) {
			a.igual, a.soma = false, a.soma && !tem
			dela[nome] = seus[nome]
		}
	}
	soDeUm := false
	for _, pasta := range ordenadas(projetos) {
		var p, c camposJSON
		if json.Unmarshal(projetos[pasta], &p) != nil || projetosDela[pasta] != nil && json.Unmarshal(projetosDela[pasta], &c) != nil {
			return a, errors.New("a lista de projetos dele está estragada")
		}
		soDeUm = soDeUm || len(p["mcpServers"]) > 0 && !mesmoJSON(p["mcpServers"], []byte("{}"))
		for _, campo := range negadosNoProjeto {
			var nega, negaLa []string
			if p[campo] != nil && json.Unmarshal(p[campo], &nega) != nil || c[campo] != nil && json.Unmarshal(c[campo], &negaLa) != nil {
				return a, errors.New("a lista de MCPs desligados dele está estragada")
			}
			junto := slices.Compact(slices.Sorted(slices.Values(slices.Concat(nega, negaLa))))
			if len(nega) == 0 {
				continue
			}
			a.levar("MCPs desligados por projeto")
			if len(junto) == len(slices.Compact(slices.Sorted(slices.Values(negaLa)))) {
				continue
			}
			a.igual, a.soma = false, a.soma && len(negaLa) == 0 // com lista na conta, a pessoa pode ter religado o que falta
			if c == nil {
				c = camposJSON{}
			}
			if c[campo], err = json.Marshal(junto); err != nil {
				return a, err
			}
		}
		if c != nil {
			if projetosDela[pasta], err = json.Marshal(c); err != nil {
				return a, err
			}
		}
	}
	if soDeUm {
		a.deixar("projects", "Os MCPs que você pôs só num projeto não vão: ponha de novo na conta nova.")
	}
	a.deixar("o resto do arquivo", "É login, histórico e o que o Claude guarda sozinho.")
	if len(a.leva) == 0 {
		return a, nil
	}
	for campo, v := range map[string]camposJSON{"mcpServers": dela, "projects": projetosDela} {
		if len(v) == 0 {
			continue
		}
		if conta[campo], err = json.Marshal(v); err != nil {
			return a, err
		}
	}
	b, err := json.MarshalIndent(conta, "", "  ")
	a.texto = string(b)
	return a, err
}

func mcpInteiro(v json.RawMessage) bool {
	s, err := umObjeto(v)
	if err != nil {
		return false
	}
	desconhece := func(lista []string) func(string) bool {
		return func(c string) bool { return !slices.Contains(lista, c) }
	}
	if s["oauth"] != nil {
		oauth, err := umObjeto(s["oauth"])
		if err != nil || slices.ContainsFunc(ordenadas(oauth), desconhece(camposOAuthClaude)) {
			return false
		}
	}
	return !slices.ContainsFunc(ordenadas(s), desconhece(camposMCPClaude))
}

// ---------- HTTP ----------

type pedidoLevar struct {
	Conta  string   `json:"conta"`
	Fazer  bool     `json:"fazer"`  // sem ele, só diz o que levaria
	Trocar []string `json:"trocar"` // os arquivos da conta que a pessoa mandou trocar
}

// adicionarELevar: a conta nasce de qualquer jeito, e o que não deu para levar vai na resposta.
func (n *Nucleo) adicionarELevar(p pedidoContaNova) (contaAdicionada, error) {
	c, err := n.adicionarConta(p.IA, p.Nome)
	r := contaAdicionada{Config: c}
	if err != nil || !p.Levar {
		return r, err
	}
	conta := c.Contas[p.IA][len(c.Contas[p.IA])-1].ID
	v, err := n.levarParaConta(conta, true, nil)
	if err != nil {
		v = levados{Conta: conta, Itens: []itemLevado{}, Erro: textoRecusa(err)}
	}
	r.Levado = &v
	return r, nil
}
