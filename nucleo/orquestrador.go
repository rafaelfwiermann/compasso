package main

// Abrir o orquestrador (POST /api/orquestrador): a missão nova ou a que continua, a retomada da conversa e o briefing.

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

type pedidoOrq struct {
	Projeto  string `json:"projeto"`
	Missao   string `json:"missao"`   // M1, o nome de uma missão, ou um nome novo; vazio = a última usada (ou a M1)
	Objetivo string `json:"objetivo"` // só para missão nova
	Terminal string `json:"terminal"` // wt (padrão) ou app
	Modelo   string `json:"modelo"`   // vazio, ao reabrir = o de antes
	Effort   string `json:"effort"`
	DoZero   bool   `json:"do_zero"` // reabre com a memória limpa, em vez de continuar a conversa
	// o app abrindo por conta própria: o pausado (ou voltando) fica como está, e nada é aberto
	Automatico bool `json:"automatico"`
	// a missão nova começa com este time, e o modelo e o effort são os do orquestrador dele (times_comecar.go)
	Time *pedidoTime `json:"time"`
}

type respostaOrq struct {
	WS         string      `json:"ws"`
	Slug       string      `json:"slug"`
	Agente     int64       `json:"agente"`
	Codigo     string      `json:"codigo"`
	Missao     int         `json:"missao"`
	SessaoNome string      `json:"sessao_nome"`
	Nome       string      `json:"nome"`
	Dir        string      `json:"dir"`
	Comando    comandoJSON `json:"comando"`
	Pausado    bool        `json:"-"` // só ao pedido automatico: a resposta que sai é a respostaPausada
}

// respostaPausada: o pedido automatico achou o orquestrador pausado (ou voltando), e não há o que abrir.
type respostaPausada struct {
	WS      string `json:"ws"`
	Missao  int    `json:"missao"`
	Pausado bool   `json:"pausado"`
}

// orqAtual: o orquestrador da missão é o de maior número; os outros são histórico. ID 0 = a missão não tem.
func orqAtual(as []RegAgente) (o RegAgente) {
	for _, a := range as {
		if a.Papel == "orquestrador" && a.Num > o.Num {
			o = a
		}
	}
	return o
}

