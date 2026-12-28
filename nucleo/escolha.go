package main

// A tabela "Quem faz cada tarefa" (tabela.go) na hora de delegar: as linhas que o orquestrador vê, a escolha que sai do
// pedido, o recibo dela e o escolha.json na pasta do ajudante, que vale enquanto ele existir, mesmo que a tabela mude.

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

// escolhaGuardada é o escolha.json. Só existe se a delegação disse uma linha, skills, MCPs ou pasta, se há a marca do teto, se ele é de um time ou se
// saiu da fila com um recibo; cli, modelo e effort valem os do registro.
type escolhaGuardada struct {
	Resolvido
	Quem  string   `json:"quem"`            // quem escolheu a linha: orquestrador, decisor ou dono; no membro de um time, time
	Pasta string   `json:"pasta,omitempty"` // onde ele trabalha, se não é a pasta do projeto (pasta_ajudante.go)
	MCPs  []string `json:"mcps,omitempty"`  // os pedidos em mcps, só os nomes (mcps.go)
	// só com a marca do teto: o id da conta do Codex da missão, em que ele abriria. Fica aqui porque o orquestrador pode recomeçar noutra
	ContaCodex string `json:"conta_codex,omitempty"`
	Abriu      string `json:"abriu,omitempty"` // por que abriu na IA em que abriu, escrito ao sair da fila (fila_teto_ligar.go)
}

func arqEscolha(dirAjudante string) string { return filepath.Join(dirAjudante, "escolha.json") }

// ---------- o que há nesta máquina ----------

// skillsDeFabrica: as que vêm dentro do Claude Code e não têm arquivo para achar.
// shortcut: lista à mão, da 2.1.357; upgrade: quando ele tiver um comando que liste as skills.
const skillsDeFabrica = "claude-api code-review dataviz run security-review simplify " + skillsEnxugadas

// temSkill procura onde o Claude Code guarda skills: as da pessoa, as do projeto ("" = sem projeto) e as de plugin (plugin:skill).
// shortcut: plugin desligado ou de versão antiga conta como presente; upgrade: ler enabledPlugins e installed_plugins.json.
func temSkill(pastaClaude, projeto, nome string) bool {
	acha := func(pasta string, onde ...string) bool {
		return slices.ContainsFunc(onde, func(p string) bool {
			achados, _ := fs.Glob(os.DirFS(pasta), p) // só dá erro se o molde estiver errado
			return len(achados) > 0
		})
	}
	if plugin, skill, tem := strings.Cut(nome, ":"); tem {
		if plugin == "anthropic-skills" {
			return acha(pastaClaude, "skills/synced/*/"+skill+"/SKILL.md")
		}
		return acha(pastaClaude, "plugins/cache/*/"+plugin+"/*/skills/"+skill+"/SKILL.md", "plugins/cache/*/"+plugin+"/*/commands/"+skill+".md",
			"plugins/synced/*/*/skills/"+skill+"/SKILL.md")
	}
	proprias := []string{"skills/" + nome + "/SKILL.md", "commands/" + nome + ".md"}
	return slices.Contains(strings.Fields(skillsDeFabrica), nome) || acha(pastaClaude, proprias...) ||
		projeto != "" && acha(filepath.Join(projeto, ".claude"), proprias...)
}

// maquina: conta é o id da do Claude, de onde vêm as skills da pessoa. e nil = fora de um projeto, onde não há clis.json para conferir
// a CLI. O agente não é conferido aqui: quem o usa é o time (conferirAgente).
func (n *Nucleo) maquina(e *espaco, conta string) (Maquina, error) {
	pasta, projeto := n.pastaDaConta(usoClaude, conta), ""
	var m Maquina
	if e != nil {
		projeto = e.Caminho
		moldes, err := n.clisAbertas(e.dir)
		if err != nil {
			return m, err
		}
		m.CLI = func(nome string) bool { return moldes[nome] != "" }
	}
	m.Skill = func(nome string) bool { return temSkill(pasta, projeto, nome) }
	return m, nil
}

