package main

// Task para um ajudante: criar (c-prepare-task), delegar (c-delegate) e reabrir a conversa de um que já acabou.

import (
	"cmp"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"
)

type argsPreparar struct {
	Pedido string `json:"pedido" jsonschema:"o pedido do dono, em uma ou poucas frases"`
}
type argsDelegar struct {
	ID     string   `json:"id" jsonschema:"id devolvido por c-prepare-task"`
	Task   string   `json:"task" jsonschema:"o task.md completo, no modelo devolvido por c-prepare-task"`
	Linha  string   `json:"linha,omitempty" jsonschema:"a da tabela, se o c-prepare-task a listou; sem ela, cli, modelo e effort são obrigatórios"`
	CLI    string   `json:"cli,omitempty" jsonschema:"chave do clis.json (ex.: claude)"`
	Modelo string   `json:"modelo,omitempty" jsonschema:"ex.: haiku, sonnet, opus"`
	Effort string   `json:"effort,omitempty" jsonschema:"low, medium, high, xhigh ou max"`
	Porque string   `json:"porque,omitempty" jsonschema:"o motivo, se trocar algo da linha"`
	Skills []string `json:"skills,omitempty" jsonschema:"para o ajudante carregar, além das da linha"`
	MCPs   []string `json:"mcps,omitempty" jsonschema:"MCPs que o ajudante precisa além dos que todos levam; o c-prepare-task os lista"`
	Pasta  string   `json:"pasta,omitempty" jsonschema:"caminho completo da cópia de trabalho (git worktree) em que ele abre; vazio: a do projeto"`
	Etapa  string   `json:"etapa,omitempty" jsonschema:"F3.2: a etapa a que a task pertence; vazio: avulsa ou, se redelegada, a mesma"`
	// sem o decisor não é conferida; serve para o que o dono pediu não trocar de IA no teto do Claude (fila_teto.go)
	Dono string `json:"dono,omitempty" jsonschema:"a frase do dono, só se foi ele quem pediu a cli, o modelo ou o effort"`
}

// argsDelegarDecisor: os mesmos campos, na mesma ordem, como o orquestrador os vê com o decisor ligado.
type argsDelegarDecisor struct {
	ID     string   `json:"id" jsonschema:"id devolvido por c-prepare-task"`
	Task   string   `json:"task" jsonschema:"o task.md completo, no modelo devolvido por c-prepare-task"`
	Linha  string   `json:"linha,omitempty" jsonschema:"quem escolhe é o decisor: só se o dono pediu (com dono) ou depois que ele falhar nesta task"`
	CLI    string   `json:"cli,omitempty" jsonschema:"só se o dono pediu (com dono): chave do clis.json"`
	Modelo string   `json:"modelo,omitempty" jsonschema:"só se o dono pediu (com dono)"`
	Effort string   `json:"effort,omitempty" jsonschema:"só se o dono pediu (com dono): low, medium, high, xhigh ou max"`
	Porque string   `json:"porque,omitempty" jsonschema:"o motivo, se o decisor falhou e você troca algo da linha que escolheu"`
	Skills []string `json:"skills,omitempty" jsonschema:"para o ajudante carregar, além das da linha"`
	MCPs   []string `json:"mcps,omitempty" jsonschema:"MCPs que o ajudante precisa além dos que todos levam; o c-prepare-task os lista"`
	Pasta  string   `json:"pasta,omitempty" jsonschema:"caminho completo da cópia de trabalho (git worktree) em que ele abre; vazio: a do projeto"`
	Etapa  string   `json:"etapa,omitempty" jsonschema:"F3.2: a etapa a que a task pertence; vazio: avulsa ou, se redelegada, a mesma"`
	Dono   string   `json:"dono,omitempty" jsonschema:"a frase em que o dono cita a linha, a cli, o modelo ou o effort que pediu, copiada da conversa; o compasso confere"`
}

