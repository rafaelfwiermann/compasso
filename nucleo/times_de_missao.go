package main

// "Guardar como time": o time que o editor mostra preenchido com quem entregou pronto numa missão (GET /api/times/de-missao).
// Só lê: nada é gravado antes de o dono salvar, e nenhuma IA é chamada. O que não passa na regra do time vai junto, como aviso no
// campo, para ele acertar.

import (
	"cmp"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode"
)

type avisoDeCampo struct {
	Membro int    `json:"membro"` // a partir de 1
	Campo  string `json:"campo"`
	Msg    string `json:"msg"`
}

type timeDeMissao struct {
	Time   TimePronto     `json:"time"`
	Notas  []string       `json:"notas"` // de onde veio, e quem ficou de fora e por quê
	Avisos []avisoDeCampo `json:"avisos"`
}

// ajudado é o ajudante de uma task, com o que o disco diz dele.
type ajudado struct {
	MembroTime
	task    RegTask
	doTime  bool  // é um membro do time.json desta missão
	ordem   int   // o lugar dele no time
	entrega int64 // o número da última entrega no banco: cresce com o tempo
}

// encurtar corta sem partir a palavra; fim marca o corte e conta no limite.
func encurtar(s string, max int, fim string) string {
	r := []rune(strings.Join(strings.Fields(s), " "))
	if len(r) <= max {
		return string(r)
	}
	corte := max - len([]rune(fim))
	for i := corte; i > 0; i-- {
		if unicode.IsSpace(r[i]) {
			corte = i
			break
		}
	}
	return strings.TrimRight(string(r[:corte]), " ,;:-") + fim
}

var porQueFicou = map[string]string{"blocked": "travou e não entregou pronto", "failed": "falhou", "delegada": "ainda não entregou",
	"sem_entrega": "acabou sem entregar"}

// escolherMembros: quem entregou pronto, a mesma pessoa uma vez, no máximo maxMembros (os mais recentes), na ordem do time e
// depois na das tasks. Não lê nem grava nada.
func escolherMembros(todos []ajudado) (vem []ajudado, fora []string) {
	// a mesma pessoa refeita em outra task: mesmo nome e mesma parte
	quem := func(a ajudado) string { return chaveNome(a.Nome) + "|" + a.Faz }
	prontos := map[string]ajudado{}
	for _, a := range todos {
		if a.task.Estado == "done" && a.entrega >= prontos[quem(a)].entrega {
			prontos[quem(a)] = a
		}
	}
	ditos := map[string]bool{}
	for _, a := range todos {
		if _, ok := prontos[quem(a)]; ok || ditos[quem(a)] {
			continue
		}
		ditos[quem(a)] = true
		motivo := cmp.Or(porQueFicou[a.task.Estado], "não entregou pronto")
		if a.task.ID == 0 {
			motivo = "não foi chamado nesta missão"
		}
		fora = append(fora, fmt.Sprintf("Ficou de fora %s: %s.", a.Nome, motivo))
	}
	for _, a := range prontos {
		vem = append(vem, a)
	}
	slices.SortFunc(vem, func(a, b ajudado) int { return cmp.Compare(b.entrega, a.entrega) })
	if len(vem) > maxMembros {
		var nomes []string
		for _, a := range vem[maxMembros:] {
			nomes = append(nomes, a.Nome)
		}
		slices.Reverse(nomes)
		fora = append(fora, fmt.Sprintf("Um time tem no máximo %d: ficaram os que entregaram por último. De fora: %s.", maxMembros, strings.Join(nomes, ", ")))
		vem = vem[:maxMembros]
	}
	slices.SortFunc(vem, func(a, b ajudado) int {
		return cmp.Or(cmp.Compare(a.ordem, b.ordem), cmp.Compare(a.task.Num, b.task.Num))
	})
	return vem, fora
}

