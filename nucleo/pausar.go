package main

// Pausar um agente para poupar memória (POST /api/agente/pausar): o processo é morto com a conversa guardada, e a task segue
// dele. Aqui ficam o que impede, a última conferência junto do fim do processo e o recado de quem não voltou. A volta está em
// despausar.go; o que se grava, em registro_pausa.go.

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"time"
)

// esperaTurno: quem levou um aviso começa a trabalhar em menos de 1 s; passado isto, o aviso não o acordou.
const esperaTurno = 30 * time.Second

// impedimento: por que não pausar agora. codigo é para a tela; texto, para o dono, vem depois do código do agente. Zerado = nada
// impede.
type impedimento struct{ codigo, texto string }

func (i impedimento) recusa(a RegAgente) error {
	if i.codigo == "" {
		return nil
	}
	return recusado("%s %s", a.Codigo(), i.texto)
}

// segundoPlanoLido: o que a conversa diz, para quando nenhum Stop desta abertura contou ainda.
type segundoPlanoLido struct {
	fundo    map[string]bool
	agendado bool
}

// ---------- o que impede ----------

// impedePeloRegistro: o que se sabe sem olhar o que o agente está fazendo.
func (e *espaco) impedePeloRegistro(a RegAgente) impedimento {
	switch {
	case a.Pausado():
		return impedimento{"pausado", "já está pausado"}
	case a.NaFila():
		return impedimento{"fila", "está na fila: ainda não abriu nem usa memória"}
	case a.Voltando():
		return impedimento{"abrindo", "ainda está voltando da pausa"}
	case a.Estado == estadoAbrindo:
		return impedimento{"abrindo", "ainda está abrindo"}
	case a.Estado != estadoVivo || a.FecharEm != "":
		return impedimento{"fechado", "não está aberto"}
	case a.Terminal != "app":
		return impedimento{"fora-do-app", "está num terminal fora do app"}
	}
	if a.Papel == "ajudante" {
		if partes, err := moldeDe(e.dir, a.CLI); err != nil || !ehClaude(partes[0]) {
			return impedimento{"outra-ia", "usa a CLI " + strconv.Quote(a.CLI) + ", e só o Claude volta à mesma conversa: não dá para pausar"}
		}
	}
	return impedimento{}
}

// impedePausa: o que o agente está fazendo agora. Na dúvida, impede. Com a trava na mão.
func (v *aberturaAgente) impedePausa(lido segundoPlanoLido) impedimento {
	p, fundo, agendado := v.pendencia(), v.par.fundo, len(v.par.agendados) > 0
	if !v.par.listou && lido.fundo != nil {
		fundo, agendado = lido.fundo, lido.agendado
	}
	switch {
	case p.desde != "":
		return impedimento{"pergunta", "está com uma pergunta, um plano ou uma permissão aberta na tela: responda antes de pausar"}
	case v.conversa.ocupado || v.chamada != nil || time.Since(v.avisado) < esperaTurno:
		return impedimento{"trabalhando", "está trabalhando: dá para pausar quando ele parar"}
	case p.trava == "abrindo" || v.comeca && !v.conversa.ouvido:
		return impedimento{"abrindo", "ainda está abrindo"}
	case p.trava != "":
		return impedimento{"conferindo", "ainda está sendo conferido pelo compasso: tente de novo em alguns segundos"}
	case v.lim.situacao != "":
		return impedimento{"limite", "está parado pelo limite da conta: pausado, não continuaria quando ele voltar"}
	case agendado:
		return impedimento{"agendado", "marcou algo para fazer mais tarde, e pausado não faria"}
	}
	for _, subagente := range fundo {
		if subagente {
			return impedimento{"segundo-plano", "tem um subagente trabalhando em segundo plano"}
		}
	}
	if len(fundo) > 0 {
		return impedimento{"segundo-plano", "tem um comando rodando em segundo plano, que seria encerrado"}
	}
	return impedimento{}
}

