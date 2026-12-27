package main

// Arquivar e desarquivar uma missão (POST /api/missao/arquivar e "nucleo arquivar"): o que impede, o orquestrador parado
// que é fechado junto, a rota e o comando. Nada é apagado: só o estado da missão muda (registro_missao.go).

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

// arquivar recusa dizendo quem está de pé. Fecha o orquestrador antes de gravar: se o servidor cair no meio, sobra uma
// missão ativa e fechada, e nunca uma arquivada com alguém aberto.
// shortcut: o servidor não conhece os terminais avulsos da missão, que são só do app; quem tem de recusar por eles é a tela.
func (n *Nucleo) arquivar(e *espaco, m RegMissao) error {
	if m.Estado == estadoArquivada {
		return recusado("a M%d já está arquivada", m.Num)
	}
	as, err := e.reg.Agentes(m.ID)
	if err != nil {
		return err
	}
	var presos []string
	var orq RegAgente
	for _, a := range as {
		if !a.DePe() && !a.Pausado() {
			continue
		}
		situacao := ""
		switch {
		case a.Pausado() && a.Papel == "ajudante":
			situacao = "pausado"
		case a.NaFila():
			situacao = "na fila"
		case a.Estado == estadoAbrindo:
			situacao = "abrindo"
		case a.Papel == "orquestrador":
			orq = a
			situacao = n.orqOcupado(e, a)
		default:
			situacao = "aberto"
			if _, parado := n.limiteAgora(e, a); parado {
				situacao = "esperando o limite"
			}
		}
		if situacao != "" {
			presos = append(presos, a.Codigo()+" "+situacao)
		}
	}
	if len(presos) > 0 {
		return recusado("não dá para arquivar a M%d: %s. Feche ou espere, e arquive de novo", m.Num, strings.Join(presos, ", "))
	}
	if orq.ID != 0 {
		if err := n.fecharOrquestrador(e, orq); err != nil {
			return err
		}
	}
	return e.reg.ArquivarMissao(m.ID)
}

// orqOcupado: por que o orquestrador de pé não pode ser fechado agora; "" = está parado.
func (n *Nucleo) orqOcupado(e *espaco, a RegAgente) string {
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	switch {
	case v.pendencia().desde != "":
		return "com uma pergunta aberta na tela"
	case v.conversa.ocupado:
		return "trabalhando"
	}
	return ""
}

// fecharOrquestrador marca o c-close (o app tira o painel), mata e só volta com o fim gravado. A cópia da conversa pode
// terminar logo depois, se quem vigia o processo registrar o fim primeiro.
func (n *Nucleo) fecharOrquestrador(e *espaco, a RegAgente) error {
	v := n.abertura(e, a.ID)
	if _, err := n.mudar(e, a.ID, v, func() (RegAgente, error) { return e.reg.PedirFechar(a.ID) }); err != nil {
		return err
	}
	n.matar(e, a, v)
	n.fim(e, a.ID, v, "saiu", nil)
	return nil
}

// mudarArquivo arquiva ou desarquiva a missão de nome (M2 ou o nome dela) e devolve o código e o estado novo.
func (n *Nucleo) mudarArquivo(e *espaco, nome string, arquivar bool) (codigo, estado string, err error) {
	nome = strings.Join(strings.Fields(nome), " ")
	ms, err := e.reg.Missoes()
	if err != nil {
		return "", "", err
	}
	var m RegMissao
	for _, x := range ms {
		if missaoAtende(x, nome) {
			m = x
		}
	}
	if m.ID == 0 {
		return "", "", fmt.Errorf("a missão %q não existe neste projeto", nome)
	}
	codigo, estado = m.Codigo(), "ativa"
	if arquivar {
		estado, err = estadoArquivada, n.arquivar(e, m)
	} else if m.Estado != estadoArquivada {
		err = recusado("a M%d não está arquivada", m.Num)
	} else {
		err = e.reg.DesarquivarMissao(m.ID)
	}
	if err != nil {
		return "", "", err
	}
	n.evento(e.Caminho, map[string]any{"ev": "missao", "acao": estado, "missao": m.Num})
	n.publicar(Evento{Tipo: "missao", WS: e.ID})
	return codigo, estado, nil
}

type respostaArquivar struct {
	Missao string `json:"missao"`
	Estado string `json:"estado"`
}

func (n *Nucleo) arquivarHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		WS       string `json:"ws"`
		Missao   string `json:"missao"`
		Arquivar *bool  `json:"arquivar"`
	}
	if !ler(w, r, &p) {
		return
	}
	if p.Arquivar == nil { // sem o campo, "false" desarquivaria sem ninguém pedir
		responder(w, nil, errors.New("diga arquivar: true ou false"))
		return
	}
	var v respostaArquivar
	e, err := n.espacoID(p.WS)
	if err == nil {
		v.Missao, v.Estado, err = n.mudarArquivo(e, p.Missao, *p.Arquivar)
	}
	responder(w, v, err)
}

// arquivarPelaLinha é o "nucleo arquivar" e o "nucleo desarquivar": pede ao servidor, subindo-o se preciso.
func arquivarPelaLinha(exe string, porta int, projeto, missao string, arquivar bool) (string, error) {
	if strings.TrimSpace(missao) == "" {
		return "", errors.New("diga a missão: -missao M2 (ou o nome dela)")
	}
	pasta, err := pastaProjeto(projeto)
	if err != nil {
		return "", err
	}
	if _, err := subir(exe, porta); err != nil {
		return "", err
	}
	var a arvore
	if err := api(porta, "GET", "/api/arvore?projeto="+url.QueryEscape(pasta), nil, &a); err != nil {
		return "", err
	}
	var r respostaArquivar
	if err := api(porta, "POST", "/api/missao/arquivar", map[string]any{"ws": a.WS, "missao": missao, "arquivar": arquivar}, &r); err != nil {
		return "", err
	}
	return r.Missao + " " + r.Estado, nil
}
