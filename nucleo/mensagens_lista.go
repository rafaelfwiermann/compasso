package main

// A lista das mensagens automáticas (mensagens.go). Cada texto sai das mesmas funções e constantes que o mandam, com a parte que
// muda marcada: mensagem nova entra aqui, e o mensagens_test.go cobra quando aparece um envio que ela não conta.

import (
	"fmt"
	"strings"
	"time"
)

// O que cada mensagem gasta da conta.
const (
	usoAbre   = "abre"   // é o pedido que começa uma resposta
	usoAcorda = "acorda" // chega a quem está parado, e ele responde
	usoJunto  = "junto"  // vai junto de algo que a IA já ia ler
	usoNada   = "nada"   // não chega à IA
)

const (
	paraOrquestrador = "orquestrador"
	paraAjudante     = "ajudante"
)

// As partes que mais se repetem.
var (
	mqTask     = parteQueMuda("número", "005")
	mqIDTask   = parteQueMuda("código", "005-botao-exportar")
	mqAjudante = parteQueMuda("ajudante", "A3")
	mqCodigoO  = parteQueMuda("orquestrador", "O1")
	mqMissao   = parteQueMuda("missão", "1")
	mqProjeto  = parteQueMuda("projeto", "meu-projeto")
	mqPergunta = parteQueMuda("pergunta", "P7")
	mqConta    = parteQueMuda("conta do Codex", fmt.Sprintf(reciboDaConta, 25, 52))
)

func um(marcado string) []textoMensagem { return []textoMensagem{{Pedacos: pedacos(marcado)}} }

// casos: pares de "quando" e texto.
func casos(pares ...string) (ts []textoMensagem) {
	for i := 0; i < len(pares); i += 2 {
		ts = append(ts, textoMensagem{Caso: pares[i], Pedacos: pedacos(pares[i+1])})
	}
	return ts
}

// avisoDaTask: o aviso como o orquestrador o recebe.
func avisoDaTask(estado, texto string) string {
	return marcaAviso + textoDoAviso(mqTask, estado, texto)
}

// deParado: o aviso de quem parou sem entregar.
func deParado(texto string) string { return avisoDaTask("parado", textoDoParado(mqAjudante, texto)) }

func (n *Nucleo) mensagens(c Config) []mensagemAuto {
	o := n.mensagensDoOrquestrador(c)
	return append(o, mensagensDoAjudante(n.nomeMCP(), c)...)
}

