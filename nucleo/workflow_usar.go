package main

// Usar um workflow: ele vira uma frente, e cada passo, uma etapa com a cópia dele. O servidor garante só a ordem, as
// pausas e a prova; quem escreve a task, escolhe e confere é o orquestrador. As propostas estão em workflow_proposta.go.

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

// aindaNao começa a recusa que é caminho normal: esperar o dono ou a vez do passo. Para o agente segue sendo erro (não foi
// feito); a conversa não a mostra como falha (conversa.go).
const aindaNao = "Ainda não: "

// passoEmUso é o etapa.passo: a cópia do passo, que não muda se o arquivo mudar.
type passoEmUso struct {
	PassoWorkflow
	Grupo     int                `json:"grupo"`                // os que andam juntos têm o mesmo; guardado, porque o c-plan pode tirar o primeiro deles
	Final     string             `json:"final"`                // a entrega do workflow inteiro
	DoProjeto bool               `json:"do_projeto,omitempty"` // veio com a pasta do projeto: quem lê fica sabendo
	Respostas []respostaWorkflow `json:"respostas,omitempty"`
}

type respostaWorkflow struct {
	Pergunta string `json:"pergunta"`
	Resposta string `json:"resposta"`
	Padrao   bool   `json:"padrao,omitempty"` // ninguém respondeu: vale o padrão do workflow
}

// passo da etapa; zero numa etapa comum. Só o servidor grava a coluna, e o banco confere que é JSON.
func (e RegEtapa) passo() (p passoEmUso) {
	if e.Passo != "" {
		_ = json.Unmarshal([]byte(e.Passo), &p)
	}
	return p
}

// pausada: a etapa fechada tem a pergunta da pausa esperando o dono. Sem pergunta não há o que esperar.
func (e RegEtapa) pausada(ps []RegPergunta) bool {
	p, espera := e.pausa(ps)
	return espera && p.ID != 0 && p.Aberta() && e.Estado != "aberta"
}

// pausa: a última da etapa e se ela ainda segura quem vem depois. Só o sim do dono solta.
func (e RegEtapa) pausa(ps []RegPergunta) (p RegPergunta, espera bool) {
	if e.passo().Pausa == "" {
		return p, false
	}
	for _, x := range ps {
		if x.Tipo == "pausa" && x.EtapaID == e.ID {
			p = x
		}
	}
	return p, p.Ok == nil || !*p.Ok
}

// ---------- c-plan ----------

// planoDoWorkflow troca as etapas do pedido pelos passos do workflow; sem workflow no pedido, não faz nada.
func (n *Nucleo) planoDoWorkflow(c chamador, a argsPlano, p *RegPlano) error {
	nome := strings.TrimSpace(a.Workflow)
	switch {
	case nome == "" && len(a.Respostas) > 0:
		return errors.New("respostas são às perguntas de um workflow: passe também workflow")
	case nome == "":
		return nil
	case strings.TrimSpace(a.Frente) != "" || len(a.Etapas) > 0:
		return errors.New("workflow cria uma frente nova, com as etapas dele: tire frente e etapas. Para mudar só este uso, crie e depois chame c-plan(frente, etapas)")
	}
	m, err := n.maquina(c.e, claudeDe(c.a))
	if err != nil {
		return err
	}
	it, err := n.acharWorkflow(c.e.Caminho, nome, m.Skill)
	if err != nil {
		return err
	}
	if len(it.Problemas.Erros) > 0 {
		return fmt.Errorf("o workflow %q tem erro e não pode ser usado:\n%w", it.Nome, erroWorkflow(it.Problemas.Erros))
	}
	rs, err := responderWorkflow(it.Workflow, a.Respostas)
	if err != nil {
		return err
	}
	p.Nome, p.Workflow = cmp.Or(p.Nome, it.Workflow.Nome), it.Workflow.Nome
	p.Etapas, err = etapasDoWorkflow(it, rs)
	return err
}

