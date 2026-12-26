package main

// Os limites do Codex: "codex app-server", método account/rateLimits/read (JSON-RPC, uma mensagem por linha). A pergunta serve
// também aos modelos, às instruções e ao plano (ia_codex.go).

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"slices"
	"strings"
	"time"
)

// Sem hooks, plugins nem apps. Os MCP da pessoa só abrem numa conversa, que aqui não existe.
var argsUsoCodex = []string{"app-server", "--disable", "hooks", "--disable", "plugins", "--disable", "apps"}

const (
	ola             = `{"id":0,"method":"initialize","params":{"clientInfo":{"name":"compasso","title":"compasso","version":"1"}}}` + "\n"
	olaExperimental = `{"id":0,"method":"initialize","params":{"clientInfo":{"name":"compasso","title":"compasso","version":"1"},"capabilities":{"experimentalApi":true}}}` + "\n"
)

func falarCodex(entrada io.WriteCloser, saida io.Reader) (dadosUso, error) {
	linha, err := perguntarCodex(entrada, saida, "account/rateLimits/read", nil)
	if err != nil {
		return dadosUso{}, err
	}
	return lerUsoCodex(linha)
}

// perguntarCodex se apresenta, faz uma pergunta e devolve a linha da resposta, boa ou não.
func perguntarCodex(entrada io.Writer, saida io.Reader, metodo string, params any) ([]byte, error) {
	return novaFalaCodex(entrada, saida).perguntar(metodo, params)
}

// falaCodex: uma conversa com o app-server, uma pergunta por vez.
type falaCodex struct {
	entrada io.Writer
	linhas  *bufio.Scanner
	vez     int // o id da última pergunta; 0 = ainda não se apresentou
	// a fila de recados (fila_codex.go) só responde a quem pede os métodos experimentais
	experimental bool
}

func novaFalaCodex(entrada io.Writer, saida io.Reader) *falaCodex {
	linhas := bufio.NewScanner(saida)
	linhas.Buffer(nil, 4<<20)
	return &falaCodex{entrada: entrada, linhas: linhas}
}

// perguntar devolve a linha da resposta, que só vale até a próxima pergunta.
func (f *falaCodex) perguntar(metodo string, params any) ([]byte, error) {
	if f.vez == 0 {
		oi := ola
		if f.experimental {
			oi = olaExperimental
		}
		if _, err := io.WriteString(f.entrada, oi); err != nil {
			return nil, errFormato
		}
		if _, err := f.resposta(0); err != nil {
			return nil, err
		}
		if _, err := io.WriteString(f.entrada, `{"method":"initialized"}`+"\n"); err != nil {
			return nil, errFormato
		}
	}
	f.vez++
	pergunta := map[string]any{"id": f.vez, "method": metodo}
	if params != nil {
		pergunta["params"] = params
	}
	b, err := json.Marshal(pergunta)
	if err != nil {
		return nil, err
	}
	if _, err := f.entrada.Write(append(b, '\n')); err != nil {
		return nil, errFormato
	}
	return f.resposta(f.vez)
}

func (f *falaCodex) resposta(id int) ([]byte, error) {
	for f.linhas.Scan() {
		var m struct {
			ID     *int   `json:"id"`
			Method string `json:"method"` // aviso ou pedido dele: não é resposta
		}
		if json.Unmarshal(f.linhas.Bytes(), &m) == nil && m.ID != nil && *m.ID == id && m.Method == "" {
			return f.linhas.Bytes(), nil
		}
	}
	return nil, errFormato
}

type janelaCodex struct {
	UsedPercent        *float64 `json:"usedPercent"`
	WindowDurationMins int      `json:"windowDurationMins"`
	ResetsAt           int64    `json:"resetsAt"`
}

type limiteCodex struct {
	LimitName string       `json:"limitName"`
	Primary   *janelaCodex `json:"primary"`
	Secondary *janelaCodex `json:"secondary"`
	Credits   *struct {
		HasCredits bool `json:"hasCredits"`
		Unlimited  bool `json:"unlimited"`
	} `json:"credits"`
}

// lerUsoCodex lê a resposta de account/rateLimits/read. O accountId e o que mais vier ficam de fora.
func lerUsoCodex(resposta []byte) (dadosUso, error) {
	var r struct {
		Error *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		Result struct {
			RateLimits          *limiteCodex            `json:"rateLimits"`
			RateLimitsByLimitID map[string]*limiteCodex `json:"rateLimitsByLimitId"`
		} `json:"result"`
	}
	if json.Unmarshal(resposta, &r) != nil {
		return dadosUso{}, errFormato
	}
	if e := r.Error; e != nil {
		switch {
		case strings.Contains(e.Message, "authentication required"):
			return dadosUso{}, errSemLogin
		case e.Code == -32601: // o método não existe nesta versão
			return dadosUso{}, errFormato
		}
		return dadosUso{}, errSemConsulta
	}
	limites := r.Result.RateLimitsByLimitID
	if len(limites) == 0 {
		limites = map[string]*limiteCodex{"codex": r.Result.RateLimits}
	}
	var d dadosUso
	for _, id := range slices.Sorted(maps.Keys(limites)) {
		l := limites[id]
		if l == nil {
			continue
		}
		grupo := ""
		if id != "codex" {
			if grupo = nomeDeFora(l.LimitName); grupo == "" {
				grupo = nomeDeFora(id)
			}
			if grupo == "" {
				continue
			}
		}
		for _, x := range []*janelaCodex{l.Primary, l.Secondary} {
			if x == nil || x.UsedPercent == nil || *x.UsedPercent < 0 || x.WindowDurationMins <= 0 {
				continue
			}
			j := JanelaUso{Nome: nomeDaDuracao(x.WindowDurationMins), Grupo: grupo, Usado: *x.UsedPercent}
			if x.ResetsAt > 0 {
				j.Volta = time.Unix(x.ResetsAt, 0).UTC()
			}
			d.janelas = append(d.janelas, j)
		}
		if c := l.Credits; c != nil && (d.usoPago == nil || !*d.usoPago) { // crédito é gasto sozinho depois do limite
			pago := c.HasCredits || c.Unlimited
			d.usoPago = &pago
		}
	}
	if len(d.janelas) == 0 {
		return dadosUso{}, errFormato
	}
	return d, nil
}

func nomeDaDuracao(min int) string {
	switch {
	case min == 5*60:
		return janela5h
	case min == 7*24*60:
		return janelaSemana
	case min%(24*60) == 0:
		return fmt.Sprintf("%d dias", min/(24*60))
	case min%60 == 0:
		return fmt.Sprintf("%d horas", min/60)
	}
	return fmt.Sprintf("%d min", min)
}
