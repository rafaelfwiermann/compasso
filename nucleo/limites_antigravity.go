package main

// Os limites do Antigravity: "agy usage --json". Ele diz quanto resta de cada grupo de modelos.

import (
	"bytes"
	"encoding/json"
	"io"
	"math"
	"strings"
	"time"
)

// --no-server: usa um servidor só dele, que sai junto, em vez de abrir ou entrar num compartilhado.
var argsUsoAntigravity = []string{"--no-server", "usage", "--json"}

func lerUsoAntigravity(saida io.Reader) (dadosUso, error) {
	b, err := io.ReadAll(io.LimitReader(saida, 4<<20))
	if err != nil {
		return dadosUso{}, errFormato
	}
	var r struct {
		Status   string `json:"status"`
		Error    string `json:"error"`
		Response string `json:"response"`
		NumTurns int    `json:"num_turns"`
		Usage    struct {
			Entrada int `json:"input_tokens"`
			Saida   int `json:"output_tokens"`
			Total   int `json:"total_tokens"`
		} `json:"usage"`
		Command struct {
			Name string `json:"name"`
			Data struct {
				Groups []struct {
					Name    string `json:"name"`
					Buckets []struct {
						Window   string   `json:"window"`
						Resta    *float64 `json:"remaining_fraction"` // de 0 a 1; o programa omite campos vazios
						Volta    string   `json:"reset_time"`
						Disabled bool     `json:"disabled"`
					} `json:"buckets"`
				} `json:"groups"`
			} `json:"data"`
		} `json:"command"`
	}
	inicio := bytes.IndexByte(b, '{') // um aviso antes do JSON não atrapalha
	if inicio < 0 {
		return dadosUso{}, falhaAgy(string(b))
	}
	err = json.NewDecoder(bytes.NewReader(b[inicio:])).Decode(&r)
	if r.NumTurns > 0 || r.Usage.Entrada+r.Usage.Saida+r.Usage.Total > 0 {
		return dadosUso{}, errGastou
	}
	if err != nil {
		return dadosUso{}, errFormato
	}
	if r.Status != "SUCCESS" {
		return dadosUso{}, falhaAgy(r.Error + " " + r.Response)
	}
	if r.Command.Name != "usage" {
		return dadosUso{}, errFormato
	}
	var d dadosUso
	for _, g := range r.Command.Data.Groups {
		grupo := nomeDeFora(g.Name)
		for _, x := range g.Buckets {
			j := JanelaUso{Grupo: grupo}
			switch w := strings.ToLower(x.Window); {
			case strings.Contains(w, "week"):
				j.Nome = janelaSemana
			case strings.Contains(w, "5h") || strings.Contains(w, "five") || strings.Contains(w, "5-hour"):
				j.Nome = janela5h
			default:
				j.Nome = nomeDeFora(x.Window)
			}
			// sem "quanto resta" não se sabe se é zero ou se o formato mudou: a janela some, nunca vira um número
			if grupo == "" || j.Nome == "" || x.Disabled || x.Resta == nil || *x.Resta < 0 || *x.Resta > 1 {
				continue
			}
			j.Usado = math.Round((1-*x.Resta)*1000) / 10
			j.Volta, _ = time.Parse(time.RFC3339, x.Volta)
			d.janelas = append(d.janelas, j)
		}
	}
	if len(d.janelas) == 0 {
		return dadosUso{}, errFormato
	}
	return d, nil
}

// falhaAgy só olha o texto para escolher a mensagem; ele não é guardado.
func falhaAgy(texto string) error {
	texto = strings.ToLower(texto)
	for _, sinal := range []string{"log in", "login", "sign in", "signed in", "authenticat"} {
		if strings.Contains(texto, sinal) {
			return errSemLogin
		}
	}
	return errFormato
}