// responderWorkflow casa as respostas com as perguntas, na ordem. A que falta leva o padrão; sem padrão, o erro diz quais.
func responderWorkflow(w Workflow, respostas []string) (rs []respostaWorkflow, err error) {
	if len(respostas) > len(w.Perguntas) {
		return nil, fmt.Errorf("vieram %d respostas, e o workflow tem %d pergunta(s): mande uma para cada, na ordem", len(respostas), len(w.Perguntas))
	}
	var faltam []string
	for i, q := range w.Perguntas {
		r := respostaWorkflow{Pergunta: q.Pergunta}
		if i < len(respostas) {
			r.Resposta = strings.TrimSpace(respostas[i])
		}
		if t := len([]rune(r.Resposta)); t > maxTextoPergunta {
			return nil, fmt.Errorf("a resposta %d tem %d letras: use até %d e ponha o detalhe no plano", i+1, t, maxTextoPergunta)
		}
		if r.Resposta == "" {
			r.Resposta, r.Padrao = q.Padrao, true
		}
		if r.Resposta == "" {
			faltam = append(faltam, fmt.Sprintf("%d. %s", i+1, q.Pergunta))
		}
		rs = append(rs, r)
	}
	if len(faltam) > 0 {
		return nil, fmt.Errorf(aindaNao+"falta resposta, e estas perguntas não têm padrão. Pergunte ao dono, todas de uma vez, e chame de novo com respostas na ordem:\n%s", strings.Join(faltam, "\n"))
	}
	return rs, nil
}

func etapasDoWorkflow(it ItemWorkflow, rs []respostaWorkflow) (es []RegEtapaPlano, err error) {
	w, grupo := it.Workflow, 0
	for _, s := range w.Passos {
		if !s.Junto {
			grupo++
		}
		b, err := json.Marshal(passoEmUso{PassoWorkflow: s, Grupo: grupo, Final: w.Entrega, Respostas: rs, DoProjeto: it.Origem == origemProjeto})
		if err != nil {
			return nil, err
		}
		es = append(es, RegEtapaPlano{Nome: s.Nome, Pronto: strings.Join(s.Pronto, "; "), Passo: string(b)})
	}
	return es, nil
}

// mantemPausas: o c-plan pode incluir etapa e tirar passo, mas não some com uma pausa nem põe um passo na frente dela.
func (q quadro) mantemPausas(f RegFrente, novas []RegEtapaPlano) error {
	if f.Workflow == "" || len(novas) == 0 {
		return nil
	}
	passos := slices.Clone(f.Etapas)
	slices.SortFunc(passos, func(a, b RegEtapa) int { return cmp.Compare(a.Num, b.Num) }) // a ordem do workflow
	ultimo, antes := -1, RegEtapa{}
	for _, et := range passos {
		if et.Passo == "" {
			continue
		}
		_, segura := et.pausa(q.Perguntas)
		i := slices.IndexFunc(novas, func(x RegEtapaPlano) bool { return strings.EqualFold(x.Nome, et.Nome) })
		switch {
		case i < 0 && segura:
			return fmt.Errorf("%s %s tem uma pausa e não sai pelo plano: deixe-a na lista com o mesmo nome e, se não se aplica, cancele na vez dela com c-step. A pausa abre do mesmo jeito", et.Codigo(), et.Nome)
		case i < 0 || et.Estado == "cancelada" && !segura:
			continue
		case i < ultimo:
			return fmt.Errorf("%s vem depois de %s no workflow: mantenha os passos nessa ordem (etapa nova pode entrar no meio)", et.Codigo(), antes.Codigo())
		}
		ultimo, antes = i, et
	}
	return nil
}

// ---------- a ordem ----------

func (q quadro) daEtapa(et RegEtapa) RegFrente {
	i := slices.IndexFunc(q.Frentes, func(f RegFrente) bool { return f.ID == et.FrenteID })
	if i < 0 {
		return RegFrente{}
	}
	return q.Frentes[i]
}

func juntos(a, b passoEmUso) bool { return a.Grupo != 0 && a.Grupo == b.Grupo }

// espera: por que a etapa de um workflow ainda não pode andar; "" = pode.
func (q quadro) espera(f RegFrente, et RegEtapa) string {
	if f.Workflow == "" {
		return ""
	}
	for _, x := range f.Etapas {
		if x.ID == et.ID {
			break
		}
		if juntos(x.passo(), et.passo()) {
			continue
		}
		if x.Estado == "aberta" {
			s, _ := situacaoEtapa(x, q.Perguntas)
			return fmt.Sprintf("%s espera %s %s, que vem antes no workflow e ainda não fechou (%s)", et.Codigo(), x.Codigo(), x.Nome, s)
		}
		if p, segura := x.pausa(q.Perguntas); segura {
			return fmt.Sprintf("%s espera o ok do dono na %s: %q. Mostre a pergunta na conversa e encerre o turno", et.Codigo(), p.Codigo(), p.Texto)
		}
	}
	return ""
}

