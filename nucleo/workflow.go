package main

// Workflow: a receita de um trabalho que se repete, em YAML (formato 2). Aqui é ler e validar o texto, sem disco;
// as pastas, as versões e as propostas estão em workflow_pastas.go, e o texto feito dos campos, em workflow_campos.go.

import (
	"bytes"
	"cmp"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"go.yaml.in/yaml/v3"
)

type Workflow struct {
	Formato   int                `yaml:"formato" json:"formato"`
	Nome      string             `yaml:"nome" json:"nome"`
	Entrega   string             `yaml:"entrega" json:"entrega"`
	Perguntas []PerguntaWorkflow `yaml:"perguntas,omitempty" json:"perguntas"`
	Passos    []PassoWorkflow    `yaml:"passos" json:"passos"`
}

type PerguntaWorkflow struct {
	Pergunta string `yaml:"pergunta,omitempty" json:"pergunta"`
	Padrao   string `yaml:"padrao,omitempty" json:"padrao"`
}

type PassoWorkflow struct {
	Nome     string   `yaml:"nome,omitempty" json:"nome"`
	Area     string   `yaml:"area,omitempty" json:"area"`
	Quem     string   `yaml:"quem,omitempty" json:"quem"`           // vazio = ajudante
	Junto    bool     `yaml:"junto,omitempty" json:"junto"`         // ao mesmo tempo que o passo anterior
	ParaCada string   `yaml:"para_cada,omitempty" json:"para_cada"` // um ajudante por item
	Modelo   string   `yaml:"modelo,omitempty" json:"modelo"`       // vazio = o orquestrador escolhe
	Effort   string   `yaml:"effort,omitempty" json:"effort"`
	Skills   []string `yaml:"skills,omitempty" json:"skills"`
	Faz      string   `yaml:"faz,omitempty" json:"faz"`
	Entrega  string   `yaml:"entrega,omitempty" json:"entrega"`
	Pronto   []string `yaml:"pronto,omitempty" json:"pronto"`
	Pausa    string   `yaml:"pausa,omitempty" json:"pausa"` // a pergunta que o dono lê; vazio = não para
}

// Problema: um erro ou aviso, com o lugar. Zero ou "" = o problema não tem aquele lugar.
type Problema struct {
	Linha    int    `json:"linha,omitempty"`
	Pergunta int    `json:"pergunta,omitempty"`
	Passo    int    `json:"passo,omitempty"`
	Campo    string `json:"campo,omitempty"`
	Texto    string `json:"texto"`
}

func (p Problema) String() string {
	var partes []string
	for _, c := range []struct {
		nome string
		n    int
	}{{"linha", p.Linha}, {"pergunta", p.Pergunta}, {"passo", p.Passo}} {
		if c.n > 0 {
			partes = append(partes, c.nome+" "+strconv.Itoa(c.n))
		}
	}
	if p.Campo != "" {
		partes = append(partes, "campo "+p.Campo)
	}
	return strings.Join(append(partes, p.Texto), ": ")
}

// Problemas: erros impedem gravar; avisos só aparecem para o dono.
type Problemas struct {
	Erros  []Problema `json:"erros"`
	Avisos []Problema `json:"avisos"`
}

const (
	maxPassos, maxPerguntas = 12, 5
	maxBytesWorkflow        = 64 << 10
	maxProblemas            = 30 // um arquivo todo errado não vira uma resposta sem fim
	maxNomePasso            = 80
	maxFrase, maxFaz        = 300, 1500
)

