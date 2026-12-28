package main

// Quem pode falar com o servidor (docs/arquitetura-v2.md, 6.1 e 6.3). São duas chaves sorteadas: a do servidor, num arquivo
// que só o usuário do Windows lê, para o app e a linha de comando; e a de cada agente, de uma abertura só, que ele recebe pelo
// ambiente do processo. O servidor guarda só o resumo delas.

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	HeaderChave = "X-Compasso-Chave"
	envChave    = "COMPASSO_CHAVE" // a do agente, no processo dele
)

var (
	errForaDoCompasso = errors.New("Estas ferramentas são só dos agentes que este compasso abriu.")
	errSemChave       = errors.New("Pedido recusado: ele veio sem a chave do compasso que está aberto. Feche e abra o compasso.")
)

// donoDaRota: quem pode chamar cada rota. "app" é o app e a linha de comando, com a chave do servidor; "agente" é o agente
// que está na URL, com a chave dele. O /mcp confere sozinho (quem).
var donoDaRota = map[string]string{
	"POST /interno/ola":        "app", // também o run.ps1 e o abrir.ps1, que recebem nele a chave do agente
	"POST /interno/caiu":       "app",
	"POST /interno/encerrar":   "app",
	"POST /interno/recarregar": "app", // o dev.ps1

	"POST /interno/sessao": "agente",
	"POST /interno/espera": "agente",
	"POST /interno/uso":    "agente",
	"GET " + rotaAguardar:  "agente",

	"POST /api/orquestrador":            "app",
	"POST /api/ajudante/reabrir":        "app",
	"POST /api/ajudante/fechar":         "app",
	"POST /api/ajudante/abrir-agora":    "app",
	"POST /api/renomear":                "app",
	"POST /api/missao/arquivar":         "app",
	"GET /api/extras":                   "app",
	"POST /api/extras":                  "app",
	"GET /api/tabela":                   "app",
	"GET /api/cobranca":                 "app",
	"POST /api/orquestrador/escrevendo": "app",
	"POST /api/tabela":                  "app",
	"GET /api/tabela/historico":         "app",
	"POST /api/tabela/desfazer":         "app",
	"GET /api/arvore":                   "app",
	"GET /api/projetos":                 "app",
	"GET /api/projeto":                  "app",
	"POST /api/projeto/abrir":           "app",
	"POST /api/projeto/procurar":        "app",
	"POST /api/projeto/fechar":          "app",
	"POST /api/projeto/esquecer":        "app",
	"GET /api/prints":                   "app",
	"GET /api/eventos":                  "app",
	"GET /api/conversa":                 "app",
	"GET /api/conversa/texto":           "app",
	"POST /api/agente/recomecar":        "app",
	"GET /api/agente/pausar":            "app",
	"POST /api/agente/pausar":           "app",
	"POST /api/agente/continuar":        "app",
	"GET /api/config":                   "app",
	"POST /api/contas/adicionar":        "app",
	"POST /api/contas/levar":            "app",
	"POST /api/contas/renomear":         "app",
	"POST /api/contas/tirar":            "app",
	"POST /api/contas/abertos":          "app",
	"POST /api/contas/voltar":           "app",
	"POST /api/contas/tetos":            "app",
	"POST /api/contas/padrao":           "app",
	"POST /api/contas/projeto":          "app",
	"POST /api/contas/ligar":            "app",
	"GET /api/mensagens":                "app",
	"POST /api/config":                  "app",
	"GET /api/memoria":                  "app",
	"POST /api/memoria/tentar":          "app",
	"GET /api/memoria/dados":            "app",
	"POST /api/memoria/copiar":          "app",
	"POST /api/memoria/restaurar":       "app",
	"POST /api/memoria/apagar":          "app",
	"GET /api/uso":                      "app",
	"POST /api/uso/ler":                 "app",
	"POST /api/uso/vivo":                "app", // o Claude avulso
	"GET /api/decisor":                  "app",
	"POST /api/decisor/chave":           "app",
	"POST /api/decisor/chave/apagar":    "app",
	"POST /api/decisor/chave/testar":    "app",
	"GET /api/voz":                      "app",
	"POST /api/voz/chave":               "app",
	"POST /api/voz/chave/apagar":        "app",
	"POST /api/voz/chave/testar":        "app",
	"POST /api/voz/transcrever":         "app",
	"GET /api/workflows":                "app",
	"POST /api/workflows":               "app",
	"GET /api/workflows/um":             "app",
	"POST /api/workflows/apagar":        "app",
	"GET /api/workflows/historico":      "app",
	"POST /api/workflows/desfazer":      "app",
	"GET /api/workflows/propostas":      "app",
	"POST /api/workflows/proposta":      "app",
	"POST /api/pergunta/ok":             "app",
	"GET /api/times":                    "app",
	"GET /api/times/de-missao":          "app",
	"POST /api/times":                   "app",
	"POST /api/times/apagar":            "app",
	"POST /api/times/desfazer":          "app",
	"POST /api/times/proposta":          "app",
	"POST /api/time/chamar":             "app",
	"POST /api/navegador/resposta":      "app",

	"POST /api/ia/claude/abrir":                  "app",
	"POST /api/ia/claude/modelos":                "app",
	"POST /api/ia/claude/modelos/atualizar":      "app",
	"POST /api/ia/claude/modelos/adicionar":      "app",
	"POST /api/ia/codex/abrir":                   "app",
	"POST /api/ia/codex/modelos":                 "app",
	"POST /api/ia/codex/modelos/atualizar":       "app",
	"POST /api/ia/codex/abertos":                 "app",
	"GET /api/ia/codex/plano":                    "app",
	"POST /api/ia/antigravity/abrir":             "app",
	"POST /api/ia/antigravity/modelos":           "app",
	"POST /api/ia/antigravity/modelos/atualizar": "app",
}