func (n *Nucleo) preparar(c chamador, a argsPreparar) (string, error) {
	if strings.TrimSpace(a.Pedido) == "" {
		return "", errors.New("pedido vazio")
	}
	moldes, err := n.clisAbertas(c.e.dir)
	if err != nil {
		return "", err
	}
	t, err := c.e.reg.CriarTask(c.m.ID, c.a.ID, a.Pedido)
	if err != nil {
		return "", err
	}
	n.atualizarMissao(c.e, c.m.ID)
	aperto := "A fila está desligada: veja a memória e o processador antes de abrir vários."
	if n.config().FilaLigada {
		aperto = "Com o computador apertado, o ajudante espera numa fila e abre sozinho."
	}
	tab := n.tabela(c.e.Caminho)
	campos, linhas := ", cli, modelo, effort", listaLinhas(tab)
	if len(n.servicosDoDecisor(tab)) > 0 {
		campos, linhas = "", textoDecisor
	} else if linhas != "" {
		campos = ", linha"
	}
	return noFimDoDono(fmt.Sprintf("id: %s\n\nEscreva a task no modelo abaixo (troque cada parêntese pelo conteúdo; caminhos completos) e chame "+
		"c-delegate(id, task%s; etapa, se for de uma frente). CLIs: %s. %s\n%s\n%s",
		t.Codigo, campos, nomesCLI(moldes), aperto, linhas+n.textoMCPsPedidaveis(c.e, claudeDe(c.a)), strings.ReplaceAll(modeloTask, "{{ID}}", t.Codigo)),
		n.config().TextoModeloTask), nil
}

func nomesCLI(moldes map[string]string) string {
	return strings.Join(slices.Sorted(maps.Keys(moldes)), ", ")
}

// moldeDe lê o molde da CLI no clis.json, já partido em argumentos.
func moldeDe(dir, cli string) ([]string, error) {
	moldes, err := lerCLIs(dir)
	if err != nil {
		return nil, err
	}
	molde, ok := moldes[cli]
	if !ok {
		return nil, fmt.Errorf("cli %q não está no clis.json. Use: %s", cli, nomesCLI(moldes))
	}
	partes, err := partir(molde)
	if err != nil {
		return nil, fmt.Errorf("clis.json, %q: %w", cli, err)
	}
	return partes, nil
}

// moldeAberto: o moldeDe de uma CLI com que se pode abrir agora.
func (n *Nucleo) moldeAberto(dir, cli string) ([]string, error) {
	partes, err := moldeDe(dir, cli)
	if err == nil {
		err = n.cliBarrada(partes[0])
	}
	return partes, err
}

// delegar é o c-delegate: delega e, se outra missão já mexe nos mesmos arquivos, avisa na resposta.
func (n *Nucleo) delegar(c chamador, a argsDelegar) (string, error) {
	txt, err := n.delegarTask(c, a)
	if falhou := (*decisorFalhou)(nil); errors.As(err, &falhou) { // não é erro do pedido: é a vez de o orquestrador escolher
		return falhou.texto, nil
	}
	if err != nil {
		return "", err
	}
	aviso, err := c.e.avisoArquivos(c.m, a.Task)
	if err != nil { // a delegação já foi feita: o erro aparece, sem a desfazer
		aviso = "Não consegui conferir se outra missão mexe nos mesmos arquivos: " + err.Error()
	}
	if aviso != "" {
		txt += "\n" + aviso
	}
	return txt, nil
}

func (n *Nucleo) delegarTask(c chamador, a argsDelegar) (string, error) {
	if strings.TrimSpace(a.Task) == "" {
		return "", errors.New("task vazia")
	}
	t, err := c.task(a.ID)
	if err != nil {
		return "", err
	}
	et, err := c.e.etapaDaTask(c.m, t, a.Etapa)
	if err != nil {
		return "", err
	}
	passo, anexo, lembrete, err := c.passoDaTask(t, et)
	if err != nil {
		return "", err
	}
	// antes do decisor: nome errado recusaria a delegação de qualquer jeito
	pasta, err := n.pastaPedida(c.e.Caminho, a.Pasta)
	if err != nil {
		return "", err
	}
	mcps, err := n.pedirMCPs(c.e, claudeDe(c.a), cmp.Or(pasta, c.e.Caminho), a.MCPs)
	if err != nil {
		return "", err
	}
	r, tab, err := n.quemFaz(c, t, a, passo)
	if err != nil {
		return "", err
	}
	d := delegacao{t: t, et: et, texto: a.Task + anexo, r: r, pasta: pasta, mcps: mcps, recibo: recibo(r, tab), lembrete: lembrete}
	d.marca, d.semMarca = marcaNoTeto(tab, r, passo, mcps, a.Dono)
	txt, fim, err := n.abrirEscolhido(c, d)
	if err != nil {
		return "", err
	}
	return txt + fim, nil
}

