package main

// Rotas dos times para a tela do app: listar (com o que o editor oferece), gravar, apagar, desfazer o apagar e o sim ou o não
// numa proposta. Só o app as chama. ws, na URL, é o projeto; sem ele (a Home), valem as skills e os MCPs da pessoa. O time é do
// dono: a lista traz os de todos os projetos.

import (
	"cmp"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// O que um ajudante em Claude gasta só para abrir: mediana medida nas aberturas de 27/12/2026. Com o "ajudante enxuto"
// desligado, a de 22 e 23/12, quando todos abriam assim.
const tokensAbertura, tokensAberturaCheio = 33000, 63000

type itemTimeHTTP struct {
	Chave  string     `json:"chave"`
	Versao string     `json:"versao"` // a que a tela leu; vazia: não deu para ler o arquivo
	Time   TimePronto `json:"time"`
	Erro   string     `json:"erro,omitempty"`
	Aqui   bool       `json:"aqui"` // aparece no projeto do ws; sem projeto (a Home), nunca
}

type propostaTimeHTTP struct {
	itemTimeHTTP
	VersaoAtual string `json:"versao_atual"`       // a do time que ela mudaria; vazia: é um novo
	Missao      string `json:"missao,omitempty"`   // M1; vazia se a pergunta está em outro projeto
	Pergunta    string `json:"pergunta,omitempty"` // P12
	Quem        string `json:"quem,omitempty"`     // quem propôs: O2
}

type listaTimes struct {
	Itens     []itemTimeHTTP     `json:"itens"`
	Propostas []propostaTimeHTTP `json:"propostas"`
	Exemplo   TimePronto         `json:"exemplo"`           // o que a tela oferece para começar; não vale enquanto o dono não salvar
	Projeto   string             `json:"projeto,omitempty"` // o caminho do projeto do ws
	Tokens    int                `json:"tokens_abertura"`
	Skills    []string           `json:"skills"`
	MCPs      []string           `json:"mcps"`             // os que um membro pode pedir a mais
	Fechadas  map[string]string  `json:"desligadas"`       // por que a IA não abre membro; ausente: abre
	Comeca    bool               `json:"comeca"`           // este servidor começa uma missão com um time: sem isto, a tela não oferece
	Espera    string             `json:"espera,omitempty"` // por que os membros em Claude esperariam agora, com a hora da volta
	Erro      string             `json:"erro,omitempty"`
}

func exemploDeTime() TimePronto {
	membro := func(nome, faz, modelo, effort string, depois bool, muda ...string) MembroTime {
		return MembroTime{Nome: nome, Faz: faz, CLI: usoClaude, Modelo: modelo, Effort: effort, Depois: depois, Muda: muda}
	}
	return TimePronto{Formato: formatoTime, Nome: "Criar um site", Serve: "Um site pequeno, da pesquisa às páginas prontas neste computador.",
		Orquestrador: OrqDoTime{"opus", "high"}, Membros: []MembroTime{
			membro("Pesquisa", "Ver 3 sites do mesmo ramo e dizer o que vale copiar e o que evitar, com os endereços.", "sonnet", "medium", false),
			membro("Textos", "Escrever os textos de cada página, curtos, no tom que o pedido diz.", "sonnet", "high", false, `site\textos`),
			membro("Visual", "Escolher cores, letra e medidas e montar uma página de amostra.", "opus", "high", false, `site\visual`),
			membro("Páginas", "Montar as páginas com os textos e o visual que os outros entregaram.", "sonnet", "high", true, `site\paginas`),
			membro("Conferência", "Abrir cada página, clicar em tudo e listar o que está errado. Não conserta.", "opus", "xhigh", true),
		}}
}

// skillsDaMaquina: as que a tela oferece, dos lugares que o temSkill confere. projeto "" = sem projeto.
func skillsDaMaquina(pastaClaude, projeto string) []string {
	nomes := strings.Fields(skillsDeFabrica)
	achar := func(pasta, molde string, nome func(partes []string) string) {
		achados, _ := fs.Glob(os.DirFS(pasta), molde) // só dá erro se o molde estiver errado
		for _, a := range achados {
			nomes = append(nomes, nome(strings.Split(strings.TrimSuffix(a, ".md"), "/")))
		}
	}
	proprias := []string{pastaClaude}
	if projeto != "" {
		proprias = append(proprias, filepath.Join(projeto, ".claude"))
	}
	for _, p := range proprias {
		achar(p, "skills/*/SKILL.md", func(x []string) string { return x[1] })
		achar(p, "commands/*.md", func(x []string) string { return x[1] })
	}
	doPlugin := func(x []string) string { return x[3] + ":" + x[6] }
	achar(pastaClaude, "plugins/cache/*/*/*/skills/*/SKILL.md", doPlugin)
	achar(pastaClaude, "plugins/cache/*/*/*/commands/*.md", doPlugin)
	achar(pastaClaude, "skills/synced/*/*/SKILL.md", func(x []string) string { return "anthropic-skills:" + x[3] })
	slices.Sort(nomes)
	return slices.Compact(nomes)
}

func itemDoTime(it ItemTime, projeto string) itemTimeHTTP {
	return itemTimeHTTP{it.Chave, it.Versao, it.TimePronto, it.Erro, projeto != "" && it.valeEm(projeto)}
}

func (n *Nucleo) listarTimesHTTP(w http.ResponseWriter, r *http.Request) {
	e, projeto, _, err := n.projetoHTTP(r)
	if err != nil {
		responder(w, nil, err)
		return
	}
	cfg, daTela := n.config(), n.claudeDo(projeto)
	v := listaTimes{Itens: []itemTimeHTTP{}, Propostas: []propostaTimeHTTP{}, Exemplo: exemploDeTime(), Projeto: projeto,
		Tokens: tokensAbertura, Skills: skillsDaMaquina(n.pastaDaConta(usoClaude, daTela), projeto), Fechadas: map[string]string{}, Comeca: true}
	if !cfg.AjudanteEnxuto {
		v.Tokens = tokensAberturaCheio
	}
	for _, cli := range []string{usoClaude, usoCodex} {
		if fechada := n.cliBarrada(cli); fechada != nil {
			v.Fechadas[cli] = textoRecusa(fechada)
		}
	}
	conta, _ := cfg.escolherConta(usoClaude, projeto)                             // a que não serve não tem leitura, e não espera nada
	if t := n.tetoAgora(cfg, conta); t.cheio() && !t.semana && cfg.FilaLimite5h { // a semana não segura membro
		v.Espera = t.frase(n.horaLimite())
	}
	itens, falha := n.lerTimes()
	for _, it := range itens {
		v.Itens = append(v.Itens, itemDoTime(it, projeto))
	}
	props, falhaProps := n.lerTimes("propostas")
	falha = errors.Join(falha, falhaProps)
	for _, p := range props {
		x := propostaTimeHTTP{itemTimeHTTP: itemDoTime(p, projeto), VersaoAtual: acharTime(itens, p.Chave).versao()}
		if e != nil {
			ps, err := e.reg.PerguntasDeWorkflow(alvoTime + p.Chave + "|" + p.Versao + "|")
			falha = errors.Join(falha, err)
			if len(ps) > 0 {
				m, err := e.reg.Missao(ps[0].MissaoID)
				falha = errors.Join(falha, err)
				partes := strings.Split(ps[0].Alvo, "|")
				x.Missao, x.Pergunta, x.Quem = m.Codigo(), ps[0].Codigo(), partes[len(partes)-1]
			}
		}
		v.Propostas = append(v.Propostas, x)
	}
	daPasta := cmp.Or(projeto, n.Casa)
	mcps, err := n.mcpsDaPasta(daTela, daPasta, daPasta)
	if err != nil {
		falha = errors.Join(falha, errors.New("não li os MCPs desta máquina: "+err.Error()))
	}
	v.MCPs = append([]string{}, nomesPedidaveis(mcps)...)
	v.Erro = oQueFalhou(falha)
	responder(w, v, nil)
}

// ---------- o erro no campo ----------

// erroNoCampo diz à tela onde pôr a recusa. Membro 0: é do time.
type erroNoCampo struct {
	Membro     int
	Campo, Msg string
}

func (e erroNoCampo) Error() string { return e.Msg }

// noCampo acha o lugar de uma recusa do validarTime (ou do gravar). O do membro vem das mesmas funções que ele chama.
// shortcut: o do time sai do começo da frase, porque o times.go está sendo mudado em outra cópia; quando as duas entrarem, o
// validarTime passa a devolver o lugar num tipo.
func noCampo(t TimePronto, m Maquina, err error) error {
	var ruim erroTabela
	if !errors.As(err, &ruim) {
		return err
	}
	if strings.HasPrefix(string(ruim), "membro ") {
		for i, x := range t.Membros {
			campo, msg := validarMembro(x, m)
			if campo == "" {
				campo, msg = combinaCom(x, t.Membros[:i])
			}
			if campo != "" {
				return erroNoCampo{i + 1, campo, msg}
			}
		}
	}
	onde, msg, _ := strings.Cut(string(ruim), ": ")
	switch onde {
	case "nome", "serve", "projeto", "membros":
		return erroNoCampo{0, onde, msg}
	case "orquestrador":
		campo, msg, _ := strings.Cut(msg, ": ")
		return erroNoCampo{0, "orquestrador." + campo, msg}
	}
	return err
}

// responderTime: 400 diz o campo, 409 pede para reler, 500 é o disco.
func responderTime(w http.ResponseWriter, v any, err error) {
	var lugar erroNoCampo
	var ruim erroTabela
	switch {
	case errors.As(err, &lugar):
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"erro": lugar.Msg, "campo": lugar.Campo, "membro": lugar.Membro})
	case errors.Is(err, errPropostaMudou):
		responder(w, nil, recusado("%v", err))
	case err == nil, errors.As(err, &ruim), errors.Is(err, ErrRegTransicao):
		responder(w, v, err)
	default:
		http.Error(w, "o time não foi lido ou gravado: "+err.Error(), http.StatusInternalServerError)
	}
}

