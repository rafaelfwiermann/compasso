package main

// O cadastro das contas: o que o dono muda pelas rotas /api/contas/*, e como isso se lê do config.json. O compasso nunca apaga a
// pasta de uma conta, nem entra ou sai do login dela: isso é do próprio programa, num terminal.

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// ---------- o que o config.json diz ----------

// contaEstragada fica no lugar da conta que não se entende: ignorada, o projeto abriria noutra sem ninguém escolher.
const contaEstragada = "?"

// contaLida: uma conta desta IA, como está escrita, ou a contaEstragada.
func contaLida(ia string, v json.RawMessage) string {
	var s string
	if json.Unmarshal(v, &s) == nil {
		if da, _ := separarConta(s); da == ia {
			return s
		}
	}
	return contaEstragada
}

func temContas(ia string) bool { return ia == usoClaude || ia == usoCodex }

// porIA entrega a guardar o valor de cada IA que tem contas; false = não serve. O erro não repete o que está escrito.
func porIA(nome string, valor json.RawMessage, guardar func(ia string, v json.RawMessage) bool) error {
	var v map[string]json.RawMessage
	if err := json.Unmarshal(valor, &v); err != nil || v == nil {
		return fmt.Errorf("%s: esperava um objeto com claude e codex", nome)
	}
	var ruins []string
	for _, ia := range slices.Sorted(maps.Keys(v)) {
		if !temContas(ia) {
			ruins = append(ruins, "esperava só claude e codex")
		} else if !guardar(ia, v[ia]) {
			ruins = append(ruins, "o do "+ia+" não serve")
		}
	}
	if ruins != nil {
		return fmt.Errorf("%s: %s (%w)", nome, strings.Join(ruins, "; "), errEmParte)
	}
	return nil
}

func nomesDoPrograma(destino *map[string]string, nome string, valor json.RawMessage) error {
	nomes := map[string]string{}
	*destino = nomes
	return porIA(nome, valor, func(ia string, v json.RawMessage) bool {
		var s string
		if json.Unmarshal(v, &s) != nil || nomeDeFora(strings.TrimSpace(s)) == "" {
			return false
		}
		nomes[ia] = strings.TrimSpace(s)
		return true
	})
}

func contasPorIA(destino *map[string]string, nome string, valor json.RawMessage) error {
	contas := map[string]string{}
	*destino = contas
	return porIA(nome, valor, func(ia string, v json.RawMessage) bool {
		contas[ia] = contaLida(ia, v)
		return contas[ia] != contaEstragada
	})
}

func ligadasPorIA(destino *map[string]bool, nome string, valor json.RawMessage) error {
	ligadas := map[string]bool{}
	*destino = ligadas
	return porIA(nome, valor, func(ia string, v json.RawMessage) bool {
		var liga bool
		if ligaDesliga(&liga, nome, v) != nil {
			return false
		}
		ligadas[ia] = liga
		return true
	})
}

// contasPorPasta: a conta que o dono escolheu para cada projeto (chavePasta).
func contasPorPasta(destino *map[string]map[string]string, nome string, valor json.RawMessage) error {
	var v map[string]json.RawMessage
	if err := json.Unmarshal(valor, &v); err != nil || v == nil {
		return fmt.Errorf("%s: esperava um objeto com o caminho de cada projeto", nome)
	}
	*destino = map[string]map[string]string{}
	var erro error
	for _, pasta := range slices.Sorted(maps.Keys(v)) {
		var dela map[string]string
		err := contasPorIA(&dela, nome, v[pasta])
		if err != nil && !errors.Is(err, errEmParte) { // nem um objeto é
			dela = map[string]string{usoClaude: contaEstragada, usoCodex: contaEstragada}
			err = fmt.Errorf("%w (%w)", err, errEmParte)
		}
		(*destino)[chavePasta(pasta)] = dela
		if erro == nil {
			erro = err
		}
	}
	return erro
}

// variasContas: a função está ligada nesta IA. Vem ligada: com uma conta só, não muda nada.
func (c Config) variasContas(ia string) bool {
	liga, escolheu := c.VariasContas[ia]
	return liga || !escolheu
}

// ---------- mudar ----------

// camposDasContas: só mudam pelas rotas daqui. A tela que mandasse o mapa inteiro desfaria o que mudou no meio, e a conta que
// sumisse levaria os projetos e as conversas dela.
var camposDasContas = []string{"contas", "contas_do_programa", "conta_padrao", "conta_do_projeto", "varias_contas"}

