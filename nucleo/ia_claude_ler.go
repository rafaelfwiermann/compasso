package main

// Perguntar os modelos ao Claude Code, sem abrir terminal e sem gastar mensagem: "claude -p" em stream-json e o pedido
// "initialize". Ao abrir, ele busca na Anthropic os modelos que não vêm no programa, mas responde ao primeiro pedido com o que
// guardou da vez anterior. Por isso se espera a busca, que só aparece no log de depuração dele, e se pergunta de novo.
// Nada disso é documentado (conferido na 2.1.357): sem o sinal, a lista ainda vale, e a resposta diz que não se sabe se é a
// mais nova.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"slices"
	"time"
)

const (
	buscaFeita  = "Fetch ok"
	buscaFalhou = "Fetch failed"
	buscaPulada = "Skipped"
	semSinal    = ""
)

var avisosDaBusca = map[string]string{
	buscaFalhou: "Não consegui falar com a Anthropic: esta é a lista que o Claude instalado já tinha. Confira a internet e tente de novo.",
	buscaPulada: "O Claude Code não procurou modelos novos. Confira se você entrou na conta: sem ela, a lista é a que vem no programa.",
	semSinal:    "O Claude Code respondeu, mas não deu para saber se procurou modelos novos.",
}

var reBusca = regexp.MustCompile(`\[Bootstrap\] (Fetch ok|Fetch failed|Skipped|Response failed)`)

// leituraModelos: o que o Claude Code respondeu. busca é uma das de cima.
type leituraModelos struct {
	modelos       []ModeloClaude
	versao, busca string
}

// lerModelosClaude abre o Claude Code. Com id, só confere se aquele modelo existe para a conta da pessoa.
func lerModelosClaude(ctx context.Context, casa, id string) (l leituraModelos, err error) {
	exe := acharClaudeUso()
	if exe == "" {
		return l, errSemPrograma
	}
	s := map[string]any{}
	forcarAssinatura(s, casa) // a lista é a da assinatura, com que os terminais abrem
	b, err := json.Marshal(s)
	if err != nil {
		return l, err
	}
	registro, err := os.CreateTemp("", "compasso-modelos-*.log")
	if err != nil {
		return l, err
	}
	_ = registro.Close()
	defer os.Remove(registro.Name()) // depois do conversar, que espera o programa sair
	args := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
		"--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--tools", "", "--model", "haiku",
		"--settings", string(b), "--debug-file", registro.Name()}
	busca := func() string {
		texto, _ := os.ReadFile(registro.Name())
		if m := reBusca.FindSubmatch(texto); m != nil {
			if string(m[1]) == "Response failed" {
				return buscaFalhou
			}
			return string(m[1])
		}
		return semSinal
	}
	_, err = conversar(ctx, exe, args, envLeitura(os.Environ()), os.TempDir(), func(entrada io.WriteCloser, saida io.Reader) (dadosUso, error) {
		var err error
		l, err = falarModelos(ctx, entrada, saida, id, busca, 200*time.Millisecond, 15*time.Second)
		return dadosUso{}, err
	})
	return l, err
}

type respostaControle struct {
	Tipo     string `json:"type"`
	Response struct {
		ID       string `json:"request_id"`
		Subtype  string `json:"subtype"`
		Codigo   string `json:"error_code"`
		Response struct {
			Versao  string `json:"claude_code_version"`
			Modelos []struct {
				Valor     string   `json:"value"`
				Resolvido string   `json:"resolvedModel"`
				Nome      string   `json:"displayName"`
				Frase     string   `json:"description"`
				Efforts   []string `json:"supportedEffortLevels"`
			} `json:"models"`
		} `json:"response"`
	} `json:"response"`
}

