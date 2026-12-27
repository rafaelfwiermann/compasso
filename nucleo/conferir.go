package main

// O que os hooks não contam sobre os diálogos abertos, visto no fim da transcrição: a permissão aprovada (nenhum hook avisa
// antes de o comando acabar) e o que o servidor perdeu enquanto esteve fora. Só roda enquanto houver o que descobrir.

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	olharDialogo = time.Second
	// depois de subir, o servidor não sabe de nada até a transcrição estar em dia com o que houve antes dele
	olhadasAoSubir = int(atrasoArquivo/olharDialogo) + 1 // a primeira é na hora
)

// conferencia fica na abertura do agente, com a trava na mão.
type conferencia struct {
	armada bool
	faltam int    // olhadas até confiar na transcrição; 0 = em dia, ou o servidor já estava de pé quando o agente abriu
	tam    int64  // da transcrição na última olhada
	erro   string // o último que foi para o log: um que se repete não o enche
}

// ---------- o fim da transcrição ----------

// usoConversa: uma ferramenta que o modelo pediu. A hora zero = ainda não aconteceu.
type usoConversa struct {
	id, nome     string
	entrada      json.RawMessage
	em, fim      time.Time
	comecou      time.Time       // call-started: passou pela permissão. Só as que mudam algo o têm, e só no principal
	entradaFinal json.RawMessage // a do call-started: a do pedido pode vir com o caminho escrito de outro jeito
}

// fimConversa: a última resposta do modelo, a única que pode ter ferramenta sem resultado.
type fimConversa struct {
	resposta time.Time // o começo dela
	usos     []usoConversa
	ocupado  bool // o turno não acabou
	turno    time.Time
}

func lerFim(r io.ReaderAt, tam int64, subagente bool) (f fimConversa, err error) {
	fins, comecos := map[string]time.Time{}, map[string]usoConversa{}
	resposta := ""
	err = linhasDeTras(r, tam, func(_ int64, l []byte) bool {
		var r registroConversa
		if soAnexo(l) || json.Unmarshal(l, &r) != nil || r.IsSidechain != subagente {
			return true
		}
		em, _ := time.Parse(time.RFC3339, r.Timestamp)
		if f.turno.IsZero() {
			if ocupado, sabe := turnoAberto(r, l); sabe {
				f.ocupado, f.turno = ocupado, em
			}
		}
		if r.Type == "call-started" {
			comecos[r.ToolUseID] = usoConversa{comecou: em, entrada: r.Input}
		}
		if r.Type != "user" && r.Type != "assistant" {
			return true
		}
		bs, _ := blocosDe(r.Message.Content)
		if r.Type == "assistant" {
			if !f.resposta.IsZero() && r.Message.ID != resposta {
				return false
			}
			resposta, f.resposta = r.Message.ID, em
		}
		slices.Reverse(bs)
		for _, b := range bs {
			switch b.Type {
			case "tool_result":
				fins[b.ToolUseID] = em
			case "tool_use":
				entrada, _ := json.Marshal(b.Input)
				f.usos = append(f.usos, usoConversa{id: b.ID, nome: b.Name, entrada: entrada, em: em})
			}
		}
		return true
	})
	slices.Reverse(f.usos)
	for i := range f.usos {
		u := &f.usos[i]
		u.fim, u.comecou, u.entradaFinal = fins[u.id], comecos[u.id].comecou, comecos[u.id].entrada
	}
	return f, err
}

// turnoAberto: o que o registro diz do turno; sabe = false se não diz nada (comando local, fila, anexo).
func turnoAberto(r registroConversa, l []byte) (ocupado, sabe bool) {
	if r.Type == "system" && (r.Subtype == "turn_duration" || r.Subtype == "stop_hook_summary") {
		return false, true
	}
	itens := itensDaLinha("", l, &naoLidos{})
	if len(itens) == 0 {
		return false, false
	}
	switch itens[len(itens)-1].Tipo {
	case "dono", "aviso", "uso", "uso-fim":
		return true, true
	case "resposta", "interrompida":
		return false, true
	}
	return false, false
}

// fechou: a transcrição prova que o diálogo já não está na tela.
func (f fimConversa) fechou(d dialogoAberto) bool {
	var lote time.Time // quando a última ferramenta da resposta teve resultado
	acabou := len(f.usos) > 0
	for _, u := range f.usos {
		if d.id != "" && u.id == d.id {
			return !u.fim.IsZero() || !u.comecou.IsZero()
		}
		if d.id == "" && u.nome == d.ferramenta && u.comecou.After(d.desde) && mesmaEntrada(u.entradaFinal) == d.entrada {
			return true
		}
		acabou = acabou && !u.fim.IsZero()
		if u.fim.After(lote) {
			lote = u.fim
		}
	}
	// o modelo só responde de novo, e o lote só se completa, com o diálogo respondido
	return f.resposta.After(d.desde) || acabou && lote.After(d.desde)
}

