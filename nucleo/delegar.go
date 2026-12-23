package main

// Task para um ajudante: criar (c-prepare-task), delegar (c-delegate) e reabrir a conversa de um que já acabou.

import (
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

type argsPreparar struct {
	Pedido string `json:"pedido" jsonschema:"o pedido do dono, em uma ou poucas frases"`
}
type argsDelegar struct {
	ID     string `json:"id" jsonschema:"id devolvido por c-prepare-task"`
	Task   string `json:"task" jsonschema:"o task.md completo, no modelo devolvido por c-prepare-task"`
	CLI    string `json:"cli" jsonschema:"chave do clis.json (ex.: claude)"`
	Modelo string `json:"modelo" jsonschema:"ex.: haiku, sonnet, opus"`
	Effort string `json:"effort" jsonschema:"low, medium, high, xhigh ou max"`
	Etapa  string `json:"etapa,omitempty" jsonschema:"F3.2: a etapa a que a task pertence; vazio: avulsa ou, se redelegada, a mesma"`
}

func (n *Nucleo) preparar(c chamador, a argsPreparar) (string, error) {
	if strings.TrimSpace(a.Pedido) == "" {
		return "", errors.New("pedido vazio")
	}
	moldes, err := lerCLIs(c.e.dir)
	if err != nil {
		return "", err
	}
	t, err := c.e.reg.CriarTask(c.m.ID, c.a.ID, a.Pedido)
	if err != nil {
		return "", err
	}
	n.atualizarMissao(c.e, c.m.ID)
	return fmt.Sprintf("id: %s\n\nEscreva a task no modelo abaixo (troque cada parêntese pelo conteúdo; caminhos completos) e chame "+
		"c-delegate(id, task, cli, modelo, effort; etapa, se for de uma frente). CLIs: %s. Não há limite de ajudantes.\n\n%s",
		t.Codigo, nomesCLI(moldes), strings.ReplaceAll(modeloTask, "{{ID}}", t.Codigo)), nil
}

func nomesCLI(moldes map[string]string) string {
	return strings.Join(slices.Sorted(maps.Keys(moldes)), ", ")
}

func (n *Nucleo) delegar(c chamador, a argsDelegar) (string, error) {
	if strings.TrimSpace(a.Task) == "" {
		return "", errors.New("task vazia")
	}
	t, err := c.task(a.ID)
	if err != nil {
		return "", err
	}
	moldes, err := lerCLIs(c.e.dir)
	if err != nil {
		return "", err
	}
	molde, ok := moldes[a.CLI]
	if !ok {
		return "", fmt.Errorf("cli %q não está no clis.json. Use: %s", a.CLI, nomesCLI(moldes))
	}
	partes, err := partir(molde)
	if err != nil {
		return "", fmt.Errorf("clis.json, %q: %w", a.CLI, err)
	}
	switch claude := ehClaude(partes[0]); {
	case claude && !reModelo.MatchString(a.Modelo):
		return "", fmt.Errorf("modelo %q não existe. Use haiku, sonnet, opus, fable, best, opusplan ou default (com [1m] no fim, se quiser), ou um id completo claude-...", a.Modelo)
	case claude && !slices.Contains(esforcos, a.Effort):
		return "", fmt.Errorf("effort %q não existe. Use %s", a.Effort, strings.Join(esforcos, ", "))
	case !reToken.MatchString(a.Modelo) || !reToken.MatchString(a.Effort):
		return "", fmt.Errorf("modelo %q ou effort %q inválido", a.Modelo, a.Effort)
	}
	et, err := c.e.etapaDaTask(c.m, t, a.Etapa)
	if err != nil {
		return "", err
	}
	abrir := n.abrirNoApp
	if c.a.Terminal == "wt" {
		if n.Abridor == nil {
			return "", errors.New("este servidor não tem abridor de terminal wt")
		}
		abrir = n.Abridor.Abrir
	}
	aj, v, err := n.abrirAgente(c.e, func() (RegAgente, error) {
		return c.e.reg.Delegar(t.ID, c.a.ID, RegNovoAgente{Slug: c.e.Slug, Terminal: c.a.Terminal, CLI: a.CLI, Modelo: a.Modelo, Effort: a.Effort})
	})
	if err != nil {
		return "", err
	}
	var cmd Comando
	ab := n.aberturaDe(c.e, c.m, aj, filepath.Join(c.e.dirTask(c.m, t), aj.Codigo()))
	if et.ID != t.EtapaID { // só com a delegação aceita: recusada, a task fica onde estava
		err = c.e.reg.LigarTask(t.ID, et.ID)
	}
	if err == nil {
		err = gravarTask(c.e.dirTask(c.m, t), a.Task)
	}
	n.atualizarMissao(c.e, c.m.ID)
	if err == nil {
		cmd, err = n.comandoAjudante(c.e, t, ab, partes, "")
	}
	if err != nil {
		n.falhou(c.e, aj.ID, v, "nao_abriu")
		return "", err
	}
	n.fundo(func() {
		if err := abrir(cmd, ab); err != nil {
			n.evento(c.e.Caminho, map[string]any{"ev": "agente", "acao": "nao_abriu", "agente": aj.SessaoNome, "task": t.Codigo, "erro": err.Error()})
			n.falhou(c.e, aj.ID, v, "nao_abriu")
		}
	})
	return fmt.Sprintf("%s abrindo para %s (%s/%s/%s). O aviso da entrega chega sozinho: não fique consultando.",
		aj.Codigo(), t.Codigo, a.CLI, a.Modelo, a.Effort), nil
}

// reabrirAjudante continua a conversa de um ajudante encerrado, no app: mesmo agente, modelo e effort, sem pergunta
// inicial e sem tocar no task.md. Tudo é conferido antes de o registro mudar, porque reabrir mexe também na task.
func (n *Nucleo) reabrirAjudante(e *espaco, id int64) (RegAgente, error) {
	aj, err := e.reg.Agente(id)
	if err != nil {
		return aj, err
	}
	m, err := e.reg.Missao(aj.MissaoID)
	if err != nil {
		return aj, err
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
	case aj.Estado != "encerrado" && aj.Estado != "falhou":
		return aj, recusado("%s já está aberto", aj.Codigo())
	}
	if i := slices.IndexFunc(as, func(x RegAgente) bool {
		return x.TaskID == aj.TaskID && (x.Estado == "vivo" || x.Estado == "abrindo")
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
	retomar, err := e.sessaoParaRetomar(aj)
	if errors.Is(err, sql.ErrNoRows) {
		return aj, recusado("%s não tem conversa gravada para continuar", aj.Codigo())
	} else if err != nil {
		return aj, err
	}
	if err := n.semApp(); err != nil {
		return aj, err
	}
	aj, v, err := n.abrirAgente(e, func() (RegAgente, error) { return e.reg.Reabrir(id, "app") })
	if err != nil {
		return aj, err
	}
	ab := n.aberturaDe(e, m, aj, filepath.Join(e.dirTask(m, t), aj.Codigo()))
	cmd, err := n.comandoAjudante(e, t, ab, partes, retomar)
	if err == nil {
		err = n.abrirNoApp(cmd, ab)
	}
	if err != nil {
		n.falhou(e, id, v, "nao_abriu")
	}
	return aj, err
}

// gravarTask grava o task.md; o anterior vira task-<n>.md.
func gravarTask(dirT, texto string) error {
	if err := os.MkdirAll(dirT, 0o755); err != nil {
		return err
	}
	arq := filepath.Join(dirT, "task.md")
	if _, err := os.Stat(arq); err == nil {
		velho := ""
		for i := 1; ; i++ {
			velho = filepath.Join(dirT, fmt.Sprintf("task-%d.md", i))
			if _, err := os.Stat(velho); errors.Is(err, os.ErrNotExist) {
				break
			}
		}
		if err := os.Rename(arq, velho); err != nil {
			return err
		}
	}
	return os.WriteFile(arq, []byte(texto), 0o644)
}
