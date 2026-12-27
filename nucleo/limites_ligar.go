package main

// Quando o servidor lê sozinho quanto já se usou do limite em cada IA, e como o app fica sabendo: a hora de cada leitura,
// uma por vez, o /api/uso e o evento "uso". Quem lê é o leitor (limites.go). O teto daqui só vai para a tela.
// A leitura do Claude também diz se o limite voltou para quem parou (limite_volta.go).

import (
	"net/http"
	"sync/atomic"
	"time"
)

const (
	usoSemAgente = 15 * time.Minute // sem agente vivo o número quase não muda; vale o intervalo do dono, se for maior
	usoEsperaApp = 5 * time.Second  // depois que o app chega, para não competir com a abertura dele
	eventoUso    = "uso"
)

type usoLigado struct {
	leitor    *LeitorLimites
	acordar   chan struct{} // vê já se há o que ler
	lendo     atomic.Bool
	appDesde  time.Time // com a n.trava: quando chegou o primeiro app dos que estão ligados
	acordando bool      // com a n.trava: a rodada da volta do limite está andando (limite_volta.go)
	codex     codexAbertos
}

func (n *Nucleo) novoUso() usoLigado {
	l := NovoLeitorLimites()
	l.permitida = func() bool { return n.ctx.Err() == nil && n.config().UsoLigado }
	l.intervalo = func() time.Duration {
		cada := time.Duration(n.config().UsoACadaMin) * time.Minute
		n.trava.Lock()
		defer n.trava.Unlock()
		if len(n.processos) == 0 {
			return max(cada, usoSemAgente)
		}
		return cada
	}
	l.espacar = func() bool { // acordando quem parou, cada leitura conta
		n.trava.Lock()
		defer n.trava.Unlock()
		return !n.uso.acordando
	}
	return usoLigado{leitor: l, acordar: make(chan struct{}, 1)}
}

// comecarUso segue até o Soltar; quem espera a leitura em andamento é o leitor.Parar.
func (n *Nucleo) comecarUso() {
	go func() { // à parte: uma leitura demorada não pode parecer o computador dormindo
		t := time.NewTicker(n.OlhaUso)
		defer t.Stop()
		for {
			select {
			case <-n.ctx.Done():
				return
			case <-t.C:
				n.uso.leitor.Tique()
			}
		}
	}()
	go func() {
		n.limparVivos()
		t := time.NewTicker(n.OlhaUso)
		defer t.Stop()
		for {
			select {
			case <-n.ctx.Done():
				return
			case <-t.C:
			case <-n.uso.acordar:
			}
			n.rodadaUso()
		}
	}()
}

// rodadaUso lê, uma por vez, as IAs que venceram, e avisa o app quando cada leitura começa e termina.
func (n *Nucleo) rodadaUso() {
	for prova := false; ; {
		fila := n.filaUso()
		if antes := n.uso.lendo.Swap(len(fila) > 0); antes || len(fila) > 0 {
			n.publicar(Evento{Tipo: eventoUso})
		}
		if len(fila) == 0 {
			if prova { // só no fim: com a rodada da volta andando, a leitura que falta não esperaria o intervalo dela
				n.conferirVolta()
			}
			return
		}
		n.uso.leitor.Ler(fila[0])
		prova = prova || fila[0] == usoClaude || fila[0] == usoCodex
	}
}

// filaUso: o que ler agora. Sem app ligado, nada: ninguém veria o número.
func (n *Nucleo) filaUso() []string {
	n.trava.Lock()
	app, desde := n.vendoApp > 0, n.uso.appDesde
	n.trava.Unlock()
	if !app || !n.uso.leitor.permitida() {
		return nil
	}
	return n.uso.leitor.vencidas(n.uso.leitor.agora().Before(desde.Add(usoEsperaApp)))
}

func (n *Nucleo) acordarUso() {
	select {
	case n.uso.acordar <- struct{}{}:
	default: // já há um aviso por atender
	}
}

// mudouUso: uma configuração uso_* foi gravada.
func (n *Nucleo) mudouUso(ligado bool) {
	if !ligado {
		n.uso.leitor.Interromper()
	}
	n.uso.codex.mu.Lock()
	n.acertarVigia(ligado)
	n.uso.codex.mu.Unlock()
	n.publicar(Evento{Tipo: eventoUso})
	n.acordarUso()
}

// pedirUso: ler esta IA já, se há quem leia.
func (n *Nucleo) pedirUso(ia string) {
	if n.semApp() == nil && n.uso.leitor.permitida() && n.uso.leitor.Pedir(ia) {
		n.acordarUso()
	}
}

type respostaUso struct {
	Ligado bool `json:"ligado"`
	Lendo  bool `json:"lendo"`
	// os do Claude, para a tela antiga, que não olha o de cada IA
	Teto5h     int         `json:"teto5h"`
	TetoSemana int         `json:"tetoSemana"`
	IAs        []usoNaTela `json:"ias"`
}

type usoNaTela struct {
	UsoIA
	Teto5h     int `json:"teto5h"`
	TetoSemana int `json:"tetoSemana"`
}

// usoHTTP: GET /api/uso. Só o que já se sabe: não roda programa nem espera leitura.
func (n *Nucleo) usoHTTP(w http.ResponseWriter, _ *http.Request) {
	c := n.config()
	r := respostaUso{Ligado: c.UsoLigado, Lendo: c.UsoLigado && n.uso.lendo.Load(), Teto5h: c.UsoTeto5hPct, TetoSemana: c.UsoTetoSemanaPct}
	for _, ia := range c.IasOrdem {
		r.IAs = append(r.IAs, usoNaTela{n.uso.leitor.Ultima(ia), c.ia(ia).teto5h, c.ia(ia).tetoSemana})
	}
	responder(w, r, nil)
}

// lerUsoHTTP: POST /api/uso/ler, o botão de atualizar. Responde na hora, com lendo ligado se algo vai ser lido.
func (n *Nucleo) lerUsoHTTP(w http.ResponseWriter, r *http.Request) {
	if n.semApp() == nil && n.uso.leitor.permitida() {
		pediu := false
		for _, ia := range iasConhecidas {
			pediu = n.uso.leitor.Pedir(ia) || pediu
		}
		if pediu {
			n.uso.lendo.Store(true)
			n.acordarUso()
		}
	}
	n.usoHTTP(w, r)
}
