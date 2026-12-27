package main

// Os times no disco: um JSON por time em <casa>\.compasso\[dev\]times, com propostas\ (à espera do ok do dono) e historico\<time>\.
// Nunca na pasta do projeto: um repositório baixado traria um time que abre programas com permissão total. A versão é o hash do
// texto, como nos workflows.

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

const maxTimes = 50

var (
	errTimeMudou = recusado("o time mudou desde que foi lido: leia de novo e refaça a mudança")
	// um só para o processo: o servidor é o único que grava
	travaTimes sync.Mutex
)

// ItemTime: um arquivo lido, mesmo o que não serve (aí Erro diz por quê).
type ItemTime struct {
	TimePronto
	Chave, Arquivo string
	Texto, Versao  string // vazios se não deu para ler
	Erro           string
}

func (n *Nucleo) pastaTimes(sub ...string) string {
	return filepath.Join(append([]string{n.dados(n.Casa), "times"}, sub...)...)
}

// lerTimes: os .json da pasta, em ordem de nome. O arquivo tem o nome do time; colado com outro, é apontado e não vale.
func (n *Nucleo) lerTimes(sub ...string) (out []ItemTime, err error) {
	dir := n.pastaTimes(sub...)
	pasta := os.DirFS(dir)
	entradas, err := fs.ReadDir(pasta, ".")
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("não consegui ler a pasta %s: %w", dir, err)
	}
	for _, e := range entradas {
		nome := strings.ToLower(e.Name())
		if filepath.Ext(nome) != ".json" {
			continue
		}
		if len(out) == maxTimes {
			return out, fmt.Errorf("%s tem mais de %d times: só os primeiros foram lidos", dir, maxTimes)
		}
		it := ItemTime{Chave: strings.TrimSuffix(nome, ".json"), Arquivo: filepath.Join(dir, e.Name())}
		b, err := lerTexto(pasta, e)
		if err == nil {
			it.Texto, it.Versao = string(b), versaoTexto(b)
			it.TimePronto, err = lerTime(b)
		}
		if do := chaveNome(it.Nome); err == nil && do != it.Chave {
			err = errado("o arquivo do time %q tem de se chamar %s.json", it.Nome, do)
		}
		if err != nil {
			it.Erro = err.Error()
		}
		out = append(out, it)
	}
	return out, nil
}

// valeEm: aparece neste projeto.
func (t TimePronto) valeEm(projeto string) bool {
	return t.Projeto == "" || chavePasta(t.Projeto) == chavePasta(projeto)
}

// timesDe: os que aparecem no projeto. O erro é da pasta; o que foi lido vem junto.
func (n *Nucleo) timesDe(projeto string, sub ...string) ([]ItemTime, error) {
	itens, err := n.lerTimes(sub...)
	return slices.DeleteFunc(itens, func(it ItemTime) bool { return !it.valeEm(projeto) }), err
}

func acharTime(itens []ItemTime, chave string) *ItemTime {
	if i := slices.IndexFunc(itens, func(it ItemTime) bool { return it.Chave == chave }); i >= 0 {
		return &itens[i]
	}
	return nil
}

func (it *ItemTime) versao() string {
	if it == nil {
		return ""
	}
	return it.Versao
}

// textoDoTime confere e escreve o time como ele vai para o disco.
func textoDoTime(t TimePronto) ([]byte, error) {
	arrumarTime(&t)
	if err := validarTime(t, Maquina{}); err != nil {
		return nil, err
	}
	return json.MarshalIndent(t, "", "  ")
}

// gravarTime: era é o nome do time que foi lido, e versaoLida, a versão dele; os dois vazios criam. O nome pode mudar.
func (n *Nucleo) gravarTime(era, versaoLida string, t TimePronto) error {
	b, err := textoDoTime(t)
	if err != nil {
		return err
	}
	travaTimes.Lock()
	defer travaTimes.Unlock()
	return n.substituirTime(chaveNome(era), versaoLida, b)
}

// substituirTime, com a travaTimes na mão: o de antes vai para o histórico, e só depois de o novo estar no lugar o arquivo do nome
// antigo sai.
func (n *Nucleo) substituirTime(era, versaoLida string, b []byte) error {
	t, err := lerTime(b)
	if err != nil {
		return err
	}
	itens, err := n.lerTimes()
	if err != nil {
		return err
	}
	chave := chaveNome(t.Nome)
	antes := acharTime(itens, era)
	switch la := acharTime(itens, chave); {
	case antes.versao() != versaoLida:
		return errTimeMudou
	case la != nil && chave != era:
		return errado("nome: já existe um time chamado %q", la.Nome)
	case antes == nil && len(itens) >= maxTimes:
		return errado("já há %d times, que é o limite: apague um que você não usa", maxTimes)
	}
	if antes != nil {
		if antes.Versao == "" { // sem ler não há como guardar cópia
			return errado("%s: %s", antes.Arquivo, antes.Erro)
		}
		if err := guardarNumerada(n.pastaTimes("historico", era), ".json", []byte(antes.Texto)); err != nil {
			return err
		}
	}
	if err := gravarAtomico(n.pastaTimes(chave+".json"), string(b)); err != nil {
		return err
	}
	if antes != nil && chave != era {
		return os.Remove(antes.Arquivo)
	}
	return nil
}