// ---------- escolher ----------

func titulos(t Tabela) string {
	var s []string
	for _, l := range t.Linhas {
		s = append(s, l.Titulo)
	}
	return strings.Join(s, ", ")
}

// listaLinhas é o que o c-prepare-task mostra da tabela; "" = tabela vazia.
func listaLinhas(t Tabela) string {
	if len(t.Linhas) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\nLinhas da tabela do dono. Diga em linha a que serve à task: modelo, effort e skills saem dela. Para trocar algum, mande também porque.\n")
	for _, l := range t.Linhas {
		b.WriteString("- " + l.Titulo)
		if l.Descricao != "" {
			b.WriteString(": " + l.Descricao)
		}
		if l.NaoE != "" {
			b.WriteString(" | Não é: " + l.NaoE)
		}
		b.WriteString("\n")
	}
	return b.String()
}

// acharLinha pelo título, que é o que o orquestrador vê, ou pelo id.
func acharLinha(t Tabela, nome string) (string, error) {
	for _, campo := range []func(LinhaTabela) string{func(l LinhaTabela) string { return l.Titulo }, func(l LinhaTabela) string { return l.ID }} {
		if i := slices.IndexFunc(t.Linhas, func(l LinhaTabela) bool { return strings.EqualFold(campo(l), nome) }); i >= 0 {
			return t.Linhas[i].ID, nil
		}
	}
	if len(t.Linhas) == 0 {
		return "", fmt.Errorf("a tabela está vazia e não tem a linha %q: tire linha e diga cli, modelo e effort", nome)
	}
	return "", fmt.Errorf("a tabela não tem a linha %q. Use: %s", nome, titulos(t))
}

// doPasso tira do pedido o que o passo do workflow já manda, e diz o que ficou de fora.
func doPasso(passo PassoWorkflow, pedido *Escolha) (e Escolha, avisos []string) {
	e = Escolha{Modelo: passo.Modelo, Effort: passo.Effort, Skills: passo.Skills}
	if e.Modelo+e.Effort != "" {
		e.CLI = "claude" // são os nomes dela (validarQuem)
	}
	for _, c := range []struct {
		nome, manda string
		pedido      *string
	}{{"cli", e.CLI, &pedido.CLI}, {"modelo", e.Modelo, &pedido.Modelo}, {"effort", e.Effort, &pedido.Effort}} {
		if c.manda == "" {
			continue
		}
		if *c.pedido != "" && *c.pedido != c.manda {
			avisos = append(avisos, fmt.Sprintf("o passo do workflow manda %s %s, e %s foi ignorado", c.nome, c.manda, *c.pedido))
		}
		*c.pedido = ""
	}
	return e, avisos
}

// escolher, sem o decisor, tira do pedido com o que o ajudante nasce. Sem linha, é o que veio, conferido por quem chama; o que
// o orquestrador diz sai como "troca". O que o passo do workflow manda vale mais que os dois.
func (n *Nucleo) escolher(e *espaco, conta string, t Tabela, a argsDelegar, passo PassoWorkflow) (Resolvido, error) {
	pedido := Escolha{CLI: a.CLI, Modelo: a.Modelo, Effort: a.Effort, Skills: a.Skills}
	r := Resolvido{Escolha: pedido, De: map[string]string{}}
	if campo, msg := conferirEscolha("", Escolha{Skills: a.Skills}); campo != "" {
		return r, errado("%s: %s", campo, msg)
	}
	m, err := n.maquina(e, conta)
	if err != nil {
		return r, err
	}
	manda, ignorados := doPasso(passo, &pedido)
	nome := strings.TrimSpace(a.Linha)
	if nome == "" {
		r.Skills, r.Avisos = nil, ignorados
		r.CLI, r.Modelo, r.Effort = cmp.Or(manda.CLI, a.CLI), cmp.Or(manda.Modelo, a.Modelo), cmp.Or(manda.Effort, a.Effort)
		if manda.Modelo != "" {
			r.De["modelo"] = "passo"
		}
		r.somarSkills("passo", manda.Skills, m)
		r.somarSkills("troca", a.Skills, m)
		return r, nil
	}
	id, err := acharLinha(t, nome)
	if err != nil {
		return r, err
	}
	if pedido.CLI != "" { // a CLI que falta na linha cai no padrão; a que falta no pedido é engano de quem pede
		if _, err := n.moldeAberto(e.dir, pedido.CLI); err != nil {
			return r, err
		}
	}
	r, err = resolver(t, PedidoTabela{Linha: id, Passo: manda, Troca: pedido, Porque: a.Porque}, m)
	r.semUso()
	r.Avisos = append(r.Avisos, ignorados...)
	return r, err
}