// rotas: o mux da API, que não aceita rota sem dono.
type rotas struct{ *http.ServeMux }

func (m rotas) HandleFunc(padrao string, f func(http.ResponseWriter, *http.Request)) {
	if donoDaRota[padrao] == "" {
		panic("rota sem dono, declare em donoDaRota: " + padrao)
	}
	m.ServeMux.HandleFunc(padrao, f)
}

// autorizar: nil se o pedido traz a chave de quem é dono da rota. dono vazio = ninguém passa.
func (n *Nucleo) autorizar(dono string, r *http.Request) error {
	chave := r.Header.Get(HeaderChave)
	if dono == "agente" {
		q := r.URL.Query()
		_, _, err := n.agenteCom(q.Get("ws"), q.Get("agente"), chave)
		if errors.Is(err, errForaDoCompasso) {
			return errSemChave
		}
		return err
	}
	n.trava.Lock()
	resumo := n.resumoChave
	n.trava.Unlock()
	if dono != "app" || !confere(chave, resumo) {
		return errSemChave
	}
	return nil
}

func novaChave() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b) // não falha: sem sorteio, o Go derruba o programa
	return base64.RawURLEncoding.EncodeToString(b)
}

func resumoDe(chave string) string {
	s := sha256.Sum256([]byte(chave))
	return hex.EncodeToString(s[:])
}

func confere(chave, resumo string) bool {
	return resumo != "" && subtle.ConstantTimeCompare([]byte(resumoDe(chave)), []byte(resumo)) == 1
}

// ---------- a chave do servidor ----------

// arqChave: dados é a pasta do compasso do canal. Uma por porta: dois servidores do mesmo usuário não trocam a do outro.
func arqChave(dados string, porta int) string {
	return filepath.Join(dados, fmt.Sprintf("servidor-%d.chave", porta))
}

// lerChave: "" = não há arquivo (servidor antigo). Se não deu para ler, quem diz é a recusa do servidor.
func lerChave(porta int) string {
	b, _ := lerArquivo(arqChave(dirUsuario(), porta))
	return string(b)
}

// trocarChave sorteia a chave desta partida do servidor.
func (n *Nucleo) trocarChave() error {
	chave := novaChave()
	if err := gravarSoMeu(arqChave(n.dados(n.Casa), n.Porta), chave); err != nil {
		return fmt.Errorf("gravar a chave do servidor: %w", err)
	}
	n.trava.Lock()
	n.resumoChave = resumoDe(chave)
	n.trava.Unlock()
	return nil
}

// ouvir abre a porta já com a chave nova gravada: quem conseguir ligar lê a chave certa. Com alguém na porta a chave não é
// trocada (é a dele). A trava vale até a porta estar ouvindo, para um segundo servidor não trocar a chave de quem a ganhou.
func (n *Nucleo) ouvir() (net.Listener, error) {
	dir := n.dados(n.Casa)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	trava, err := os.OpenFile(arqChave(dir, n.Porta)+".trava", os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("travar a chave do servidor: %w", err)
	}
	defer trava.Close() // fechar solta, também se o processo morrer
	if err := windows.LockFileEx(windows.Handle(trava.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK, 0, 1, 0, &windows.Overlapped{}); err != nil {
		return nil, fmt.Errorf("travar a chave do servidor: %w", err)
	}
	if donoDaPorta(n.Porta) == 0 {
		if err := n.trocarChave(); err != nil {
			return nil, err
		}
	}
	return net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", n.Porta))
}

// gravarSoMeu grava um arquivo que só o usuário atual do Windows abre. A permissão nasce com ele: nunca há um instante com a
// da pasta.
func gravarSoMeu(arq, texto string) error {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return err
	}
	sd, err := windows.SecurityDescriptorFromString("D:P(A;;FA;;;" + u.User.Sid.String() + ")")
	if err != nil {
		return err
	}
	tmp := arq + ".tmp"
	if err := os.Remove(tmp); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	nome, err := windows.UTF16PtrFromString(tmp)
	if err != nil {
		return err
	}
	sa := windows.SecurityAttributes{SecurityDescriptor: sd}
	sa.Length = uint32(unsafe.Sizeof(sa))
	h, err := windows.CreateFile(nome, windows.GENERIC_WRITE, 0, &sa, windows.CREATE_NEW, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return &os.PathError{Op: "criar", Path: tmp, Err: err}
	}
	f := os.NewFile(uintptr(h), tmp)
	_, err = f.WriteString(texto)
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	return insistir(func() error { return os.Rename(tmp, arq) }) // alguém pode estar lendo a velha
}

