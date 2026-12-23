package main

// Os workflows no disco. Três origens: os que vêm no nucleo.exe, os do dono (<casa>\.compasso\[dev\]workflows) e os do
// projeto (idem, dentro dele). A versão é o hash do texto; cada gravação guarda a anterior em historico\<nome>\, e a
// proposta de um agente fica em propostas\ até o dono aprovar. O texto é gravado como veio: comentários e ordem ficam.

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

//go:embed workflows/*.yaml
var workflowsEmbutidos embed.FS

const (
	origemCompasso = "compasso"
	origemDono     = "dono"
	origemProjeto  = "projeto"

	maxWorkflows = 50 // por pasta
)

var ondeFica = map[string]string{origemCompasso: "nos que vêm com o compasso", origemDono: "em Seus", origemProjeto: "no projeto"}

// ItemWorkflow: um arquivo lido, mesmo o estragado (aí Problemas.Erros diz o que há).
type ItemWorkflow struct {
	Nome      string    `json:"nome"`
	Origem    string    `json:"origem"`
	Arquivo   string    `json:"arquivo,omitempty"` // vazio nos do compasso
	Versao    string    `json:"versao"`            // hash do texto; vazia se não deu para ler
	Texto     string    `json:"texto"`
	Workflow  Workflow  `json:"workflow"`
	Problemas Problemas `json:"problemas"`
	Encoberto string    `json:"encoberto,omitempty"` // a origem que vale no lugar deste, de mesmo nome
	Novo      bool      `json:"novo,omitempty"`      // veio com o projeto, e o dono ainda não o aprovou neste computador
	// o arquivo tem comentário escrito à mão, que o formulário da tela não guarda
	Comentarios bool `json:"comentarios,omitempty"`
}

// ItemProposta: o texto de um agente à espera do dono. VersaoAtual é a do workflow que ela mudaria; "" = é um novo.
type ItemProposta struct {
	ItemWorkflow
	VersaoAtual string `json:"versao_atual"`
}

// CopiaWorkflow: como o arquivo era antes de uma gravação ou de ser apagado.
type CopiaWorkflow struct {
	ID     string    `json:"id"`
	Quando time.Time `json:"quando"` // quando foi substituída
	Texto  string    `json:"texto"`
}

// erroWorkflow: o texto que veio está errado; quem responde usa a lista (errors.As).
type erroWorkflow []Problema

func (e erroWorkflow) Error() string {
	linhas := make([]string, len(e))
	for i, p := range e {
		linhas[i] = p.String()
	}
	return strings.Join(linhas, "\n")
}

var (
	errWorkflowMudou = errors.New("o workflow mudou desde que você leu: recarregue e faça a mudança de novo")
	errPropostaMudou = errors.New("esta proposta já foi decidida ou trocada por outra mais nova")
	// um só para o processo: o servidor é o único que grava
	travaWorkflow sync.Mutex
)

func versaoTexto(b []byte) string {
	soma := sha256.Sum256(b)
	return hex.EncodeToString(soma[:8])
}

// semAtalho: nenhuma pasta entre o projeto e dir pode ser um link ou uma junção, que levariam para fora dele.
func semAtalho(projeto, dir string) error {
	rel, err := filepath.Rel(projeto, dir)
	if err != nil {
		return err
	}
	p := projeto
	for _, parte := range strings.Split(rel, string(filepath.Separator)) {
		p = filepath.Join(p, parte)
		st, err := os.Lstat(p)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if st.Mode().Type() != os.ModeDir {
			return errado("%s é um atalho ou não é uma pasta: o compasso não lê nem grava por ele", p)
		}
	}
	return nil
}

// pastaWorkflows: onde a origem grava; sub é "propostas" ou "historico", <nome>.
func (n *Nucleo) pastaWorkflows(origem, projeto string, sub ...string) (string, error) {
	base := n.Casa
	switch {
	case origem == origemCompasso:
		return "", errado("o workflow que vem com o compasso não muda: faça uma cópia sua, com outro nome")
	case origem == origemProjeto && projeto != "":
		base = projeto
	case origem == origemProjeto:
		return "", errado("falta dizer o projeto")
	case origem != origemDono:
		return "", errado("origem %q não existe; use %s ou %s", origem, origemDono, origemProjeto)
	}
	dir := filepath.Join(append([]string{n.dados(base), "workflows"}, sub...)...)
	if origem == origemProjeto {
		return dir, semAtalho(projeto, dir)
	}
	return dir, nil
}

