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
	if c.cadastroPerdido != "" {
		return conta, c.semCadastro()
	}
	if c.variasContas(ia) {
		conta = cmp.Or(c.ContaDoProjeto[chavePasta(projeto)][ia], conta)
	}
	return conta, c.podeUsar(ia, idDaConta(ia, conta), "")
}

// claudeDo: a conta (id) do Claude em que algo novo abriria neste projeto, "" = sem projeto. É de onde a tela lê skills, agentes, MCPs e
// memória. A que não serve vem assim mesmo: mostrar as da conta do programa no lugar enganaria.
func (n *Nucleo) claudeDo(projeto string) string {
	conta, _ := n.config().escolherConta(usoClaude, projeto)
	return idDaConta(usoClaude, conta)
}

// claudeDe: a conta (id) do Claude deste agente. A de quem abriu no Codex é de lá, e aqui vale a do programa.
func claudeDe(a RegAgente) string {
	_, id := separarConta(contaDo(usoClaude, a))
	return id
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
	case i < 0 && c.cadastroPerdido != "":
		return c.semCadastro()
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

// podeUsarAgora: o podeUsar com a conta que está sendo tirada. A marca é olhada antes da configuração: quando ela sai, a conta já está
// gravada como tirada.
func (n *Nucleo) podeUsarAgora(ia, id, conversaDe string) error {
	_, saindo := n.tirando.Load(id)
	c := n.config()
	if saindo {
		return c.recusarConta(ia, id, "A conta %[1]s está sendo tirada agora, e nada abre nela. Tente de novo em um minuto.")
	}
	return c.podeUsar(ia, id, conversaDe)
}

// contaComPasta: o cadastro e a pasta, sem abrir programa nenhum.
func (n *Nucleo) contaComPasta(ia, id, conversaDe string) error {
	if err := n.podeUsarAgora(ia, id, conversaDe); err != nil || id == "" {
		return err
	}
	if st, err := os.Stat(n.pastaDaConta(ia, id)); err != nil || !st.IsDir() {
		return n.config().recusarConta(ia, id, "A pasta da conta %[1]s sumiu deste computador, e nada abre no lugar dela. Em Configurações, Suas IAs, %[2]s, "+
			"tire a conta e ponha de volta: a pasta nasce de novo, e você entra outra vez.", programasUso[ia].nome)
	}
	return nil
}

// loginNaoServe: entrou = há um login, mas não é o da assinatura.
func (c Config) loginNaoServe(ia, id string, entrou bool) error {
	if entrou {
		return c.recusarConta(ia, id, "A conta %[1]s está com um login que cobra por uso, e não com o da assinatura. Saia dele e entre com a "+
			"assinatura em Configurações, Suas IAs, %[2]s.", programasUso[ia].nome)
	}
	return c.recusarConta(ia, id, "A conta %[1]s está sem login. Entre em Configurações, Suas IAs, %[2]s.", programasUso[ia].nome)
}

// semSaberDoLogin: por que o programa não disse se há login, no meio de uma frase.
func semSaberDoLogin(nome string, err error) string {
	switch {
	case errors.Is(err, errSemPrograma):
		return "não achei o " + nome + " neste computador"
	case errors.Is(err, errFormato):
		return "o " + nome + " respondeu de um jeito que o compasso não entende, e pode ser preciso atualizar um dos dois"
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, errSemConsulta):
		return "o " + nome + " demorou demais para responder"
	}
	return "o " + nome + " " + err.Error()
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
	entrou, assinatura, err := temLogin(ctx, ia, n.envDaConta(ia, id))
	switch {
	case err != nil:
		return n.config().recusarConta(ia, id, "Não consegui conferir se a conta %[1]s está com login: %[2]s. Tente de novo.", semSaberDoLogin(programasUso[ia].nome, err))
	case !assinatura:
		return n.config().loginNaoServe(ia, id, entrou)
	}
	n.logins.Store(id, time.Now())
	// a resposta demora, e nesse meio a conta pode ter saído
	if err = n.contaComPasta(ia, id, conversaDe); err != nil {
		n.logins.Delete(id)
	}
	return err
}

