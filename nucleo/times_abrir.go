package main

// Abrir um time numa missão: o time.json dela (a cópia do time, que não muda se ele for editado ou apagado), a task de cada membro
// e a delegação, com o que o time diz, sem a tabela nem o decisor. Quem entra depois só nasce quando o orquestrador o chama: o
// banco não tem ajudante sem task.

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// timeDaMissao é o time.json da pasta da missão.
type timeDaMissao struct {
	TimePronto                   // com as mudanças desta vez
	Pedido     string            `json:"pedido"`
	Tasks      map[string]string `json:"tasks"`            // nome do membro -> código da task; sem ela, ainda não foi chamado
	Falhas     map[string]string `json:"falhas,omitempty"` // por que a última tentativa de abrir um deles não deu; a tela mostra
}

func (e *espaco) arqTime(m RegMissao) string { return filepath.Join(e.dirMissao(m), "time.json") }

// timeDe: o time da missão; nil = não tem.
func (e *espaco) timeDe(m RegMissao) (*timeDaMissao, error) {
	var t timeDaMissao
	err := lerJSON(e.arqTime(m), &t)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("não consegui ler o time desta missão (%s): %w", e.arqTime(m), err)
	}
	if t.Tasks == nil {
		t.Tasks = map[string]string{}
	}
	return &t, nil
}

// posto: um membro e com quem está a parte dele. t.ID 0 = ainda não foi chamado.
type posto struct {
	MembroTime
	t RegTask
	a RegAgente
}

// trabalhando: abrindo, na fila, com a task por entregar ou pausado no meio dela.
func (p posto) trabalhando() bool {
	return p.t.Estado == "delegada" && (p.a.DePe() || p.a.Pausado())
}

// podeChamar: o que o botão da tela oferece. chamarDoTime confere de novo, inclusive o lugar em que ele mexe.
func (p posto) podeChamar() bool { return !p.trabalhando() && !p.a.DePe() && p.t.Estado != "done" }

func (e *espaco) postos(m RegMissao, td *timeDaMissao) (ps []posto, as []RegAgente, err error) {
	ts, err := e.reg.Tasks(m.ID)
	if err != nil {
		return nil, nil, err
	}
	if as, err = e.reg.Agentes(m.ID); err != nil {
		return nil, nil, err
	}
	return postosDe(td, ts, as), as, nil
}

// postosDe é a conta, sem o banco: a árvore já leu as tasks e os agentes.
func postosDe(td *timeDaMissao, ts []RegTask, as []RegAgente) (ps []posto) {
	for _, x := range td.Membros {
		p := posto{MembroTime: x}
		if i := slices.IndexFunc(ts, func(t RegTask) bool { return t.Codigo == td.Tasks[x.Nome] }); i >= 0 {
			p.t, p.a = ts[i], ajudanteAtual(as, ts[i].ID)
		}
		ps = append(ps, p)
	}
	return ps
}