// temProjeto: o projeto aberto na própria pasta do usuário tem as mesmas pastas do dono, que não se leem duas vezes.
func (n *Nucleo) temProjeto(projeto string) bool {
	return projeto != "" && !strings.EqualFold(filepath.Clean(projeto), filepath.Clean(n.Casa))
}

// lerTexto: só arquivo comum (sem link) e até o limite, para um arquivo do projeto não encher a memória.
func lerTexto(pasta fs.FS, e fs.DirEntry) ([]byte, error) {
	if !e.Type().IsRegular() {
		return nil, errors.New("é um atalho ou não é um arquivo comum: não foi lido. Copie o arquivo para a pasta")
	}
	f, err := pasta.Open(e.Name())
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxBytesWorkflow+1))
	if err == nil && len(b) > maxBytesWorkflow {
		err = errors.New("o arquivo passa de 64 KB e não foi lido: diminua o texto ou tire o arquivo da pasta")
	}
	return b, err
}

// lerPasta: os .yaml e .yml da pasta, em ordem de nome. dir é o caminho no disco ("" nos embutidos).
func lerPasta(origem, dir string, pasta fs.FS, temSkill func(string) bool) ([]ItemWorkflow, error) {
	entradas, err := fs.ReadDir(pasta, ".")
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("não consegui ler a pasta %s: %w", dir, err)
	}
	var out []ItemWorkflow
	for _, e := range entradas {
		ext := strings.ToLower(path.Ext(e.Name()))
		if ext != ".yaml" && ext != ".yml" {
			continue
		}
		if len(out) == maxWorkflows {
			return out, fmt.Errorf("%s tem mais de %d workflows: só os primeiros foram lidos", dir, maxWorkflows)
		}
		item := ItemWorkflow{Origem: origem, Nome: strings.TrimSuffix(e.Name(), path.Ext(e.Name()))}
		if dir != "" {
			item.Arquivo = filepath.Join(dir, e.Name())
		}
		b, err := lerTexto(pasta, e)
		if err != nil {
			item.Workflow = arrumarWorkflow(Workflow{})
			item.Problemas = Problemas{Erros: []Problema{{Texto: err.Error()}}, Avisos: []Problema{}}
		} else {
			item.Versao, item.Texto, item.Comentarios = versaoTexto(b), string(b), temComentario(b)
			item.Workflow, item.Problemas = lerWorkflow(b, temSkill)
			if item.Workflow.Nome != "" {
				item.Nome = item.Workflow.Nome
			}
		}
		out = append(out, item)
	}
	return out, nil
}

// lerOrigens junta a subpasta sub ("" = os que valem) do projeto e do dono, nesta ordem.
func (n *Nucleo) lerOrigens(projeto, sub string, temSkill func(string) bool) ([]ItemWorkflow, error) {
	origens := []string{origemDono}
	if n.temProjeto(projeto) {
		origens = []string{origemProjeto, origemDono}
	}
	out := []ItemWorkflow{}
	var falhas []error
	for _, origem := range origens {
		dir, err := n.pastaWorkflows(origem, projeto, sub)
		if err == nil {
			var itens []ItemWorkflow
			itens, err = lerPasta(origem, dir, os.DirFS(dir), temSkill)
			out = append(out, itens...)
		}
		falhas = append(falhas, err)
	}
	return out, errors.Join(falhas...)
}

// listarWorkflows: do mais próximo (projeto) ao mais longe (compasso). Nome repetido: vale o primeiro, e os outros
// dizem qual. O erro é de pasta que não deu para ler; o que foi lido vem junto.
func (n *Nucleo) listarWorkflows(projeto string, temSkill func(string) bool) ([]ItemWorkflow, error) {
	out, falha := n.lerOrigens(projeto, "", temSkill)
	embutidos, err := fs.Sub(workflowsEmbutidos, "workflows")
	if err != nil {
		return out, err
	}
	itens, err := lerPasta(origemCompasso, "", embutidos, temSkill)
	out = append(out, itens...)

	aprovados := n.aprovados()
	vale := map[string]string{}
	for i := range out {
		out[i].Novo = out[i].Origem == origemProjeto && !slices.Contains(aprovados, somaTexto(out[i].Texto))
		chave := chaveNome(out[i].Nome)
		if origem, ja := vale[chave]; ja {
			out[i].Encoberto = origem
			out[i].Problemas.Avisos = append(out[i].Problemas.Avisos, Problema{Texto: "já há um workflow com este nome " + ondeFica[origem] + ", e é ele que vale"})
			continue
		}
		vale[chave] = out[i].Origem
	}
	return out, errors.Join(falha, err)
}

