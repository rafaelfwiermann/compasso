package main

// Aviso do c-delegate: a task nova e uma em andamento de outra missão ativa apontam, em "Onde mexer", o mesmo arquivo.
// O texto é livre, então a leitura é cautelosa: na dúvida, não avisa. A leitura e a comparação são funções puras.

import (
	"cmp"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

var (
	reTituloOnde = regexp.MustCompile(`(?im)^#{1,6}[ \t]*onde mexer.*$`)
	reTitulo     = regexp.MustCompile(`(?m)^#{1,2}[ \t]`)
	reParenteses = regexp.MustCompile(`\([^()]*\)`)
	reNovos      = regexp.MustCompile(`(?i)arquivos? novos?|\bnovos? em\b`)
	reOracao     = regexp.MustCompile(`;|\.(\s+|$)`)
	// o que vem depois destas palavras é o que NÃO mexer, ou só ler
	reNegado = regexp.MustCompile(`(?i)(^|\s)(nunca|não|nao|sem editar|em vez de)([\s,:]|$)`)
	reTrecho = regexp.MustCompile("`[^`]*`|[^\\s,`]+")
	reArvore = regexp.MustCompile(`(?i)^.*?\\\.compasso\\(?:[^\\]+\\)*?trabalho\\[^\\]+`)
	// largas demais para dizer alguma coisa
	reLarga = regexp.MustCompile(`(?i)\\(\.compasso(\\dev)?|trabalho|missoes)$`)
	// só com uma destas uma palavra sem barra é arquivo: "e.g" e "1.1.0" não são
	reArquivo  = regexp.MustCompile(`(?i)^([\p{L}\p{N}_.+-]*[\p{L}_][\p{L}\p{N}_.+-]*\.(go|tsx?|jsx?|mjs|cjs|json|md|css|html|ps1|sql|ya?ml|toml|txt|pas|dfm|fr3|php|py|java|cs|cpp|c|h|rs|kt|vue|scss|xml|sh|bat|cmd|svg|ico|patch|mod|sum)|\.git(ignore|attributes))$`)
	reExtensao = regexp.MustCompile(`\.[A-Za-z0-9]{1,16}$`)
	reDoc      = regexp.MustCompile(`^[A-Z_]+\.md$`) // README.md e afins moram no alto, não ao lado do último citado
)

// secao: o texto do task.md sob o título, até o próximo do mesmo nível; "" = não tem.
func secao(task string, titulo *regexp.Regexp) string {
	i := titulo.FindStringIndex(task)
	if i == nil {
		return ""
	}
	return cortarEm(task[i[1]:], reTitulo)
}

// secaoOnde: o texto sob o título "Onde mexer"; "" = não tem, ou diz que é só análise.
func secaoOnde(task string) string {
	s := secao(task, reTituloOnde)
	baixo := strings.ToLower(strings.TrimLeft(s, " \t\r\n-"))
	if strings.HasPrefix(baixo, "nada") && (strings.Contains(baixo, "só análise") || strings.Contains(baixo, "só leitura")) {
		return ""
	}
	return s
}

// ondeMexer: os arquivos e pastas que a seção "Onde mexer" cita, inteiros, com "\" e sem barra no fim. raiz é a pasta do
// projeto: o caminho relativo parte dela, ou da pasta que a linha declarou ("Em X:", "Pasta de trabalho: X").
// shortcut: caminho com espaço, fora a raiz, só entre crases; e o "T\..." de apelido é ignorado. Trocar se errar avisos.
func ondeMexer(task, raiz string) []string {
	raiz = strings.TrimRight(filepath.Clean(raiz), `\`)
	s := secaoOnde(task)
	// a raiz vira "@" antes de separar as palavras: assim ela pode ter espaço
	reRaiz := regexp.MustCompile(`(?i)` + strings.ReplaceAll(regexp.QuoteMeta(raiz), `\\`, `[\\/]`) + "([\\\\/\\s`,;:)'\"]|\\.\\s|\\.?$)")
	s = reRaiz.ReplaceAllString(strings.ReplaceAll(s, "\r", ""), "@${1}")

	l := leitorOnde{raiz: raiz, secao: raiz}
	for _, linha := range strings.Split(s, "\n") {
		l.linha(linha)
	}
	return l.alvos
}

type leitorOnde struct {
	raiz, secao string // secao: a pasta que vale para as linhas seguintes
	base, antes string // da linha: a pasta declarada e o último caminho citado ("?" = um que não se sabe qual é)
	alvos       []string
}

func (l *leitorOnde) linha(linha string) {
	for reParenteses.MatchString(linha) {
		linha = reParenteses.ReplaceAllStringFunc(linha, func(p string) string {
			if reNovos.MatchString(p) {
				return " arquivos novos "
			}
			return " "
		})
	}
	l.base, l.antes = l.secao, ""
	declarou, n := "", len(l.alvos)
	for _, oracao := range reOracao.Split(linha, -1) {
		if reNegado.MatchString(oracao) {
			continue
		}
		if strings.HasPrefix(strings.TrimSpace(oracao), "Mais ") { // "Mais README.md": já não é na pasta da linha
			l.base = cmp.Or(reArvore.FindString(l.base), l.raiz)
		}
		if d := l.oracao(oracao); d != "" {
			declarou = d
		}
	}
	if declarou != "" && len(l.alvos) == n { // a linha só declarou a pasta: vale para as de baixo
		l.secao = declarou
	}
}

// oracao junta os alvos dela e devolve a pasta que ela declarou ("" = nenhuma).
func (l *leitorOnde) oracao(o string) (declarou string) {
	novos := reNovos.MatchString(o)
	for _, i := range reTrecho.FindAllStringIndex(o, -1) {
		trecho := o[i[0]:i[1]]
		doisPontos := strings.HasSuffix(trecho, ":") || strings.HasPrefix(o[i[1]:], ":")
		caminho, pasta, ok := l.caminho(strings.TrimRight(strings.Trim(trecho, "`\"'*"), ".,:!?\"'*"))
		if !ok {
			continue
		}
		if pasta && (doisPontos || strings.HasSuffix(strings.ToLower(strings.TrimRight(o[:i[0]], " `")), "pasta de trabalho:")) {
			l.base, declarou = caminho, caminho
			continue
		}
		l.antes = caminho
		if pasta {
			l.antes += `\`
		}
		// "arquivos novos em x\": a pasta inteira não é alvo
		if novos && strings.HasSuffix(strings.TrimRight(trecho, "`\"'*.,:"), `\`) || l.larga(caminho) || slices.ContainsFunc(l.alvos, func(x string) bool { return strings.EqualFold(x, caminho) }) {
			continue
		}
		l.alvos = append(l.alvos, caminho)
	}
	return declarou
}

// caminho diz se a palavra é um arquivo ou pasta, e devolve o caminho inteiro. pasta = com barra no fim ou sem extensão.
func (l *leitorOnde) caminho(p string) (inteiro string, pasta, ok bool) {
	soBarraNormal := !strings.Contains(p, `\`) && !strings.HasSuffix(p, "/") // "22/12/2026" não é pasta
	p = strings.ReplaceAll(p, "/", `\`)
	barraNoFim := strings.HasSuffix(p, `\`)
	p = strings.TrimRight(p, `\`)
	if i := strings.LastIndex(p, `\`); i >= 0 && strings.HasPrefix(p[i+1:], "*") { // pasta\*.go é a pasta
		p, barraNoFim = p[:i], true
	}
	if p == "" || strings.ContainsAny(p, `*<>|?$%`) || strings.Contains(p, "...") || strings.Contains(p, `\\`) ||
		strings.LastIndex(p, "@") > 0 && strings.HasPrefix(p, "@") {
		return "", false, false
	}
	partes := strings.Split(p, `\`)
	temExtensao := reExtensao.MatchString(partes[len(partes)-1])
	pasta = barraNoFim || !temExtensao
	base := l.base
	// relativo ao lado de um caminho de pasta de trabalho é dela, não da árvore principal
	if a := reArvore.FindString(l.antes); a != "" && strings.EqualFold(base, l.raiz) {
		base = a
	}
	switch {
	case p == "@" || strings.HasPrefix(p, `@\`):
		return l.raiz + p[1:], pasta, true
	case len(p) > 2 && p[1] == ':' && p[2] == '\\':
		return p, pasta, true
	case strings.ContainsAny(p, `:~@`) && !strings.HasPrefix(partes[0], "@"), p[0] == '\\', slices.Contains(partes, ".."):
		return "", false, false
	case len(partes) > 1:
		if pasta && soBarraNormal {
			return "", false, false
		}
		if len(partes[0]) == 1 { // "T\app": apelido de uma pasta que só o texto sabe qual é
			l.antes = "?"
			return "", false, false
		}
		// "app\README.md" numa linha que já está em ...\app
		if i := strings.LastIndex(strings.ToLower(base+`\`), `\`+strings.ToLower(partes[0])+`\`); i >= len(l.raiz) {
			base = base[:i]
		}
		return base + `\` + p, pasta, true
	case barraNoFim: // "main\"
		return base + `\` + p, true, true
	case !reArquivo.MatchString(p) || l.antes == "?",
		// já citado por inteiro: o nome solto fala dele
		slices.ContainsFunc(l.alvos, func(x string) bool { return strings.EqualFold(filepath.Base(x), p) }):
		return "", false, false
	}
	// nome solto: ao lado do último citado na linha
	dir := base
	if l.antes != "" && !reDoc.MatchString(p) {
		dir = strings.TrimSuffix(l.antes, `\`)
		if !strings.HasSuffix(l.antes, `\`) {
			dir = filepath.Dir(dir)
		}
	}
	return dir + `\` + p, false, true
}

// larga: o projeto inteiro, o que está acima dele, uma pasta de trabalho inteira ou as que as juntam.
func (l *leitorOnde) larga(p string) bool {
	return dentro(l.raiz, p) || reLarga.MatchString(p) || strings.EqualFold(reArvore.FindString(p), p)
}

// dentro: p é a pasta ou está nela.
func dentro(p, pasta string) bool {
	p, pasta = strings.ToLower(p), strings.ToLower(pasta)
	return p == pasta || strings.HasPrefix(p, pasta+`\`)
}

// mesmoLugar: o mesmo caminho, ou um dentro do outro. Cada pasta de trabalho (.compasso\...\trabalho\<nome>) é uma cópia à
// parte: o que está nela não conflita com o que está fora.
func mesmoLugar(a, b string) bool {
	return strings.EqualFold(reArvore.FindString(a), reArvore.FindString(b)) && (dentro(a, b) || dentro(b, a))
}

// coincidencias: os caminhos de meus que batem com os de outros, escritos a partir da raiz.
func coincidencias(meus, outros []string, raiz string) (achados []string) {
	curto := func(p string) string {
		if dentro(p, raiz) && len(p) > len(raiz) {
			return p[len(raiz)+1:]
		}
		return p
	}
	for _, m := range meus {
		for _, o := range outros {
			if !mesmoLugar(m, o) {
				continue
			}
			x := curto(m)
			if !strings.EqualFold(m, o) {
				x += " (lá: " + curto(o) + ")"
			}
			achados = append(achados, x)
			break
		}
	}
	return achados
}

const (
	mesmosArquivos     = "Atenção: a M%v (%s) está mexendo nos mesmos arquivos, na task %s: %s.\n"
	delegueiAssimMesmo = "Deleguei assim mesmo: combine antes, para um não desfazer o do outro."
)

// avisoArquivos: o texto que o c-delegate junta à resposta; "" = nada coincide com as outras missões ativas.
func (e *espaco) avisoArquivos(m RegMissao, task string) (string, error) {
	meus := ondeMexer(task, e.Caminho)
	if len(meus) == 0 {
		return "", nil
	}
	ms, err := e.reg.Missoes()
	if err != nil {
		return "", err
	}
	var b strings.Builder
	for _, outra := range ms {
		if outra.ID == m.ID || outra.Estado != "ativa" {
			continue
		}
		ts, err := e.reg.Tasks(outra.ID)
		if err != nil {
			return "", err
		}
		for _, t := range ts {
			if t.Estado != "delegada" {
				continue
			}
			texto, err := os.ReadFile(filepath.Join(e.dirTask(outra, t), "task.md"))
			if errors.Is(err, os.ErrNotExist) {
				continue
			} else if err != nil {
				return "", err
			}
			if x := coincidencias(meus, ondeMexer(string(texto), e.Caminho), e.Caminho); len(x) > 0 {
				fmt.Fprintf(&b, mesmosArquivos, outra.Num, outra.Nome, t.Codigo, strings.Join(x, ", "))
			}
		}
	}
	if b.Len() == 0 {
		return "", nil
	}
	return b.String() + delegueiAssimMesmo, nil
}