// ---------- com o decisor ----------

// textoDecisor é o que o c-prepare-task diz no lugar da lista de linhas.
const textoDecisor = `
Com que modelo, effort e skills ele nasce, quem escolhe é o decisor, pela tabela do dono, lendo só o título, o Objetivo, o Fazer e os nomes de arquivo da task. Escreva esses quatro bem claros, sem nome de cliente, e-mail, IP nem senha.
Não mande linha, cli, modelo nem effort: são ignorados. Se o dono pediu algum para esta task, mande-o e, em dono, a frase em que ele o cita, copiada da conversa.
`

// decisorFalhou não é erro do pedido: o texto conta ao orquestrador que agora a linha é com ele.
type decisorFalhou struct{ texto string }

func (f *decisorFalhou) Error() string { return f.texto }

// arqDecisor: por que o decisor falhou nesta task. Existindo, a linha do orquestrador vale para ela.
func arqDecisor(dirTask string) string { return filepath.Join(dirTask, "decisor.json") }

func (d *decisao) recibo() string {
	switch {
	case d == nil:
		return ""
	case d.Linha == "":
		return " (escolha sua: o decisor falhou nesta task)"
	}
	s := fmt.Sprintf(", %s de certeza (decisor, %s, %dª tentativa)", porcento(d.Certeza), d.Servico, len(d.Tentativas))
	if d.Segunda != "" {
		s += fmt.Sprintf(". Segunda: %s, %s", d.Segunda, porcento(d.CertezaSegunda))
	}
	return s
}