var (
	areas       = []string{"analise", "banco", "codigo", "tela", "conferencia", "registro"}
	quemFaz     = []string{"ajudante", "orquestrador"}
	modelosWF   = []string{"haiku", "sonnet", "opus", "fable"} // para sugerir; quem aceita é o conferirModelo
	camposRaiz  = []string{"formato", "nome", "entrega", "perguntas", "passos"}
	camposPerg  = []string{"pergunta", "padrao"}
	camposPasso = []string{"nome", "area", "quem", "junto", "para_cada", "modelo", "effort", "skills", "faz", "entrega", "pronto", "pausa"}

	reLinhaYAML  = regexp.MustCompile(`line (\d+): (.*)`)
	reCampoYAML  = regexp.MustCompile(`^\s*(?:- +)?([a-z_]+)\s*:`)
	reMarcaYAML  = regexp.MustCompile(`(:|^\s*-)\s+[*&]`)
	reReservado  = regexp.MustCompile(`^(con|prn|aux|nul|com[0-9]|lpt[0-9])$`) // o nome vira arquivo
	criterioVago = regexp.MustCompile(`(?i)^\s*(funciona(r|ndo)?( bem)?|tudo certo|ok|pronto|est[aá] pronto|sem erros?|revisado)\s*\.?\s*$`)

	// o exemplo do certo que vai no fim de cada erro
	exemploDe = map[string]string{
		"formato":   "formato: 2",
		"nome":      "nome: Conferir as vendas",
		"entrega":   "entrega: O relatório do mês conferido e publicado.",
		"perguntas": `perguntas: [{pergunta: "Qual mês?", padrao: O último fechado.}]`,
		"pergunta":  "pergunta: Qual mês entra no relatório?",
		"padrao":    "padrao: O último mês fechado.",
		"passos":    "passos: [{nome: Somar as vendas, area: analise, pronto: [o total bate]}]",
		"area":      "area: conferencia",
		"quem":      "quem: orquestrador",
		"junto":     "junto: true",
		"para_cada": "para_cada: cada arquivo da pasta",
		"modelo":    "modelo: sonnet",
		"effort":    "effort: medium",
		"skills":    "skills: [planejar]",
		"faz":       "faz: Somar as vendas do mês e gravar o total.",
		"pronto":    "pronto: [os 5 casos de teste passaram]",
		"pausa":     "pausa: Posso publicar?",
	}
)

// chaveNome: o que faz dois nomes serem o mesmo (maiúscula, acento e pontuação não contam); é também o nome do arquivo.
func chaveNome(nome string) string {
	return strings.Join(strings.FieldsFunc(semAcento.Replace(strings.ToLower(nome)), func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')
	}), "-")
}

func (p *Problemas) erro(onde Problema, formato string, a ...any) {
	if len(p.Erros) >= maxProblemas {
		return
	}
	onde.Texto = fmt.Sprintf(formato, a...)
	if ex := exemploDe[onde.Campo]; ex != "" && !strings.Contains(onde.Texto, "Exemplo") {
		onde.Texto = strings.TrimRight(onde.Texto, ".") + ". Exemplo: " + ex
	}
	p.Erros = append(p.Erros, onde)
}

func (p *Problemas) aviso(onde Problema, formato string, a ...any) {
	if len(p.Avisos) < maxProblemas {
		onde.Texto = fmt.Sprintf(formato, a...)
		p.Avisos = append(p.Avisos, onde)
	}
}

// curto: o que a pessoa escreveu, para citar numa mensagem sem a encher.
func curto(s string) string {
	if r := []rune(s); len(r) > 40 {
		return string(r[:40]) + "…"
	}
	return s
}

