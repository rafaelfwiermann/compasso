package main

// O que as páginas de Suas IAs têm em comum: o que toda IA guarda na configuração (config.go), a recusa da desligada e a
// escolha do modelo de um terminal novo. O que é só de uma está em ia_<ia>.go; a lista de modelos, em ia_modelos.go.

import (
	"cmp"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
)

var iasConhecidas = []string{usoClaude, usoCodex, usoAntigravity}

const (
	permissaoPadrao    = "padrao" // como está no programa da pessoa: não manda nada
	permissaoBypass    = "bypass"
	permissaoEdicoes   = "edicoes"
	permissaoPerguntar = "perguntar"
)

// iaConfig: o que toda IA tem na configuração.
type iaConfig struct {
	ligada, ultimoPadrao bool
	modelos              ModelosIA
	teto5h, tetoSemana   int
}

func (c Config) ia(ia string) iaConfig {
	switch ia {
	case usoCodex:
		return iaConfig{c.CodexLigado, c.CodexUltimoPadrao, c.CodexModelos, c.CodexTeto5hPct, c.CodexTetoSemanaPct}
	case usoAntigravity:
		return iaConfig{c.AntigravityLigado, c.AntigravityUltimoPadrao, c.AntigravityModelos, c.AntigravityTeto5hPct, c.AntigravityTetoSemanaPct}
	}
	return iaConfig{c.ClaudeLigado, c.ClaudeUltimoPadrao, c.ClaudeModelos, c.UsoTeto5hPct, c.UsoTetoSemanaPct}
}

func errDesligada(ia string) error {
	nome := programasUso[ia].nome
	return recusado("O %s está desligado no compasso, e nada novo abre com ele. Para ligar: Configurações, Suas IAs, %s", nome, nome)
}

// esforcosDe: todos os níveis que a IA conhece; os de cada modelo estão na lista dela.
func esforcosDe(ia string) []string {
	if ia == usoCodex {
		return esforcosCodex
	}
	return esforcos
}

type pedidoAbrir struct {
	Projeto string `json:"projeto"`
	Modelo  string `json:"modelo"` // "" = o padrão do dono
	Effort  string `json:"effort"` // "" = o do modelo
	DoMenu  bool   `json:"do_menu"`
	Contas  bool   `json:"contas"` // a tela sabe pôr no terminal o env da resposta (contaDoAvulso)
}

type escolhaModelo struct {
	Modelo      string `json:"modelo"` // "" = o do próprio programa
	Effort      string `json:"effort"`
	PadraoMudou bool   `json:"padrao_mudou,omitempty"`
	NaoGuardei  string `json:"nao_guardei,omitempty"` // o padrão novo não foi gravado; a abertura segue
}

// escolherModelo resolve o modelo e o effort de um terminal novo. Aberto pelo menu, o modelo pode virar o padrão.
func (n *Nucleo) escolherModelo(ia string, p pedidoAbrir) (r escolhaModelo, err error) {
	nome := programasUso[ia].nome
	switch {
	case !filepath.IsAbs(p.Projeto):
		return r, erroCampo{"projeto", "esperava o caminho completo da pasta"}
	case p.Modelo != "" && !reIDModelo.MatchString(p.Modelo):
		return r, erroCampo{"modelo", "não é um nome de modelo"}
	case p.Effort != "" && !slices.Contains(esforcosDe(ia), p.Effort):
		return r, erroCampo{"effort", fmt.Sprintf("O %s não tem o esforço %q. Escolha outro", nome, p.Effort)}
	}
	c := n.config().ia(ia)
	if !c.ligada {
		return r, errDesligada(ia)
	}
	r = escolhaModelo{Modelo: cmp.Or(p.Modelo, c.modelos.Padrao), Effort: p.Effort}
	i := c.modelos.indice(r.Modelo)
	if i < 0 {
		return r, nil
	}
	x := c.modelos.Lista[i]
	// esforço que o modelo não tem: o Claude avisa e segue, o Codex rebaixa calado e o Antigravity não abre
	aceita := func(effort string) bool { return ia == usoClaude || slices.Contains(x.Efforts, effort) }
	switch {
	case r.Effort == "" && aceita(x.Effort): // o guardado pode ter saído do modelo na última atualização da lista
		r.Effort = x.Effort
	case r.Effort != "" && !aceita(r.Effort):
		return r, x.recusaEffort(ia)
	}
	if p.DoMenu && c.ultimoPadrao && r.Modelo != c.modelos.Padrao && !x.Fora {
		if _, err := n.mudarModelos(ia, func(m ModelosIA) (ModelosIA, error) {
			return m.mudar(ia, mudancaModelos{Padrao: &r.Modelo})
		}); err != nil {
			r.NaoGuardei = "O " + nome + " abriu, mas não guardei o modelo como padrão: " + err.Error()
		} else {
			r.PadraoMudou = true
		}
	}
	return r, nil
}

// aberturaIA: como abrir um Codex ou um Antigravity avulso. O app só junta o que é dele (--no-daemon, --no-server).
type aberturaIA struct {
	escolhaModelo
	Args  []string `json:"args"`
	Env   []string `json:"env,omitempty"`   // o que faz ele abrir na conta do projeto; vazio na do programa
	Aviso string   `json:"aviso,omitempty"` // uma escolha do dono que não deu para aplicar; a abertura segue
}

func (n *Nucleo) abrirIAHTTP(ia string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var p pedidoAbrir
		if !ler(w, r, &p) {
			return
		}
		v, conta := aberturaIA{}, ""
		var err error
		if ia == usoCodex {
			conta, v.Env, err = n.contaDoAvulso(ia, p)
		}
		if err == nil {
			v.escolhaModelo, err = n.escolherModelo(ia, p)
		}
		if err == nil {
			if ia == usoAntigravity {
				v.Args, v.Aviso, err = n.argsAntigravity(p.Projeto, v.escolhaModelo)
			} else {
				v.Args, v.Aviso, err = n.argsCodex(conta, p.Projeto, v.escolhaModelo)
				if err == nil { // ler as instruções demora, e nesse meio a conta pode ter saído
					err = n.podeUsarAgora(ia, idDaConta(ia, conta), "")
				}
			}
			v.Args = append([]string{}, v.Args...) // [] e não null: sem args, o app entende que o servidor é antigo
		}
		responder(w, v, err)
	}
}

// par: a opção e o valor dela, ou nada sem valor.
func par(opcao, valor string) []string {
	if valor == "" {
		return nil
	}
	return []string{opcao, valor}
}

// camposDaPessoa: o que o arquivo dela põe no lugar da assinatura desta IA. semLer: não deu para saber.
func (r respostaCobranca) camposDaPessoa(ia string) (campos []string, semLer bool) {
	for _, a := range r.Achados {
		if a.IA == ia && a.De == "pessoa" {
			campos = append(campos, a.Campo)
		}
	}
	return campos, slices.ContainsFunc(r.NaoLidos, func(f naoLido) bool {
		return f.IA == ia && f.De == "pessoa" && !strings.HasSuffix(f.Arquivo, ".env")
	})
}

// erroCampo: o que veio está errado, e em que campo. O responder o manda em "campo", para a tela pôr o recado no lugar.
type erroCampo struct{ campo, msg string }

func (e erroCampo) Error() string { return e.msg }

func campoDoErro(err error) string {
	var e erroCampo
	errors.As(err, &e)
	return e.campo
}
