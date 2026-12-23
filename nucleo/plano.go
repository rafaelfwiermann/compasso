package main

// Frentes: situação de cada etapa, o que a árvore, o c-status e o briefing mostram, o c-plan e o missao.md gerado.

import (
	"cmp"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ---------- situação ----------

const (
	sitAFazer    = "a fazer"
	sitAndando   = "andando"
	sitTravou    = "travou"
	sitEsperando = "esperando você"
	sitConferir  = "conferir"
	sitFeita     = "feita"
	sitCancelada = "cancelada"
)

// situacaoEtapa calcula a situação e a task que a explica (nil = nenhuma). Valendo mais de um caso, vence o primeiro:
//  1. cancelada (gravado)
//  2. feita (gravado)
//  3. esperando você: há pergunta aberta na etapa
//  4. travou: há task blocked, failed ou sem entrega que ninguém refez
//  5. andando: há task delegada
//  6. conferir: há task, e as que valem estão todas entregues (done)
//  7. a fazer: sem task, ou com task ainda só preparada
//
// A pausa de workflow abre com a etapa já fechada, e vence o 1 e o 2.
func situacaoEtapa(e RegEtapa, ps []RegPergunta) (string, *RegEtapaTask) {
	if e.pausada(ps) {
		return sitEsperando, nil
	}
	switch e.Estado {
	case "cancelada":
		return sitCancelada, nil
	case "feita":
		return sitFeita, nil
	}
	var travada, delegada, feita *RegEtapaTask
	pendente := false
	for i := range e.Tasks {
		t := &e.Tasks[i]
		if refeita(*t, e.Tasks) {
			continue
		}
		switch t.Estado {
		case "blocked", "failed", "sem_entrega":
			travada = t
		case "delegada":
			delegada = t
		case "done":
			feita = t
		default:
			pendente = true
		}
	}
	if slices.ContainsFunc(ps, func(p RegPergunta) bool { return p.EtapaID == e.ID && p.Aberta() }) {
		if delegada != nil {
			return sitEsperando, delegada
		}
		return sitEsperando, travada
	}
	switch {
	case travada != nil:
		return sitTravou, travada
	case delegada != nil:
		return sitAndando, delegada
	case feita != nil && !pendente:
		return sitConferir, feita
	}
	return sitAFazer, nil
}

// refeita: a task deu problema e outra da mesma etapa foi criada depois dele (a tentativa nova), que passa a valer. A que
// já existia quando o problema apareceu corre em paralelo e não o esconde.
func refeita(t RegEtapaTask, todas []RegEtapaTask) bool {
	quando := t.Atualizada
	switch t.Estado {
	case "blocked", "failed":
		if t.Entrega != nil {
			quando = t.Entrega.Em
		}
	case "sem_entrega":
	default:
		return false
	}
	q, err := time.Parse(time.RFC3339, quando)
	if err != nil {
		return false
	}
	return slices.ContainsFunc(todas, func(u RegEtapaTask) bool {
		c, err := time.Parse(time.RFC3339, u.CriadaEm)
		return err == nil && u.Num > t.Num && !c.Before(q)
	})
}

// ---------- quadro: a missão lida do banco ----------

type quadro struct {
	M         RegMissao
	Frentes   []RegFrente
	Perguntas []RegPergunta // todas
	Agentes   []RegAgente
	// só para o missao.md
	Avulsas []RegEtapaTask
	Planos  map[int]bool // frentes com F<n>.md
}

func (e *espaco) quadro(m RegMissao) (q quadro, err error) {
	q.M = m
	if q.Frentes, err = e.reg.Frentes(m.ID); err != nil {
		return q, err
	}
	if q.Perguntas, err = e.reg.Perguntas(m.ID, false); err != nil {
		return q, err
	}
	q.Agentes, err = e.reg.Agentes(m.ID)
	return q, err
}

func (e *espaco) arqPlano(m RegMissao, num int) string {
	return filepath.Join(e.dirMissao(m), "frentes", fmt.Sprintf("F%d.md", num))
}

// agente da task: o que está de pé ou o último. ID 0 = nunca teve.
func (q quadro) agente(t *RegEtapaTask) (a RegAgente) {
	if t == nil {
		return a
	}
	for _, x := range q.Agentes {
		if x.TaskID != t.ID {
			continue
		}
		if x.Estado == "vivo" || x.Estado == "abrindo" {
			return x
		}
		if x.ID > a.ID {
			a = x
		}
	}
	return a
}

// contagem: etapas feitas e quantas valem (sem as canceladas); concluida = há etapas e nenhuma aberta nem
// com pausa à espera do dono.
func contagem(f RegFrente, ps []RegPergunta) (feitas, total int, concluida bool) {
	concluida = len(f.Etapas) > 0
	for _, et := range f.Etapas {
		concluida = concluida && !et.pausada(ps)
		switch et.Estado {
		case "cancelada":
			continue
		case "feita":
			feitas++
		default:
			concluida = false
		}
		total++
	}
	return feitas, total, concluida
}

// umaLinha junta quebras e espaços e corta em max caracteres.
func umaLinha(s string, max int) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > max {
		return string(r[:max-1]) + "…"
	}
	return s
}