// lerWorkflow lê e valida. temSkill diz se a skill existe neste computador (nil = não conferir).
// Com erro, o Workflow devolvido pode estar pela metade: só o Nome serve, para a lista.
func lerWorkflow(texto []byte, temSkill func(string) bool) (w Workflow, p Problemas) {
	w.Perguntas, w.Passos = []PerguntaWorkflow{}, []PassoWorkflow{}
	p.Erros, p.Avisos = []Problema{}, []Problema{}
	raiz := arvoreYAML(texto, &p)
	if raiz == nil {
		return
	}
	if n := valorYAML(raiz, "nome"); n != nil && n.Kind == yaml.ScalarNode {
		w.Nome = strings.TrimSpace(n.Value)
	}
	if valorYAML(raiz, "atividades") != nil {
		p.erro(Problema{Linha: raiz.Line}, "este arquivo é do motor antigo (tem atividades). Peça ao orquestrador para convertê-lo para o formato 2, que começa com formato: 2")
		return
	}
	conferirCampos(&p, raiz, camposRaiz, Problema{})
	perg, passos := listaYAML(&p, raiz, "perguntas"), listaYAML(&p, raiz, "passos")
	if len(perg) > maxPerguntas {
		p.erro(Problema{Linha: perg[maxPerguntas].Line, Campo: "perguntas"}, "são %d perguntas e o limite é %d. Deixe só as que mudam o resultado e que só o dono sabe", len(perg), maxPerguntas)
	}
	if len(passos) > maxPassos {
		p.erro(Problema{Linha: passos[maxPassos].Line, Campo: "passos"}, "são %d passos e o limite é %d. Junte os que andam juntos ou divida em dois workflows", len(passos), maxPassos)
	}
	if len(p.Erros) > 0 {
		return
	}
	for i, n := range perg {
		conferirCampos(&p, n, camposPerg, Problema{Pergunta: i + 1})
	}
	for i, n := range passos {
		conferirCampos(&p, n, camposPasso, Problema{Passo: i + 1})
		umCriterio(n)
	}
	if len(p.Erros) > 0 {
		return
	}
	var lido Workflow
	if err := raiz.Decode(&lido); err != nil {
		p.Erros = append(p.Erros, erroYAML(err, texto))
		return
	}
	w = arrumarWorkflow(lido)
	validarCabeca(&w, &p, raiz, perg)
	validarPassos(&w, &p, raiz, passos, temSkill)
	return
}

// arvoreYAML: o texto como árvore, já recusado o que não é um workflow ou faz o YAML crescer sozinho. nil = há erro em p.
func arvoreYAML(texto []byte, p *Problemas) *yaml.Node {
	if len(texto) > maxBytesWorkflow {
		p.erro(Problema{}, "o arquivo passa de 64 KB. Um workflow diz a ordem do trabalho; ponha o texto longo numa skill e cite em skills: [nome-da-skill]")
		return nil
	}
	var doc, outro yaml.Node
	d := yaml.NewDecoder(bytes.NewReader(bytes.TrimPrefix(texto, []byte("\ufeff"))))
	err := d.Decode(&doc)
	if err == nil {
		err = d.Decode(&outro)
		if err == nil {
			p.erro(Problema{Linha: outro.Line}, "há dois documentos no arquivo. Um arquivo é um workflow só: apague a linha com --- e o que vem depois")
			return nil
		}
	}
	switch {
	case !errors.Is(err, io.EOF):
		p.Erros = append(p.Erros, erroYAML(err, texto))
	case len(doc.Content) == 0:
		p.erro(Problema{}, "o arquivo está vazio. Comece por formato: 2, nome, entrega e passos")
	case doc.Content[0].Kind != yaml.MappingNode:
		p.erro(Problema{Linha: doc.Content[0].Line}, "o arquivo tem de começar com campos. Exemplo: nome: Meu workflow")
	case conferirArvore(p, doc.Content[0]):
		return doc.Content[0]
	default:
		e := &p.Erros[len(p.Erros)-1]
		e.Passo, e.Campo = lugarNoTexto(texto, e.Linha)
	}
	return nil
}

// conferirArvore anda pela árvore sem seguir repetições. Âncora e campo repetido param aqui, antes do Decode: a
// repetição cresce sem fim, e o aviso de campo repetido do yaml.v3 cresce com o quadrado da quantidade.
func conferirArvore(p *Problemas, n *yaml.Node) bool {
	if n.Kind == yaml.AliasNode || n.Anchor != "" {
		p.erro(Problema{Linha: n.Line}, `âncora (&) e repetição (*) não são aceitas. Escreva o valor por extenso; se é só texto, ponha entre aspas: "*atenção*"`)
		return false
	}
	if n.Kind == yaml.MappingNode {
		vistos := map[string]bool{}
		for i := 0; i+1 < len(n.Content); i += 2 {
			c := n.Content[i]
			if c.Kind != yaml.ScalarNode {
				p.erro(Problema{Linha: c.Line}, "o nome de um campo tem de ser uma palavra. Exemplo: nome: Meu workflow")
				return false
			}
			if vistos[c.Value] {
				p.erro(Problema{Linha: c.Line}, "o campo %q aparece duas vezes. Deixe um só", curto(c.Value))
				return false
			}
			vistos[c.Value] = true
		}
	}
	for _, f := range n.Content {
		if !conferirArvore(p, f) {
			return false
		}
	}
	return true
}

