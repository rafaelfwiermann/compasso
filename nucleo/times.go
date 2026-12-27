package main

// Time pronto: quem trabalha junto num pedido, cada membro com a sua IA, modelo, esforço, skills e parte. Aqui, só o formato e as
// regras dele, sem disco nem banco. O disco é o times_pasta.go; abrir, o times_abrir.go; o c-team, o times_ferramenta.go.

import (
	"bytes"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
)

// TimePronto é o arquivo do time e, sem o formato, o que o orquestrador manda em c-team(propor). Não passa pela tabela "Quem faz cada tarefa".
type TimePronto struct {
	Formato      int          `json:"formato,omitempty"`
	Nome         string       `json:"nome"`
	Serve        string       `json:"serve,omitempty"`
	Projeto      string       `json:"projeto,omitempty"`
	Orquestrador OrqDoTime    `json:"orquestrador"`
	Membros      []MembroTime `json:"membros"`
}

type OrqDoTime struct {
	Modelo string `json:"modelo"`
	Effort string `json:"effort"`
}

type MembroTime struct {
	Nome   string   `json:"nome"`
	Faz    string   `json:"faz"`
	CLI    string   `json:"cli"`
	Modelo string   `json:"modelo"`
	Effort string   `json:"effort"`
	Depois bool     `json:"depois,omitempty"`
	Muda   []string `json:"muda,omitempty"`
	Skills []string `json:"skills,omitempty"`
	Agente string   `json:"agente,omitempty"`
	MCPs   []string `json:"mcps,omitempty"`
}

const (
	formatoTime               = 1
	minMembros, maxMembros    = 2, 6
	maxNomeMembro, maxFazTime = 40, 600
	maxMuda                   = 10
)

func (m MembroTime) escolha() Escolha {
	return Escolha{CLI: m.CLI, Modelo: m.Modelo, Effort: m.Effort, Skills: m.Skills, Agente: m.Agente}
}

// arrumarTime apara os textos e escreve os caminhos de um jeito só.
func arrumarTime(t *TimePronto) {
	aparar := func(textos ...*string) {
		for _, s := range textos {
			*s = strings.TrimSpace(*s)
		}
	}
	aparar(&t.Nome, &t.Serve, &t.Projeto, &t.Orquestrador.Modelo, &t.Orquestrador.Effort)
	for i := range t.Membros {
		m := &t.Membros[i]
		aparar(&m.Nome, &m.Faz, &m.CLI, &m.Modelo, &m.Effort, &m.Agente)
		for _, lista := range [][]string{m.Muda, m.Skills, m.MCPs} {
			for j := range lista {
				aparar(&lista[j])
			}
		}
		for j, p := range m.Muda {
			if p != "" { // o Clean faria do vazio a pasta do projeto inteira
				m.Muda[j] = filepath.Clean(filepath.FromSlash(p))
			}
		}
	}
}

// validarTime: o erro diz o membro e o campo. Espera o time já arrumado; de m, só a skill é conferida (o agente, que depende do
// projeto, ao propor e ao abrir).
func validarTime(t TimePronto, m Maquina) error {
	chave := chaveNome(t.Nome)
	switch {
	case t.Formato != formatoTime:
		return errado("formato: %d não serve, este compasso lê o %d", t.Formato, formatoTime)
	case chave == "":
		return errado("nome: diga um, com letras ou números")
	case reReservado.MatchString(chave):
		return errado("nome: o Windows não aceita um arquivo chamado %q", chave)
	case t.Projeto != "" && !filepath.IsAbs(t.Projeto):
		return errado("projeto: %q não é um caminho completo; vazio vale em todos", curto(t.Projeto))
	}
	if msg := conferirTexto(t.Nome, maxTitulo); msg != "" {
		return errado("nome: %s", msg)
	}
	if msg := conferirTexto(t.Serve, maxTexto); msg != "" {
		return errado("serve: %s", msg)
	}
	if campo, msg := conferirPreenchido(usoClaude, t.Orquestrador.Modelo, t.Orquestrador.Effort); campo != "" {
		return errado("orquestrador: %s: %s", campo, msg)
	}
	if len(t.Membros) < minMembros || len(t.Membros) > maxMembros {
		return errado("membros: de %d a %d, vieram %d", minMembros, maxMembros, len(t.Membros))
	}
	if !slices.ContainsFunc(t.Membros, func(m MembroTime) bool { return !m.Depois }) {
		return errado("membros: pelo menos um tem de entrar já (depois: false)")
	}
	for i, x := range t.Membros {
		campo, msg := validarMembro(x, m)
		if campo == "" {
			campo, msg = combinaCom(x, t.Membros[:i])
		}
		if campo != "" {
			return errado("membro %d (%s): %s: %s", i+1, curto(x.Nome), campo, msg)
		}
	}
	return nil
}

// conferirPreenchido é o conferirModelo de quem não pode deixar nada vazio.
func conferirPreenchido(cli, modelo, effort string) (campo, msg string) {
	switch {
	case modelo == "":
		return "modelo", "não pode ficar vazio"
	case effort == "":
		return "effort", "não pode ficar vazio"
	}
	return conferirModelo(cli, modelo, effort)
}