func quandoCurto(ts string) string {
	t, err := time.Parse(time.RFC3339, ts)
	if err != nil {
		return ts
	}
	return t.Format("02/01 15:04")
}

// ---------- árvore ----------

type arvoreEtapa struct {
	Codigo   string `json:"codigo"`
	Nome     string `json:"nome"`
	Situacao string `json:"situacao"`
	Agente   int64  `json:"agente,omitempty"`
}

type arvoreFrente struct {
	Codigo string        `json:"codigo"`
	Nome   string        `json:"nome"`
	Parada bool          `json:"parada"`
	Etapas []arvoreEtapa `json:"etapas"`
}

type arvorePergunta struct {
	Codigo   string `json:"codigo"`
	Texto    string `json:"texto"`
	VenceEm  string `json:"vence_em,omitempty"`
	Por      string `json:"por"`
	SoDono   bool   `json:"so_dono"`             // vai sempre: é por ele que a tela sabe que os dois de baixo existem
	Resposta string `json:"resposta,omitempty"`  // o que valeu, na decidida pelo prazo
	NaoVista bool   `json:"nao_vista,omitempty"` // o prazo decidiu, e o dono ainda não falou com o orquestrador
	Tipo     string `json:"tipo,omitempty"`      // pausa ou workflow (POST /api/pergunta/ok); vazio = pergunta comum
}

// arvoreFrentes: as frentes e, das perguntas, as abertas e as decididas pelo prazo (o app avisa estas).
func (e *espaco) arvoreFrentes(m RegMissao) ([]arvoreFrente, []arvorePergunta, error) {
	q, err := e.quadro(m)
	if err != nil {
		return nil, nil, err
	}
	fs, ps := q.arvore()
	return fs, ps, nil
}

func (q quadro) arvore() ([]arvoreFrente, []arvorePergunta) {
	fs, ps := []arvoreFrente{}, []arvorePergunta{}
	for _, f := range q.Frentes {
		af := arvoreFrente{Codigo: f.Codigo(), Nome: f.Nome, Parada: f.Parada, Etapas: []arvoreEtapa{}}
		for _, et := range f.Etapas {
			s, t := situacaoEtapa(et, q.Perguntas)
			af.Etapas = append(af.Etapas, arvoreEtapa{et.Codigo(), et.Nome, s, q.agente(t).ID})
		}
		fs = append(fs, af)
	}
	for _, p := range q.Perguntas {
		if p.Aberta() || p.Por == "prazo" {
			ap := arvorePergunta{Codigo: p.Codigo(), Texto: p.Texto, Por: p.Por, SoDono: p.SoDono, NaoVista: p.NaoVista()}
			if p.Aberta() {
				ap.VenceEm = p.VenceEm
			} else {
				ap.Resposta = p.Resposta
			}
			if p.Tipo != "pergunta" {
				ap.Tipo = p.Tipo
			}
			ps = append(ps, ap)
		}
	}
	return fs, ps
}

// ---------- resumo (c-status e briefing) ----------

// resumoFrentes: uma linha por frente aberta, as perguntas abertas ou decididas sem o dono saber e quantas frentes já
// acabaram. "" = nada disso.
func (e *espaco) resumoFrentes(m RegMissao, agora time.Time) (string, error) {
	q, err := e.quadro(m)
	if err != nil {
		return "", err
	}
	return q.resumo(agora), nil
}

