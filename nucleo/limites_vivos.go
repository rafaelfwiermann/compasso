package main

// O número vivo: o que cada Claude aberto pelo compasso manda depois de uma resposta (linha.go), e o que cada Codex grava
// (limites_codex_vivos.go), sem consulta nem gasto. Aqui: a conferência do que chega e como ele se junta à leitura completa
// (limites.go), que continua sendo a reserva e a única que traz o limite por modelo e o uso pago.

import (
	"cmp"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const (
	semanaDura = 7 * 24 * time.Hour
	// a hora da volta da mesma janela difere um pouco entre a leitura e o número vivo
	mesmaJanela = 5 * time.Minute
	// folga da hora da volta: o relógio do computador pode estar errado
	voltaFolga = time.Hour
)

// limitesVivos: o rate_limits da linha de status do Claude Code; o do Codex é passado para cá. Cada janela pode faltar.
type limitesVivos struct {
	H5     *janelaViva `json:"five_hour,omitempty"`
	Semana *janelaViva `json:"seven_day,omitempty"`
}

type janelaViva struct {
	Usado *float64 `json:"used_percentage"`
	Volta *int64   `json:"resets_at"` // segundos desde 1970
}

var errVivoEstranho = errors.New("limite que não entendi: esperava used_percentage de 0 a 100 e a hora da volta")

func (v limitesVivos) janelas(agora time.Time) (js []JanelaUso, err error) {
	for _, x := range []struct {
		nome string
		dura time.Duration
		j    *janelaViva
	}{{janela5h, janela5hDura, v.H5}, {janelaSemana, semanaDura, v.Semana}} {
		if x.j == nil {
			continue
		}
		if x.j.Usado == nil || x.j.Volta == nil || *x.j.Usado < 0 || *x.j.Usado > 100 || *x.j.Volta <= 0 ||
			*x.j.Volta > agora.Add(x.dura+voltaFolga).Unix() {
			return nil, errVivoEstranho
		}
		js = append(js, JanelaUso{Nome: x.nome, Usado: *x.j.Usado, Volta: time.Unix(*x.j.Volta, 0).UTC()})
	}
	if len(js) == 0 {
		return nil, errVivoEstranho
	}
	return js, nil
}

// vivosHTTP: POST /interno/uso, dos agentes, e POST /api/uso/vivo, dos avulsos. O número é da conta do agente que está na URL ou, no
// avulso, da que ela diz; sem dizer, é a do programa.
func (n *Nucleo) vivosHTTP(w http.ResponseWriter, r *http.Request) {
	var v limitesVivos
	if !ler(w, r, &v) {
		return
	}
	js, err := v.janelas(n.uso.leitor.agora())
	if err != nil {
		responder(w, nil, err)
		return
	}
	conta := cmp.Or(r.URL.Query().Get("conta"), usoClaude)
	if ia, _ := separarConta(conta); ia != usoClaude {
		responder(w, nil, erroCampo{"conta", "não conheço esta conta"})
		return
	}
	if r.URL.Query().Has("agente") {
		_, a, ok := n.agenteDaURL(w, r)
		if !ok {
			return
		}
		conta = contaDo(usoClaude, a)
	}
	n.chegaramVivos(conta, js)
	w.WriteHeader(http.StatusNoContent)
}

func (n *Nucleo) chegaramVivos(conta string, js []JanelaUso) {
	if n.uso.leitor.permitida() && n.uso.leitor.Chegou(conta, js) {
		n.publicar(Evento{Tipo: eventoUso})
	}
}

// ---------- junto da leitura ----------

type vivaUso struct {
	JanelaUso
	em time.Time // quando chegou
}

// maisNova: dentro de uma janela o uso só sobe, então o menor é o de quem respondeu antes. Se o limite for devolvido no meio
// dela, quem baixa o número é a leitura completa.
func (j JanelaUso) maisNova(atual JanelaUso) bool {
	d := j.Volta.Sub(atual.Volta)
	return atual.Volta.IsZero() || d > mesmaJanela || d >= -mesmaJanela && j.Usado > atual.Usado
}

// Chegou guarda os números vivos que são mais novos do que os que se sabe. true = algum era.
func (l *LeitorLimites) Chegou(conta string, js []JanelaUso) (mudou bool) {
	e, agora := l.estado(conta), l.agora()
	if e == nil {
		return false
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, j := range js {
		atual, tem := e.daConta(j.Nome)
		if !j.Volta.After(agora) || tem && !j.maisNova(atual) {
			continue
		}
		if e.vivas == nil {
			e.vivas = map[string]vivaUso{}
		}
		e.vivas[j.Nome], mudou = vivaUso{j, agora}, true
	}
	return mudou
}

// Os de baixo, só com o mu na mão.

func (e *estadoUso) daConta(nome string) (JanelaUso, bool) {
	if v, ok := e.vivas[nome]; ok {
		return v.JanelaUso, true
	}
	return UsoIA{Janelas: e.dados.janelas}.daConta(nome)
}

func (e *estadoUso) ultimaViva() (em time.Time) {
	for _, v := range e.vivas {
		if v.em.After(em) {
			em = v.em
		}
	}
	return em
}

// soltarVivas: a leitura que começou em desde deu certo, e só fica o que chegou durante ela e é mais novo.
func (e *estadoUso) soltarVivas(desde time.Time) {
	for nome, v := range e.vivas {
		lida, tem := UsoIA{Janelas: e.dados.janelas}.daConta(nome)
		if !v.em.After(desde) || tem && !v.maisNova(lida) {
			delete(e.vivas, nome)
		}
	}
}

// cheia: alguma janela sem espaço. Enquanto houver, a leitura não é espaçada: é ela que faz continuar quem parou.
func (e *estadoUso) cheia() bool {
	for _, v := range e.vivas {
		if v.Usado >= 100 {
			return true
		}
	}
	for _, j := range e.dados.janelas {
		if j.Usado >= 100 {
			return true
		}
	}
	return false
}

// comVivas: as janelas com o número vivo no lugar do lido. leituraVelha tira as que só a leitura traz: a hora mostrada passa a
// ser a do número vivo, e elas pareceriam de agora.
func (e *estadoUso) comVivas(leituraVelha bool) (js []JanelaUso) {
	for _, nome := range []string{janela5h, janelaSemana} {
		if _, viva := e.vivas[nome]; !viva && leituraVelha {
			continue
		}
		if j, tem := e.daConta(nome); tem {
			js = append(js, j)
		}
	}
	for _, j := range e.dados.janelas {
		if (j.Grupo != "" || j.Nome != janela5h && j.Nome != janelaSemana) && !leituraVelha {
			js = append(js, j)
		}
	}
	return js
}

// ---------- o que cada Claude já mandou ----------

func dirVivos(dados string) string { return filepath.Join(dados, "vivos") }

// limparVivos tira o de quem não manda nada há uma semana. O que falhar sai na próxima subida.
func (n *Nucleo) limparVivos() {
	dir := dirVivos(n.dados(n.Casa))
	arqs, _ := os.ReadDir(dir)
	for _, a := range arqs {
		if i, err := a.Info(); err == nil && time.Since(i.ModTime()) > semanaDura {
			_ = os.Remove(filepath.Join(dir, a.Name()))
		}
	}
}