// orquestrador abre (ou reabre) o orquestrador da missão e devolve o comando; quem pediu (lançador ou app) abre o terminal.
func (n *Nucleo) orquestrador(p pedidoOrq) (r respostaOrq, err error) {
	if p.Terminal == "" {
		p.Terminal = "wt"
	}
	for _, v := range []string{p.Modelo, p.Effort} {
		if v != "" && !reToken.MatchString(v) {
			return r, fmt.Errorf("modelo %q ou effort %q inválido", p.Modelo, p.Effort)
		}
	}
	if p.Terminal != "wt" && p.Terminal != "app" {
		return r, fmt.Errorf("terminal %q: use wt ou app", p.Terminal)
	}
	if err := n.cliBarrada("claude"); err != nil { // antes de criar a missão
		return r, err
	}
	e, devolver, err := n.usar(func() (*espaco, error) { return n.espaco(p.Projeto) })
	if err != nil {
		return r, err
	}
	defer devolver()
	if _, err := n.global.AbrirWorkspace(e.Caminho, e.reg); err != nil { // renova o usado_em
		return r, err
	}
	// as contas de uma conversa nova: conferidas uma vez, e antes de a missão nascer
	novas := sync.OnceValues(func() (contasDaMissao, error) { return n.contasNovas(e.Caminho) })
	var comeco *comecoDoTime
	if p.Time != nil { // antes de criar a missão: recusado, o pedido volta para a tela e nada nasceu
		contas, err := novas()
		if err != nil {
			return r, err
		}
		if comeco, err = n.conferirComeco(e, p, contas); err != nil {
			return r, err
		}
		p.Modelo, p.Effort = comeco.td.Orquestrador.Modelo, comeco.td.Orquestrador.Effort
	}
	m, err := n.missaoPara(e, p, func() error { _, err := novas(); return err })
	if err != nil {
		return r, err
	}
	if comeco != nil {
		defer func() {
			if err != nil {
				err = fmt.Errorf("a missão %s nasceu, mas o orquestrador não abriu: %w. Clique nela para tentar de novo", m.Codigo(), err)
			}
		}()
	}
	n.atualizarMissao(e, m.ID)
	moldes, err := lerCLIs(e.dir)
	if err != nil {
		return r, err
	}
	plugin, err := n.gravarPlugin(e.Caminho)
	if err != nil {
		return r, fmt.Errorf("skill do orquestrador: %w", err)
	}
	exe := "claude"
	if partes, err := partir(moldes["claude"]); err == nil {
		exe = partes[0]
	}
	antes, err := e.reg.Agentes(m.ID)
	if err != nil {
		return r, err
	}
	// a sessão é conferida antes de o registro mudar: recusado, o orquestrador continua como estava
	velho, volta := orqAtual(antes), retomada{}
	if p.Automatico && !p.DoZero && (velho.Pausado() || velho.Voltando()) {
		return respostaOrq{WS: e.ID, Slug: e.Slug, Agente: velho.ID, Codigo: velho.Codigo(), Missao: m.Num, Pausado: true}, nil
	}
	switch {
	case velho.DePe():
		return r, recusado("a M%d já tem %s vivo", m.Num, velho.Codigo())
	case velho.ID != 0 && !p.DoZero:
		if volta, err = n.paraRetomar(e, velho); errors.Is(err, ErrRegTransicao) {
			return r, fmt.Errorf("%w; para começar outra com o mesmo %s, abra com -do-zero", err, velho.Codigo())
		} else if err != nil && !errors.Is(err, sql.ErrNoRows) { // sem sessão nenhuma, abre do zero
			return r, err
		}
		if volta.pausa = velho.Pausado() && volta.sessao != ""; volta.pausa {
			if volta.origem, err = e.origemDaSessao(velho.ID, volta.sessao); err != nil {
				return r, err
			}
		}
	}
	novo, contas := RegNovoAgente{Slug: e.Slug, Terminal: p.Terminal, CLI: "claude", Modelo: p.Modelo, Effort: p.Effort}, contasDaMissao{}
	if volta.sessao == "" { // a conversa que continua fica na conta em que nasceu
		if contas, err = novas(); err != nil {
			return r, err
		}
		b, err := json.Marshal(contas)
		if err != nil {
			return r, err
		}
		novo.Conta, novo.Contas, novo.DoZero = contas.Claude, string(b), true
	}
	a, v, err := n.abrirAgente(e, func() (RegAgente, error) { return e.reg.AbrirOrquestrador(m.ID, novo) })
	if err != nil {
		return r, err
	}
	defer func() {
		if err != nil {
			n.falhou(e, a.ID, v, "nao_abriu")
		}
	}()
	if p.Modelo == "" {
		p.Modelo = a.Modelo
	}
	if p.Effort == "" {
		p.Effort = a.Effort
	}
	ab := n.aberturaDe(e, m, a, filepath.Join(e.dirMissao(m), a.Codigo()))
	if err := os.MkdirAll(ab.Dir, 0o755); err != nil {
		return r, err
	}
	env, err := n.envParaAbrir(usoClaude, a)
	if err != nil {
		return r, err
	}
	if err := e.gravarContas(a, ab.Dir, contas, novo.DoZero); err != nil {
		return r, err
	}
	var notas []string
	if comeco != nil { // antes das instruções, que dizem com quem está cada parte
		e.times.Lock()
		notas, err = n.abrirMembros(chamador{e, a, m}, comeco.td, comeco.mcps)
		e.times.Unlock()
		if err != nil {
			return r, err
		}
		notas = append(comeco.agentes, notas...)
		n.atualizarMissao(e, m.ID)
	}
	// calado: o que volta da pausa, ou com a opção desligada, mesmo havendo o que tratar. O aviso chega pelo hook
	pergunta := ""
	if n.config().PedirSituacao && !volta.pausa {
		if pergunta, err = e.perguntaInicial(m, a, volta.sessao != ""); err != nil {
			return r, err
		}
		if comeco != nil {
			pergunta = fmt.Sprintf(quemOrquestrador+pedirTime, a.Codigo(), m.Num, comeco.td.Nome)
		}
	}
	args, err := n.sessaoClaude(e, ab, volta, pergunta == "")
	if err != nil {
		return r, err
	}
	if pergunta == "" && volta.sessao == "" { // sem nenhuma fala, o Claude Code não grava a conversa (sessaoParaRetomar)
		if err := marcarSemFala(ab.Dir, args[1]); err != nil {
			return r, err
		}
	}
	liga, memoria := n.ligarMemoria(e, ab) // antes do briefing, que só fala da memória se ela estiver ligada
	briefing, err := n.briefing(e, m, a, antes, volta.sessao, memoria.Modo, notas...)
	if err != nil {
		return r, err
	}
	md := filepath.Join(ab.Dir, "prompt.md")
	if err := os.WriteFile(md, []byte(briefing), 0o644); err != nil {
		return r, err
	}
	if volta.sessao != "" { // sem isto o Claude Code reusa o prompt de sistema gravado e ignora o briefing novo
		args = append(args, "--system-prompt-snapshot", "off")
	}
	if n.config().BypassOrquestrador { // os ajudantes são sempre em bypass (molde do clis.json)
		args = append(args, "--dangerously-skip-permissions")
	}
	args = append(args, "--plugin-dir", plugin, "-n", a.SessaoNome, "--append-system-prompt-file", md)
	if p.Modelo != "" {
		args = append(args, "--model", p.Modelo)
	}
	if p.Effort != "" {
		args = append(args, "--effort", p.Effort)
	}
	if pergunta != "" {
		n.vaiComecar(e, a.ID)
		args = append(args, pergunta)
	}
	nome, err := e.reg.NomeLegivel(e.Nome, a.ID)
	if err != nil {
		return r, err
	}
	cmd := liga.no(n.comando(e, a, exe, args))
	cmd.Env = append(cmd.Env, env...)
	if p.Terminal == "app" { // no wt, quem recebe a chave é o abrir.ps1, na resposta do olá
		// é daqui que o "abrir" sai, se ele cair ao abrir (de_novo.go); sem a chave, que não vai para disco
		if err := gravarJSON(filepath.Join(ab.Dir, "comando.json"), comandoJSON(cmd)); err != nil {
			return r, err
		}
		chave, err := n.darChave(e, a, 0)
		if err != nil {
			return r, err
		}
		cmd.Env = append(cmd.Env, envChave+"="+chave)
	}
	return respostaOrq{WS: e.ID, Slug: e.Slug, Agente: a.ID, Codigo: a.Codigo(), Missao: m.Num, SessaoNome: a.SessaoNome, Nome: nome,
		Dir: ab.Dir, Comando: comandoJSON(cmd)}, nil
}