func (q quadro) resumo(agora time.Time) string {
	var b strings.Builder
	concluidas := 0
	for _, f := range q.Frentes {
		feitas, total, concluida := contagem(f, q.Perguntas)
		if concluida {
			concluidas++
			continue
		}
		fmt.Fprintf(&b, "%s %s (%d de %d)", f.Codigo(), umaLinha(f.Nome, 80), feitas, total)
		if f.Parada {
			b.WriteString(" · parada\n")
			continue
		}
		var agora []string
		proxima := ""
		for _, et := range f.Etapas {
			s, t := situacaoEtapa(et, q.Perguntas)
			linha := et.Codigo() + " " + umaLinha(et.Nome, 50) + ": " + s
			if a := q.agente(t); a.ID != 0 {
				linha += " (" + a.Codigo() + ")"
			}
			switch s {
			case sitFeita, sitCancelada:
			case sitAFazer:
				if proxima == "" {
					proxima = linha
				}
			default:
				agora = append(agora, linha)
			}
		}
		if len(agora) == 0 && proxima != "" {
			agora = []string{proxima}
		}
		if len(agora) == 0 {
			agora = []string{"sem etapas"}
		}
		b.WriteString(" · " + strings.Join(agora, "; ") + "\n")
	}
	for _, p := range q.Perguntas {
		if p.Aberta() {
			fmt.Fprintf(&b, "pergunta aberta %s (%s): %s\n", p.Codigo(), p.situacaoPrazo(agora), umaLinha(p.Texto, 120))
		} else if p.NaoVista() {
			fmt.Fprintf(&b, "decidida pelo prazo, conte ao dono: %s %s → %s\n", p.Codigo(), umaLinha(p.Texto, 120), umaLinha(p.Resposta, 120))
		}
	}
	if concluidas > 0 {
		fmt.Fprintf(&b, "%d frente(s) concluída(s), no missao.md.\n", concluidas)
	}
	return b.String()
}

// frenteInteira é o c-status(frente): etapas com critério, tasks, entregas e as perguntas dela.
func (e *espaco) frenteInteira(m RegMissao, codigo string) (string, error) {
	q, err := e.quadro(m)
	if err != nil {
		return "", err
	}
	f, err := q.frente(codigo)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	feitas, total, _ := contagem(f, q.Perguntas)
	fmt.Fprintf(&b, "%s %s (%d de %d)", f.Codigo(), umaLinha(f.Nome, 120), feitas, total)
	if f.Parada {
		b.WriteString(" · parada")
	}
	b.WriteString("\n")
	if arq := e.arqPlano(m, f.Num); existe(arq) {
		b.WriteString("plano: " + arq + "\n")
	}
	b.WriteString(f.cabecaWorkflow())
	q.etapas(&b, f, true)
	for _, p := range q.Perguntas {
		if slices.ContainsFunc(f.Etapas, func(et RegEtapa) bool { return et.ID == p.EtapaID }) {
			b.WriteString(q.linhaPergunta(p) + "\n")
		}
	}
	return b.String(), nil
}

func existe(arq string) bool {
	_, err := os.Stat(arq)
	return err == nil
}

var (
	reFrente = regexp.MustCompile(`^[Ff]?([0-9]+)$`)
	reEtapa  = regexp.MustCompile(`^[Ff]?([0-9]+)\.([0-9]+)$`)
)

// frente acha a F<n> pelo código.
func (q quadro) frente(codigo string) (RegFrente, error) {
	codigo = strings.TrimSpace(codigo)
	m := reFrente.FindStringSubmatch(codigo)
	if m == nil {
		return RegFrente{}, fmt.Errorf("frente %q: use o código da frente, como F3 (o ponto é da etapa)", codigo)
	}
	num, _ := strconv.Atoi(m[1])
	var ha []string
	for _, f := range q.Frentes {
		if f.Num == num {
			return f, nil
		}
		ha = append(ha, f.Codigo())
	}
	if len(ha) == 0 {
		return RegFrente{}, fmt.Errorf("a missão M%d ainda não tem frente: crie com c-plan sem o campo frente", q.M.Num)
	}
	return RegFrente{}, fmt.Errorf("a missão M%d não tem F%d; há: %s", q.M.Num, num, strings.Join(ha, ", "))
}

