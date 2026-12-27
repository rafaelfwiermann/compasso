package main

// A lista de modelos do menu de abrir cada IA: ordem, padrão, effort de cada um e quem está fora dela. Mora no config.json
// (<ia>_modelos), mas só muda por aqui: a tela manda a mudança, e não a lista, para não apagar um modelo que chegou no meio.
// Quem pergunta os modelos ao programa é o arquivo da IA: ia_claude_ler.go, ia_codex.go e ia_antigravity.go.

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

type ModeloIA struct {
	ID      string   `json:"id"` // o que vai no --model
	Nome    string   `json:"nome"`
	Hoje    string   `json:"hoje,omitempty"`    // só no Claude: a versão para a qual o apelido aponta, "Opus 5.6"
	Frase   string   `json:"frase,omitempty"`   // a do compasso ou, em modelo novo, a do programa, em inglês; o Antigravity não tem
	Efforts []string `json:"efforts,omitempty"` // os que ele aceita; vazio = nenhum ou, no Claude, não se sabe
	Effort  string   `json:"effort,omitempty"`  // o escolhido; "" = o do próprio programa
	Fora    bool     `json:"fora,omitempty"`    // continua aqui, mas não aparece no menu
	Fixo    bool     `json:"fixo,omitempty"`    // só no Claude: o dono adicionou pelo ID
}

type ModelosIA struct {
	Lista  []ModeloIA `json:"lista"`
	Padrao string     `json:"padrao"`  // "" = o que a pessoa usa no programa dela
	LidaEm string     `json:"lida_em"` // RFC 3339; "" = nunca perguntou ao programa
	Versao string     `json:"versao"`  // do programa que respondeu; o Antigravity não diz
}

const maxModelos = 100