func (n *Nucleo) mensagensDoOrquestrador(c Config) []mensagemAuto {
	memoria := ""
	if c.MemoriaLigada {
		memoria = "nossa"
	}
	instrucoes := textoOrq(parteQueMuda("caminho do compasso", n.Exe), c.FilaLigada, c.DecisorLigado, c.navegadorDosAgentes(), c.maisDeUmaConta(), memoria, mqProjeto) +
		fmt.Sprintf(briefingOnde, mqCodigoO, mqMissao, parteQueMuda("nome da missão", "Loja nova"), parteQueMuda("pasta do projeto", `C:\Projetos\loja`), n.nomeMCP()) +
		briefingAviso + "\n" + parteQueMuda("objetivo, frentes, time, tasks e entregas por ler da missão, e os workflows e times que há", "## Tasks\nNenhuma ainda.")
	pedido := fmt.Sprintf(quemOrquestrador, mqCodigoO, mqMissao)

	l := []mensagemAuto{
		{ID: "instrucoes", Nome: "Instruções do orquestrador", Uso: usoJunto, Campo: "texto_instrucoes",
			Quando: "Em toda abertura, com a situação da missão. Ao reabrir, leva também: “" + strings.TrimSpace(briefingReaberta) + "”",
			Custo:  "Vai em toda abertura do orquestrador: cada letra sua ocupa espaço na conversa e gasta uso.",
			Textos: um(instrucoes)},
		{ID: "abertura", Nome: "Primeiro pedido ao abrir", Uso: usoAbre,
			Quando: "Ao abrir a missão. Ao reabrir, só se há aviso, entrega por ler ou ajudante aberto. Tem chave: “Pedir a situação ao abrir uma missão”.",
			Fixa:   "O compasso reconhece esta frase para não contar como fala sua.",
			Textos: casos("Missão com objetivo e sem task", pedido+pedirObjetivo,
				"Missão que começa com um time", pedido+fmt.Sprintf(pedirTime, parteQueMuda("time", "Criar um site")), "Outra conversa nova", pedido+pedirSituacao,
				"Conversa reaberta", pedido+pedirNovidades)},
		{ID: "frentes", Nome: "Frentes na conversa resumida", Uso: usoJunto,
			Quando: "Depois de um /compact ou um /clear no orquestrador, se a missão tem frentes ou perguntas.",
			Fixa:   "É a situação da missão naquela hora.",
			Textos: casos("Com o que há", fmt.Sprintf(frentesDeAgora, mqMissao, parteQueMuda("frentes e perguntas", "em andamento:\nF1 Tela · revisar")),
				"Se não der para ler", frentesIlegiveis)},
		{ID: "entrega", Nome: "Ajudante entregou", Uso: usoAcorda, Campo: "texto_entrega",
			Quando: "Quando um ajudante entrega, pronto ou não. Com várias de uma vez, o seu texto vai uma só, no fim.",
			Textos: um(avisoDaTask(parteQueMuda("situação", "done"), parteQueMuda("resumo do ajudante", "O botão está pronto.")+exemploDaProva()) +
				marcaDaEntrega + `"` + mqTask + `")`)},
		{ID: "parou", Nome: "Ajudante parou sem entregar", Uso: usoAcorda,
			Quando: "Depois de " + duracao(time.Duration(c.ParadoAvisoMin)*time.Minute) + " parado, ou na hora se o erro não passa sozinho.",
			Fixa:   "Diz ao orquestrador qual ferramenta faz o ajudante seguir.",
			Textos: casos("Pode seguir", deParado(fmt.Sprintf(paradoSegue, parteQueMuda("motivo", "o turno acabou"))),
				"Precisa de alguém", deParado(fmt.Sprintf(paradoPrecisa, parteQueMuda("motivo", "falta entrar na conta"))),
				"Ajudante em Codex, sem saber o motivo", deParado(paradoSemPorque))},
		{ID: "codex", Nome: "Ajudante em Codex não começou", Uso: usoAcorda, Desligada: !c.AjudanteCodex,
			Quando: "Quando o ajudante em Codex abre e não começa, ou quando os bloqueios dele não valem.",
			Fixa:   "Diz o que aconteceu e o que fazer.",
			Textos: casos("Não começou", deParado(codexNaoComecou), "Sem os bloqueios", deParado(codexSemGuarda))},
		{ID: "fechou", Nome: "Ajudante fechou sem entregar", Uso: usoAcorda,
			Quando: "Quando o terminal do ajudante acaba antes da entrega.",
			Fixa:   "O compasso lê este texto para contar a você o que houve.",
			Textos: casos("Saiu, sumiu ou foi fechado", avisoDaTask("sem_entrega", fmt.Sprintf(acabouSemEntregar, mqAjudante, parteQueMuda("como acabou", comoAcabou["saiu"]))),
				"Você fechou", avisoDaTask("sem_entrega", fmt.Sprintf(fechadoPeloDono, mqAjudante)),
				"Fechado antes de abrir", avisoDaTask("sem_entrega", fmt.Sprintf(fechadoAoAbrir, mqAjudante)))},
		{ID: "nao-abriu", Nome: "Ajudante não abriu", Uso: usoAcorda,
			Quando: "Depois de 1 minuto sem sinal, ou se a abertura falha.",
			Fixa:   "O compasso lê este texto para contar a você o que houve.",
			Textos: um(avisoDaTask("sem_entrega", strings.Replace(regNaoAbriu(RegAgente{Papel: paraAjudante}, porRecusa+parteQueMuda("motivo", "não ficou pronto a tempo")),
				(RegAgente{Papel: paraAjudante}).Codigo(), mqAjudante, 1)))},
		{ID: "nao-voltou", Nome: "Ajudante não voltou da pausa", Uso: usoAcorda,
			Quando: "Quando o orquestrador manda seguir um ajudante pausado, e ele não abre.",
			Fixa:   "Diz o motivo e o que fazer.",
			Textos: um(avisoDaTask("pausado", fmt.Sprintf(naoVoltouDaPausa, mqAjudante, parteQueMuda("motivo", porqueNaoAbriu["prazo"]))))},
		{ID: "atrasado", Nome: "Ajudante abriu atrasado", Uso: usoAcorda,
			Quando: "Quando ele abre depois do aviso de que não abriu.",
			Fixa:   "Desfaz o aviso anterior. Sem ele, a task seria delegada duas vezes.",
			Textos: um(avisoDaTask("delegada", fmt.Sprintf(abriuAtrasado, mqAjudante)))},
		{ID: "demora", Nome: "Ajudante demora na fila", Uso: usoAcorda,
			Quando: "Uma vez por ajudante, depois de " + duracao(time.Duration(c.FilaAvisoS)*time.Second) + " na fila.",
			Fixa:   "Diz quem fechar para a fila andar.",
			Textos: um(avisoDaTask("na_fila", fmt.Sprintf(demoraNaFila, mqAjudante, parteQueMuda("tempo", "15 min"),
				parteQueMuda("o que segura a fila", "memória livre 2,1 GB, mínimo 3,2"),
				fmt.Sprintf(quemLiberaEspaco, parteQueMuda("ajudantes que já entregaram", "A1, A2")))))},
		{ID: "saiu-fila", Nome: "Ajudante saiu da fila sem abrir", Uso: usoAcorda,
			Quando: "Quando alguém o tira da fila, ou o compasso fecha.",
			Fixa:   "O compasso procura este texto para saber quem o tirou da fila.",
			Textos: casos("Você tirou", avisoDaTask("sem_entrega", fmt.Sprintf(saiuDono, mqAjudante)),
				"O orquestrador tirou", avisoDaTask("sem_entrega", fmt.Sprintf(saiuFechado, mqAjudante)),
				"O app fechou", avisoDaTask("sem_entrega", fmt.Sprintf(saiuApp, mqAjudante)),
				"O compasso parou", avisoDaTask("sem_entrega", fmt.Sprintf(saiuParou, mqAjudante)))},
		{ID: "teto-codex", Nome: "Ajudante foi para o Codex no teto", Uso: usoJunto, Desligada: !c.AjudanteCodex || !c.AjudanteCodexNoTeto,
			Quando: "Na resposta do pedido de delegar, quando o Claude está no teto e a linha da tabela deixa ir para o Codex.",
			Fixa:   "Conta uma troca que o compasso fez.",
			Textos: casos("Foi", fmt.Sprintf(foiParaCodex, parteQueMuda("limite do Claude", tetoClaude{usado: 92, teto: 90}.recibo()))+". "+mqConta+"."+semFazerNada,
				"Ficou no Claude", fmt.Sprintf(ficouNoClaude, parteQueMuda("limite do Claude", tetoClaude{usado: 92, teto: 90, semana: true}.recibo()),
					parteQueMuda("motivo do Codex", "o limite das 5 horas dele está em 97%, e o teto é 90%"))+".")},
		{ID: "cabe-codex", Nome: "Ajudante em Codex abriu ou espera", Uso: usoJunto, Desligada: !c.AjudanteCodex || !c.CodexSoSeCouber,
			Quando: "Na resposta do pedido de delegar. O gasto esperado sai do esforço da task.",
			Fixa:   "Diz a conta que o compasso fez antes de abrir no Codex.",
			Textos: casos("Abriu", mqConta+".", "Espera na fila", fmt.Sprintf(naoCabeNoCodex,
				parteQueMuda("conta do Codex", "a task deve gastar até 25% das 5 horas dele, e sobram 18% até o teto; volta às 22h10")))},
	}
	l = append(l, mensagensDoLimite(c)...)
	l = append(l,
		mensagemAuto{ID: "venceu", Nome: "Pergunta venceu sem a sua resposta", Uso: usoAcorda, Desligada: !c.PerguntaPrazoLigado,
			Quando: "Depois de " + duracao(time.Duration(c.PerguntaPrazoS)*time.Second) + " sem resposta.",
			Fixa:   "Garante que o prazo não passe por resposta sua, e que ele conte a você.",
			Textos: um(marcaAviso + fmt.Sprintf(avisoVenceu, mqPergunta, parteQueMuda("texto da pergunta", "Qual cor usar no botão?"), parteQueMuda("opção recomendada", "azul")))},
		mensagemAuto{ID: "resposta-app", Nome: "Você respondeu pelo app", Uso: usoAcorda,
			Quando: "Quando você aprova ou segura uma pausa ou uma proposta de workflow ou de time na tela.",
			Fixa:   "Leva a sua decisão. O que você escreveu vai junto.",
			Textos: um(marcaAviso + fmt.Sprintf(respondeuPeloApp, mqPergunta, parteQueMuda("pode seguir ou ainda não, e o que você escreveu", `pode seguir ("só troque o título")`),
				parteQueMuda("o que muda", "Pode andar agora: F3.3")))},
		mensagemAuto{ID: "dono-chamou", Nome: "Você chamou um membro do time", Uso: usoAcorda,
			Quando: "Quando você aperta Chamar ou Tentar de novo num membro do time, na aba Missão.",
			Fixa:   "Impede que o orquestrador chame o mesmo membro outra vez.",
			Textos: um(marcaAviso + fmt.Sprintf(donoChamou, parteQueMuda("membro", "Conferência"), mqAjudante, "está abrindo"))},
		mensagemAuto{ID: "proposta", Nome: "Ajudante propôs um workflow", Uso: usoAcorda,
			Quando: "Quando um ajudante guarda uma proposta.",
			Fixa:   "Garante que nenhum workflow valha sem o seu ok.",
			Textos: um(marcaAviso + fmt.Sprintf(propostaDoAjudante, mqAjudante,
				strings.ReplaceAll(mostrarAoDono(RegPergunta{Texto: parteQueMuda("a proposta", `Guardar o workflow novo "Publicar a versão"?`)}), (RegPergunta{}).Codigo(), mqPergunta),
				parteQueMuda("nome", "Publicar a versão")))},
		mensagemAuto{ID: "pausa-aberta", Nome: "Pausa esperando você", Uso: usoJunto,
			Quando: "Na resposta do pedido de delegar uma task sem etapa, com uma pausa aberta.",
			Fixa:   "É um alerta com o texto da pausa.",
			Textos: um(strings.TrimSpace(fmt.Sprintf(pausaEsperando, mqPergunta, parteQueMuda("texto da pausa", "Posso publicar?"))))},
		mensagemAuto{ID: "mesmos-arquivos", Nome: "Outra missão mexe nos mesmos arquivos", Uso: usoJunto,
			Quando: "Na resposta do pedido de delegar.",
			Fixa:   "É um alerta com nomes de arquivo.",
			Textos: um(fmt.Sprintf(mesmosArquivos, parteQueMuda("número", "2"), parteQueMuda("missão", "Loja nova"), parteQueMuda("task", "012-carrinho"),
				parteQueMuda("arquivos", `src\carrinho.ts`)) + delegueiAssimMesmo)},
		mensagemAuto{ID: "modelo", Nome: "Modelo da task", Uso: usoJunto, Campo: "texto_modelo_task",
			Quando: "Toda vez que o orquestrador vai escrever uma task.",
			Custo:  "Vai em toda task que o orquestrador escreve: cada letra sua ocupa espaço na conversa e gasta uso.",
			Textos: um(strings.ReplaceAll(modeloTask, "{{ID}}", mqIDTask))},
	)
	for i := range l {
		l[i].Para = paraOrquestrador
	}
	return l
}