// validarMembro: o campo errado e o motivo; "" = está certo.
func validarMembro(x MembroTime, m Maquina) (campo, msg string) {
	switch {
	case chaveNome(x.Nome) == "":
		return "nome", "diga um, com letras ou números"
	case x.Faz == "":
		return "faz", "não pode ficar vazio"
	case x.CLI != usoClaude && x.CLI != usoCodex:
		return "cli", "use claude ou codex: as outras não trabalham como ajudante"
	case x.CLI == usoCodex && (len(x.Skills)+len(x.MCPs) > 0 || x.Agente != ""):
		return "skills, agente e mcps", "são só do claude; com codex, deixe vazios"
	case len(x.Muda) > maxMuda:
		return "muda", "no máximo 10 caminhos"
	case len(x.MCPs) > maxSkill:
		return "mcps", "no máximo 10"
	}
	if msg := conferirTexto(x.Nome, maxNomeMembro); msg != "" {
		return "nome", msg
	}
	if msg := conferirTexto(x.Faz, maxFazTime); msg != "" {
		return "faz", msg
	}
	for _, s := range x.MCPs { // se existem, quem diz é o pedirMCPs
		if msg := conferirTexto(s, maxTexto); s == "" || msg != "" {
			return "mcps", "um dos nomes está vazio ou não serve"
		}
	}
	for _, p := range x.Muda {
		switch msg := conferirTexto(p, maxTexto); {
		case msg != "":
			return "muda", msg
		case !filepath.IsLocal(p):
			return "muda", `"` + curto(p) + `" não fica dentro do projeto: use o caminho a partir dele, como site\textos`
		case strings.ContainsAny(p, "*?<>|\"`"):
			return "muda", `"` + curto(p) + `": diga a pasta ou o arquivo, sem curinga`
		}
	}
	if campo, msg := conferirPreenchido(x.CLI, x.Modelo, x.Effort); campo != "" {
		return campo, msg
	}
	if campo, msg := conferirEscolha(x.CLI, x.escolha()); campo != "" {
		return campo, msg
	}
	return conferirMaquina(x.escolha(), Maquina{Skill: m.Skill})
}

// combinaCom: o nome não se repete, e dois que entram já não mexem no mesmo lugar.
func combinaCom(x MembroTime, outros []MembroTime) (campo, msg string) {
	for _, o := range outros {
		if chaveNome(o.Nome) == chaveNome(x.Nome) {
			return "nome", "já há outro membro com este nome"
		}
		if p := x.cruza(o); p != "" && !x.Depois && !o.Depois {
			return "muda", p + " também é de " + o.Nome + ", e os dois entram já: separe os lugares, ou um deles entra depois"
		}
	}
	return "", ""
}

// cruza: o primeiro caminho de x que é o mesmo de o, ou que está dentro ou em volta de um dele; "" = nenhum.
func (m MembroTime) cruza(o MembroTime) string {
	for _, a := range m.Muda {
		for _, b := range o.Muda {
			if a == "." || b == "." || dentro(a, b) || dentro(b, a) {
				return a
			}
		}
	}
	return ""
}

// acharMembro pelo nome, sem contar maiúscula nem acento; -1 = não há.
func acharMembro(ms []MembroTime, nome string) int {
	return slices.IndexFunc(ms, func(m MembroTime) bool { return chaveNome(m.Nome) == chaveNome(nome) })
}

func nomesDosMembros(ms []MembroTime) string {
	var s []string
	for _, m := range ms {
		s = append(s, m.Nome)
	}
	return strings.Join(s, ", ")
}

// formatoDoTime é o que o c-team mostra a quem vai propor um: no esquema da ferramenta, ele pesaria em toda sessão.
const formatoDoTime = `{"nome": "Criar um site", "serve": "Um site pequeno, da pesquisa às páginas.", "projeto": "",
 "orquestrador": {"modelo": "opus", "effort": "high"},
 "membros": [
  {"nome": "Textos", "faz": "Escrever os textos de cada página, curtos.", "cli": "claude", "modelo": "sonnet", "effort": "high", "muda": ["site\\textos"], "skills": [], "mcps": []},
  {"nome": "Conferência", "faz": "Conferir as páginas prontas.", "cli": "codex", "modelo": "gpt-5", "effort": "high", "depois": true}]}
- projeto: vazio, aparece em todos; senão, o caminho completo do único em que aparece.
- orquestrador: com o que abre o da missão que começar por este time; é sempre o Claude.
- membros: 2 a 6. cli: claude ou codex; skills, agente e mcps, só no claude.
- agente: opcional, o name de um agente do Claude (do dono, do projeto ou plugin:nome). Ele troca as instruções do membro.
- faz: só a parte dele, em até 600 letras e uma linha; o pedido do dono vai junto na task.
- depois: true não abre com os outros; você o chama quando eles entregam. Pelo menos um entra já.
- muda: até 10 arquivos ou pastas que ele pode mudar, a partir da pasta do projeto; vazio, só lê. Dois que entram já não repetem lugar.
`

// lerTime lê e confere o texto de um arquivo. Skill que sumiu da máquina não o estraga: quem recusa é a abertura.
func lerTime(b []byte) (t TimePronto, err error) {
	if err := json.Unmarshal(bytes.TrimPrefix(b, []byte("\ufeff")), &t); err != nil {
		return t, errado("não é um time que se leia: %v", err)
	}
	arrumarTime(&t)
	return t, validarTime(t, Maquina{})
}

// timeProposto: o que o orquestrador mandou. Campo que não existe é recusado, para um nome trocado não sumir calado.
func timeProposto(m map[string]any) (t TimePronto, err error) {
	b, err := json.Marshal(m)
	if err != nil {
		return t, err
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if err := d.Decode(&t); err != nil {
		return t, errado("não é um time que se leia (%v). O formato:\n%s", err, formatoDoTime)
	}
	t.Formato = formatoTime
	arrumarTime(&t)
	return t, nil
}