// mudarContas aplica uma mudança no cadastro, sem ninguém gravar no meio, e faz os limites serem lidos de acordo.
func (n *Nucleo) mudarContas(mudar func(*Config) error) (Config, error) {
	depois, err := n.mudarConfigCom(func(c Config) (map[string]json.RawMessage, error) {
		if campos, err := n.camposConfig(); err == nil && campos["contas"] != nil {
			var lidas map[string][]ContaIA
			if err := contasDoArquivo(&lidas, "contas", campos["contas"]); err != nil && (errors.Is(err, errContaFora) || !errors.Is(err, errEmParte)) {
				return nil, recusado("há uma conta estragada em %s, e gravar agora a apagaria: conserte o arquivo antes", n.arqConfig())
			}
		}
		// cópias: a c divide os mapas com a última configuração boa, e a gravação pode falhar
		c.Contas = copiaMapa(c.Contas)
		for ia, lista := range c.Contas {
			c.Contas[ia] = slices.Clone(lista)
		}
		c.ContasDoPrograma, c.ContaPadrao, c.VariasContas = copiaMapa(c.ContasDoPrograma), copiaMapa(c.ContaPadrao), copiaMapa(c.VariasContas)
		c.ContaDoProjeto = copiaMapa(c.ContaDoProjeto)
		for pasta, dela := range c.ContaDoProjeto {
			c.ContaDoProjeto[pasta] = maps.Clone(dela)
		}
		if err := mudar(&c); err != nil {
			return nil, err
		}
		mudancas := map[string]json.RawMessage{}
		for i, v := range []any{c.Contas, c.ContasDoPrograma, c.ContaPadrao, c.ContaDoProjeto, c.VariasContas} {
			b, err := json.Marshal(v)
			if err != nil {
				return nil, err
			}
			mudancas[camposDasContas[i]] = b
		}
		return mudancas, nil
	})
	if err == nil {
		n.mudouUso(depois.UsoLigado)
	}
	return depois, err
}

func copiaMapa[T any](m map[string]T) map[string]T {
	if m == nil {
		return map[string]T{}
	}
	return maps.Clone(m)
}

// contaDoPedido: a IA e o id (vazio na do programa) da conta que a tela mandou.
func (c *Config) contaDoPedido(conta string) (ia, id string, err error) {
	ia, id = separarConta(conta)
	if !temContas(ia) || id != "" && c.indiceConta(ia, id) < 0 {
		return "", "", erroCampo{"conta", "não conheço esta conta"}
	}
	return ia, id, nil
}

// nomeNovo: o nome vai a recibos e a agentes, então só letras, números e pouca pontuação. Repetido na mesma IA, o recibo não diria
// qual é.
func (c *Config) nomeNovo(ia, id, nome string) (string, error) {
	nome = nomeDeFora(strings.Join(strings.Fields(nome), " "))
	if nome == "" {
		return "", erroCampo{"nome", "O nome tem de 1 a 40 letras ou números, e pode ter espaço, ponto, hífen e parênteses. Não pode ser um e-mail."}
	}
	repetido := id != "" && strings.EqualFold(c.ContasDoPrograma[ia], nome) ||
		slices.ContainsFunc(c.Contas[ia], func(x ContaIA) bool { return x.ID != id && strings.EqualFold(x.Nome, nome) })
	if repetido {
		return "", erroCampo{"nome", "Já há uma conta com esse nome, na lista ou entre as tiradas."}
	}
	return nome, nil
}

// idNovo: o seguinte ao maior já usado, no cadastro (as tiradas ficam nele) ou numa pasta que tenha sobrado de um config.json perdido.
func (n *Nucleo) idNovo(c *Config, ia string) (string, error) {
	usados := []string{}
	for _, x := range c.Contas[ia] {
		usados = append(usados, x.ID)
	}
	pastas, err := os.ReadDir(filepath.Dir(n.pastaDaConta(ia, "x")))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	for _, p := range pastas {
		usados = append(usados, strings.ToLower(p.Name()))
	}
	maior := 1
	for _, id := range usados {
		if da, certo := separarConta(id); da == ia && certo != "" {
			num, _ := strconv.Atoi(strings.TrimPrefix(certo, ia+"-"))
			maior = max(maior, num)
		}
	}
	id := fmt.Sprintf("%s-%d", ia, maior+1)
	if da, _ := separarConta(id); da != ia {
		return "", recusado("não há mais números para contas novas")
	}
	return id, nil
}

// adicionarConta cria a pasta, vazia e sem login, e a põe no fim da lista da IA.
func (n *Nucleo) adicionarConta(ia, nome string) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		if !temContas(ia) {
			return erroCampo{"ia", "só o Claude Code e o Codex aceitam mais de uma conta"}
		}
		if !c.variasContas(ia) {
			return recusado("a opção de ter mais de uma conta está desligada no %s. Ligue antes", programasUso[ia].nome)
		}
		id, err := n.idNovo(c, ia)
		if err != nil {
			return err
		}
		if nome, err = c.nomeNovo(ia, id, nome); err != nil {
			return err
		}
		if err := n.criarPastaDaConta(ia, id); err != nil {
			return err
		}
		c.Contas[ia] = append(c.Contas[ia], ContaIA{ID: id, Nome: nome})
		return nil
	})
}

