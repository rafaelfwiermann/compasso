package main

// Lado cliente dos hooks: "nucleo hook <url>" e "nucleo aguardar <url>", que o Claude Code chama e falam com o servidor.

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

// hookCliente repassa ao servidor o JSON que o Claude Code dá no stdin. Só o corpo de um 200 vai para o stdout, que no
// SessionStart entra no contexto.
func hookCliente(url string, entrada io.Reader, saida io.Writer) error {
	req, err := http.NewRequest("POST", url, entrada)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(HeaderChave, os.Getenv(envChave))
	req.Header.Set("X-Compasso-Inbox", os.Getenv("CLAUDE_CODE_MESSAGING_SOCKET"))
	resp, err := (&http.Client{Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<10))
		return fmt.Errorf("%s: %s", resp.Status, b)
	}
	if resp.StatusCode == http.StatusOK {
		_, err = io.Copy(saida, resp.Body)
	}
	return err
}

const maxErrosAguardar = 15 // com as esperas entre eles, uns 2 minutos

var passoAguardar = time.Second // a espera cresce disto a cada falha (o teste troca)

// aguardarCliente espera um aviso, por quanto tempo for. Aviso não vazio: escreva no stderr e saia com 2, que acorda a
// sessão. Vazio: saia com 0. Servidor fora: tenta de novo e, na 3ª falha seguida, chama subir. Servidor que responde com erro (o
// banco preso, o disco cheio): tenta por uns minutos, e o próximo fim de turno abre outro aguardar.
func aguardarCliente(ctx context.Context, url string, subir func() error) (string, error) {
	recusas := 0
	for falhas := 0; ; {
		req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
		if err != nil {
			return "", err
		}
		req.Header.Set(HeaderChave, os.Getenv(envChave))
		cod := 0
		var corpo []byte
		if resp, err := http.DefaultClient.Do(req); err == nil {
			corpo, err = io.ReadAll(resp.Body)
			resp.Body.Close()
			if err == nil {
				cod = resp.StatusCode
			}
		}
		switch {
		case ctx.Err() != nil:
			return "", ctx.Err()
		case cod == http.StatusOK:
			return string(corpo), nil
		case cod == http.StatusNoContent:
			falhas, recusas = 0, 0
			continue
		case cod == http.StatusUnauthorized || cod == http.StatusNotFound || cod == http.StatusGone: // 410, 401 de quem já encerrou, ou um agente que este servidor não conhece
			return "", nil
		case cod != 0 && cod != http.StatusServiceUnavailable:
			if recusas++; recusas == maxErrosAguardar {
				return "", fmt.Errorf("o servidor respondeu com erro %d vezes, e desisti de esperar avisos até o próximo turno: %d %s", recusas, cod, corpo)
			}
		}
		if falhas++; falhas%3 == 0 {
			_ = subir() // falhou: a próxima volta tenta outra vez
		}
		select {
		case <-ctx.Done():
		case <-time.After(min(time.Duration(falhas)*passoAguardar, 30*passoAguardar)):
		}
	}
}
