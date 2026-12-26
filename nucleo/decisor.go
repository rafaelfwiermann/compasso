package main

// O decisor: um modelo de decisão (Jev) lê um trecho da task (decisor_trecho.go) e escolhe a linha da tabela "Quem faz cada
// tarefa". Aqui estão os dois serviços que o oferecem, a pergunta, a leitura da resposta e as tentativas. Quando ele roda e o
// que vale mais que ele está em quemFaz (escolha.go); a chave de cada serviço, em decisor_chave.go.

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

const (
	decisorTentativas = 3
	// a partir daqui vale, tanto para a linha quanto para "alguma linha serve": o ponto de partida de
	// https://docs.typesafe.ai/patterns/companion-noul
	decisorCerteza     = 0.70
	decisorMaxResposta = 64 << 10 // 30 linhas dão menos de 5 KB
)

// servicoDecisor: um lugar onde o mesmo modelo responde. O corpo do pedido é igual nos dois.
type servicoDecisor struct {
	id, nome   string
	perguntar  string // POST
	testar     string // GET que só confere a chave: não leva texto nem gasta
	modelo     string
	semGuardar bool // sabe exigir, no pedido, que o texto não seja guardado
	chave      string
	erroChave  error // há chave gravada, e não deu para abrir
}

// decisor: os serviços e os prazos; o teste os troca.
type decisor struct {
	servicos []servicoDecisor
	prazo    time.Duration // de cada tentativa
	pausa    time.Duration // antes de repetir no mesmo serviço
}

// A versão do modelo é fixa, e só aqui: as certezas mudam de uma para outra, e trocar pede medir de novo.
//   - TypeSafe: https://docs.typesafe.ai/api/system-one, /api/list-models, /api/errors e /models. Não guardar só existe em
//     contrato (https://docs.typesafe.ai/legal), então não há o que mandar no pedido.
//   - OpenRouter: https://openrouter.ai/docs/api/api-reference/decisions/submit-a-decisions-request, o zdr em
//     https://openrouter.ai/docs/guides/features/zdr e a chave em https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key
func decisorPadrao() decisor {
	return decisor{prazo: 3 * time.Second, pausa: 500 * time.Millisecond, servicos: []servicoDecisor{
		{id: "typesafe", nome: "TypeSafe", modelo: "jev-1.16.0",
			perguntar: "https://api.typesafe.ai/v1/systemone", testar: "https://api.typesafe.ai/v1/models"},
		{id: "openrouter", nome: "OpenRouter", modelo: "typesafe/jev-1.16", semGuardar: true,
			perguntar: "https://openrouter.ai/api/v1/decisions", testar: "https://openrouter.ai/api/v1/key"},
	}}
}

func idsDecisor() (ids []string) {
	for _, s := range decisorPadrao().servicos {
		ids = append(ids, s.id)
	}
	return ids
}

// tentativaDecisor vai para o escolha.json e o log: nunca leva o texto enviado, a chave nem o corpo da resposta.
type tentativaDecisor struct {
	Servico string `json:"servico"`
	Falha   string `json:"falha,omitempty"`
	Ms      int64  `json:"ms"`
}

// decisao: Linha "" = falhou, e porque() diz o motivo.
type decisao struct {
	Linha          string             `json:"linha,omitempty"` // título
	Certeza        float64            `json:"certeza,omitempty"`
	Segunda        string             `json:"segunda,omitempty"`
	CertezaSegunda float64            `json:"certeza_segunda,omitempty"`
	Servico        string             `json:"servico,omitempty"`
	Tentativas     []tentativaDecisor `json:"tentativas"`
	Motivo         string             `json:"motivo,omitempty"` // falhou sem perguntar a ninguém
	Parou          bool               `json:"parou,omitempty"`  // desligado ou sem chave no meio das tentativas
}

func porcento(p float64) string { return fmt.Sprintf("%d%%", int(p*100+1e-9)) } // para baixo: 69,9% não aparece como 70%

