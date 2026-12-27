package main

// Em que conta cada coisa abre, e se dá para abrir nela. A escolha é do dono, por projeto; a missão guarda as contas com que o
// orquestrador começou a conversa, e os ajudantes seguem essas. Nada passa para outra conta sozinho: a que não serve recusa a
// abertura e diz por quê. O limite não entra em nenhuma decisão daqui.

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// recusaConta: por que nada abre nesta conta. texto, com o nome que o dono deu, é para quem lê (textoRecusa); log, com o id no
// lugar dele, é o que qualquer registro do erro grava.
type recusaConta struct{ texto, log string }

func (r recusaConta) Error() string { return r.log }

// recusarConta: %[1]s no formato é a conta.
func (c Config) recusarConta(ia, id, formato string, mais ...any) error {
	com := func(nome string) string { return fmt.Sprintf(formato, append([]any{nome}, mais...)...) }
	return recusaConta{com(c.nomeDaConta(ia, id)), com(id)}
}

func ehRecusaConta(err error) bool { return errors.As(err, &recusaConta{}) }

// nomeDaConta: o que o dono deu; sem ele, o id, ou "do programa".
func (c Config) nomeDaConta(ia, id string) string {
	if id == "" {
		return cmp.Or(c.ContasDoPrograma[ia], "do programa")
	}
	if i := c.indiceConta(ia, id); i >= 0 {
		return cmp.Or(c.Contas[ia][i].Nome, id)
	}
	return id
}

func (c Config) indiceConta(ia, id string) int {
	return slices.IndexFunc(c.Contas[ia], func(x ContaIA) bool { return x.ID == id })
}

// idDaConta: o que se grava no agente e no contas.json; vazio na do programa. O que não é uma conta passa como está, para a
// recusa.
func idDaConta(ia, conta string) string {
	if conta == ia {
		return ""
	}
	return conta
}

// ---------- a escolha ----------

// escolherConta: em que conta abre o que é novo neste projeto. Com a função desligada, na padrão. No erro, a conta vem mesmo assim.
func (c Config) escolherConta(ia, projeto string) (conta string, err error) {
	conta = cmp.Or(c.ContaPadrao[ia], ia)
	if c.variasContas(ia) {
		conta = cmp.Or(c.ContaDoProjeto[chavePasta(projeto)][ia], conta)
	}
	return conta, c.podeUsar(ia, idDaConta(ia, conta), "")
}

// podeUsar confere o cadastro. id vem do banco, do contas.json ou do escolha.json, que ficam na pasta do projeto: pode ter qualquer
// coisa, e o que não é um id não se repete. conversaDe: o código do agente, se é para continuar a conversa dele.
func (c Config) podeUsar(ia, id, conversaDe string) error {
	if id == "" {
		return nil
	}
	i := c.indiceConta(ia, id)
	switch da, certo := separarConta(id); {
	case da != ia || certo == "":
		s := "O compasso não reconhece a conta gravada para isto, e não abre nada no lugar dela."
		if conversaDe != "" {
			s = "O compasso não reconhece a conta gravada para o " + conversaDe + ", e não abre nada no lugar dela."
		}
		return recusaConta{s, s}
	case i < 0:
		return c.recusarConta(ia, id, "A conta %[1]s não está no cadastro deste computador, e nada abre no lugar dela.")
	case c.Contas[ia][i].Tirada && conversaDe != "":
		return c.recusarConta(ia, id, "A conversa do %[2]s é da conta %[1]s, que foi tirada. Ponha a conta de volta para continuar.", conversaDe)
	case c.Contas[ia][i].Tirada:
		return c.recusarConta(ia, id, "A conta %[1]s foi tirada. Ponha a conta de volta para continuar.")
	}
	return nil
}

// ---------- dá para abrir? ----------

const (
	prazoLogin = 20 * time.Second
	// quem delega confere, e quem abre o terminal confere de novo: logo em seguida, é a mesma resposta
	valeLogin = time.Minute
)

// contaComPasta: o cadastro e a pasta, sem abrir programa nenhum.
func (n *Nucleo) contaComPasta(ia, id, conversaDe string) error {
	c := n.config()
	if err := c.podeUsar(ia, id, conversaDe); err != nil || id == "" {
		return err
	}
	if st, err := os.Stat(n.pastaDaConta(ia, id)); err != nil || !st.IsDir() {
		return c.recusarConta(ia, id, "A pasta da conta %[1]s sumiu deste computador, e nada abre no lugar dela. Em Configurações, Suas IAs, %[2]s, "+
			"tire a conta e ponha de volta: a pasta nasce de novo, e você entra outra vez.", programasUso[ia].nome)
	}
	return nil
}

