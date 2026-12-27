package main

// O Claude Code no compasso: o que o dono escolheu na página dele (config.go) vira argumento e settings.json na abertura.
// Orquestrador e ajudante recebem por settings (comando.go); o avulso, que é do app, pergunta em POST /api/ia/claude/abrir.
// Os modelos com que a lista dele nasce e o "adicionar pelo ID", que só ele tem, também estão aqui.

import (
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
)

// modosPermissao: o --permission-mode de cada escolha. "default" é o nome antigo de "manual", que o Claude ainda aceita: serve
// também às versões que não conhecem o novo (conferido na 2.1.357).
var modosPermissao = map[string]string{permissaoBypass: "bypassPermissions", permissaoEdicoes: "acceptEdits", permissaoPerguntar: "default"}

// O que vai no settings.json; o que não está aqui é "como está no seu Claude", e não manda nada.
var (
	idiomasClaude  = map[string]string{"pt": "português do Brasil", "en": "English", "es": "español"}
	compactarEm    = map[string]int{"400k": 400_000, "200k": 200_000, "100k": 100_000} // tokens; 100k é o mínimo do Claude
	semAssinatura  = map[string]string{"commit": "", "pr": ""}
	opcoesIdioma   = []string{"padrao", "pt", "en", "es"}
	opcoesCompacta = []string{"automatico", "400k", "200k", "100k"}
)

// permissaoHerdada: o avulso seguia a permissão do orquestrador. Quem nunca escolheu a dele começa com a mesma.
func permissaoHerdada(bypassOrquestrador bool) string {
	if bypassOrquestrador {
		return permissaoBypass
	}
	return permissaoPerguntar
}

// opcoesClaude: as chaves do settings.json que o dono mudou, para todo Claude que o compasso abre. Sem escolha, nenhuma.
func opcoesClaude(c Config) map[string]any {
	s := map[string]any{}
	if c.ClaudeVerbose {
		s["verbose"] = true
	}
	if idioma := idiomasClaude[c.ClaudeIdioma]; idioma != "" {
		s["language"] = idioma
	}
	if tokens := compactarEm[c.ClaudeCompactar]; tokens > 0 {
		s["autoCompactWindow"] = tokens
	}
	if !c.ClaudeAssinar {
		s["attribution"] = semAssinatura
	}
	if c.VozServico == vozClaude {
		// sempre segurar: no tap o Claude Code envia o pedido sozinho, e aqui nada é enviado sem o dono
		// (https://code.claude.com/docs/en/voice-dictation). A tecla é a do ~\.claude\keybindings.json dele, fora do settings
		s["voice"] = map[string]any{"enabled": true, "mode": "hold", "autoSubmit": false}
		// sem isto o ditado é em inglês, e "português do Brasil" não é um nome que ele reconhece
		if c.ClaudeIdioma == "padrao" || c.ClaudeIdioma == "pt" || c.ClaudeIdioma == "" {
			s["language"] = "portuguese"
		}
	}
	return s
}

// cliBarrada: com a IA desligada, nada novo abre com ela; quem já está aberto continua. O ajudante em Codex tem ainda a sua
// própria opção.
func (n *Nucleo) cliBarrada(exe string) error {
	c := n.config()
	switch {
	case ehClaude(exe) && !c.ClaudeLigado:
		return errDesligada(usoClaude)
	case ehCodex(exe) && !c.CodexLigado:
		return errDesligada(usoCodex)
	case ehCodex(exe) && !c.AjudanteCodex:
		return recusado("Os ajudantes em Codex estão desligados no compasso. Para ligar: Configurações, Ajudantes, Ajudantes em Codex")
	}
	return nil
}

type aberturaClaude struct {
	escolhaModelo
	Permissao    string         `json:"permissao"` // o valor do --permission-mode
	ArquivoManda bool           `json:"arquivo_manda"`
	Settings     map[string]any `json:"settings"`
	Env          []string       `json:"env,omitempty"` // o que faz ele abrir na conta do projeto; vazio na do programa
}