// exemploDaProva: a linha da prova, escrita pela avisoProva, com as contas marcadas.
func exemploDaProva() string {
	s := avisoProva([]RegProva{{Provas: []RegProvaItem{{Passou: true}, {Rodou: parteQueMuda("o que rodou", "npm test"), Resultado: parteQueMuda("o que deu", "1 falhou")}},
		NaoConferi: parteQueMuda("o que não conferiu", "no tema claro")}})
	return strings.Replace(s, "1 de 2", parteQueMuda("quantas passaram", "1")+" de "+parteQueMuda("quantas rodou", "2"), 1)
}

func mensagensDoLimite(c Config) []mensagemAuto {
	agora := time.Date(2026, 1, 2, 10, 0, 0, 0, time.Local)
	volta, hora := agora.Add(3*time.Hour), parteQueMuda("hora", "às 13h")
	parou := func(l limiteAgente) string {
		l.volta = volta
		_, texto := l.descrever(agora)
		return deParado(strings.ReplaceAll(texto, horaVolta(volta, agora), hora))
	}
	// quem parou, um por destino: o código de cada um é trocado pela marca depois que a textoDaVolta monta a frase
	marcas := []string{parteQueMuda("ajudantes", "A2"), parteQueMuda("ajudantes", "A3, A4"), parteQueMuda("ajudante", "A5"), parteQueMuda("ajudante", "A6"),
		parteQueMuda("ajudante", "A7")}
	var parados []naVolta
	for i, d := range []destinoVolta{voltaSozinho, voltaAcorda, voltaPrecisa, voltaFechado, voltaEspera} {
		x := naVolta{a: RegAgente{Papel: paraAjudante, Num: 901 + i}, destino: d}
		switch d {
		case voltaPrecisa:
			x.motivo = parteQueMuda("motivo", "a espera foi cancelada no terminal dele")
		case voltaFechado:
			x.t.Codigo = parteQueMuda("task", "007-tela")
		case voltaEspera:
			x.Volta = volta
		}
		parados = append(parados, x)
	}
	daVolta := func(orqParado bool) string {
		t, _ := textoDaVolta(orqParado, parados, agora)
		t = strings.ReplaceAll(t, horaVolta(volta, agora), hora)
		for i, m := range marcas {
			t = strings.ReplaceAll(t, parados[i].a.Codigo(), m)
		}
		return marcaAviso + t
	}
	return []mensagemAuto{
		{ID: "limite-parou", Nome: "Ajudante parou pelo limite", Uso: usoAcorda,
			Quando: "Quando o limite da conta acaba. Se o orquestrador também parou, chega na volta.",
			Fixa:   "Diz se é para esperar ou agir. Errado, o trabalho seria feito duas vezes.",
			Textos: casos("Continua sozinho", parou(limiteAgente{sozinho: true}), "O compasso continua", parou(limiteAgente{compasso: true}),
				"Precisa de alguém", parou(limiteAgente{situacao: limiteParou, motivo: parteQueMuda("motivo", "o Claude Code desistiu de esperar")}),
				"O computador dormiu", parou(limiteAgente{situacao: limiteEnter}))},
		{ID: "limite-voltou", Nome: "O limite voltou", Uso: usoAcorda,
			Quando: "Uma vez por volta, com todos os ajudantes que pararam. Cada frase só entra se houver alguém nela.",
			Fixa:   "Separa quem segue sozinho de quem precisa de ajuda.",
			Textos: casos("O orquestrador também parou", daVolta(true), "Só ajudantes pararam", daVolta(false))},
		{ID: "nao-continuou", Nome: "Ajudante não continuou na volta", Uso: usoAcorda, Desligada: !c.LimiteContinuar,
			Quando: "Quando o compasso tenta acordar um ajudante depois do limite e não consegue.",
			Fixa:   "Traz o motivo. O compasso não tenta outra vez.",
			Textos: um(deParado(fmt.Sprintf(naoContinuouNaVolta, parteQueMuda("motivo", "não respondeu e nada foi enviado"))))},
	}
}

