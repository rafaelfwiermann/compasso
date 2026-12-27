package main

// As frentes e as perguntas na árvore que o app recebe (arvore.go).

import "strings"

type arvoreEtapa struct {
	Codigo   string `json:"codigo"`
	Nome     string `json:"nome"`
	Situacao string `json:"situacao"`
	Agente   int64  `json:"agente,omitempty"`
}

type arvoreFrente struct {
	Codigo string        `json:"codigo"`
	Nome   string        `json:"nome"`
	Parada bool          `json:"parada"`
	Estado string        `json:"estado"`
	Espera string        `json:"espera,omitempty"` // o que falta do dono: o anotado ou a pergunta aberta
	Etapas []arvoreEtapa `json:"etapas"`
}

type arvorePergunta struct {
	Codigo   string `json:"codigo"`
	Texto    string `json:"texto"`
	VenceEm  string `json:"vence_em,omitempty"`
	Por      string `json:"por"`
	SoDono   bool   `json:"so_dono"`             // vai sempre: é por ele que a tela sabe que os dois de baixo existem
	Resposta string `json:"resposta,omitempty"`  // o que valeu, na decidida pelo prazo
	NaoVista bool   `json:"nao_vista,omitempty"` // o prazo decidiu, e o dono ainda não falou com o orquestrador
	Tipo     string `json:"tipo,omitempty"`      // pausa, workflow ou time (POST /api/pergunta/ok); vazio = pergunta comum
	Frente   string `json:"frente,omitempty"`    // F3, na pausa: o mesmo workflow usado duas vezes repete o texto
}

// arvore: as frentes e, das perguntas, as abertas e as decididas pelo prazo (o app avisa estas).
func (q quadro) arvore() ([]arvoreFrente, []arvorePergunta) {
	fs, ps := []arvoreFrente{}, []arvorePergunta{}
	frenteDa := map[int64]string{} // etapa -> F<n>
	for _, f := range q.Frentes {
		af := arvoreFrente{Codigo: f.Codigo(), Nome: f.Nome, Parada: f.Parada,
			Estado: estadoFrente(f, q.Perguntas), Espera: f.falta(q.Perguntas), Etapas: []arvoreEtapa{}}
		for _, et := range f.Etapas {
			frenteDa[et.ID] = f.Codigo()
			s, t := situacaoEtapa(et, q.Perguntas)
			af.Etapas = append(af.Etapas, arvoreEtapa{et.Codigo(), et.Nome, s, q.agente(t).ID})
		}
		fs = append(fs, af)
	}
	for _, p := range q.Perguntas {
		if p.Aberta() || p.Por == "prazo" {
			ap := arvorePergunta{Codigo: p.Codigo(), Texto: p.Texto, Por: p.Por, SoDono: p.SoDono, NaoVista: p.NaoVista()}
			if p.Aberta() {
				ap.VenceEm = p.VenceEm
			} else {
				ap.Resposta = p.Resposta
			}
			if p.Tipo != "pergunta" {
				ap.Tipo = p.Tipo
			}
			if strings.HasPrefix(p.Alvo, alvoTime) {
				ap.Tipo = "time"
			}
			if p.Tipo == "pausa" {
				ap.Frente = frenteDa[p.EtapaID]
			}
			ps = append(ps, ap)
		}
	}
	return fs, ps
}