func valorYAML(m *yaml.Node, campo string) *yaml.Node {
	if m.Kind == yaml.MappingNode {
		for i := 0; i+1 < len(m.Content); i += 2 {
			if m.Content[i].Value == campo {
				return m.Content[i+1]
			}
		}
	}
	return nil
}

func listaYAML(p *Problemas, raiz *yaml.Node, campo string) []*yaml.Node {
	v := valorYAML(raiz, campo)
	if v == nil || v.Tag == "!!null" {
		return nil
	}
	if v.Kind != yaml.SequenceNode {
		p.erro(Problema{Linha: v.Line, Campo: campo}, "é uma lista, e cada item começa com um traço (- )")
		return nil
	}
	return v.Content
}

// umCriterio aceita pronto com um item só, sem o traço.
func umCriterio(passo *yaml.Node) {
	if v := valorYAML(passo, "pronto"); v != nil && v.Kind == yaml.ScalarNode && v.Tag != "!!null" {
		item := *v
		*v = yaml.Node{Kind: yaml.SequenceNode, Tag: "!!seq", Content: []*yaml.Node{&item}, Line: v.Line}
	}
}

func conferirCampos(p *Problemas, m *yaml.Node, ok []string, onde Problema) {
	if m.Kind != yaml.MappingNode {
		onde.Linha = m.Line
		p.erro(onde, "esperava campos e veio só um texto. Exemplo: - %s: ...", ok[0])
		return
	}
	for i := 0; i+1 < len(m.Content); i += 2 {
		c := m.Content[i]
		if slices.Contains(ok, c.Value) {
			continue
		}
		onde.Linha = c.Line
		dica, parecido := "", parecidoCom(c.Value, ok)
		if parecido != "" {
			dica = fmt.Sprintf(" (quis dizer %s? Exemplo: %s)", parecido, exemploDe[parecido])
		}
		p.erro(onde, "o campo %q não existe%s. Os campos daqui são: %s", curto(c.Value), dica, strings.Join(ok, ", "))
	}
}

// arrumarWorkflow apara os textos e troca lista nil por vazia (o app recebe [], nunca null).
func arrumarWorkflow(w Workflow) Workflow {
	aparar := func(campos ...*string) {
		for _, c := range campos {
			*c = strings.TrimSpace(*c)
		}
	}
	lista := func(l []string) []string {
		out := []string{}
		for _, s := range l {
			if s = strings.TrimSpace(s); s != "" {
				out = append(out, s)
			}
		}
		return out
	}
	aparar(&w.Nome, &w.Entrega)
	if w.Perguntas == nil {
		w.Perguntas = []PerguntaWorkflow{}
	}
	if w.Passos == nil {
		w.Passos = []PassoWorkflow{}
	}
	for i := range w.Perguntas {
		aparar(&w.Perguntas[i].Pergunta, &w.Perguntas[i].Padrao)
	}
	for i := range w.Passos {
		s := &w.Passos[i]
		aparar(&s.Nome, &s.Area, &s.Quem, &s.ParaCada, &s.Modelo, &s.Effort, &s.Faz, &s.Entrega, &s.Pausa)
		s.Skills, s.Pronto = lista(s.Skills), lista(s.Pronto)
	}
	return w
}

// texto confere um campo de uma linha; falta é a frase para o obrigatório que veio vazio ("" = opcional).
func (p *Problemas) texto(onde Problema, v string, max int, falta string) {
	if v == "" {
		if falta != "" {
			p.erro(onde, "%s", falta)
		}
		return
	}
	if msg := conferirTexto(v, max); msg != "" {
		p.erro(onde, "%s", msg)
	}
}

