package main

// A lista de modelos do menu de abrir um Claude: ordem, padrão, effort de cada um e quem está fora dela. Mora no config.json
// (claude_modelos), mas só muda por aqui: a tela manda a mudança, e não a lista, para não apagar um modelo que chegou no meio.
// Quem pergunta os modelos ao Claude Code é o ia_claude_ler.go.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

type ModeloClaude struct {
	ID      string   `json:"id"` // o que vai no --model
	Nome    string   `json:"nome"`
	Hoje    string   `json:"hoje,omitempty"`    // a versão para a qual o apelido aponta: "Opus 5.6"
	Frase   string   `json:"frase,omitempty"`   // a do compasso ou, em modelo novo, a do Claude Code, em inglês
	Efforts []string `json:"efforts,omitempty"` // os que ele aceita; vazio = não se sabe
	Effort  string   `json:"effort,omitempty"`  // o escolhido; "" = o do próprio Claude
	Fora    bool     `json:"fora,omitempty"`    // continua aqui, mas não aparece no menu
	Fixo    bool     `json:"fixo,omitempty"`    // o dono adicionou pelo ID
}

type ModelosClaude struct {
	Lista  []ModeloClaude `json:"lista"`
	Padrao string         `json:"padrao"`  // "" = o que a pessoa usa no Claude dela
	LidaEm string         `json:"lida_em"` // RFC 3339; "" = nunca perguntou ao Claude Code
	Versao string         `json:"versao"`  // do Claude Code que respondeu
}

const maxModelos = 100