// ehPergunta: ferramenta que só existe para abrir um diálogo.
func ehPergunta(ferramenta string) bool {
	return ferramenta == "AskUserQuestion" || ferramenta == "ExitPlanMode"
}

// conferidos devolve os diálogos depois de ler o fim da conversa de quem. achar = acrescentar os que ninguém contou:
// ferramenta desta abertura (depois de inicio) sem resultado e sem começo é um diálogo ou está rodando, e não há como
// distinguir. A pergunta e o plano são certos quando chega a vez deles.
func (ds dialogosAbertos) conferidos(quem string, f fimConversa, inicio time.Time, achar bool) dialogosAbertos {
	ds = slices.DeleteFunc(ds, func(d dialogoAberto) bool { return d.quem == quem && f.fechou(d) })
	vez := true
	for _, u := range f.usos {
		if !u.fim.IsZero() || u.em.Before(inicio) {
			continue
		}
		i := slices.IndexFunc(ds, func(d dialogoAberto) bool { return d.id == u.id })
		if i < 0 && achar { // guardado de antes do reinício: veio do PermissionRequest, que não traz o id
			if i = slices.IndexFunc(ds, func(d dialogoAberto) bool {
				return d.id == "" && d.mesmaChamada(dialogoAberto{quem: quem, ferramenta: u.nome, entrada: mesmaEntrada(u.entrada)})
			}); i >= 0 {
				ds[i].id = u.id
			}
		}
		if i < 0 && achar && u.comecou.IsZero() {
			h := sinalHook{Subagente: quem, ID: u.id, Ferramenta: u.nome, Entrada: u.entrada}
			d := h.dialogo(u.em)
			d.pergunta, d.incerto = h.pergunta(), true
			i, ds = len(ds), append(ds, d)
		}
		if i >= 0 && ds[i].incerto {
			ds[i].incerto = !(vez && ehPergunta(u.nome))
		}
		vez = false
	}
	return ds
}

// ---------- quando olhar ----------

func lerFimDe(caminho string, subagente bool) (fimConversa, error) {
	f, err := os.Open(caminho)
	if err != nil {
		return fimConversa{}, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return fimConversa{}, err
	}
	return lerFim(f, st.Size(), subagente)
}

// lerSubagentes: o fim da conversa de cada subagente que escreveu nesta abertura, por agent_id. Cada um tem o seu arquivo,
// na pasta da sessão.
func lerSubagentes(transcricao string, inicio time.Time) (map[string]fimConversa, error) {
	dir := filepath.Join(strings.TrimSuffix(transcricao, filepath.Ext(transcricao)), "subagents")
	arqs, err := os.ReadDir(dir)
	fins := map[string]fimConversa{}
	if errors.Is(err, os.ErrNotExist) {
		return fins, nil
	}
	for _, x := range arqs {
		id, ok := strings.CutSuffix(strings.TrimPrefix(x.Name(), "agent-"), ".jsonl")
		st, erro := x.Info()
		if !ok || erro != nil || st.ModTime().Before(inicio) {
			err = errors.Join(err, erro)
			continue
		}
		if f, erro := lerFimDe(filepath.Join(dir, x.Name()), true); erro == nil {
			fins[id] = f
		} else {
			err = errors.Join(err, erro)
		}
	}
	return fins, err
}

