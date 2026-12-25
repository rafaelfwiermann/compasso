package main

// A conversa de um agente em itens prontos para a tela (GET /api/conversa), lida da transcrição da sessão. Só este
// arquivo, o conversa_texto.go, o conferir.go e o limite.go conhecem o formato dos registros: ele é interno do Claude Code.

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	esperaConversa = 25 * time.Second
	olharConversa  = 250 * time.Millisecond // de quanto em quanto se procura novidade durante a espera
	maxItens       = 200                    // por resposta; o resto vem com depois ou antes
	maxInicio      = 200                    // letras do recebida.inicio
	maxResumo      = 200
	atrasoArquivo  = 5 * time.Second // a transcrição pode atrasar em relação ao Stop
	linhasConferir = 200             // do fim do arquivo, à procura da resposta do turno que acabou
)

type itemConversa struct {
	ID      string   `json:"id"` // uso e uso-fim: o mesmo id liga os dois
	Tipo    string   `json:"tipo"`
	Em      string   `json:"em"`
	Texto   string   `json:"texto,omitempty"`
	Colado  []string `json:"colado,omitempty"` // no texto fica "[Texto colado 1]" no lugar de cada um
	Imagens int      `json:"imagens,omitempty"`
	Nome    string   `json:"nome,omitempty"`
	Resumo  string   `json:"resumo,omitempty"`
	Erro    bool     `json:"erro,omitempty"`
	Espera  bool     `json:"espera,omitempty"` // no uso-fim: recusada porque ainda não é a hora (aindaNao), e não falha
}

// filaVolta é só daqui: o dono puxou a fila de volta para a caixa.
const filaVolta = "fila-volta"

type recebidaConversa struct {
	N      int    `json:"n"`
	Inicio string `json:"inicio"`
}

type paginaConversa struct {
	Itens    []itemConversa   `json:"itens"`
	Depois   string           `json:"depois"`
	Antes    string           `json:"antes"`
	Ocupado  bool             `json:"ocupado"`
	Recebida recebidaConversa `json:"recebida"`
	Aviso    string           `json:"aviso"`
}

// ---------- registros da transcrição ----------

type registroConversa struct {
	Type, Subtype, Operation, Timestamp, PromptSource string
	IsMeta, IsSidechain, IsCompactSummary             bool
	IsAPIErrorMessage                                 bool `json:"isApiErrorMessage"`
	Origin                                            struct{ Kind string }
	Message                                           struct {
		ID      string
		Content json.RawMessage
	}
	ToolUseID  string          // call-started
	Input      json.RawMessage // call-started
	Content    json.RawMessage // queue-operation e system
	Attachment struct {
		Type, CommandMode string
		IsMeta            bool
		Origin            struct{ Kind string }
		Prompt            json.RawMessage
	}
}

type blocoConversa struct {
	Type, Text, ID, Name string
	Input                map[string]json.RawMessage
	ToolUseID            string          `json:"tool_use_id"`
	IsError              bool            `json:"is_error"`
	Content              json.RawMessage // do tool_result
}

// naoLidos: o que não virou item, para o log dizer por que a conversa não foi lida.
type naoLidos struct {
	quebradas int
	ignorados map[string]int // por tipo
}

func (c *naoLidos) ignorar(tipo string) {
	if c.ignorados == nil {
		c.ignorados = map[string]int{}
	}
	c.ignorados[tipo]++
}

var (
	reColado    = regexp.MustCompile(`(?s)<pasted_content id="([^"]*)">\n?(.*?)\n?</pasted_content(?: id="([^"]*)")?>`)
	reComando   = regexp.MustCompile(`(?s)<command-name>(.*?)</command-name>`)
	reArgs      = regexp.MustCompile(`(?s)<command-args>(.*?)</command-args>`)
	reBash      = regexp.MustCompile(`(?s)^<bash-input>(.*?)</bash-input>`)
	reSumario   = regexp.MustCompile(`(?s)<summary>(.*?)</summary>`)
	reCompasso  = regexp.MustCompile(`(?s)Aviso do compasso \(não é erro\):\s*(.*?)\s*(?:</|$)`)
	reMarcas    = regexp.MustCompile(`</?[a-z-]+(?: [^>]*)?>`)
	automaticos = []string{"<task-notification", "<cross-session-message"}
)