// quemFaz: com o que o ajudante nasce. Com o decisor, valem nesta ordem o que o dono pediu, o passo do workflow e a linha que
// ele escolher. O que o orquestrador diz só vale depois de ele falhar nesta task, e o pedido do dono continua por cima.
func (n *Nucleo) quemFaz(c chamador, t RegTask, a argsDelegar, passo PassoWorkflow) (Resolvido, Tabela, error) {
	tab := n.tabela(c.e.Caminho)
	servicos := n.servicosDoDecisor(tab)
	frase := strings.TrimSpace(a.Dono)
	if len(servicos) == 0 {
		r, err := n.escolher(c.e, claudeDe(c.a), tab, a, passo)
		if frase != "" {
			r.Avisos = append(r.Avisos, "a frase do dono não foi conferida: o Jev está desligado, sem chave ou sem tabela, e linha, cli, modelo e effort valem como você mandou")
		}
		return r, tab, err
	}
	var falha *decisao // o decisor já falhou nesta task, e o orquestrador disse a linha
	if strings.TrimSpace(a.Linha) != "" {
		var guardada decisao
		switch err := lerJSON(arqDecisor(c.e.dirTask(c.m, t)), &guardada); {
		case err == nil:
			falha = &guardada
		case !errors.Is(err, os.ErrNotExist):
			return Resolvido{}, tab, fmt.Errorf("não consegui ler se o decisor já falhou nesta task: %w", err)
		}
	}
	if falha != nil && frase == "" {
		r, err := n.escolher(c.e, claudeDe(c.a), tab, a, passo)
		r.Decisor = falha
		return r, tab, err
	}
	p, avisos, err := n.pedidoComDecisor(c, tab, a, passo, frase)
	if err != nil {
		return Resolvido{}, tab, err
	}
	doDono := p.Linha != ""
	if falha != nil { // a linha e o resto do orquestrador, como sem a frase, e o que o dono pediu por cima
		p.Troca = Escolha{CLI: a.CLI, Modelo: a.Modelo, Effort: a.Effort, Skills: a.Skills}
		if p.Dono.CLI != "" {
			p.Troca.CLI = ""
		}
		if p.Dono.Modelo != "" {
			p.Troca.Modelo = ""
		}
		if p.Dono.Effort != "" {
			p.Troca.Effort = ""
		}
		_, avisos = doPasso(passo, &p.Troca)
		p.Porque = a.Porque
		if !doDono {
			if p.Linha, err = acharLinha(tab, strings.TrimSpace(a.Linha)); err != nil {
				return Resolvido{}, tab, err
			}
		}
	}
	var d *decisao
	if p.Linha == "" && (p.Dono.Modelo+p.Passo.Modelo == "" || p.Dono.Effort+p.Passo.Effort == "") { // senão, não há o que escolher
		if d, err = n.perguntarAoDecisor(c, t, a, tab); err != nil {
			return Resolvido{}, tab, err
		}
		if p.Linha, err = acharLinha(tab, d.Linha); err != nil {
			return Resolvido{}, tab, err
		}
	}
	m, err := n.maquina(c.e, claudeDe(c.a))
	if err != nil {
		return Resolvido{}, tab, err
	}
	r, err := resolver(tab, p, m)
	r.semUso()
	r.Avisos = append(r.Avisos, avisos...)
	r.Decisor = d
	r.Dono = frase
	switch {
	case d != nil:
		r.De["linha"] = "decisor"
	case doDono:
		r.De["linha"] = "dono"
	case falha != nil:
		r.Decisor = falha
	}
	return r, tab, err
}

// pedidoComDecisor separa quem mandou o quê. Sem a frase do dono, linha, cli, modelo e effort são palpite, e ficam de fora.
func (n *Nucleo) pedidoComDecisor(c chamador, tab Tabela, a argsDelegar, passo PassoWorkflow, frase string) (p PedidoTabela, avisos []string, err error) {
	if campo, msg := conferirEscolha("", Escolha{Skills: a.Skills}); campo != "" {
		return p, nil, errado("%s: %s", campo, msg)
	}
	p.Troca.Skills = a.Skills
	p.Passo, _ = doPasso(passo, &Escolha{})
	if frase == "" {
		if strings.TrimSpace(a.Linha)+a.CLI+a.Modelo+a.Effort != "" {
			avisos = append(avisos, "o que você mandou em linha, cli, modelo ou effort foi ignorado: quem escolhe é o decisor. O que o dono pediu vai com a frase dele em dono")
		}
		return p, avisos, nil
	}
	linha := LinhaTabela{}
	if nome := strings.TrimSpace(a.Linha); nome != "" {
		id, err := acharLinha(tab, nome)
		if err != nil {
			return p, nil, err
		}
		linha = tab.Linhas[slices.IndexFunc(tab.Linhas, func(l LinhaTabela) bool { return l.ID == id })]
	}
	// citados separa o que as palavras do dono pedem do que veio junto
	citados := func(d []dita) (pede PedidoTabela, fora, porques []string) {
		for _, x := range []struct {
			nome, valor, vale string
			cita              bool
			nomes             []string
			destino           *string
		}{{"linha", linha.Titulo, linha.ID, cita(d, linha.Titulo), []string{linha.Titulo}, &pede.Linha},
			{"cli", a.CLI, a.CLI, cita(d, a.CLI), []string{a.CLI}, &pede.Dono.CLI},
			{"modelo", a.Modelo, a.Modelo, citaModelo(d, a.Modelo), nomesModelo(a.Modelo), &pede.Dono.Modelo},
			{"effort", a.Effort, a.Effort, citaEsforco(d, a.Effort), append(slices.Clone(efforts[a.Effort]), a.Effort), &pede.Dono.Effort}} {
			if x.cita {
				*x.destino = x.vale
			} else if x.valor != "" {
				fora = append(fora, x.nome+" "+x.valor)
				if porque := porqueNaoVale(d, x.nome, x.nomes); porque != "" {
					porques = append(porques, porque)
				}
			}
		}
		return pede, fora, porques
	}
	nada := func(x PedidoTabela) bool { return x.Linha+x.Dono.CLI+x.Dono.Modelo+x.Dono.Effort == "" }
	pede, fora, porques := citados(ditas(frase))
	if nada(pede) {
		return p, nil, errado("dono: a frase %q não cita linha, cli, modelo nem effort que você tenha mandado. %sSó vale o que ele disse pelo nome: pergunte a ele, ou tire os cinco e deixe o decisor escolher", frase, dizer(porques))
	}
	comoDisse, err := n.donoDisse(c, frase)
	if err != nil {
		return p, nil, err
	}
	if pede, fora, porques = citados(comoDisse); nada(pede) { // a mensagem inteira pode negar o que o recorte afirma
		return p, nil, errado("dono: %q não vale como pedido. %sPergunte a ele e copie a resposta", frase, dizer(porques))
	}
	p.Linha, p.Dono = pede.Linha, pede.Dono
	if len(fora) > 0 {
		aviso := "ficou de fora o que a frase do dono não cita: " + strings.Join(fora, " e ")
		if len(porques) > 0 {
			aviso += " (" + strings.Join(porques, "; ") + ")"
		}
		avisos = append(avisos, aviso)
	}
	if p.Dono.CLI == "" && reModelo.MatchString(p.Dono.Modelo) {
		p.Dono.CLI = "claude" // são os nomes dela
	}
	if p.Dono.CLI != "" { // engano de quem pede não cai no padrão
		_, err = n.moldeAberto(c.e.dir, p.Dono.CLI)
	}
	return p, avisos, err
}

