package main

// Configurações do dono: config.json na pasta do usuário do canal, lido e gravado só pelo servidor (GET e POST /api/config).

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"
)

type Config struct {
	BypassOrquestrador bool `json:"bypass_orquestrador"`
	// pergunta sem resposta segue com a recomendada depois do prazo
	PerguntaPrazoLigado bool `json:"pergunta_prazo_ligado"`
	PerguntaPrazoS      int  `json:"pergunta_prazo_s"`
	// como o app mostra a missão na primeira vez; ultima: do jeito em que o dono a deixou
	AbrirMissaoEm string `json:"abrir_missao_em"`
}

var configPadrao = Config{BypassOrquestrador: true, PerguntaPrazoLigado: true, PerguntaPrazoS: 30 * 60, AbrirMissaoEm: "terminais"}

const prazoMinS, prazoMaxS = 10, 24 * 60 * 60

var (
	errConfigEstragado = errors.New("não é um objeto JSON")
	errCampo           = errors.New("campo desconhecido")
)

// aplicar põe um campo no Config. É a lista do que existe: configuração nova entra aqui.
func (c *Config) aplicar(nome string, valor json.RawMessage) error {
	switch nome {
	case "bypass_orquestrador":
		return ligaDesliga(&c.BypassOrquestrador, nome, valor)
	case "pergunta_prazo_ligado":
		return ligaDesliga(&c.PerguntaPrazoLigado, nome, valor)
	case "pergunta_prazo_s":
		var v *int
		if err := json.Unmarshal(valor, &v); err != nil || v == nil || *v < prazoMinS || *v > prazoMaxS {
			return fmt.Errorf("%s: esperava um número inteiro de segundos, de %d a %d", nome, prazoMinS, prazoMaxS)
		}
		c.PerguntaPrazoS = *v
		return nil
	case "abrir_missao_em":
		var v string // null vira "", que também não serve
		if err := json.Unmarshal(valor, &v); err != nil || !slices.Contains([]string{"terminais", "conversa", "ultima"}, v) {
			return fmt.Errorf("%s: esperava terminais, conversa ou ultima", nome)
		}
		c.AbrirMissaoEm = v
		return nil
	}
	return fmt.Errorf("%w: %s", errCampo, nome)
}

func ligaDesliga(destino *bool, nome string, valor json.RawMessage) error {
	var v *bool // ponteiro: null não é um valor
	if err := json.Unmarshal(valor, &v); err != nil || v == nil {
		return fmt.Errorf("%s: esperava true ou false", nome)
	}
	*destino = *v
	return nil
}

func (n *Nucleo) arqConfig() string { return filepath.Join(n.dados(n.Casa), "config.json") }

// camposConfig: o arquivo campo a campo, para o desconhecido sobreviver à gravação. Sem arquivo = nenhum campo.
func (n *Nucleo) camposConfig() (map[string]json.RawMessage, error) {
	b, err := os.ReadFile(n.arqConfig())
	if errors.Is(err, os.ErrNotExist) {
		return map[string]json.RawMessage{}, nil
	}
	if err != nil {
		return nil, err
	}
	var m map[string]json.RawMessage
	// o Bloco de Notas e o PowerShell 5 gravam com BOM
	if json.Unmarshal(bytes.TrimPrefix(b, []byte("\ufeff")), &m) != nil || m == nil {
		return nil, errConfigEstragado
	}
	return m, nil
}

func (n *Nucleo) avisarConfig(err error) {
	n.evento(n.Casa, map[string]any{"ev": "config", "arquivo": n.arqConfig(), "erro": err.Error()})
}

// montarConfig: os padrões com o que o arquivo traz de válido.
func (n *Nucleo) montarConfig(campos map[string]json.RawMessage) Config {
	c := configPadrao
	for nome, v := range campos {
		// o campo desconhecido é de outra versão: fica no arquivo, sem aviso
		if err := c.aplicar(nome, v); err != nil && !errors.Is(err, errCampo) {
			n.avisarConfig(err)
		}
	}
	return c
}

// config nunca falha: arquivo ilegível vale os padrões, com registro no log.
func (n *Nucleo) config() Config {
	n.travaConfig.Lock()
	defer n.travaConfig.Unlock()
	campos, err := n.camposConfig()
	if err != nil {
		n.avisarConfig(err)
	}
	return n.montarConfig(campos)
}

// mudarConfig grava só os campos recebidos, já validados. O arquivo estragado é guardado ao lado antes de ser trocado.
func (n *Nucleo) mudarConfig(mudancas map[string]json.RawMessage) (Config, error) {
	n.travaConfig.Lock()
	defer n.travaConfig.Unlock()
	campos, err := n.camposConfig()
	if errors.Is(err, errConfigEstragado) {
		guardado := n.arqConfig() + ".estragado-" + time.Now().Format("20060102-150405.000")
		if err := os.Rename(n.arqConfig(), guardado); err != nil {
			return Config{}, err
		}
		n.avisarConfig(fmt.Errorf("%w; guardado em %s", errConfigEstragado, guardado))
		campos, err = map[string]json.RawMessage{}, nil
	}
	if err != nil {
		return Config{}, err
	}
	maps.Copy(campos, mudancas)
	if err := gravarJSON(n.arqConfig(), campos); err != nil {
		return Config{}, err
	}
	return n.montarConfig(campos), nil
}

func (n *Nucleo) lerConfigHTTP(w http.ResponseWriter, _ *http.Request) {
	responder(w, n.config(), nil)
}

func (n *Nucleo) mudarConfigHTTP(w http.ResponseWriter, r *http.Request) {
	var mudancas map[string]json.RawMessage
	if !ler(w, r, &mudancas) {
		return
	}
	if mudancas == nil {
		http.Error(w, "esperava um objeto JSON", http.StatusBadRequest)
		return
	}
	var confere Config
	for nome, v := range mudancas {
		if err := confere.aplicar(nome, v); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	c, err := n.mudarConfig(mudancas)
	if err != nil {
		http.Error(w, "não gravei a configuração: "+err.Error(), http.StatusInternalServerError)
		return
	}
	responder(w, c, nil)
}