// automatico: mensagem que o Claude Code põe na fila sozinho, e não o dono.
func automatico(texto string) bool {
	t := strings.TrimSpace(texto)
	return continuacaoLimite(t) || slices.ContainsFunc(automaticos, func(p string) bool { return strings.HasPrefix(t, p) })
}

// blocosDe aceita as duas formas do conteúdo: um texto ou uma lista de blocos.
func blocosDe(j json.RawMessage) ([]blocoConversa, error) {
	if len(j) == 0 || string(j) == "null" {
		return nil, nil
	}
	if j[0] == '"' {
		var s string
		err := json.Unmarshal(j, &s)
		return []blocoConversa{{Type: "text", Text: s}}, err
	}
	var bs []blocoConversa
	err := json.Unmarshal(j, &bs)
	return bs, err
}

// falaDe junta os textos e conta as imagens (o conteúdo delas não sai daqui).
func falaDe(bs []blocoConversa) (texto string, imagens int) {
	var ts []string
	for _, b := range bs {
		switch b.Type {
		case "text":
			ts = append(ts, b.Text)
		case "image":
			imagens++
		}
	}
	return strings.Join(ts, "\n"), imagens
}

// soAnexo: anexo que não é mensagem (saída de hook, quase todo o arquivo), visto sem decodificar. Aspas dentro de texto vêm
// escapadas, então as chaves procuradas só aparecem quando existem mesmo; na dúvida o registro é decodificado.
func soAnexo(l []byte) bool {
	return bytes.Contains(l, []byte(`"type":"attachment"`)) && !bytes.Contains(l, []byte(`"message"`)) &&
		!bytes.Contains(l, []byte(`"queued_command"`)) && !bytes.Contains(l, []byte(`"operation"`))
}

// itensDaLinha: os itens de um registro. id é a posição dele, que não muda entre leituras.
func itensDaLinha(id string, l []byte, c *naoLidos) []itemConversa {
	if len(bytes.TrimSpace(l)) == 0 || soAnexo(l) {
		return nil
	}
	var r registroConversa
	if err := json.Unmarshal(l, &r); err != nil {
		c.quebradas++
		return nil
	}
	if r.IsSidechain {
		return nil
	}
	conteudo := r.Content
	switch r.Type {
	case "user", "assistant":
		conteudo = r.Message.Content
	case "attachment":
		conteudo = r.Attachment.Prompt
		if r.Attachment.Type != "queued_command" {
			return nil
		}
	case "queue-operation":
	case "system":
		if r.Subtype != "local_command" {
			return nil
		}
	default:
		c.ignorar(r.Type)
		return nil
	}
	bs, err := blocosDe(conteudo)
	if err != nil {
		c.quebradas++
		return nil
	}
	base := itemConversa{ID: id, Em: r.Timestamp}
	switch r.Type {
	case "assistant":
		return itensAssistente(base, bs, r.IsAPIErrorMessage)
	case "queue-operation":
		return itensFila(base, bs, r.Operation)
	case "attachment":
		a := r.Attachment
		origem := a.Origin.Kind
		if origem == "" && a.CommandMode != "prompt" {
			origem = cmp.Or(a.CommandMode, "sistema")
		}
		return itensFala(base, bs, origem, a.IsMeta, true)
	case "system":
		return itensComando(base, bs)
	}
	if r.IsCompactSummary {
		base.Tipo = "resumo"
		base.Texto, _ = falaDe(bs)
		return []itemConversa{base}
	}
	var itens []itemConversa
	for _, b := range bs {
		if b.Type == "tool_result" { // a saída da ferramenta não sai daqui
			espera := b.IsError && recusaEsperada(b.Content)
			itens = append(itens, itemConversa{ID: b.ToolUseID, Tipo: "uso-fim", Em: r.Timestamp, Erro: b.IsError && !espera, Espera: espera})
		}
	}
	if len(itens) > 0 {
		return itens
	}
	origem := r.Origin.Kind
	if origem == "" && r.PromptSource == "system" {
		origem = "sistema"
	}
	return itensFala(base, bs, origem, r.IsMeta, r.PromptSource != "")
}