func (n *Nucleo) criarPastaDaConta(ia, id string) error {
	if err := os.MkdirAll(n.pastaDaConta(ia, id), 0o700); err != nil {
		return fmt.Errorf("não consegui criar a pasta da conta: %w", err)
	}
	return nil
}

func (n *Nucleo) renomearConta(conta, nome string) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		ia, id, err := c.contaDoPedido(conta)
		if err == nil {
			nome, err = c.nomeNovo(ia, id, nome)
		}
		switch {
		case err != nil:
			return err
		case id == "":
			c.ContasDoPrograma[ia] = nome
		default:
			c.Contas[ia][c.indiceConta(ia, id)].Nome = nome
		}
		return nil
	})
}

// tirarConta: ela fica guardada, com a pasta, e pode voltar. Os projetos dela passam à padrão; se a padrão era ela, volta a ser a do
// programa. O registro é olhado com a configuração travada: quem abre no meio a acha tirada (envParaAbrir).
func (n *Nucleo) tirarConta(conta string) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		ia, id, err := c.contaDoPedido(conta)
		if err != nil {
			return err
		}
		if id == "" {
			return recusado("a conta que o %s já usa fora do compasso não pode ser tirada", programasUso[ia].nome)
		}
		abertos, err := n.abertosNaConta(id)
		if err != nil {
			return fmt.Errorf("não consegui conferir se há terminal aberto nela: %w", err)
		}
		if len(abertos) > 0 {
			return recusado("ainda há terminal aberto ou na fila nesta conta. Feche antes: %s", strings.Join(abertos, ", "))
		}
		n.logins.Delete(id)
		c.Contas[ia][c.indiceConta(ia, id)].Tirada = true
		if c.ContaPadrao[ia] == id {
			delete(c.ContaPadrao, ia)
		}
		for pasta, dela := range c.ContaDoProjeto {
			if dela[ia] == id {
				c.porNoProjeto(pasta, ia, "")
			}
		}
		return nil
	})
}

// abertosNaConta: os agentes de pé, em todos os projetos. O terminal avulso quem conhece é o app.
func (n *Nucleo) abertosNaConta(id string) (quem []string, err error) {
	for _, e := range n.projetos() {
		as, err := e.reg.AgentesVivos()
		if err != nil {
			return nil, err
		}
		for _, a := range as {
			if a.Conta != id {
				continue
			}
			m, err := e.reg.Missao(a.MissaoID)
			if err != nil {
				return nil, err
			}
			quem = append(quem, fmt.Sprintf("%s da %s (%s)", a.Codigo(), m.Codigo(), e.Nome))
		}
	}
	return quem, nil
}

// voltarConta: a pasta que sumiu nasce de novo, vazia, e pede o login outra vez.
func (n *Nucleo) voltarConta(conta string) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		ia, id, err := c.contaDoPedido(conta)
		if err != nil || id == "" {
			return err
		}
		c.Contas[ia][c.indiceConta(ia, id)].Tirada = false
		return n.criarPastaDaConta(ia, id)
	})
}

// tetosDaConta: 0 = segue o da IA.
func (n *Nucleo) tetosDaConta(conta string, cincoHoras, semana int) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		ia, id, err := c.contaDoPedido(conta)
		switch {
		case err != nil:
			return err
		case id == "":
			return erroCampo{"conta", "os tetos desta conta são os da própria IA"}
		}
		for campo, teto := range map[string]int{"teto_5h_pct": cincoHoras, "teto_semana_pct": semana} {
			if teto != 0 && (teto < usoTetoMinPct || teto > usoTetoMaxPct) {
				return erroCampo{campo, fmt.Sprintf("esperava um número de %d a %d, ou 0 para seguir o da IA", usoTetoMinPct, usoTetoMaxPct)}
			}
		}
		x := &c.Contas[ia][c.indiceConta(ia, id)]
		x.Teto5hPct, x.TetoSemanaPct = cincoHoras, semana
		return nil
	})
}

func (n *Nucleo) contaPadrao(conta string) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		ia, id, err := c.contaDoPedido(conta)
		if err == nil {
			err = c.podeUsar(ia, id, "")
		}
		if err == nil {
			c.ContaPadrao[ia] = conta
		}
		return err
	})
}