// impedeTexto: o que o app sabe da caixa de texto do terminal: "nao" = vazia, com certeza.
func impedeTexto(texto string) impedimento {
	switch texto {
	case "nao":
		return impedimento{}
	case "sim":
		return impedimento{"texto", "tem texto escrito e não enviado no terminal: envie ou apague antes, porque ele se perderia"}
	}
	return impedimento{"texto", "pode ter texto não enviado no terminal, e ele se perderia: envie ou apague antes"}
}

// podePausar junta tudo o que o servidor sabe. lido só vem se foi preciso ler a conversa.
func (n *Nucleo) podePausar(e *espaco, a RegAgente, v *aberturaAgente) (i impedimento, lido segundoPlanoLido, err error) {
	if i = e.impedePeloRegistro(a); i.codigo != "" {
		return i, lido, nil
	}
	n.olharLimite(e, a.ID, v) // parado há poucos segundos, a situação pode não estar em dia
	n.trava.Lock()
	i, listou := v.impedePausa(lido), v.par.listou
	n.trava.Unlock()
	if i.codigo != "" || listou {
		return i, lido, nil
	}
	if lido, err = e.lerSegundoPlano(a); err != nil {
		return i, lido, fmt.Errorf("não deu para ler a conversa do %s e saber se há algo em segundo plano: %w", a.Codigo(), err)
	}
	n.trava.Lock()
	defer n.trava.Unlock()
	return v.impedePausa(lido), lido, nil
}

func (e *espaco) lerSegundoPlano(a RegAgente) (l segundoPlanoLido, err error) {
	l.fundo, err = e.fundoNaConversa(a)
	if errors.Is(err, sql.ErrNoRows) || errors.Is(err, os.ErrNotExist) { // nenhuma mensagem ainda
		return segundoPlanoLido{fundo: map[string]bool{}}, nil
	}
	if err != nil {
		return l, err
	}
	l.agendado, err = e.agendouNaConversa(a)
	return l, err
}

// agendouNaConversa: nesta abertura, o agente marcou algo para depois.
// shortcut: não vê se o marcado já passou ou foi cancelado; o próximo fim de turno, que traz a lista certa, desfaz o engano.
func (e *espaco) agendouNaConversa(a RegAgente) (agendou bool, err error) {
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return false, err
	}
	f, err := os.Open(s.Transcricao)
	if err != nil {
		return false, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return false, err
	}
	inicio, _ := time.Parse(time.RFC3339, a.VivoEm)
	err = linhasDeTras(f, st.Size(), func(_ int64, l []byte) bool {
		if bytes.Contains(l, []byte(`"name":"CronCreate"`)) || bytes.Contains(l, []byte(`"name":"ScheduleWakeup"`)) {
			var x struct{ Timestamp time.Time }
			agendou = json.Unmarshal(l, &x) != nil || !x.Timestamp.Before(inicio)
			return false
		}
		return true
	})
	return agendou, err
}

// ---------- pausar ----------

// pausa: o que foi conferido e guardado antes de fechar o agente.
type pausa struct {
	v       *aberturaAgente
	lido    segundoPlanoLido
	arquivo string      // a conversa
	antes   os.FileInfo // como ela estava quando foi copiada
	memoria uint64      // o que ele usava
}

// pausar fecha o agente parado e devolve quanta memória ele usava. texto: a caixa do terminal, pelo que o app viu.
func (n *Nucleo) pausar(e *espaco, id int64, texto string) (RegAgente, uint64, error) {
	a, err := e.reg.Agente(id)
	if err != nil {
		return a, 0, err
	}
	p, err := n.prepararPausa(e, a, texto)
	if err != nil {
		return a, 0, err
	}
	a, err = n.concluirPausa(e, a, p)
	return a, p.memoria, err
}

