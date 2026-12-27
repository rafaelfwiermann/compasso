package main

// A conversa inteira em texto corrido, para copiar (GET /api/conversa/texto): pedidos e respostas e, com ferramentas=1, o
// que cada ferramenta recebeu e mostrou.

import (
	"bytes"
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
)

// blocoFerramenta: o que a tela não mostra e a cópia completa leva.
type blocoFerramenta struct {
	Type, ID  string
	Input     map[string]json.RawMessage
	ToolUseID string `json:"tool_use_id"`
	Content   json.RawMessage
}

// texto lê todas as sessões, da mais velha para a atual.
func (l *leitorConversa) texto(ferramentas bool) (string, error) {
	var itens []itemConversa
	detalhes := map[string]string{} // tipo + id do item
	for k := range l.ss {
		if k > 0 {
			itens = append(itens, l.novaSessao(k))
		}
		f, tam, err := l.abrir(k)
		if err != nil {
			return "", err
		}
		if f == nil {
			continue
		}
		err = linhasAdiante(f, 0, tam, func(pos int64, linha []byte) bool {
			novos := l.itens(k, pos, linha)
			itens = append(itens, novos...)
			if ferramentas && slices.ContainsFunc(novos, ehFerramenta) {
				detalharFerramentas(linha, detalhes)
			}
			return true
		})
		f.Close()
		if err != nil {
			return "", fmt.Errorf("ler a conversa: %w", err)
		}
	}
	return escreverConversa(semFilaEntregue(itens), detalhes, ferramentas), nil
}

func ehFerramenta(it itemConversa) bool { return it.Tipo == "uso" || it.Tipo == "uso-fim" }

func detalharFerramentas(linha []byte, detalhes map[string]string) {
	var r struct {
		Message struct{ Content []blocoFerramenta }
	}
	if json.Unmarshal(linha, &r) != nil {
		return // fica sem o detalhe: o item já diz o que foi usado
	}
	for _, b := range r.Message.Content {
		switch b.Type {
		case "tool_use":
			detalhes["uso"+b.ID] = entradaFerramenta(b.Input)
		case "tool_result":
			bs, err := blocosDe(b.Content)
			texto, imagens := falaDe(bs)
			if err != nil {
				texto = string(b.Content)
			}
			detalhes["uso-fim"+b.ToolUseID] = comImagens(texto, imagens)
		}
	}
}

// entradaFerramenta: um campo por linha; texto sai como é, o resto em JSON.
func entradaFerramenta(in map[string]json.RawMessage) string {
	var b strings.Builder
	for _, k := range slices.Sorted(maps.Keys(in)) {
		var s string
		if json.Unmarshal(in[k], &s) != nil {
			s = string(bytes.TrimSpace(in[k]))
		}
		fmt.Fprintf(&b, "%s: %s\n", k, s)
	}
	return b.String()
}

func comImagens(texto string, n int) string {
	if n == 0 {
		return texto
	}
	return strings.TrimSpace(fmt.Sprintf("%s\n[imagens: %d]", texto, n))
}

func escreverConversa(itens []itemConversa, detalhes map[string]string, ferramentas bool) string {
	var b strings.Builder
	quem := ""
	bloco := func(titulo, texto string) {
		if texto = strings.TrimSpace(texto); texto == "" {
			return
		}
		if titulo != quem {
			b.WriteString(titulo + ":\n")
		}
		quem = titulo
		b.WriteString(texto + "\n\n")
	}
	nomes := map[string]string{} // da ferramenta, pelo id do uso
	for _, it := range itens {
		switch it.Tipo {
		case "dono", "fila":
			texto := it.Texto
			for i, c := range it.Colado {
				texto = strings.Replace(texto, fmt.Sprintf("[Texto colado %d]", i+1), c, 1)
			}
			bloco("Você", comImagens(texto, it.Imagens))
		case "comando":
			bloco("Você", it.Nome+" "+it.Texto)
		case "resposta":
			bloco("Claude", it.Texto)
		case "interrompida":
			bloco("Você", "(interrompeu)")
		case "nova-sessao":
			quem = ""
			b.WriteString("--- nova conversa ---\n\n")
		}
		if !ferramentas {
			continue
		}
		switch it.Tipo {
		case "uso":
			nomes[it.ID] = it.Nome
			quem = "" // duas chamadas seguidas da mesma ferramenta são duas
			bloco("Claude usou "+it.Nome, cmp.Or(detalhes["uso"+it.ID], it.Resumo, "(sem dados)"))
		case "uso-fim":
			nome := cmp.Or(nomes[it.ID], "A ferramenta")
			if it.Erro {
				nome += " (deu erro)"
			}
			quem = ""
			bloco(nome+" mostrou", cmp.Or(detalhes["uso-fim"+it.ID], "(nada)"))
		case "aviso":
			quem = ""
			bloco("Aviso", it.Resumo)
		}
	}
	return strings.TrimSpace(b.String())
}

// textoConversaHTTP: a do agente ou, com sessao no lugar dele, a de um Claude avulso do app, que não está no registro.
func (n *Nucleo) textoConversaHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	l, ok := n.leitorDaURL(w, r)
	if !ok {
		return
	}
	texto, err := l.texto(q.Get("ferramentas") == "1")
	responder(w, map[string]any{"texto": texto}, err)
}

func (n *Nucleo) leitorDaURL(w http.ResponseWriter, r *http.Request) (*leitorConversa, bool) {
	q := r.URL.Query()
	sessao := q.Get("sessao")
	if sessao == "" {
		e, a, ok := n.agenteDaURL(w, r)
		if !ok {
			return nil, false
		}
		l, err := e.leitorConversa(a)
		if err != nil {
			responder(w, nil, err)
		}
		return l, err == nil
	}
	if !reSessao.MatchString(sessao) {
		http.Error(w, "sessão inválida", http.StatusBadRequest)
		return nil, false
	}
	e, err := n.espacoID(q.Get("ws"))
	if err != nil {
		responder(w, nil, err)
		return nil, false
	}
	arq := n.transcricaoPadrao(usoClaude, e.Caminho, sessao)
	for _, conta := range n.config().outrasContas(usoClaude) { // a do avulso não está no registro: vale a pasta em que ela existe
		if dela := n.transcricaoPadrao(conta, e.Caminho, sessao); !migExiste(arq) && migExiste(dela) {
			arq = dela
		}
	}
	return &leitorConversa{ss: []RegSessao{{SessionID: sessao, Transcricao: arq}}}, true
}