// acharEtapa acha a etapa pelo código F3.2 (c-delegate e c-step).
func (e *espaco) acharEtapa(m RegMissao, codigo string) (RegEtapa, error) {
	p := reEtapa.FindStringSubmatch(strings.TrimSpace(codigo))
	if p == nil {
		return RegEtapa{}, fmt.Errorf("etapa %q: use o código da etapa, como F3.2", codigo)
	}
	q, err := e.quadro(m)
	if err != nil {
		return RegEtapa{}, err
	}
	f, err := q.frente(p[1])
	if err != nil {
		return RegEtapa{}, err
	}
	num, _ := strconv.Atoi(p[2])
	var ha []string
	for _, et := range f.Etapas {
		if et.Num == num {
			return et, nil
		}
		ha = append(ha, et.Codigo()+" "+et.Nome)
	}
	return RegEtapa{}, fmt.Errorf("%s não tem a etapa %d; há: %s", f.Codigo(), num, cmp.Or(strings.Join(ha, "; "), "nenhuma"))
}

// ---------- c-plan ----------

type argsEtapa struct {
	Nome   string `json:"nome" jsonschema:"o resultado que o dono reconhece, em uma linha"`
	Pronto string `json:"pronto,omitempty" jsonschema:"como se sabe que está pronta"`
}

type argsPlano struct {
	Frente string      `json:"frente,omitempty" jsonschema:"F3 para mudar essa frente; vazio cria uma nova"`
	Nome   string      `json:"nome,omitempty" jsonschema:"nome da frente; obrigatório ao criar"`
	Plano  string      `json:"plano,omitempty" jsonschema:"texto do plano; a versão anterior é guardada"`
	Etapas []argsEtapa `json:"etapas,omitempty" jsonschema:"a lista inteira, na ordem; a de mesmo nome mantém estado e tasks, a que sumir é cancelada"`
	Parada *bool       `json:"parada,omitempty" jsonschema:"true: guarda para depois; false: retoma"`

	Workflow  string   `json:"workflow,omitempty" jsonschema:"nome do workflow a usar numa frente nova; as etapas saem dele"`
	Respostas []string `json:"respostas,omitempty" jsonschema:"às perguntas do workflow, na ordem; vazio = o padrão dela"`
}

const maxNome = 120

func conferirNome(oque, nome string) (string, error) {
	nome = strings.Join(strings.Fields(nome), " ")
	if n := len([]rune(nome)); n > maxNome {
		return "", fmt.Errorf("%s com %d caracteres: use até %d e ponha o detalhe no plano", oque, n, maxNome)
	}
	return nome, nil
}