// prepararPausa confere tudo e guarda a cópia da conversa. O agente segue aberto, e pode voltar a trabalhar no meio.
func (n *Nucleo) prepararPausa(e *espaco, a RegAgente, texto string) (p pausa, err error) {
	p.v = n.abertura(e, a.ID)
	i, lido, err := n.podePausar(e, a, p.v)
	if err != nil {
		return p, err
	}
	if i.codigo == "" {
		i = impedeTexto(texto)
	}
	if err := i.recusa(a); err != nil {
		return p, err
	}
	p.lido = lido
	// o que impediria a volta impede a pausa
	if err := n.cliBarrada("claude"); err != nil {
		return p, err
	}
	if a.Papel == "ajudante" {
		if _, err := e.pastaParaAbrir(a); err != nil {
			return p, err
		}
		dir, err := e.dirAgente(a)
		if err != nil {
			return p, err
		}
		if _, err := n.agenteDoAjudante(claudeDe(a), e.Caminho, dir); err != nil {
			return p, err
		}
	}
	volta, err := n.conversaDoAberto(e, a)
	if err != nil {
		return p, err
	}
	p.arquivo = volta.arquivo
	if p.antes, err = os.Stat(p.arquivo); err != nil {
		return p, err
	}
	if err := n.conversaGravada(a, p); err != nil {
		return p, err
	}
	if err := n.guardarConversa(e, a, p.antes.Size()); err != nil {
		return p, recusado("não consegui guardar a cópia da conversa do %s, e por isso não pausei (%v)", a.Codigo(), err)
	}
	if p.memoria, _, err = n.memoriaDoAgente(e, a.ID); err != nil { // é só o número mostrado
		n.eventoAgente(e, a, "medir", err)
	}
	return p, nil
}

// conversaGravada: o hook diz que o turno acabou antes de o Claude Code escrever o fim dele no arquivo, e morto nessa hora ele
// perderia a última resposta. Passado o atraso normal, vale o hook: nem todo turno deixa um fim escrito.
func (n *Nucleo) conversaGravada(a RegAgente, p pausa) error {
	f, err := lerFimDe(p.arquivo, false)
	if err != nil {
		return err
	}
	n.trava.Lock()
	parou := p.v.conversa.parou
	n.trava.Unlock()
	if f.ocupado && time.Since(parou) < 2*atrasoArquivo {
		return recusado("%s acabou de parar, e a conversa ainda está sendo gravada: tente de novo em alguns segundos", a.Codigo())
	}
	return nil
}

// guardarConversa copia as transcrições e confere que a da conversa atual está inteira na cópia.
func (n *Nucleo) guardarConversa(e *espaco, a RegAgente, tamanho int64) error {
	if err := n.copiar(e, a); err != nil {
		return err
	}
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return err
	}
	if s.Copia == "" || s.Bytes < tamanho {
		return fmt.Errorf("a cópia tem %d bytes e a conversa, %d", s.Bytes, tamanho)
	}
	return nil
}

// concluirPausa grava a pausa e mata o processo. A última conferência e a morte ficam na mesma trava por onde passam os hooks e
// os avisos: o que chegar antes impede a pausa, e o que chegar depois já não acha a quem ir.
func (n *Nucleo) concluirPausa(e *espaco, a RegAgente, p pausa) (RegAgente, error) {
	avisarMemoria := n.fimNaMemoria(e, a.ID, "")
	id := a.ID
	depois, err := n.mudar(e, id, p.v, func() (RegAgente, error) {
		x, err := e.reg.Pausar(id, func() error { return n.matarParado(e, a, p) })
		if err == nil {
			n.eventoAgente(e, x, "pausado", nil)
			n.publicar(Evento{Tipo: "encerrado", WS: e.ID, Agente: id})
		}
		return x, err
	})
	if err != nil {
		return a, err
	}
	n.vida.Sair(p.v.chave)
	if velho := n.tirar(e.chave(id)); velho != nil {
		if err := velho.h.Matar(); err != nil {
			n.eventoAgente(e, depois, "matar", err)
		}
		velho.soltar()
	}
	n.fundo(func() { avisarMemoria(prazoFimMemoria) })
	n.fundo(func() { _ = n.copiar(e, depois) }) // já copiada: só para a hora da cópia ser depois do fim da sessão
	e.chamados.Delete(id)
	n.avisar(e, depois.MissaoID) // o aviso que chegou no meio traz o orquestrador de volta
	return depois, nil
}