// contaDoProjeto vale na próxima missão, no próximo terminal avulso e ao recomeçar do zero. conta vazia: segue a padrão.
func (n *Nucleo) contaDoProjeto(projeto, ia, conta string) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		if !filepath.IsAbs(projeto) {
			return erroCampo{"projeto", "esperava o caminho completo da pasta"}
		}
		if !temContas(ia) {
			return erroCampo{"ia", "só o Claude Code e o Codex aceitam mais de uma conta"}
		}
		if conta != "" {
			da, id, err := c.contaDoPedido(conta)
			if err == nil && da != ia {
				err = erroCampo{"conta", "esta conta é de outra IA"}
			}
			if err == nil {
				err = c.podeUsar(ia, id, "")
			}
			if err != nil {
				return err
			}
		}
		c.porNoProjeto(chavePasta(projeto), ia, conta)
		return nil
	})
}

// porNoProjeto: vazia tira a escolha, e com ela o projeto, se era a última dele.
func (c *Config) porNoProjeto(pasta, ia, conta string) {
	dela := c.ContaDoProjeto[pasta]
	if dela == nil {
		dela = map[string]string{}
	}
	if dela[ia] = conta; conta == "" {
		delete(dela, ia)
	}
	if c.ContaDoProjeto[pasta] = dela; len(dela) == 0 {
		delete(c.ContaDoProjeto, pasta)
	}
}

// levarContaDoProjeto: a pasta mudou de lugar, e a escolha do dono vai junto. Sem ela, o projeto abriria na padrão sem ele saber.
// tirar: já mudou, e o lugar antigo não precisa mais dela.
func (n *Nucleo) levarContaDoProjeto(de, para string, tirar bool) error {
	de, para = chavePasta(de), chavePasta(para)
	if de == para || n.config().ContaDoProjeto[de] == nil {
		return nil
	}
	_, err := n.mudarContas(func(c *Config) error {
		if tirar {
			delete(c.ContaDoProjeto, de)
		} else {
			c.ContaDoProjeto[para] = c.ContaDoProjeto[de]
		}
		return nil
	})
	return err
}

// ligarVariasContas: desligada, o que é novo abre na padrão; as conversas das outras seguem nelas, e nada se apaga.
func (n *Nucleo) ligarVariasContas(ia string, ligado *bool) (Config, error) {
	return n.mudarContas(func(c *Config) error {
		switch {
		case !temContas(ia):
			return erroCampo{"ia", "só o Claude Code e o Codex aceitam mais de uma conta"}
		case ligado == nil:
			return erroCampo{"ligado", "esperava true ou false"}
		}
		c.VariasContas[ia] = *ligado
		return nil
	})
}

// ---------- HTTP ----------

// Todas respondem com a configuração inteira, como o POST /api/config. A conta nova é a última da lista da IA.

func (n *Nucleo) adicionarContaHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		IA   string `json:"ia"`
		Nome string `json:"nome"`
	}
	if ler(w, r, &p) {
		c, err := n.adicionarConta(p.IA, p.Nome)
		responder(w, c, err)
	}
}

func (n *Nucleo) renomearContaHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Conta string `json:"conta"`
		Nome  string `json:"nome"`
	}
	if ler(w, r, &p) {
		c, err := n.renomearConta(p.Conta, p.Nome)
		responder(w, c, err)
	}
}

func (n *Nucleo) tirarContaHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Conta string `json:"conta"`
	}
	if ler(w, r, &p) {
		c, err := n.tirarConta(p.Conta)
		responder(w, c, err)
	}
}

func (n *Nucleo) voltarContaHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Conta string `json:"conta"`
	}
	if ler(w, r, &p) {
		c, err := n.voltarConta(p.Conta)
		responder(w, c, err)
	}
}

func (n *Nucleo) tetosDaContaHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Conta         string `json:"conta"`
		Teto5hPct     int    `json:"teto_5h_pct"`
		TetoSemanaPct int    `json:"teto_semana_pct"`
	}
	if ler(w, r, &p) {
		c, err := n.tetosDaConta(p.Conta, p.Teto5hPct, p.TetoSemanaPct)
		responder(w, c, err)
	}
}

func (n *Nucleo) contaPadraoHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Conta string `json:"conta"`
	}
	if ler(w, r, &p) {
		c, err := n.contaPadrao(p.Conta)
		responder(w, c, err)
	}
}

func (n *Nucleo) contaDoProjetoHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Projeto string `json:"projeto"`
		IA      string `json:"ia"`
		Conta   string `json:"conta"`
	}
	if ler(w, r, &p) {
		c, err := n.contaDoProjeto(p.Projeto, p.IA, p.Conta)
		responder(w, c, err)
	}
}

func (n *Nucleo) ligarVariasContasHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		IA     string `json:"ia"`
		Ligado *bool  `json:"ligado"`
	}
	if ler(w, r, &p) {
		c, err := n.ligarVariasContas(p.IA, p.Ligado)
		responder(w, c, err)
	}
}
