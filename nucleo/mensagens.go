package main

// As mensagens automáticas: o texto que o dono acrescenta no fim das que aceitam, e a rota GET /api/mensagens, que conta à tela
// tudo o que o compasso escreve sozinho às IAs. A lista está em mensagens_lista.go.

import (
	"net/http"
	"regexp"
	"strings"
)

// textosDoDono: as opções com o texto dele, uma por mensagem que aceita. Vão dentro do Config, e valem em todos os projetos. O
// texto é posto na hora de entregar, e nunca gravado junto do aviso: o compasso lê de volta só o que é dele.
type textosDoDono struct {
	TextoInstrucoes string `json:"texto_instrucoes"`
	TextoEntrega    string `json:"texto_entrega"`
	TextoModeloTask string `json:"texto_modelo_task"`
	TextoProtocolo  string `json:"texto_protocolo"`
}

const maxTextoDono = 2000

// textoDoDono: o campo de nome; nil = não é de mensagem.
func (t *textosDoDono) textoDoDono(nome string) *string {
	return map[string]*string{"texto_instrucoes": &t.TextoInstrucoes, "texto_entrega": &t.TextoEntrega,
		"texto_modelo_task": &t.TextoModeloTask, "texto_protocolo": &t.TextoProtocolo}[nome]
}

// tituloDoDono é o que diz à IA de quem é o texto. Também é por ele que a conversa na tela o deixa fora do resumo do aviso.
const tituloDoDono = "## Acréscimo do dono (texto dele, posto nas Configurações; vale junto com o que está acima)"

// blocoDoDono: o texto dele com o título; "" = não há, e a mensagem sai como sem esta função.
func blocoDoDono(texto string) string {
	if texto = strings.TrimSpace(texto); texto == "" {
		return ""
	}
	return tituloDoDono + "\n" + texto + "\n"
}

// noFimDoDono acrescenta o texto dele, separado por uma linha em branco.
func noFimDoDono(mensagem, texto string) string {
	bloco := blocoDoDono(texto)
	if bloco == "" {
		return mensagem
	}
	return strings.TrimRight(mensagem, "\n") + "\n\n" + bloco
}

// avisos: os pendentes do orquestrador; havendo entrega entre eles, com o texto do dono uma vez, no fim de todos.
func (n *Nucleo) avisos(e *espaco, agente int64, via string) (string, error) {
	txt, err := e.avisos(agente, via)
	if strings.Contains(txt, marcaDaEntrega) {
		txt = noFimDoDono(txt, n.config().TextoEntrega)
	}
	return txt, err
}

// ---------- a lista para a tela ----------

// pedacoMensagem: um trecho do texto. Com Nome, é a parte que muda, e Texto é um exemplo dela.
type pedacoMensagem struct {
	Texto string `json:"t"`
	Nome  string `json:"nome,omitempty"`
}

type textoMensagem struct {
	Caso    string           `json:"caso,omitempty"` // quando há mais de um texto
	Pedacos []pedacoMensagem `json:"pedacos"`
}

type mensagemAuto struct {
	ID     string          `json:"id"`
	Para   string          `json:"para"` // orquestrador ou ajudante
	Nome   string          `json:"nome"`
	Quando string          `json:"quando"`
	Uso    string          `json:"uso"`             // usoAbre, usoAcorda, usoJunto ou usoNada
	Campo  string          `json:"campo,omitempty"` // a opção com o texto do dono; vazio: não aceita
	Custo  string          `json:"custo,omitempty"` // o que o texto dele custa, quando a mensagem vai em toda abertura
	Fixa   string          `json:"fixa,omitempty"`  // por que não aceita
	Textos []textoMensagem `json:"textos"`
	// como as suas configurações estão, ela não sai
	Desligada bool `json:"desligada,omitempty"`
}

type respostaMensagens struct {
	Itens    []mensagemAuto `json:"itens"`
	MaxTexto int            `json:"max_texto"`
}

// A parte que muda vai marcada no meio do texto, para passar pelas mesmas funções que montam a mensagem de verdade.
func parteQueMuda(nome, exemplo string) string { return "⟦" + nome + "¦" + exemplo + "⟧" }

var reParte = regexp.MustCompile(`⟦([^¦⟧]*)¦([^⟧]*)⟧`)

func pedacos(marcado string) (p []pedacoMensagem) {
	de := 0
	for _, i := range reParte.FindAllStringSubmatchIndex(marcado, -1) {
		if i[0] > de {
			p = append(p, pedacoMensagem{Texto: marcado[de:i[0]]})
		}
		p = append(p, pedacoMensagem{Texto: marcado[i[4]:i[5]], Nome: marcado[i[2]:i[3]]})
		de = i[1]
	}
	if de < len(marcado) {
		p = append(p, pedacoMensagem{Texto: marcado[de:]})
	}
	return p
}

func (n *Nucleo) mensagensHTTP(w http.ResponseWriter, _ *http.Request) {
	responder(w, respostaMensagens{Itens: n.mensagens(n.config()), MaxTexto: maxTextoDono}, nil)
}
