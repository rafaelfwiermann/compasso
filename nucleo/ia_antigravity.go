package main

// O Antigravity no compasso: o que o dono escolheu na página dele vira argumento do terminal que ele abre, e a leitura dos
// modelos ("agy models"). Sem escolha, nada vai. Conferido no 1.6.3.
//
// O login dele mora no cofre do Windows: trocar a pasta do usuário não o isola. Teste que rode o programa de verdade precisa
// barrar a saída para a internet.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"slices"
	"strings"
)

const campoProvedorAgy = "modelProvider"

func (n *Nucleo) argsAntigravity(projeto string, e escolhaModelo) (args []string, _ string, err error) {
	c := n.config()
	args = append(par("--model", e.Modelo), par("--effort", e.Effort)...)
	s := map[string]any{} // um --settings só: o segundo apagaria o primeiro. Chave que ele não conhece impede de abrir
	switch c.AntigravityPermissao {
	case permissaoBypass:
		args = append(args, "--dangerously-skip-permissions")
	case permissaoEdicoes:
		args = append(args, "--mode", "accept-edits")
		s["toolPermission"] = "request-review"
	case permissaoPerguntar: // sem o strict, ele edita arquivo sem perguntar
		s["agentMode"], s["toolPermission"] = "", "strict"
	}
	if c.AntigravityVerbose {
		s["verbosity"] = "high"
	}
	if !n.arquivoManda(projeto) && n.outroProvedorAgy() {
		s[campoProvedorAgy] = ""
	}
	mais, err := settingsAgy(s)
	return append(args, mais...), "", err
}

func settingsAgy(s map[string]any) ([]string, error) {
	if len(s) == 0 {
		return nil, nil
	}
	b, err := json.Marshal(s)
	return []string{"--settings", string(b)}, err
}

// outroProvedorAgy: o arquivo da pessoa troca a assinatura por uma chave, ou não deu para ler e saber. Os outros campos que
// cobram (gcp e customModelsConfig) o compasso não desfaz, e a tela diz (cobranca_arquivo.go).
func (n *Nucleo) outroProvedorAgy() bool {
	var r respostaCobranca
	r.antigravity(n.pastasCobranca(""))
	campos, semLer := r.camposDaPessoa(usoAntigravity)
	return semLer || slices.Contains(campos, campoProvedorAgy)
}

func (n *Nucleo) lerModelosAntigravity(ctx context.Context) (l leituraModelos, err error) {
	exe := acharAgyUso()
	if exe == "" {
		return l, errSemPrograma
	}
	args := []string{"--no-server"}
	if n.outroProvedorAgy() { // a lista é a da assinatura
		mais, err := settingsAgy(map[string]any{campoProvedorAgy: ""})
		if err != nil {
			return l, err
		}
		args = append(args, mais...)
	}
	_, err = conversar(ctx, exe, append(args, "models"), envLeitura(os.Environ()), os.TempDir(), soLer(func(saida io.Reader) (dadosUso, error) {
		l.modelos = modelosDoAgy(saida)
		return dadosUso{}, nil
	}))
	if err == nil && len(l.modelos) == 0 {
		err = errors.New("O Antigravity não mandou a lista de modelos. Confira a internet e se você entrou na conta")
	}
	l.busca = buscaFeita // sem internet ele não responde
	return l, err
}

// modelosDoAgy: uma linha por modelo e nível, "id-high<TAB>Nome (High)". Os níveis viram os esforços de um modelo só, porque
// ele recusa o id com nível junto de outro --effort.
func modelosDoAgy(saida io.Reader) (ms []ModeloIA) {
	linhas := bufio.NewScanner(saida)
	for linhas.Scan() {
		id, nome, ok := strings.Cut(strings.TrimSpace(linhas.Text()), "\t")
		nome = umaLinha(strings.TrimSpace(nome), 60)
		if !ok || nome == "" {
			continue
		}
		nivel := ""
		for _, e := range esforcos {
			base, noID := strings.CutSuffix(id, "-"+e)
			corte := len(nome) - len(" ()"+e)
			if noID && corte > 0 && strings.EqualFold(nome[corte:], " ("+e+")") {
				id, nome, nivel = base, nome[:corte], e
				break
			}
		}
		if !reIDModelo.MatchString(id) {
			continue
		}
		i := slices.IndexFunc(ms, func(m ModeloIA) bool { return m.ID == id })
		if i < 0 {
			i, ms = len(ms), append(ms, ModeloIA{ID: id, Nome: nome})
		}
		if nivel != "" && !slices.Contains(ms[i].Efforts, nivel) {
			ms[i].Efforts = append(ms[i].Efforts, nivel)
		}
	}
	for _, m := range ms {
		slices.SortFunc(m.Efforts, func(a, b string) int { return slices.Index(esforcos, a) - slices.Index(esforcos, b) })
	}
	return ms
}
