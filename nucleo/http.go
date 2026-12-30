package main

// API HTTP do servidor: as rotas /mcp, /interno/* (hooks e lançador) e /api/* (app), e como se lê o pedido e se responde.

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Handler serve /mcp, /interno/* e /api/*. Quem pode chamar cada rota está em donoDaRota (chave.go).
func (n *Nucleo) Handler() http.Handler {
	aberto, comDecisor, fechado := n.servidorMCP(false), n.servidorMCP(true), n.mcpFechado()
	mux := http.NewServeMux()
	// o go-sdk já recusa Host que não é local, e navegador não manda application/json a outra origem sem preflight
	mux.Handle("/mcp", mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		c, err := n.quem(r.Header)
		switch {
		case err != nil:
			return fechado
		case n.decisorRoda(c.e):
			return comDecisor
		}
		return aberto
	}, &mcp.StreamableHTTPOptions{Stateless: true, PropagateRequestCancellation: true}))

	api := rotas{http.NewServeMux()}
	api.HandleFunc("POST /interno/ola", n.segurando(func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			WS     string `json:"ws"`
			Agente int64  `json:"agente"`
			PID    int    `json:"pid"`
			Vez    int    `json:"vez"` // a tentativa do script do terminal; o antigo não a manda
		}
		if !ler(w, r, &p) {
			return
		}
		e, err := n.espacoID(p.WS)
		var a RegAgente
		if err == nil {
			a, err = n.ola(e, p.Agente, p.PID)
		}
		v := map[string]any{"agente": p.Agente, "sessao_nome": a.SessaoNome, "estado": a.Estado}
		if err == nil && a.Terminal == "wt" { // o run.ps1 fica em disco: a chave só pode chegar a ele por aqui
			v["chave"], err = n.darChave(e, a, p.Vez)
		}
		responder(w, v, err)
	}))
	api.HandleFunc("POST /interno/caiu", n.segurando(func(w http.ResponseWriter, r *http.Request) {
		var q quedaNoApp
		if !ler(w, r, &q) {
			return
		}
		if q.PID <= 0 {
			http.Error(w, "pid inválido", http.StatusBadRequest)
			return
		}
		deNovo, err := n.caiuNoApp(q)
		responder(w, map[string]any{"de_novo": deNovo}, err)
	}))
	api.HandleFunc("POST /interno/sessao", func(w http.ResponseWriter, r *http.Request) {
		var h sessaoHook
		e, a, ok := n.agenteDaURL(w, r)
		if !ok || !ler(w, r, &h) {
			return
		}
		if err := n.sessao(e, a, h, r.Header.Get("X-Compasso-Inbox")); err != nil {
			n.eventoAgente(e, a, "sessao", err)
			responder(w, nil, err)
			return
		}
		n.sinal(e, a, r.URL.Query().Get("ab"), sinalHook{Evento: h.Evento}) // /clear, --resume e fim fecham o diálogo do principal
		// o "nucleo hook" repassa o corpo ao stdout, que entra na conversa
		if txt := n.frentesNaConversa(e, a, h); txt != "" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = io.WriteString(w, txt)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	api.HandleFunc("POST /interno/espera", func(w http.ResponseWriter, r *http.Request) {
		e, a, ok := n.agenteDaURL(w, r)
		if !ok {
			return
		}
		var h sinalHook
		// o PostToolUse traz a saída inteira da ferramenta: o limite do ler não serve
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<20)).Decode(&h); err != nil {
			n.eventoAgente(e, a, "espera", err)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if err := n.sessaoPerdida(e, a, r.URL.Query().Get("ab"), h); err != nil {
			n.eventoAgente(e, a, "sessao", err)
		}
		if motivo := n.barrarContinuacao(e, a, h); motivo != "" {
			responder(w, map[string]any{"decision": "block", "reason": motivo}, nil)
			return
		} else if n.sinal(e, a, r.URL.Query().Get("ab"), h) {
			responder(w, respostaRecusa(), nil)
			return
		}
		w.WriteHeader(http.StatusNoContent) // sem corpo: fora a continuação barrada e a permissão recusada, o hook não decide nada
	})
	// 200 = aviso no corpo; 204 ou 503 = peça de novo; 410 = saia sem acordar
	api.HandleFunc("GET "+rotaAguardar, func(w http.ResponseWriter, r *http.Request) {
		e, a, ok := n.agenteDaURL(w, r)
		if !ok {
			return
		}
		aviso, sair, err := n.aguardar(r.Context(), e, a, r.URL.Query().Get("ab"))
		switch {
		case n.ctx.Err() != nil && aviso == "":
			w.WriteHeader(http.StatusServiceUnavailable)
		case err != nil:
			n.eventoAgente(e, a, "aguardar", err)
			responder(w, nil, err)
		case sair:
			w.WriteHeader(http.StatusGone)
		case aviso == "":
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = io.WriteString(w, abreAviso+aviso)
		}
	})
	api.HandleFunc("POST /interno/encerrar", func(w http.ResponseWriter, _ *http.Request) {
		total, err := n.encerrarNoApp(n.projetos())
		responder(w, map[string]any{"encerrados": total}, err)
	})
	api.HandleFunc("POST /api/orquestrador", n.segurando(func(w http.ResponseWriter, r *http.Request) {
		var p pedidoOrq
		if !ler(w, r, &p) {
			return
		}
		v, err := n.orquestrador(p)
		if v.Pausado {
			responder(w, respostaPausada{v.WS, v.Missao, true}, err)
			return
		}
		responder(w, v, err)
	}))
	api.HandleFunc("POST /api/orquestrador/escrevendo", n.escrevendo)
	for rota, f := range map[string]func(*espaco, int64) (RegAgente, error){
		"ajudante/reabrir":     n.reabrirAjudante,
		"ajudante/fechar":      n.fecharPeloDono, // na fila: sai dela sem abrir
		"ajudante/abrir-agora": n.abrirAgora,
		"agente/recomecar":     n.recomecar,
		"agente/continuar":     n.despausar,
	} {
		api.HandleFunc("POST /api/"+rota, n.segurando(func(w http.ResponseWriter, r *http.Request) {
			var p struct {
				WS     string `json:"ws"`
				Agente int64  `json:"agente"`
			}
			if !ler(w, r, &p) {
				return
			}
			e, devolver, err := n.usar(func() (*espaco, error) { return n.espacoID(p.WS) })
			var a RegAgente
			if err == nil {
				defer devolver()
				a, err = f(e, p.Agente)
			}
			responder(w, map[string]any{"agente": a.ID, "estado": a.Estado}, err)
		}))
	}
	api.HandleFunc("GET /api/agente/pausar", n.podePausarHTTP)
	api.HandleFunc("POST /api/agente/pausar", n.segurando(n.pausarHTTP))
	api.HandleFunc("GET /api/arvore", func(w http.ResponseWriter, r *http.Request) {
		e, err := n.espacoID(r.URL.Query().Get("ws"))
		if p := r.URL.Query().Get("projeto"); p != "" {
			e, err = n.espaco(p)
		}
		var v arvore
		if err == nil {
			v, err = n.arvore(e)
		}
		responder(w, v, err)
	})
	api.HandleFunc("GET /api/projetos", n.projetosHTTP)
	api.HandleFunc("GET /api/projeto", n.conferirPastaHTTP)
	api.HandleFunc("POST /api/projeto/abrir", n.segurando(projetoHTTP(n, n.abrirProjeto)))
	api.HandleFunc("POST /api/projeto/procurar", n.segurando(projetoHTTP(n, n.procurarProjeto)))
	api.HandleFunc("POST /api/projeto/fechar", n.segurando(projetoHTTP(n, n.fecharProjeto)))
	api.HandleFunc("POST /api/projeto/esquecer", n.segurando(projetoHTTP(n, n.esquecerProjeto)))
	api.HandleFunc("GET /api/prints", n.printsHTTP)
	api.HandleFunc("GET /api/eventos", n.eventos)
	api.HandleFunc("GET /api/conversa", n.conversaHTTP)
	api.HandleFunc("GET /api/conversa/texto", n.textoConversaHTTP)
	api.HandleFunc("GET /api/config", n.lerConfigHTTP)
	api.HandleFunc("POST /api/config", n.mudarConfigHTTP)
	api.HandleFunc("POST /api/contas/adicionar", contaHTTP(func(p pedidoContaNova) (contaAdicionada, error) { return n.adicionarELevar(p) }))
	api.HandleFunc("POST /api/contas/levar", contaHTTP(func(p pedidoLevar) (levados, error) { return n.levarParaConta(p.Conta, p.Fazer, p.Trocar) }))
	api.HandleFunc("POST /api/contas/renomear", contaHTTP(func(p pedidoNomeDaConta) (Config, error) { return n.renomearConta(p.Conta, p.Nome) }))
	api.HandleFunc("POST /api/contas/tirar", contaHTTP(func(p pedidoTirar) (Config, error) { return n.tirarConta(p.Conta, p.Fechar...) }))
	api.HandleFunc("POST /api/contas/abertos", contaHTTP(func(p pedidoConta) (respostaAbertos, error) { return n.abertosDaConta(p.Conta) }))
	api.HandleFunc("POST /api/contas/voltar", contaHTTP(func(p pedidoConta) (Config, error) { return n.voltarConta(p.Conta) }))
	api.HandleFunc("POST /api/contas/tetos", contaHTTP(func(p pedidoTetos) (Config, error) { return n.tetosDaConta(p.Conta, p.Teto5hPct, p.TetoSemanaPct) }))
	api.HandleFunc("POST /api/contas/padrao", contaHTTP(func(p pedidoConta) (Config, error) { return n.contaPadrao(p.Conta) }))
	api.HandleFunc("POST /api/contas/projeto", contaHTTP(func(p pedidoContaDoProjeto) (Config, error) { return n.contaDoProjeto(p.Projeto, p.IA, p.Conta) }))
	api.HandleFunc("POST /api/contas/ligar", contaHTTP(func(p pedidoVariasContas) (Config, error) { return n.ligarVariasContas(p.IA, p.Ligado) }))
	api.HandleFunc("GET /api/mensagens", n.mensagensHTTP)
	api.HandleFunc("GET /api/memoria", n.memoriaHTTP)
	api.HandleFunc("POST /api/memoria/tentar", n.memoriaHTTP)
	api.HandleFunc("GET /api/memoria/dados", n.dadosDaMemoriaHTTP)
	for _, rota := range []string{"copiar", "restaurar", "apagar"} {
		api.HandleFunc("POST /api/memoria/"+rota, n.mudarMemoriaHTTP)
	}
	api.HandleFunc("GET /api/extras", n.segurando(n.extrasHTTP))
	api.HandleFunc("POST /api/extras", n.segurando(n.mudarExtraHTTP))
	api.HandleFunc("GET /api/tabela", n.lerTabelaHTTP)
	api.HandleFunc("POST /api/tabela", n.gravarTabelaHTTP)
	api.HandleFunc("GET /api/tabela/historico", n.historicoTabelaHTTP)
	api.HandleFunc("POST /api/tabela/desfazer", n.desfazerTabelaHTTP)
	api.HandleFunc("GET /api/decisor", n.decisorHTTP)
	api.HandleFunc("POST /api/decisor/chave", n.gravarChaveHTTP)
	api.HandleFunc("POST /api/decisor/chave/apagar", n.apagarChaveHTTP)
	api.HandleFunc("POST /api/decisor/chave/testar", n.testarChaveHTTP)
	api.HandleFunc("GET /api/voz", n.vozHTTP)
	api.HandleFunc("POST /api/voz/chave", n.gravarChaveVozHTTP)
	api.HandleFunc("POST /api/voz/chave/apagar", n.apagarChaveVozHTTP)
	api.HandleFunc("POST /api/voz/chave/testar", n.testarChaveVozHTTP)
	api.HandleFunc("POST /api/voz/transcrever", n.transcreverHTTP)
	api.HandleFunc("GET /api/workflows", n.listarWorkflowsHTTP)
	api.HandleFunc("POST /api/workflows", n.gravarWorkflowHTTP)
	api.HandleFunc("GET /api/workflows/um", n.umWorkflowHTTP)
	api.HandleFunc("POST /api/workflows/apagar", n.apagarWorkflowHTTP)
	api.HandleFunc("GET /api/workflows/historico", n.historicoWorkflowHTTP)
	api.HandleFunc("POST /api/workflows/desfazer", n.desfazerWorkflowHTTP)
	api.HandleFunc("GET /api/workflows/propostas", n.propostasHTTP)
	api.HandleFunc("POST /api/workflows/proposta", n.decidirPropostaHTTP)
	api.HandleFunc("POST /api/pergunta/ok", n.okHTTP)
	api.HandleFunc("GET /api/times", n.listarTimesHTTP)
	api.HandleFunc("GET /api/times/de-missao", n.timeDeMissaoHTTP)
	api.HandleFunc("POST /api/times", n.gravarTimeHTTP)
	api.HandleFunc("POST /api/times/apagar", n.apagarTimeHTTP)
	api.HandleFunc("POST /api/times/desfazer", n.desfazerTimeHTTP)
	api.HandleFunc("POST /api/times/proposta", n.decidirPropostaTimeHTTP)
	api.HandleFunc("POST /api/time/chamar", n.segurando(n.chamarMembroHTTP))
	api.HandleFunc("POST /api/navegador/resposta", n.respostaNavegadorHTTP)
	api.HandleFunc("GET /api/uso", n.usoHTTP)
	api.HandleFunc("GET /api/cobranca", n.cobrancaHTTP)
	api.HandleFunc("POST /api/uso/ler", n.lerUsoHTTP)
	api.HandleFunc("POST /api/uso/vivo", n.vivosHTTP)
	api.HandleFunc("POST /interno/uso", n.vivosHTTP)
	api.HandleFunc("POST /api/ia/claude/abrir", n.abrirClaudeHTTP)
	api.HandleFunc("POST /api/ia/codex/abrir", n.abrirIAHTTP(usoCodex))
	api.HandleFunc("POST /api/ia/antigravity/abrir", n.abrirIAHTTP(usoAntigravity))
	for _, ia := range iasConhecidas {
		api.HandleFunc("POST /api/ia/"+ia+"/modelos", n.mudarModelosHTTP(ia))
		api.HandleFunc("POST /api/ia/"+ia+"/modelos/atualizar", n.segurando(n.atualizarModelosHTTP(ia)))
	}
	api.HandleFunc("POST /api/ia/codex/abertos", n.abertosCodexHTTP)
	api.HandleFunc("GET /api/ia/codex/plano", n.segurando(n.planoCodexHTTP))
	api.HandleFunc("POST /api/ia/claude/modelos/adicionar", n.segurando(n.adicionarModeloHTTP))
	if n.Canal != "stable" {
		api.HandleFunc("POST /interno/recarregar", n.recarregar)
	}
	api.HandleFunc("POST /api/renomear", func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			WS     string `json:"ws"`
			Missao string `json:"missao"` // só para O<n> e A<n>
			argsRenomear
		}
		if !ler(w, r, &p) {
			return
		}
		e, err := n.espacoID(p.WS)
		nome := ""
		if err == nil {
			var m RegMissao
			if m, err = e.reg.MissaoPorCodigo(p.Missao); err == nil || errors.Is(err, sql.ErrNoRows) { // sem ela, o renomear diz se faz falta
				nome, err = n.renomear(e, m, p.argsRenomear)
			}
		}
		responder(w, map[string]any{"nome": nome}, err)
	})
	api.HandleFunc("POST /api/missao/arquivar", n.segurando(n.arquivarHTTP))
	local := func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		if r.Header.Get("Origin") != "" || (host != "127.0.0.1" && host != "localhost") {
			http.Error(w, "só para processos locais", http.StatusForbidden)
			return
		}
		if n.global == nil {
			http.Error(w, "servidor ainda não iniciado", http.StatusServiceUnavailable)
			return
		}
		if _, padrao := api.Handler(r); padrao != "" { // sem padrão é 404 ou 405
			if err := n.autorizar(donoDaRota[padrao], r); err != nil {
				responder(w, nil, err)
				return
			}
		}
		api.ServeHTTP(w, r)
	}
	mux.HandleFunc("/interno/", local)
	mux.HandleFunc("/api/", local)
	return mux
}

// segurando: o pedido que cria ou adota agente conta como vivo enquanto dura. 503 = o servidor está saindo: suba de novo.
func (n *Nucleo) segurando(f http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		k := "pedido|" + uuid.NewString()
		if !n.vida.Entrar(k) {
			http.Error(w, "servidor saindo", http.StatusServiceUnavailable)
			return
		}
		defer n.vida.Sair(k)
		f(w, r)
	}
}

func (n *Nucleo) agenteDaURL(w http.ResponseWriter, r *http.Request) (*espaco, RegAgente, bool) {
	q := r.URL.Query()
	id, err := strconv.ParseInt(q.Get("agente"), 10, 64)
	if err != nil {
		http.Error(w, "agente inválido", http.StatusBadRequest)
		return nil, RegAgente{}, false
	}
	e, err := n.espacoID(q.Get("ws"))
	var a RegAgente
	if err == nil {
		a, err = e.reg.Agente(id)
	}
	if err != nil {
		responder(w, nil, err)
		return nil, a, false
	}
	return e, a, true
}

func ler(w http.ResponseWriter, r *http.Request, v any) bool { return lerAte(w, r, v, 1<<20) }

func lerAte(w http.ResponseWriter, r *http.Request, v any, maximo int64) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maximo)).Decode(v); err != nil {
		http.Error(w, "JSON inválido: "+err.Error(), http.StatusBadRequest)
		return false
	}
	return true
}

// recusado: o pedido não cabe no estado de agora (409).
func recusado(formato string, args ...any) error {
	return fmt.Errorf(formato+": %w", append(args, ErrRegTransicao)...)
}

// textoLog é o erro sem a marca ": transição inválida" do recusado, que só serve ao código (errors.Is). O da conta traz o id no
// lugar do nome que o dono deu: é o que um registro grava.
func textoLog(err error) string {
	return strings.ReplaceAll(err.Error(), ": "+ErrRegTransicao.Error(), "")
}

// textoRecusa é o erro para quem lê, agente ou tela.
func textoRecusa(err error) string {
	s := textoLog(err)
	if da := (recusaConta{}); errors.As(err, &da) {
		s = strings.ReplaceAll(s, da.log, da.texto)
	}
	return s
}

// responder: 401 sem a chave certa, 404 não achei, 410 duplicado (o processo será morto), 409 transição ou conta recusada, 400 o resto.
func responder(w http.ResponseWriter, v any, err error) {
	cod := http.StatusOK
	switch {
	case err == nil:
	case errors.Is(err, errSemChave):
		cod = http.StatusUnauthorized
	case errors.Is(err, sql.ErrNoRows):
		cod = http.StatusNotFound
	case errors.Is(err, errDuplicado):
		cod = http.StatusGone
	case errors.Is(err, ErrRegTransicao), ehRecusaConta(err): // com o 400, a tela abriria o Claude avulso na conta do programa
		cod = http.StatusConflict
	default:
		cod = http.StatusBadRequest
	}
	if err != nil {
		texto := textoRecusa(err) // o 409 já diz o que a marca diria
		m := map[string]any{"erro": texto}
		if log := textoLog(err); log != texto { // o app registra este
			m["erro_log"] = log
		}
		var presos erroAbertos
		if errors.As(err, &presos) {
			m["abertos"] = presos.abertos
		}
		if campo := campoDoErro(err); campo != "" {
			m["campo"] = campo
		}
		var dele erroDoMembro
		if errors.As(err, &dele) {
			m["membro"] = dele.Nome
		}
		v = m
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(cod)
	_ = json.NewEncoder(w).Encode(v)
}