// delegacao: a task com a escolha pronta, venha ela do c-delegate ou de um time (times_abrir.go).
type delegacao struct {
	t     RegTask
	et    RegEtapa // a que a task fica pertencendo; zero = avulsa
	texto string   // o task.md inteiro
	r     Resolvido
	pasta string // vazio: a do projeto
	mcps  []string
	// com o que ele abre no Codex se o Claude estiver no teto, ou por que a marca da tabela não vale; os dois vazios: espera
	marca            *NoTeto
	semMarca         string
	recibo, lembrete string // o que a resposta conta da escolha e das pausas abertas
}

// abrirEscolhido confere se dá para abrir e põe o ajudante na fila ou abre já. Recusado antes de o ajudante nascer, a task fica
// como estava. fim é o que a resposta diz além de ele estar abrindo ou na fila.
func (n *Nucleo) abrirEscolhido(c chamador, d delegacao) (txt, fim string, err error) {
	t, r, pasta := d.t, d.r, d.pasta
	partes, err := n.moldeAberto(c.e.dir, r.CLI)
	if err != nil {
		return "", "", err
	}
	switch claude := ehClaude(partes[0]); {
	case claude && !reModelo.MatchString(r.Modelo):
		return "", "", fmt.Errorf("modelo %q não existe. Use haiku, sonnet, opus, fable, best, opusplan ou default (com [1m] no fim, se quiser), ou um id completo claude-...", r.Modelo)
	case claude && !slices.Contains(esforcos, r.Effort):
		return "", "", fmt.Errorf("effort %q não existe. Use %s", r.Effort, strings.Join(esforcos, ", "))
	case !reToken.MatchString(r.Modelo) || !reToken.MatchString(r.Effort):
		return "", "", fmt.Errorf("modelo %q ou effort %q inválido", r.Modelo, r.Effort)
	}
	contas, err := n.contasDoOrq(c.e, c.a) // o ajudante segue as da missão, mude o dono o que mudar no projeto
	if err != nil {
		return "", "", err
	}
	if ehCodex(partes[0]) {
		if err := n.examinar(pedidoExame{c.e, c.a.Terminal, contas.conta(usoCodex), cmp.Or(pasta, c.e.Caminho), r.Modelo, r.Effort}); err != nil {
			return "", "", err
		}
	}
	if ehClaude(partes[0]) {
		if err := n.contaPronta(usoClaude, contas.Claude, ""); err != nil {
			return "", "", err
		}
	}
	if c.a.Terminal == "wt" && n.Abridor == nil {
		return "", "", errors.New("este servidor não tem abridor de terminal wt")
	}
	if err := c.e.jaNaFila(t); err != nil {
		return "", "", err
	}
	cfg, semCodex := n.config(), ""
	teto := ehClaude(partes[0]) && n.tetoAgora(cfg, contas.conta(usoClaude)).cheio()
	if ehClaude(partes[0]) { // a marca vai com ele mesmo com folga: o teto pode chegar enquanto ele espera a memória
		r.NoTeto, semCodex = d.marca, d.semMarca
	}
	switch {
	case !teto || !cfg.passaParaCodex():
		semCodex = ""
	case r.NoTeto != nil: // perguntado já, para a fila decidir na hora; a recusa é ela que conta
		_ = n.examinar(pedidoExame{c.e, c.a.Terminal, contas.conta(usoCodex), cmp.Or(pasta, c.e.Caminho), r.NoTeto.Modelo, r.NoTeto.Effort})
	case semCodex != "":
		semCodex = " O dono marcou o Codex para essa hora, mas este não troca: " + semCodex + "."
	}
	novo := RegNovoAgente{Slug: c.e.Slug, Terminal: c.a.Terminal, CLI: r.CLI, Modelo: r.Modelo, Effort: r.Effort, Conta: contas.id(iaDoExe(partes[0]))}
	gravar := func(aj RegAgente) error { // só com a delegação aceita: recusada, a task fica onde estava
		if d.et.ID != t.EtapaID {
			if err := c.e.reg.LigarTask(t.ID, d.et.ID); err != nil {
				return err
			}
		}
		if err := gravarGuardando(filepath.Join(c.e.dirTask(c.m, t), "task.md"), d.texto); err != nil {
			return err
		}
		return n.guardarEscolha(c, t, aj, r, pasta, contas.Codex, d.mcps)
	}
	fim = d.recibo + n.ignorados(c.e.Caminho, cmp.Or(pasta, c.e.Caminho), partes[0]) + d.lembrete
	if ehCodex(partes[0]) && len(r.Skills)+len(d.mcps) > 0 {
		fim += "\nAs skills e os mcps pedidos são do Claude e não vão: o Codex abre com os que o dono tem nele."
	}
	if pasta != "" {
		fim = "\nEle trabalha em " + pasta + "." + fim
	}
	if cfg.FilaLigada || teto || ehCodex(partes[0]) { // os limites seguram mesmo com a fila do computador desligada
		txt, err := n.delegarNaFila(c, t, novo, gravar, semCodex)
		return txt, fim, err
	}
	aj, v, err := n.abrirAgente(c.e, func() (RegAgente, error) { return c.e.reg.Delegar(t.ID, c.a.ID, novo) })
	if err != nil {
		return "", "", err
	}
	err = gravar(aj)
	n.atualizarMissao(c.e, c.m.ID)
	if err != nil {
		n.falhou(c.e, aj.ID, v, "nao_abriu")
		return "", "", err
	}
	if err := n.lancar(c.e, c.m, t, aj, v, partes); err != nil {
		return "", "", err
	}
	return n.textoAbrindo(c.e, aj, t), fim, nil
}