func itensAssistente(base itemConversa, bs []blocoConversa, erro bool) (itens []itemConversa) {
	for i, b := range bs {
		it := base
		it.ID = fmt.Sprintf("%s:%d", base.ID, i)
		switch {
		case b.Type == "text" && strings.TrimSpace(b.Text) != "":
			it.Tipo, it.Texto, it.Erro = "resposta", b.Text, erro
		case b.Type == "tool_use":
			it.ID, it.Tipo, it.Nome, it.Resumo = cmp.Or(b.ID, it.ID), "uso", b.Name, resumoUso(b.Input)
		default:
			continue
		}
		itens = append(itens, it)
	}
	return itens
}

// itensFila: o enqueue sem texto é o caminho normal de qualquer mensagem, e não diz nada ao dono.
func itensFila(base itemConversa, bs []blocoConversa, operacao string) []itemConversa {
	texto, _ := falaDe(bs)
	switch {
	case operacao == "popAll":
		base.Tipo = filaVolta
	case operacao == "enqueue" && strings.TrimSpace(texto) != "" && !automatico(texto):
		base.Tipo = "fila"
		base.Texto, base.Colado = separarColado(texto)
	default:
		return nil
	}
	return []itemConversa{base}
}

// itensFala: o que entrou como mensagem. digitada = o registro diz que veio da caixa; sem isso, as marcas de comando valem.
func itensFala(base itemConversa, bs []blocoConversa, origem string, meta, digitada bool) []itemConversa {
	texto, imagens := falaDe(bs)
	nossa := strings.HasPrefix(texto, "Voce e o ") && strings.Contains(texto, chamadaInicial) // a pergunta inicial do ajudante
	abertura := reAbertura.MatchString(strings.TrimSpace(texto))                              // a pergunta inicial do orquestrador
	if nossa || abertura || origem != "" && origem != "human" {
		base.Tipo, base.Nome, base.Resumo = "aviso", origem, resumoAviso(texto)
		if nossa || reCompasso.MatchString(texto) {
			base.Nome = "compasso"
		}
		if abertura {
			base.Nome, base.Resumo = "compasso", resumoAbertura(texto)
		}
		return []itemConversa{base}
	}
	if meta { // instrução de skill, medida de imagem: não é conversa
		return nil
	}
	if origem == "" && strings.HasPrefix(texto, "[Request interrupted by user") {
		base.Tipo = "interrompida"
		return []itemConversa{base}
	}
	if !digitada && strings.HasPrefix(texto, "<") {
		if itens := itensComando(base, bs); itens != nil || origem == "" {
			return itens
		}
	}
	if strings.TrimSpace(texto) == "" && imagens == 0 {
		return nil
	}
	base.Tipo, base.Imagens = "dono", imagens
	base.Texto, base.Colado = separarColado(texto)
	return []itemConversa{base}
}

// itensComando: /comando ou !comando. A saída deles é ignorada, como a das ferramentas.
func itensComando(base itemConversa, bs []blocoConversa) []itemConversa {
	texto, _ := falaDe(bs)
	base.Tipo = "comando"
	if m := reBash.FindStringSubmatch(texto); m != nil {
		base.Nome, base.Texto = "!", m[1]
		return []itemConversa{base}
	}
	m := reComando.FindStringSubmatch(texto)
	if m == nil || !strings.HasPrefix(texto, "<command-") {
		return nil
	}
	base.Nome = m[1]
	if a := reArgs.FindStringSubmatch(texto); a != nil {
		base.Texto = a[1]
	}
	return []itemConversa{base}
}

func separarColado(texto string) (string, []string) {
	var colado []string
	texto = reColado.ReplaceAllStringFunc(texto, func(s string) string {
		colado = append(colado, reColado.FindStringSubmatch(s)[2])
		return fmt.Sprintf("[Texto colado %d]", len(colado))
	})
	return texto, colado
}

// resumoUso: o campo que melhor diz o que a ferramenta fez. A descrição vem antes do comando, que pode ter segredo.
func resumoUso(in map[string]json.RawMessage) string {
	var perguntas []struct{ Question string }
	if json.Unmarshal(in["questions"], &perguntas) == nil && len(perguntas) > 0 {
		return umaLinha(perguntas[0].Question, maxResumo)
	}
	for _, k := range []string{"description", "file_path", "notebook_path", "pattern", "query", "url", "skill", "command", "id"} {
		var s string
		if json.Unmarshal(in[k], &s) == nil && strings.TrimSpace(s) != "" {
			return umaLinha(s, maxResumo)
		}
	}
	return ""
}

