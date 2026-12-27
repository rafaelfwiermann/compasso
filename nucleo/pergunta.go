package main

// Perguntas do orquestrador ao dono (c-ask) e o prazo delas: sem resposta, vale a recomendada. O tempo só corre com o
// orquestrador de pé e trabalhando; o que o interrompe tira o vence_em, e a contagem recomeça do zero na conferência
// seguinte (conferirPerguntas, a cada leitura da medida.go).

import (
	"cmp"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ---------- a trava: o que só o dono decide ----------

// assuntosDoDono: na dúvida, espera. A lista só pega o óbvio; quem julga é o orquestrador (so_dono). Sem acento e em
// minúsculas, como o texto que se compara.
var assuntosDoDono = []struct {
	nome string
	re   *regexp.Regexp
}{
	{"dinheiro", regexp.MustCompile(`\b(pag(a|ar|o|os|as|ue|ou|amentos?)|preco\w*|cust(o|os|a|am|ar)|gast\w*|compr(a|as|ar|e|o|ou|ei)|cobr(a|ar|e|ancas?)|` +
		`assinatura\w*|dinheiro|fatura\w*|boleto\w*|pix|reembols\w*|juros|multas?|descontos?|impostos?|orcamentos?|dolar\w*|reais)\b|r\$|us\$`)},
	{"publicar ou enviar para fora", regexp.MustCompile(`\b(publi(c|qu)\w*|divulg\w*|compartilh\w*|post(ar|e)|envi(a|ar|e|em|o|os|ado|ada)|mand(ar|e|o)|` +
		`e-?mails?|whatsapp|push|deploy|release|merge|pull request|github|no ar|producao|nuvem)\b`)},
	{"apagar dado", regexp.MustCompile(`\b(apag\w*|exclu(a|i|ir|ido|ida|idos|idas|indo|sao|soes)|delet\w*|remov\w*|remocao|elimin\w*|descart\w*|destru\w*|limp\w*|` +
		`zer(a|ar|e)|sobrescrev\w*|jogar fora|drop|truncate|perder|formatar)\b`)},
	{"banco em uso", regexp.MustCompile(`\b(bancos?|bases? de dados|database|migra\w*|sql\w*|registros?)\b`)},
	{"regra de negócio", regexp.MustCompile(`\b(regras?|negocios?|contratos?|calculos?|leis?|legal|legais)\b`)},
	{"senha ou acesso", regexp.MustCompile(`\b(senhas?|acess(o|os|ar)|permiss(ao|oes)|permit(e|ir)|login|logins|token|tokens|credencia\w*|chaves?|segredos?|` +
		`autentica\w*|autoriza\w*|privilegios?|administrador\w*)\b`)},
}

// assuntoDoDono: o primeiro assunto proibido de que os textos falam e a palavra que o entregou; "" = nenhum.
func assuntoDoDono(textos ...string) (assunto, palavra string) {
	s := semAcento.Replace(strings.ToLower(strings.Join(textos, "\n")))
	for _, a := range assuntosDoDono {
		if p := a.re.FindString(s); p != "" {
			return a.nome, p
		}
	}
	return "", ""
}

// ---------- c-ask ----------

type argsPergunta struct {
	Pergunta    string   `json:"pergunta"`
	Opcoes      []string `json:"opcoes,omitempty"`
	Recomendada string   `json:"recomendada,omitempty" jsonschema:"sem ela, nunca vence"`
	SoDono      bool     `json:"so_dono,omitempty" jsonschema:"true, nunca vence: dinheiro, publicar ou enviar para fora, apagar dado, banco em uso, regra de negócio, senha ou acesso. O compasso só pega o óbvio; julgue você"`
	Etapa       string   `json:"etapa,omitempty" jsonschema:"F3.2"`
}

type argsResposta struct {
	Codigo   string `json:"codigo" jsonschema:"P7"`
	Resposta string `json:"resposta,omitempty"`
	Segurar  bool   `json:"segurar,omitempty" jsonschema:"o dono disse espera: fica sem prazo"`
	Ok       *bool  `json:"ok,omitempty" jsonschema:"só pausa e workflow: true, pode seguir; false, ainda não, com o que ele disse em resposta"`
}

type argsPerguntar struct {
	Perguntas []argsPergunta `json:"perguntas,omitempty"`
	Respostas []argsResposta `json:"respostas,omitempty" jsonschema:"o que o dono respondeu na conversa"`
}

const maxTextoPergunta = 2000 // em letras, com as opções: a árvore, lida a toda hora, leva o texto

var rePergunta = regexp.MustCompile(`^[Pp]?([0-9]+)$`)

// perguntar é o c-ask. Confere tudo antes de gravar a primeira.
func (n *Nucleo) perguntar(c chamador, a argsPerguntar) (string, error) {
	if len(a.Perguntas)+len(a.Respostas) == 0 {
		return "", errors.New("nada a registrar: passe perguntas, respostas ou as duas")
	}
	novas, avisos, err := c.novasPerguntas(a.Perguntas)
	if err != nil {
		return "", err
	}
	antes, err := c.perguntasDe(a.Respostas)
	if err != nil {
		return "", err
	}
	defer n.publicar(Evento{Tipo: "pergunta", WS: c.e.ID})
	defer n.atualizarMissao(c.e, c.m.ID)
	var linhas []string
	parou := func(err error) (string, error) { // o que passou antes do erro não deve ser repetido
		if len(linhas) > 0 {
			err = fmt.Errorf("%w. Já gravado, não repita: %s", err, strings.Join(linhas, " "))
		}
		return "", err
	}
	for i, r := range a.Respostas {
		responder := c.responder
		if antes[i].Tipo != "pergunta" {
			responder = func(p RegPergunta, r argsResposta) (string, error) {
				return n.decidir(c.e, p, *r.Ok, r.Resposta, false)
			}
		}
		linha, err := responder(antes[i], r)
		if err != nil {
			return parou(err)
		}
		linhas = append(linhas, linha)
	}
	for i, p := range novas {
		if p, err = c.e.reg.CriarPergunta(p); err != nil {
			return parou(err)
		}
		n.conferirPerguntasDe(c.e, 0) // é ela que põe o prazo
		if p, err = c.e.reg.Pergunta(c.m.ID, p.Num); err != nil {
			return parou(err)
		}
		linhas = append(linhas, fmt.Sprintf("%s: %s.%s", p.Codigo(), p.situacaoPrazo(n.horaLimite()), avisos[i]))
	}
	return strings.Join(linhas, "\n"), nil
}

func (c chamador) novasPerguntas(as []argsPergunta) (ps []RegPergunta, avisos []string, err error) {
	for i, a := range as {
		p := RegPergunta{MissaoID: c.m.ID, Texto: strings.TrimSpace(a.Pergunta), Opcoes: a.Opcoes,
			Recomendada: strings.TrimSpace(a.Recomendada), SoDono: a.SoDono}
		textos := append([]string{p.Texto, p.Recomendada}, a.Opcoes...)
		if p.Texto == "" {
			return nil, nil, fmt.Errorf("perguntas[%d] sem texto: preencha pergunta", i)
		}
		if t := len([]rune(strings.Join(textos, ""))); t > maxTextoPergunta {
			return nil, nil, fmt.Errorf("perguntas[%d] com %d letras, somadas as opções: use até %d e deixe o detalhe na conversa", i, t, maxTextoPergunta)
		}
		if strings.TrimSpace(a.Etapa) != "" {
			et, err := c.e.acharEtapa(c.m, a.Etapa)
			if err != nil {
				return nil, nil, err
			}
			p.EtapaID = et.ID
		}
		aviso := ""
		if assunto, palavra := assuntoDoDono(textos...); assunto != "" && !p.SoDono {
			p.SoDono = true
			aviso = fmt.Sprintf(" O compasso marcou so_dono: parece falar de %s (%q).", assunto, palavra)
		}
		ps, avisos = append(ps, p), append(avisos, aviso)
	}
	return ps, avisos, nil
}

// perguntasDe: as perguntas a que as respostas se referem, conferidas.
func (c chamador) perguntasDe(rs []argsResposta) (ps []RegPergunta, err error) {
	for _, r := range rs {
		m := rePergunta.FindStringSubmatch(strings.TrimSpace(r.Codigo))
		if m == nil {
			return nil, fmt.Errorf("código %q: use o da pergunta, como P7", r.Codigo)
		}
		if temTexto := strings.TrimSpace(r.Resposta) != ""; r.Ok == nil && temTexto == r.Segurar {
			return nil, fmt.Errorf("P%s: passe resposta ou segurar, um dos dois", m[1])
		}
		num, _ := strconv.Atoi(m[1])
		p, err := c.e.reg.Pergunta(c.m.ID, num)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("a M%d não tem a pergunta P%d", c.m.Num, num)
		} else if err != nil {
			return nil, err
		}
		if err := conferirOk(p, r); err != nil {
			return nil, err
		}
		if r.Segurar && p.Por == "dono" {
			return nil, fmt.Errorf("%s já foi respondida pelo dono (%s): se ele mudou de ideia, mande a resposta nova", p.Codigo(), umaLinha(p.Resposta, 100))
		}
		ps = append(ps, p)
	}
	return ps, nil
}