func (c Config) contaSemLogin(ia, id string) error {
	return c.recusarConta(ia, id, "A conta %[1]s está sem login. Entre em Configurações, Suas IAs, %[2]s.", programasUso[ia].nome)
}

// contaPronta confere também o login, com o próprio programa e sem gastar mensagem. A do programa não é conferida aqui.
func (n *Nucleo) contaPronta(ia, id, conversaDe string) error {
	if err := n.contaComPasta(ia, id, conversaDe); err != nil || id == "" {
		return err
	}
	if em, sabe := n.logins.Load(id); sabe && time.Since(em.(time.Time)).Abs() < valeLogin {
		return nil
	}
	ctx, parar := context.WithTimeout(n.ctx, prazoLogin)
	defer parar()
	entrou, err := temLogin(ctx, ia, n.envDaConta(ia, id))
	switch {
	case err != nil:
		return n.config().recusarConta(ia, id, "Não consegui conferir se a conta %[1]s está com login: %[2]s. Tente de novo.", fraseSemLeitura(programasUso[ia].nome, err))
	case !entrou:
		return n.config().contaSemLogin(ia, id)
	}
	n.logins.Store(id, time.Now())
	return nil
}

// temLogin pergunta ao programa, na conta deste ambiente. A resposta traz o e-mail: daqui só sai o sim ou o não.
func temLogin(ctx context.Context, ia string, env []string) (entrou bool, err error) {
	if ia == usoCodex {
		var conta contaCodex
		err = conversarCodex(ctx, env, argsUsoCodex, func(f *falaCodex) error { return f.resultado("account/read", map[string]any{}, &conta) })
		if errors.Is(err, errSemLogin) {
			return false, nil
		}
		return conta.Account.Tipo != "", err
	}
	exe := acharClaudeUso()
	if exe == "" {
		return false, errSemPrograma
	}
	_, err = conversar(ctx, exe, []string{"auth", "status"}, append(envLeitura(os.Environ()), env...), os.TempDir(), soLer(func(saida io.Reader) (dadosUso, error) {
		var r struct {
			Entrou *bool `json:"loggedIn"`
		}
		b, err := io.ReadAll(io.LimitReader(saida, 64<<10))
		if err == nil && (json.Unmarshal(b, &r) != nil || r.Entrou == nil) {
			err = errFormato // sem o texto dele, que tem o e-mail
		}
		if err == nil {
			entrou = *r.Entrou
		}
		return dadosUso{}, err
	}))
	return entrou, err
}

// envParaAbrir: o ambiente da conta do agente, com o cadastro conferido de novo. Sempre depois de ele estar "abrindo" no registro:
// quem tira a conta olha o registro e depois grava, e um dos dois vê o outro.
func (n *Nucleo) envParaAbrir(ia string, a RegAgente) ([]string, error) {
	if err := n.config().podeUsar(ia, a.Conta, a.Codigo()); err != nil {
		return nil, err
	}
	return n.envDaConta(ia, a.Conta), nil
}

// iaDoExe: a IA que tem contas; vazia, o programa é outro.
func iaDoExe(exe string) string {
	if nome := nomeDoExe(exe); nome == usoClaude || nome == usoCodex {
		return nome
	}
	return ""
}

// ---------- as contas da missão ----------

// contasDaMissao é o contas.json da pasta do orquestrador: os ids, vazios na conta do programa.
type contasDaMissao struct {
	Claude string `json:"claude"`
	Codex  string `json:"codex"`
}

func (c contasDaMissao) id(ia string) string {
	return map[string]string{usoClaude: c.Claude, usoCodex: c.Codex}[ia]
}

// conta: como em tudo que trata de limite, com o nome da IA na do programa.
func (c contasDaMissao) conta(ia string) string { return cmp.Or(c.id(ia), ia) }

const arqContas = "contas.json"

