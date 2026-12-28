package main

// O cadastro das contas: o que o dono muda pelas rotas /api/contas/*, e como isso se lê do config.json. O compasso nunca apaga a
// pasta de uma conta, nem entra ou sai do login dela: isso é do próprio programa, num terminal.

import (
	"crypto/rand"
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
	"sync"
	"time"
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

// cadastro: os campos do config.json que são das contas.
func (c Config) cadastro() map[string]any {
	return map[string]any{"contas": c.Contas, "contas_do_programa": c.ContasDoPrograma, "conta_padrao": c.ContaPadrao,
		"conta_do_projeto": c.ContaDoProjeto, "varias_contas": c.VariasContas}
}

// camposDasContas: só mudam pelas rotas daqui. A tela que mandasse o mapa inteiro desfaria o que mudou no meio, e a conta que
// sumisse levaria os projetos e as conversas dela.
var camposDasContas = slices.Sorted(maps.Keys(Config{}.cadastro()))

// haOutraConta: há pasta de conta neste computador, ou não deu para ver. Quem nunca teve outra não perde nada com o cadastro que não se lê.
func (n *Nucleo) haOutraConta() bool {
	pastas, err := os.ReadDir(n.pastaDasContas())
	return err != nil && !errors.Is(err, os.ErrNotExist) ||
		slices.ContainsFunc(pastas, func(p os.DirEntry) bool { _, id := separarConta(strings.ToLower(p.Name())); return id != "" })
}

// semCadastro: não se sabe em que conta cada projeto abre. Abrir na do programa, ou gravar por cima, trocaria de conta sem ninguém ver.
func (c Config) semCadastro() error {
	s := fmt.Sprintf("Não consegui ler em que conta cada projeto abre (%s): nada novo abre, e nada se grava por cima. Conserte o arquivo, "+
		"ou apague-o para começar as configurações do zero: aí tudo abre na conta do programa, e as pastas das outras ficam.", c.cadastroPerdido)
	return recusaConta{s, s}
}

// mudarContas aplica uma mudança no cadastro, sem ninguém gravar no meio, e faz os limites serem lidos de acordo.
func (n *Nucleo) mudarContas(mudar func(*Config) error) (Config, error) {
	depois, err := n.mudarConfigCom(func(c Config) (map[string]json.RawMessage, error) {
		if c.cadastroPerdido != "" {
			return nil, c.semCadastro()
		}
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
		for campo, v := range c.cadastro() {
			b, err := json.Marshal(v)
			if err != nil {
				return nil, err
			}
			mudancas[campo] = b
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

// idNovo: o número seguinte ao maior já usado, no cadastro (as tiradas ficam nele) ou numa pasta que tenha sobrado de um config.json
// perdido, e um pedaço sorteado (reConta).
func (n *Nucleo) idNovo(c *Config, ia string) (string, error) {
	usados := []string{}
	for _, x := range c.Contas[ia] {
		usados = append(usados, x.ID)
	}
	pastas, err := os.ReadDir(n.pastaDasContas())
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	for _, p := range pastas {
		usados = append(usados, strings.ToLower(p.Name()))
	}
	maior := 1
	for _, id := range usados {
		if da, certo := separarConta(id); da == ia && certo != "" {
			num, _ := strconv.Atoi(strings.Split(certo, "-")[1])
			maior = max(maior, num)
		}
	}
	sorteio := make([]byte, 2)
	_, _ = rand.Read(sorteio) // nunca devolve erro
	id := fmt.Sprintf("%s-%d-%x", ia, maior+1, sorteio)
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
// programa. fechar: os agentes que o dono viu na recusa e mandou fechar junto. Os bancos dos projetos são olhados sem a travaConfig,
// porque um preso pararia o servidor. Quem abre no meio não escapa: ele se põe no registro e depois confere a conta (podeUsarAgora);
// aqui se marca a conta e depois se olha o registro. Um dos dois vê o outro.
func (n *Nucleo) tirarConta(conta string, fechar ...qualAgente) (Config, error) {
	c := n.config()
	ia, id, err := c.contaDoPedido(conta)
	switch {
	case err != nil:
		return Config{}, err
	case id == "":
		return Config{}, recusado("A conta que o %s já usa fora do compasso não pode ser tirada.", programasUso[ia].nome)
	}
	if _, ja := n.tirando.LoadOrStore(id, true); ja {
		return Config{}, recusado("Esta conta já está sendo tirada.")
	}
	defer n.tirando.Delete(id) // só depois de gravado
	if err := n.liberarConta(id, fechar); err != nil {
		return Config{}, err
	}
	return n.mudarContas(func(c *Config) error {
		if _, _, err := c.contaDoPedido(conta); err != nil {
			return err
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

// qualAgente é um agente no pedido de fechar: o id só vale no projeto dele.
type qualAgente struct {
	WS     string `json:"ws"`
	Agente int64  `json:"agente"`
}

// abertoNaConta é um agente de pé na conta, como a tela o lista.
type abertoNaConta struct {
	qualAgente
	Nome       string `json:"nome"` // "O1 da M2 (loja-online)"
	SemEntrega bool   `json:"sem_entrega,omitempty"`
	ordem      int    // em que se fecha
}

// erroAbertos é a recusa de tirar, com quem está aberto, para a tela listar.
type erroAbertos struct {
	error
	abertos []abertoNaConta
}

func (e erroAbertos) Unwrap() error { return e.error }

func recusaDeAbertos(abertos []abertoNaConta) error {
	nomes := make([]string, len(abertos))
	for i, a := range abertos {
		nomes[i] = a.Nome
	}
	return erroAbertos{recusado("Ainda há terminal aberto ou na fila nesta conta. Feche antes: %s.", strings.Join(nomes, ", ")), abertos}
}

// liberarConta deixa a conta sem agente de pé. Fecha só os que o dono viu (fechar): havendo um que ele não viu, recusa antes de
// fechar qualquer um.
func (n *Nucleo) liberarConta(id string, fechar []qualAgente) error {
	abertos, err := n.abertosParaTirar(id)
	if err != nil || len(abertos) == 0 {
		return err
	}
	if slices.ContainsFunc(abertos, func(a abertoNaConta) bool { return !slices.Contains(fechar, a.qualAgente) }) {
		return recusaDeAbertos(abertos)
	}
	// a fila primeiro, para ninguém dela abrir no lugar de quem fecha; o orquestrador antes dos ajudantes, para o aviso deles não o acordar
	slices.SortStableFunc(abertos, func(a, b abertoNaConta) int { return a.ordem - b.ordem })
	for _, a := range abertos {
		e, err := n.espacoID(a.WS)
		if err == nil {
			err = n.fecharJa(e, a.Agente)
		}
		if err != nil {
			return fmt.Errorf("Não consegui fechar o %s: %w", a.Nome, err)
		}
	}
	if abertos, err = n.abertosParaTirar(id); err == nil && len(abertos) > 0 {
		err = recusaDeAbertos(abertos)
	}
	return err
}

// abertosDaConta: o que a tela lista antes de tirar, sem mudar nada. É o caso de haver terminal avulso, que só o app conhece.
func (n *Nucleo) abertosDaConta(conta string) (respostaAbertos, error) {
	c := n.config()
	_, id, err := c.contaDoPedido(conta)
	var abertos []abertoNaConta
	if err == nil && id != "" {
		abertos, err = n.abertosParaTirar(id)
	}
	return respostaAbertos{append([]abertoNaConta{}, abertos...)}, err
}

type respostaAbertos struct {
	Abertos []abertoNaConta `json:"abertos"`
}

// abertosParaTirar: sem saber de todos os projetos, a conta não sai.
func (n *Nucleo) abertosParaTirar(id string) ([]abertoNaConta, error) {
	abertos, semResposta, err := n.abertosNaConta(id)
	switch {
	case err != nil:
		return nil, fmt.Errorf("Não consegui conferir se há terminal aberto nela: %w", err)
	case len(semResposta) > 0:
		return nil, recusado("Não consegui ver se há terminal aberto nesta conta em: %s. Confira se o disco ou a rede da pasta está ligado, "+
			"ou tire o projeto da lista, e tente de novo.", strings.Join(semResposta, ", "))
	}
	return abertos, nil
}

// abertosNaConta: os agentes de pé em cada projeto da lista, e os projetos que não deu para conferir. O terminal avulso quem conhece é
// o app.
func (n *Nucleo) abertosNaConta(id string) (quem []abertoNaConta, semResposta []string, err error) {
	ws, err := n.global.Workspaces(time.Time{})
	if err != nil {
		return nil, nil, err
	}
	type visto struct {
		quem []abertoNaConta
		err  error
	}
	vistos := make([]visto, len(ws))
	var olhando sync.WaitGroup
	for i, w := range ws {
		olhando.Go(func() {
			vistos[i] = noPrazo(n, w.Caminho, oDono, visto{err: errors.New("não respondeu a tempo")}, func() (v visto) {
				v.quem, v.err = n.abertosNoProjeto(w, id)
				return v
			})
		})
	}
	olhando.Wait()
	for i, v := range vistos {
		quem = append(quem, v.quem...)
		if v.err != nil {
			semResposta = append(semResposta, ws[i].Nome)
			n.evento(n.Casa, map[string]any{"ev": "contas", "acao": "tirar", "conta": id, "projeto": ws[i].Caminho, "erro": v.err.Error()})
		}
	}
	return quem, semResposta, nil
}

// abertosNoProjeto não o carrega. No que não está carregado, o banco pode ter ficado para trás: vale quem ainda tem processo.
func (n *Nucleo) abertosNoProjeto(w RegWorkspace, id string) (quem []abertoNaConta, err error) {
	e := n.aberto(w.ID)
	var reg *Registro
	if e != nil {
		reg = e.reg
	} else {
		switch motivo := n.VerPasta(w.Caminho); motivo {
		case "":
		case pastaSumiu:
			return nil, nil
		default:
			return nil, errors.New(fraseDaPasta(motivo))
		}
		lido, fechar, err := lerRegistro(n.bancoDe(w.Caminho))
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		} else if err != nil {
			return nil, err
		}
		defer fechar()
		// shortcut: o banco de outra versão é dado como sem ninguém, porque o de antes das contas não tem nenhuma; trocar quando houver
		// migração depois delas
		if atual, err := lido.VersaoAtual(); err != nil || !atual {
			return nil, err
		}
		reg = lido
	}
	as, err := reg.AgentesVivos()
	if err != nil {
		return nil, err
	}
	for _, a := range as {
		if a.Conta != id || e == nil && !a.temProcesso() {
			continue
		}
		m, err := reg.Missao(a.MissaoID)
		if err != nil {
			return nil, err
		}
		x := abertoNaConta{qualAgente: qualAgente{w.ID, a.ID}, Nome: fmt.Sprintf("%s da %s (%s)", a.Codigo(), m.Codigo(), w.Nome), ordem: 2}
		switch {
		case a.NaFila():
			x.ordem = 0
		case a.Papel == "orquestrador":
			x.ordem = 1
		}
		if a.Papel == "ajudante" {
			if x.SemEntrega, err = reg.EsperaEntrega(a); err != nil {
				return nil, err
			}
		}
		quem = append(quem, x)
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
	if c := n.config(); de == para || c.ContaDoProjeto[de] == nil && c.cadastroPerdido == "" {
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

type (
	pedidoConta struct {
		Conta string `json:"conta"`
	}
	pedidoTirar struct {
		Conta  string       `json:"conta"`
		Fechar []qualAgente `json:"fechar"`
	}
	pedidoContaNova struct {
		IA    string `json:"ia"`
		Nome  string `json:"nome"`
		Levar bool   `json:"levar"` // o que a pessoa já configurou (contas_levar.go)
	}
	pedidoNomeDaConta struct {
		Conta string `json:"conta"`
		Nome  string `json:"nome"`
	}
	pedidoTetos struct {
		Conta         string `json:"conta"`
		Teto5hPct     int    `json:"teto_5h_pct"`
		TetoSemanaPct int    `json:"teto_semana_pct"`
	}
	pedidoContaDoProjeto struct {
		Projeto string `json:"projeto"`
		IA      string `json:"ia"`
		Conta   string `json:"conta"`
	}
	pedidoVariasContas struct {
		IA     string `json:"ia"`
		Ligado *bool  `json:"ligado"`
	}
)

// contaHTTP atende as rotas /api/contas/*. Todas respondem com a configuração inteira, como o POST /api/config, menos a de levar. A conta
// nova é a última da lista da IA.
func contaHTTP[P, R any](mudar func(P) (R, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var p P
		if ler(w, r, &p) {
			v, err := mudar(p)
			responder(w, v, err)
		}
	}
}