func (n *Nucleo) textoAbrindo(e *espaco, aj RegAgente, t RegTask) string {
	return fmt.Sprintf("%s abrindo para %s (%s). O aviso da entrega chega sozinho: não fique consultando.",
		aj.Codigo(), t.Codigo, n.comQue(e, aj))
}

// lancar monta o comando do ajudante que acabou de virar "abrindo" e manda abrir o terminal, sem esperar por ele. No erro
// ele já ficou "falhou", com aviso.
func (n *Nucleo) lancar(e *espaco, m RegMissao, t RegTask, aj RegAgente, v *aberturaAgente, partes []string) error {
	abrir := n.abrirNoApp
	if aj.Terminal == "wt" {
		abrir = n.Abridor.Abrir
	}
	ab := n.aberturaDe(e, m, aj, filepath.Join(e.dirTask(m, t), aj.Codigo()))
	var cmd Comando
	var err error
	if ehClaude(partes[0]) { // de novo, porque pode ter esperado na fila; no Codex, quem confere é o sessaoCodex
		err = n.contaPronta(usoClaude, aj.Conta, "")
	}
	if err == nil {
		cmd, err = n.comandoAjudante(e, t, ab, partes, retomada{})
	}
	if err != nil {
		n.falhou(e, aj.ID, v, motivoDeNaoAbrir(err))
		return err
	}
	n.fundo(func() {
		if ehClaude(cmd.Exe) {
			l, _ := n.ligarMemoria(e, ab)
			cmd = l.no(cmd)
		}
		if err := abrir(cmd, ab); err != nil {
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "nao_abriu", "agente": aj.SessaoNome, "task": t.Codigo, "erro": err.Error()})
			n.falhou(e, aj.ID, v, "nao_abriu")
		}
	})
	return nil
}