// acharWorkflow: o que vale para este nome. Estragado vem com os erros, e não dá lugar a outro de mesmo nome.
func (n *Nucleo) acharWorkflow(projeto, nome string, temSkill func(string) bool) (ItemWorkflow, error) {
	itens, falha := n.listarWorkflows(projeto, temSkill)
	var nomes []string
	for _, it := range itens {
		if it.Encoberto != "" {
			continue
		}
		if chaveNome(it.Nome) == chaveNome(nome) {
			return it, nil
		}
		nomes = append(nomes, it.Nome)
	}
	return ItemWorkflow{}, errors.Join(errado("não há workflow %q. Há: %s", curto(nome), strings.Join(nomes, ", ")), falha)
}

// conferirTextoNovo: o que vai ser gravado tem de estar certo. Devolve a chave do nome e os avisos.
func conferirTextoNovo(texto []byte) (string, []Problema, error) {
	w, p := lerWorkflow(texto, nil)
	if len(p.Erros) > 0 {
		return "", nil, erroWorkflow(p.Erros)
	}
	return chaveNome(w.Nome), p.Avisos, nil
}

// nomeLivre recusa o nome que já existe em outra origem que não a permitida ("" = em nenhuma).
func (n *Nucleo) nomeLivre(projeto, chave, permitida string) error {
	itens, err := n.listarWorkflows(projeto, nil)
	for _, it := range itens {
		if it.Origem != permitida && chaveNome(it.Nome) == chave {
			return errado("já existe um workflow com este nome %s: escolha outro nome ou edite aquele", ondeFica[it.Origem])
		}
	}
	return err
}

// arquivoDe: o arquivo da origem que tem este nome (um colado à mão pode se chamar de outro jeito); sem nenhum,
// <chave>.yaml, com existe falso.
func (n *Nucleo) arquivoDe(origem, projeto, chave string) (arq string, atual []byte, existe bool, err error) {
	dir, err := n.pastaWorkflows(origem, projeto)
	if err != nil {
		return "", nil, false, err
	}
	itens, err := lerPasta(origem, dir, os.DirFS(dir), nil)
	for _, it := range itens {
		if chaveNome(it.Nome) != chave {
			continue
		}
		if it.Versao == "" { // sem ler não há como guardar cópia
			return "", nil, false, errado("%s: %s", it.Arquivo, it.Problemas.Erros[0].Texto)
		}
		return it.Arquivo, []byte(it.Texto), true, nil
	}
	if err != nil {
		return "", nil, false, err
	}
	arq = filepath.Join(dir, chave+".yaml")
	if len(itens) >= maxWorkflows {
		return "", nil, false, cheia(dir)
	}
	if _, err := os.Lstat(arq); !errors.Is(err, os.ErrNotExist) {
		return "", nil, false, errado("o arquivo %s já tem outro workflow: mude o nome deste ou renomeie o arquivo", arq)
	}
	return arq, nil, false, nil
}

// cheia: o que passar do limite não apareceria na lista.
func cheia(dir string) error {
	return errado("%s já tem %d workflows, que é o limite: apague um que você não usa", dir, maxWorkflows)
}

func (n *Nucleo) guardarCopiaWorkflow(origem, projeto, chave string, texto []byte) error {
	dir, err := n.pastaWorkflows(origem, projeto, "historico", chave)
	if err != nil {
		return err
	}
	return guardarNumerada(dir, ".yaml", texto)
}

// substituirWorkflow: com a travaWorkflow presa e o texto já validado. versaoLida "" = não pode existir.
func (n *Nucleo) substituirWorkflow(origem, projeto, chave, versaoLida string, texto []byte) (ItemWorkflow, error) {
	arq, atual, existe, err := n.arquivoDe(origem, projeto, chave)
	if err != nil {
		return ItemWorkflow{}, err
	}
	versao := ""
	if existe {
		versao = versaoTexto(atual)
	}
	if versao != versaoLida {
		if !existe {
			return ItemWorkflow{}, fmt.Errorf("%w. Ele foi apagado ou trocou de nome", errWorkflowMudou)
		}
		return ItemWorkflow{}, errWorkflowMudou
	}
	if existe {
		if err := n.guardarCopiaWorkflow(origem, projeto, chave, atual); err != nil {
			return ItemWorkflow{}, err
		}
	}
	if err := gravarAtomico(arq, string(texto)); err != nil {
		return ItemWorkflow{}, err
	}
	if origem == origemProjeto { // quem grava é o dono: não se pergunta de novo no primeiro uso
		if err := n.aprovar(somaTexto(string(texto))); err != nil {
			return ItemWorkflow{}, err
		}
	}
	w, p := lerWorkflow(texto, nil)
	return ItemWorkflow{Nome: w.Nome, Origem: origem, Arquivo: arq, Versao: versaoTexto(texto), Texto: string(texto), Workflow: w, Problemas: p}, nil
}

