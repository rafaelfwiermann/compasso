package main

// O time da missão para a tela: o que a árvore diz de cada membro e o botão "Chamar" (ou "Tentar de novo") do dono, pelo mesmo
// caminho do c-team(chamar). A situação de quem já tem agente a tela tira do próprio agente; aqui vai o que só o time sabe.

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
)

// donoChamou é o aviso ao orquestrador, para ele não chamar de novo. O paraODono (conversa_avisos.go) o resume na conversa.
const donoChamou = "O dono chamou %s pela tela, e o %s %s. Não chame de novo: a entrega chega sozinha."

type arvoreMembro struct {
	Nome   string `json:"nome"`
	CLI    string `json:"cli"`
	Modelo string `json:"modelo"`
	Effort string `json:"effort"`
	Depois bool   `json:"depois,omitempty"`  // entra depois: nasce quando chamado
	Agente int64  `json:"agente,omitempty"`  // quem está com a parte dele; sem, ainda não nasceu
	Abre   bool   `json:"abrindo,omitempty"` // sem agente ainda, e o servidor está abrindo
	Chamar bool   `json:"chamar,omitempty"`  // o dono pode chamar agora
	Falha  string `json:"falha,omitempty"`   // por que a última tentativa não abriu
}

type arvoreTime struct {
	Nome    string         `json:"nome,omitempty"`
	Membros []arvoreMembro `json:"membros"`
	Erro    string         `json:"erro,omitempty"` // o time.json não se lê
}

// iaDe: que IA o nome do clis.json abre. Só um nome inventado pelo dono faz ler o arquivo; vazio = não se sabe.
func (e *espaco) iaDe(cli string) string {
	switch cli {
	case "", usoClaude, usoCodex:
		return cli
	}
	if codex, _ := e.emCodex(RegAgente{CLI: cli}); codex {
		return usoCodex
	}
	return usoClaude
}

// timeNaArvore: nil = a missão não tem time.
func (e *espaco) timeNaArvore(m RegMissao, ts []RegTask, as []RegAgente) *arvoreTime {
	_, abrindo := e.abrindoTime.Load(m.ID) // antes do arquivo: quem acabar no meio já vem com o agente ou a falha
	td, err := e.timeDe(m)
	switch {
	case err != nil:
		return &arvoreTime{Membros: []arvoreMembro{}, Erro: err.Error()}
	case td == nil:
		return nil
	}
	t := &arvoreTime{Nome: td.Nome, Membros: []arvoreMembro{}}
	for _, p := range postosDe(td, ts, as) {
		x := arvoreMembro{Nome: p.Nome, CLI: e.iaDe(p.CLI), Modelo: p.Modelo, Effort: p.Effort, Depois: p.Depois, Agente: p.a.ID,
			Falha: td.Falhas[p.Nome], Chamar: p.podeChamar()}
		if p.a.ID == 0 && x.Falha == "" && !p.Depois && abrindo {
			x.Abre, x.Chamar = true, false
		}
		t.Membros = append(t.Membros, x)
	}
	return t
}

// chamarMembroHTTP: POST /api/time/chamar {ws, missao, membro}. A recusa volta à tela, que a mostra no membro.
func (n *Nucleo) chamarMembroHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		WS     string `json:"ws"`
		Missao string `json:"missao"` // M1
		Membro string `json:"membro"`
	}
	if !ler(w, r, &p) {
		return
	}
	e, devolver, err := n.usar(func() (*espaco, error) { return n.espacoID(p.WS) })
	if err == nil {
		defer devolver()
		err = n.chamarPeloDono(e, p.Missao, p.Membro)
	}
	var recusa recusaDeChamar
	var deUm erroDoMembro
	switch {
	case errors.As(err, &recusa):
		err = recusado("%s", recusa.dono)
	case errors.As(err, &deUm): // "nada foi aberto" é para quem abre o time: no membro, basta o porquê
		motivo := maiuscula(reCampo.ReplaceAllString(textoRecusa(deUm.err), ""))
		err = recusado("%s.", strings.TrimRight(motivo, "."))
	}
	responder(w, map[string]any{}, err)
}

// chamarPeloDono chama em nome do orquestrador atual, aberto ou não, e o avisa. Se o membro não abrir, o motivo fica no time, e
// é a árvore que o mostra.
func (n *Nucleo) chamarPeloDono(e *espaco, missao, membro string) error {
	m, err := e.reg.MissaoPorCodigo(missao)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return errado("a missão %q não existe", curto(missao))
	case err != nil:
		return err
	case m.Estado == estadoArquivada:
		return missaoArquivada(m.Num)
	}
	as, err := e.reg.Agentes(m.ID)
	if err != nil {
		return err
	}
	orq := orqAtual(as)
	if orq.ID == 0 {
		return recusado("Esta missão não tem orquestrador. Clique nela para abrir um e chame de novo.")
	}
	membro = strings.TrimSpace(membro)
	td, notas, err := n.chamarDoTime(chamador{e, orq, m}, membro, "")
	if err != nil {
		return err
	}
	ps, _, err := e.postos(m, td)
	if err != nil {
		return err
	}
	p := ps[acharMembro(td.Membros, membro)]
	if !p.trabalhando() || td.Falhas[p.Nome] != "" { // não abriu
		return nil
	}
	como := "está abrindo"
	if p.a.NaFila() {
		como = "está na fila"
	}
	// abriu: as duas últimas notas são a resposta da delegação, que o donoChamou substitui, e o aviso de arquivos
	notas = slices.Delete(notas, len(notas)-2, len(notas)-1)
	if err := e.reg.CriarMensagem(RegMensagem{MissaoID: m.ID, Tipo: "texto", TaskID: p.t.ID,
		Texto: strings.TrimSpace(fmt.Sprintf(donoChamou, p.Nome, p.a.Codigo(), como) + "\n" + strings.Join(notas, "\n"))}); err != nil {
		return fmt.Errorf("%s foi chamado, mas não consegui avisar o orquestrador: %w", p.Nome, err)
	}
	n.avisar(e, m.ID)
	return nil
}