// reIDModelo: vai como argumento, então nada de espaço nem de começar com "-". A mesma do MODELO de app\src\comum\ipc.ts.
var reIDModelo = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@\[\]-]{0,99}$`)

// reModeloFixo: o que se adiciona pelo ID.
var reModeloFixo = regexp.MustCompile(`^claude-[a-z0-9.-]{1,60}(\[1m\])?$`)

// modelosPadrao: os apelidos de sempre, na ordem que o menu já tinha.
var modelosPadrao = ModelosClaude{Lista: []ModeloClaude{
	{ID: "fable", Nome: "Fable", Frase: "O mais capaz; consome mais do limite."},
	{ID: "opus", Nome: "Opus", Frase: "Trabalho complexo e uso diário."},
	{ID: "sonnet", Nome: "Sonnet", Frase: "Tarefas simples; consome menos."},
	{ID: "haiku", Nome: "Haiku", Frase: "O mais rápido, para respostas curtas."},
}}

func (m ModelosClaude) indice(id string) int {
	return slices.IndexFunc(m.Lista, func(x ModeloClaude) bool { return x.ID == id })
}

// conferir: o que o config.json traz tem de ser uma lista que se possa usar.
func (m ModelosClaude) conferir() error {
	if len(m.Lista) == 0 || len(m.Lista) > maxModelos {
		return fmt.Errorf("esperava de 1 a %d modelos", maxModelos)
	}
	for i, x := range m.Lista {
		if !reIDModelo.MatchString(x.ID) || x.Nome == "" || m.indice(x.ID) != i {
			return fmt.Errorf("modelo %d: id ou nome que não serve, ou repetido", i+1)
		}
		if x.Effort != "" && !slices.Contains(esforcos, x.Effort) {
			return fmt.Errorf("modelo %s: effort %q não existe", x.ID, x.Effort)
		}
	}
	if i := m.indice(m.Padrao); m.Padrao != "" && (i < 0 || m.Lista[i].Fora) {
		return errors.New("o padrão não está na lista")
	}
	return nil
}

func modelosDoArquivo(destino *ModelosClaude, nome string, valor json.RawMessage) error {
	var m ModelosClaude
	err := json.Unmarshal(valor, &m)
	if err == nil {
		err = m.conferir()
	}
	if err != nil {
		return fmt.Errorf("%s: %w", nome, err)
	}
	*destino = m
	return nil
}

// mudancaModelos: só o que veio muda. Modelo diz de quem são o effort e o fora.
type mudancaModelos struct {
	Ordem  []string `json:"ordem"` // os ids na ordem nova; quem não veio fica no fim, na ordem em que estava
	Padrao *string  `json:"padrao"`
	Modelo string   `json:"modelo"`
	Effort *string  `json:"effort"`
	Fora   *bool    `json:"fora"`
}

func (m ModelosClaude) mudar(p mudancaModelos) (ModelosClaude, error) {
	if p.Ordem == nil && p.Padrao == nil && p.Effort == nil && p.Fora == nil {
		return m, erroCampo{"", "não veio nenhuma mudança"}
	}
	m.Lista = slices.Clone(m.Lista)
	if p.Effort != nil || p.Fora != nil {
		i := m.indice(p.Modelo)
		if i < 0 {
			return m, erroCampo{"modelo", "este modelo não está na lista"}
		}
		x := &m.Lista[i]
		if p.Effort != nil {
			aceita := x.Efforts
			if len(aceita) == 0 {
				aceita = esforcos
			}
			if *p.Effort != "" && !slices.Contains(aceita, *p.Effort) {
				return m, erroCampo{"effort", x.Nome + " aceita " + strings.Join(aceita, ", ")}
			}
			x.Effort = *p.Effort
		}
		if p.Fora != nil {
			x.Fora = *p.Fora
		}
	}
	if p.Padrao != nil {
		m.Padrao = *p.Padrao
	}
	if i := m.indice(m.Padrao); m.Padrao != "" {
		switch {
		case i < 0:
			return m, erroCampo{"padrao", "este modelo não está na lista"}
		case m.Lista[i].Fora && p.Padrao != nil:
			return m, erroCampo{"padrao", m.Lista[i].Nome + " está fora da lista: ponha de volta antes"}
		case m.Lista[i].Fora:
			return m, erroCampo{"fora", m.Lista[i].Nome + " é o padrão: escolha outro padrão antes"}
		}
	}
	if p.Ordem == nil {
		return m, nil
	}
	nova := make([]ModeloClaude, 0, len(m.Lista))
	for k, id := range p.Ordem {
		i := m.indice(id)
		if i < 0 || slices.Index(p.Ordem, id) != k {
			return m, erroCampo{"ordem", fmt.Sprintf("%q não está na lista ou está repetido", id)}
		}
		nova = append(nova, m.Lista[i])
	}
	for _, x := range m.Lista {
		if !slices.Contains(p.Ordem, x.ID) {
			nova = append(nova, x)
		}
	}
	m.Lista = nova
	return m, nil
}

// juntar põe no fim os modelos que o Claude Code tem e a lista não, e atualiza o que ele diz dos outros. A ordem, o padrão, o
// effort e quem o dono tirou não mudam, e nada sai: um modelo que ele deixou de listar ainda pode abrir.
func (m ModelosClaude) juntar(lidos []ModeloClaude) (_ ModelosClaude, novos []string) {
	m.Lista = slices.Clone(m.Lista)
	for _, x := range lidos {
		i := m.indice(x.ID)
		if i < 0 {
			if len(m.Lista) < maxModelos {
				m.Lista, novos = append(m.Lista, x), append(novos, x.Nome)
			}
			continue
		}
		m.Lista[i].Hoje, m.Lista[i].Efforts = x.Hoje, x.Efforts
	}
	return m, novos
}

// nomeDoModelo: "claude-opus-4-6" vira "Opus 4.6"; um id de outro formato fica como é.
func nomeDoModelo(id string) string {
	base, um := strings.CutSuffix(id, "[1m]")
	partes := regexp.MustCompile(`^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})?)(?:-\d{8})?$`).FindStringSubmatch(base)
	if partes == nil {
		return id
	}
	nome := strings.ToUpper(partes[1][:1]) + partes[1][1:] + " " + strings.ReplaceAll(partes[2], "-", ".")
	if um {
		nome += " (1M)"
	}
	return nome
}

// mudarModelos troca a lista com a trava da configuração na mão: duas mudanças ao mesmo tempo não se apagam.
func (n *Nucleo) mudarModelos(f func(ModelosClaude) (ModelosClaude, error)) (ModelosClaude, error) {
	c, err := n.mudarConfigCom(func(c Config) (map[string]json.RawMessage, error) {
		m, err := f(c.ClaudeModelos)
		if err != nil {
			return nil, err
		}
		b, err := json.Marshal(m)
		return map[string]json.RawMessage{campoModelos: b}, err
	})
	return c.ClaudeModelos, err
}

type respostaModelos struct {
	Modelos   ModelosClaude `json:"modelos"`
	Novos     []string      `json:"novos"`     // os nomes dos que entraram agora
	Conferida bool          `json:"conferida"` // a Anthropic respondeu nesta leitura
	Aviso     string        `json:"aviso,omitempty"`
}

func (n *Nucleo) mudarModelosHTTP(w http.ResponseWriter, r *http.Request) {
	var p mudancaModelos
	if !ler(w, r, &p) {
		return
	}
	m, err := n.mudarModelos(func(m ModelosClaude) (ModelosClaude, error) { return m.mudar(p) })
	responder(w, respostaModelos{Modelos: m, Novos: []string{}}, err)
}

const prazoModelos = 45 * time.Second

// lerDoClaude abre o Claude Code uma vez por pedido, e um pedido por vez.
func (n *Nucleo) lerDoClaude(id string) (leituraModelos, error) {
	if !n.lendoModelos.TryLock() {
		return leituraModelos{}, recusado("Já estou perguntando os modelos ao Claude Code. Espere terminar")
	}
	defer n.lendoModelos.Unlock()
	ctx, parar := context.WithTimeout(n.ctx, prazoModelos)
	defer parar()
	l, err := n.LerModelos(ctx, id)
	switch {
	case errors.Is(err, errSemPrograma):
		err = errors.New("Não achei o Claude Code neste computador")
	case errors.Is(err, context.DeadlineExceeded):
		err = errors.New("O Claude Code demorou demais para responder. Tente de novo")
	}
	return l, err
}

func (n *Nucleo) atualizarModelosHTTP(w http.ResponseWriter, _ *http.Request) {
	resp := respostaModelos{Novos: []string{}}
	l, err := n.lerDoClaude("")
	if err == nil {
		resp.Conferida, resp.Aviso = l.busca == buscaFeita, avisosDaBusca[l.busca]
		resp.Modelos, err = n.mudarModelos(func(m ModelosClaude) (ModelosClaude, error) {
			m, novos := m.juntar(l.modelos)
			m.LidaEm, m.Versao = time.Now().Format(time.RFC3339), l.versao
			resp.Novos = append(resp.Novos, novos...)
			return m, nil
		})
	}
	responder(w, resp, err)
}

// adicionarModeloHTTP: o Claude Code confere o ID com um pedido mínimo à Anthropic (1 token de resposta).
func (n *Nucleo) adicionarModeloHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		ID string `json:"id"`
	}
	if !ler(w, r, &p) {
		return
	}
	id := strings.ToLower(strings.TrimSpace(p.ID))
	entrar := func(m ModelosClaude) (ModelosClaude, error) {
		switch i := m.indice(id); {
		case i >= 0 && m.Lista[i].Fora:
			return m, erroCampo{"id", "Este modelo está fora da lista: ponha de volta"}
		case i >= 0:
			return m, erroCampo{"id", "Este modelo já está na sua lista"}
		case len(m.Lista) >= maxModelos:
			return m, erroCampo{"id", fmt.Sprintf("A lista já tem %d modelos, o máximo", maxModelos)}
		}
		m.Lista = append(slices.Clone(m.Lista), ModeloClaude{ID: id, Nome: nomeDoModelo(id), Frase: "ID fixo: não acompanha versões novas.", Fixo: true})
		return m, nil
	}
	err := error(nil)
	if !reModeloFixo.MatchString(id) {
		err = erroCampo{"id", "O ID começa com claude-, por exemplo claude-opus-4-6"}
	}
	if err == nil {
		_, err = entrar(n.config().ClaudeModelos) // antes de gastar o pedido
	}
	if err == nil {
		_, err = n.lerDoClaude(id)
	}
	resp := respostaModelos{Novos: []string{nomeDoModelo(id)}, Conferida: true}
	if err == nil {
		resp.Modelos, err = n.mudarModelos(entrar)
	}
	responder(w, resp, err)
}