// contasNovas: as de uma conversa que começa agora neste projeto, com a do Claude já conferida. A do Codex só importa a quem abrir
// nele, e quem abre confere.
func (n *Nucleo) contasNovas(projeto string) (contasDaMissao, error) {
	c := n.config()
	claude, err := c.escolherConta(usoClaude, projeto)
	codex, _ := c.escolherConta(usoCodex, projeto)
	r := contasDaMissao{idDaConta(usoClaude, claude), idDaConta(usoCodex, codex)}
	if err == nil {
		err = n.contaPronta(usoClaude, r.Claude, "")
	}
	return r, err
}

// contasDoOrq: as da missão deste orquestrador. Sem o arquivo, são as dos programas: a missão é de antes de haver contas. O que não bate
// com o registro dele não se usa, porque os ajudantes abririam noutra conta calados.
func (n *Nucleo) contasDoOrq(e *espaco, orq RegAgente) (c contasDaMissao, err error) {
	dir, err := e.dirAgente(orq)
	if err != nil {
		return c, err
	}
	err = lerJSON(filepath.Join(dir, arqContas), &c)
	if err != nil && !errors.Is(err, os.ErrNotExist) || c.Claude != orq.Conta {
		s := fmt.Sprintf("As contas desta missão não se leem, ou não são as do %s (%s). Nada abre até o orquestrador recomeçar do zero.",
			orq.Codigo(), filepath.Join(dir, arqContas))
		return c, recusaConta{s, s}
	}
	return c, nil
}

// ---------- continuar uma conversa ----------

// paraRetomar é o sessaoParaRetomar com a conta conferida antes: a conversa só volta na conta em que nasceu, e devolver a cópia ao
// lugar criaria de novo a pasta de uma conta que sumiu.
func (n *Nucleo) paraRetomar(e *espaco, a RegAgente) (retomada, error) {
	s, err := e.reg.UltimaSessao(a.ID)
	if err != nil {
		return retomada{}, err
	}
	if err := n.contaPronta(usoClaude, a.Conta, a.Codigo()); err != nil {
		return retomada{}, err
	}
	if n.contaDoArquivo(s.Transcricao) != a.Conta {
		s := fmt.Sprintf("A última conversa do %s está guardada numa conta, e o registro dele diz outra: ela não continua.", a.Codigo())
		if a.Papel == "orquestrador" {
			s += " Para começar uma nova, abra a missão do zero."
		}
		return retomada{}, recusaConta{s, s}
	}
	return e.sessaoParaRetomar(a)
}

// contaDoArquivo: o id da conta em cuja pasta o arquivo está; vazio fora da pasta das contas, que é onde ficam os da do programa.
func (n *Nucleo) contaDoArquivo(arq string) string {
	rel, err := filepath.Rel(chavePasta(filepath.Dir(n.pastaDaConta(usoClaude, "x"))), chavePasta(arq))
	if err != nil || !filepath.IsLocal(rel) {
		return ""
	}
	id, _, _ := strings.Cut(rel, `\`)
	return id
}

// ---------- o terminal que o dono abre ----------

// contaDoAvulso: a do projeto, na hora de abrir, já conferida. env é o que a tela põe no terminal; a que não sabe disso é de antes
// das contas, e abriria na do programa.
func (n *Nucleo) contaDoAvulso(ia string, p pedidoAbrir) (conta string, env []string, err error) {
	if conta, err = n.config().escolherConta(ia, p.Projeto); err != nil {
		return conta, nil, err
	}
	id := idDaConta(ia, conta)
	if err = n.contaPronta(ia, id, ""); err == nil && id != "" && !p.Contas {
		err = recusado("esta janela do compasso é de antes de haver mais de uma conta, e abriria na conta errada. Feche e abra o compasso")
	}
	return conta, n.envDaConta(ia, id), err
}

// ---------- o recibo ----------

// maisDeUmaConta: com uma só, nenhum texto fala de conta.
func (c Config) maisDeUmaConta() bool {
	return len(c.outrasContas(usoClaude))+len(c.outrasContas(usoCodex)) > 0
}

// comQue: com o que o ajudante abre, para a resposta do c-delegate. A conta só entra na IA que tem mais de uma.
func (n *Nucleo) comQue(e *espaco, a RegAgente) string {
	s := a.CLI + "/" + a.Modelo + "/" + a.Effort
	c, ia := n.config(), ""
	if partes, err := moldeDe(e.dir, a.CLI); err == nil {
		ia = iaDoExe(partes[0])
	}
	if len(c.outrasContas(ia)) > 0 {
		s += ", conta " + c.nomeDaConta(ia, a.Conta)
	}
	return s
}