// responder grava o que o dono disse e conta ao orquestrador o que muda com isso.
func (c chamador) responder(antes RegPergunta, r argsResposta) (string, error) {
	valia := fmt.Sprintf("%q", umaLinha(antes.Resposta, 200))
	if r.Segurar {
		if _, err := c.e.reg.SegurarPergunta(antes.ID); err != nil {
			return "", err
		}
		s := antes.Codigo() + ": segurada, espera o dono sem prazo."
		if !antes.Aberta() {
			s += " O prazo tinha decidido " + valia + ": pare e ajuste o que já seguiu com isso."
		}
		return s, nil
	}
	p, err := c.e.reg.ResponderPergunta(antes.ID, strings.TrimSpace(r.Resposta), nil)
	switch {
	case err != nil:
		return "", err
	case antes.Aberta():
		return p.Codigo() + ": resposta do dono gravada.", nil
	case strings.EqualFold(p.Resposta, antes.Resposta):
		return p.Codigo() + ": o dono confirmou o que já valia.", nil
	}
	quem := "a resposta anterior dele"
	if antes.Por == "prazo" {
		quem = "decidido pelo prazo"
	}
	return fmt.Sprintf("%s: o dono mudou a decisão. Antes valia %s (%s): ajuste o que já foi feito com isso.", p.Codigo(), valia, quem), nil
}