// Os primeiros pedidos ao orquestrador. reAbertura (pergunta.go) reconhece o começo, e resumoAbertura, os outros.
const (
	quemOrquestrador = "Voce e o %s da missao M%v. "
	pedirObjetivo    = "Chame c-status e comece a atender o Objetivo da missao, que esta nas suas instrucoes. Pergunte ao dono so o que faltar."
	pedirTime        = `O time "%s" ja esta abrindo para o Objetivo da missao, que esta nas suas instrucoes. Chame c-status, diga ao dono em poucas linhas quem faz o que, e espere as entregas.`
	pedirSituacao    = "Chame c-status e diga ao dono, em poucas linhas, onde a missao esta. Depois espere."
	pedirNovidades   = "Esta conversa foi reaberta. Chame c-status e diga ao dono, em poucas linhas, o que mudou desde a ultima resposta. Depois espere."
)

// perguntaInicial: numa conversa nova, sempre. Na retomada, só se há o que tratar: aviso pendente, entrega não lida ou
// ajudante vivo. "" = a sessão volta calada, sem gastar; quem arma a espera dos avisos é então o SessionStart (comando.go).
func (e *espaco) perguntaInicial(m RegMissao, a RegAgente, retomada bool) (string, error) {
	quem := fmt.Sprintf(quemOrquestrador, a.Codigo(), m.Num)
	if !retomada {
		// missao com objetivo e nada delegado ainda: o pedido do dono esta por fazer
		if m.Objetivo != "" {
			ts, err := e.reg.Tasks(m.ID)
			if err != nil {
				return "", err
			}
			if len(ts) == 0 {
				return quem + pedirObjetivo, nil
			}
		}
		return quem + pedirSituacao, nil
	}
	avisos, err := e.reg.Pendentes(a.ID)
	if err != nil {
		return "", err
	}
	nao, err := e.reg.EntregasNaoLidas(m.ID)
	if err != nil {
		return "", err
	}
	as, err := e.reg.Agentes(m.ID)
	if err != nil {
		return "", err
	}
	vivo := slices.ContainsFunc(as, func(x RegAgente) bool {
		return x.Papel == "ajudante" && x.DePe()
	})
	if len(avisos) == 0 && len(nao) == 0 && !vivo {
		return "", nil
	}
	return quem + pedirNovidades, nil
}

