package main

// Ligar e desligar skills, agents, plugins e MCPs só nas sessões que o compasso abre: a escolha do dono (claude_extras, no
// config.json) vira skillOverrides, permissions.deny, enabledPlugins e deniedMcpServers no settings.json de cada uma. Os
// arquivos do Claude e do projeto não são tocados.

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// chaveTodoAjudante: a escolha "este MCP vai em todo ajudante". As outras são "tipo:nome", com true ou false.
const chaveTodoAjudante = "ajudante:"

const maxEscolhasExtras = 2000 // por projeto: o arquivo não cresce sem fim

// escolhasExtras valida o claude_extras: por "" (vale em todos os projetos) ou pela pasta do projeto, "tipo:nome" e se liga.
func escolhasExtras(destino *map[string]map[string]bool, nome string, valor json.RawMessage) error {
	forma := fmt.Errorf(`%s: esperava um objeto por projeto ("" = todos), cada um com "tipo:nome" e true ou false`, nome)
	var v map[string]map[string]*bool
	if err := json.Unmarshal(valor, &v); err != nil || v == nil {
		return forma
	}
	todas := map[string]map[string]bool{}
	for pasta, escolhas := range v {
		if pasta != "" {
			if !filepath.IsAbs(pasta) {
				return forma
			}
			pasta = chavePasta(pasta)
		}
		if len(escolhas) > maxEscolhasExtras {
			return forma
		}
		for chave, liga := range escolhas {
			tipo, item, _ := strings.Cut(chave, ":")
			tipos := []string{extraSkill, extraAgent, extraPlugin, extraMCP, strings.TrimSuffix(chaveTodoAjudante, ":")}
			if liga == nil || !slices.Contains(tipos, tipo) || item == "" || utf8.RuneCountInString(item) > 200 ||
				strings.ContainsFunc(item, unicode.IsControl) || tipo == extraAgent && strings.ContainsAny(item, "(),") {
				return forma
			}
			if todas[pasta] == nil {
				todas[pasta] = map[string]bool{}
			}
			todas[pasta][chave] = *liga
		}
	}
	*destino = todas
	return nil
}

// escolhasDoClaude: as que valem num projeto ("" = nenhum): as de todos, com as dele por cima.
func escolhasDoClaude(c Config, projeto string) map[string]bool {
	m := map[string]bool{}
	maps.Copy(m, c.ClaudeExtras[""])
	if projeto != "" {
		maps.Copy(m, c.ClaudeExtras[chavePasta(projeto)])
	}
	return m
}

// somarExtras põe no settings.json de uma sessão o que o dono desligou, somando ao que já está lá. pedidas: as skills que a
// delegação escolheu, que abrem assim mesmo (as soltas são religadas por quem chama, junto das que o ajudante não leva).
func somarExtras(s map[string]any, escolhas map[string]bool, nomeMCP string, pedidas []string) {
	skills, _ := s["skillOverrides"].(map[string]string)
	perm, _ := s["permissions"].(map[string]any)
	negados, _ := s["deniedMcpServers"].([]map[string]string)
	plugins := map[string]bool{}
	for _, chave := range slices.Sorted(maps.Keys(escolhas)) {
		tipo, nome, _ := strings.Cut(chave, ":")
		liga := escolhas[chave]
		if protegido(nomeMCP, tipo, nome) != "" {
			continue
		}
		switch {
		case tipo == extraPlugin:
			daSkill := func(p string) bool { return strings.HasPrefix(p, nomeSemLoja(nome)+":") }
			if liga || !slices.ContainsFunc(pedidas, daSkill) {
				plugins[nome] = liga
			}
		case liga:
		case tipo == extraSkill:
			if skills == nil {
				skills = map[string]string{}
			}
			skills[nome] = "off"
			s["skillOverrides"] = skills
		case tipo == extraAgent:
			if perm == nil {
				perm = map[string]any{}
				s["permissions"] = perm
			}
			nega, _ := perm["deny"].([]string)
			perm["deny"] = append(nega, "Agent("+nome+")")
		case tipo == extraMCP:
			if !slices.ContainsFunc(negados, func(m map[string]string) bool { return m["serverName"] == nome }) {
				negados = append(negados, map[string]string{"serverName": nome})
				s["deniedMcpServers"] = negados
			}
		}
	}
	if len(plugins) > 0 {
		s["enabledPlugins"] = plugins
	}
}