func (d decisao) porque() string {
	if d.Motivo != "" {
		return d.Motivo + "; vale como as " + fmt.Sprint(decisorTentativas) + " tentativas"
	}
	var s []string
	for i, t := range d.Tentativas {
		s = append(s, fmt.Sprintf("%dª, %s: %s", i+1, t.Servico, t.Falha))
	}
	if d.Parou {
		s = append(s, "parei de perguntar: o Jev foi desligado ou ficou sem chave")
	} else if falta := decisorTentativas - len(s); falta > 0 {
		s = append(s, fmt.Sprintf("as que faltavam (%d) contaram como falha, porque repetir igual não mudaria a resposta", falta))
	}
	return strings.Join(s, "; ")
}

// ---------- a pergunta ----------

// resumo é o motivo para a tela: cada falha uma vez, sem a conta das tentativas.
func (d decisao) resumo() string {
	var s []string
	for _, t := range d.Tentativas {
		if x := t.Servico + ": " + t.Falha; !slices.Contains(s, x) {
			s = append(s, x)
		}
	}
	return cmp.Or(d.Motivo, strings.Join(s, "; "))
}

type linhaDecisor struct {
	Titulo   string   `json:"titulo,omitempty"`
	OQueE    string   `json:"o_que_e,omitempty"`
	NaoE     string   `json:"nao_e,omitempty"`
	Exemplos []string `json:"exemplos,omitempty"`
}

type perguntaDecisor struct {
	Type         string         `json:"type"`
	Instructions string         `json:"instructions"`
	Criteria     map[string]any `json:"criteria"`
}

type pedidoDecisor struct {
	Model     string                     `json:"model"`
	Provider  map[string]bool            `json:"provider,omitempty"`
	State     map[string]any             `json:"state"`
	Questions map[string]perguntaDecisor `json:"questions"`
}

// montarPedido: a escolha e, junto, "alguma linha serve?", porque a escolha sempre aponta uma, mesmo sem nenhuma servir.
func montarPedido(s servicoDecisor, tr trechoTask, linhas []LinhaTabela) pedidoDecisor {
	opcoes, lista := map[string]any{}, []linhaDecisor{}
	for _, l := range linhas {
		x := linhaDecisor{OQueE: l.Descricao, NaoE: l.NaoE, Exemplos: l.Exemplos}
		opcoes[l.Titulo] = x
		x.Titulo = l.Titulo
		lista = append(lista, x)
	}
	p := pedidoDecisor{Model: s.modelo, State: map[string]any{"task": tr, "linhas": lista}, Questions: map[string]perguntaDecisor{
		"linha": {"choice", "Qual tipo de trabalho descreve melhor o que `task` pede para fazer? Respeite o que cada tipo diz que não é.", opcoes},
		"serve": {"noul", "O trabalho que `task` pede é de algum dos tipos descritos em `linhas`?", map[string]any{
			"true":  "Pelo menos um dos tipos em `linhas` descreve o trabalho pedido, sem cair no que ele diz que não é.",
			"false": "O trabalho pedido é de outro tipo, que não está em `linhas`, ou não dá para saber qual é.",
		}},
	}}
	if s.semGuardar {
		p.Provider = map[string]bool{"zdr": true}
	}
	return p
}

// ---------- a resposta ----------

// falhaDecisor: definitiva = perguntar igual ao mesmo serviço daria no mesmo.
type falhaDecisor struct {
	motivo     string
	definitiva bool
}

func (f *falhaDecisor) Error() string { return f.motivo }

var errRespostaDecisor = &falhaDecisor{motivo: "a resposta não deu para entender"}