// reIDModelo: vai como argumento, então nada de espaço nem de começar com "-". A mesma do MODELO de app\src\comum\ipc.ts.
var reIDModelo = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@\[\]-]{0,99}$`)

// semModelos: o Codex e o Antigravity começam assim, até a primeira atualização. Não é nil: a tela espera uma lista.
var semModelos = ModelosIA{Lista: []ModeloIA{}}

func (m ModelosIA) indice(id string) int {
	return slices.IndexFunc(m.Lista, func(x ModeloIA) bool { return x.ID == id })
}

// esforcos: os que se pode escolher para o modelo.
func (x ModeloIA) esforcos(ia string) []string {
	if len(x.Efforts) == 0 && ia == usoClaude {
		return esforcos
	}
	return x.Efforts
}

func (x ModeloIA) recusaEffort(ia string) error {
	aceita := x.esforcos(ia)
	if len(aceita) == 0 {
		return erroCampo{"effort", x.Nome + " não tem níveis de esforço"}
	}
	return erroCampo{"effort", x.Nome + " aceita " + strings.Join(aceita, ", ")}
}

// conferir: o que o config.json traz tem de ser uma lista que se possa usar. Só a do Claude já nasce com modelos.
func (m ModelosIA) conferir(ia string) error {
	if m.Lista == nil || len(m.Lista) == 0 && ia == usoClaude || len(m.Lista) > maxModelos {
		return fmt.Errorf("esperava de 1 a %d modelos", maxModelos)
	}
	for i, x := range m.Lista {
		if !reIDModelo.MatchString(x.ID) || x.Nome == "" || m.indice(x.ID) != i {
			return fmt.Errorf("modelo %d: id ou nome que não serve, ou repetido", i+1)
		}
		if x.Effort != "" && !slices.Contains(esforcosDe(ia), x.Effort) {
			return fmt.Errorf("modelo %s: effort %q não existe", x.ID, x.Effort)
		}
	}
	if i := m.indice(m.Padrao); m.Padrao != "" && (i < 0 || m.Lista[i].Fora) {
		return errors.New("o padrão não está na lista")
	}
	return nil
}

func campoModelos(ia string) string { return ia + "_modelos" }

func modelosDoArquivo(destino *ModelosIA, ia string, valor json.RawMessage) error {
	var m ModelosIA
	err := json.Unmarshal(valor, &m)
	if err == nil {
		err = m.conferir(ia)
	}
	if err != nil {
		return fmt.Errorf("%s: %w", campoModelos(ia), err)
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

func (m ModelosIA) mudar(ia string, p mudancaModelos) (ModelosIA, error) {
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
			if *p.Effort != "" && !slices.Contains(x.esforcos(ia), *p.Effort) {
				return m, x.recusaEffort(ia)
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
	nova := make([]ModeloIA, 0, len(m.Lista))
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

// juntar põe no fim os modelos que o programa tem e a lista não, e atualiza o que ele diz dos outros. A ordem, o padrão, o
// effort e quem o dono tirou não mudam, e nada sai: um modelo que ele deixou de listar ainda pode abrir.
func (m ModelosIA) juntar(lidos []ModeloIA) (_ ModelosIA, novos []string) {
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

// mudarModelos troca a lista com a trava da configuração na mão: duas mudanças ao mesmo tempo não se apagam.
func (n *Nucleo) mudarModelos(ia string, f func(ModelosIA) (ModelosIA, error)) (ModelosIA, error) {
	c, err := n.mudarConfigCom(func(c Config) (map[string]json.RawMessage, error) {
		m, err := f(c.ia(ia).modelos)
		if err != nil {
			return nil, err
		}
		b, err := json.Marshal(m)
		return map[string]json.RawMessage{campoModelos(ia): b}, err
	})
	return c.ia(ia).modelos, err
}

type respostaModelos struct {
	Modelos   ModelosIA `json:"modelos"`
	Novos     []string  `json:"novos"`     // os nomes dos que entraram agora
	Conferida bool      `json:"conferida"` // a lista é a de agora, e não a que o programa tinha guardada
	Aviso     string    `json:"aviso,omitempty"`
}

func (n *Nucleo) mudarModelosHTTP(ia string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var p mudancaModelos
		if !ler(w, r, &p) {
			return
		}
		m, err := n.mudarModelos(ia, func(m ModelosIA) (ModelosIA, error) { return m.mudar(ia, p) })
		responder(w, respostaModelos{Modelos: m, Novos: []string{}}, err)
	}
}

// leituraModelos: o que o programa respondeu. busca é uma das de ia_claude_ler.go: se a lista é a mais nova.
type leituraModelos struct {
	modelos       []ModeloIA
	versao, busca string
}

// avisosDaBusca: por que a lista lida pode não ser a mais nova.
var avisosDaBusca = map[string]map[string]string{usoClaude: avisosDoClaude, usoCodex: avisosDoCodex}

const prazoModelos = 45 * time.Second

func (n *Nucleo) lerModelosDoPrograma(ctx context.Context, ia, id string) (leituraModelos, error) {
	switch ia {
	case usoCodex:
		return lerModelosCodex(ctx, n.pastaDaConta(usoCodex, ""))
	case usoAntigravity:
		return n.lerModelosAntigravity(ctx)
	}
	return lerModelosClaude(ctx, n.pastaDaConta(usoClaude, ""), id)
}

// lerModelosDe abre o programa uma vez por pedido, e um pedido por vez em cada IA.
func (n *Nucleo) lerModelosDe(ia, id string) (leituraModelos, error) {
	nome := programasUso[ia].nome
	if !n.lendoModelos[ia].TryLock() {
		return leituraModelos{}, recusado("Já estou perguntando os modelos ao %s. Espere terminar", nome)
	}
	defer n.lendoModelos[ia].Unlock()
	ctx, parar := context.WithTimeout(n.ctx, prazoModelos)
	defer parar()
	l, err := n.LerModelos(ctx, ia, id)
	switch {
	case errors.Is(err, errSemPrograma):
		err = fmt.Errorf("Não achei o %s neste computador", nome)
	case errors.Is(err, context.DeadlineExceeded):
		err = fmt.Errorf("O %s demorou demais para responder. Tente de novo", nome)
	}
	return l, err
}

func (n *Nucleo) atualizarModelosHTTP(ia string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		resp := respostaModelos{Novos: []string{}}
		l, err := n.lerModelosDe(ia, "")
		if err == nil {
			resp.Conferida, resp.Aviso = l.busca == buscaFeita, avisosDaBusca[ia][l.busca]
			resp.Modelos, err = n.mudarModelos(ia, func(m ModelosIA) (ModelosIA, error) {
				m, novos := m.juntar(l.modelos)
				m.LidaEm, m.Versao = time.Now().Format(time.RFC3339), l.versao
				resp.Novos = append(resp.Novos, novos...)
				return m, nil
			})
		}
		responder(w, resp, err)
	}
}