// conferirMembros: tudo o que impediria um deles de abrir, visto antes de nascer qualquer coisa. Devolve os MCPs de cada um, com o
// nome certo, e de onde vem o agente de quem tem um. contas: as da missão, em que eles abrem.
func (n *Nucleo) conferirMembros(c chamador, contas contasDaMissao, ms []MembroTime) (mcps map[string][]string, agentes []string, err error) {
	maquina, err := n.maquina(c.e, contas.Claude)
	if err != nil {
		return nil, nil, err
	}
	mcps = map[string][]string{}
	noCodex := map[[2]string]bool{} // cada pergunta abre o programa dele
	for _, x := range ms {
		naoAbre := func(err error) error {
			return erroDoMembro{x.Nome, err}
		}
		partes, err := n.moldeAberto(c.e.dir, x.CLI)
		if err != nil {
			return nil, nil, naoAbre(err)
		}
		if campo, msg := conferirMaquina(x.escolha(), maquina); campo != "" {
			return nil, nil, naoAbre(errado("%s: %s", campo, msg))
		}
		if ehClaude(partes[0]) {
			if err := n.contaPronta(usoClaude, contas.Claude, ""); err != nil {
				return nil, nil, naoAbre(err)
			}
		}
		if com := [2]string{x.Modelo, x.Effort}; ehCodex(partes[0]) && !noCodex[com] {
			if _, err := n.codexServe(c.e, c.a.Terminal, contas.conta(usoCodex), c.e.Caminho, x.Modelo, x.Effort); err != nil {
				return nil, nil, naoAbre(err)
			}
			noCodex[com] = true
		}
		if mcps[x.Nome], err = n.pedirMCPs(c.e, contas.Claude, c.e.Caminho, x.MCPs); err != nil {
			return nil, nil, naoAbre(err)
		}
		if x.Agente == "" {
			continue
		}
		if !ehClaude(partes[0]) {
			return nil, nil, naoAbre(errado("agente: o clis.json não abre o claude em %q, e o agente é só dele", x.CLI))
		}
		a, err := n.conferirAgente(contas.Claude, c.e.Caminho, x.Agente, x.Skills, mcps[x.Nome])
		if err != nil {
			return nil, nil, naoAbre(err)
		}
		agentes = append(agentes, fmt.Sprintf("%s usa o agente %q, %s (%s).", x.Nome, x.Agente, a.origem, a.arquivo))
	}
	return mcps, agentes, nil
}

// tirarMembros: os membros menos os que não vêm desta vez.
func tirarMembros(ms []MembroTime, sem []string) ([]MembroTime, error) {
	ficam := slices.Clone(ms)
	for _, nome := range sem {
		if acharMembro(ms, nome) < 0 {
			return nil, fmt.Errorf("sem: o time não tem %q. Tem: %s", curto(nome), nomesDosMembros(ms))
		}
		ficam = slices.DeleteFunc(ficam, func(m MembroTime) bool { return chaveNome(m.Nome) == chaveNome(nome) })
	}
	if !slices.ContainsFunc(ficam, func(m MembroTime) bool { return !m.Depois }) {
		return nil, errors.New("sem: não sobrou ninguém que entre já")
	}
	return ficam, nil
}

// abrirTime é o c-team(time, pedido). O que impede de abrir é visto antes; depois disso, um membro que não abre não derruba os outros.
func (n *Nucleo) abrirTime(c chamador, a argsTime) (string, error) {
	itens, err := n.timesDe(c.e.Caminho)
	if err != nil {
		return "", err
	}
	it := acharTime(itens, chaveNome(a.Time))
	switch {
	case it == nil:
		return "", fmt.Errorf("não há time %q neste projeto. Veja os que há com c-team()", curto(a.Time))
	case it.Erro != "":
		return "", fmt.Errorf("o time %q não pode ser usado: %s", curto(a.Time), it.Erro)
	}
	membros, err := tirarMembros(it.Membros, a.Sem)
	if err != nil {
		return "", err
	}
	c.e.times.Lock()
	defer c.e.times.Unlock()
	if err := c.e.timeLivre(c.m); err != nil {
		return "", err
	}
	contas, err := n.contasDoOrq(c.e, c.a)
	if err != nil {
		return "", err
	}
	mcps, agentes, err := n.conferirMembros(c, contas, membros)
	if err != nil {
		return "", err
	}
	td := &timeDaMissao{TimePronto: it.TimePronto, Pedido: strings.TrimSpace(a.Pedido), Tasks: map[string]string{}}
	td.Membros = membros
	notas, err := n.abrirMembros(c, td, mcps)
	if err != nil {
		return "", err
	}
	return n.respostaDoTime(c, td, fmt.Sprintf("Time %q aberto nesta missão.\n", td.Nome), append(agentes, notas...))
}