// semFilaEntregue tira a "fila" que já virou mensagem (o texto é o único elo entre os dois registros) ou que voltou à caixa.
func semFilaEntregue(itens []itemConversa) []itemConversa {
	fora := map[int]bool{}
	for i, it := range itens {
		if it.Tipo != "dono" && it.Tipo != "comando" && it.Tipo != filaVolta {
			continue
		}
		for j := range i {
			f := itens[j]
			if f.Tipo != "fila" || fora[j] {
				continue
			}
			if it.Tipo == filaVolta {
				fora[j] = true
			} else if f.Texto == it.Texto && slices.Equal(f.Colado, it.Colado) ||
				it.Tipo == "comando" && strings.TrimSpace(f.Texto) == strings.TrimSpace(it.Nome+" "+it.Texto) {
				fora[j] = true
				break // duas iguais na fila: cada entrega tira uma
			}
		}
	}
	fica := make([]itemConversa, 0, len(itens)) // nunca nil: a tela recebe [] e não null
	for i, it := range itens {
		if !fora[i] && it.Tipo != filaVolta {
			fica = append(fica, it)
		}
	}
	return fica
}

// ---------- ler o arquivo ----------

// linhasDeTras chama f com cada linha completa antes de fim, da última para a primeira, até f devolver false. O que vem
// depois da última quebra ainda está sendo escrito e fica de fora.
func linhasDeTras(r io.ReaderAt, fim int64, f func(pos int64, l []byte) bool) error {
	var buf []byte
	aparado := false
	for ini, bloco := fim, int64(1<<20); ini > 0; {
		k := min(bloco, ini)
		novo := make([]byte, k+int64(len(buf)))
		if _, err := r.ReadAt(novo[:k], ini-k); err != nil {
			return err
		}
		copy(novo[k:], buf)
		buf, ini = novo, ini-k
		if !aparado {
			i := bytes.LastIndexByte(buf, '\n')
			buf = buf[:i+1]
			aparado = i >= 0
		}
		for len(buf) > 0 {
			i := bytes.LastIndexByte(buf[:len(buf)-1], '\n')
			if i < 0 && ini > 0 { // o começo da linha está no bloco anterior
				break
			}
			if !f(ini+int64(i+1), buf[i+1:len(buf)-1]) {
				return nil
			}
			buf = buf[:i+1]
		}
		if int64(len(buf)) >= bloco { // linha enorme (imagem): blocos maiores, para não recopiar muitas vezes
			bloco *= 2
		}
	}
	return nil
}

// linhasAdiante chama f com cada linha completa a partir de ini, até f devolver false; prox é o byte da linha seguinte.
func linhasAdiante(r io.ReaderAt, ini, fim int64, f func(pos int64, l []byte) bool) error {
	b := bufio.NewReaderSize(io.NewSectionReader(r, ini, max(fim-ini, 0)), 64<<10)
	for {
		l, err := b.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if !f(ini, l[:len(l)-1]) {
			return nil
		}
		ini += int64(len(l))
	}
}

// ---------- posição e sessões ----------

// posConversa vai e volta pela tela como texto fechado: sessão:byte, e no depois também o estado que a tela já conhece
// (sem ele, um "ocupado" que mudasse entre dois pedidos só apareceria no fim da espera).
type posConversa struct {
	sessao string // "" = o agente ainda não tinha sessão
	byte   int64
	estado string
}

func (p posConversa) String() string {
	s := fmt.Sprintf("%s:%d", p.sessao, p.byte)
	if p.estado != "" {
		s += ":" + p.estado
	}
	return s
}

func lerPosConversa(s string) (p posConversa, err error) {
	ps := strings.Split(s, ":")
	if len(ps) == 2 || len(ps) == 3 {
		p.sessao = ps[0]
		if p.byte, err = strconv.ParseInt(ps[1], 10, 64); err == nil && p.byte >= 0 {
			if len(ps) == 3 {
				p.estado = ps[2]
			}
			return p, nil
		}
	}
	return p, errors.New("posição da conversa inválida")
}

