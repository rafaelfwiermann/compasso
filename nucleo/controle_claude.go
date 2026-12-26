package main

// Os pedidos de controle do "claude -p" em stream-json (initialize, get_context_usage...): um por vez, pela entrada e pela
// saída dele. Quem usa: os modelos (ia_claude_ler.go) e a lista de skills (extras_claude.go).

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
)

var errSemResposta = errors.New("o programa saiu sem responder")

// controleDoClaude devolve o pedir: manda um pedido e espera a linha da resposta dele. errSemResposta: o programa saiu;
// o prazo é o do ctx de cada pedido.
func controleDoClaude(entrada io.Writer, saida io.Reader) func(context.Context, map[string]string) ([]byte, error) {
	type linha struct {
		id    string
		bruta []byte
	}
	respostas := make(chan linha, 8) // cabem mais que os pedidos de uma conversa: a leitura nunca trava
	go func() {
		defer close(respostas)
		linhas := bufio.NewScanner(saida)
		linhas.Buffer(nil, 16<<20)
		for linhas.Scan() {
			var r struct {
				Type     string
				Response struct {
					ID string `json:"request_id"`
				}
			}
			if json.Unmarshal(linhas.Bytes(), &r) == nil && r.Type == "control_response" {
				select {
				case respostas <- linha{r.Response.ID, append([]byte(nil), linhas.Bytes()...)}:
				default:
				}
			}
		}
	}()
	pedidos := 0
	return func(ctx context.Context, pedido map[string]string) ([]byte, error) {
		pedidos++
		este := fmt.Sprint(pedidos)
		if err := json.NewEncoder(entrada).Encode(map[string]any{"type": "control_request", "request_id": este, "request": pedido}); err != nil {
			return nil, errSemResposta
		}
		for {
			select {
			case r, vivo := <-respostas:
				if !vivo {
					return nil, errSemResposta
				}
				if r.id == este {
					return r.bruta, nil
				}
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
	}
}
