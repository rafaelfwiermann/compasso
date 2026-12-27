package main

// Tabela "Quem faz cada tarefa": quem-faz.json do dono, ao lado do config.json, com o do projeto por cima. Nasce sem linhas.

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// Escolha: com o que o ajudante nasce. Campo vazio herda de quem manda menos.
type Escolha struct {
	CLI    string   `json:"cli,omitempty"`
	Conta  string   `json:"conta,omitempty"` // a tabela não escolhe conta: fica só para o aviso (resolver)
	Modelo string   `json:"modelo,omitempty"`
	Effort string   `json:"effort,omitempty"`
	Skills []string `json:"skills"`
	Agente string   `json:"agente,omitempty"`
	NoTeto *NoTeto  `json:"no_teto,omitempty"` // só a da linha e a do padrão (tabela_teto.go)
}

type LinhaTabela struct {
	ID        string   `json:"id"`
	Titulo    string   `json:"titulo"`
	Descricao string   `json:"descricao"`
	NaoE      string   `json:"nao_e"`
	Exemplos  []string `json:"exemplos"`
	Escolha
}

type Tabela struct {
	Versao int           `json:"versao"` // sobe a cada gravação
	Padrao Escolha       `json:"padrao"`
	Linhas []LinhaTabela `json:"linhas"`
}

// Maquina diz o que existe aqui. Função nil = não confere.
type Maquina struct {
	CLI, Skill, Agente func(nome string) bool
}

// CopiaTabela: a tabela como era antes de uma gravação.
type CopiaTabela struct {
	ID     string    `json:"id"`
	Quando time.Time `json:"quando"` // quando foi substituída
	Versao int       `json:"versao"`
	Linhas int       `json:"linhas"`
}

// erroTabela: o que veio está errado (não é falha de disco).
type erroTabela string

func (e erroTabela) Error() string { return string(e) }

func errado(formato string, a ...any) error { return erroTabela(fmt.Sprintf(formato, a...)) }

var (
	errTabelaMudou     = errors.New("a tabela mudou desde que você leu: recarregue e faça a mudança de novo")
	errTabelaEstragada = errors.New("quem-faz.json estragado")
)

const (
	maxLinhas             = 30
	maxTitulo, maxTexto   = 60, 200
	maxExemplos, maxSkill = 3, 10
)