// ultimaUsada: a missão ativa usada por último, pelo que o registro guarda: a abertura do orquestrador, a última task
// pedida e a última fala do dono com pergunta aberta. A abertura conta desde o pedido (a sessão é gravada ali), não desde o
// olá: reabrir limpa o vivo_em. ID 0 = não há missão ativa.
// shortcut: conversa sem task nem pergunta, num orquestrador que já estava aberto, não deixa hora no registro; gravar a hora
// de cada fala do dono se a missão errada voltar.
func (e *espaco) ultimaUsada(ms []RegMissao) (ultima RegMissao, err error) {
	var quando time.Time
	for _, m := range ms {
		if m.Estado != "ativa" {
			continue
		}
		as, err := e.reg.Agentes(m.ID)
		if err != nil {
			return ultima, err
		}
		ts, err := e.reg.Tasks(m.ID)
		if err != nil {
			return ultima, err
		}
		ps, err := e.reg.Perguntas(m.ID, false)
		if err != nil {
			return ultima, err
		}
		horas := []string{m.CriadaEm}
		for _, t := range ts {
			horas = append(horas, t.CriadaEm)
		}
		for _, p := range ps {
			horas = append(horas, p.DonoFalouEm)
		}
		for _, a := range as {
			if a.Papel != "orquestrador" {
				continue
			}
			ss, err := e.reg.Sessoes(a.ID)
			if err != nil {
				return ultima, err
			}
			horas = append(horas, a.CriadoEm, a.VivoEm)
			for _, s := range ss {
				horas = append(horas, s.AbertaEm)
			}
		}
		for _, h := range horas {
			if t, err := time.Parse(time.RFC3339, h); err == nil && !t.Before(quando) { // empate: a de maior número
				ultima, quando = m, t
			}
		}
	}
	return ultima, nil
}

// missaoPara: a missão do pedido. antesDeCriar pode recusar a que ainda não existe.
func (n *Nucleo) missaoPara(e *espaco, p pedidoOrq, antesDeCriar func() error) (RegMissao, error) {
	nome := strings.Join(strings.Fields(p.Missao), " ")
	e.nomes.Lock()
	defer e.nomes.Unlock()
	ms, err := e.reg.Missoes()
	if err != nil {
		return RegMissao{}, err
	}
	if nome == "" {
		if m, err := e.ultimaUsada(ms); err != nil || m.ID != 0 {
			return m, err
		}
		if len(ms) > 0 { // não cria outra por cima das arquivadas: o app abre no Início
			return RegMissao{}, recusado("todas as missões deste projeto estão arquivadas: comece uma nova ou desarquive uma")
		}
	}
	for i := len(ms) - 1; i >= 0; i-- {
		m := ms[i]
		if missaoAtende(m, nome) {
			if p.Time != nil { // o mesmo pedido, repetido, não abre o time em dobro
				return m, recusado("nada foi aberto: já existe a missão %s com esse nome. Para começar outra, troque o nome", m.Codigo())
			}
			if m.Estado == estadoArquivada {
				return m, missaoArquivada(m.Num)
			}
			return m, nil
		}
	}
	if alvo := reAlvo.FindStringSubmatch(strings.ToUpper(nome)); alvo != nil && alvo[1] == "M" {
		return RegMissao{}, fmt.Errorf("a missão %s não existe", nome)
	}
	if nome == "" {
		nome = "Primeira missão"
	}
	if err := antesDeCriar(); err != nil {
		return RegMissao{}, err
	}
	m, err := e.reg.CriarMissao(nome, p.Objetivo)
	if err != nil {
		return m, err
	}
	return m, os.MkdirAll(e.dirMissao(m), 0o755)
}