func (p *Problemas) umDe(onde Problema, v string, ok []string) {
	if v == "" || slices.Contains(ok, v) {
		return
	}
	dica := ""
	if s := parecidoCom(v, ok); s != "" {
		dica = " (quis dizer " + s + "?)"
	}
	p.erro(onde, "%q não existe%s. Use %s", curto(v), dica, strings.Join(ok, ", "))
}

func validarCabeca(w *Workflow, p *Problemas, raiz *yaml.Node, perg []*yaml.Node) {
	em := func(campo string) Problema {
		linha := raiz.Line
		if v := valorYAML(raiz, campo); v != nil {
			linha = v.Line
		}
		return Problema{Linha: linha, Campo: campo}
	}
	if w.Formato != 2 {
		p.erro(em("formato"), "o começo do arquivo tem de dizer que o formato é o 2, e veio %d", w.Formato)
	}
	p.texto(em("nome"), w.Nome, maxTitulo, "falta o nome, que é como o dono chama o workflow")
	switch chave := chaveNome(w.Nome); {
	case w.Nome == "":
	case chave == "":
		p.erro(em("nome"), "precisa ter pelo menos uma letra ou número")
	case reReservado.MatchString(chave):
		p.erro(em("nome"), "%q é um nome reservado do Windows e não pode virar arquivo", curto(w.Nome))
	}
	p.texto(em("entrega"), w.Entrega, maxFrase, "falta dizer, em uma frase, o que o dono recebe no fim")
	for i, q := range w.Perguntas {
		onde := Problema{Linha: perg[i].Line, Pergunta: i + 1, Campo: "pergunta"}
		p.texto(onde, q.Pergunta, maxFrase, "falta a pergunta que o dono vai ler")
		if strings.Contains(strings.ToLower(q.Pergunta), "senha") {
			p.aviso(onde, "a pergunta fala em senha, e a resposta fica gravada na missão. Se for a senha em si, tire a pergunta")
		}
		onde.Campo = "padrao"
		p.texto(onde, q.Padrao, maxFrase, "")
	}
}

func validarPassos(w *Workflow, p *Problemas, raiz *yaml.Node, passos []*yaml.Node, temSkill func(string) bool) {
	if len(w.Passos) == 0 {
		p.erro(Problema{Linha: raiz.Line, Campo: "passos"}, "falta pelo menos um passo")
		return
	}
	nomes := map[string]int{}
	pausa, avisou := false, false
	for i, s := range w.Passos {
		em := func(campo string) Problema {
			linha := passos[i].Line
			if v := valorYAML(passos[i], campo); v != nil {
				linha = v.Line
			}
			return Problema{Linha: linha, Passo: i + 1, Campo: campo}
		}
		p.texto(em("nome"), s.Nome, maxNomePasso, "falta o nome: use o resultado que o dono reconhece na lateral")
		if k := chaveNome(s.Nome); k != "" {
			if j, ok := nomes[k]; ok {
				p.erro(em("nome"), "%q já é o nome do passo %d. O nome aparece na lateral; use um diferente", curto(s.Nome), j)
			}
			nomes[k] = i + 1
		}
		validarQuem(s, p, em)
		if i == 0 && s.Junto {
			p.erro(em("junto"), "quer dizer ao mesmo tempo que o passo anterior, e este é o primeiro: tire daqui. Exemplo: junto: true, só do segundo passo em diante")
		}
		if i > 0 && s.Junto && w.Passos[i-1].Pausa != "" {
			p.erro(em("junto"), "o passo %d para e espera o ok do dono, então este não pode andar junto com ele. Exemplo do certo: a pausa só no último dos que andam juntos", i)
		}
		validarEntrega(s, p, em)
		pausa = pausa || s.Pausa != ""
		if !pausa && (s.Area == "banco" || s.Area == "registro") {
			p.aviso(em("pausa"), "o passo é de %s e não há pausa nele nem antes dele: grava sem o seu ok", s.Area)
			avisou = true
		}
		for _, k := range s.Skills {
			if temSkill != nil && !temSkill(k) {
				p.aviso(em("skills"), "não achei a skill %q neste computador", curto(k))
			}
		}
	}
	if !pausa && !avisou {
		p.aviso(Problema{}, "nenhuma pausa: vai do começo ao fim sem o seu ok")
	}
}

