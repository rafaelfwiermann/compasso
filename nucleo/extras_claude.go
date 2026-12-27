package main

// Perguntar ao Claude Code as skills, os agents e os plugins que ele tem numa pasta, sem terminal, sem mensagem ao modelo e
// sem abrir MCP nem rodar hook de ninguém (conferido na 2.1.358). O "initialize" dá os nomes e as frases, o
// "get_context_usage" a origem e o tamanho, e o "plugin list --json" os plugins. Nada disso é documentado. Os MCPs vêm dos
// arquivos (mcps.go).

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	prazoExtras   = 20 * time.Second
	prazoTamanhos = 10 * time.Second // o dos tamanhos espera a Anthropic contar tokens: sem resposta, a lista sai sem eles
)

// itemClaude: uma skill ou um agent como o Claude conta. Fonte vazia: a dos que vêm com ele.
type itemClaude struct {
	Nome, Descricao, Fonte, Plugin string // Plugin: nome@loja
	Tokens                         int
}

type pluginClaude struct {
	ID          string `json:"id"`
	Scope       string `json:"scope"`
	Enabled     bool   `json:"enabled"`
	ProjectPath string `json:"projectPath"`
	InstallPath string `json:"installPath"`
	// plugin instalado de uma pasta: o Claude lê dela, e não da cópia
	ReadFromFolder string   `json:"readFromFolder"`
	Errors         []string `json:"errors"`
}

// doClaude: o que o programa respondeu. Uma parte pode falhar sem a outra; com erroSkills ainda pode vir o que deu.
type doClaude struct {
	skills, agents          []itemClaude
	plugins                 []pluginClaude
	erroSkills, erroPlugins error
}

var errExtrasMudo = errors.New("o Claude Code não respondeu. Atualize o Claude Code e tente de novo")

// lerExtrasDoClaude abre o Claude Code na pasta, duas vezes ao mesmo tempo. ajustes vai no --settings da primeira.
func lerExtrasDoClaude(ctx context.Context, pasta string, ajustes map[string]any) (d doClaude) {
	exe := acharClaudeUso()
	b, err := json.Marshal(ajustes)
	if exe == "" {
		err = errors.New("não achei o Claude Code neste computador: instale-o ou veja em Suas IAs, Claude")
	}
	if err != nil {
		return doClaude{erroSkills: err, erroPlugins: err}
	}
	env := envLeitura(os.Environ())
	if cfg := os.Getenv("CLAUDE_CONFIG_DIR"); cfg != "" { // o envLeitura tira tudo que é CLAUDE_
		env = append(env, "CLAUDE_CONFIG_DIR="+cfg)
	}
	ctx, cancelar := context.WithTimeout(ctx, prazoExtras)
	defer cancelar()
	var espera sync.WaitGroup
	espera.Go(func() {
		args := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
			"--strict-mcp-config", "--no-session-persistence", "--model", "haiku", "--settings", string(b)}
		_, err := conversar(ctx, exe, args, env, pasta, func(entrada io.WriteCloser, saida io.Reader) (dadosUso, error) {
			d.skills, d.agents, d.erroSkills = falarExtras(ctx, entrada, saida, prazoTamanhos)
			return dadosUso{}, d.erroSkills
		})
		d.erroSkills = semPrazo(err)
	})
	espera.Go(func() {
		_, err := conversar(ctx, exe, []string{"plugin", "list", "--json"}, env, pasta, func(entrada io.WriteCloser, saida io.Reader) (dadosUso, error) {
			_ = entrada.Close()
			texto, err := io.ReadAll(io.LimitReader(saida, 8<<20))
			if err == nil && json.Unmarshal(texto, &d.plugins) != nil { // sem o erro do json: ele repete o que veio, que tem os MCPs
				err = errors.New("o Claude Code não listou os plugins. Atualize o Claude Code e tente de novo")
			}
			return dadosUso{}, err
		})
		d.erroPlugins = semPrazo(err)
	})
	espera.Wait()
	return d
}

func semPrazo(err error) error {
	if errors.Is(err, context.DeadlineExceeded) {
		return errors.New("o Claude Code demorou demais para responder. Tente atualizar")
	}
	return err
}

type contextoClaude struct {
	Skills struct {
		Lista []struct {
			Name, Source, PluginID string
			Tokens                 int
		} `json:"skillFrontmatter"`
	}
	Agents []struct {
		AgentType, Source, PluginID string
		Tokens                      int
	}
}

type inicioClaude struct {
	Commands []struct{ Name, Description, Source, DescriptionEnding string }
	Agents   []struct{ Name, Description string }
}

// falarExtras conduz a conversa. Sem os tamanhos (prazo), devolve o que o initialize já disse, com o erro: as skills da
// pessoa, do projeto e de plugin, e todos os agents.
func falarExtras(ctx context.Context, entrada io.Writer, saida io.Reader, prazo time.Duration) (skills, agents []itemClaude, err error) {
	controle := controleDoClaude(entrada, saida)
	pedir := func(ctx context.Context, qual string, em any) error {
		linha, err := controle(ctx, map[string]string{"subtype": qual})
		if err != nil {
			return err
		}
		var r struct {
			Response struct {
				Subtype  string
				Response json.RawMessage
			}
		}
		if json.Unmarshal(linha, &r) != nil || r.Response.Subtype != "success" || json.Unmarshal(r.Response.Response, em) != nil {
			return errExtrasMudo
		}
		return nil
	}
	var inicio inicioClaude
	if err := pedir(ctx, "initialize", &inicio); err != nil {
		if errors.Is(err, errSemResposta) {
			err = errExtrasMudo
		}
		return nil, nil, err
	}
	curto, cancelar := context.WithTimeout(ctx, prazo)
	defer cancelar()
	var uso contextoClaude
	erroUso := pedir(curto, "get_context_usage", &uso)

	frases := map[string]string{}
	for _, c := range inicio.Commands {
		frases[c.Name] = strings.TrimSuffix(c.Description, c.DescriptionEnding)
	}
	doAgent := map[string]int{}
	for _, a := range inicio.Agents {
		doAgent[a.Name] = len(agents)
		agents = append(agents, itemClaude{Nome: a.Name, Descricao: a.Description})
	}
	for _, a := range uso.Agents {
		if i, tem := doAgent[a.AgentType]; tem {
			agents[i].Fonte, agents[i].Plugin, agents[i].Tokens = a.Source, a.PluginID, a.Tokens
		}
	}
	for _, s := range uso.Skills.Lista {
		skills = append(skills, itemClaude{Nome: s.Name, Descricao: frases[s.Name], Fonte: s.Source, Plugin: s.PluginID, Tokens: s.Tokens})
	}
	if erroUso == nil {
		return skills, agents, nil
	}
	fontes := map[string]string{"user": "userSettings", "project": "projectSettings"}
	for _, c := range inicio.Commands {
		if fonte := fontes[c.Source]; fonte != "" {
			skills = append(skills, itemClaude{Nome: c.Name, Descricao: frases[c.Name], Fonte: fonte})
		} else if strings.Contains(c.Name, ":") {
			skills = append(skills, itemClaude{Nome: c.Name, Descricao: frases[c.Name], Fonte: "plugin"})
		}
	}
	return skills, agents, errors.New("sem resposta aos tamanhos (confira a internet): faltam eles, as skills que vêm com o Claude e a origem dos agents")
}
