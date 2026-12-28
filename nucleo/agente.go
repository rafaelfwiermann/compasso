package main

// Um agente do abrir ao fim: o processo e o job dele, a abertura em curso, o olá, a falha, o fim e a morte.

import (
	"errors"
	"fmt"
	"sync"
	"syscall"
	"time"
)

// processo: o handle da âncora e o job do agente (agente_job.go).
type processo struct {
	h   *procHandle
	mu  sync.Mutex
	job syscall.Handle
}

func (p *processo) soltar() {
	p.h.Fechar()
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.job != 0 {
		syscall.CloseHandle(p.job)
		p.job = 0
	}
}

// terminarJob mata o que está no job do agente. false = não matou: ele está sem job, ou o Windows recusou.
func (p *processo) terminarJob() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.job == 0 {
		return false
	}
	ok, _, _ := pTerminarJob.Call(uintptr(p.job), 1)
	return ok != 0
}

func (p *processo) porNoJob() (err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.job, err = jobAgente(p.h.pid, p.h.inicio)
	return err
}

// guardar: false = o agente já tem processo (olá repetido).
func (n *Nucleo) guardar(k string, p *processo) bool {
	n.trava.Lock()
	defer n.trava.Unlock()
	if n.parado || n.processos[k] != nil {
		return false
	}
	n.processos[k] = p
	return true
}

func (n *Nucleo) tirar(k string) *processo {
	n.trava.Lock()
	defer n.trava.Unlock()
	p := n.processos[k]
	delete(n.processos, k)
	return p
}

// aberturaAgente: uma vez que o agente foi aberto. Reabrir usa a mesma linha do registro; o que sobrou da abertura
// anterior (o prazo do olá, o fim do processo) só vale enquanto a abertura dele for a atual.
type aberturaAgente struct {
	chave string    // na conta de vivos
	em    time.Time // zero = de antes deste servidor
	// com e.transicao na mão: o dono pediu pela tela o fim desta abertura. Só em memória: se o servidor reiniciar antes
	// do fim do processo, o aviso sai sem dizer que foi ele.
	dono bool
	// com a trava na mão: marca vai na URL dos hooks desta abertura ("" = não tem hooks); pronto = algum deles já chegou
	marca    string
	pronto   bool
	sessao   string // o session_id do último hook, já conferido no registro (sessaoPerdida)
	dialogos dialogosAbertos
	conf     conferencia
	par      parada
	conversa turnoConversa
	guarda   sync.Mutex // um por vez grava os diálogos (guardados.go) ou a chave (chave.go); antes da trava
	lim      limiteAgente
	recusas  int              // permissões recusadas neste turno (permissao.go)
	chamada  *pedidoContinuar // o c-continue que ele ainda não atendeu
	ouvindo  bool             // orquestrador: o dono falou no turno em curso (pergunta.go)
	acesso   acesso           // com a trava na mão: a chave dele (chave.go); vazio = ninguém passa por ele
	vez      int              // com a guarda na mão: a maior tentativa de olá que recebeu chave
	// de_novo.go: firme = se cair, não se abre de novo sozinho (já chamou uma ferramenta, o dono digitou, o compasso o matou
	// ou esta já é a segunda vez); caido = o pid que caiu e fez nascer esta abertura
	firme bool
	caido int
	fins  int // com a trava na mão: quantas vezes o banco recusou o fim (tentarFim)
	// pausar.go, com a trava na mão
	avisado  time.Time // quando o aguardar levou um aviso que ainda não virou turno
	comeca   bool      // foi aberto com uma pergunta inicial: até o turno dela começar, só parece parado
	pausada  bool      // o processo já foi morto pela pausa: nenhum aviso vai mais para ele
	seguindo bool      // foi o c-continue que o tirou da pausa: se ele não voltar, o orquestrador fica sabendo
	// Codex, com a trava na mão: guardado = o hook que nega o commit já rodou nesta abertura; semGuarda = já se contou ao
	// orquestrador que ele não rodou (ajudante_codex.go)
	guardado, semGuarda bool
}

// Quem ainda abre tem chave própria: o prazo que vence junto com o olá não desconta o agente vivo.
func (v *aberturaAgente) abrindo() string { return v.chave + "|abrindo" }

// abertura devolve a atual do agente.
func (n *Nucleo) abertura(e *espaco, id int64) *aberturaAgente {
	n.trava.Lock()
	defer n.trava.Unlock()
	if v := n.aberturas[e.chave(id)]; v != nil {
		return v
	}
	return n.novaAbertura(e, id, time.Time{})
}

// novaAbertura: com a trava na mão.
func (n *Nucleo) novaAbertura(e *espaco, id int64, em time.Time) *aberturaAgente {
	n.nAberturas++
	v := &aberturaAgente{chave: fmt.Sprintf("%s|%d", e.chave(id), n.nAberturas), em: em}
	n.aberturas[e.chave(id)] = v
	return v
}