// liberadas: as etapas abertas que já podem andar.
func (q quadro) liberadas(f RegFrente) string {
	var s []string
	for _, et := range f.Etapas {
		if et.Estado == "aberta" && q.espera(f, et) == "" {
			s = append(s, et.Codigo()+" "+et.Nome)
		}
	}
	return strings.Join(s, "; ")
}

// ---------- c-step ----------

// conferirPasso: a ordem e a prova de uma etapa de workflow que vai fechar.
func (q quadro) conferirPasso(et RegEtapa, estado, nota string) error {
	f := q.daEtapa(et)
	if f.Workflow == "" || estado == "aberta" || et.Estado != "aberta" {
		return nil
	}
	if s := q.espera(f, et); s != "" {
		return errors.New(aindaNao + s)
	}
	if et.Passo == "" { // incluída pelo c-plan: só a ordem
		return nil
	}
	p := et.passo()
	if p.Pausa != "" { // a pergunta ao dono fala do que o grupo todo fez
		for _, x := range f.Etapas {
			if x.ID != et.ID && x.Estado == "aberta" && juntos(x.passo(), p) {
				return fmt.Errorf(aindaNao+"%s para e espera o dono por todos os que andam juntos: feche antes %s %s", et.Codigo(), x.Codigo(), x.Nome)
			}
		}
	}
	switch {
	case estado == "cancelada" && nota == "":
		return fmt.Errorf("%s é passo de workflow: diga em nota por que ele não se aplica", et.Codigo())
	case nota == "":
		return fmt.Errorf("%s é passo de workflow: diga em nota o que você conferiu. Pronto quando: %s", et.Codigo(), et.Pronto)
	case estado == "cancelada":
		return nil
	case p.Quem != "orquestrador" && len(et.Tasks) == 0:
		return fmt.Errorf("%s é de um ajudante e não tem task: delegue com c-delegate(etapa: %q) ou, se não se aplica, cancele com o motivo", et.Codigo(), et.Codigo())
	}
	if faltas := faltaNaEtapa(et, false); len(faltas) > 0 {
		return fmt.Errorf("%s ainda não pode ser feita: %s. Num workflow, a nota não substitui a entrega", et.Codigo(), strings.Join(faltas, "; "))
	}
	return nil
}

// oQueVem conta, depois do c-step, a pausa que abriu ou o que já pode andar.
func (q quadro) oQueVem(f RegFrente, et RegEtapa) string {
	if p, segura := et.pausa(q.Perguntas); segura && et.Estado != "aberta" {
		return fmt.Sprintf(" Pausa %s aberta: mostre a pergunta ao dono e encerre o turno: %q. %s", p.Codigo(), p.Texto, comoResponder(p))
	}
	if l := q.liberadas(f); l != "" {
		return " Pode andar agora: " + l + "."
	}
	return ""
}

// comoResponder: a chamada que grava o que o dono disser.
func comoResponder(p RegPergunta) string {
	return fmt.Sprintf(`Com a resposta dele: c-ask(respostas: [{codigo: %q, ok: true ou false, resposta: "o que ele disse"}]).`, p.Codigo())
}

// ---------- c-delegate ----------

// passoDaTask: o passo do workflow que a task vai fazer, o texto dele para o fim do task.md e o lembrete de pausa aberta a
// quem delega fora de etapa. O erro é a ordem. Fora de workflow, tudo vazio.
func (c chamador) passoDaTask(t RegTask, et RegEtapa) (p PassoWorkflow, anexo, lembrete string, err error) {
	q, err := c.e.quadro(c.m)
	if err != nil {
		return p, "", "", err
	}
	if et.ID == 0 {
		for _, x := range q.Perguntas {
			if x.Tipo == "pausa" && x.Aberta() {
				lembrete += fmt.Sprintf(pausaEsperando, x.Codigo(), umaLinha(x.Texto, 200))
			}
		}
		return p, "", lembrete, nil
	}
	f := q.daEtapa(et)
	if s := q.espera(f, et); s != "" {
		return p, "", "", errors.New(aindaNao + s)
	}
	if et.Passo == "" {
		return p, "", "", nil
	}
	return et.passo().PassoWorkflow, c.textoDoPasso(f, et, t), "", nil
}

// deOnde segue o nome do workflow onde o agente lê o texto dele.
func (p passoEmUso) deOnde() string {
	if p.DoProjeto {
		return ", que veio com a pasta do projeto"
	}
	return ""
}

