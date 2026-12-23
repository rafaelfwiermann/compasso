package main

// Um agente do abrir ao fim: o processo e o job dele, a abertura em curso, o olá, a falha, o fim e a morte.

import (
	"errors"
	"fmt"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

// processo: o handle da âncora e, no ajudante, um job só dele.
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

var pTerminarJob = kernel32.NewProc("TerminateJobObject")

// terminarJob mata o que está no job do ajudante; sem job não faz nada.
func (p *processo) terminarJob() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.job != 0 {
		pTerminarJob.Call(uintptr(p.job), 1)
	}
}

// jobAgente põe a âncora do ajudante num job próprio, para o c-close pegar também o neto cujo pai já saiu (o Matar anda
// pelo pid do pai e não o acha). Não usa o Job do job.go porque os limites são outros:
//   - sem KILL_ON_JOB_CLOSE: o servidor que cai ou recarrega não pode levar os agentes junto;
//   - com BREAKAWAY_OK: o "nucleo subir" chamado de dentro de um ajudante tira o servidor do job, e o c-close não o mata.
//
// shortcut: o job não tem nome, então o servidor seguinte não o reabre, e depois de um reinício vale só o Matar. Se fizer
// falta, dar nome ao job e duplicar o handle para dentro da âncora.
func jobAgente(pid int) (syscall.Handle, error) {
	r, _, err := pCriarJob.Call(0, 0)
	if r == 0 {
		return 0, fmt.Errorf("CreateJobObject: %w", err)
	}
	j := syscall.Handle(r)
	info := limitesJob{Flags: 0x800} // JOB_OBJECT_LIMIT_BREAKAWAY_OK
	const classe = 9                 // JobObjectExtendedLimitInformation
	if ok, _, err := pLimitarJob.Call(r, classe, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info)); ok == 0 {
		syscall.CloseHandle(j)
		return 0, fmt.Errorf("SetInformationJobObject: %w", err)
	}
	if err := (&Job{j}).Por(pid); err != nil {
		syscall.CloseHandle(j)
		return 0, err
	}
	return j, nil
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
	dialogos dialogosAbertos
	conf     conferencia
	par      parada
	conversa turnoConversa
	guarda   sync.Mutex // um por vez grava os diálogos (guardados.go) ou a chave (chave.go); antes da trava
	lim      limiteAgente
	recusas  int              // permissões recusadas neste turno (permissao.go)
	chamada  *pedidoContinuar // o c-continue que ele ainda não atendeu
	acesso   acesso           // com a trava na mão: a chave dele (chave.go); vazio = ninguém passa por ele
	vez      int              // com a guarda na mão: a maior tentativa de olá que recebeu chave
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
	p := n.processos[e.chave(a.ID)]
	if n.aberturas[e.chave(a.ID)] != v { // morreu sozinho e já foi reaberto
		p = nil
	}
	n.trava.Unlock()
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

// falhou: "prazo" ou "nao_abriu". Depois do olá, ou de outra abertura, não faz nada.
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
	}
}

// acabouDeAbrir: o agente passou de "abrindo" para "falhou". Dentro do mudar: o app conta com o evento do fim de uma
// abertura chegar antes do "abrir" da seguinte.
func (n *Nucleo) acabouDeAbrir(e *espaco, a RegAgente, v *aberturaAgente) {
	n.eventoAgente(e, a, "falhou", nil)
	n.publicar(Evento{Tipo: "falhou", WS: e.ID, Agente: a.ID})
	n.avisar(e, a.MissaoID)
	n.vida.Sair(v.abrindo())
}

// fim registra o fim do processo, avisa e só então copia as transcrições. motivo: "saiu", "sumiu" ou "app".
func (n *Nucleo) fim(e *espaco, id int64, v *aberturaAgente, motivo string, codigo *int) {
	defer n.vida.Sair(v.chave)
	defer n.vida.Sair(v.abrindo()) // o "app" encerra também quem ainda abria
	avisarMemoria := n.fimNaMemoria(e, id, "")
	a, err := n.mudar(e, id, v, func() (RegAgente, error) {
		if p := n.tirar(e.chave(id)); p != nil {
			p.terminarJob() // a âncora morreu: o claude e os netos vão junto
			p.soltar()
		}
		if v.dono {
			motivo = "dono"
		}
		a, err := e.reg.Encerrar(id, motivo, codigo)
		if err == nil {
			n.eventoAgente(e, a, "encerrado", nil)
			n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: id})
		}
		return a, err
	})
	if err != nil {
		if !errors.Is(err, ErrRegTransicao) {
			n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "encerrado", "id": id, "erro": err.Error()})
		}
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
		if err == nil && a.Estado == "vivo" && n.guardar(e.chave(id), p) {
			vale = true
			n.vida.Entrar(v.chave)
		}
		return a, err
	})
	if err != nil {
		h.Fechar()
		return a, err
	}
	if a.Estado != "vivo" {
		n.eventoAgente(e, a, "duplicado", h.Matar())
		n.vida.Sair(v.abrindo())
		return a, errDuplicado
	}
	if !vale {
		h.Fechar()
		return a, nil
	}
	n.vida.Sair(v.abrindo())
	var erroJob error
	if a.Papel == "ajudante" { // antes de responder: o run.ps1 só abre a CLI depois, e ela já nasce no job
		p.mu.Lock()
		p.job, erroJob = jobAgente(pid)
		p.mu.Unlock()
	}
	n.eventoAgente(e, a, "vivo", erroJob)
	n.publicar(Evento{Tipo: "vivo", WS: e.ID, Agente: id})
	n.avisar(e, a.MissaoID) // olá atrasado gera "abriu_atrasado"
	if x, err := e.reg.Agente(id); err == nil && x.FecharEm != "" {
		n.fundo(func() { n.matar(e, a, v) }) // o c-close passou entre o registro e o guardar
	}
	return a, nil
}