// leitorConversa lê as sessões de um agente como uma conversa só, da mais velha para a atual.
type leitorConversa struct {
	dir string // onde fica a cópia do compasso
	ss  []RegSessao
	naoLidos
}

func (e *espaco) leitorConversa(a RegAgente) (*leitorConversa, error) {
	ss, err := e.reg.Sessoes(a.ID)
	if err != nil {
		return nil, err
	}
	ss = slices.DeleteFunc(ss, func(s RegSessao) bool { return s.Transcricao == "" }) // o SessionStart não chegou
	slices.SortStableFunc(ss, func(x, y RegSessao) int {                              // a mesma ordem da UltimaSessao
		tx, _ := time.Parse(time.RFC3339, x.AbertaEm)
		ty, _ := time.Parse(time.RFC3339, y.AbertaEm)
		return tx.Compare(ty)
	})
	return &leitorConversa{dir: e.dir, ss: ss}, nil
}

// achar: -1 = de antes da primeira sessão. Sessão que não é deste agente é recusada.
func (l *leitorConversa) achar(p posConversa) (int, error) {
	if p.sessao == "" {
		return -1, nil
	}
	i := slices.IndexFunc(l.ss, func(s RegSessao) bool { return s.SessionID == p.sessao })
	if i < 0 {
		return 0, errors.New("a posição é de uma sessão que não é deste agente")
	}
	return i, nil
}

// abrir devolve a transcrição ou, se o Claude Code já a apagou, a cópia do compasso; nil = não há nenhuma das duas.
func (l *leitorConversa) abrir(k int) (*os.File, int64, error) {
	s := l.ss[k]
	f, err := os.Open(s.Transcricao)
	if errors.Is(err, os.ErrNotExist) && s.Copia != "" {
		f, err = os.Open(filepath.Join(l.dir, s.Copia))
	}
	if errors.Is(err, os.ErrNotExist) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, fmt.Errorf("abrir a conversa: %w", err)
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, 0, fmt.Errorf("abrir a conversa: %w", err)
	}
	return f, st.Size(), nil
}

func (l *leitorConversa) itens(k int, pos int64, linha []byte) []itemConversa {
	return itensDaLinha(posConversa{sessao: l.ss[k].SessionID, byte: pos}.String(), linha, &l.naoLidos)
}

func (l *leitorConversa) novaSessao(k int) itemConversa {
	s := l.ss[k]
	it := itemConversa{ID: s.SessionID + ":inicio", Tipo: "nova-sessao", Em: s.AbertaEm}
	if s.Origem == "resume" || s.Origem == "compact" { // aberta_em passou a ser a hora da retomada
		it.Em = ""
	}
	return it
}

// paraTras lê da posição (em -1 = o fim) para trás. antes "" = chegou ao começo; fim = depois da última linha
// completa da sessão k.
func (l *leitorConversa) paraTras(k int, em int64) (itens []itemConversa, antes string, fim int64, err error) {
	for primeira := k; k >= 0; k, em = k-1, -1 {
		f, tam, err := l.abrir(k)
		if err != nil {
			return nil, "", 0, err
		}
		parou := int64(0)
		if f != nil {
			if em < 0 || em > tam {
				em = tam
			}
			vista := false
			err = linhasDeTras(f, em, func(pos int64, linha []byte) bool {
				if k == primeira && !vista {
					fim, vista = pos+int64(len(linha))+1, true
				}
				novos := l.itens(k, pos, linha)
				slices.Reverse(novos)
				itens = append(itens, novos...)
				parou = pos
				return len(itens) < maxItens
			})
			f.Close()
			if err != nil {
				return nil, "", 0, fmt.Errorf("ler a conversa: %w", err)
			}
		}
		if parou > 0 {
			antes = posConversa{sessao: l.ss[k].SessionID, byte: parou}.String()
			break
		}
		if k > 0 {
			itens = append(itens, l.novaSessao(k))
		}
	}
	slices.Reverse(itens)
	return itens, antes, fim, nil
}

