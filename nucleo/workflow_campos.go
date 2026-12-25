package main

// O que o formulário da tela precisa: o YAML feito a partir dos campos, gravar com outro nome e a lista dos apagados. O
// texto gerado passa pelo mesmo lerWorkflow do que é escrito à mão.

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"time"

	"go.yaml.in/yaml/v3"
)

const maxApagados = 20

// reExemploYAML: o fim do erro que ensina a escrever o YAML. Quem preenche um formulário não o vê.
var reExemploYAML = regexp.MustCompile(`\.? Exemplo( do certo)?: [a-z_]+: .*$`)

// textoDosCampos escreve o YAML e confere que ler de volta dá os mesmos campos.
func textoDosCampos(w Workflow) (string, error) {
	w = arrumarWorkflow(w)
	w.Formato = 2
	var b bytes.Buffer
	e := yaml.NewEncoder(&b)
	e.SetIndent(2)
	if err := errors.Join(e.Encode(w), e.Close()); err != nil {
		return "", err
	}
	lido, ps := lerWorkflow(b.Bytes(), nil)
	if len(ps.Erros) > 0 {
		for i := range ps.Erros {
			ps.Erros[i].Linha = 0 // de um arquivo que não existe
			ps.Erros[i].Texto = reExemploYAML.ReplaceAllString(ps.Erros[i].Texto, ".")
		}
		return "", erroWorkflow(ps.Erros)
	}
	if !reflect.DeepEqual(lido, w) {
		return "", errado("algum texto tem um símbolo que não dá para guardar sem mudar. Tire os símbolos incomuns e salve de novo")
	}
	return b.String(), nil
}

// temComentario: há mais # no arquivo do que nos textos dele.
func temComentario(texto []byte) bool {
	var doc yaml.Node
	if yaml.Unmarshal(texto, &doc) != nil {
		return false // não abre no formulário
	}
	return bytes.Count(texto, []byte("#")) > cerquilhas(&doc)
}

func cerquilhas(n *yaml.Node) int {
	total := bytes.Count([]byte(n.Value), []byte("#"))
	if n.Kind == yaml.AliasNode {
		return 0
	}
	for _, f := range n.Content {
		total += cerquilhas(f)
	}
	return total
}

// salvarDaTela grava os campos do formulário ou o texto, no lugar do que o app leu.
func (n *Nucleo) salvarDaTela(projeto string, p pedidoWorkflow) (ItemWorkflow, error) {
	if p.Workflow != nil {
		texto, err := textoDosCampos(*p.Workflow)
		if err != nil {
			return ItemWorkflow{}, err
		}
		p.Texto = texto
	}
	chave, _, err := conferirTextoNovo([]byte(p.Texto))
	if err != nil {
		return ItemWorkflow{}, err
	}
	if p.Versao == "" || p.Nome == "" || chaveNome(p.Nome) == chave {
		return n.gravarWorkflow(p.Origem, projeto, p.Versao, []byte(p.Texto))
	}
	return n.renomearWorkflow(p.Origem, projeto, chaveNome(p.Nome), chave, p.Versao, []byte(p.Texto))
}

// renomearWorkflow grava com o nome novo e só depois leva o antigo para o histórico: caindo no meio, ficam os dois.
func (n *Nucleo) renomearWorkflow(origem, projeto, antiga, chave, versaoLida string, texto []byte) (ItemWorkflow, error) {
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	arq, atual, existe, err := n.lerOrigem(origem, projeto).arquivo(antiga)
	if err != nil {
		return ItemWorkflow{}, err
	}
	if !existe || versaoTexto(atual) != versaoLida {
		return ItemWorkflow{}, errWorkflowMudou
	}
	if err := n.nomeLivre(projeto, chave, ""); err != nil {
		return ItemWorkflow{}, noCampoNome(err)
	}
	it, err := n.substituirWorkflow(origem, projeto, chave, "", texto)
	if err != nil {
		return ItemWorkflow{}, err
	}
	if err = n.guardarCopiaWorkflow(origem, projeto, antiga, atual); err == nil {
		err = os.Remove(arq)
	}
	if err != nil {
		return ItemWorkflow{}, fmt.Errorf("gravei com o nome novo, mas o antigo não saiu da lista; apague-o por lá: %w", err)
	}
	return it, nil
}

// noCampoNome: o nome que não pode ser usado vira um problema do campo, para a tela mostrar nele.
func noCampoNome(err error) error {
	var ruim erroTabela
	if errors.As(err, &ruim) {
		return erroWorkflow{{Campo: "nome", Texto: ruim.Error()}}
	}
	return err
}

// WorkflowApagado: um nome que só existe no histórico, porque foi apagado ou trocado. Volta com desfazer, versão vazia e o ID.
type WorkflowApagado struct {
	Nome   string    `json:"nome"`
	Origem string    `json:"origem"`
	ID     string    `json:"id"`
	Quando time.Time `json:"quando"`
}

// workflowsApagados: do mais novo ao mais velho, até maxApagados. O erro é de pasta que não deu para ler.
func (n *Nucleo) workflowsApagados(projeto string) ([]WorkflowApagado, error) {
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	vivos, falha := n.lerOrigens(projeto, "", nil)
	if falha != nil { // sem saber o que há, o que existe pareceria apagado; quem lista já conta a falha
		return []WorkflowApagado{}, nil
	}
	origens := []string{origemDono}
	if n.temProjeto(projeto) {
		origens = append(origens, origemProjeto)
	}
	out := []WorkflowApagado{}
	var falhas []error
	for _, origem := range origens {
		dir, err := n.pastaWorkflows(origem, projeto, "historico")
		if err != nil {
			falhas = append(falhas, err)
			continue
		}
		pastas, err := os.ReadDir(dir)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			falhas = append(falhas, err)
		}
		for _, p := range pastas {
			vivo := func(it ItemWorkflow) bool { return it.Origem == origem && chaveNome(it.Nome) == p.Name() }
			if !p.IsDir() || chaveNome(p.Name()) != p.Name() || slices.ContainsFunc(vivos, vivo) {
				continue
			}
			ids, err := copiasNumeradas(filepath.Join(dir, p.Name()), ".yaml")
			if err != nil || len(ids) == 0 {
				falhas = append(falhas, err)
				continue
			}
			id := ids[len(ids)-1]
			st, err := os.Lstat(filepath.Join(dir, p.Name(), id+".yaml"))
			if err != nil {
				falhas = append(falhas, err)
				continue
			}
			out = append(out, WorkflowApagado{p.Name(), origem, id, st.ModTime()})
		}
	}
	slices.SortStableFunc(out, func(a, b WorkflowApagado) int { return b.Quando.Compare(a.Quando) })
	out = out[:min(len(out), maxApagados)]
	for i := range out {
		out[i].Nome = n.nomeDoApagado(projeto, out[i])
	}
	return out, errors.Join(falhas...)
}

// nomeDoApagado: como o dono o escreveu; se a cópia não se lê ou diz outro, o nome da pasta, que é por onde ele volta.
func (n *Nucleo) nomeDoApagado(projeto string, a WorkflowApagado) string {
	dir, err := n.pastaWorkflows(a.Origem, projeto, "historico", a.Nome)
	if err != nil {
		return a.Nome
	}
	c, err := lerCopia(dir, a.ID)
	if err != nil {
		return a.Nome
	}
	if w, _ := lerWorkflow([]byte(c.Texto), nil); chaveNome(w.Nome) == a.Nome {
		return w.Nome
	}
	return a.Nome
}