// abrirClaude diz ao app como abrir um Claude avulso.
func (n *Nucleo) abrirClaude(p pedidoAbrir) (r aberturaClaude, err error) {
	conta, env, err := n.contaDoAvulso(usoClaude, p)
	if err != nil {
		return r, err
	}
	if r.escolhaModelo, err = n.escolherModelo(usoClaude, p); err != nil {
		return r, err
	}
	r.Env = env
	c := n.config()
	r.Permissao, r.ArquivoManda, r.Settings = modosPermissao[c.ClaudePermissao], n.arquivoManda(p.Projeto), opcoesClaude(c)
	somarExtras(r.Settings, escolhasDoClaude(c, p.Projeto), n.nomeMCP(), nil)
	rota := "/api/uso/vivo"
	if conta != usoClaude {
		rota += "?conta=" + conta
	}
	n.porStatusLine(r.Settings, p.Projeto, rota)
	return r, nil
}

func (n *Nucleo) abrirClaudeHTTP(w http.ResponseWriter, r *http.Request) {
	var p pedidoAbrir
	if !ler(w, r, &p) {
		return
	}
	v, err := n.abrirClaude(p)
	responder(w, v, err)
}

// reModeloFixo: o que se adiciona pelo ID.
var reModeloFixo = regexp.MustCompile(`^claude-[a-z0-9.-]{1,60}(\[1m\])?$`)

// modelosPadrao: os apelidos de sempre, na ordem que o menu já tinha.
var modelosPadrao = ModelosIA{Lista: []ModeloIA{
	{ID: "fable", Nome: "Fable", Frase: "O mais capaz; consome mais do limite."},
	{ID: "opus", Nome: "Opus", Frase: "Trabalho complexo e uso diário."},
	{ID: "sonnet", Nome: "Sonnet", Frase: "Tarefas simples; consome menos."},
	{ID: "haiku", Nome: "Haiku", Frase: "O mais rápido, para respostas curtas."},
}}

// nomeDoModelo: "claude-opus-4-6" vira "Opus 4.6"; um id de outro formato fica como é.
func nomeDoModelo(id string) string {
	base, um := strings.CutSuffix(id, "[1m]")
	partes := regexp.MustCompile(`^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})?)(?:-\d{8})?$`).FindStringSubmatch(base)
	if partes == nil {
		return id
	}
	nome := strings.ToUpper(partes[1][:1]) + partes[1][1:] + " " + strings.ReplaceAll(partes[2], "-", ".")
	if um {
		nome += " (1M)"
	}
	return nome
}

// adicionarModeloHTTP: o Claude Code confere o ID com um pedido mínimo à Anthropic (1 token de resposta).
func (n *Nucleo) adicionarModeloHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		ID string `json:"id"`
	}
	if !ler(w, r, &p) {
		return
	}
	id := strings.ToLower(strings.TrimSpace(p.ID))
	entrar := func(m ModelosIA) (ModelosIA, error) {
		switch i := m.indice(id); {
		case i >= 0 && m.Lista[i].Fora:
			return m, erroCampo{"id", "Este modelo está fora da lista: ponha de volta"}
		case i >= 0:
			return m, erroCampo{"id", "Este modelo já está na sua lista"}
		case len(m.Lista) >= maxModelos:
			return m, erroCampo{"id", fmt.Sprintf("A lista já tem %d modelos, o máximo", maxModelos)}
		}
		m.Lista = append(slices.Clone(m.Lista), ModeloIA{ID: id, Nome: nomeDoModelo(id), Frase: "ID fixo: não acompanha versões novas.", Fixo: true})
		return m, nil
	}
	err := error(nil)
	if !reModeloFixo.MatchString(id) {
		err = erroCampo{"id", "O ID começa com claude-, por exemplo claude-opus-4-6"}
	}
	if err == nil {
		_, err = entrar(n.config().ClaudeModelos) // antes de gastar o pedido
	}
	if err == nil {
		_, err = n.lerModelosDe(usoClaude, id)
	}
	resp := respostaModelos{Novos: []string{nomeDoModelo(id)}, Conferida: true}
	if err == nil {
		resp.Modelos, err = n.mudarModelos(usoClaude, entrar)
	}
	responder(w, resp, err)
}