// adiante lê o que há depois da posição, passando para a sessão seguinte quando uma acaba.
func (l *leitorConversa) adiante(k int, em int64) (itens []itemConversa, _ int, _ int64, err error) {
	for {
		if k >= 0 {
			f, tam, err := l.abrir(k)
			if err != nil {
				return nil, 0, 0, err
			}
			if f != nil {
				em = min(em, tam) // a cópia devolvida ao lugar pode ser mais curta: o que vier depois dela é novo
				err = linhasAdiante(f, em, tam, func(pos int64, linha []byte) bool {
					itens = append(itens, l.itens(k, pos, linha)...)
					em = pos + int64(len(linha)) + 1
					return len(itens) < maxItens
				})
				f.Close()
				if err != nil {
					return nil, 0, 0, fmt.Errorf("ler a conversa: %w", err)
				}
			}
		}
		if len(itens) >= maxItens || k >= len(l.ss)-1 {
			return itens, k, em, nil
		}
		k, em = k+1, 0
		if k > 0 {
			itens = append(itens, l.novaSessao(k))
		}
	}
}

// ---------- o turno, visto pelos hooks ----------

// turnoConversa fica na abertura do agente, com a trava na mão. Só em memória.
type turnoConversa struct {
	ocupado  bool
	ouvido   bool // um hook já disse; antes disso, depois de o servidor subir, vale a transcrição
	recebida recebidaConversa
	desde    time.Time // o começo do turno; zero = de antes de o servidor subir
	acabou   time.Time // Stop com texto que ainda não se achou na transcrição; zero = nada a conferir
	parou    time.Time // o fim do último turno ou, sem nenhum, a abertura; zero = não se sabe
}

func (t *turnoConversa) sinal(h sinalHook, em time.Time) {
	if h.Subagente != "" {
		return
	}
	if t.ocupado || t.parou.IsZero() {
		t.parou = em // só vale com ocupado falso
	}
	switch h.Evento {
	case "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse":
		if !t.ocupado {
			t.ocupado, t.desde, t.acabou = true, em, time.Time{}
		}
		t.ouvido = true
		if h.Evento == "UserPromptSubmit" && !automatico(h.Prompt) { // o aviso automático apagaria a confirmação do dono
			t.recebida.N++
			t.recebida.Inicio = h.Prompt
			if r := []rune(h.Prompt); len(r) > maxInicio {
				t.recebida.Inicio = string(r[:maxInicio])
			}
		}
	case "Stop":
		// sem o começo do turno (o servidor reiniciou) não dá para saber qual resposta procurar
		if s := string(h.Final); t.ocupado && !t.desde.IsZero() && s != "" && s != "null" && s != `""` {
			t.acabou = em
		}
		t.ocupado, t.ouvido = false, true
	case "StopFailure", "Interrupt", "SessionEnd": // o SessionStart não: o /compact automático o manda no meio do turno
		t.ocupado, t.ouvido = false, true
	}
}

func (n *Nucleo) turnoConversa(e *espaco, id int64) (vivo bool, t turnoConversa) {
	a, err := e.reg.Agente(id)
	v := n.abertura(e, id)
	n.trava.Lock()
	defer n.trava.Unlock()
	return err == nil && a.Estado == estadoVivo, v.conversa
}

// temResposta: há resposta escrita desde então. Hora que não se entende conta como sim: o texto foi lido.
func temResposta(itens []itemConversa, desde time.Time) bool {
	return slices.ContainsFunc(itens, func(it itemConversa) bool {
		em, err := time.Parse(time.RFC3339, it.Em)
		return it.Tipo == "resposta" && (err != nil || !em.Before(desde))
	})
}

// formatoMudou: o Stop trouxe um texto final que a leitura não acha, passado o atraso normal do arquivo.
func (n *Nucleo) formatoMudou(e *espaco, a RegAgente, l *leitorConversa, t turnoConversa) (bool, error) {
	if t.acabou.IsZero() || len(l.ss) == 0 {
		return false, nil
	}
	k := len(l.ss) - 1
	f, tam, err := l.abrir(k)
	if f == nil {
		return false, err
	}
	defer f.Close()
	achou, linhas := false, 0
	so := leitorConversa{ss: l.ss} // conta só este pedaço
	err = linhasDeTras(f, tam, func(pos int64, linha []byte) bool {
		linhas++
		achou = temResposta(so.itens(k, pos, linha), t.desde)
		return !achou && linhas < linhasConferir
	})
	if err != nil {
		return false, fmt.Errorf("ler a conversa: %w", err)
	}
	if !achou {
		return time.Since(t.acabou) > atrasoArquivo, nil
	}
	v := n.abertura(e, a.ID)
	n.trava.Lock()
	defer n.trava.Unlock()
	if v.conversa.acabou.Equal(t.acabou) {
		v.conversa.acabou = time.Time{}
	}
	return false, nil
}

