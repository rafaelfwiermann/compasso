package main

// As contas a mais de cada IA, como estão na configuração, e de qual delas é o limite de cada agente. Aqui e em tudo que trata de
// limite, "conta" é um texto só: o nome da IA ("claude") é a conta do programa, e o id ("claude-2-7f3a"), uma das outras.
// O compasso nunca escolhe conta pelo limite, nem diz que outra tem espaço.

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"regexp"
	"slices"
	"strings"
)

// ContaIA: uma conta além da do programa. A tirada fica na lista, com a pasta, e não se lê.
type ContaIA struct {
	ID            string `json:"id"`
	Nome          string `json:"nome"`
	Teto5hPct     int    `json:"teto_5h_pct,omitempty"` // 0 = o da IA
	TetoSemanaPct int    `json:"teto_semana_pct,omitempty"`
	Tirada        bool   `json:"tirada,omitempty"`
}

// reConta: o id vira nome de pasta e de arquivo; nada além disto passa. O fim é sorteado (idNovo): só o número seria o mesmo em dois
// computadores, e a conversa que viesse do outro abriria numa conta daqui.
var reConta = regexp.MustCompile(`^(claude|codex)-([2-9]|[1-9][0-9]{1,3})-[0-9a-f]{4}$`)

// separarConta: de que IA é a conta, e o id dela, vazio na do programa. ia vazia = não é uma conta.
func separarConta(conta string) (ia, id string) {
	if slices.Contains(iasConhecidas, conta) {
		return conta, ""
	}
	if m := reConta.FindStringSubmatch(conta); m != nil {
		return m[1], conta
	}
	return "", ""
}

// contaDo: a conta deste agente nesta IA, para os limites. O id de outra IA, ou estragado (o banco vem na pasta do projeto), vale como a
// do programa; para abrir, ele recusa (podeUsar).
func contaDo(ia string, a RegAgente) string {
	if da, _ := separarConta(a.Conta); da == ia {
		return a.Conta
	}
	return ia
}

// errEmParte: o campo tem erro, e o que se aproveitou dele já está no Config: não se troca pela reserva.
var errEmParte = errors.New("o resto vale")

// errContaFora: uma conta do arquivo não se entendeu, e gravar a lista a perderia. Para quem só lê, é o errEmParte.
var errContaFora = fmt.Errorf("%w", errEmParte)

// contasDoArquivo: uma conta estragada fica de fora e as outras valem. O erro não repete o que está escrito, que pode ser um e-mail.
func contasDoArquivo(destino *map[string][]ContaIA, nome string, valor json.RawMessage) error {
	var v map[string]json.RawMessage
	if err := json.Unmarshal(valor, &v); err != nil || v == nil {
		return fmt.Errorf("%s: esperava um objeto com a lista de contas de cada IA", nome)
	}
	boas, ruins, marca := map[string][]ContaIA{}, []string(nil), errEmParte
	for _, ia := range slices.Sorted(maps.Keys(v)) {
		var lista []json.RawMessage
		if ia != usoClaude && ia != usoCodex || json.Unmarshal(v[ia], &lista) != nil {
			ruins, marca = append(ruins, "esperava só claude e codex, cada um com uma lista"), errContaFora
			continue
		}
		for i, crua := range lista {
			var c ContaIA
			ruim := func(formato string, args ...any) {
				ruins = append(ruins, fmt.Sprintf("a %dª conta do %s ", i+1, ia)+fmt.Sprintf(formato, args...))
			}
			if err := json.Unmarshal(crua, &c); err != nil {
				ruim("não dá para entender, e ficou de fora")
				marca = errContaFora
				continue
			}
			if da, id := separarConta(c.ID); da != ia || id == "" || slices.ContainsFunc(boas[ia], func(x ContaIA) bool { return x.ID == id }) {
				ruim("ficou de fora: esperava um id como %s-2-7f3a, sem repetir", ia)
				marca = errContaFora
				continue
			}
			if nomeDeFora(strings.TrimSpace(c.Nome)) == "" {
				ruim("está sem nome: esperava até 40 letras, sem @")
				c.Nome = ""
			}
			for _, teto := range []*int{&c.Teto5hPct, &c.TetoSemanaPct} {
				if *teto != 0 && (*teto < usoTetoMinPct || *teto > usoTetoMaxPct) {
					ruim("segue o teto da IA: esperava de %d a %d", usoTetoMinPct, usoTetoMaxPct)
					*teto = 0
				}
			}
			boas[ia] = append(boas[ia], c)
		}
	}
	*destino = boas
	if ruins != nil {
		return fmt.Errorf("%s: %s (%w)", nome, strings.Join(ruins, "; "), marca)
	}
	return nil
}

// outrasContas: os ids das contas a mais desta IA, sem as tiradas.
func (c Config) outrasContas(ia string) (ids []string) {
	for _, x := range c.Contas[ia] {
		if !x.Tirada {
			ids = append(ids, x.ID)
		}
	}
	return ids
}

// naConta: a configuração com os tetos próprios desta conta no lugar dos da IA.
func (c Config) naConta(conta string) Config {
	ia, _ := separarConta(conta)
	for _, x := range c.Contas[ia] {
		switch {
		case x.ID != conta:
		case ia == usoClaude:
			c.UsoTeto5hPct, c.UsoTetoSemanaPct = cmp.Or(x.Teto5hPct, c.UsoTeto5hPct), cmp.Or(x.TetoSemanaPct, c.UsoTetoSemanaPct)
		case ia == usoCodex:
			c.CodexTeto5hPct, c.CodexTetoSemanaPct = cmp.Or(x.Teto5hPct, c.CodexTeto5hPct), cmp.Or(x.TetoSemanaPct, c.CodexTetoSemanaPct)
		}
	}
	return c
}

// contasEmUso: as dos agentes de pé, na fila, ou parados pelo limite mesmo com a janela já fechada; a do projeto aberto, em que o
// próximo abre; e a do Codex das missões com o orquestrador de pé.
func (n *Nucleo) contasEmUso() (contas []string) {
	c := n.config()
	for _, e := range n.projetos() {
		for _, ia := range []string{usoClaude, usoCodex} {
			if conta, err := c.escolherConta(ia, e.Caminho); err == nil {
				contas = append(contas, conta)
			}
		}
		as, _ := e.reg.AgentesVivos() // o erro do banco, a conferência da fila já põe no log
		for _, id := range e.parados.ids() {
			if a, err := e.reg.Agente(id); err == nil {
				as = append(as, a)
			}
		}
		for _, a := range as {
			contas = append(contas, contaDo(usoClaude, a), contaDo(usoCodex, a))
			if a.Papel == "orquestrador" {
				if da, err := n.contasDoOrq(e, a); err == nil {
					contas = append(contas, da.conta(usoCodex))
				}
			}
		}
	}
	return contas
}

// lerDaConta roda a leitura na pasta da conta. Sem a pasta não roda: o Claude criaria uma vazia, e o Codex daria outro erro.
func (n *Nucleo) lerDaConta(ctx context.Context, conta string) (dadosUso, error) {
	ia, id := separarConta(conta)
	if id == "" {
		return rodarLeitura(ctx, ia)
	}
	pasta := n.pastaDaConta(ia, id)
	if st, err := os.Stat(pasta); err != nil || !st.IsDir() {
		return dadosUso{}, errSemPasta
	}
	return rodarLeituraNa(ctx, ia, pasta, n.envDaConta(ia, id))
}
