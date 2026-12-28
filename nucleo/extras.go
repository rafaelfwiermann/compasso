package main

// A lista da página "Skills e MCPs": o que o Claude tem nesta máquina e no projeto (GET /api/extras). Só lê: o programa
// é aberto quando a página pede (extras_claude.go), e o que veio fica guardado por pouco tempo. Ligar, desligar e aplicar
// nas sessões: extras_aplicar.go. De MCP só saem nome e origem.

import (
	"cmp"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const (
	extraSkill  = "skill"
	extraAgent  = "agent"
	extraPlugin = "plugin"
	extraMCP    = "mcp"

	origemDoClaude   = "claude" // as outras: mcpDaPessoa, mcpDoProjeto e mcpDePlugin
	origemDoCompasso = "compasso"

	parteSkills  = "skills" // e os agents
	partePlugins = "plugins"
	parteMCPs    = "mcps"

	validadeExtras = time.Minute
)

// ItemExtra é uma linha da lista.
type ItemExtra struct {
	Tipo      string `json:"tipo"`
	Nome      string `json:"nome"` // o que o pedido de ligar leva; o de plugin é nome@loja, o MCP de plugin é plugin:NOME:MCP
	Origem    string `json:"origem"`
	Plugin    string `json:"plugin,omitempty"` // o nome do item do plugin de onde veio
	Descricao string `json:"descricao,omitempty"`
	Ligado    bool   `json:"ligado"`
	Preso     string `json:"preso,omitempty"` // por que a chave não muda; "" = muda
	Erro      string `json:"erro,omitempty"`
	Tokens    int    `json:"tokens,omitempty"` // 0: o Claude não disse
	// o ajudante já abre sem ela, ligada ou não
	ForaDoAjudante bool `json:"fora_do_ajudante,omitempty"`
	// desligado no Claude da pessoa: ligar aqui vale só nas sessões do compasso
	DesligadoNoClaude bool `json:"desligado_no_claude,omitempty"`
	// só nos MCPs: vai em todo ajudante, e por que essa chave não muda
	TodoAjudante      bool   `json:"todo_ajudante,omitempty"`
	TodoAjudantePreso string `json:"todo_ajudante_preso,omitempty"`

	doProjeto bool // a escolha vale só neste projeto
}

type respostaExtras struct {
	Itens  []ItemExtra       `json:"itens"`
	Erros  map[string]string `json:"erros,omitempty"` // por parte: o que veio dela pode faltar ou estar incompleto
	LidoEm string            `json:"lido_em"`
}

// fatosExtras: o que foi lido, sem as escolhas do dono, que entram na hora de responder.
type fatosExtras struct {
	do      doClaude
	mcps    []mcpAchado
	frases  map[string]string // nome@loja -> a descrição do plugin.json dele
	erros   map[string]string
	lido    time.Time
	projeto string // "" = nenhum
}

// ajustesDaLista vai no --settings de quem lê: nenhum hook roda, e a cobrança é a mesma das sessões. O plugin que o dono
// ligou aqui por cima do Claude entra, para as skills dele aparecerem.
func (n *Nucleo) ajustesDaLista(conta, projeto string) map[string]any {
	s := map[string]any{"disableAllHooks": true, "disableClaudeAiConnectors": true}
	if !n.arquivoManda(projeto) {
		forcarAssinatura(s, n.pastaDaConta(usoClaude, conta))
	}
	ligados := map[string]bool{}
	for chave, liga := range escolhasDoClaude(n.config(), projeto) {
		if id, ok := strings.CutPrefix(chave, extraPlugin+":"); ok && liga {
			ligados[id] = true
		}
	}
	if len(ligados) > 0 {
		s["enabledPlugins"] = ligados
	}
	return s
}

// lerFatos lê tudo de novo. O que falha numa parte vai em erros, e as outras seguem.
func (n *Nucleo) lerFatos(conta, projeto string) fatosExtras {
	f := fatosExtras{lido: time.Now(), projeto: projeto, erros: map[string]string{}, frases: map[string]string{}}
	somarErro := func(parte, texto string) {
		if f.erros[parte] != "" {
			texto = f.erros[parte] + "; " + texto
		}
		f.erros[parte] = texto
	}
	pastaClaude, claudeJSON := arquivosDoClaude(n.Casa, n.pastaConfigClaude(conta))

	// sem projeto, o Claude é perguntado numa pasta neutra, e os MCPs são os da pasta da pessoa
	pasta, dosMCPs := cmp.Or(projeto, os.TempDir()), cmp.Or(projeto, n.Casa)
	mcps, err := n.LerMCPs(n.Casa, n.pastaConfigClaude(conta), dosMCPs, dosMCPs)
	if err != nil {
		somarErro(parteMCPs, err.Error())
	}
	f.mcps = mcps

	var pessoa claudeLido
	_, ilegivel := lerDoClaude(".claude.json", claudeJSON, &pessoa)
	semConta := n.contaComPasta(usoClaude, conta, "") // sem a pasta, o Claude criaria uma vazia
	switch desligado := n.cliBarrada("claude"); {
	case semConta != nil:
		somarErro(parteSkills, textoRecusa(semConta))
		somarErro(partePlugins, textoRecusa(semConta))
	case desligado != nil:
		somarErro(parteSkills, textoRecusa(desligado))
		somarErro(partePlugins, textoRecusa(desligado))
	case ilegivel != nil: // o Claude não abre com ele, e grava uma cópia na pasta da pessoa ao tentar
		somarErro(parteSkills, ilegivel.Error())
		somarErro(partePlugins, ilegivel.Error())
	default:
		arqs := []string{filepath.Join(pastaClaude, "settings.json")}
		if projeto != "" {
			arqs = append(arqs, filepath.Join(projeto, ".claude", "settings.json"), filepath.Join(projeto, ".claude", "settings.local.json"))
		}
		for _, arq := range arqs {
			var l claudeLido
			if _, err := lerDoClaude(arq, arq, &l); err != nil { // o Claude abre sem ele, calado
				somarErro(parteSkills, err.Error())
				somarErro(partePlugins, err.Error())
			}
		}
		f.do = n.LerExtras(n.ctx, n.envDaConta(usoClaude, conta), pasta, n.ajustesDaLista(conta, projeto))
		if f.do.erroSkills != nil {
			somarErro(parteSkills, semSegredo(f.do.erroSkills.Error()))
		}
		if f.do.erroPlugins != nil {
			somarErro(partePlugins, semSegredo(f.do.erroPlugins.Error()))
		}
	}
	for _, p := range f.do.plugins {
		var manifesto struct{ Description string }
		if filepath.IsAbs(p.InstallPath) {
			_, _ = lerDoClaude("plugin.json", filepath.Join(p.InstallPath, ".claude-plugin", "plugin.json"), &manifesto) // sem ele, sem a frase
		}
		if manifesto.Description != "" {
			f.frases[p.ID] = manifesto.Description
		}
	}
	return f
}

// semSegredo: a mensagem que veio de um programa, sem caminho nem o que pode ser senha. Na dúvida, não vai.
func semSegredo(s string) string {
	s = umaLinha(tratado(s), 300)
	if achou := dadoPessoal(s); achou != "" {
		return "a mensagem do Claude Code parece ter " + achou + " e não é mostrada: rode o claude no terminal para lê-la"
	}
	return s
}

// protegido: o que nunca se desliga por aqui, e por quê; "" = pode.
func protegido(nomeMCP, tipo, nome string) string {
	const compasso, memoria = "O compasso precisa dele para funcionar.", "É a memória entre conversas: não se desliga por aqui."
	do := func(n string) bool { return n == origemDoCompasso || n == nomeMCP || n == origemDoCompasso+"-dev" }
	switch tipo {
	case extraMCP:
		if do(nome) {
			return compasso
		}
		if nome == memoriaDoCompasso {
			return memoria
		}
	case extraPlugin:
		switch base, _, _ := strings.Cut(nome, "@"); {
		case do(base):
			return compasso
		case base == memoriaDoCompasso || base == "memoria":
			return memoria
		}
	default:
		if plugin, _, tem := strings.Cut(nome, ":"); tem && do(plugin) {
			return compasso
		} else if tem && plugin == "memoria" {
			return memoria
		}
		if tipo == extraAgent && strings.ContainsAny(nome, "(),") {
			return "O nome dele não cabe numa regra do Claude."
		}
	}
	return ""
}

var origemDaFonte = map[string]string{"": origemDoClaude, "built-in": origemDoClaude, "bundled": origemDoClaude,
	"projectSettings": mcpDoProjeto, "localSettings": mcpDoProjeto, "plugin": mcpDePlugin} // o resto é da pessoa

type comoMontar struct {
	nomeMCP          string
	escolhas         map[string]bool // as que valem no projeto (escolhasDoClaude)
	enxutos, memoria bool            // as opções ajudante_mcps_enxutos e memoria_ligada
	semSobras        bool            // a opção ajudante_enxuto: o ajudante abre sem as skills de foraDoAjudante
}

// valeEm: o instalado só para outro projeto não entra neste.
func (p pluginClaude) valeEm(projeto string) bool {
	return p.Scope != "project" && p.Scope != "local" || p.ProjectPath == "" || projeto != "" && estaEm(projeto, p.ProjectPath)
}

// montarExtras junta o que foi lido com o que o dono escolheu.
func montarExtras(f fatosExtras, como comoMontar) []ItemExtra {
	var itens []ItemExtra
	ligado := func(tipo, nome string, padrao bool) bool {
		v, tem := como.escolhas[tipo+":"+nome]
		if !tem || protegido(como.nomeMCP, tipo, nome) != "" {
			return padrao
		}
		return v
	}

	plugins := map[string]ItemExtra{} // por nome@loja
	for _, p := range f.do.plugins {
		if !p.valeEm(f.projeto) {
			continue
		}
		it := ItemExtra{Tipo: extraPlugin, Nome: p.ID, Origem: mcpDaPessoa, Descricao: umaLinha(f.frases[p.ID], 200),
			DesligadoNoClaude: !p.Enabled, doProjeto: p.Scope == "project" || p.Scope == "local"}
		if it.doProjeto {
			it.Origem = mcpDoProjeto
		}
		it.Preso = protegido(como.nomeMCP, extraPlugin, p.ID)
		if strings.HasSuffix(p.ID, "@builtin") {
			it.Origem, it.Preso = origemDoClaude, "Vem dentro do Claude Code."
		} else if p.Scope == "managed" {
			it.Preso = "Vem da política da empresa."
		}
		var erros []string
		for _, e := range p.Errors {
			erros = append(erros, semSegredo(e))
		}
		it.Erro = strings.Join(erros, "; ")
		if antes, ja := plugins[p.ID]; ja && !antes.DesligadoNoClaude { // instalado duas vezes: basta uma ligada
			it.DesligadoNoClaude = false
		}
		it.Ligado = !it.DesligadoNoClaude
		if it.Preso == "" {
			it.Ligado = ligado(extraPlugin, p.ID, it.Ligado)
		}
		plugins[p.ID] = it
	}
	idDe := func(nome string) string {
		for _, id := range slices.Sorted(maps.Keys(plugins)) {
			if base, _, _ := strings.Cut(id, "@"); base == nome {
				return id
			}
		}
		return ""
	}
	// junta: o que veio de um plugin desligado sai com ele
	juntar := func(it ItemExtra) {
		if p, tem := plugins[it.Plugin]; tem {
			it.doProjeto = p.doProjeto
			if !p.Ligado {
				it.Ligado, it.Preso, it.TodoAjudante = false, "Sai junto com o plugin "+nomeSemLoja(it.Plugin)+", que está desligado.", false
				it.TodoAjudantePreso = ""
			}
		}
		itens = append(itens, it)
	}

	deClaude := func(tipo string, lista []itemClaude) {
		for _, x := range lista {
			it := ItemExtra{Tipo: tipo, Nome: x.Nome, Origem: cmp.Or(origemDaFonte[x.Fonte], mcpDaPessoa), Plugin: x.Plugin,
				Descricao: x.Descricao, Tokens: x.Tokens, Preso: protegido(como.nomeMCP, tipo, x.Nome)}
			// as skills da conta do claude.ai: o skillOverrides as alcança, como no enxugar
			if strings.HasPrefix(x.Nome, "anthropic-skills:") {
				it.Origem, it.Plugin = origemDoClaude, ""
			}
			if prefixo, _, tem := strings.Cut(x.Nome, ":"); tem && it.Plugin == "" { // o agent de plugin sem os tamanhos
				if id := idDe(prefixo); id != "" {
					it.Origem, it.Plugin = mcpDePlugin, id
				}
			}
			it.Descricao = umaLinha(strings.TrimPrefix(it.Descricao, "("+nomeSemLoja(it.Plugin)+") "), 200)
			it.doProjeto = it.Origem == mcpDoProjeto
			it.Ligado = ligado(tipo, x.Nome, true)
			if tipo == extraSkill {
				it.ForaDoAjudante = como.semSobras && slices.Contains(foraDoAjudante(), x.Nome)
				if it.Origem == mcpDePlugin { // o skillOverrides não alcança skill de plugin
					it.Ligado, it.Preso = true, "No Claude, ela só sai junto com o plugin "+nomeSemLoja(it.Plugin)+"."
				}
			}
			juntar(it)
		}
	}
	deClaude(extraSkill, f.do.skills)
	deClaude(extraAgent, f.do.agents)

	temCompasso, temMemoria := false, false
	for _, a := range f.mcps {
		it := ItemExtra{Tipo: extraMCP, Nome: a.Nome, Origem: mcpDaPessoa, Preso: protegido(como.nomeMCP, extraMCP, a.Nome)}
		memoria := a.Memoria || a.Nome == memoriaDoCompasso
		if memoria {
			temMemoria, it.Preso = true, protegido(como.nomeMCP, extraMCP, memoriaDoCompasso)
		}
		switch {
		case a.Origem == mcpDePlugin:
			partes := strings.SplitN(a.Nome, ":", 3)
			it.Origem, it.Plugin = mcpDePlugin, idDe(partes[1])
		case f.projeto != "" && (a.Origem == mcpDoProjeto || a.Origem == mcpDaPessoaAqui):
			it.Origem, it.doProjeto = mcpDoProjeto, true
		}
		if a.Nome == como.nomeMCP || a.Nome == origemDoCompasso {
			temCompasso, it.Origem = true, origemDoCompasso
		}
		it.Ligado = memoria || ligado(extraMCP, a.Nome, true)
		switch {
		case it.Preso != "":
			it.TodoAjudante, it.TodoAjudantePreso = true, "Vai sempre."
		case !it.Ligado:
			it.TodoAjudantePreso = "Ligue o MCP primeiro."
		case a.Origem == mcpDoProjeto && f.projeto != "":
			it.TodoAjudante, it.TodoAjudantePreso = true, "Os MCPs do projeto vão em todo ajudante."
		case !como.enxutos:
			it.TodoAjudante, it.TodoAjudantePreso = true, "O ajudante enxuto está desligado em Ajudantes: todos vão."
		default:
			it.TodoAjudante = como.escolhas[chaveTodoAjudante+a.Nome]
		}
		juntar(it)
	}
	for _, it := range plugins {
		for _, x := range itens {
			if x.Plugin == it.Nome {
				it.Tokens += x.Tokens
			}
		}
		itens = append(itens, it)
	}

	// o que o compasso põe nas sessões dele e não aparece na leitura
	proprio := func(tipo, nome, frase string) {
		it := ItemExtra{Tipo: tipo, Nome: nome, Origem: origemDoCompasso, Descricao: frase, Ligado: true, Preso: protegido(como.nomeMCP, tipo, nome)}
		if tipo == extraMCP {
			it.TodoAjudante, it.TodoAjudantePreso = true, "Vai sempre."
		}
		itens = append(itens, it)
	}
	proprio(extraSkill, como.nomeMCP+":planejar", "Divide a missão em frentes e etapas. Só o orquestrador a recebe.")
	proprio(extraPlugin, como.nomeMCP, "Leva a skill de planejar ao orquestrador.")
	if !temCompasso {
		proprio(extraMCP, como.nomeMCP, "Por onde o orquestrador e os ajudantes falam com o compasso.")
	}
	if como.memoria && !temMemoria {
		proprio(extraMCP, memoriaDoCompasso, "A memória entre conversas, ligada pelo compasso.")
	}
	slices.SortFunc(itens, func(a, b ItemExtra) int { return cmp.Or(cmp.Compare(a.Tipo, b.Tipo), cmp.Compare(a.Nome, b.Nome)) })
	return itens
}

func nomeSemLoja(id string) string {
	nome, _, _ := strings.Cut(id, "@")
	return nome
}

// chaveFatos: a lista é a do projeto na conta (id) em que ele abre.
func chaveFatos(conta, projeto string) string { return conta + "|" + chavePasta(projeto) }

// extras devolve a lista, lendo de novo se a guardada venceu, com deNovo (o botão atualizar) ou se não há.
// shortcut: uma leitura por vez para todos os projetos; separar se dois abertos ao mesmo tempo incomodarem.
func (n *Nucleo) extras(conta, projeto string, deNovo bool, validade time.Duration) respostaExtras {
	n.travaExtras.Lock()
	defer n.travaExtras.Unlock()
	f, tem := n.fatos[chaveFatos(conta, projeto)]
	levada, _ := n.levadas.Load(conta)
	em, _ := levada.(time.Time)
	if !tem || deNovo || time.Since(f.lido) > validade || !f.lido.After(em) {
		f = n.lerFatos(conta, projeto)
		n.fatos[chaveFatos(conta, projeto)] = f
	}
	c := n.config()
	itens := montarExtras(f, comoMontar{n.nomeMCP(), escolhasDoClaude(c, projeto), c.AjudanteMCPsEnxutos, c.MemoriaLigada, c.AjudanteEnxuto})
	return respostaExtras{Itens: itens, Erros: f.erros, LidoEm: f.lido.UTC().Format(time.RFC3339)}
}

// projetoDe: o caminho do projeto aberto; ws "" = nenhum.
func (n *Nucleo) projetoDe(ws string) (string, error) {
	if ws == "" {
		return "", nil
	}
	e, err := n.espacoID(ws)
	if err != nil {
		return "", err
	}
	return e.Caminho, nil
}

func (n *Nucleo) extrasHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	projeto, err := n.projetoDe(q.Get("ws"))
	if err != nil {
		responder(w, nil, err)
		return
	}
	responder(w, n.extras(n.claudeDo(projeto), projeto, q.Get("atualizar") != "", validadeExtras), nil)
}