// As frases fixas do briefing, que vêm depois do orquestrador.md.
const (
	briefingOnde  = "\n\n# Onde você está\nVocê é %s da missão M%v (%s), projeto %s. MCP: `%s`.\n"
	briefingAviso = "O servidor sabe quem você é e avisa sozinho quando um ajudante entrega ou morre: você não informa o seu nome, e ninguém manda SendMessage.\n" +
		"O aviso pode aparecer como \"Stop hook blocking error\": não é erro.\n"
	briefingReaberta = "Esta conversa foi reaberta: o que está abaixo é a situação de agora e vale mais que o que ela dizia antes.\n"
)

// briefing: o orquestrador.md mais onde a missão está agora. retomada: a sessão que continua ("" = conversa nova). memoria:
// o Modo dela para este agente. doTime: o que houve a contar ao abrir os membros.
func (n *Nucleo) briefing(e *espaco, m RegMissao, a RegAgente, antes []RegAgente, retomada, memoria string, doTime ...string) (string, error) {
	ts, err := e.reg.Tasks(m.ID)
	if err != nil {
		return "", err
	}
	nao, err := e.reg.EntregasNaoLidas(m.ID)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	c := n.config()
	b.WriteString(textoOrq(n.Exe, c.FilaLigada, n.decisorRoda(e), n.recusaNavegador(e, a) == nil, c.maisDeUmaConta(), memoria, e.Slug))
	fmt.Fprintf(&b, briefingOnde, a.Codigo(), m.Num, m.Nome, e.Caminho, n.nomeMCP())
	b.WriteString(briefingAviso)
	if retomada != "" {
		b.WriteString(briefingReaberta)
	}
	if m.Objetivo != "" {
		b.WriteString("\n## Objetivo da missão\n" + m.Objetivo + "\n")
	}
	q, err := e.quadro(m)
	if err != nil {
		return "", err
	}
	if frentes := q.resumo(n.horaLimite()); frentes != "" {
		b.WriteString("\n## Frentes\n" + frentes)
	}
	b.WriteString(n.timeDaMissaoTexto(e, m))
	for _, x := range doTime {
		if x != "" {
			b.WriteString(x + "\n")
		}
	}
	b.WriteString(n.workflowsNaAbertura(e))
	b.WriteString(n.timesNaAbertura(e))
	b.WriteString("\n## Tasks\n")
	if len(ts) == 0 {
		b.WriteString("Nenhuma ainda.\n")
	}
	linhas, feitas, abertos := e.tarefas(m, ts, q.Agentes, false)
	for _, l := range linhas {
		b.WriteString("- " + l + "\n")
	}
	if feitas > 0 {
		fmt.Fprintf(&b, "%d concluída(s) fora desta lista (c-status com concluidas: true).\n", feitas)
	}
	if len(abertos) > 0 {
		b.WriteString("Concluídas com ajudante aberto: " + strings.Join(abertos, ", ") + ".\n")
	}
	if len(nao) > 0 {
		b.WriteString("\n## Entregas que ninguém leu (c-result)\n")
		for _, ent := range nao {
			for _, t := range ts {
				if t.ID == ent.TaskID {
					fmt.Fprintf(&b, "- %s: entrega %d, %s\n", t.Codigo, ent.N, ent.Estado)
				}
			}
		}
	}
	titulo := "\n## Conversas anteriores desta missão (transcrições, só se precisar do histórico)\n"
	for _, x := range antes {
		if x.Papel != "orquestrador" {
			continue
		}
		ss, err := e.reg.Sessoes(x.ID)
		if err != nil {
			return "", err
		}
		for _, s := range ss {
			if s.Copia != "" && s.SessionID != retomada {
				b.WriteString(titulo + "- " + x.Codigo() + ": " + filepath.Join(e.dir, s.Copia) + "\n")
				titulo = ""
			}
		}
	}
	return noFimDoDono(b.String(), n.config().TextoInstrucoes), nil
}