// guardarPropostaTime guarda o time de um agente, sem valer. Outra de mesmo nome substitui; atual é a versão do time que ela
// mudaria, "" = é um novo.
func (n *Nucleo) guardarPropostaTime(projeto string, t TimePronto) (versao, atual string, err error) {
	b, err := textoDoTime(t)
	if err != nil {
		return "", "", err
	}
	travaTimes.Lock()
	defer travaTimes.Unlock()
	itens, err := n.lerTimes()
	if err != nil {
		return "", "", err
	}
	props, err := n.lerTimes("propostas")
	if err != nil {
		return "", "", err
	}
	chave := chaveNome(t.Nome)
	la := acharTime(itens, chave)
	switch {
	case la != nil && !la.valeEm(projeto):
		return "", "", errado("nome: já existe um time chamado %q, de outro projeto: escolha outro nome", la.Nome)
	case la == nil && len(itens) >= maxTimes, acharTime(props, chave) == nil && len(props) >= maxTimes:
		return "", "", errado("já há %d times ou propostas, que é o limite: o dono precisa apagar um", maxTimes)
	}
	return versaoTexto(b), la.versao(), gravarAtomico(n.pastaTimes("propostas", chave+".json"), string(b))
}

// decidirPropostaTime: com o sim, a proposta que o dono leu (versao) passa a valer no lugar do time que havia (atual; "" = nenhum);
// com o não, sai. Repetir o sim que já valeu não é erro.
func (n *Nucleo) decidirPropostaTime(chave, versao, atual string, ok bool) error {
	travaTimes.Lock()
	defer travaTimes.Unlock()
	arq := n.pastaTimes("propostas", chave+".json")
	b, err := os.ReadFile(arq)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	esta := err == nil && versaoTexto(b) == versao
	vale, _ := os.ReadFile(n.pastaTimes(chave + ".json")) // sem ler, é como se não houvesse: o substituirTime diz o que há
	jaVale := versaoTexto(vale) == versao
	switch {
	case !esta && ok && jaVale:
		return nil
	case !esta:
		return errPropostaMudou
	case ok && !jaVale:
		era := chave
		if atual == "" {
			era = ""
		}
		if err := n.substituirTime(era, atual, b); err != nil {
			return err
		}
	}
	return os.Remove(arq)
}

// apagarTime tira o time, com uma cópia no histórico para o Desfazer da tela.
func (n *Nucleo) apagarTime(chave, versaoLida string) error {
	travaTimes.Lock()
	defer travaTimes.Unlock()
	itens, err := n.lerTimes()
	if err != nil {
		return err
	}
	it := acharTime(itens, chave)
	if it == nil || versaoLida == "" || it.Versao != versaoLida {
		return errTimeMudou
	}
	if err := guardarNumerada(n.pastaTimes("historico", chave), ".json", []byte(it.Texto)); err != nil {
		return err
	}
	return os.Remove(it.Arquivo)
}

// restaurarTime devolve o que foi apagado: a cópia do histórico com a versão que a tela tinha. chave já vem conferida.
func (n *Nucleo) restaurarTime(chave, versao string) error {
	travaTimes.Lock()
	defer travaTimes.Unlock()
	itens, err := n.lerTimes()
	switch {
	case err != nil:
		return err
	case acharTime(itens, chave) != nil:
		return errado("já há outro time com este nome: apague ou renomeie antes de desfazer")
	case len(itens) >= maxTimes:
		return errado("já há %d times, que é o limite: apague um que você não usa", maxTimes)
	}
	dir := n.pastaTimes("historico", chave)
	ids, err := copiasNumeradas(dir, ".json")
	if err != nil {
		return err
	}
	for _, id := range slices.Backward(ids) {
		b, err := os.ReadFile(filepath.Join(dir, id+".json"))
		if err != nil {
			return err
		}
		if versaoTexto(b) == versao {
			return gravarAtomico(n.pastaTimes(chave+".json"), string(b))
		}
	}
	return errado("não achei a cópia dele no histórico")
}