// validarQuem: a área e quem faz o passo, com que modelo e skills.
func validarQuem(s PassoWorkflow, p *Problemas, em func(string) Problema) {
	if s.Area == "" {
		p.erro(em("area"), "falta a área. Use %s", strings.Join(areas, ", "))
	}
	p.umDe(em("area"), s.Area, areas)
	p.umDe(em("quem"), s.Quem, quemFaz)
	if _, msg := conferirModelo("claude", s.Modelo, ""); msg != "" {
		p.umDe(em("modelo"), s.Modelo, modelosWF)
	}
	if _, msg := conferirModelo("claude", "", s.Effort); msg != "" {
		p.umDe(em("effort"), s.Effort, esforcos)
	}
	if s.Quem == "orquestrador" {
		for _, c := range [][2]string{{"modelo", s.Modelo}, {"effort", s.Effort}, {"para_cada", s.ParaCada}} {
			if c[1] != "" {
				p.erro(em(c[0]), "só vale quando quem faz é um ajudante. Exemplo do certo: quem: orquestrador sem %s", c[0])
			}
		}
		if s.Area == "conferencia" {
			p.erro(em("quem"), "quem confere tem de ser um ajudante, porque o orquestrador participou do trabalho. Exemplo: quem: ajudante")
		}
	}
	if len(s.Skills) > maxSkill {
		p.erro(em("skills"), "no máximo %d", maxSkill)
	}
	for _, k := range s.Skills {
		if !reNome.MatchString(k) {
			p.erro(em("skills"), "%q não é um nome de skill", curto(k))
		}
	}
}

// validarEntrega: o que o passo manda fazer, o que prova que acabou e a pausa.
func validarEntrega(s PassoWorkflow, p *Problemas, em func(string) Problema) {
	p.texto(em("para_cada"), s.ParaCada, maxFrase, "")
	// faz é o único texto que pode ter várias linhas
	p.texto(em("faz"), strings.NewReplacer("\r", " ", "\n", " ", "\t", " ").Replace(s.Faz), maxFaz, "")
	p.texto(em("entrega"), s.Entrega, maxFrase, "")
	if len(s.Pronto) == 0 {
		p.erro(em("pronto"), "falta dizer o que se olha para saber que o passo acabou")
	}
	for _, c := range s.Pronto {
		p.texto(em("pronto"), c, maxFrase, "")
		if criterioVago.MatchString(c) {
			p.erro(em("pronto"), "%q não dá para conferir. Troque por um comando ou por algo que se vê", c)
		}
	}
	p.texto(em("pausa"), s.Pausa, maxFrase, "")
	if s.Pausa != "" && !strings.Contains(s.Pausa, "?") {
		p.erro(em("pausa"), "a pausa é a pergunta que o dono vai ler e precisa ter um ?, e veio %q", curto(s.Pausa))
	}
}

// ---------- erro que ensina ----------

// parecidoCom: o nome da lista que a pessoa provavelmente quis escrever; "" = nenhum.
func parecidoCom(v string, ok []string) string {
	v = chaveNome(curto(v))
	melhor, dist := "", 4
	for _, o := range ok {
		d := distancia(v, chaveNome(o))
		if strings.HasPrefix(v, chaveNome(o)) {
			d = 1
		}
		if d < dist && d < len(o) {
			melhor, dist = o, d
		}
	}
	return melhor
}

// distancia: quantas letras trocar, pôr ou tirar para uma virar a outra.
func distancia(a, b string) int {
	x, y := []rune(a), []rune(b)
	ant := make([]int, len(y)+1)
	for j := range ant {
		ant[j] = j
	}
	for i := range x {
		at := []int{i + 1}
		for j := range y {
			c := ant[j]
			if x[i] != y[j] {
				c++
			}
			at = append(at, min(c, ant[j+1]+1, at[j]+1))
		}
		ant = at
	}
	return ant[len(y)]
}

