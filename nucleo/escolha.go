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
	"slices"
	"strings"
)

// escolhaGuardada é o escolha.json. Só existe se a delegação disse uma linha, skills ou pasta; cli, modelo e effort valem os do registro.
type escolhaGuardada struct {
	Resolvido
	Quem  string `json:"quem"`            // quem escolheu a linha
	Pasta string `json:"pasta,omitempty"` // onde ele trabalha, se não é a pasta do projeto (pasta_ajudante.go)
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

// maquina: e nil = fora de um projeto, onde não há clis.json para conferir a CLI. O agente não é conferido: ainda não é usado.
func (n *Nucleo) maquina(e *espaco) (Maquina, error) {
	pasta, projeto := cmp.Or(os.Getenv("CLAUDE_CONFIG_DIR"), filepath.Join(n.Casa, ".claude")), ""
	var m Maquina
	if e != nil {
		projeto = e.Caminho
		moldes, err := lerCLIs(e.dir)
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

// escolher tira do pedido com o que o ajudante nasce. Sem linha, é o que veio, conferido por quem chama; o que o orquestrador
// diz sai como "troca". O que o passo do workflow manda vale mais que os dois.
func (n *Nucleo) escolher(e *espaco, a argsDelegar, passo PassoWorkflow) (Resolvido, Tabela, error) {
	t := n.tabela(e.Caminho)
	pedido := Escolha{CLI: a.CLI, Modelo: a.Modelo, Effort: a.Effort, Skills: a.Skills}
	r := Resolvido{Escolha: pedido, De: map[string]string{}}
	if campo, msg := conferirEscolha("", Escolha{Skills: a.Skills}); campo != "" {
		return r, t, errado("%s: %s", campo, msg)
	}
	m, err := n.maquina(e)
	if err != nil {
		return r, t, err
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
		return r, t, nil
	}
	id, err := acharLinha(t, nome)
	if err != nil {
		return r, t, err
	}
	if pedido.CLI != "" { // a CLI que falta na linha cai no padrão; a que falta no pedido é engano de quem pede
		if _, err := moldeDe(e.dir, pedido.CLI); err != nil {
			return r, t, err
		}
	}
	r, err = resolver(t, PedidoTabela{Linha: id, Passo: manda, Troca: pedido, Porque: a.Porque}, m)
	r.semUso()
	r.Avisos = append(r.Avisos, ignorados...)
	return r, t, err
}

// recibo vai no fim da resposta do c-delegate, que já diz cli, modelo e effort. Sem tabela nem skills, é vazio.
func recibo(r Resolvido, t Tabela) string {
	var s []string
	if r.Linha != "" {
		s = append(s, "Linha: "+r.Titulo+".")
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
	if r.Linha == "" && len(t.Linhas) > 0 && r.De["modelo"] != "passo" {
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

// guardarEscolha põe a escolha na pasta do ajudante e no log. Sem linha, skills nem pasta não há o que guardar: o resto está no registro.
func (n *Nucleo) guardarEscolha(c chamador, t RegTask, aj RegAgente, r Resolvido, pasta string) error {
	if r.Linha == "" && len(r.Skills) == 0 && pasta == "" {
		return nil
	}
	g := escolhaGuardada{r, c.a.Papel, pasta}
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

// linhaSkills é a do c-my-task.
func linhaSkills(dirAjudante string) string {
	g, err := lerEscolha(dirAjudante)
	switch {
	case err != nil:
		return fmt.Sprintf("- As skills desta task não puderam ser lidas (%v): siga sem elas e diga isso na entrega.\n", err)
	case len(g.Skills) == 0:
		return ""
	}
	return "- Antes de começar, carregue as skills: " + strings.Join(g.Skills, ", ") + ". Se alguma não abrir, siga sem ela e diga na entrega.\n"
}
