package main

// O c-team, com que o orquestrador lista, abre, chama e propõe times, e o que ele lê sobre o time da missão na abertura e no c-status.

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"
)

// alvoTime: o alvo da pergunta de tipo workflow (o banco só conhece os três tipos) que é a proposta de um time:
//
//	time|<chave>|<versão que ele leu>|<versão do time que ela muda, ou vazio>|<quem propôs: O2>
const alvoTime = "time|"

type argsTime struct {
	Time   string         `json:"time,omitempty" jsonschema:"o nome; sem pedido, só o mostra"`
	Pedido string         `json:"pedido,omitempty" jsonschema:"o do dono, inteiro: abre o time aqui"`
	Sem    []string       `json:"sem,omitempty" jsonschema:"quem não vem desta vez"`
	Chamar string         `json:"chamar,omitempty" jsonschema:"o membro que entra agora: entra depois, não abriu ou refaz"`
	Recado string         `json:"recado,omitempty" jsonschema:"ao chamado"`
	Propor map[string]any `json:"propor,omitempty" jsonschema:"o time inteiro; {} mostra o formato"`
}

// timeFerramenta é o c-team.
func (n *Nucleo) timeFerramenta(c chamador, a argsTime) (string, error) {
	nome, pedido, chamar, recado := strings.TrimSpace(a.Time), strings.TrimSpace(a.Pedido), strings.TrimSpace(a.Chamar), strings.TrimSpace(a.Recado)
	quantos := 0
	for _, veio := range []bool{nome != "", chamar != "", a.Propor != nil} {
		if veio {
			quantos++
		}
	}
	switch {
	case quantos > 1:
		return "", errors.New("passe time, chamar ou propor, um só")
	case nome == "" && (pedido != "" || len(a.Sem) > 0):
		return "", errors.New("pedido e sem vão com time: diga qual")
	case chamar == "" && recado != "":
		return "", errors.New("recado vai com chamar: diga o membro")
	case a.Propor != nil && len(a.Propor) == 0:
		return formatoDoTime, nil
	case a.Propor != nil:
		return n.proporTime(c, a.Propor)
	case chamar != "":
		return n.chamarMembro(c, chamar, recado)
	case nome != "" && pedido == "":
		return n.lerTimePara(c, nome)
	case nome != "":
		return n.abrirTime(c, a)
	}
	return n.listarTimes(c)
}

func (n *Nucleo) listarTimes(c chamador) (string, error) {
	itens, falha := n.timesDe(c.e.Caminho)
	props, falhaProps := n.timesDe(c.e.Caminho, "propostas")
	var b strings.Builder
	for _, it := range itens {
		b.WriteString(it.linha() + "\n")
	}
	for _, p := range props {
		fmt.Fprintf(&b, "- proposta, à espera do dono: %s\n", umaLinha(p.Nome, maxTitulo))
	}
	if b.Len() == 0 {
		b.WriteString("Nenhum time salvo. Para criar, c-team(propor); só vale com o ok do dono.\n")
	}
	if err := errors.Join(falha, falhaProps); err != nil {
		b.WriteString("Atenção: " + err.Error() + "\n")
	}
	b.WriteString(n.timeDaMissaoTexto(c.e, c.m))
	return b.String(), nil
}

func (it ItemTime) linha() string {
	if it.Erro != "" {
		return fmt.Sprintf("- %s: com erro, não dá para usar: %s", it.Chave, umaLinha(it.Erro, maxFrase))
	}
	var ja, depois []MembroTime
	for _, m := range it.Membros {
		if m.Depois {
			depois = append(depois, m)
		} else {
			ja = append(ja, m)
		}
	}
	s := fmt.Sprintf("- %s: ", it.Nome)
	if it.Serve != "" {
		s += it.Serve + " · "
	}
	s += nomesDosMembros(ja)
	if len(depois) > 0 {
		s += "; depois: " + nomesDosMembros(depois)
	}
	return s
}

// lerTimePara: o que vale e a proposta, inteiros, para mostrar ao dono ou propor uma mudança.
func (n *Nucleo) lerTimePara(c chamador, nome string) (string, error) {
	itens, falha := n.timesDe(c.e.Caminho)
	props, falhaProps := n.timesDe(c.e.Caminho, "propostas")
	var b strings.Builder
	if it := acharTime(itens, chaveNome(nome)); it != nil {
		fmt.Fprintf(&b, "%s\n%s\n", it.linha(), it.Texto)
	}
	if p := acharTime(props, chaveNome(nome)); p != nil {
		fmt.Fprintf(&b, "Proposta à espera do dono; ainda não vale:\n%s\n", p.Texto)
	}
	if b.Len() == 0 {
		return "", errors.Join(fmt.Errorf("não há time %q neste projeto. Veja os que há com c-team()", curto(nome)), falha, falhaProps)
	}
	return b.String(), nil
}