func falhaDoCodigo(cod int) *falhaDecisor {
	switch {
	case cod == http.StatusUnauthorized:
		return &falhaDecisor{"a chave foi recusada", true}
	case cod == http.StatusPaymentRequired:
		return &falhaDecisor{"a conta está sem crédito", true}
	case cod == http.StatusForbidden:
		return &falhaDecisor{"a chave não tem permissão, ou o limite dela acabou", true}
	case cod == http.StatusTooManyRequests:
		return &falhaDecisor{"pedidos demais neste momento", false}
	case cod == http.StatusRequestTimeout || cod >= 500:
		return &falhaDecisor{fmt.Sprintf("o serviço está com problema (código %d)", cod), false}
	}
	return &falhaDecisor{fmt.Sprintf("o serviço não aceitou o pedido (código %d)", cod), true}
}

// lerDecisao confia só no que confere: uma linha que existe, com a maior certeza, e números de 0 a 1.
func lerDecisao(corpo []byte, linhas []LinhaTabela) (d decisao, _ *falhaDecisor) {
	var r struct {
		Answers struct {
			Linha struct {
				Choice        string
				Probabilities map[string]float64
			}
			Serve struct{ Noul *float64 }
		}
	}
	if json.Unmarshal(corpo, &r) != nil || r.Answers.Serve.Noul == nil {
		return d, errRespostaDecisor
	}
	serve, ps := *r.Answers.Serve.Noul, r.Answers.Linha.Probabilities
	valida := func(p float64) bool { return p >= 0 && p <= 1 }
	d.Linha = r.Answers.Linha.Choice
	d.Certeza = -1
	for _, l := range linhas {
		p, tem := ps[l.Titulo]
		switch {
		case tem && !valida(p):
			return decisao{}, errRespostaDecisor
		case tem && l.Titulo == d.Linha:
			d.Certeza = p
		case tem && (d.Segunda == "" || p > d.CertezaSegunda):
			d.Segunda, d.CertezaSegunda = l.Titulo, p
		}
	}
	switch {
	case !valida(serve) || d.Certeza < d.CertezaSegunda: // sem a certeza da escolhida, ela é -1
		return decisao{}, errRespostaDecisor
	case serve < decisorCerteza:
		return decisao{}, &falhaDecisor{fmt.Sprintf("nenhuma linha serve com certeza (%s de que alguma serve)", porcento(serve)), true}
	case d.Certeza < decisorCerteza:
		duvida := fmt.Sprintf("ficou em dúvida: %s, %s", d.Linha, porcento(d.Certeza))
		if d.Segunda != "" {
			duvida += fmt.Sprintf(", ou %s, %s", d.Segunda, porcento(d.CertezaSegunda))
		}
		return decisao{}, &falhaDecisor{duvida, true}
	}
	return d, nil
}

// ---------- perguntar ----------

// chamar devolve o corpo de um 200. O erro é sempre uma frase nossa: o texto de erro do Go cita pedaços da resposta, e o
// serviço pode repetir a chave nela.
func (d decisor) chamar(ctx context.Context, s servicoDecisor, metodo, endereco string, corpo []byte) ([]byte, *falhaDecisor) {
	if s.erroChave != nil {
		return nil, &falhaDecisor{s.erroChave.Error(), true}
	}
	ctx, cancelar := context.WithTimeout(ctx, d.prazo)
	defer cancelar()
	req, err := http.NewRequestWithContext(ctx, metodo, endereco, bytes.NewReader(corpo))
	if err != nil {
		return nil, &falhaDecisor{"endereço do serviço inválido", true}
	}
	req.Header.Set("Authorization", "Bearer "+s.chave)
	req.Header.Set("Content-Type", "application/json")
	req.Close = true // com a conexão aberta, o Go escreve no log o que o serviço mandar a mais, e pode ser a chave
	resp, err := clienteSemRedirecionar.Do(req)
	var b []byte
	if err == nil {
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, falhaDoCodigo(resp.StatusCode)
		}
		b, err = io.ReadAll(io.LimitReader(resp.Body, decisorMaxResposta+1))
	}
	var naRede *url.Error
	switch {
	case ctx.Err() != nil:
		return nil, &falhaDecisor{motivo: fmt.Sprintf("não respondeu em %s", emSegundos(d.prazo))}
	case errors.As(err, &naRede):
		return nil, &falhaDecisor{motivo: "sem conexão com o serviço"}
	case err != nil:
		return nil, &falhaDecisor{motivo: "a conexão caiu no meio da resposta"}
	case len(b) > decisorMaxResposta:
		return nil, errRespostaDecisor
	}
	return b, nil
}