func (r respostaControle) leitura() leituraModelos {
	l := leituraModelos{versao: umaLinha(r.Response.Response.Versao, 40)}
	for _, x := range r.Response.Response.Modelos {
		m := ModeloClaude{ID: x.Valor, Nome: umaLinha(x.Nome, 60), Frase: umaLinha(x.Frase, 200)}
		if x.Valor == "default" || !reIDModelo.MatchString(x.Valor) { // "default" é o "Padrão" do menu
			continue
		}
		if m.Nome == "" {
			m.Nome = nomeDoModelo(x.Valor)
		}
		if x.Resolvido != x.Valor && reIDModelo.MatchString(x.Resolvido) {
			m.Hoje = nomeDoModelo(x.Resolvido)
		}
		for _, e := range esforcos {
			if slices.Contains(x.Efforts, e) {
				m.Efforts = append(m.Efforts, e)
			}
		}
		l.modelos = append(l.modelos, m)
	}
	return l
}

// falarModelos conduz a conversa. busca diz como foi a busca na Anthropic ("" = ainda não se sabe); passo, de quanto em
// quanto tempo olhar, e prazo, quanto esperar por ela.
func falarModelos(ctx context.Context, entrada io.Writer, saida io.Reader, id string, busca func() string, passo, prazo time.Duration) (l leituraModelos, err error) {
	respostas := make(chan respostaControle, 8)
	go func() {
		defer close(respostas)
		linhas := bufio.NewScanner(saida)
		linhas.Buffer(nil, 16<<20)
		for linhas.Scan() {
			var r respostaControle
			if json.Unmarshal(linhas.Bytes(), &r) == nil && r.Tipo == "control_response" {
				select {
				case respostas <- r:
				case <-ctx.Done():
					return
				}
			}
		}
	}()
	pedidos := 0
	pedir := func(pedido map[string]string) (r respostaControle, err error) {
		pedidos++
		este := fmt.Sprint(pedidos)
		if err := json.NewEncoder(entrada).Encode(map[string]any{"type": "control_request", "request_id": este, "request": pedido}); err != nil {
			return r, errMudo
		}
		for {
			select {
			case r, vivo := <-respostas:
				if !vivo {
					return r, errMudo
				}
				if r.Response.ID == este {
					return r, nil
				}
			case <-ctx.Done():
				return r, ctx.Err()
			}
		}
	}
	comecar := map[string]string{"subtype": "initialize"}
	r, err := pedir(comecar)
	if err != nil {
		return l, err
	}
	if id != "" {
		r, err = pedir(map[string]string{"subtype": "set_model", "model": id})
		if err == nil && r.Response.Subtype != "success" {
			err = erroDoID(r.Response.Codigo)
		}
		return l, err
	}
	if l = r.leitura(); len(l.modelos) == 0 {
		return l, errMudo
	}
	fim := time.Now().Add(prazo)
	como := busca()
	for ; como == semSinal && time.Now().Before(fim); como = busca() {
		if err := dormir(ctx, passo); err != nil {
			return l, err
		}
	}
	if como != buscaFeita {
		l.busca = como
		return l, nil
	}
	if err := dormir(ctx, passo); err != nil { // o "Fetch ok" vem um instante antes de ele guardar a lista
		return l, err
	}
	if r, err = pedir(comecar); err != nil {
		return l, err
	}
	if nova := r.leitura(); len(nova.modelos) > 0 {
		nova.busca = buscaFeita
		return nova, nil
	}
	return l, nil // não repete o pedido: vale a primeira, sem dizer que é a mais nova
}

var errMudo = errors.New("O Claude Code não respondeu à pergunta dos modelos. Atualize o Claude Code e tente de novo")

func dormir(ctx context.Context, d time.Duration) error {
	select {
	case <-time.After(d):
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func erroDoID(codigo string) error {
	switch codigo {
	case "not_found":
		return erroCampo{"id", "Este modelo não existe, ou a sua conta não tem acesso a ele. Nada mudou"}
	case "check_unreachable":
		return erroCampo{"id", "Sem resposta da Anthropic: não consegui conferir. Confira a internet e tente de novo"}
	}
	return erroCampo{"id", "O Claude Code não conseguiu conferir este modelo. Veja se você entrou na conta e tente de novo"}
}