// erroYAML traduz o erro da biblioteca; o passo e o campo saem do próprio texto, que pode nem ser uma árvore.
func erroYAML(err error, texto []byte) Problema {
	dica, linha := err.Error(), 0
	if m := reLinhaYAML.FindStringSubmatch(dica); m != nil {
		linha, _ = strconv.Atoi(m[1])
		dica = m[2]
	}
	p := Problema{Linha: linha}
	tem := func(s string) bool { return strings.Contains(dica, s) }
	if tem("did not find expected") || tem("could not find expected") {
		p.Linha = linhaCerta(texto, linha, err.Error())
	}
	p.Passo, p.Campo = lugarNoTexto(texto, p.Linha)
	switch {
	case tem("mapping values are not allowed"), tem("!!map into string"):
		p.Texto = fmt.Sprintf(`há dois-pontos no meio do texto. Ponha o texto todo entre aspas. Exemplo: %s: "Banco: posso gravar?"`, cmp.Or(p.Campo, "pausa"))
	case tem("unknown anchor"), comecaComMarca(texto, p.Linha):
		p.Texto = `um texto que começa com * ou & precisa de aspas. Exemplo: faz: "*atenção* conferir"`
	case tem("cannot start any token"), tem("found a tab"):
		p.Texto = `use espaços, e não TAB, no começo da linha, e aspas no texto que começa com símbolo. Exemplo: faz: "@ todos"`
	case tem("did not find expected"), tem("could not find expected"), tem("found unexpected end"):
		p.Texto = "o alinhamento ou as aspas estão errados perto daqui. Os campos do mesmo passo começam na mesma coluna. Exemplo: 4 espaços antes de area: e de pronto:"
	case tem("into bool"):
		p.Campo, p.Texto = "junto", "é true ou false. Exemplo: junto: true"
	case tem("into int"):
		p.Campo, p.Texto = "formato", "é um número. Exemplo: formato: 2"
	case tem("cannot unmarshal"):
		p.Texto = "o valor não é do tipo esperado (texto ou lista). Exemplo de lista: pronto: [os testes passaram]"
	default:
		p.Texto = "não consegui ler o arquivo como YAML. Confira as aspas e o alinhamento (" + dica + ")"
	}
	return p
}

// linhaCerta: o yaml.v3 aponta o começo do bloco, e não a linha que o quebrou. É a primeira até onde o texto já dá o
// mesmo erro; procura só perto, para um arquivo grande não custar caro.
func linhaCerta(texto []byte, desde int, msg string) int {
	linhas := bytes.SplitAfter(texto, []byte("\n"))
	for k := max(desde, 1); k <= min(len(linhas), desde+100); k++ {
		var n yaml.Node
		if err := yaml.Unmarshal(bytes.Join(linhas[:k], nil), &n); err != nil && err.Error() == msg {
			return k
		}
	}
	return desde
}

// comecaComMarca: o valor da linha começa com * ou &, que o YAML lê como repetição.
func comecaComMarca(texto []byte, linha int) bool {
	linhas := strings.Split(string(texto), "\n")
	return linha > 0 && linha <= len(linhas) && reMarcaYAML.MatchString(linhas[linha-1])
}

// lugarNoTexto: em que passo e campo está a linha, contando os traços da lista de passos.
func lugarNoTexto(texto []byte, linha int) (passo int, campo string) {
	recuo, dentro := -1, false
	linhas := strings.Split(string(texto), "\n")
	for _, l := range linhas[:min(linha, len(linhas))] {
		if m := reCampoYAML.FindStringSubmatch(l); m != nil && (slices.Contains(camposRaiz, m[1]) || slices.Contains(camposPasso, m[1]) || slices.Contains(camposPerg, m[1])) {
			campo = m[1]
		}
		if l != "" && l[0] != ' ' && l[0] != '-' && l[0] != '#' { // um campo do alto do arquivo
			dentro = strings.HasPrefix(l, "passos:")
		}
		item := strings.TrimLeft(l, " ")
		if dentro && strings.HasPrefix(item, "- ") {
			if r := len(l) - len(item); recuo < 0 || r == recuo {
				recuo, passo = r, passo+1
			}
		}
	}
	return passo, campo
}