// taskDeMembro: o textoDoMembro com as partes que mudam marcadas.
func taskDeMembro(depois bool) string {
	td := timeDaMissao{TimePronto: TimePronto{Nome: parteQueMuda("time", "Criar um site"), Membros: []MembroTime{
		{Nome: parteQueMuda("membro", "Textos"), Faz: parteQueMuda("a parte dele", "Escrever os textos de cada página, curtos."), Muda: []string{parteQueMuda("onde ele mexe", `site\textos`)}},
		{Nome: parteQueMuda("membro", "Conferência"), Faz: parteQueMuda("a parte dele", "Conferir as páginas prontas."), Depois: true}}},
		Pedido: parteQueMuda("o seu pedido", "Um site para a padaria.")}
	projeto := parteQueMuda("pasta do projeto", `C:\Projetos\loja`)
	if !depois {
		return textoDoMembro(td, td.Membros[0], mqIDTask, projeto, nil, "")
	}
	return textoDoMembro(td, td.Membros[1], mqIDTask, projeto, []string{parteQueMuda("entregas dos outros", `Textos (feita): entrega-1.md`)}, parteQueMuda("recado", "Olhe também no celular."))
}

func mensagensDoAjudante(mcp string, c Config) []mensagemAuto {
	pedido := func(antes, siga string) string {
		return fmt.Sprintf(pedidoAoAjudante, mqAjudante, mqMissao, mqIDTask, antes, mcp, siga)
	}
	linhas := fmt.Sprintf(linhaDaPasta, parteQueMuda("pasta dele", `C:\Projetos\loja-copia`), parteQueMuda("pasta do projeto", `C:\Projetos\loja`)) +
		fmt.Sprintf(linhaDasSkills, parteQueMuda("skills da task", "estilo-da-casa")) +
		fmt.Sprintf(strings.Replace(linhaDaMemoria, "%q", `"%s"`, 1), mqProjeto) +
		fmt.Sprintf(linhaDosMCPsDeFora, parteQueMuda("MCPs de fora", "notas"))
	if c.navegadorDosAgentes() {
		linhas += linhaDoNavegador
	}
	aTask := parteQueMuda("a task inteira", "# Task 005-botao-exportar")
	cabecalho := parteQueMuda("nome do ajudante", "compasso · M1 · A3") + "\n\n"
	protocolo := func(p protocolo, linhas string) string {
		return cabecalho + textoDoProtocolo(mqIDTask, p, linhas) + aTask
	}

	l := []mensagemAuto{
		{ID: "primeiro-ajudante", Nome: "Primeiro pedido ao ajudante", Uso: usoAbre,
			Quando: "Ao abrir o ajudante, quando você recomeça a sessão dele, ou quando ele volta da pausa para seguir.",
			Fixa:   "O compasso reconhece esta frase para não contar como fala sua.",
			Textos: casos("Ao abrir", pedido("", sigaDoComeco), "Sessão recomeçada no meio", pedido(recomecouNoMeio, sigaDeOndeParou),
				"Estava pausado", pedido(estavaPausado, sigaDeOndeParou))},
		{ID: "protocolo", Nome: "Protocolo do ajudante", Uso: usoJunto, Campo: "texto_protocolo",
			Quando: "Antes do texto da task, quando o ajudante a lê. O seu texto entra antes da task.",
			Custo:  "Vai em toda abertura de ajudante: cada letra sua ocupa espaço na conversa e gasta uso.",
			Textos: casos("No Claude (as linhas da pasta, das skills, da memória, dos MCPs e do navegador só entram quando há)", protocolo(protocoloDoClaude, linhas),
				"No Codex", protocolo(protocoloDoCodex, protocoloDoCodex.extra))},
		{ID: "passo", Nome: "Passo do workflow", Uso: usoJunto,
			Quando: "No fim da task que faz parte de um workflow.",
			Fixa:   "O texto é o do seu workflow. Mude lá.",
			Textos: um(strings.TrimSpace(fmt.Sprintf(strings.Replace(tituloDoPasso, "%q", `"%s"`, 1), parteQueMuda("etapa", "F3.2"), parteQueMuda("nome da etapa", "Revisar"),
				parteQueMuda("workflow", "Teste rápido"), "")) + "\n\n" + parteQueMuda("campos do passo", "**Faz:** revisa o que foi entregue."))},
		{ID: "time", Nome: "Task de um membro do time", Uso: usoJunto,
			Quando: "É a task inteira dele. Quando você manda abrir um time, ou quando o orquestrador chama quem entra depois.",
			Fixa:   "A parte de cada um é a do seu time, e o pedido é o seu.",
			Textos: casos("Muda arquivo e abre com os outros", taskDeMembro(false), "Só lê e entra depois", taskDeMembro(true))},
		{ID: "continue", Nome: "Pedido para continuar", Uso: usoAcorda,
			Quando: "Quando o orquestrador manda seguir um ajudante parado.",
			Fixa:   "O recado já é escrito pelo orquestrador a cada vez.",
			Textos: casos("Parado", textoContinuar(RegTask{Codigo: mqIDTask}, parteQueMuda("recado", "o arquivo já existe em src.")),
				"Pausado: o recado vai com a task, quando ele volta", marcaAviso+recadoDoOrquestrador+parteQueMuda("recado", "o arquivo já existe em src."))},
		{ID: "siga", Nome: "O limite voltou, siga", Uso: usoAcorda, Desligada: !c.LimiteContinuar,
			Quando: "Na volta do limite, um ajudante de cada vez.",
			Fixa:   "Curto de propósito: só faz o ajudante retomar.",
			Textos: um(textoSiga(RegTask{Codigo: mqIDTask}))},
		{ID: "recusa", Nome: "Comando recusado", Uso: usoJunto, Desligada: c.AjudantePermissao != "recusar",
			Quando: "Quando um comando do ajudante pede permissão.",
			Fixa:   "Ensina a refazer sem travar. Sem isso, ele repete o comando.",
			Textos: um(recadoRecusa)},
		{ID: "recusa-codex", Nome: "Recusas no Codex", Uso: usoJunto, Desligada: !c.AjudanteCodex,
			Quando: "Quando o ajudante em Codex tenta o que ali não pode.",
			Fixa:   "Diz o que não rodou e o que fazer no lugar.",
			Textos: casos("git commit ou push", negaGit, "Pergunta a você", negaPergunta, "Comando que o compasso não entendeu", negaSemLer)},
		{ID: "prova", Nome: "Faltou a prova", Uso: usoJunto,
			Quando: "Uma vez, se o ajudante mudou arquivo e não disse como conferiu.",
			Fixa:   "Diz os campos que a entrega exige.",
			Textos: um(errFaltaProva.Error())},
		{ID: "barrada", Nome: "Task pronta, não continuou", Uso: usoNada,
			Quando: "Na volta do limite, em quem já entregou.",
			Fixa:   "Aparece só no terminal dele, para você.",
			Textos: um(continuacaoBarrada)},
	}
	for i := range l {
		l[i].Para = paraAjudante
	}
	return l
}