// abrirMembros grava o time da missão e abre quem entra já, na ordem dele. Com a c.e.times na mão e tudo já conferido.
func (n *Nucleo) abrirMembros(c chamador, td *timeDaMissao, mcps map[string][]string) (notas []string, err error) {
	b, err := json.MarshalIndent(td, "", "  ")
	if err != nil {
		return nil, err
	}
	c.e.abrindoTime.Store(c.m.ID, true) // antes do arquivo: a árvore não pode ver quem ainda não abriu e dar por falho
	defer c.e.abrindoTime.Delete(c.m.ID)
	if err := gravarGuardando(c.e.arqTime(c.m), string(b)); err != nil { // o do time anterior fica como time-1.json
		return nil, err
	}
	for _, x := range td.Membros {
		if !x.Depois {
			notas = append(notas, n.abrirMembro(c, td, x, mcps[x.Nome], "")...)
		}
	}
	return notas, nil
}

// timeLivre: a missão tem um time por vez. É também o que impede o mesmo pedido, repetido, de abrir em dobro.
func (e *espaco) timeLivre(m RegMissao) error {
	td, err := e.timeDe(m)
	if td == nil || err != nil {
		return err
	}
	ps, _, err := e.postos(m, td)
	if err != nil {
		return err
	}
	var quem []string
	for _, p := range ps {
		if p.trabalhando() {
			quem = append(quem, p.Nome+" ("+p.a.Codigo()+")")
		}
	}
	if len(quem) == 0 {
		return nil
	}
	return fmt.Errorf(aindaNao+"o time %q já está aberto nesta missão, com %s por entregar. Nada foi aberto de novo. Outro time só quando todos entregarem; a situação: c-team()",
		td.Nome, strings.Join(quem, ", "))
}

// recusaDeChamar: a mesma recusa, dita ao orquestrador (com a ferramenta a usar) e ao dono, que lê na tela.
type recusaDeChamar struct{ orq, dono string }

func (r recusaDeChamar) Error() string { return r.orq }

// chamarMembro é o c-team(chamar): quem entra depois, quem não abriu, ou quem precisa refazer a parte dele.
func (n *Nucleo) chamarMembro(c chamador, nome, recado string) (string, error) {
	td, notas, err := n.chamarDoTime(c, nome, recado)
	if err != nil {
		return "", err
	}
	return n.respostaDoTime(c, td, "", notas)
}

// chamarDoTime é o caminho único de chamar um membro, do orquestrador e do botão do dono: a trava faz o segundo pedido ver o primeiro.
func (n *Nucleo) chamarDoTime(c chamador, nome, recado string) (*timeDaMissao, []string, error) {
	c.e.times.Lock()
	defer c.e.times.Unlock()
	td, err := c.e.timeDe(c.m)
	if err != nil {
		return nil, nil, err
	}
	if td == nil {
		return nil, nil, recusaDeChamar{"esta missão não tem time aberto: abra um com c-team(time, pedido)", "Esta missão não tem time aberto."}
	}
	ps, _, err := c.e.postos(c.m, td)
	if err != nil {
		return nil, nil, err
	}
	i := acharMembro(td.Membros, nome)
	if i < 0 {
		return nil, nil, fmt.Errorf("o time desta missão não tem %q. Tem: %s", curto(nome), nomesDosMembros(td.Membros))
	}
	eu := ps[i]
	switch {
	case eu.trabalhando():
		return nil, nil, recusaDeChamar{fmt.Sprintf("%s já foi chamado e está com o %s: não abra outro. A situação: c-team()", eu.Nome, eu.a.Codigo()),
			fmt.Sprintf("%s já foi chamado e está com o %s.", eu.Nome, eu.a.Codigo())}
	case eu.a.DePe():
		return nil, nil, recusaDeChamar{fmt.Sprintf("%s já entregou, e o %s segue aberto: feche com c-close(id: %q) antes de chamar de novo", eu.Nome, eu.a.Codigo(), eu.t.Codigo),
			fmt.Sprintf("%s já entregou, e o %s segue aberto. Feche o terminal dele antes de chamar de novo.", eu.Nome, eu.a.Codigo())}
	case eu.t.Estado == "done" && recado == "":
		return nil, nil, recusaDeChamar{fmt.Sprintf("%s já entregou. Para ele refazer, chame com recado, dizendo o que faltou", eu.Nome),
			fmt.Sprintf("%s já entregou. Para ele refazer, peça ao orquestrador, dizendo o que faltou.", eu.Nome)}
	}
	for _, p := range ps {
		if lugar := eu.cruza(p.MembroTime); lugar != "" && p.trabalhando() {
			return nil, nil, recusaDeChamar{fmt.Sprintf(aindaNao+"%s mexe em %s, onde %s (%s) ainda trabalha. Chame quando ele entregar", eu.Nome, lugar, p.Nome, p.a.Codigo()),
				fmt.Sprintf("%s mexe em %s, onde %s (%s) ainda trabalha. Chame quando %s entregar.", eu.Nome, lugar, p.Nome, p.a.Codigo(), p.Nome)}
		}
	}
	contas, err := n.contasDoOrq(c.e, c.a)
	if err != nil {
		return nil, nil, err
	}
	mcps, notas, err := n.conferirMembros(c, contas, []MembroTime{eu.MembroTime})
	if err != nil {
		return nil, nil, err
	}
	c.e.abrindoTime.Store(c.m.ID, true)
	defer c.e.abrindoTime.Delete(c.m.ID)
	return td, append(notas, n.abrirMembro(c, td, eu.MembroTime, mcps[eu.Nome], recado)...), nil
}