var (
	reNome = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`) // skill e agente de plugin têm ":"
	// um só para o processo: o servidor é o único que grava
	travaTabela sync.Mutex
)

func tabelaVazia() Tabela {
	return Tabela{Padrao: Escolha{CLI: "claude", Modelo: "sonnet", Effort: "medium", Skills: []string{}}, Linhas: []LinhaTabela{}}
}

func (n *Nucleo) arqTabela(base string) string { return filepath.Join(n.dados(base), "quem-faz.json") }

func (n *Nucleo) dirHistorico() string { return filepath.Join(n.dados(n.Casa), "quem-faz-historico") }

func (n *Nucleo) avisarTabela(base string, err error) {
	n.evento(base, map[string]any{"ev": "tabela", "arquivo": n.arqTabela(base), "erro": err.Error()})
}

// arrumarTabela apara os textos, troca lista nil por vazia e dá id a quem não tem.
func arrumarTabela(t *Tabela) {
	if t.Padrao.Skills == nil {
		t.Padrao.Skills = []string{}
	}
	if t.Linhas == nil {
		t.Linhas = []LinhaTabela{}
	}
	usados := map[string]bool{}
	for _, l := range t.Linhas {
		usados[l.ID] = true
	}
	for i := range t.Linhas {
		l := &t.Linhas[i]
		l.Titulo, l.Descricao, l.NaoE = strings.TrimSpace(l.Titulo), strings.TrimSpace(l.Descricao), strings.TrimSpace(l.NaoE)
		if l.Exemplos == nil {
			l.Exemplos = []string{}
		}
		if l.Skills == nil {
			l.Skills = []string{}
		}
		if l.ID != "" || l.Titulo == "" {
			continue
		}
		base := slug(l.Titulo, "linha")
		l.ID = base
		for k := 2; usados[l.ID]; k++ {
			l.ID = fmt.Sprintf("%s-%d", base, k)
		}
		usados[l.ID] = true
	}
}

// conferirModelo: as mesmas regras do c-delegate, escolhidas pela chave da CLI. Devolve o campo errado e o motivo.
// shortcut: "claude" é pela chave do clis.json, não pelo executável do molde; upgrade: receber o ehClaude de quem chama.
func conferirModelo(cli, modelo, effort string) (string, string) {
	claude := cli == "claude"
	switch {
	case modelo != "" && claude && !reModelo.MatchString(modelo):
		return "modelo", fmt.Sprintf("%q não existe; use haiku, sonnet, opus, fable, best, opusplan, default ou um id claude-...", modelo)
	case modelo != "" && !reToken.MatchString(modelo):
		return "modelo", fmt.Sprintf("%q não é um nome válido", modelo)
	case effort != "" && claude && !slices.Contains(esforcos, effort):
		return "effort", fmt.Sprintf("%q não existe; use %s", effort, strings.Join(esforcos, ", "))
	case effort != "" && !reToken.MatchString(effort):
		return "effort", fmt.Sprintf("%q não é um nome válido", effort)
	}
	return "", ""
}

// conferirEscolha: os nomes e o modelo. cli é a que vale para esta escolha.
func conferirEscolha(cli string, e Escolha) (string, string) {
	switch {
	case e.CLI != "" && !reID.MatchString(e.CLI):
		return "cli", fmt.Sprintf("%q não é um nome simples", e.CLI)
	case e.Conta != "" && !reID.MatchString(e.Conta):
		return "conta", fmt.Sprintf("%q não é um nome simples (letras, números, ponto, hífen)", e.Conta)
	case e.Agente != "" && !reAgente.MatchString(e.Agente):
		return "agente", fmt.Sprintf("%q não é um nome válido: %s", e.Agente, comoSeEscreveOAgente)
	case len(e.Skills) > maxSkill:
		return "skills", fmt.Sprintf("no máximo %d", maxSkill)
	}
	for _, s := range e.Skills {
		if !reNome.MatchString(s) {
			return "skills", fmt.Sprintf("%q não é um nome válido", s)
		}
	}
	return conferirModelo(cli, e.Modelo, e.Effort)
}

func falta(existe func(string) bool, nome string) bool {
	return nome != "" && existe != nil && !existe(nome)
}

func conferirMaquina(e Escolha, m Maquina) (string, string) {
	if falta(m.CLI, e.CLI) {
		return "cli", "a CLI " + e.CLI + " não está nesta máquina"
	}
	if falta(m.Agente, e.Agente) {
		return "agente", "o agente " + e.Agente + " não está nesta máquina"
	}
	for _, s := range e.Skills {
		if falta(m.Skill, s) {
			return "skills", "a skill " + s + " não está nesta máquina"
		}
	}
	return "", ""
}

func conferirTexto(s string, max int) string {
	switch {
	case utf8.RuneCountInString(s) > max:
		return fmt.Sprintf("no máximo %d letras", max)
	case strings.ContainsFunc(s, unicode.IsControl):
		return "tem de ficar em uma linha só"
	}
	return ""
}

// validarTabela: o erro diz a linha e o campo. Espera a tabela já arrumada.
func validarTabela(t Tabela, m Maquina) error {
	if len(t.Linhas) > maxLinhas {
		return errado("linhas: no máximo %d, vieram %d", maxLinhas, len(t.Linhas))
	}
	p := t.Padrao
	for _, c := range [][2]string{{"cli", p.CLI}, {"modelo", p.Modelo}, {"effort", p.Effort}} {
		if c[1] == "" {
			return errado("padrão: %s: não pode ficar vazio", c[0])
		}
	}
	campo, msg := conferirEscolha(p.CLI, p)
	if campo == "" {
		campo, msg = conferirMaquina(p, m)
	}
	if campo != "" {
		return errado("padrão: %s: %s", campo, msg)
	}
	if msg := conferirNoTeto(p.NoTeto); msg != "" {
		return errado("padrão: no teto: %s", msg)
	}
	ids := map[string]bool{}
	for i, l := range t.Linhas {
		onde := fmt.Sprintf("linha %d", i+1)
		if l.Titulo != "" {
			onde += " (" + l.Titulo + ")"
		}
		erro := func(campo, msg string) error { return errado("%s: %s: %s", onde, campo, msg) }
		if l.Titulo == "" {
			return erro("título", "não pode ficar vazio")
		}
		for _, c := range []struct {
			nome, valor string
			max         int
		}{{"título", l.Titulo, maxTitulo}, {"descrição", l.Descricao, maxTexto}, {"não é", l.NaoE, maxTexto}} {
			if msg := conferirTexto(c.valor, c.max); msg != "" {
				return erro(c.nome, msg)
			}
		}
		if slices.ContainsFunc(t.Linhas[:i], func(o LinhaTabela) bool { return strings.EqualFold(o.Titulo, l.Titulo) }) {
			return erro("título", "já há outra linha com este título")
		}
		if !reID.MatchString(l.ID) || ids[l.ID] {
			return erro("id", fmt.Sprintf("%q está repetido ou não é um nome simples", l.ID))
		}
		ids[l.ID] = true
		if len(l.Exemplos) > maxExemplos {
			return erro("exemplos", fmt.Sprintf("no máximo %d", maxExemplos))
		}
		for _, x := range l.Exemplos {
			if msg := conferirTexto(x, maxTexto); msg != "" {
				return erro("exemplos", msg)
			}
		}
		cli := cmp.Or(l.CLI, p.CLI)
		if cli != p.CLI && (l.Modelo == "" || l.Effort == "") {
			campo := "modelo"
			if l.Modelo != "" {
				campo = "effort"
			}
			return erro(campo, fmt.Sprintf("diga o %s, porque a CLI (%s) não é a do padrão (%s)", campo, cli, p.CLI))
		}
		campo, msg := conferirEscolha(cli, l.Escolha)
		if campo == "" {
			campo, msg = conferirMaquina(l.Escolha, m)
		}
		if campo != "" {
			return erro(campo, msg)
		}
		if msg := conferirNoTeto(l.NoTeto); msg != "" {
			return erro("no teto", msg)
		}
	}
	return nil
}

// lerArquivoTabela decodifica por cima de v.
func lerArquivoTabela(caminho string, v any) error {
	err := lerJSON(caminho, v)
	if leitura := (*os.PathError)(nil); err == nil || errors.As(err, &leitura) {
		return err
	}
	return fmt.Errorf("%w: %v", errTabelaEstragada, err)
}

// tabelaDoDono: sem arquivo é a vazia, sem erro; com erro também devolve a vazia.
func (n *Nucleo) tabelaDoDono() (Tabela, error) {
	t := tabelaVazia()
	err := lerArquivoTabela(n.arqTabela(n.Casa), &t)
	if errors.Is(err, os.ErrNotExist) {
		return t, nil
	}
	if err != nil {
		return tabelaVazia(), err
	}
	arrumarTabela(&t)
	n.juntarMarcas(&t)
	if err := validarTabela(t, Maquina{}); err != nil {
		return tabelaVazia(), fmt.Errorf("%w: %v", errTabelaEstragada, err)
	}
	return t, nil
}

// porCimaDoProjeto troca, campo a campo, as linhas de mesmo id; as de id novo entram no fim.
func (n *Nucleo) porCimaDoProjeto(t Tabela, projeto string) (Tabela, error) {
	var p struct {
		Linhas []json.RawMessage `json:"linhas"`
	}
	if err := lerArquivoTabela(n.arqTabela(projeto), &p); err != nil {
		return t, err
	}
	for i, cru := range p.Linhas {
		var nova LinhaTabela
		if err := json.Unmarshal(cru, &nova); err != nil {
			return t, fmt.Errorf("%w: linha %d: %v", errTabelaEstragada, i+1, err)
		}
		k := slices.IndexFunc(t.Linhas, func(l LinhaTabela) bool { return nova.ID != "" && l.ID == nova.ID })
		if k < 0 {
			t.Linhas = append(t.Linhas, nova)
			continue
		}
		l := &t.Linhas[k]
		// outra CLI: o modelo e o resto que eram da antiga não servem
		if nova.CLI != "" && nova.CLI != cmp.Or(l.CLI, t.Padrao.CLI) {
			l.Modelo, l.Effort, l.Agente = "", "", ""
		}
		if err := json.Unmarshal(cru, l); err != nil {
			return t, err
		}
	}
	arrumarTabela(&t)
	return t, validarTabela(t, Maquina{})
}

// tabela nunca falha. projeto "" = só a do dono, que é a que se edita e grava.
func (n *Nucleo) tabela(projeto string) Tabela {
	travaTabela.Lock()
	defer travaTabela.Unlock()
	t, err := n.tabelaDoDono()
	if err != nil {
		n.avisarTabela(n.Casa, err)
	}
	if projeto == "" {
		return t
	}
	// lida de novo: o Unmarshal reaproveita as listas, e a t tem de sair intacta se a do projeto não servir
	com, _ := n.tabelaDoDono()
	com, err = n.porCimaDoProjeto(com, projeto)
	if errors.Is(err, os.ErrNotExist) {
		return t
	}
	if err != nil {
		n.avisarTabela(projeto, err)
		return t
	}
	return com
}

// gravarTabela grava a do dono inteira. versaoLida é a Versao que quem salva leu.
func (n *Nucleo) gravarTabela(versaoLida int, nova Tabela, m Maquina) (Tabela, error) {
	arrumarTabela(&nova)
	if err := validarTabela(nova, m); err != nil {
		return Tabela{}, err
	}
	travaTabela.Lock()
	defer travaTabela.Unlock()
	return n.substituirTabela(versaoLida, nova)
}

// substituirTabela: com a travaTabela presa e nova já validada.
func (n *Nucleo) substituirTabela(versaoLida int, nova Tabela) (Tabela, error) {
	atual, err := n.tabelaDoDono()
	estragada := errors.Is(err, errTabelaEstragada)
	if err != nil && !estragada {
		return Tabela{}, err
	}
	if atual.Versao != versaoLida {
		return Tabela{}, errTabelaMudou
	}
	arq := n.arqTabela(n.Casa)
	if estragada {
		guardado := arq + ".estragado-" + time.Now().Format("20060102-150405.000")
		if err := os.Rename(arq, guardado); err != nil {
			return Tabela{}, err
		}
		n.avisarTabela(n.Casa, fmt.Errorf("%w; guardado em %s", err, guardado))
	}
	if err := n.guardarCopia(atual); err != nil {
		return Tabela{}, err
	}
	nova.Versao = versaoLida + 1
	semMarcas, err := n.gravarMarcas(nova)
	if err != nil {
		return Tabela{}, err
	}
	if err := gravarJSON(arq, semMarcas); err != nil {
		return Tabela{}, err
	}
	return nova, nil
}

// copiasTabela: os ids do histórico, do mais velho ao mais novo.
func (n *Nucleo) copiasTabela() ([]string, error) { return copiasNumeradas(n.dirHistorico(), ".json") }

func (n *Nucleo) guardarCopia(t Tabela) error {
	b, err := json.MarshalIndent(t, "", "  ")
	if err != nil {
		return err
	}
	return guardarNumerada(n.dirHistorico(), ".json", b)
}

// historicoTabela: da mais nova para a mais velha. Cópia ilegível fica de fora, com registro no log.
func (n *Nucleo) historicoTabela() ([]CopiaTabela, error) {
	travaTabela.Lock()
	defer travaTabela.Unlock()
	ids, err := n.copiasTabela()
	if err != nil {
		return nil, err
	}
	out := []CopiaTabela{}
	for _, id := range slices.Backward(ids) {
		caminho := filepath.Join(n.dirHistorico(), id+".json")
		var t Tabela
		st, err := os.Stat(caminho)
		if err == nil {
			err = lerArquivoTabela(caminho, &t)
		}
		if err != nil {
			n.avisarTabela(n.Casa, err)
			continue
		}
		out = append(out, CopiaTabela{ID: id, Quando: st.ModTime(), Versao: t.Versao, Linhas: len(t.Linhas)})
	}
	return out, nil
}

// desfazerTabela volta a uma cópia do histórico; a atual vai para o histórico. Não confere a máquina: o que
// sumiu dela aparece como aviso, não impede de voltar.
func (n *Nucleo) desfazerTabela(versaoLida int, id string) (Tabela, error) {
	if !reCopia.MatchString(id) {
		return Tabela{}, errado("cópia %q não existe", id)
	}
	travaTabela.Lock()
	defer travaTabela.Unlock()
	t := tabelaVazia()
	err := lerArquivoTabela(filepath.Join(n.dirHistorico(), id+".json"), &t)
	if errors.Is(err, os.ErrNotExist) {
		return Tabela{}, errado("cópia %q não existe", id)
	}
	if err != nil {
		return Tabela{}, err
	}
	arrumarTabela(&t)
	if err := validarTabela(t, Maquina{}); err != nil {
		return Tabela{}, err
	}
	return n.substituirTabela(versaoLida, t)
}

// ---------- quem manda ----------

// PedidoTabela: dono > passo do workflow > troca do orquestrador (com porquê) > linha > padrão.
type PedidoTabela struct {
	Linha              string // id; "" = só o padrão
	Dono, Passo, Troca Escolha
	Porque             string // obrigatório se a Troca contraria a linha
}

type Resolvido struct {
	Escolha
	Linha  string `json:"linha"` // id usado; "" = padrão
	Titulo string `json:"titulo"`
	// campo (cli, modelo, effort, agente, skill:<nome>) -> dono, passo, troca, linha ou padrão; linha -> dono ou decisor
	De     map[string]string `json:"de"`
	Porque string            `json:"porque,omitempty"`
	Avisos []string          `json:"avisos"`
	// só com o decisor (escolha.go): a frase em que o dono pediu, e o que o decisor respondeu
	Dono    string   `json:"dono,omitempty"`
	Decisor *decisao `json:"decisor,omitempty"`
	// só no membro de um time (times_abrir.go), que não passa pela tabela
	Time   string `json:"time,omitempty"`
	Membro string `json:"membro,omitempty"`
}

func (r *Resolvido) somarSkills(de string, skills []string, m Maquina) {
	for _, s := range skills {
		switch {
		case falta(m.Skill, s):
			r.Avisos = append(r.Avisos, fmt.Sprintf("a skill %s (%s) não está nesta máquina; o ajudante abre sem ela", s, de))
		case !slices.Contains(r.Skills, s):
			r.Skills, r.De["skill:"+s] = append(r.Skills, s), de
		}
	}
}

// semUso tira o que a tabela já guarda e o compasso ainda não sabe aplicar, e diz que ficou de fora.
// shortcut: agente não abre ninguém; upgrade: tirar isto quando ele passar a ir no comando do ajudante.
func (r *Resolvido) semUso() {
	if r.Agente != "" {
		r.Avisos = append(r.Avisos, fmt.Sprintf("agente (%s) foi ignorado: o compasso ainda não sabe usar esse campo", r.Agente))
		r.Agente = ""
		delete(r.De, "agente")
	}
}

// resolver decide com o que o ajudante nasce. Modelo, effort e agente são de uma CLI: quem é de outra não os dá. A conta não se escolhe
// aqui, porque seria um jeito de fugir do limite: é a do projeto.
func resolver(t Tabela, p PedidoTabela, m Maquina) (Resolvido, error) {
	r := Resolvido{De: map[string]string{}, Avisos: []string{}}
	r.Skills = []string{}
	var linha LinhaTabela
	if p.Linha != "" {
		if i := slices.IndexFunc(t.Linhas, func(l LinhaTabela) bool { return l.ID == p.Linha }); i >= 0 {
			linha = t.Linhas[i]
			r.Linha, r.Titulo = linha.ID, linha.Titulo
		} else {
			r.Avisos = append(r.Avisos, fmt.Sprintf("a linha %q não existe; vai o padrão", p.Linha))
		}
	}

	if tr := &p.Troca; tr.CLI+tr.Modelo+tr.Effort+tr.Agente != "" {
		base, err := resolver(t, PedidoTabela{Linha: r.Linha}, m) // sem Troca: não volta a entrar aqui
		if err != nil {
			return r, err
		}
		var mudou []string
		for _, c := range []struct {
			nome string
			novo *string
			tem  string
		}{{"cli", &tr.CLI, base.CLI}, {"modelo", &tr.Modelo, base.Modelo}, {"effort", &tr.Effort, base.Effort}, {"agente", &tr.Agente, base.Agente}} {
			switch {
			case *c.novo == c.tem && (c.nome == "cli" || tr.CLI == ""): // com outra CLI, o que a linha diz não vale: foi escolhido
				*c.novo = "" // repetir a linha não é troca
			case *c.novo != "":
				mudou = append(mudou, c.nome)
			}
		}
		if len(mudou) > 0 {
			r.Porque = strings.TrimSpace(p.Porque)
			if r.Porque == "" {
				quem, usa := "o padrão", base.Modelo+"/"+base.Effort
				if base.Linha != "" {
					quem = "a linha " + base.Titulo
				}
				if slices.Contains(mudou, "cli") {
					usa = base.CLI + " " + usa
				}
				return r, errado("%s usa %s; diga em porque o motivo da troca, ou tire %s", quem, usa, strings.Join(mudou, " e "))
			}
		}
	}

	type camada struct {
		de, cli string // cli: a que os campos desta camada supõem; "" = a que vencer
		e       Escolha
	}
	camadas := []camada{
		{"dono", p.Dono.CLI, p.Dono},
		{"passo", p.Passo.CLI, p.Passo},
		{"troca", p.Troca.CLI, p.Troca},
		{"linha", cmp.Or(linha.CLI, t.Padrao.CLI), linha.Escolha},
		{"padrão", t.Padrao.CLI, t.Padrao},
	}
	var semCLI []string
	semAgente := ""
	for i := range camadas {
		c := &camadas[i]
		if falta(m.CLI, c.e.CLI) {
			semCLI = append(semCLI, fmt.Sprintf("a CLI %s (%s) não está nesta máquina", c.e.CLI, c.de))
			c.e = Escolha{Skills: c.e.Skills}
			if c.de == "padrão" { // sem o padrão não há o que usar: vale o de fábrica
				f := tabelaVazia().Padrao
				f.Skills = c.e.Skills
				c.e, c.cli = f, f.CLI
			}
		}
		if falta(m.Agente, c.e.Agente) {
			semAgente, c.e.Agente = fmt.Sprintf("o agente %s (%s) não está nesta máquina", c.e.Agente, c.de), ""
		}
	}

	for _, c := range camadas {
		r.CLI = cmp.Or(r.CLI, c.e.CLI)
	}
	r.De["cli"] = camadas[slices.IndexFunc(camadas, func(c camada) bool { return c.e.CLI == r.CLI })].de
	for _, c := range camadas {
		r.somarSkills(c.de, c.e.Skills, m)
		if c.cli != "" && c.cli != r.CLI {
			continue
		}
		for _, campo := range []struct {
			nome, valor string
			destino     *string
		}{{"modelo", c.e.Modelo, &r.Modelo}, {"effort", c.e.Effort, &r.Effort}, {"agente", c.e.Agente, &r.Agente}} {
			if *campo.destino == "" && campo.valor != "" {
				*campo.destino, r.De[campo.nome] = campo.valor, c.de
			}
		}
	}

	if i := slices.IndexFunc(camadas, func(c camada) bool { return c.e.Conta != "" }); i >= 0 {
		r.Avisos = append(r.Avisos, fmt.Sprintf("conta (%s) foi ignorada: a conta é a do projeto", camadas[i].e.Conta))
	}
	for _, s := range semCLI {
		r.Avisos = append(r.Avisos, fmt.Sprintf("%s; vai com %s %s/%s", s, r.CLI, r.Modelo, r.Effort))
	}
	if semAgente != "" {
		usa := "o ajudante abre sem agente"
		if r.Agente != "" {
			usa = "vai com o agente " + r.Agente
		}
		r.Avisos = append(r.Avisos, semAgente+"; "+usa)
	}
	if r.Modelo == "" || r.Effort == "" {
		return r, errado("a CLI %s não é a da tabela: diga modelo e effort", r.CLI)
	}
	if campo, msg := conferirEscolha(r.CLI, r.Escolha); campo != "" {
		return r, errado("%s: %s", campo, msg)
	}
	return r, nil
}

// avisosDaTabela: o que está quebrado e o que será usado no lugar, por id de linha ("" = padrão), para a tela.
func avisosDaTabela(t Tabela, m Maquina) map[string][]string {
	out := map[string][]string{}
	ids := []string{""}
	for _, l := range t.Linhas {
		ids = append(ids, l.ID)
	}
	for _, id := range ids {
		r, err := resolver(t, PedidoTabela{Linha: id}, m)
		if err != nil {
			r.Avisos = append(r.Avisos, err.Error())
		}
		r.semUso()
		if len(r.Avisos) > 0 {
			out[id] = r.Avisos
		}
	}
	return out
}