type pedidoExtra struct {
	WS   string `json:"ws"` // o projeto aberto; "" = nenhum
	Tipo string `json:"tipo"`
	Nome string `json:"nome"`
	// um dos dois
	Ligado       *bool `json:"ligado"`
	TodoAjudante *bool `json:"todo_ajudante"` // só MCP
}

// mudarExtra grava a escolha. O item diz se ela vale em todos os projetos ou só neste; ligar de volta desfaz nos dois.
func (n *Nucleo) mudarExtra(p pedidoExtra) (respostaExtras, error) {
	var nada respostaExtras
	projeto, err := n.projetoDe(p.WS)
	if err != nil {
		return nada, err
	}
	if (p.Ligado == nil) == (p.TodoAjudante == nil) || p.TodoAjudante != nil && p.Tipo != extraMCP {
		return nada, errors.New("diga ligado ou, num MCP, todo_ajudante")
	}
	conta := n.claudeDo(projeto)
	antes := n.extras(conta, projeto, false, math.MaxInt64) // para conferir o item basta a lista guardada, mesmo velha
	var item ItemExtra
	i := slices.IndexFunc(antes.Itens, func(x ItemExtra) bool { return x.Tipo == p.Tipo && x.Nome == p.Nome })
	if i >= 0 {
		item = antes.Itens[i]
	}
	chave, valor, padrao, preso := p.Tipo+":"+p.Nome, false, false, item.Preso
	if p.Ligado != nil {
		valor, padrao = *p.Ligado, !item.DesligadoNoClaude
	} else {
		chave, valor, preso = chaveTodoAjudante+p.Nome, *p.TodoAjudante, item.TodoAjudantePreso
	}
	switch {
	case i < 0 && valor != padrao: // o que sumiu ainda pode voltar ao padrão
		return nada, fmt.Errorf("não achei %s %q na lista: atualize a página", p.Tipo, p.Nome)
	case preso != "":
		return nada, recusado("%s", preso)
	}
	_, err = n.mudarConfigCom(func(c Config) (map[string]json.RawMessage, error) {
		todas := map[string]map[string]bool{}
		for escopo, m := range c.ClaudeExtras {
			todas[escopo] = maps.Clone(m)
		}
		aqui := ""
		if projeto != "" {
			aqui = chavePasta(projeto)
		}
		for _, escopo := range []string{"", aqui} {
			delete(todas[escopo], chave)
		}
		if valor != padrao {
			escopo := ""
			if item.doProjeto {
				escopo = aqui
			}
			if todas[escopo] == nil {
				todas[escopo] = map[string]bool{}
			}
			todas[escopo][chave] = valor
		}
		maps.DeleteFunc(todas, func(_ string, m map[string]bool) bool { return len(m) == 0 })
		b, err := json.Marshal(todas)
		return map[string]json.RawMessage{"claude_extras": b}, err
	})
	if err != nil {
		return nada, err
	}
	// o plugin ligado por cima do Claude traz skills que a leitura guardada não viu
	return n.extras(conta, projeto, p.Tipo == extraPlugin && item.DesligadoNoClaude, math.MaxInt64), nil
}

func (n *Nucleo) mudarExtraHTTP(w http.ResponseWriter, r *http.Request) {
	var p pedidoExtra
	if !ler(w, r, &p) {
		return
	}
	v, err := n.mudarExtra(p)
	responder(w, v, err)
}