// O que o compasso escreve sobre o workflow a quem delega e a quem faz o passo.
const (
	pausaEsperando = "\nA pausa %s espera o dono (%s). Esta task foi sem etapa: se é daquele trabalho, ela tinha de esperar também."
	tituloDoPasso  = "\n\n## Passo do workflow: %s %s\nPosto pelo compasso, como está no workflow %q%s. Vale junto com o que está acima.\n"
)

// textoDoPasso vai no fim do task.md: o passo como está no workflow, e onde ler o que já foi entregue.
func (c chamador) textoDoPasso(f RegFrente, et RegEtapa, t RegTask) string {
	p := et.passo()
	var b strings.Builder
	fmt.Fprintf(&b, tituloDoPasso, et.Codigo(), et.Nome, f.Workflow, p.deOnde())
	campo := func(nome, texto string) {
		if texto != "" {
			if texto[0] != '\n' { // lista começa na linha de baixo
				texto = " " + texto
			}
			fmt.Fprintf(&b, "\n**%s:**%s\n", nome, texto)
		}
	}
	campo("Faz", p.Faz)
	campo("Um ajudante para cada", p.ParaCada)
	campo("Entrega", p.Entrega)
	campo("Pronto quando", "\n- "+strings.Join(p.Pronto, "\n- "))
	campo("Skills", strings.Join(p.Skills, ", "))
	if len(p.Respostas) > 0 {
		campo("Perguntas do workflow", linhasRespostas(p.Respostas))
	}
	campo("Etapa reaberta", et.Nota)
	entregas := ""
	for _, x := range f.Etapas {
		for _, y := range x.Tasks {
			if y.ID == t.ID || y.Entrega == nil || refeita(y, x.Tasks) {
				continue
			}
			entregas += fmt.Sprintf("\n- %s %s (%s): %s", x.Codigo(), x.Nome, estadoTask[y.Estado],
				filepath.Join(c.e.dirTask(c.m, y.RegTask), fmt.Sprintf("entrega-%d.md", y.Entrega.N)))
		}
		if x.ID == et.ID {
			break
		}
	}
	campo("Entregas anteriores", entregas)
	return b.String()
}

func linhasRespostas(rs []respostaWorkflow) (s string) {
	for _, r := range rs {
		s += "\n- " + r.Pergunta + " " + r.Resposta
		if r.Padrao {
			s += " (padrão do workflow; o dono não disse)"
		}
	}
	return s
}

// ---------- o que o orquestrador lê (c-plan e c-status(frente)) ----------

// cabecaWorkflow: de onde a frente saiu, o que o dono recebe no fim e as respostas.
func (f RegFrente) cabecaWorkflow() string {
	i := slices.IndexFunc(f.Etapas, func(et RegEtapa) bool { return et.Passo != "" })
	if f.Workflow == "" || i < 0 {
		return ""
	}
	p := f.Etapas[i].passo()
	s := fmt.Sprintf("workflow: %s%s\nno fim, o dono recebe: %s\n", f.Workflow, p.deOnde(), p.Final)
	if len(p.Respostas) > 0 {
		s += "perguntas:" + linhasRespostas(p.Respostas) + "\n"
	}
	return s
}

func (e RegEtapa) linhasDoPasso() string {
	if e.Passo == "" {
		return ""
	}
	p := e.passo()
	quem := cmp.Or(p.Quem, "ajudante")
	if p.Modelo+p.Effort != "" {
		quem += " " + strings.Trim(p.Modelo+"/"+p.Effort, "/")
	}
	if p.Junto {
		quem += ", junto com o passo anterior"
	}
	s := "  - quem: " + quem + "\n"
	for _, c := range [][2]string{{"faz", p.Faz}, {"um ajudante para cada", p.ParaCada}, {"entrega", p.Entrega}, {"skills", strings.Join(p.Skills, ", ")}, {"pausa depois", p.Pausa}} {
		if c[1] != "" {
			s += "  - " + c[0] + ": " + umaLinha(c[1], maxFaz) + "\n"
		}
	}
	return s
}

// comoComecar fecha a resposta do c-plan(workflow); "" sem workflow.
func (f RegFrente) comoComecar(workflow string) string {
	if workflow == "" {
		return ""
	}
	return "Pode andar agora: " + quadro{}.liberadas(f) + ". No c-delegate, passe etapa: o compasso junta o passo ao fim do task.md. " +
		"Ao fechar cada uma com c-step, diga em nota o que conferiu.\n"
}