// ---------- o que o dono disse ----------

// efforts: como o dono diz cada um em português.
var efforts = map[string][]string{"low": {"baixo", "baixa"}, "medium": {"médio", "média", "medio", "media"}, "high": {"alto", "alta"},
	"xhigh": {"muito alto", "altíssimo", "altissimo"}, "max": {"máximo", "máxima", "maximo", "maxima"}}

// palavras: só letras e números, em minúsculas, com um espaço entre elas e nas pontas, para comparar palavra inteira.
func palavras(s string) string {
	return " " + strings.Join(strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }), " ") + " "
}

// dita é uma palavra do dono, na frase (até o ponto) em que ele a escreveu.
type dita struct {
	p      string
	frase  int
	negada bool // há uma negação antes dela na mesma frase
}

var (
	reFimDeFrase = regexp.MustCompile(`[.!?;]+(\s+|$)|\n[ \t\r]*\n`) // a quebra de linha sozinha não: ele quebra no meio
	negacoes     = []string{"não", "nao", "ñ", "n", "nem", "nunca", "jamais", "sem", "not", "don", "never"}
)

func ditas(s string) (d []dita) {
	for i, f := range reFimDeFrase.Split(s, -1) {
		negada := false
		for _, p := range strings.Fields(palavras(f)) {
			d = append(d, dita{p, i, negada})
			negada = negada || slices.Contains(negacoes, p)
		}
	}
	return d
}

// onde: as posições em que o nome aparece inteiro.
func onde(d []dita, nome string) (em []int) {
	n := strings.Fields(palavras(nome))
	for i := 0; len(n) > 0 && i+len(n) <= len(d); i++ {
		if slices.EqualFunc(d[i:i+len(n)], n, func(x dita, p string) bool { return x.p == p }) {
			em = append(em, i)
		}
	}
	return em
}

// cita: o dono disse algum dos nomes, sem negar antes.
func cita(d []dita, nomes ...string) bool {
	return slices.ContainsFunc(nomes, func(x string) bool {
		return slices.ContainsFunc(onde(d, x), func(i int) bool { return !d[i].negada })
	})
}