// ---------- a chave de um agente ----------

// acesso: o acesso.json, na pasta do agente, por onde o servidor que reinicia reconhece quem já estava aberto.
type acesso struct {
	Marca  string `json:"marca"` // a da abertura: o de outra não vale
	Resumo string `json:"resumo"`
	antigo bool   // aberto por uma versão que não dava chave: passa sem ela até encerrar
}

func (e *espaco) arqAcesso(a RegAgente) (string, error) {
	dir, err := e.dirAgente(a)
	return filepath.Join(dir, "acesso.json"), err
}

// darChave sorteia a chave da abertura atual do agente e a devolve; a anterior deixa de valer. vez é a tentativa do olá do
// terminal (0 nos outros casos): o que o script já desistiu de esperar, e só agora terminou, não troca a que ele recebeu.
func (n *Nucleo) darChave(e *espaco, a RegAgente, vez int) (string, error) {
	if err := mandarChaveNoMCP(e.Caminho); err != nil {
		return "", err
	}
	arq, err := e.arqAcesso(a)
	if err != nil {
		return "", err
	}
	chave, v := novaChave(), n.abertura(e, a.ID)
	v.guarda.Lock() // a do arquivo é a mesma da memória
	defer v.guarda.Unlock()
	if vez < v.vez {
		return "", nil
	}
	v.vez = vez
	n.trava.Lock()
	v.acesso = acesso{Marca: v.marca, Resumo: resumoDe(chave)}
	guardar := v.acesso
	n.trava.Unlock()
	return chave, gravarJSON(arq, guardar)
}

// recuperarAcesso: o de um agente que este servidor achou aberto, com a marca da abertura dele.
func (n *Nucleo) recuperarAcesso(e *espaco, a RegAgente, marca string) (g acesso) {
	arq, err := e.arqAcesso(a)
	if err == nil {
		err = lerJSON(arq, &g)
	}
	switch {
	case err == nil && g.Marca == marca:
		return g
	case a.Estado != estadoVivo: // ainda abre: a chave pode nem ter sido dada
		return acesso{}
	case e.abertoSemChave(a):
		return acesso{antigo: true}
	}
	// o arquivo dele sumiu ou foi trocado: não vira "antigo", que deixaria qualquer um passar por ele
	n.eventoAgente(e, a, "acesso", errors.Join(errors.New("sem a chave desta abertura no acesso.json: recomece a sessão dele"), err))
	return acesso{}
}

// abertoSemChave: quem abriu o agente foi uma versão que não dava chave, porque os hooks dele não a mandam. Sem o settings.json
// não há como saber, e vale o não.
func (e *espaco) abertoSemChave(a RegAgente) bool {
	dir, err := e.dirAgente(a)
	if err != nil {
		return false
	}
	b, err := lerArquivo(filepath.Join(dir, "settings.json"))
	return err == nil && reMarca.Match(b) && !bytes.Contains(b, []byte(HeaderChave))
}

// agenteCom: o agente id do projeto ws, se a chave é a dele e ele não encerrou; senão, errForaDoCompasso.
func (n *Nucleo) agenteCom(ws, id, chave string) (*espaco, RegAgente, error) {
	num, err := strconv.ParseInt(id, 10, 64)
	if err != nil || ws == "" {
		return nil, RegAgente{}, errForaDoCompasso
	}
	e, err := n.espacoID(ws)
	var a RegAgente
	if err == nil {
		a, err = e.reg.Agente(num)
	}
	switch {
	case errors.Is(err, sql.ErrNoRows) || err == nil && a.Estado == estadoEncerrado:
		return nil, RegAgente{}, errForaDoCompasso
	case err != nil:
		return nil, RegAgente{}, err
	}
	v := n.abertura(e, num)
	n.trava.Lock()
	g := v.acesso
	n.trava.Unlock()
	if !confere(chave, g.Resumo) && !(g.antigo && chave == "") {
		return nil, RegAgente{}, errForaDoCompasso
	}
	return e, a, nil
}