// planejar é o c-plan: cria ou muda a frente, grava o texto do plano e refaz o missao.md.
func (n *Nucleo) planejar(c chamador, a argsPlano) (string, error) {
	p := RegPlano{Parada: a.Parada}
	var err error
	if p.Nome, err = conferirNome("nome da frente", a.Nome); err != nil {
		return "", err
	}
	vistas := map[string]int{}
	for i, et := range a.Etapas {
		nome, err := conferirNome(fmt.Sprintf("etapa %d", i+1), et.Nome)
		if err != nil {
			return "", err
		}
		if nome == "" {
			return "", fmt.Errorf("etapa %d sem nome: preencha etapas[%d].nome", i+1, i)
		}
		// mesma regra do registro (EqualFold)
		for outro, j := range vistas {
			if strings.EqualFold(outro, nome) {
				return "", fmt.Errorf("etapas %d e %d têm o mesmo nome %q: dê nomes diferentes", j, i+1, nome)
			}
		}
		vistas[nome] = i + 1
		p.Etapas = append(p.Etapas, RegEtapaPlano{Nome: nome, Pronto: strings.TrimSpace(et.Pronto)})
	}
	plano := strings.TrimSpace(a.Plano)
	if err := n.planoDoWorkflow(c, a, &p); err != nil {
		return "", err
	}

	var f RegFrente
	verbo := "criada"
	if strings.TrimSpace(a.Frente) == "" {
		if p.Nome == "" {
			return "", errors.New("frente nova precisa de nome: preencha nome (para mudar uma que existe, passe frente, como F3)")
		}
		f, err = c.e.reg.CriarFrente(c.m.ID, p)
	} else {
		var q quadro
		if q, err = c.e.quadro(c.m); err != nil {
			return "", err
		}
		if f, err = q.frente(a.Frente); err != nil {
			return "", err
		}
		if p.Nome == "" && p.Parada == nil && len(p.Etapas) == 0 && plano == "" {
			return "", fmt.Errorf("nada a mudar em %s: passe nome, plano, etapas ou parada", f.Codigo())
		}
		if err := q.mantemPausas(f, p.Etapas); err != nil {
			return "", err
		}
		verbo = "atualizada"
		f, err = c.e.reg.MudarFrente(f.ID, p)
	}
	if err != nil {
		return "", err
	}
	defer n.publicar(Evento{Tipo: "frente", WS: c.e.ID})
	defer n.atualizarMissao(c.e, c.m.ID)
	if plano != "" {
		if err := gravarPlano(c.e.arqPlano(c.m, f.Num), plano+"\n"); err != nil {
			return "", fmt.Errorf("%s foi %s, mas o texto do plano não foi gravado; chame c-plan(frente: %q, plano) de novo: %w",
				f.Codigo(), verbo, f.Codigo(), err)
		}
	}
	txt, err := c.e.frenteInteira(c.m, f.Codigo())
	if err != nil {
		return "", err
	}
	var canceladas []string
	for _, et := range f.Etapas {
		if et.Estado == "cancelada" && slices.ContainsFunc(p.Etapas, func(x RegEtapaPlano) bool { return strings.EqualFold(x.Nome, et.Nome) }) {
			canceladas = append(canceladas, et.Codigo())
		}
	}
	if len(canceladas) > 0 {
		txt += "Atenção: " + strings.Join(canceladas, ", ") + " está no plano mas continua cancelada. Para voltar, reabra com c-step (estado aberta).\n"
	}
	return f.Codigo() + " " + verbo + ".\n" + txt + f.comoComecar(p.Workflow), nil
}

// gravarPlano grava o F<n>.md; o anterior, se mudou, vira F<n>-<i>.md.
func gravarPlano(arq, texto string) error {
	velho, err := os.ReadFile(arq)
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return err
	case string(velho) == texto:
		return nil
	default:
		base := strings.TrimSuffix(arq, ".md")
		i := 1
		for existe(fmt.Sprintf("%s-%d.md", base, i)) {
			i++
		}
		if err := os.Rename(arq, fmt.Sprintf("%s-%d.md", base, i)); err != nil {
			return err
		}
	}
	return gravarAtomico(arq, texto)
}

// ---------- missao.md ----------

const marcaNotas = "<!-- compasso: o que estiver abaixo desta linha é mantido -->"

var muMissaoMD sync.Mutex // ler o banco e gravar numa ordem só: o mais velho não passa por cima do mais novo

// atualizarMissao refaz o missao.md. Não devolve erro: falha (arquivo aberto em outro programa) vai para o log, e a
// próxima mudança tenta de novo.
func (n *Nucleo) atualizarMissao(e *espaco, missaoID int64) {
	muMissaoMD.Lock()
	defer muMissaoMD.Unlock()
	if err := e.gravarMissaoMD(missaoID); err != nil {
		n.evento(e.Caminho, map[string]any{"ev": "missao_md", "missao": missaoID, "erro": err.Error()})
	}
}

func (e *espaco) gravarMissaoMD(missaoID int64) error {
	m, err := e.reg.Missao(missaoID)
	if err != nil {
		return err
	}
	q, err := e.quadro(m)
	if err != nil {
		return err
	}
	ts, err := e.reg.Tasks(m.ID)
	if err != nil {
		return err
	}
	for _, t := range ts {
		if t.EtapaID != 0 {
			continue
		}
		ents, err := e.reg.Entregas(t.ID) // não marca como lida
		if err != nil {
			return err
		}
		x := RegEtapaTask{RegTask: t}
		if len(ents) > 0 {
			x.Entrega = &ents[len(ents)-1]
		}
		q.Avulsas = append(q.Avulsas, x)
	}
	q.Planos = map[int]bool{}
	for _, f := range q.Frentes {
		q.Planos[f.Num] = existe(e.arqPlano(m, f.Num))
	}
	arq := filepath.Join(e.dirMissao(m), "missao.md")
	velho, err := os.ReadFile(arq)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err // sem ler o que há, não grava por cima
	}
	novo := q.markdown() + marcaNotas + "\n" + notas(string(velho), m)
	if novo == string(velho) {
		return nil
	}
	return gravarAtomico(arq, novo)
}