// abrirMembro cria a task dele, se ainda não tem, e a delega. O que houver a contar volta em notas, inclusive o erro: a parte dos
// outros segue.
func (n *Nucleo) abrirMembro(c chamador, td *timeDaMissao, x MembroTime, mcps []string, recado string) (notas []string) {
	texto, fim, err := n.delegarMembro(c, td, x, mcps, recado)
	_, falhava := td.Falhas[x.Nome]
	delete(td.Falhas, x.Nome)
	if err != nil {
		motivo := n.porqueNaoAbriu(c, x.Nome, err)
		if td.Falhas == nil {
			td.Falhas = map[string]string{}
		}
		td.Falhas[x.Nome] = motivo
		notas = []string{fmt.Sprintf("%s não abriu: %s. Resolvido isso: c-team(chamar: %q).", x.Nome, motivo, x.Nome)}
	}
	if err != nil || falhava {
		if falha := gravarJSON(c.e.arqTime(c.m), td); falha != nil {
			notas = append(notas, "Não consegui anotar no time desta missão: "+n.porqueNaoAbriu(c, x.Nome, falha)+".")
		}
		n.atualizarMissao(c.e, c.m.ID)
		n.publicar(Evento{Tipo: "missao", WS: c.e.ID}) // a tela relê: nada mais avisa que ele não abriu
	}
	if err != nil {
		return notas
	}
	aviso, err := c.e.avisoArquivos(c.m, texto)
	if err != nil { // ele já abriu: o erro aparece, sem desfazer
		aviso = "Não consegui conferir se outra missão mexe nos mesmos arquivos: " + err.Error()
	}
	return append(notas, strings.TrimSpace(fim), aviso)
}

// porqueNaoAbriu: a recusa como ela é; a do disco, que o sistema escreve em inglês, em palavras de gente, e o detalhe só no log.
func (n *Nucleo) porqueNaoAbriu(c chamador, membro string, err error) string {
	var caminho *fs.PathError
	var troca *os.LinkError
	arquivo := ""
	switch {
	case errors.As(err, &caminho):
		arquivo = caminho.Path
	case errors.As(err, &troca):
		arquivo = troca.New
	default:
		return strings.TrimRight(textoRecusa(err), ".")
	}
	n.evento(c.e.Caminho, map[string]any{"ev": "time", "acao": "erro_de_disco", "membro": membro, "erro": err.Error()})
	return fmt.Sprintf("o Windows não deixou ler ou gravar %s. Veja se há espaço no disco e se outro programa (antivírus, sincronização) não está segurando a pasta do projeto, e tente de novo", arquivo)
}