// reabrirAjudante continua a conversa de um ajudante encerrado, no app: mesmo agente, modelo e effort, sem pergunta
// inicial e sem tocar no task.md. Tudo é conferido antes de o registro mudar, porque reabrir mexe também na task.
func (n *Nucleo) reabrirAjudante(e *espaco, id int64) (RegAgente, error) {
	return n.voltarAjudante(e, id, false)
}

// voltarAjudante reabre o ajudante encerrado ou o pausado. seguir = o orquestrador pede que o pausado siga com a task.
func (n *Nucleo) voltarAjudante(e *espaco, id int64, seguir bool) (RegAgente, error) {
	aj, err := e.reg.Agente(id)
	if err != nil {
		return aj, err
	}
	m, err := e.reg.Missao(aj.MissaoID)
	if err != nil {
		return aj, err
	}
	if m.Estado == estadoArquivada { // antes das outras recusas, que mandariam fazer o que não resolve
		return aj, missaoArquivada(m.Num)
	}
	as, err := e.reg.Agentes(m.ID)
	if err != nil {
		return aj, err
	}
	switch atual := orqAtual(as); {
	case aj.Papel == "orquestrador" && aj.ID != atual.ID:
		return aj, recusado("%s é um orquestrador anterior da M%d e não reabre; o atual é o %s", aj.Codigo(), m.Num, atual.Codigo())
	case aj.Papel == "orquestrador":
		return aj, recusado("%s é o orquestrador da M%d: reabra a missão, não o ajudante", aj.Codigo(), m.Num)
	case aj.DePe():
		return aj, recusado("%s já está aberto", aj.Codigo())
	}
	if i := slices.IndexFunc(as, func(x RegAgente) bool {
		return x.TaskID == aj.TaskID && x.DePe()
	}); i >= 0 {
		return aj, recusado("a task está com o %s", as[i].Codigo())
	}
	t, err := e.reg.Task(aj.TaskID)
	if err != nil {
		return aj, err
	}
	moldes, err := lerCLIs(e.dir)
	if err != nil {
		return aj, err
	}
	partes, err := partir(moldes[aj.CLI])
	if err != nil || !ehClaude(partes[0]) {
		return aj, recusado("%s usa a CLI %q, e só o claude volta a uma conversa", aj.Codigo(), aj.CLI)
	}
	if err := n.cliBarrada(partes[0]); err != nil {
		return aj, err
	}
	volta, err := n.paraRetomar(e, aj)
	if errors.Is(err, sql.ErrNoRows) {
		return aj, recusado("%s não tem conversa gravada para continuar", aj.Codigo())
	} else if err != nil {
		return aj, err
	}
	if _, err := e.pastaParaAbrir(aj); err != nil {
		return aj, err
	}
	if _, err := n.agenteDoAjudante(claudeDe(aj), e.Caminho, filepath.Join(e.dirTask(m, t), aj.Codigo())); err != nil {
		return aj, err
	}
	if err := n.semApp(); err != nil {
		return aj, err
	}
	var antes antesDaPausa
	if aj.Pausado() {
		if antes, err = n.lerAntesDaPausa(e, aj, &volta); err != nil {
			return aj, err
		}
		volta.segue = seguir
	}
	aj, v, err := n.abrirAgente(e, func() (RegAgente, error) { return e.reg.Reabrir(id, "app") })
	if err != nil {
		return aj, err
	}
	if volta.pausa {
		n.herdarDaPausa(v, antes, seguir)
	}
	ab := n.aberturaDe(e, m, aj, filepath.Join(e.dirTask(m, t), aj.Codigo()))
	cmd, err := n.comandoAjudante(e, t, ab, partes, volta)
	if err == nil {
		l, _ := n.ligarMemoria(e, ab)
		err = n.abrirNoApp(l.no(cmd), ab)
	}
	if err != nil {
		n.falhou(e, id, v, motivoDeNaoAbrir(err))
	}
	return aj, err
}
