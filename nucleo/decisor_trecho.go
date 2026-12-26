package main

// O que sai do computador para o decisor: título, objetivo, "Fazer" e nomes de arquivo da task, sem caminho. O Contexto e o
// resto do task.md nunca entram. Trecho com cara de dado pessoal ou de senha não é enviado. Só funções puras.

import (
	"net/netip"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const (
	maxTrechoTitulo, maxTrecho = 200, 1200 // letras; o segundo é do objetivo e do "Fazer", cada um
	maxTrechoArquivos          = 20
)

// trechoTask vai inteiro no pedido ao serviço.
type trechoTask struct {
	Titulo   string   `json:"titulo,omitempty"`
	Objetivo string   `json:"objetivo,omitempty"`
	Fazer    string   `json:"fazer,omitempty"`
	Arquivos []string `json:"arquivos,omitempty"`
}

var (
	rePrimeiroTitulo = regexp.MustCompile(`\A\s*#[ \t]+(.*)`)
	reCodigoTask     = regexp.MustCompile(`^(?i:task[ \t]+)?(?:\d{3}[\w-]*)?[ \t—–:-]*`) // sai: o código traz palavras do pedido
	reQualquerTitulo = regexp.MustCompile(`(?m)^[ \t]*#{1,6}[ \t]`)
	reObjetivo       = regexp.MustCompile(`(?im)^#{1,6}[ \t]*objetivo\b.*$`)
	reEscopo         = regexp.MustCompile(`(?im)^#{1,6}[ \t]*escopo\b.*$`)
	// "- Fazer: x", "**Fazer:** x", "### Fazer" ou "## O que fazer"
	reFazer    = regexp.MustCompile(`(?im)^[ \t]*(?:[-*][ \t]+|#{1,6}[ \t]+)?\**(?:o que[ \t]+)?fazer\b[ \t]*:?\**[ \t]*:?`)
	reNaoFazer = regexp.MustCompile(`(?im)^[ \t]*(?:[-*][ \t]+|#{1,6}[ \t]+)?\**n(?:ã|a)o[ \t]+(?:fazer|mexer)\b`)

	reLink        = regexp.MustCompile(`[A-Za-z][A-Za-z0-9+.-]*://\S+`)
	reEntreAspas  = regexp.MustCompile("`[^`\n]*`|\"[^\"\n]*\"")
	rePalavra     = regexp.MustCompile("[^\\s,;()\"'`]+")
	reCaminhoNorm = regexp.MustCompile(`^([A-Za-z]:|~|\.{0,2})/`)
)

// cortarEm corta s no primeiro lugar em que re casa.
func cortarEm(s string, re *regexp.Regexp) string {
	if i := re.FindStringIndex(s); i != nil {
		return s[:i[0]]
	}
	return s
}

// fazerDe: o que vem depois de "Fazer", até "NÃO fazer" ou o próximo título. Fora do Escopo, só vale como título.
func fazerDe(task string) string {
	s := secao(task, reEscopo)
	i := reFazer.FindStringIndex(s)
	if i == nil {
		s = task
		for _, x := range reFazer.FindAllStringIndex(task, -1) {
			if strings.HasPrefix(task[x[0]:], "#") {
				i = x
				break
			}
		}
	}
	if i == nil {
		return ""
	}
	return cortarEm(cortarEm(s[i[1]:], reNaoFazer), reQualquerTitulo)
}

// semCaminhos deixa só o nome do arquivo; pasta e link somem, porque podem dizer o nome de alguém ou de um cliente.
// shortcut: pasta com espaço, sem aspas nem crases, perde só a parte antes do espaço; trocar se aparecer nome assim num trecho.
func semCaminhos(s string) string {
	nome := func(p string) string {
		b := filepath.Base(p)
		if reExtensao.MatchString(b) {
			return b
		}
		return "(pasta)"
	}
	s = reLink.ReplaceAllString(s, "(link)")
	s = reEntreAspas.ReplaceAllStringFunc(s, func(x string) string {
		if dentro := strings.TrimRight(x[1:len(x)-1], ` .\`); strings.Contains(dentro, `\`) {
			return nome(dentro)
		}
		return x
	})
	return rePalavra.ReplaceAllStringFunc(s, func(x string) string {
		p := strings.TrimRight(x, ".:!?*")
		if strings.Contains(p, `\`) || reCaminhoNorm.MatchString(p) || strings.Contains(p, "/") && reExtensao.MatchString(p) {
			return nome(p) + x[len(p):]
		}
		return x
	})
}

// trechoDaTask: motivo = por que não pode ser enviado ("" = pode). O dado pessoal é procurado no texto inteiro, antes de
// cortar e de tirar os caminhos: meio e-mail também não sai.
func trechoDaTask(task, raiz string) (t trechoTask, motivo string) {
	titulo := ""
	if m := rePrimeiroTitulo.FindStringSubmatch(task); m != nil {
		titulo = reCodigoTask.ReplaceAllString(m[1], "")
	}
	objetivo, fazer := cortarEm(secao(task, reObjetivo), reQualquerTitulo), fazerDe(task)
	for _, a := range ondeMexer(task, raiz) {
		if b := filepath.Base(a); reExtensao.MatchString(b) && !slices.Contains(t.Arquivos, b) && len(t.Arquivos) < maxTrechoArquivos {
			t.Arquivos = append(t.Arquivos, b)
		}
	}
	if achou := dadoPessoal(strings.Join([]string{titulo, objetivo, fazer, strings.Join(t.Arquivos, "\n")}, "\n")); achou != "" {
		return trechoTask{}, "o título, o objetivo, o Fazer ou um nome de arquivo da task tem " + achou + ", e por isso nada foi enviado"
	}
	t.Titulo, t.Objetivo, t.Fazer = umaLinha(semCaminhos(titulo), maxTrechoTitulo), umaLinha(semCaminhos(objetivo), maxTrecho), umaLinha(semCaminhos(fazer), maxTrecho)
	if t.Objetivo+t.Fazer == "" {
		return trechoTask{}, "a task está fora do modelo: não achei o Objetivo nem o Fazer"
	}
	return t, ""
}

// ---------- dado pessoal e segredo ----------

var pessoais = []struct {
	nome string
	re   *regexp.Regexp
}{
	{"um texto de conexão", regexp.MustCompile(`(?i)[a-z][a-z0-9+.-]*://[^\s/@]+@|\bjdbc:|\b(postgres(ql)?|mysql|mariadb|mongodb(\+srv)?|redis|amqps?|firebird|mssql|sqlserver|oracle)://|` +
		`\b(server|data source|user id|uid|initial catalog|database|hostname)[ \t]*=[ \t]*[^;\s][^;\n]*;|[\w.-]+/\d{4,5}:\S`)},
	{"um e-mail", regexp.MustCompile(`[\pL\pN._%+-]+@[\pL\pN-]+(\.[\pL\pN-]+)*\.\pL{2,}`)},
	{"um CPF", regexp.MustCompile(`(^|\D)\d{3}[ .]?\d{3}[ .]?\d{3}[ .-]?\d{2}(\D|$)`)},
	{"um CNPJ", regexp.MustCompile(`(^|\D)\d{2}[ .]?\d{3}[ .]?\d{3}[ /]?\d{4}[ -]?\d{2}(\D|$)|\b[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}/[A-Z0-9]{4}-\d{2}\b`)},
	{"um IP", regexp.MustCompile(`(^|[^\d.])((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)($|[^\d.]|\.(\D|$))`)},
	{"uma senha ou token", regexp.MustCompile(`(?i)(senha|password|passwd|pwd|token|secret|segredo|api[ _-]?key|chave)[\w-]*["'\x60]?([ \t]+[\pL\pN]+){0,3}[ \t]*([:=][ \t]*\S|[ \t](é|eh|is)[ \t]+\S*\d)|` +
		`(senha|password|passwd|pwd|token)[ \t]+["'\x60]?[^\s"'\x60]*\d|\bbearer[ \t]+\S{8,}|\b(sk|pk|rk)-[\w-]{12,}|\bgh[pousr]_\w{12,}|\bgithub_pat_\w+|\bAKIA[0-9A-Z]{12,}|\bxox[a-z]-\S+|\beyJ[\w-]{12,}|-----BEGIN `)},
}

var reComprida = regexp.MustCompile(`[A-Za-z0-9_-]{32,}`)

// dadoPessoal: o nome do primeiro que achar; "" = nada. Na dúvida, acha: o alarme falso só faz o orquestrador escolher.
func dadoPessoal(s string) string {
	for _, p := range pessoais {
		if p.re.MatchString(s) {
			return p.nome
		}
	}
	for _, x := range reComprida.FindAllString(s, -1) { // sorteada: maiúscula, minúscula e número juntos
		if strings.ContainsAny(x, "0123456789") && strings.ToLower(x) != x && strings.ToUpper(x) != x {
			return "uma senha ou token"
		}
	}
	for _, x := range strings.FieldsFunc(s, func(r rune) bool {
		return !strings.ContainsRune("0123456789abcdefABCDEF:.%", r) && !(r >= 'g' && r <= 'z' || r >= 'G' && r <= 'Z')
	}) {
		if strings.Count(x, ":") > 1 && strings.ContainsAny(x, "0123456789") {
			if _, err := netip.ParseAddr(strings.TrimRight(x, ":.")); err == nil {
				return "um IP"
			}
		}
	}
	return ""
}

// dadoNasLinhas: o mesmo para o que vai da tabela.
func dadoNasLinhas(linhas []LinhaTabela) string {
	for _, l := range linhas {
		if achou := dadoPessoal(strings.Join(append([]string{l.Titulo, l.Descricao, l.NaoE}, l.Exemplos...), "\n")); achou != "" {
			return "a linha " + l.Titulo + " da tabela tem " + achou + ", e por isso nada foi enviado"
		}
	}
	return ""
}