// matar derruba a árvore do agente; o registro muda quando o fim do processo chegar.
func (n *Nucleo) matar(e *espaco, a RegAgente, v *aberturaAgente) {
	n.trava.Lock()
	v.firme = true
	p := n.processos[e.chave(a.ID)]
	if n.aberturas[e.chave(a.ID)] != v { // morreu sozinho e já foi reaberto
		p = nil
	}
	n.trava.Unlock()
	if p == nil && a.sumiu() { // acabou, e o fim não foi gravado
		n.fim(e, a.ID, v, "sumiu", nil)
		return
	}
	if p == nil { // o olá ainda está guardando o handle: ele vê o fechar_em e volta aqui
		return
	}
	p.terminarJob()
	if err := p.h.Matar(); err != nil {
		n.eventoAgente(e, a, "matar", err)
	}
}

func (n *Nucleo) eventoAgente(e *espaco, a RegAgente, acao string, err error) {
	ev := map[string]any{"ev": "agente", "acao": acao, "agente": a.SessaoNome, "estado": a.Estado, "pid": a.PID}
	if a.MotivoFim != "" {
		ev["motivo"] = a.MotivoFim
	}
	if a.CodigoSaida != nil {
		ev["codigo"] = *a.CodigoSaida
	}
	if t, e := e.reg.Task(a.TaskID); e == nil {
		ev["task"] = t.Codigo
	}
	if err != nil {
		ev["erro"] = err.Error()
	}
	n.evento(e.Caminho, ev)
}

// abrirAgente põe um agente em "abrindo" (f: criar ou reabrir no registro) e começa a abertura dele.
func (n *Nucleo) abrirAgente(e *espaco, f func() (RegAgente, error)) (RegAgente, *aberturaAgente, error) {
	e.transicao.Lock()
	defer e.transicao.Unlock()
	if err := n.segurar(e); err != nil {
		return RegAgente{}, nil, err
	}
	a, err := f()
	if err != nil {
		return a, nil, err
	}
	return a, n.nasceu(e, a, time.Now()), nil
}

// nasceu conta o agente "abrindo" e arma o prazo do olá.
func (n *Nucleo) nasceu(e *espaco, a RegAgente, em time.Time) *aberturaAgente {
	n.trava.Lock()
	// segundos inteiros: o relógio do Go e o da criação do processo diferem em milissegundos
	v := n.novaAbertura(e, a.ID, em.Truncate(time.Second))
	n.trava.Unlock()
	n.vida.Entrar(v.abrindo())
	n.eventoAgente(e, a, "abrindo", nil)
	n.Depois(n.Prazo, func() { n.fundo(func() { n.falhou(e, a.ID, v, "prazo") }) })
	return v
}

// mudar roda f se v ainda é a abertura atual do agente; senão é uma transição recusada.
func (n *Nucleo) mudar(e *espaco, id int64, v *aberturaAgente, f func() (RegAgente, error)) (RegAgente, error) {
	e.transicao.Lock()
	defer e.transicao.Unlock()
	if n.abertura(e, id) != v {
		return RegAgente{}, fmt.Errorf("o agente %d já foi reaberto: %w", id, ErrRegTransicao)
	}
	return f()
}

// falhou: "prazo", "nao_abriu", semComando ou semPasta. Depois do olá, ou de outra abertura, não faz nada.
func (n *Nucleo) falhou(e *espaco, id int64, v *aberturaAgente, motivo string) {
	_, err := n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Falhou(id, motivo)
		if err == nil {
			n.acabouDeAbrir(e, a, v)
		}
		return a, err
	})
	if err != nil && !errors.Is(err, ErrRegTransicao) {
		n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "falhou", "id": id, "erro": err.Error()})
		n.vida.Sair(v.abrindo())
		n.tentarFim(v, func() { n.falhou(e, id, v, motivo) })
	}
}

// acabouDeAbrir: o agente passou de "abrindo" para "falhou". Dentro do mudar: o app conta com o evento do fim de uma
// abertura chegar antes do "abrir" da seguinte.
func (n *Nucleo) acabouDeAbrir(e *espaco, a RegAgente, v *aberturaAgente) {
	n.eventoAgente(e, a, "falhou", nil)
	n.publicar(Evento{Tipo: "falhou", WS: e.ID, Agente: a.ID})
	n.naoVoltou(e, a, v)
	n.avisar(e, a.MissaoID)
	n.vida.Sair(v.abrindo())
}