// ---------- a rota ----------

// conversa responde na hora, menos com depois: aí espera até o prazo por item novo ou mudança de estado.
func (n *Nucleo) conversa(ctx context.Context, e *espaco, a RegAgente, depois, antes string, prazo time.Duration) (p paginaConversa, err error) {
	if depois != "" && antes != "" {
		return p, errors.New("mande depois ou antes, não os dois")
	}
	var pos posConversa
	if s := depois + antes; s != "" {
		if pos, err = lerPosConversa(s); err != nil {
			return p, err
		}
	}
	fim := time.NewTimer(prazo)
	defer fim.Stop()
	olhar := time.NewTicker(olharConversa)
	defer olhar.Stop()
	formato, acabou := false, false
	for {
		l, err := e.leitorConversa(a)
		if err != nil {
			return p, err
		}
		k, err := l.achar(pos)
		if err != nil {
			return p, err
		}
		vivo, t := n.turnoConversa(e, a.ID)
		var itens []itemConversa
		p = paginaConversa{Ocupado: vivo && t.ocupado, Recebida: t.recebida}
		switch {
		case antes != "":
			itens, p.Antes, _, err = l.paraTras(k, pos.byte)
			// na página antiga não se vê a entrega, que está mais à frente: fila de lá é passado
			itens = slices.DeleteFunc(itens, func(it itemConversa) bool { return it.Tipo == "fila" })
		case depois != "":
			itens, k, pos.byte, err = l.adiante(k, pos.byte)
		default:
			k = len(l.ss) - 1
			itens, p.Antes, pos.byte, err = l.paraTras(k, -1)
		}
		if err != nil {
			return p, err
		}
		if k >= 0 {
			pos.sessao = l.ss[k].SessionID
		}
		p.Itens = semFilaEntregue(itens)
		if !formato { // a conferência relê o fim do arquivo: depois de avisar, só no próximo pedido
			if formato, err = n.formatoMudou(e, a, l, t); err != nil {
				return p, err
			}
			if formato && !strings.HasSuffix(pos.estado, "formato") {
				n.evento(e.Caminho, map[string]any{"ev": "agente", "acao": "conversa_formato", "agente": a.SessaoNome,
					"quebradas": l.quebradas, "ignorados": l.ignorados})
			}
		}
		if p.Aviso, err = l.aviso(formato); err != nil {
			return p, err
		}
		if antes != "" {
			return p, nil
		}
		estado := fmt.Sprintf("%t.%d.%s", p.Ocupado, p.Recebida.N, p.Aviso)
		p.Depois = posConversa{pos.sessao, pos.byte, estado}.String()
		if depois == "" || len(p.Itens) > 0 || estado != pos.estado || acabou {
			return p, nil
		}
		select {
		case <-olhar.C:
		case <-fim.C:
			acabou = true // uma última olhada
		case <-ctx.Done():
			return p, ctx.Err()
		case <-n.ctx.Done():
			return p, nil
		}
	}
}

func (l *leitorConversa) aviso(formato bool) (string, error) {
	if formato {
		return "formato", nil
	}
	if len(l.ss) == 0 {
		return "sem-arquivo", nil
	}
	f, _, err := l.abrir(len(l.ss) - 1)
	if f == nil {
		return "sem-arquivo", err
	}
	return "", f.Close()
}

func (n *Nucleo) conversaHTTP(w http.ResponseWriter, r *http.Request) {
	e, a, ok := n.agenteDaURL(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	p, err := n.conversa(r.Context(), e, a, q.Get("depois"), q.Get("antes"), esperaConversa)
	if r.Context().Err() != nil { // quem pediu já foi
		return
	}
	responder(w, p, err)
}
