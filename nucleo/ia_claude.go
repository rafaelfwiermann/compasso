package main

// O Claude Code no compasso: o que o dono escolheu na página dele (config.go) vira argumento e settings.json na abertura.
// Orquestrador e ajudante recebem por settings (comando.go); o avulso, que é do app, pergunta em POST /api/ia/claude/abrir.
// A lista de modelos está em ia_claude_modelos.go.

import (
	"cmp"
	"errors"
	"net/http"
	"path/filepath"
	"slices"
)

var iasConhecidas = []string{usoClaude, usoCodex, usoAntigravity}

const (
	permissaoBypass    = "bypass"
	permissaoEdicoes   = "edicoes"
	permissaoPerguntar = "perguntar"
)

// modosPermissao: o --permission-mode de cada escolha. "default" é o nome antigo de "manual", que o Claude ainda aceita: serve
// também às versões que não conhecem o novo (conferido na 2.1.357).
var modosPermissao = map[string]string{permissaoBypass: "bypassPermissions", permissaoEdicoes: "acceptEdits", permissaoPerguntar: "default"}

// O que vai no settings.json; o que não está aqui é "como está no seu Claude", e não manda nada.
var (
	idiomasClaude  = map[string]string{"pt": "português do Brasil", "en": "English", "es": "español"}
	compactarEm    = map[string]int{"400k": 400_000, "200k": 200_000, "100k": 100_000} // tokens; 100k é o mínimo do Claude
	semAssinatura  = map[string]string{"commit": "", "pr": ""}
	errDesligado   = recusado("O Claude Code está desligado no compasso, e nada novo abre com ele. Para ligar: Configurações, Suas IAs, Claude Code")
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
	return s
}

// claudeBarrado: com o Claude desligado, nada novo abre com ele; quem já está aberto continua.
func (n *Nucleo) claudeBarrado(exe string) error {
	if ehClaude(exe) && !n.config().ClaudeLigado {
		return errDesligado
	}
	return nil
}

type pedidoClaude struct {
	Projeto string `json:"projeto"`
	Modelo  string `json:"modelo"` // "" = o padrão do dono
	Effort  string `json:"effort"` // "" = o do modelo
	DoMenu  bool   `json:"do_menu"`
}

type aberturaClaude struct {
	Modelo       string         `json:"modelo"` // "" = o do próprio Claude
	Effort       string         `json:"effort"`
	Permissao    string         `json:"permissao"` // o valor do --permission-mode
	ArquivoManda bool           `json:"arquivo_manda"`
	Settings     map[string]any `json:"settings"`
	PadraoMudou  bool           `json:"padrao_mudou,omitempty"`
	NaoGuardei   string         `json:"nao_guardei,omitempty"` // o padrão novo não foi gravado; a abertura segue
}

// abrirClaude diz ao app como abrir um Claude avulso. Aberto pelo menu, o modelo pode virar o padrão.
func (n *Nucleo) abrirClaude(p pedidoClaude) (r aberturaClaude, err error) {
	switch {
	case !filepath.IsAbs(p.Projeto):
		return r, erroCampo{"projeto", "esperava o caminho completo da pasta"}
	case p.Modelo != "" && !reIDModelo.MatchString(p.Modelo):
		return r, erroCampo{"modelo", "não é um nome de modelo"}
	case p.Effort != "" && !slices.Contains(esforcos, p.Effort):
		return r, erroCampo{"effort", "não existe"}
	}
	c := n.config()
	if !c.ClaudeLigado {
		return r, errDesligado
	}
	r = aberturaClaude{Modelo: cmp.Or(p.Modelo, c.ClaudeModelos.Padrao), Effort: p.Effort, Permissao: modosPermissao[c.ClaudePermissao],
		ArquivoManda: n.arquivoManda(p.Projeto), Settings: opcoesClaude(c)}
	n.porStatusLine(r.Settings, p.Projeto, "/api/uso/vivo")
	i := c.ClaudeModelos.indice(r.Modelo)
	if i >= 0 && r.Effort == "" {
		r.Effort = c.ClaudeModelos.Lista[i].Effort
	}
	if p.DoMenu && c.ClaudeUltimoPadrao && r.Modelo != c.ClaudeModelos.Padrao && i >= 0 && !c.ClaudeModelos.Lista[i].Fora {
		if _, err := n.mudarModelos(func(m ModelosClaude) (ModelosClaude, error) {
			return m.mudar(mudancaModelos{Padrao: &r.Modelo})
		}); err != nil {
			r.NaoGuardei = "O Claude abriu, mas não guardei o modelo como padrão: " + err.Error()
		} else {
			r.PadraoMudou = true
		}
	}
	return r, nil
}

func (n *Nucleo) abrirClaudeHTTP(w http.ResponseWriter, r *http.Request) {
	var p pedidoClaude
	if !ler(w, r, &p) {
		return
	}
	v, err := n.abrirClaude(p)
	responder(w, v, err)
}

// erroCampo: o que veio está errado, e em que campo. O responder o manda em "campo", para a tela pôr o recado no lugar.
type erroCampo struct{ campo, msg string }

func (e erroCampo) Error() string { return e.msg }

func campoDoErro(err error) string {
	var e erroCampo
	errors.As(err, &e)
	return e.campo
}