// ---------- propor ----------

func (n *Nucleo) proporTime(c chamador, veio map[string]any) (string, error) {
	conta := claudeDe(c.a)
	m, err := n.maquina(c.e, conta)
	if err != nil {
		return "", err
	}
	t, err := timeProposto(veio)
	if err == nil {
		err = validarTime(t, m)
	}
	var avisos []string
	agentes := map[int]string{} // o que o dono lê de cada um
	for i := range t.Membros {
		x := &t.Membros[i]
		if err == nil {
			if x.MCPs, err = n.pedirMCPs(c.e, conta, c.e.Caminho, x.MCPs); err != nil {
				err = fmt.Errorf("membro %d (%s): %w", i+1, curto(x.Nome), err)
			}
		}
		if err == nil && x.Agente != "" {
			a, falha := n.conferirAgente(conta, cmp.Or(t.Projeto, c.e.Caminho), x.Agente, x.Skills, x.MCPs)
			if falha != nil {
				err = fmt.Errorf("membro %d (%s): %w", i+1, curto(x.Nome), falha)
			} else {
				agentes[i] = a.paraODono()
			}
		}
		if err == nil { // desligada agora, o time pode ser guardado, e o dono fica sabendo
			if _, fechada := n.moldeAberto(c.e.dir, x.CLI); fechada != nil && !slices.Contains(avisos, textoRecusa(fechada)) {
				avisos = append(avisos, textoRecusa(fechada))
			}
		}
	}
	if err != nil {
		return "", fmt.Errorf("nada foi guardado. Corrija e mande o time inteiro de novo: %w", err)
	}
	versao, atual, err := n.guardarPropostaTime(c.e.Caminho, t)
	if err != nil {
		return "", err
	}
	alvo := alvoTime + chaveNome(t.Nome) + "|"
	if err := c.e.reg.RetirarPropostas(alvo, "trocada por uma proposta mais nova"); err != nil {
		return "", err
	}
	p, err := c.e.reg.CriarPergunta(RegPergunta{MissaoID: c.m.ID, Tipo: "workflow", SoDono: true,
		Alvo: alvo + versao + "|" + atual + "|" + c.a.Codigo(), Texto: perguntaDoTime(t, atual != "", agentes, avisos)})
	if err != nil {
		return "", fmt.Errorf("a proposta foi guardada, mas a pergunta ao dono não abriu; mande de novo: %w", err)
	}
	n.atualizarMissao(c.e, c.m.ID)
	n.publicar(Evento{Tipo: "pergunta", WS: c.e.ID})
	return "Guardado como proposta, " + p.Codigo() + "; ainda não vale. " + mostrarAoDono(p), nil
}