// nomesModelo: o id inteiro e a família: "opus" pede claude-opus-9[1m].
func nomesModelo(modelo string) []string {
	nomes := []string{modelo}
	for _, x := range strings.Fields(palavras(modelo)) {
		if len(x) > 2 && x != "claude" && strings.IndexFunc(x, unicode.IsNumber) < 0 {
			nomes = append(nomes, x)
		}
	}
	return nomes
}

func citaModelo(d []dita, modelo string) bool { return cita(d, nomesModelo(modelo)...) }

// citaEsforco: o nome em inglês vale sozinho; "alto" e os outros em português, só com "esforço" ou "effort" por perto, porque
// sozinhos falam de prioridade, de tela e do que for. "muito alto" é xhigh, e não high.
func citaEsforco(d []dita, effort string) bool {
	if cita(d, effort) {
		return true
	}
	return slices.ContainsFunc(efforts[effort], func(nome string) bool {
		tam := len(strings.Fields(nome))
		return slices.ContainsFunc(onde(d, nome), func(i int) bool {
			if d[i].negada || effort == "high" && i > 0 && d[i-1].p == "muito" {
				return false
			}
			for j := max(0, i-3); j < min(len(d), i+tam+3); j++ {
				if d[j].frase == d[i].frase && slices.Contains([]string{"esforço", "esforco", "effort"}, d[j].p) {
					return true
				}
			}
			return false
		})
	})
}

// porqueNaoVale: o nome está lá e mesmo assim não é um pedido; "" = não está.
func porqueNaoVale(d []dita, campo string, nomes []string) string {
	for _, nome := range nomes {
		for _, i := range onde(d, nome) {
			switch {
			case d[i].negada:
				return fmt.Sprintf("antes de %s há uma negação (não, sem, nunca)", nome)
			case campo == "effort" && i > 0 && d[i-1].p == "muito":
				return "“muito alto” é xhigh, e não high"
			case campo == "effort":
				return "baixo, médio, alto e máximo só valem com “esforço” ou “effort” por perto"
			}
		}
	}
	return ""
}

func dizer(porques []string) string {
	if len(porques) == 0 {
		return ""
	}
	return strings.Join(porques, "; ") + ". "
}

// perguntarAoDecisor manda o trecho e devolve a escolha. Na falha, guarda o motivo na pasta da task e devolve as linhas. Só
// depois do que recusaria a delegação de qualquer jeito, para não mandar texto à toa.
func (n *Nucleo) perguntarAoDecisor(c chamador, t RegTask, a argsDelegar, tab Tabela) (*decisao, error) {
	if err := c.e.jaNaFila(t); err != nil {
		return nil, err
	}
	if t.Estado == "delegada" {
		return nil, recusado("%s já está delegada", t.Codigo)
	}
	if _, err := n.pastaPedida(c.e.Caminho, a.Pasta); err != nil {
		return nil, err
	}
	trecho, motivo := trechoDaTask(a.Task, c.e.Caminho)
	d := decisao{Tentativas: []tentativaDecisor{}, Motivo: cmp.Or(motivo, dadoNasLinhas(tab.Linhas))}
	if d.Motivo == "" {
		var err error
		linhas, de := linhasParaEnviar(tab.Linhas)
		if d, err = n.decisor.decidir(n.ctx, func() []servicoDecisor { return n.servicosDoDecisor(tab) }, trecho, linhas); err != nil {
			return nil, err
		}
		d.Linha, d.Segunda = de[d.Linha], de[d.Segunda]
	}
	if d.Linha != "" {
		return &d, nil
	}
	n.evento(c.e.Caminho, map[string]any{"ev": "decisor", "agente": c.a.SessaoNome, "task": t.Codigo, "falhou": d})
	if err := gravarJSON(arqDecisor(c.e.dirTask(c.m, t)), d); err != nil {
		return nil, fmt.Errorf("o decisor falhou, e não consegui guardar isso na task: %w", err)
	}
	return nil, &decisorFalhou{fmt.Sprintf("Nenhum ajudante abriu para %s: o decisor falhou (%s).\nConte isso ao dono em uma linha. Nesta task, agora quem escolhe é você: "+
		"chame c-delegate de novo, com a mesma task e a linha. O que o dono pediu continua valendo: mantenha dono e o que foi com ele.\n%s", t.Codigo, d.porque(), listaLinhas(tab))}
}