// ajudadosDa lê o que cada ajudante da missão foi: o do time.json, pelo que o time diz; os outros, pelo task.md e o escolha.json.
// Nos dois, a IA, o modelo e o esforço são os de quem de fato trabalhou.
func (e *espaco) ajudadosDa(m RegMissao, td *timeDaMissao, ts []RegTask, as []RegAgente) (out []ajudado, err error) {
	membros := map[string]int{} // código da task -> lugar no time
	if td != nil {
		for i, x := range td.Membros {
			if codigo := td.Tasks[x.Nome]; codigo != "" {
				membros[codigo] = i
			} else {
				out = append(out, ajudado{MembroTime: x}) // nunca chamado
			}
		}
	}
	for _, t := range ts {
		a := ajudanteAtual(as, t.ID)
		if a.ID == 0 {
			continue
		}
		x := ajudado{task: t}
		if i, ok := membros[t.Codigo]; ok {
			x.MembroTime, x.doTime, x.ordem = td.Membros[i], true, i
		} else {
			g, err := lerEscolha(filepath.Join(e.dirTask(m, t), a.Codigo()))
			if err != nil {
				return nil, fmt.Errorf("não consegui ler a escolha do %s: %w", a.Codigo(), err)
			}
			texto, err := os.ReadFile(filepath.Join(e.dirTask(m, t), "task.md"))
			if err != nil && !errors.Is(err, fs.ErrNotExist) {
				return nil, fmt.Errorf("não consegui ler o pedido da task %s: %w", t.Codigo, err)
			}
			x.ordem = maxMembros // depois dos do time
			x.MembroTime = MembroTime{Nome: encurtar(cmp.Or(g.Membro, t.Pedido, t.Nome), maxNomeMembro, ""),
				Faz:    encurtar(cortarEm(secao(string(texto), reObjetivo), reQualquerTitulo), maxFazTime, "…"),
				Skills: g.Skills, Agente: g.Agente, MCPs: g.MCPs}
		}
		x.CLI, x.Modelo, x.Effort = e.iaDe(a.CLI), a.Modelo, a.Effort
		if x.CLI != usoClaude { // são só dele
			x.Skills, x.Agente, x.MCPs = nil, "", nil
		}
		es, err := e.reg.Entregas(t.ID)
		if err != nil {
			return nil, err
		}
		if len(es) > 0 {
			x.entrega = es[len(es)-1].ID
		}
		out = append(out, x)
	}
	return out, nil
}

// avisosDe: o que a gravação ou a abertura recusariam num membro e que a tela não vê sozinha.
func (n *Nucleo) avisosDe(e *espaco, ms []MembroTime) (avisos []avisoDeCampo, err error) {
	conta := n.claudeDo(e.Caminho)
	maquina, err := n.maquina(e, conta)
	if err != nil {
		return nil, err
	}
	avisos = []avisoDeCampo{}
	for i, x := range ms {
		avisar := func(campo, msg string) { avisos = append(avisos, avisoDeCampo{i + 1, campo, msg}) }
		if campo, msg := validarMembro(x, maquina); campo != "" && campo != "nome" && campo != "faz" {
			avisar(campo, msg)
		}
		if fechada := n.cliBarrada(x.CLI); fechada != nil {
			avisar("cli", textoRecusa(fechada))
		}
		mcps, err := n.pedirMCPs(e, conta, e.Caminho, x.MCPs)
		if err != nil {
			avisar("mcps", strings.TrimPrefix(err.Error(), "mcps: "))
		}
		if x.Agente != "" {
			if _, err := n.conferirAgente(conta, e.Caminho, x.Agente, x.Skills, mcps); err != nil {
				avisar("agente", err.Error())
			}
		}
	}
	return avisos, nil
}

func (n *Nucleo) timeDaMissaoFeita(e *espaco, codigo string) (v timeDeMissao, err error) {
	m, err := e.reg.MissaoPorCodigo(codigo)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return v, errado("a missão %q não existe", curto(codigo))
	case err != nil:
		return v, err
	}
	ts, err := e.reg.Tasks(m.ID)
	if err != nil {
		return v, err
	}
	as, err := e.reg.Agentes(m.ID)
	if err != nil {
		return v, err
	}
	td, err := e.timeDe(m)
	if err != nil {
		return v, err
	}
	todos, err := e.ajudadosDa(m, td, ts, as)
	if err != nil {
		return v, err
	}
	vem, fora := escolherMembros(todos)
	if len(vem) == 0 {
		return v, recusado("Nenhum ajudante desta missão entregou pronto ainda: não há com quem montar o time.")
	}
	orq := orqAtual(as)
	v.Time = TimePronto{Formato: formatoTime, Nome: encurtar(m.Nome, maxTitulo, ""),
		Orquestrador: OrqDoTime{cmp.Or(orq.Modelo, "opus"), cmp.Or(orq.Effort, "high")}}
	v.Notas = []string{fmt.Sprintf("Montado com quem entregou na missão %q. Nada foi salvo: confira e salve.", m.Nome)}
	if td != nil {
		v.Time = td.TimePronto
		v.Notas[0] = fmt.Sprintf("Montado com o time %q como foi usado na missão %q. Nada foi salvo: confira e salve.", td.Nome, m.Nome)
	}
	v.Time.Membros = nil
	semLugar := false
	for _, a := range vem {
		v.Time.Membros = append(v.Time.Membros, a.MembroTime)
		semLugar = semLugar || !a.doTime
	}
	v.Notas = append(v.Notas, fora...)
	if semLugar {
		v.Notas = append(v.Notas, `O que cada um pode mudar não dá para saber pela missão: ficou "só lê". Preencha em "Mais opções" quem precisar.`)
	}
	arrumarTime(&v.Time)
	v.Avisos, err = n.avisosDe(e, v.Time.Membros)
	return v, err
}

func (n *Nucleo) timeDeMissaoHTTP(w http.ResponseWriter, r *http.Request) {
	e, err := n.espacoID(r.URL.Query().Get("ws"))
	var v timeDeMissao
	if err == nil {
		v, err = n.timeDaMissaoFeita(e, r.URL.Query().Get("missao"))
	}
	responderTime(w, v, err)
}