// notas é o que se mantém do arquivo que já existe: o que está abaixo da marca ou, sem marca, ele inteiro (menos o
// cabeçalho que o compasso gravava antes, que o gerado já traz).
func notas(velho string, m RegMissao) string {
	velho = strings.TrimPrefix(velho, "\ufeff")
	for resto := velho; resto != ""; {
		linha, depois, _ := strings.Cut(resto, "\n")
		if strings.TrimRight(linha, "\r ") == marcaNotas {
			return depois
		}
		resto = depois
	}
	titulo, corpo, _ := strings.Cut(strings.ReplaceAll(velho, "\r\n", "\n"), "\n")
	antigo := titulo == "# "+m.Nome && strings.TrimSpace(corpo) == strings.TrimSpace(strings.ReplaceAll(m.Objetivo, "\r\n", "\n"))
	if antigo || strings.TrimSpace(velho) == "" {
		return ""
	}
	return velho
}

var reHTML = regexp.MustCompile(`<([A-Za-z!/?])`)

// md: uma linha em que nada vira HTML (um "<!--" num nome esconderia o resto do arquivo).
func md(s string, max int) string { return reHTML.ReplaceAllString(umaLinha(s, max), `\<$1`) }

func (q quadro) markdown() string {
	var b strings.Builder
	fmt.Fprintf(&b, "# M%d %s\nGerado pelo compasso a cada mudança. Não edite; anotações vão no fim, abaixo da marca.\n", q.M.Num, md(q.M.Nome, maxNome))
	if o := strings.TrimSpace(q.M.Objetivo); o != "" {
		b.WriteString("\n## Objetivo\n")
		for _, l := range strings.Split(o, "\n") {
			b.WriteString(strings.TrimRight("> "+reHTML.ReplaceAllString(l, `\<$1`), " \r") + "\n")
		}
	}
	var andando, paradas, concluidas []RegFrente
	for _, f := range q.Frentes {
		switch _, _, fim := contagem(f, q.Perguntas); {
		case fim:
			concluidas = append(concluidas, f)
		case f.Parada:
			paradas = append(paradas, f)
		default:
			andando = append(andando, f)
		}
	}
	frentes := func(titulo string, fs []RegFrente) {
		b.WriteString("\n## " + titulo + "\n")
		if len(fs) == 0 {
			b.WriteString("Nada.\n")
		}
		for _, f := range fs {
			feitas, total, _ := contagem(f, q.Perguntas)
			fmt.Fprintf(&b, "### %s %s (%d de %d)", f.Codigo(), md(f.Nome, maxNome), feitas, total)
			if q.Planos[f.Num] {
				b.WriteString(" · plano: " + filepath.Join("frentes", f.Codigo()+".md"))
			}
			b.WriteString("\n")
			q.etapas(&b, f, false)
		}
	}
	frentes("Em andamento", andando)
	if len(paradas) > 0 {
		frentes("Paradas (guardadas para depois)", paradas)
	}
	b.WriteString("\n## Decisões\n")
	if len(q.Perguntas) == 0 {
		b.WriteString("Nada.\n")
	}
	for _, p := range q.Perguntas {
		b.WriteString("- " + q.linhaPergunta(p) + "\n")
	}
	frentes("Concluídas", concluidas)
	b.WriteString("\n## Avulsas\n")
	if len(q.Avulsas) == 0 {
		b.WriteString("Nada.\n")
	}
	for _, t := range q.Avulsas {
		b.WriteString("- " + q.linhaTask(t) + "\n")
	}
	b.WriteString("\n")
	return b.String()
}