func emSegundos(d time.Duration) string {
	return strings.Replace(fmt.Sprintf("%g s", d.Seconds()), ".", ",", 1)
}

// decidir tenta até 3 vezes, trocando de serviço a cada uma quando há dois. Leva no máximo 3 prazos e 2 pausas. com é lido
// antes de cada tentativa: desligado ou sem chave no meio, para. O erro é só o de ctx: o servidor está saindo.
func (d decisor) decidir(ctx context.Context, com func() []servicoDecisor, tr trechoTask, linhas []LinhaTabela) (decisao, error) {
	falhou := decisao{Tentativas: []tentativaDecisor{}}
	anterior := ""
	var fora []string // perguntar igual a eles daria no mesmo
	for i := range decisorTentativas {
		proximo := func() (servicoDecisor, bool) {
			ligados := com()
			falhou.Parou = len(ligados) == 0
			ligados = slices.DeleteFunc(ligados, func(x servicoDecisor) bool { return slices.Contains(fora, x.id) })
			if len(ligados) == 0 {
				return servicoDecisor{}, false
			}
			return ligados[i%len(ligados)], true
		}
		s, ha := proximo()
		if ha && s.id == anterior {
			select {
			case <-ctx.Done():
			case <-time.After(d.pausa):
			}
			s, ha = proximo()
		}
		if !ha {
			break
		}
		anterior = s.id
		t0 := time.Now()
		corpo, err := json.Marshal(montarPedido(s, tr, linhas))
		if err != nil {
			return falhou, err
		}
		var certa decisao
		resposta, falha := d.chamar(ctx, s, http.MethodPost, s.perguntar, corpo)
		if falha == nil {
			certa, falha = lerDecisao(resposta, linhas)
		}
		if ctx.Err() != nil {
			return falhou, errServidorSaindo
		}
		t := tentativaDecisor{Servico: s.nome, Ms: time.Since(t0).Milliseconds()}
		if falha == nil {
			certa.Servico, certa.Tentativas = s.nome, append(falhou.Tentativas, t)
			return certa, nil
		}
		t.Falha = falha.motivo
		falhou.Tentativas = append(falhou.Tentativas, t)
		if falha.definitiva {
			fora = append(fora, s.id)
		}
	}
	return falhou, nil
}

// servicosDoDecisor: os que têm chave, o preferido primeiro. Vazio = o decisor não roda, e tudo segue sem ele: desligado, sem
// chave ou com a tabela vazia.
func (n *Nucleo) servicosDoDecisor(t Tabela) (com []servicoDecisor) {
	c := n.config()
	if !c.DecisorLigado || len(t.Linhas) == 0 {
		return nil
	}
	for _, s := range n.decisor.servicos {
		if s.chave, s.erroChave = n.chaveDecisor(s.id); s.chave != "" || s.erroChave != nil {
			com = append(com, s)
		}
	}
	slices.SortStableFunc(com, func(a, b servicoDecisor) int {
		ordem := func(s servicoDecisor) int {
			if s.id == c.DecisorServico {
				return 0
			}
			return 1
		}
		return cmp.Compare(ordem(a), ordem(b))
	})
	return com
}

// decisorRoda neste projeto? Sem ler a tabela quando está desligado: é conferido a cada pedido dos agentes.
func (n *Nucleo) decisorRoda(e *espaco) bool {
	return n.config().DecisorLigado && len(n.servicosDoDecisor(n.tabela(e.Caminho))) > 0
}