// perguntaDoTime: o que o dono precisa ver para decidir. A parte longa vai cortada: a árvore, lida a toda hora, leva este texto.
func perguntaDoTime(t TimePronto, muda bool, agentes map[int]string, avisos []string) string {
	verbo, onde := "Guardar o time novo", "em todos os projetos"
	if muda {
		verbo = "Mudar o time"
	}
	if t.Projeto != "" {
		onde = "só em " + t.Projeto
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s %q (%s)?\n", verbo, t.Nome, onde)
	if t.Serve != "" {
		b.WriteString(t.Serve + "\n")
	}
	fmt.Fprintf(&b, "Orquestrador, se a missão começar pelo time: %s\n", comQuem(usoClaude, t.Orquestrador.Modelo, t.Orquestrador.Effort))
	for i, m := range t.Membros {
		quando, onde := "", "só lê"
		if m.Depois {
			quando = ", entra depois"
		}
		if len(m.Muda) > 0 {
			onde = "muda " + umaLinha(strings.Join(m.Muda, ", "), 120)
		}
		fmt.Fprintf(&b, "%d. %s (%s%s): %s [%s]\n", i+1, m.Nome, comQuem(m.CLI, m.Modelo, m.Effort), quando, umaLinha(m.Faz, 300), onde)
		if a := agentes[i]; a != "" {
			b.WriteString("   " + a + "\n")
		}
	}
	b.WriteString("\"Só lê\" e \"muda\" são instrução ao ajudante, não trava.\n")
	for _, x := range avisos {
		b.WriteString("Atenção: " + x + "\n")
	}
	return strings.TrimSpace(b.String())
}

// comQuem: "Sonnet, esforço alto" ou "Codex gpt-6, esforço médio". O texto é lido pelo dono, que não vê valor interno.
func comQuem(cli, modelo, effort string) string {
	if cli == usoClaude {
		modelo = maiuscula(modelo)
	} else {
		modelo = maiuscula(cli) + " " + modelo
	}
	if nomes := efforts[effort]; len(nomes) > 0 {
		effort = nomes[0]
	}
	return modelo + ", esforço " + effort
}

func maiuscula(s string) string {
	r := []rune(s)
	if len(r) > 0 {
		r[0] = unicode.ToUpper(r[0])
	}
	return string(r)
}

// decidirTime aplica o sim ou o não do dono; partes é o alvo da pergunta.
func (n *Nucleo) decidirTime(partes []string, ok bool) (efeito string, err error) {
	if err := n.decidirPropostaTime(partes[1], partes[2], partes[3], ok); err != nil {
		return "", err
	}
	return efeitoDoTime(ok), nil
}

func efeitoDoTime(ok bool) string {
	if ok {
		return "O time já vale: quando o dono pedir, abra com c-team(time, pedido)"
	}
	return efeitoDaProposta(false)
}

// ---------- o que o orquestrador lê ----------

// regrasDoTime vão na resposta de quem abre o time e nas instruções de quem abre a missão que tem um.
const regrasDoTime = "O time já dividiu o pedido: não refaça a triagem nem crie task para o que é de um membro; o que faltar, c-delegate. " +
	"Diga ao dono, em poucas linhas, quem faz o quê, e encerre o turno: os avisos chegam sozinhos. " +
	"Espere todos entregarem antes de concluir. Quem entra depois, chame você, sem perguntar ao dono, quando os outros entregarem: c-team(chamar). " +
	"No fim, dê ao dono uma resposta só, e diga onde eles discordaram.\n"

// respostaDoTime: a situação de cada um e, uma vez cada, o que houve a contar.
func (n *Nucleo) respostaDoTime(c chamador, td *timeDaMissao, comeco string, notas []string) (string, error) {
	n.atualizarMissao(c.e, c.m.ID)
	s, err := n.situacaoDoTime(c.e, c.m, td)
	if err != nil {
		return "", err
	}
	var ditas []string
	for _, x := range notas {
		if x != "" && !slices.Contains(ditas, x) {
			ditas = append(ditas, x)
			s += x + "\n"
		}
	}
	if comeco != "" {
		s += regrasDoTime
	}
	return comeco + s, nil
}

func (n *Nucleo) situacaoDoTime(e *espaco, m RegMissao, td *timeDaMissao) (string, error) {
	ps, as, err := e.postos(m, td)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	for _, p := range ps {
		switch {
		case p.t.ID != 0:
			b.WriteString("- " + e.linhaTask(m, p.t, p.a) + "\n")
		case p.Depois:
			fmt.Fprintf(&b, "- %s: entra depois, com c-team(chamar: %q)\n", p.Nome, p.Nome)
		default:
			fmt.Fprintf(&b, "- %s: não chegou a abrir; c-team(chamar: %q)\n", p.Nome, p.Nome)
		}
	}
	return b.String() + n.linhaFila(e, as), nil
}

// timeDaMissaoTexto: a seção das instruções e do c-team(); "" = a missão não tem time.
func (n *Nucleo) timeDaMissaoTexto(e *espaco, m RegMissao) string {
	td, err := e.timeDe(m)
	if err == nil && td == nil {
		return ""
	}
	s := ""
	if err == nil {
		s, err = n.situacaoDoTime(e, m, td)
	}
	if err != nil {
		return "\n## Time desta missão\n" + err.Error() + "\n"
	}
	return fmt.Sprintf("\n## Time desta missão: %s\n%s%s", td.Nome, s, regrasDoTime)
}

// timesNaAbertura: os que há para usar, se houver algum.
func (n *Nucleo) timesNaAbertura(e *espaco) string {
	const max = 10
	itens, err := n.timesDe(e.Caminho)
	if err != nil {
		n.evento(e.Caminho, map[string]any{"ev": "time", "acao": "abertura", "erro": err.Error()})
	}
	itens = slices.DeleteFunc(itens, func(it ItemTime) bool { return it.Erro != "" })
	if len(itens) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n## Times (abrir, se o dono pedir: c-team(time, pedido))\n")
	for i, it := range itens {
		if i == max {
			fmt.Fprintf(&b, "e mais %d: c-team()\n", len(itens)-max)
			break
		}
		b.WriteString(it.linha() + "\n")
	}
	return b.String()
}

// faltaChamar é a linha do c-status: depois de uma conversa resumida, é ela que lembra de quem entra depois.
func (e *espaco) faltaChamar(m RegMissao) string {
	td, err := e.timeDe(m)
	if td == nil {
		return oQueFalhou(err)
	}
	ps, _, err := e.postos(m, td)
	if err != nil {
		return err.Error()
	}
	var falta []string
	quando := "ninguém dele está trabalhando agora"
	for _, p := range ps {
		if p.t.ID == 0 {
			falta = append(falta, p.Nome)
		}
		if p.trabalhando() {
			quando = "quando os outros entregarem"
		}
	}
	if len(falta) == 0 {
		return ""
	}
	return fmt.Sprintf("time %s: falta chamar %s, com c-team(chamar); %s", td.Nome, strings.Join(falta, ", "), quando)
}