// temLogin pergunta ao programa, na conta deste ambiente. A resposta traz o e-mail: daqui só sai se
// há login e se é o da assinatura, o único que não cobra por uso. A regra do Claude é a mesma do lerConta (app\src\main\ia-claude.ts).
func temLogin(ctx context.Context, ia string, env []string) (entrou, assinatura bool, err error) {
	if ia == usoCodex {
		var conta contaCodex
		err = conversarCodex(ctx, env, argsUsoCodex, func(f *falaCodex) error { return f.resultado("account/read", map[string]any{}, &conta) })
		if errors.Is(err, errSemLogin) {
			return false, false, nil
		}
		return conta.Account.Tipo != "", conta.daAssinatura(), err
	}
	exe := acharClaudeUso()
	if exe == "" {
		return false, false, errSemPrograma
	}
	_, err = conversar(ctx, exe, []string{"auth", "status"}, append(envLeitura(os.Environ()), env...), os.TempDir(), soLer(func(saida io.Reader) (dadosUso, error) {
		var r struct {
			Entrou   *bool  `json:"loggedIn"`
			Metodo   string `json:"authMethod"`
			Guardado bool   `json:"storedClaudeAiLogin"` // há uma chave em vigor, que o compasso deixa de fora, e o da assinatura vale
		}
		b, err := io.ReadAll(io.LimitReader(saida, 64<<10))
		if err == nil && (json.Unmarshal(b, &r) != nil || r.Entrou == nil) {
			err = errFormato // sem o texto dele, que tem o e-mail
		}
		if err == nil {
			entrou, assinatura = *r.Entrou, *r.Entrou && (r.Metodo == "claude.ai" || r.Guardado)
		}
		return dadosUso{}, err
	}))
	return entrou, assinatura, err
}

// envParaAbrir: o ambiente da conta do agente, com o cadastro conferido de novo. Sempre depois de ele estar "abrindo" no registro:
// quem tira a conta a marca e depois olha o registro, e um dos dois vê o outro.
func (n *Nucleo) envParaAbrir(ia string, a RegAgente) ([]string, error) {
	if err := n.podeUsarAgora(ia, a.Conta, a.Codigo()); err != nil {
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

// contasDaMissao é o contas.json da pasta do orquestrador: os ids, vazios na conta do programa. O registro dele guarda as mesmas, para o
// arquivo que sumiu ou se estragou não virar "as dos programas".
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

// contasDoOrq: as da missão deste orquestrador. Sem o arquivo nem o registro delas, são as dos programas: a missão é de antes de haver
// contas. Só sem o arquivo, ou sem bater com a conta dele, nada se usa: os ajudantes abririam noutra conta calados.
func (n *Nucleo) contasDoOrq(e *espaco, orq RegAgente) (c contasDaMissao, err error) {
	dir, err := e.dirAgente(orq)
	if err != nil {
		return c, err
	}
	err = lerJSON(filepath.Join(dir, arqContas), &c)
	if errors.Is(err, os.ErrNotExist) {
		gravadas, erro := e.reg.ContasDaMissao(orq.ID)
		if erro != nil {
			return c, erro
		}
		if gravadas == "" {
			err = nil
		}
	}
	if err != nil || c.Claude != orq.Conta {
		s := fmt.Sprintf("As contas desta missão não se leem, ou não são as do %s (%s). Nada abre até o dono fechar o orquestrador e abrir de novo, o que refaz o arquivo.",
			orq.Codigo(), filepath.Join(dir, arqContas))
		return c, recusaConta{s, s}
	}
	return c, nil
}

// gravarContas põe o contas.json na pasta do orquestrador que está abrindo. Na conversa que continua, refaz o arquivo pelo registro; a de
// antes de haver contas segue sem ele.
func (e *espaco) gravarContas(orq RegAgente, dir string, c contasDaMissao, nova bool) error {
	if !nova {
		gravadas, err := e.reg.ContasDaMissao(orq.ID)
		if err != nil || gravadas == "" {
			return err
		}
		if json.Unmarshal([]byte(gravadas), &c) != nil || c.Claude != orq.Conta {
			return nil // banco mexido: fica o arquivo que há, e quem delega confere
		}
	}
	return gravarJSON(filepath.Join(dir, arqContas), c)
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
		// o começo é o do sessaoParaRetomar: é por ele que a tela oferece "Começar do zero" (motivoDaRecusa, em falhas.ts)
		return retomada{}, recusado("a conversa do %s não existe mais na conta dele: a última que há nasceu noutra conta, e não continua nesta", a.Codigo())
	}
	return e.sessaoParaRetomar(a)
}

// contaDoArquivo: o id da conta em cuja pasta o arquivo está; vazio fora da pasta das contas, que é onde ficam os da do programa.
func (n *Nucleo) contaDoArquivo(arq string) string {
	rel, err := filepath.Rel(chavePasta(n.pastaDasContas()), chavePasta(arq))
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
	if id != "" && !p.Contas { // antes do login, que pode demorar mais que os 5 s dela: sem resposta, ela abre na do programa
		return conta, nil, recusado("esta janela do compasso é de antes de haver mais de uma conta, e abriria na conta errada. Feche e abra o compasso")
	}
	return conta, n.envDaConta(ia, id), n.contaPronta(ia, id, "")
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