// lerFins: o fim da conversa do agente (chave "") se ela cresceu desde a última olhada e, se pedido, o de cada subagente.
// Sem transcrição nenhuma, vazio.
func (e *espaco) lerFins(id int64, inicio time.Time, c *conferencia, subs bool) (map[string]fimConversa, error) {
	s, err := e.reg.UltimaSessao(id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	fins := map[string]fimConversa{}
	if subs {
		if fins, err = lerSubagentes(s.Transcricao, inicio); err != nil {
			return fins, err
		}
	}
	st, err := os.Stat(s.Transcricao)
	if errors.Is(err, os.ErrNotExist) { // nenhuma mensagem ainda
		return fins, nil
	}
	if err != nil || c.faltam == 0 && st.Size() == c.tam {
		return fins, err
	}
	f, err := e.lerFimDoAgente(id, s.Transcricao)
	if err != nil { // o que se leu até o erro não prova nada
		return fins, err
	}
	fins[""], c.tam = f, st.Size()
	return fins, nil
}

// vigiar marca a próxima olhada, se houver o que descobrir. Com a trava na mão.
func (n *Nucleo) vigiar(e *espaco, id int64, v *aberturaAgente) {
	if v.conf.armada || v.conf.faltam == 0 && len(v.dialogos) == 0 {
		return
	}
	v.conf.armada = true
	n.Depois(olharDialogo, func() {
		n.fundo(func() {
			n.trava.Lock()
			v.conf.armada = false
			n.trava.Unlock()
			n.conferir(e, id, v)
		})
	})
}

func (n *Nucleo) conferir(e *espaco, id int64, v *aberturaAgente) {
	a, err := e.reg.Agente(id)
	if err == nil && a.Estado != estadoVivo || n.abertura(e, id) != v {
		return
	}
	inicio, _ := time.Parse(time.RFC3339, a.VivoEm)
	n.trava.Lock()
	c := v.conf
	subs := c.faltam > 0 || slices.ContainsFunc(v.dialogos, func(d dialogoAberto) bool { return d.incerto && d.quem != "" })
	n.trava.Unlock()

	var fins map[string]fimConversa
	if err == nil {
		fins, err = e.lerFins(id, inicio, &c, subs)
	}

	n.trava.Lock()
	antes, tinha := v.pendencia(), slices.Clone(v.dialogos)
	for quem, f := range fins {
		v.dialogos = v.dialogos.conferidos(quem, f, inicio, c.faltam > 0)
	}
	if err == nil && c.faltam > 0 && !v.conversa.ouvido { // sem transcrição, nenhuma mensagem ainda: parado desde a abertura
		f, desta := fins[""], !fins[""].turno.Before(inicio)
		v.conversa.ocupado, v.conversa.parou = f.ocupado && desta, inicio
		if desta {
			v.conversa.parou = f.turno
		}
	}
	avisar, parou := false, time.Time{} // parou: a última olhada de quem subiu com ele parado
	if err == nil {
		v.conf.tam, v.conf.faltam, v.conf.erro = c.tam, max(c.faltam-1, 0), ""
		if a.Papel == "ajudante" && c.faltam == 1 && v.pronto && !v.conversa.ouvido && !v.conversa.ocupado && !fins[""].turno.Before(inicio) {
			parou = v.conversa.parou
		}
	} else { // sem ler, não se confia: tenta de novo na próxima
		avisar = err.Error() != v.conf.erro
		v.conf.erro = err.Error()
	}
	n.vigiar(e, id, v)
	mudou, guardar := v.pendencia() != antes, !slices.Equal(tinha, v.dialogos)
	n.trava.Unlock()
	if guardar {
		n.guardarDialogos(e, a, v)
	}
	if avisar {
		n.eventoAgente(e, a, "conferir", err)
	}
	if !parou.IsZero() {
		n.recuperarParada(e, a, v, parou)
	}
	if mudou {
		n.publicar(Evento{Tipo: "espera", WS: e.ID, Agente: id})
	}
}

// ---------- o servidor subiu com o agente já vivo ----------

var reMarca = regexp.MustCompile(`ab=([0-9a-f]{8})`)

// sinaisDe: a marca que os hooks desta abertura levam, e se algum SessionStart dela já chegou. O settings.json é gravado
// a cada abertura, logo depois da linha da sessão, que o SessionStart atualiza.
func (e *espaco) sinaisDe(a RegAgente) (marca string, pronto bool) {
	dir, err := e.dirAgente(a)
	if err != nil {
		return "", false
	}
	arq := filepath.Join(dir, "settings.json")
	b, err := os.ReadFile(arq)
	if errors.Is(err, os.ErrNotExist) { // o do Codex não tem: a marca dele vai no ambiente
		arq = filepath.Join(dir, "comando.json")
		b, err = os.ReadFile(arq)
	}
	m := reMarca.FindSubmatch(b)
	if err != nil || m == nil {
		return "", false
	}
	st, err := os.Stat(arq)
	s, erroSessao := e.reg.UltimaSessao(a.ID)
	aberta, erroHora := time.Parse(time.RFC3339, s.AbertaEm)
	return string(m[1]), errors.Join(err, erroSessao, erroHora) == nil && aberta.After(st.ModTime())
}

// recuperar refaz o que o servidor anterior sabia do agente: os diálogos, a parada pelo limite e a chave dele.
func (n *Nucleo) recuperar(e *espaco, a RegAgente, v *aberturaAgente) {
	marca, pronto := e.sinaisDe(a)
	guardados, err := e.dialogosGuardados(a, marca)
	if err != nil { // sem eles, vale o que a transcrição disser
		n.eventoAgente(e, a, "dialogos", err)
	}
	g := n.recuperarAcesso(e, a, marca)
	n.trava.Lock()
	v.marca, v.pronto, v.acesso = marca, pronto, g
	if a.Estado == estadoVivo { // quem ainda abre não chamou o Claude: os sinais dele virão todos para cá
		v.conf.faltam, v.dialogos = olhadasAoSubir, guardados
	}
	n.trava.Unlock()
	if a.Estado == estadoVivo {
		n.vigiarInicio(e, a, v)
	}
	n.conferir(e, a.ID, v)
	n.recuperarLimite(e, a, v) // depois do conferir, que diz se o turno acabou
}