// donoDisse acha a frase nas mensagens que o dono escreveu nesta missão, da mais nova para a mais velha, e devolve as
// palavras dela como estão lá, com a negação que a mensagem põe antes. Uma palavra só vale quando é a mensagem inteira, para o
// palpite não entrar como pedido dele. Texto que ele colou não conta: pode ser de outra pessoa.
func (n *Nucleo) donoDisse(c chamador, frase string) (comoDisse []dita, err error) {
	tam := len(strings.Fields(palavras(frase)))
	as, err := c.e.reg.Agentes(c.m.ID)
	if err != nil {
		return nil, err
	}
	for _, a := range slices.Backward(as) {
		if a.Papel != "orquestrador" {
			continue
		}
		l, err := c.e.leitorConversa(a)
		if err != nil {
			return nil, err
		}
		achou, err := l.algum(func(it itemConversa) bool {
			if it.Tipo != "dono" && it.Tipo != "fila" && it.Tipo != "comando" {
				return false
			}
			d := ditas(it.Texto)
			em := onde(d, frase)
			if len(em) == 0 || tam == 1 && len(d) != 1 {
				return false
			}
			i := em[len(em)-1] // repetida na mensagem, vale o que ele disse por último
			comoDisse = d[i : i+tam]
			return true
		})
		if achou || err != nil {
			return comoDisse, err
		}
	}
	if tam == 1 {
		return nil, errado("dono: copie a frase inteira do dono: %q é uma palavra só, e só vale quando é a mensagem inteira dele", frase)
	}
	return nil, errado("dono: não achei %q nas mensagens do dono nesta missão. Copie a frase como ele escreveu, ou tire dono, linha, cli, modelo e effort e deixe o decisor escolher", frase)
}

// naTela é a frase dos Detalhes e do Mapa: quem escolheu a linha do ajudante; "" = não houve linha nem pedido do dono.
func (g escolhaGuardada) naTela() string {
	var pediu []string // além da linha
	for _, c := range [][2]string{{"modelo", "modelo"}, {"effort", "esforço"}} {
		if g.De[c[0]] == "dono" {
			pediu = append(pediu, c[1])
		}
	}
	if len(pediu) == 0 && g.De["cli"] == "dono" { // junto de um modelo, ela é deduzida dele
		pediu = []string{"cli"}
	}
	dono := strings.Join(pediu, " e ")
	d := g.Decisor
	var s string
	switch {
	case g.Linha == "" && g.Dono == "":
		return ""
	case g.Linha == "":
		return "pedido seu: " + dono
	case d != nil && d.Linha != "":
		s = fmt.Sprintf("Linha: %s, %s (Jev)", g.Titulo, porcento(d.Certeza))
		if d.Segunda != "" {
			s += fmt.Sprintf(". Segunda: %s, %s", d.Segunda, porcento(d.CertezaSegunda))
		}
	case d != nil:
		s = fmt.Sprintf("Linha: %s, escolha do orquestrador, porque o Jev falhou: %s", g.Titulo, d.resumo())
	case g.De["linha"] == "dono":
		s = fmt.Sprintf("Linha: %s, pedido seu", g.Titulo)
	default:
		s = fmt.Sprintf("Linha: %s, escolha do orquestrador", g.Titulo)
	}
	if dono != "" {
		s += ". Pedido seu: " + dono
	}
	return s
}