func (n *Nucleo) matarParado(e *espaco, a RegAgente, p pausa) error {
	agora, err := os.Stat(p.arquivo)
	if err != nil {
		return err
	}
	if agora.Size() != p.antes.Size() || !agora.ModTime().Equal(p.antes.ModTime()) {
		return recusado("%s mexeu na conversa enquanto ela era guardada: tente de novo em alguns segundos", a.Codigo())
	}
	n.trava.Lock()
	defer n.trava.Unlock()
	if err := p.v.impedePausa(p.lido).recusa(a); err != nil {
		return err
	}
	if x := n.processos[e.chave(a.ID)]; x == nil || !x.terminarJob() {
		return recusado("o compasso não consegue fechar tudo o que o %s abriu, e por isso não pausou", a.Codigo())
	}
	p.v.pausada, p.v.firme = true, true
	return nil
}

// ---------- os avisos e a pausa ----------

// vaiAvisar: o aguardar vai tirar os avisos do registro para acordar o agente. Daqui até o turno começar, ele não pode ser
// pausado, porque o aviso se perderia. false = já foi.
func (n *Nucleo) vaiAvisar(v *aberturaAgente) bool {
	n.trava.Lock()
	defer n.trava.Unlock()
	if v.pausada {
		return false
	}
	v.avisado = time.Now()
	return true
}

// vaiComecar: o comando desta abertura leva uma pergunta inicial.
func (n *Nucleo) vaiComecar(e *espaco, id int64) {
	v := n.abertura(e, id)
	n.trava.Lock()
	defer n.trava.Unlock()
	v.comeca = true
}

// naoAvisou: não havia nenhum.
func (n *Nucleo) naoAvisou(v *aberturaAgente) {
	n.trava.Lock()
	defer n.trava.Unlock()
	v.avisado = time.Time{}
}

// ---------- HTTP ----------

// podePausarJSON: GET /api/agente/pausar?ws=&agente=, para o menu do terminal: se dá para pausar, por que não, e a memória de agora.
type podePausarJSON struct {
	Agente    int64  `json:"agente"`
	Pode      bool   `json:"pode"` // sem contar o texto não enviado, que só o app conhece
	Codigo    string `json:"codigo,omitempty"`
	Motivo    string `json:"motivo,omitempty"`
	Memoria   uint64 `json:"memoria"` // bytes de memória física dele e do que ele abriu; 0 = nenhum processo, ou não deu para medir
	Processos int    `json:"processos"`
}

func (n *Nucleo) podePausarHTTP(w http.ResponseWriter, r *http.Request) {
	e, a, ok := n.agenteDaURL(w, r)
	if !ok {
		return
	}
	i, _, err := n.podePausar(e, a, n.abertura(e, a.ID))
	v := podePausarJSON{Agente: a.ID, Pode: i.codigo == "", Codigo: i.codigo}
	if !v.Pode {
		v.Motivo = a.Codigo() + " " + i.texto
	}
	if err == nil {
		if v.Memoria, v.Processos, err = n.memoriaDoAgente(e, a.ID); err != nil {
			n.eventoAgente(e, a, "medir", err)
			err = nil
		}
	}
	responder(w, v, err)
}

func (n *Nucleo) pausarHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		WS     string `json:"ws"`
		Agente int64  `json:"agente"`
		Texto  string `json:"texto"` // há texto não enviado no terminal? "nao", "sim" ou "talvez"; só "nao" pausa
	}
	if !ler(w, r, &p) {
		return
	}
	e, err := n.espacoID(p.WS)
	var a RegAgente
	var memoria uint64
	if err == nil {
		a, memoria, err = n.pausar(e, p.Agente, p.Texto)
	}
	responder(w, map[string]any{"agente": a.ID, "estado": a.Estado, "memoria": memoria}, err)
}