// situacaoPrazo: quanto falta para a aberta vencer, ou por que não vence.
func (p RegPergunta) situacaoPrazo(agora time.Time) string {
	switch vence, err := time.Parse(time.RFC3339, p.VenceEm); {
	case p.SoDono:
		return "não vence, só o dono decide"
	case p.Segurada:
		return "não vence, o dono pediu para esperar"
	case p.Recomendada == "":
		return "não vence, sem recomendada"
	case err != nil:
		return "sem prazo correndo agora"
	default:
		return fmt.Sprintf("vence em %s, %s", duracao(vence.Sub(agora.Truncate(time.Second))), horaVolta(vence, agora))
	}
}

// ---------- o prazo ----------

// semConferir: buraco entre duas conferências que só o computador dormindo ou o relógio acertado explicam.
const semConferir = time.Minute

// relogioPerguntas: a última conferência das perguntas de um projeto, neste servidor.
type relogioPerguntas struct {
	sync.Mutex
	em    time.Time
	prazo time.Duration // 0 = opção desligada
	erro  string        // o último que foi para o log: um que se repete não o enche
}

// recomeca: a contagem das abertas não vale mais. O servidor subiu, o dono mudou a opção ou o computador dormiu.
func (r *relogioPerguntas) recomeca(prazo time.Duration, agora time.Time) bool {
	sim := prazo != r.prazo || agora.Sub(r.em).Abs() > semConferir
	r.em, r.prazo = agora, prazo
	return sim
}

// novoPrazo: quando a pergunta vence, vista agora; "" = o tempo não corre.
func (p RegPergunta) novoPrazo(corre, recomeca bool, prazo time.Duration, agora time.Time) string {
	if !corre || prazo == 0 {
		return ""
	}
	if p.VenceEm == "" || recomeca {
		return agora.Add(prazo).Format(time.RFC3339)
	}
	return p.VenceEm
}

// conferirPerguntas roda a cada leitura da medida: acerta os prazos e segue com a recomendada nas que venceram.
func (n *Nucleo) conferirPerguntas() {
	for _, e := range n.projetos() {
		n.conferirPerguntasDe(e, 0)
	}
}

// conferirPerguntasDe confere um projeto. doZero: a missão em que a contagem recomeça; 0 = nenhuma.
func (n *Nucleo) conferirPerguntasDe(e *espaco, doZero int64) {
	r := &e.perguntas
	r.Lock()
	defer r.Unlock()
	err := n.acertarPrazos(e, n.horaLimite().Truncate(time.Second), doZero) // tira também o relógio que para com o computador dormindo
	texto := ""
	if err != nil {
		texto = err.Error()
	}
	if texto != "" && texto != r.erro {
		n.evento(e.Caminho, map[string]any{"ev": "pergunta", "acao": "conferir", "erro": texto})
	}
	r.erro = texto
}