// recibo vai no fim da resposta do c-delegate, que já diz cli, modelo e effort. Sem tabela nem skills, é vazio.
func recibo(r Resolvido, t Tabela) string {
	var s []string
	if r.Linha != "" {
		s = append(s, "Linha: "+r.Titulo+r.Decisor.recibo()+".")
	}
	if r.Dono != "" {
		var pediu []string
		for _, campo := range []string{"linha", "modelo", "effort"} {
			if r.De[campo] == "dono" {
				pediu = append(pediu, campo)
			}
		}
		s = append(s, fmt.Sprintf("O dono pediu %s: %q.", cmp.Or(strings.Join(pediu, " e "), "a cli"), r.Dono))
	}
	if len(r.Skills) > 0 {
		s = append(s, "Skills: "+strings.Join(r.Skills, ", ")+".")
	}
	if r.Porque != "" {
		var trocou []string
		for _, campo := range []string{"cli", "modelo", "effort"} {
			if r.De[campo] == "troca" {
				trocou = append(trocou, campo)
			}
		}
		s = append(s, fmt.Sprintf("Você trocou %s da linha: %q.", strings.Join(trocou, " e "), r.Porque))
	}
	if r.Linha == "" && len(t.Linhas) > 0 && r.De["modelo"] != "passo" && r.De["modelo"] != "dono" {
		s = append(s, "Foi sem linha. A tabela do dono tem: "+titulos(t)+".")
	}
	if len(r.Avisos) > 0 {
		s = append(s, "Atenção: "+strings.Join(r.Avisos, "; ")+".")
	}
	if len(s) == 0 {
		return ""
	}
	return "\n" + strings.Join(s, " ")
}

// ---------- guardar e ler de volta ----------

// guardarEscolha põe a escolha na pasta do ajudante e no log. contaCodex: a da missão, para quem pode ir para o Codex.
// Sem linha, skills, MCPs, pedido do dono, pasta, marca do teto nem time não há o que guardar: o resto está no registro.
func (n *Nucleo) guardarEscolha(c chamador, t RegTask, aj RegAgente, r Resolvido, pasta, contaCodex string, mcps []string) error {
	if r.Linha == "" && len(r.Skills) == 0 && r.Dono == "" && pasta == "" && len(mcps) == 0 && r.NoTeto == nil && r.Time == "" {
		return nil
	}
	g := escolhaGuardada{Resolvido: r, Quem: cmp.Or(r.De["linha"], c.a.Papel), Pasta: pasta, MCPs: mcps}
	if r.Time != "" {
		g.Quem = "time"
	}
	if r.NoTeto != nil {
		g.ContaCodex = contaCodex
	}
	if err := gravarJSON(arqEscolha(filepath.Join(c.e.dirTask(c.m, t), aj.Codigo())), g); err != nil {
		return err
	}
	n.evento(c.e.Caminho, map[string]any{"ev": "escolha", "agente": aj.SessaoNome, "task": t.Codigo, "escolha": g})
	return nil
}

func lerEscolha(dirAjudante string) (g escolhaGuardada, err error) {
	if err = lerJSON(arqEscolha(dirAjudante), &g); errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	return g, err
}

// skillsDe: as que a delegação deu ao ajudante. O arquivo ilegível é contado a ele pelo c-my-task.
func (e *espaco) skillsDe(a RegAgente) []string {
	dir, err := e.dirAgente(a)
	if err != nil {
		return nil
	}
	g, _ := lerEscolha(dir)
	return g.Skills
}

const linhaDasSkills = "- Antes de começar, carregue as skills: %s. Se alguma não abrir, siga sem ela e diga na entrega.\n"

// linhaSkills é a do c-my-task.
func linhaSkills(dirAjudante string) string {
	g, err := lerEscolha(dirAjudante)
	switch {
	case err != nil:
		return fmt.Sprintf("- As skills desta task não puderam ser lidas (%v): siga sem elas e diga isso na entrega.\n", err)
	case len(g.Skills) == 0:
		return ""
	}
	return fmt.Sprintf(linhaDasSkills, strings.Join(g.Skills, ", "))
}
