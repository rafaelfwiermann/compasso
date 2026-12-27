package main

// Os limites do Claude: "claude -p /usage", campo usage_report. O campo não é documentado: faltando, é "sem leitura".

import (
	"bufio"
	"encoding/json"
	"io"
	"slices"
	"time"
)

// --safe-mode desliga hooks, MCP, plugins e CLAUDE.md sem mexer no login. --model haiku e --tools "" são para o caso de
// uma versão tratar /usage como mensagem: gasta o mínimo, e a leitura para no primeiro sinal.
// NUNCA passar isto por um shell: o Git Bash troca "/usage" por um caminho, e ele vira mensagem.
var argsUsoClaude = []string{
	"-p", "/usage", "--output-format", "stream-json", "--verbose",
	"--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--tools", "", "--model", "haiku",
}

// argsLimitesClaude: com o que força a assinatura, porque o limite é o dela, seja qual for a escolha de cada projeto. pasta: a da conta.
func argsLimitesClaude(pasta string) ([]string, error) {
	s := map[string]any{}
	forcarAssinatura(s, pasta)
	b, err := json.Marshal(s)
	return append(slices.Clone(argsUsoClaude), "--settings", string(b)), err
}

type tokensClaude struct {
	Entrada   int `json:"input_tokens"`
	Saida     int `json:"output_tokens"`
	CacheCria int `json:"cache_creation_input_tokens"`
	CacheLe   int `json:"cache_read_input_tokens"`
}

func (t tokensClaude) gastou() bool { return t.Entrada+t.Saida+t.CacheCria+t.CacheLe > 0 }

type linhaClaude struct {
	Message struct {
		Model string       `json:"model"`
		Usage tokensClaude `json:"usage"`
	} `json:"message"`
	Usage       tokensClaude               `json:"usage"`
	ModelUsage  map[string]json.RawMessage `json:"modelUsage"`
	UsageReport struct {
		RateLimits struct {
			Limits []struct {
				Kind     string   `json:"kind"`
				Group    string   `json:"group"`
				Percent  *float64 `json:"percent"`
				ResetsAt string   `json:"resets_at"`
				Scope    struct {
					Model struct {
						DisplayName string `json:"display_name"`
					} `json:"model"`
					Surface any `json:"surface"`
				} `json:"scope"`
			} `json:"limits"`
			ExtraUsage struct {
				IsEnabled *bool `json:"is_enabled"`
			} `json:"extra_usage"`
		} `json:"rate_limits"`
	} `json:"usage_report"`
}

func (l *linhaClaude) gastou() bool {
	m := l.Message.Model
	return m != "" && m != "<synthetic>" || l.Message.Usage.gastou() || l.Usage.gastou() || len(l.ModelUsage) > 0
}

// lerUsoClaude lê o stream-json até o fim, ou até o primeiro sinal de que um modelo foi chamado.
func lerUsoClaude(saida io.Reader) (dadosUso, error) {
	var d dadosUso
	linhas := bufio.NewScanner(saida)
	linhas.Buffer(nil, 4<<20)
	for linhas.Scan() {
		var l linhaClaude
		err := json.Unmarshal(linhas.Bytes(), &l)
		if l.gastou() {
			return dadosUso{}, errGastou
		}
		if err != nil { // lixo, ou um campo que mudou de tipo e viraria 0
			continue
		}
		r := l.UsageReport.RateLimits
		for _, x := range r.Limits {
			j := JanelaUso{}
			switch {
			case x.Kind == "session":
				j.Nome = janela5h
			case x.Kind == "weekly_all":
				j.Nome = janelaSemana
			default: // o limite de um modelo ou de um lugar: sem o nome, seria confundido com o geral
				j.Grupo = x.Scope.Model.DisplayName
				if s, ok := x.Scope.Surface.(string); j.Grupo == "" && ok {
					j.Grupo = s
				}
				j.Grupo = nomeDeFora(j.Grupo)
				j.Nome = map[string]string{"session": janela5h, "weekly": janelaSemana}[x.Group]
				if j.Grupo == "" {
					continue
				}
			}
			if j.Nome == "" || x.Percent == nil || *x.Percent < 0 {
				continue
			}
			j.Usado = *x.Percent
			j.Volta, _ = time.Parse(time.RFC3339, x.ResetsAt)
			d.janelas = append(d.janelas, j)
		}
		if r.ExtraUsage.IsEnabled != nil {
			d.usoPago = r.ExtraUsage.IsEnabled
		}
	}
	if len(d.janelas) == 0 {
		return dadosUso{}, errFormato
	}
	return d, nil
}