// acertarPrazos: com a trava do e.perguntas na mão.
func (n *Nucleo) acertarPrazos(e *espaco, agora time.Time, doZero int64) error {
	ps, err := e.reg.PerguntasComPrazo()
	if err != nil || len(ps) == 0 { // sem nenhuma, nem se lê a configuração
		return err
	}
	prazo := time.Duration(0)
	if c := n.config(); c.PerguntaPrazoLigado {
		prazo = time.Duration(c.PerguntaPrazoS) * time.Second
	}
	recomeca := e.perguntas.recomeca(prazo, agora)
	mudou, venceram := map[int64]bool{}, map[int64]bool{}
	for _, p := range ps {
		corre, ouvindo, err1 := n.orquestradorSegue(e, p.MissaoID)
		novo := p.novoPrazo(corre && !(ouvindo && p.DonoFalouEm != ""), recomeca || p.MissaoID == doZero, prazo, agora)
		vence, _ := time.Parse(time.RFC3339, novo)
		switch {
		case err1 != nil:
		case novo != p.VenceEm:
			err1 = e.reg.GravarPrazo(p.ID, novo)
			mudou[p.MissaoID] = true
		case novo != "" && !vence.After(agora):
			if _, err1 = e.reg.VencerPergunta(p.ID, agora); err1 == nil {
				venceram[p.MissaoID] = true
				n.evento(e.Caminho, map[string]any{"ev": "pergunta", "acao": "venceu", "pergunta": p.Codigo(), "missao": p.MissaoID})
			} else if errors.Is(err1, ErrRegTransicao) { // respondida ou segurada neste instante
				err1 = nil
			}
		}
		err = cmp.Or(err, err1)
	}
	for m := range venceram {
		n.avisar(e, m) // refaz o missao.md também
		delete(mudou, m)
	}
	for m := range mudou {
		n.atualizarMissao(e, m)
	}
	if len(mudou)+len(venceram) > 0 {
		n.publicar(Evento{Tipo: "pergunta", WS: e.ID})
	}
	return err
}

// orquestradorSegue: o da missão está de pé e não parou pelo limite da conta, ou está pausado com o app aberto, e o aviso da
// pergunta que vence o traz de volta. ouvindo = o turno de agora responde ao dono.
func (n *Nucleo) orquestradorSegue(e *espaco, missao int64) (segue, ouvindo bool, err error) {
	as, err := e.reg.Agentes(missao)
	for _, a := range as {
		if a.Papel != "orquestrador" || a.Estado != estadoVivo && !a.Pausado() {
			continue
		}
		v := n.abertura(e, a.ID)
		n.trava.Lock()
		segue, ouvindo = v.lim.situacao == "", v.ouvindo
		if a.Pausado() {
			segue = n.podeChamar(e)
		}
		n.trava.Unlock()
	}
	return segue, ouvindo, err
}

// ---------- o dono na conversa ----------

var reAbertura = regexp.MustCompile(`^Voce e o O[0-9]+ da missao M[0-9]+\.`) // a perguntaInicial do orquestrador

// falaDoDono: o hook traz uma mensagem que o dono mandou ao orquestrador, e não um aviso do compasso ou do Claude Code.
func falaDoDono(a RegAgente, h sinalHook) bool {
	return a.Papel == "orquestrador" && h.Evento == "UserPromptSubmit" && h.Subagente == "" && !automatico(h.Prompt) &&
		!reCompasso.MatchString(h.Prompt) && !reAbertura.MatchString(strings.TrimSpace(h.Prompt))
}

// donoFalou: nada vence enquanto o orquestrador responde a ele, e depois a contagem recomeça. Fora das travas.
func (n *Nucleo) donoFalou(e *espaco, a RegAgente) {
	if err := e.reg.DonoFalou(a.MissaoID, n.horaLimite()); err != nil {
		n.eventoAgente(e, a, "dono_falou", err)
	}
	n.conferirPerguntasDe(e, a.MissaoID)
	n.publicar(Evento{Tipo: "pergunta", WS: e.ID}) // a decidida pelo prazo passa a vista: o aviso dela sai do sino
}

// escrevendo: POST /api/orquestrador/escrevendo. O app avisa, de poucos em poucos segundos, que o dono está digitando no
// terminal do orquestrador ou na caixa da conversa: a contagem recomeça.
func (n *Nucleo) escrevendo(w http.ResponseWriter, r *http.Request) {
	var p struct {
		WS     string `json:"ws"`
		Agente int64  `json:"agente"`
	}
	if !ler(w, r, &p) {
		return
	}
	e, err := n.espacoID(p.WS)
	var a RegAgente
	if err == nil {
		a, err = e.reg.Agente(p.Agente)
	}
	if err == nil && a.Papel != "orquestrador" {
		err = recusado("%s não é orquestrador", a.Codigo())
	}
	if err == nil {
		n.conferirPerguntasDe(e, a.MissaoID)
	}
	responder(w, map[string]any{}, err)
}