// fim registra o fim do processo, avisa e só então copia as transcrições. motivo: "saiu", "sumiu" ou "app".
func (n *Nucleo) fim(e *espaco, id int64, v *aberturaAgente, motivo string, codigo *int) {
	defer n.vida.Sair(v.chave)
	defer n.vida.Sair(v.abrindo()) // o "app" encerra também quem ainda abria
	avisarMemoria := n.fimNaMemoria(e, id, "")
	deNovo := false
	a, err := n.mudar(e, id, v, func() (RegAgente, error) {
		n.largar(e, id) // a âncora morreu: o claude e os netos vão junto
		if motivo == "saiu" && codigo != nil {
			a, err := e.reg.Agente(id)
			if err == nil {
				a, deNovo, err = n.tentarDeNovo(e, a, v, a.PID, *codigo)
			}
			if deNovo {
				return a, nil
			} else if err != nil { // vale como fim
				n.eventoAgente(e, a, "caiu_ao_abrir", err)
			}
		}
		if v.dono {
			motivo = "dono"
		}
		a, err := e.reg.Encerrar(id, motivo, codigo)
		if err == nil {
			n.eventoAgente(e, a, "encerrado", nil)
			n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: id})
			n.naoVoltou(e, a, v)
		}
		return a, err
	})
	if err != nil {
		if !errors.Is(err, ErrRegTransicao) {
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "encerrado", "id": id, "erro": err.Error()})
			n.tentarFim(v, func() { n.fim(e, id, v, motivo, codigo) })
		}
		return
	}
	if deNovo {
		return
	}
	n.avisar(e, a.MissaoID)
	if motivo == "app" { // o servidor vai junto com o app: espera, mas pouco, e ao mesmo tempo que a cópia
		var aviso sync.WaitGroup
		aviso.Go(func() { avisarMemoria(prazoFimMemoriaApp) })
		defer aviso.Wait()
	} else {
		n.fundo(func() { avisarMemoria(prazoFimMemoria) })
	}
	n.copiar(e, a)
}

// esperasFim: o banco pode estar preso por outro programa ou o disco, cheio. Depois da última, o c-status conta (semSessao), e
// o c-close, ou o servidor ao subir, grava o fim.
var esperasFim = []time.Duration{10 * time.Second, time.Minute, 5 * time.Minute}

// tentarFim marca outra tentativa de gravar o fim, ou a falha ao abrir, que o banco recusou: sem ele, a task fica presa num
// ajudante que já morreu ou que nunca abriu.
func (n *Nucleo) tentarFim(v *aberturaAgente, gravar func()) {
	n.trava.Lock()
	vez := v.fins
	v.fins++
	n.trava.Unlock()
	if vez < len(esperasFim) {
		n.Depois(esperasFim[vez], func() { n.fundo(gravar) })
	}
}

// sumiu: o registro diz vivo, e o processo já não existe.
func (a RegAgente) sumiu() bool {
	return a.Estado == estadoVivo && a.PID != 0 && inicioProc(a.PID) != uint64(a.InicioProc)
}

// temProcesso: o processo dele existe agora, diga o registro o que disser.
func (a RegAgente) temProcesso() bool {
	return a.PID != 0 && inicioProc(a.PID) == uint64(a.InicioProc)
}

var errDuplicado = errors.New("o lugar deste agente já foi ocupado, ou ele foi fechado: o processo será morto")

// ola: o agente está vivo no processo pid. O handle é aberto e conferido antes de o registro mudar.
func (n *Nucleo) ola(e *espaco, id int64, pid int) (RegAgente, error) {
	a, err := e.reg.Agente(id)
	if err != nil {
		return a, err
	}
	v := n.abertura(e, id)
	desde := v.em
	if desde.IsZero() {
		if desde, err = time.Parse(time.RFC3339, a.CriadoEm); err != nil {
			return a, err
		}
	}
	vale, decidido := false, make(chan struct{}) // o fim pode chegar antes de o registro saber do olá
	defer func() { close(decidido) }()
	h, err := procAdotar(pid, 0, desde, func(codigo int) {
		if <-decidido; vale {
			n.fundo(func() { n.fim(e, id, v, "saiu", &codigo) })
		}
	})
	if err != nil {
		return a, err
	}
	p := &processo{h: h}
	a, err = n.mudar(e, id, v, func() (RegAgente, error) {
		a, err := e.reg.Ola(id, pid, int64(h.Inicio()))
		if err == nil && a.Estado == estadoVivo && n.guardar(e.chave(id), p) {
			vale = true
			n.vida.Entrar(v.chave)
		}
		return a, err
	})
	if err != nil {
		h.Fechar()
		return a, err
	}
	if a.Estado != estadoVivo {
		n.eventoAgente(e, a, "duplicado", h.Matar())
		n.vida.Sair(v.abrindo())
		return a, errDuplicado
	}
	if !vale {
		h.Fechar()
		return a, nil
	}
	n.vida.Sair(v.abrindo())
	n.eventoAgente(e, a, "vivo", p.porNoJob()) // antes de responder: o run.ps1 só abre a CLI depois, e ela já nasce no job
	n.publicar(Evento{Tipo: "vivo", WS: e.ID, Agente: id})
	n.vigiarInicio(e, a, v)
	n.avisar(e, a.MissaoID) // olá atrasado gera "abriu_atrasado"
	if x, err := e.reg.Agente(id); err == nil && x.FecharEm != "" {
		n.fundo(func() { n.matar(e, a, v) }) // o c-close passou entre o registro e o guardar
	}
	return a, nil
}