// chaveDeArquivo: a que veio da tela vira nome de arquivo, e não pode sair da pasta dos times.
func chaveDeArquivo(chave string) error {
	if !filepath.IsLocal(chave) || chave == "." || strings.ContainsAny(chave, `/\`) {
		return errado("time %q não existe", curto(chave))
	}
	return nil
}

// ---------- mudar ----------

// salvarTimeDaTela: chave e versao são as do time que a tela leu; vazias criam. Devolve a chave com que ficou.
func (n *Nucleo) salvarTimeDaTela(projeto, chave, versao string, t TimePronto) (string, error) {
	t.Formato = formatoTime
	arrumarTime(&t)
	daqui := cmp.Or(t.Projeto, projeto) // as skills e os MCPs são os do projeto em que ele vale
	conta := n.claudeDo(daqui)
	pastaClaude := n.pastaDaConta(usoClaude, conta)
	m := Maquina{Skill: func(s string) bool { return temSkill(pastaClaude, daqui, s) }}
	if err := validarTime(t, m); err != nil {
		return "", noCampo(t, m, err)
	}
	pasta := cmp.Or(daqui, n.Casa)
	for i, x := range t.Membros {
		mcps, err := n.pedirMCPs(&espaco{RegWorkspace: RegWorkspace{Caminho: pasta}}, conta, pasta, x.MCPs) // do espaço, ela só usa o caminho
		if err != nil {
			return "", erroNoCampo{i + 1, "mcps", strings.TrimPrefix(err.Error(), "mcps: ")}
		}
		t.Membros[i].MCPs = mcps
	}
	b, err := textoDoTime(t)
	if err != nil {
		return "", noCampo(t, m, err)
	}
	travaTimes.Lock()
	defer travaTimes.Unlock()
	if err := n.substituirTime(chave, versao, b); err != nil {
		return "", noCampo(t, m, err)
	}
	return chaveNome(t.Nome), nil
}

func (n *Nucleo) gravarTimeHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Chave  string     `json:"chave"`  // a do que a tela leu; vazia cria
		Versao string     `json:"versao"` // idem
		Time   TimePronto `json:"time"`
	}
	if !ler(w, r, &p) {
		return
	}
	_, projeto, _, err := n.projetoHTTP(r)
	chave := ""
	if err == nil {
		chave, err = n.salvarTimeDaTela(projeto, p.Chave, p.Versao, p.Time)
	}
	responderTime(w, map[string]any{"gravado": chave}, err)
}

func (n *Nucleo) apagarTimeHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Chave  string `json:"chave"`
		Versao string `json:"versao"`
	}
	if !ler(w, r, &p) {
		return
	}
	responderTime(w, map[string]any{}, n.apagarTime(p.Chave, p.Versao))
}

func (n *Nucleo) desfazerTimeHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Chave  string `json:"chave"`
		Versao string `json:"versao"` // a do que foi apagado
	}
	if !ler(w, r, &p) {
		return
	}
	err := chaveDeArquivo(p.Chave)
	if err == nil {
		err = n.restaurarTime(p.Chave, p.Versao)
	}
	responderTime(w, map[string]any{}, err)
}

// decidirPropostaTimeHTTP vale pelo arquivo, como o dos workflows: a proposta pode ter nascido em outro projeto. A pergunta
// dela, se está neste, é respondida junto.
func (n *Nucleo) decidirPropostaTimeHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Chave       string `json:"chave"`
		Versao      string `json:"versao"`       // a da proposta que o dono leu
		VersaoAtual string `json:"versao_atual"` // a do time que ela muda, como o app a leu
		Ok          *bool  `json:"ok"`
		Resposta    string `json:"resposta"`
	}
	if !ler(w, r, &p) {
		return
	}
	e, _, _, err := n.projetoHTTP(r)
	switch {
	case err != nil:
	case p.Ok == nil:
		err = errado("falta ok: true aprova, false recusa")
	case len([]rune(p.Resposta)) > maxTextoPergunta:
		err = errado("a resposta passa de %d letras", maxTextoPergunta)
	default:
		if err = chaveDeArquivo(p.Chave); err == nil {
			err = n.decidirPropostaTime(p.Chave, p.Versao, p.VersaoAtual, *p.Ok)
		}
	}
	if err == nil && e != nil {
		var ps []RegPergunta
		ps, err = e.reg.PerguntasDeWorkflow(alvoTime + p.Chave + "|" + p.Versao + "|")
		for _, x := range ps {
			_, err1 := n.registrarOk(e, x, *p.Ok, p.Resposta, efeitoDoTime(*p.Ok), true)
			err = errors.Join(err, err1)
		}
	}
	responderTime(w, map[string]any{}, err)
}