func (n *Nucleo) delegarMembro(c chamador, td *timeDaMissao, x MembroTime, mcps []string, recado string) (texto, fim string, err error) {
	var t RegTask
	if codigo := td.Tasks[x.Nome]; codigo != "" {
		t, err = c.task(codigo)
	} else if t, err = c.e.reg.CriarTask(c.m.ID, c.a.ID, x.Nome); err == nil { // só o nome: é ele que a tela mostra
		td.Tasks[x.Nome] = t.Codigo
		err = gravarJSON(c.e.arqTime(c.m), td)
	}
	if err != nil {
		return "", "", err
	}
	et, err := c.e.etapaDaTask(c.m, t, "")
	if err != nil {
		return "", "", err
	}
	entregas, err := c.e.entregasDoTime(c.m, td)
	if err != nil {
		return "", "", err
	}
	texto = textoDoMembro(*td, x, t.Codigo, c.e.Caminho, entregas, recado)
	r := Resolvido{Escolha: x.escolha(), De: map[string]string{"cli": "time", "modelo": "time", "effort": "time"}, Avisos: []string{}, Time: td.Nome, Membro: x.Nome}
	// sem a marca do teto: quem escolheu a IA dele foi o dono, e com o Claude no teto ele espera
	_, fim, err = n.abrirEscolhido(c, delegacao{t: t, et: et, texto: texto, r: r, mcps: mcps})
	return texto, fim, err
}

// entregasDoTime: a última de cada um, com o caminho, para quem entra depois.
func (e *espaco) entregasDoTime(m RegMissao, td *timeDaMissao) (linhas []string, err error) {
	ps, _, err := e.postos(m, td)
	for _, p := range ps {
		if p.t.ID == 0 || err != nil {
			continue
		}
		var es []RegEntrega
		if es, err = e.reg.Entregas(p.t.ID); len(es) > 0 {
			linhas = append(linhas, fmt.Sprintf("%s (%s): `%s`", p.Nome, estadoTask[es[len(es)-1].Estado],
				filepath.Join(e.dirTask(m, p.t), fmt.Sprintf("entrega-%d.md", es[len(es)-1].N))))
		}
	}
	return linhas, err
}

// ---------- o que o compasso escreve ----------

// Os textos fixos da task de um membro (mensagens_lista.go).
const (
	membroSoLe  = "nada, só leitura: não crie nem mude arquivo do projeto."
	membroPrazo = "- cada afirmação da entrega traz a prova: o arquivo e a linha, o comando ou a página que você olhou\n" +
		"- o que não deu para conferir está dito em nao_conferi, com o motivo\n"
)

// citado põe o texto de alguém como citação: um título dentro dele não vira seção da task.
func citado(s string) string {
	return "> " + strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(s), "\r", ""), "\n", "\n> ") + "\n"
}

// textoDoMembro é o task.md dele. Não lê nem grava nada.
func textoDoMembro(td timeDaMissao, x MembroTime, codigo, projeto string, entregas []string, recado string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Task %s — %s, do time %s\n\n## Objetivo\n%s\n\n## Contexto\nO pedido do dono, inteiro. A sua parte dele é só o Objetivo acima:\n%s", codigo, x.Nome, td.Nome, x.Faz, citado(td.Pedido))
	b.WriteString("\nQuem mais é do time. Não faça a parte deles:\n")
	for _, o := range td.Membros {
		if o.Nome == x.Nome {
			continue
		}
		quando := ""
		if o.Depois {
			quando = " (entra depois)"
		}
		fmt.Fprintf(&b, "- %s%s: %s\n", o.Nome, quando, o.Faz)
	}
	if len(entregas) > 0 {
		b.WriteString("\nEntregas anteriores, leia antes de começar:\n- " + strings.Join(entregas, "\n- ") + "\n")
	}
	if recado != "" {
		b.WriteString("\nRecado do orquestrador:\n" + citado(recado))
	}
	b.WriteString("\n## Onde mexer\n")
	if len(x.Muda) == 0 {
		b.WriteString(membroSoLe + "\n")
	} else {
		for _, p := range x.Muda {
			fmt.Fprintf(&b, "- `%s`\n", filepath.Join(projeto, p))
		}
		b.WriteString("\nNão mude nada fora daí: o resto é de outro membro, ou não é desta task.\n")
	}
	b.WriteString("\n## Critérios de pronto\n" + membroPrazo)
	return b.String()
}
