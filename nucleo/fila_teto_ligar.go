package main

// O teto do Claude na fila de ajudantes, funcionando: a leitura do uso, guardada para o servidor seguinte, e a pergunta ao Codex
// antes de mandar alguém para ele. A regra está em fila_teto.go. O ajudante só vira Codex ao sair da fila (retirar): enquanto
// espera, não há o que desfazer se a configuração, o Claude ou o Codex mudarem.

import (
	"cmp"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	// quanto vale a resposta do Codex: cada pergunta abre o programa dele. A abertura confere tudo de novo
	valeServe  = time.Minute
	valeRecusa = 5 * time.Minute
	// o número sobe a cada resposta de um Claude, e a leitura guardada só precisa ser recente
	guardarTetoCada = time.Minute
)

// tetoNaFila: o que a fila lembra do teto entre uma conferência e outra. O mu não segura outra trava.
type tetoNaFila struct {
	mu       sync.Mutex
	guardada leituraGuardada
	leu      bool // já procurou a do servidor anterior
	exames   map[pedidoExame]exameCodex
	andando  map[pedidoExame]bool
}

// pedidoExame: tudo de que a resposta do Codex depende.
type pedidoExame struct {
	e                               *espaco
	terminal, pasta, modelo, effort string
}

type exameCodex struct {
	em     time.Time
	porque string // por que não abre nele; "" = serve
}

func (n *Nucleo) arqTetoClaude() string { return filepath.Join(n.dados(n.Casa), "teto-claude.json") }

// tetoAgora: as 5 horas do Claude no teto, se alguma das duas opções faz algo com isso.
func (n *Nucleo) tetoAgora(c Config) tetoClaude {
	if !c.UsoLigado || !c.FilaLimite5h && !c.passaParaCodex() {
		return tetoClaude{}
	}
	u, agora, velho, f := n.uso.leitor.Ultima(usoClaude), n.horaLimite(), n.uso.leitor.intervalo()+usoFolga, &n.tetoFila
	f.mu.Lock()
	defer f.mu.Unlock()
	if u.SemLeitura == naoLida {
		if !f.leu {
			f.leu = true
			if err := lerJSON(n.arqTetoClaude(), &f.guardada); err != nil && !errors.Is(err, os.ErrNotExist) {
				n.evento(n.Casa, map[string]any{"ev": "fila", "acao": "teto", "erro": err.Error()})
			}
		}
		return tetoDaLeitura(f.guardada.leitura(agora, velho), c)
	}
	t := tetoDaLeitura(u, c)
	if g := f.guardada; t.cheio() && (!g.Volta.Equal(t.volta) || u.Quando.Sub(g.Quando) >= guardarTetoCada) {
		f.guardada = leituraGuardada{t.usado, t.volta, u.Quando}
		if err := gravarJSON(n.arqTetoClaude(), f.guardada); err != nil {
			n.evento(n.Casa, map[string]any{"ev": "fila", "acao": "teto", "erro": err.Error()})
		}
	}
	return t
}

// saidaNoTeto: para onde vai quem está na fila com o Claude no teto. troca: abre no Codex com isto.
func (n *Nucleo) saidaNoTeto(x naFila, k pesagem) (troca *NoTeto, espera bool) {
	var g escolhaGuardada
	if k.c.passaParaCodex() {
		if dir, err := x.e.dirAgente(x.a); err == nil {
			g, _ = lerEscolha(dir) // ilegível: fica sem a marca, e quem abre é que diz
		}
	}
	var r exameCodex
	examinado := false
	if g.NoTeto != nil {
		p := pedidoExame{x.e, x.a.Terminal, cmp.Or(g.Pasta, x.e.Caminho), g.NoTeto.Modelo, g.NoTeto.Effort}
		if r, examinado = n.exameDe(p); !examinado {
			n.examinarNoFundo(p)
		}
	}
	codex, espera := regraTeto(k.teto, k.c, g.NoTeto != nil, examinado, r.porque == "")
	if codex {
		troca = g.NoTeto
	}
	return troca, espera
}

// exameDe: a última resposta, enquanto vale.
func (n *Nucleo) exameDe(p pedidoExame) (exameCodex, bool) {
	agora := n.horaLimite()
	n.tetoFila.mu.Lock()
	defer n.tetoFila.mu.Unlock()
	r, tem := n.tetoFila.exames[p]
	vale := valeServe
	if r.porque != "" {
		vale = valeRecusa
	}
	return r, tem && agora.Sub(r.em) < vale
}

// examinarNoFundo: uma pergunta igual por vez, fora da travaFila; com a resposta, a fila é conferida de novo.
func (n *Nucleo) examinarNoFundo(p pedidoExame) {
	f := &n.tetoFila
	f.mu.Lock()
	ja := f.andando[p]
	f.andando[p] = true
	f.mu.Unlock()
	if ja {
		return
	}
	n.fundo(func() {
		n.examinarNoTeto(p)
		f.mu.Lock()
		delete(f.andando, p)
		f.mu.Unlock()
		n.conferirFila()
	})
}

// examinarNoTeto pergunta ao Codex, sem gastar mensagem, se este ajudante pode abrir nele, e se ele tem folga. Leva um segundo.
func (n *Nucleo) examinarNoTeto(p pedidoExame) (porque string) {
	_, err := n.moldeAberto(p.e.dir, usoCodex)
	var janelas []JanelaUso
	if err == nil {
		janelas, err = n.codexServe(p.e, p.terminal, p.pasta, p.modelo, p.effort)
	}
	recusa := recusaCodex{}
	switch {
	case errors.As(err, &recusa):
		porque = recusa.motivo
	case err != nil:
		porque = textoRecusa(err)
	default:
		porque = codexNoTeto(janelas, n.config(), n.horaLimite())
	}
	r := exameCodex{n.horaLimite(), porque}
	n.tetoFila.mu.Lock()
	defer n.tetoFila.mu.Unlock()
	n.tetoFila.exames[p] = r
	return porque
}