// gravarWorkflow grava o texto do dono. versaoLida é a Versao que quem salva leu; "" = criar.
func (n *Nucleo) gravarWorkflow(origem, projeto, versaoLida string, texto []byte) (ItemWorkflow, error) {
	chave, _, err := conferirTextoNovo(texto)
	if err != nil {
		return ItemWorkflow{}, err
	}
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	if versaoLida == "" {
		if err := n.nomeLivre(projeto, chave, ""); err != nil {
			return ItemWorkflow{}, noCampoNome(err)
		}
	}
	return n.substituirWorkflow(origem, projeto, chave, versaoLida, texto)
}

// apagarWorkflow leva o arquivo para o histórico.
func (n *Nucleo) apagarWorkflow(origem, projeto, nome, versaoLida string) error {
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	chave := chaveNome(nome)
	arq, atual, existe, err := n.arquivoDe(origem, projeto, chave)
	if err != nil {
		return err
	}
	if !existe || versaoTexto(atual) != versaoLida {
		return errWorkflowMudou
	}
	if err := n.guardarCopiaWorkflow(origem, projeto, chave, atual); err != nil {
		return err
	}
	return os.Remove(arq)
}

// historicoWorkflow: da cópia mais nova para a mais velha, até 20. Serve também para o que foi apagado.
func (n *Nucleo) historicoWorkflow(origem, projeto, nome string) ([]CopiaWorkflow, error) {
	chave := chaveNome(nome)
	if chave == "" {
		return nil, errado("falta o nome do workflow")
	}
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	dir, err := n.pastaWorkflows(origem, projeto, "historico", chave)
	if err != nil {
		return nil, err
	}
	ids, err := copiasNumeradas(dir, ".yaml")
	if err != nil {
		return nil, err
	}
	out := []CopiaWorkflow{}
	for _, id := range slices.Backward(ids) {
		c, err := lerCopia(dir, id)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, nil
}

func lerCopia(dir, id string) (CopiaWorkflow, error) {
	arq := filepath.Join(dir, id+".yaml")
	st, err := os.Lstat(arq)
	if err != nil {
		return CopiaWorkflow{}, err
	}
	b, err := lerTexto(os.DirFS(dir), fs.FileInfoToDirEntry(st))
	return CopiaWorkflow{ID: id, Quando: st.ModTime(), Texto: string(b)}, err
}

// desfazerWorkflow volta a uma cópia; a atual vai para o histórico. versaoLida "" = o arquivo foi apagado.
func (n *Nucleo) desfazerWorkflow(origem, projeto, nome, versaoLida, id string) (ItemWorkflow, error) {
	chave := chaveNome(nome)
	if chave == "" || !reCopia.MatchString(id) {
		return ItemWorkflow{}, errado("cópia %q não existe", curto(id))
	}
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	dir, err := n.pastaWorkflows(origem, projeto, "historico", chave)
	if err != nil {
		return ItemWorkflow{}, err
	}
	c, err := lerCopia(dir, id)
	if errors.Is(err, os.ErrNotExist) {
		return ItemWorkflow{}, errado("cópia %q não existe", id)
	}
	if err != nil {
		return ItemWorkflow{}, err
	}
	if _, _, err := conferirTextoNovo([]byte(c.Texto)); err != nil {
		return ItemWorkflow{}, err
	}
	return n.substituirWorkflow(origem, projeto, chave, versaoLida, []byte(c.Texto))
}

// guardarProposta guarda o texto de um agente, sem valer. Outra de mesmo nome substitui; o nome de um workflow da
// mesma origem é uma proposta de mudança. Os avisos vêm em Problemas, para o dono.
func (n *Nucleo) guardarProposta(origem, projeto string, texto []byte) (p ItemProposta, err error) {
	chave, _, err := conferirTextoNovo(texto)
	if err != nil {
		return p, err
	}
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	dir, err := n.pastaWorkflows(origem, projeto, "propostas")
	if err != nil {
		return p, err
	}
	if p.VersaoAtual, err = n.versaoAtual(origem, projeto, chave); err != nil {
		return p, err
	}
	if p.VersaoAtual == "" { // mudar o que já existe não cria nome repetido
		if err := n.nomeLivre(projeto, chave, origem); err != nil {
			return p, err
		}
	}
	arq := filepath.Join(dir, chave+".yaml")
	if _, err := os.Lstat(arq); errors.Is(err, os.ErrNotExist) {
		outras, err := lerPasta(origem, dir, os.DirFS(dir), nil)
		if err != nil {
			return p, err
		}
		if len(outras) >= maxWorkflows {
			return p, cheia(dir)
		}
	}
	w, ps := lerWorkflow(texto, nil)
	p.ItemWorkflow = ItemWorkflow{Nome: w.Nome, Origem: origem, Arquivo: arq, Versao: versaoTexto(texto), Texto: string(texto), Workflow: w, Problemas: ps}
	return p, gravarAtomico(arq, string(texto))
}

// versaoAtual do workflow desta origem com este nome; "" = não há.
func (n *Nucleo) versaoAtual(origem, projeto, chave string) (string, error) {
	_, atual, existe, err := n.arquivoDe(origem, projeto, chave)
	if err != nil || !existe {
		return "", err
	}
	return versaoTexto(atual), nil
}

// propostas: as que esperam o dono, do projeto e de Seus.
func (n *Nucleo) propostas(projeto string, temSkill func(string) bool) ([]ItemProposta, error) {
	itens, falha := n.lerOrigens(projeto, "propostas", temSkill)
	out := []ItemProposta{}
	for _, it := range itens {
		atual, err := n.versaoAtual(it.Origem, projeto, chaveNome(it.Nome))
		falha = errors.Join(falha, err)
		out = append(out, ItemProposta{it, atual})
	}
	return out, falha
}

// decidirProposta: com o sim, a proposta que o dono leu (versao) passa a valer no lugar do workflow que ele leu (atual; ""
// = não havia); com o não, sai. Repetir o sim que já valeu não é erro.
func (n *Nucleo) decidirProposta(origem, projeto, nome, versao, atual string, ok bool) error {
	travaWorkflow.Lock()
	defer travaWorkflow.Unlock()
	chave := chaveNome(nome)
	dir, err := n.pastaWorkflows(origem, projeto, "propostas")
	if err != nil {
		return err
	}
	arq := filepath.Join(dir, chave+".yaml")
	var texto []byte
	st, err := os.Lstat(arq)
	if err == nil {
		texto, err = lerTexto(os.DirFS(dir), fs.FileInfoToDirEntry(st))
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err != nil || versaoTexto(texto) != versao {
		if vale, err := n.versaoAtual(origem, projeto, chave); err == nil && ok && vale == versao {
			return nil
		}
		return errPropostaMudou
	}
	if ok {
		if do, _, err := conferirTextoNovo(texto); err != nil {
			return err
		} else if do != chave {
			return errado("o arquivo %s tem o workflow %q: o nome não bate", arq, do)
		}
		if atual == "" {
			if err := n.nomeLivre(projeto, chave, origem); err != nil {
				return err
			}
		}
		if _, err := n.substituirWorkflow(origem, projeto, chave, atual, texto); err != nil {
			return err
		}
	}
	return os.Remove(arq)
}

// ---------- os do projeto que o dono já aprovou neste computador ----------

// somaTexto é o hash inteiro: a versão é curta, e quem escreve o projeto poderia fabricar dois textos com a mesma.
func somaTexto(texto string) string {
	soma := sha256.Sum256([]byte(texto))
	return hex.EncodeToString(soma[:])
}

// arqAprovados fica com o dono, e não no projeto, que viaja de um computador para outro.
func (n *Nucleo) arqAprovados() string {
	return filepath.Join(n.dados(n.Casa), "workflows", "aprovados.json")
}

// aprovados: as somas dos textos. Arquivo que não dá para ler vale vazio: o pior é perguntar de novo.
func (n *Nucleo) aprovados() (somas []string) {
	if err := lerJSON(n.arqAprovados(), &somas); err != nil && !errors.Is(err, os.ErrNotExist) {
		n.evento(n.Casa, map[string]any{"ev": "workflow", "acao": "aprovados", "erro": err.Error()})
		return nil
	}
	return somas
}

// aprovar: com a travaWorkflow presa.
func (n *Nucleo) aprovar(soma string) error {
	somas := n.aprovados()
	if slices.Contains(somas, soma) {
		return nil
	}
	return gravarJSON(n.arqAprovados(), append(somas, soma))
}
