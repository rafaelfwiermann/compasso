package main

// O teto do Claude na fila de ajudantes, funcionando: a leitura do uso, guardada para o servidor seguinte, e a pergunta ao Codex
// antes de abrir alguém nele. As regras estão em fila_teto.go e fila_cabe.go. O ajudante só vira Codex ao sair da fila (retirar): enquanto
// espera, não há o que desfazer se a configuração, o Claude ou o Codex mudarem.

import (
	"cmp"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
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

// tetoNaFila: o que a fila lembra do teto entre uma conferência e outra, por conta. O mu não segura outra trava.
type tetoNaFila struct {
	mu       sync.Mutex
	guardada map[string]leituraGuardada
	leu      map[string]bool // já procurou a do servidor anterior
	exames   map[pedidoExame]exameCodex
	andando  map[pedidoExame]bool
	codex    map[string][]JanelaUso // os limites, na última resposta do Codex
	aoAbrir  map[string]JanelaUso   // por ajudante no Codex: as 5 horas dele quando abriu
}

// pedidoExame: tudo de que a resposta do Codex depende.
type pedidoExame struct {
	e                                      *espaco
	terminal, conta, pasta, modelo, effort string
}

type exameCodex struct {
	em     time.Time
	porque string // por que não abre nele; "" = serve. O limite não entra: a conta dele muda a cada resposta
}

// arqTetoClaude: teto-claude.json, o da conta do programa, ou teto-claude-2-7f3a.json.
func (n *Nucleo) arqTetoClaude(conta string) string {
	return filepath.Join(n.dados(n.Casa), "teto-"+conta+".json")
}

// tetoAgora: esta conta do Claude no teto, se alguma das duas opções faz algo com isso.
func (n *Nucleo) tetoAgora(c Config, conta string) tetoClaude {
	c = c.naConta(conta)
	if !c.UsoLigado || !c.FilaLimite5h && !c.passaParaCodex() {
		return tetoClaude{}
	}
	u, agora, velho, f := n.uso.leitor.Ultima(conta), n.horaLimite(), n.uso.leitor.intervalo()+usoFolga, &n.tetoFila
	f.mu.Lock()
	defer f.mu.Unlock()
	if u.SemLeitura == naoLida {
		if !f.leu[conta] {
			f.leu[conta] = true
			var g leituraGuardada
			err := lerJSON(n.arqTetoClaude(conta), &g)
			f.guardada[conta] = g
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				n.evento(n.Casa, map[string]any{"ev": "fila", "acao": "teto", "erro": err.Error()})
			}
		}
		return tetoDaLeitura(f.guardada[conta].leitura(agora, velho), c)
	}
	t := tetoDaLeitura(u, c)
	if g := f.guardada[conta]; t.cheio() && !t.semana && (!g.Volta.Equal(t.volta) || u.Quando.Sub(g.Quando) >= guardarTetoCada) {
		f.guardada[conta] = leituraGuardada{t.usado, t.volta, u.Quando}
		if err := gravarJSON(n.arqTetoClaude(conta), f.guardada[conta]); err != nil {
			n.evento(n.Casa, map[string]any{"ev": "fila", "acao": "teto", "erro": err.Error()})
		}
	}
	return t
}

// destino: o que a conferência decidiu de um da fila, sem olhar o computador.
type destino struct {
	motivo string  // por que espera; "" = pode abrir
	troca  *NoTeto // abre no Codex com isto, em vez do Claude
	conta  string  // a do Codex, de quem abre nele
	frase  string  // por que espera; de quem abre no Codex, ou não pôde ir para ele, o recibo
	volta  time.Time
	// o que os abertos no Codex ainda deviam quando se fez a conta dele, para o log
	prometido float64
}