// etapas escreve as etapas da frente, cada uma com as suas tasks; detalhado inclui o critério de pronto.
func (q quadro) etapas(b *strings.Builder, f RegFrente, detalhado bool) {
	if len(f.Etapas) == 0 {
		b.WriteString("Sem etapas ainda.\n")
	}
	for _, et := range f.Etapas {
		s, _ := situacaoEtapa(et, q.Perguntas)
		marca := " "
		if s == sitFeita {
			marca = "x"
		}
		fmt.Fprintf(b, "- [%s] %s %s: %s", marca, et.Codigo(), md(et.Nome, maxNome), s)
		if et.Nota != "" {
			b.WriteString(" (" + md(et.Nota, 300) + ")")
		}
		b.WriteString("\n")
		if detalhado && et.Pronto != "" {
			b.WriteString("  - pronto quando: " + md(et.Pronto, 500) + "\n")
		}
		if detalhado {
			b.WriteString(et.linhasDoPasso())
		}
		for _, t := range et.Tasks {
			b.WriteString("  - " + q.linhaTask(t) + "\n")
		}
	}
}

var estadoTask = map[string]string{"preparada": "preparada", "delegada": "andando", "done": "feita", "blocked": "travou",
	"failed": "falhou", "sem_entrega": "acabou sem entregar"}

// linhaTask: "052 Nome: feita, 4 provas, tasks\052-x\entrega-1.md".
func (q quadro) linhaTask(t RegEtapaTask) string {
	nome := t.Nome
	if nome == "" {
		nome = t.Pedido
	}
	s := fmt.Sprintf("%03d %s: %s", t.Num, md(nome, 100), estadoTask[t.Estado])
	if a := q.agente(&t); t.Estado == "delegada" && a.ID != 0 {
		s += " (" + a.Codigo() + ")"
	}
	if ent := t.Entrega; ent != nil {
		s += textoProva(ent.Prova) + ", " + filepath.Join("tasks", t.Codigo, fmt.Sprintf("entrega-%d.md", ent.N))
	}
	return s
}

func textoProva(p *RegProva) (s string) {
	if p == nil {
		return ""
	}
	passaram, falharam := p.contar()
	switch n := passaram + falharam; {
	case falharam > 0:
		s = fmt.Sprintf(", %d de %d provas passaram", passaram, n)
	case n == 1:
		s = ", 1 prova"
	case n > 1:
		s = fmt.Sprintf(", %d provas", n)
	}
	if strings.TrimSpace(p.NaoConferi) != "" {
		s += ", com ressalva"
	}
	return s
}

// linhaPergunta: a pergunta e o que se decidiu, com quem decidiu.
func (q quadro) linhaPergunta(p RegPergunta) string {
	s := p.Codigo()
	if !p.Aberta() {
		s += " " + quandoCurto(p.RespondidaEm)
	}
	for _, f := range q.Frentes {
		for _, et := range f.Etapas {
			if et.ID == p.EtapaID && p.EtapaID != 0 {
				s += " (" + et.Codigo() + ")"
			}
		}
	}
	s += " " + md(p.Texto, 500)
	if p.Aberta() {
		s += " — em aberto"
		if p.Recomendada != "" {
			s += "; recomendado: " + md(p.Recomendada, 200)
		}
		switch {
		case p.SoDono:
			s += "; só você decide"
		case p.Segurada:
			s += "; você pediu para esperar"
		case p.VenceEm != "":
			s += "; vence " + quandoCurto(p.VenceEm)
		}
		return s
	}
	resposta := p.Resposta
	if p.Por == "" {
		return s + " — retirada: " + md(resposta, 300)
	}
	if p.Ok != nil {
		sim := "não"
		if *p.Ok {
			sim = "sim"
		}
		if resposta != "" {
			sim += ": " + resposta
		}
		resposta = sim
	}
	s += " — **" + md(resposta, 300) + "**"
	if p.Por == "prazo" {
		return s + " (prazo; você não respondeu)"
	}
	if p.VenceEm != "" { // só fica na respondida se o prazo a decidiu antes
		return s + " (você, depois do prazo, que tinha decidido " + md(p.Recomendada, 200) + ")"
	}
	if p.Recomendada != "" && !strings.EqualFold(p.Recomendada, resposta) {
		return s + " (você; recomendado era " + md(p.Recomendada, 200) + ")"
	}
	return s + " (você)"
}
