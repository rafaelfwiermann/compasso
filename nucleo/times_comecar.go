package main

// Começar uma missão com um time (o "time" do POST /api/orquestrador): o dono escolhe no Início, muda o que quiser só daquela vez, e
// tudo é conferido antes de a missão nascer. Abrir os membros é do times_abrir.go, o mesmo do c-team.

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// pedidoTime é o time que o dono viu na tela, com o que ele mudou só desta vez. O arquivo do time não muda.
type pedidoTime struct {
	Chave        string        `json:"chave"`
	Versao       string        `json:"versao"` // a que a tela leu
	Orquestrador OrqDoTime     `json:"orquestrador"`
	Membros      []membroDesta `json:"membros"` // só quem vem
}

// membroDesta: o que se muda num membro sem mexer no time. A parte, as skills e os arquivos são os do time salvo.
type membroDesta struct {
	Nome   string `json:"nome"`
	CLI    string `json:"cli"`
	Modelo string `json:"modelo"`
	Effort string `json:"effort"`
	Depois bool   `json:"depois"`
}

// erroDoMembro diz de quem é a recusa, para a tela a pôr nele.
type erroDoMembro struct {
	Nome string
	err  error
}

// reCampo: o nome interno do campo, que quem lê a recusa não conhece.
var reCampo = regexp.MustCompile(`^(cli|modelo|effort|skills|agente|mcps): `)

func (e erroDoMembro) Error() string {
	return fmt.Sprintf("nada foi aberto: %s não pode abrir: %s", e.Nome, reCampo.ReplaceAllString(e.err.Error(), ""))
}

func (e erroDoMembro) Unwrap() error { return e.err }

// desta: o time com as mudanças do pedido, na ordem do time. Não mexe em t.
func (p pedidoTime) desta(t TimePronto) (TimePronto, error) {
	for _, x := range p.Membros {
		if acharMembro(t.Membros, x.Nome) < 0 {
			return t, errado("o time não tem %q. Tem: %s", curto(x.Nome), nomesDosMembros(t.Membros))
		}
	}
	var vem []MembroTime
	for _, m := range t.Membros {
		for _, x := range p.Membros {
			if chaveNome(x.Nome) != chaveNome(m.Nome) {
				continue
			}
			if x.CLI != m.CLI && x.CLI != usoClaude { // são só do Claude
				m.Skills, m.Agente, m.MCPs = nil, "", nil
			}
			m.CLI, m.Modelo, m.Effort, m.Depois = x.CLI, x.Modelo, x.Effort, x.Depois
			vem = append(vem, m)
			break
		}
	}
	t.Orquestrador, t.Membros = p.Orquestrador, vem
	arrumarTime(&t)
	err := validarTime(t, Maquina{}) // as skills, quem confere é o conferirMembros
	var onde erroNoCampo
	if errors.As(noCampo(t, Maquina{}, err), &onde) && onde.Membro > 0 {
		return t, erroDoMembro{t.Membros[onde.Membro-1].Nome, errors.New(onde.Msg)}
	}
	return t, err
}

// comecoDoTime: o que foi conferido, à espera de a missão nascer.
type comecoDoTime struct {
	td      *timeDaMissao
	mcps    map[string][]string
	agentes []string // de onde vem o agente do Claude de quem tem um
}

// conferirComeco vê tudo o que impediria o time de abrir, sem criar nada. contas: as com que a missão vai nascer.
func (n *Nucleo) conferirComeco(e *espaco, p pedidoOrq, contas contasDaMissao) (*comecoDoTime, error) {
	if strings.TrimSpace(p.Missao) == "" || strings.TrimSpace(p.Objetivo) == "" {
		return nil, errors.New("para começar com um time, faltam o nome da missão e o pedido")
	}
	itens, err := n.timesDe(e.Caminho)
	if err != nil {
		return nil, err
	}
	it := acharTime(itens, p.Time.Chave)
	switch {
	case it == nil:
		return nil, recusado("nada foi aberto: o time %q não existe mais neste projeto. Escolha outro ou deixe o orquestrador decidir", curto(p.Time.Chave))
	case it.Erro != "":
		return nil, recusado("nada foi aberto: o time %q não pode ser usado: %s", curto(p.Time.Chave), it.Erro)
	case it.Versao != p.Time.Versao:
		return nil, recusado("nada foi aberto: o time %q mudou depois que você o escolheu. Confira quem vem e comece de novo", it.Nome)
	}
	t, err := p.Time.desta(it.TimePronto)
	if err != nil {
		return nil, err
	}
	mcps, agentes, err := n.conferirMembros(chamador{e: e, a: RegAgente{Terminal: p.Terminal}}, contas, t.Membros)
	if err != nil {
		return nil, err
	}
	return &comecoDoTime{&timeDaMissao{TimePronto: t, Pedido: strings.TrimSpace(p.Objetivo), Tasks: map[string]string{}}, mcps, agentes}, nil
}