// noTeto: para onde vai quem é do Claude, com a conta dele no teto. k é a pesagem para ele (para).
func (n *Nucleo) noTeto(x naFila, k pesagem) destino {
	var g escolhaGuardada
	if k.c.passaParaCodex() {
		if dir, err := x.e.dirAgente(x.a); err == nil {
			g, _ = lerEscolha(dir) // ilegível: fica sem a marca, e quem abre é que diz
		}
	}
	// como está escrita, sem trocar a estragada pela do programa: quem a recusa é o exame
	marcado, v, conta := g.NoTeto != nil, vagaCodex{}, cmp.Or(g.ContaCodex, usoCodex)
	if marcado {
		k = n.comCodex(k, conta)
		v = n.vagaNoCodex(pedidoExame{x.e, x.a.Terminal, conta, cmp.Or(g.Pasta, x.e.Caminho), g.NoTeto.Modelo, g.NoTeto.Effort}, usoCodex, k)
	}
	switch codex, espera := regraTeto(k.teto, k.c, marcado, v.sabe, v.porque == ""); {
	case codex:
		return destino{troca: g.NoTeto, conta: conta, frase: strings.TrimSuffix(fmt.Sprintf(foiParaCodex, k.teto.recibo())+". "+v.recibo, ". "), prometido: k.prometido}
	case espera:
		d := destino{motivo: motivoTeto, volta: k.teto.volta, frase: k.teto.frase(n.horaLimite())}
		if marcado && v.porque != "" {
			d.frase += fmt.Sprintf(naoFoiParaCodex, v.porque)
		}
		return d
	case marcado:
		return destino{frase: fmt.Sprintf(ficouNoClaude, k.teto.recibo(), v.porque)}
	}
	return destino{}
}

// doCodex: quem já é do Codex abre se ele pode e se a task cabe; senão, espera.
func (n *Nucleo) doCodex(x naFila, k pesagem) destino {
	pasta := x.e.Caminho
	if dir, err := x.e.dirAgente(x.a); err == nil {
		g, _ := lerEscolha(dir) // idem
		pasta = cmp.Or(g.Pasta, pasta)
	}
	conta := cmp.Or(x.a.Conta, usoCodex) // como está escrita: quem recusa a estragada é o exame
	v := n.vagaNoCodex(pedidoExame{x.e, x.a.Terminal, conta, pasta, x.a.Modelo, x.a.Effort}, x.a.CLI, k)
	switch {
	case v.sabe && v.porque == "":
		return destino{conta: conta, frase: v.recibo, prometido: k.prometido}
	case v.limite:
		return destino{motivo: motivoLimiteCodex, volta: v.volta, frase: fmt.Sprintf(naoCabeNoCodex, v.porque)}
	case v.sabe:
		return destino{motivo: motivoCodex, frase: "o Codex não pode abrir agora: " + v.porque}
	}
	return destino{motivo: motivoCodex, frase: "perguntando ao Codex se ele pode abrir"}
}

// vagaCodex: se este ajudante pode abrir no Codex agora.
type vagaCodex struct {
	sabe   bool   // já se tem a resposta dele
	porque string // por que não; "" = pode, se sabe
	limite bool   // é o limite que não deixa
	volta  time.Time
	recibo string // de quem pode: a conta
}

// vagaNoCodex junta a resposta guardada do Codex com a conta de agora: com a mesma resposta, três abririam vendo o mesmo número.
func (n *Nucleo) vagaNoCodex(p pedidoExame, cli string, k pesagem) (v vagaCodex) {
	if _, err := n.moldeAberto(p.e.dir, cli); err != nil { // conferido na hora: o dono pode ter acabado de ligar ou desligar
		return vagaCodex{sabe: true, porque: textoRecusa(err)}
	}
	if !k.c.UsoLigado { // sem a leitura dos limites, nada espera por eles, e quem confere o resto é a abertura
		return vagaCodex{sabe: true}
	}
	r, tem := n.exameDe(p)
	if !tem {
		n.examinarNoFundo(p)
		return v
	}
	agora, gasto := n.horaLimite(), gastoCodex(p.effort)
	v.sabe, v.porque = true, r.porque
	if v.porque == "" {
		v.porque, v.volta = cabeNoCodex(k.codex, gasto, k.prometido, k.c, agora)
		v.limite = v.porque != ""
	}
	idade := agora.Sub(r.em).Abs()
	if v.porque != "" {
		if idade >= valeRecusa {
			n.examinarNoFundo(p)
		}
		return v
	}
	// com o computador apertado ninguém abre agora, e perguntar a cada minuto abriria o programa à toa
	if abre, _ := regraFila(k.m, k.c, k.recentes, k.trabalhando, 0); abre && idade >= valeServe {
		n.examinarNoFundo(p)
		return vagaCodex{}
	}
	v.recibo = coubeNoCodex(k.codex, gasto, k.prometido, k.c, agora)
	return v
}

// janelasDoCodex: os limites da conta, os da última resposta dele com o número vivo por cima.
func (n *Nucleo) janelasDoCodex(conta string) []JanelaUso {
	vivas := n.uso.leitor.Ultima(conta).Janelas
	n.tetoFila.mu.Lock()
	defer n.tetoFila.mu.Unlock()
	return maisNovas(n.tetoFila.codex[conta], vivas)
}

// abertoNoCodex: o que a conta sabe de um ajudante aberto nele. De quem abriu com outro servidor não se sabe em quanto estavam as
// 5 horas: conta o gasto inteiro, e passa a descontar daqui em diante.
func (n *Nucleo) abertoNoCodex(e *espaco, a RegAgente, js []JanelaUso) abertoNoCodex {
	f, chave := &n.tetoFila, e.chave(a.ID)
	f.mu.Lock()
	defer f.mu.Unlock()
	ao, sabe := f.aoAbrir[chave]
	if h5, tem := (UsoIA{Janelas: js}).daConta(janela5h); !sabe && tem {
		ao, f.aoAbrir[chave] = h5, h5
	}
	return abertoNoCodex{gastoCodex(a.Effort), ao}
}

// anotarSaida, com a travaFila na mão, logo que alguém sai da fila para abrir: guarda no escolha.json por que abriu ali, porque os
// números mudam, e em quanto estavam as 5 horas do Codex. Não impede de abrir: o erro vai para o log.
func (n *Nucleo) anotarSaida(e *espaco, a RegAgente, porque string) {
	if codex, err := e.emCodex(a); err == nil && codex {
		n.abertoNoCodex(e, a, n.janelasDoCodex(contaDo(usoCodex, a)))
	}
	if porque == "" {
		return
	}
	dir, err := e.dirAgente(a)
	if err == nil {
		var g escolhaGuardada
		if g, err = lerEscolha(dir); err == nil {
			g.Abriu = porque
			err = gravarJSON(arqEscolha(dir), g)
		}
	}
	if err != nil {
		n.eventoAgente(e, a, "recibo", err)
	}
}

// exameDe: a última resposta, por mais velha que seja.
func (n *Nucleo) exameDe(p pedidoExame) (exameCodex, bool) {
	n.tetoFila.mu.Lock()
	defer n.tetoFila.mu.Unlock()
	r, tem := n.tetoFila.exames[p]
	return r, tem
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
		_ = n.examinar(p) // a recusa fica guardada
		f.mu.Lock()
		delete(f.andando, p)
		f.mu.Unlock()
		n.conferirFila()
	})
}

// examinar pergunta ao Codex, sem gastar mensagem, se este ajudante pode abrir nele, e guarda a resposta e os limites da conta.
// Leva um segundo. O erro é a recusa.
func (n *Nucleo) examinar(p pedidoExame) error {
	janelas, err := n.codexServe(p.e, p.terminal, p.conta, p.pasta, p.modelo, p.effort)
	r := exameCodex{em: n.horaLimite()}
	if recusa := (recusaCodex{}); errors.As(err, &recusa) {
		r.porque = recusa.motivo
	} else if err != nil {
		r.porque = strings.TrimSuffix(textoRecusa(err), ".") // vai no meio de uma frase
	}
	f := &n.tetoFila
	f.mu.Lock()
	defer f.mu.Unlock()
	f.exames[p] = r
	if err == nil {
		f.codex[p.conta] = janelas
	}
	return err
}
