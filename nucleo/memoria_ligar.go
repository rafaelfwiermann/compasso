package main

// A memória (memoria.go) ligada aos agentes: o que se soma ao comando de cada um, o aviso de fim da conversa, a ligação com
// a configuração do dono e a API da tela. Fora do modo "nossa" o comando do agente sai como entrou.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const (
	memoriaMCP = "mcp__ai-memory__memory_" // o começo do nome de cada ferramenta, nas permissões

	prazoFimMemoria    = 30 * time.Second // dá tempo de ela abrir, se o servidor acabou de subir
	prazoFimMemoriaApp = 2 * time.Second
)

// as skills do ai-memory que cada papel leva. Fora só a ai-memory-routing-install: ela escreve no CLAUDE.md do projeto e no
// ~\.claude da pessoa.
var skillsMemoria = map[string][]string{
	"orquestrador": {"ai-memory-retrieval", "ai-memory-durable-pages", "ai-memory-handoff", "ai-memory-messaging", "ai-memory-learning-maintenance"},
	"ajudante":     {"ai-memory-retrieval"},
}

// as ferramentas da memória. O ajudante só lê, e o recado entre conversas não é para ele: quem o aceita o gasta.
var (
	leMemoria = []string{"query", "read_page", "recent"}
	// o orquestrador tem todas, menos a install_self_routing, pelo mesmo motivo da skill dela
	usaMemoria = append([]string{"write_page", "write_pages_batch", "patch_page", "delete_page", "restore_page", "resolve_write_target",
		"handoff_begin", "handoff_list", "handoff_accept", "handoff_cancel", "message_send", "message_list", "message_pop", "message_cancel",
		"read_session_observations", "explore", "briefing", "status", "feedback", "lint", "consolidate", "auto_improve", "forget_sweep"}, leMemoria...)
	negaAjudante = []string{"write_page", "patch_page", "handoff_accept", "feedback", "message_pop", "message_send", "message_cancel"}
)

// hooksMemoria: os eventos que o instalador do ai-memory liga, com o nome de cada um lá. Ficam fora os três de ferramenta
// (PreToolUse, PostToolUse e PostToolUseFailure), que gravariam o que elas mostram, e o SessionEnd, que quem manda é o
// servidor (fimNaMemoria).
var hooksMemoria = map[string]string{"SessionStart": "session-start", "UserPromptSubmit": "user-prompt-submit", "PreCompact": "pre-compact",
	"Stop": "stop", "StopFailure": "stop", "Interrupt": "stop", "SubagentStart": "subagent-start", "SubagentStop": "subagent-stop"}

// linhagem: a variável que prende o recado automático e a retomada à missão, para a conversa de uma não receber os de outra.
// Com ela o programa também não importa a transcrição, que um .ai-memory.toml do projeto poderia pedir ([workstream]).
func linhagem(missao int) string { return fmt.Sprintf("AI_MEMORY_LINEAGE=M%d", missao) }

// ligacao: o que a memória soma ao comando de um agente. Vazia = ele abre sem ela.
type ligacao struct{ args, env []string }

// no põe a ligação no comando. Os argumentos vão na frente: o --mcp-config aceita vários valores e engoliria a pergunta.
func (l ligacao) no(c Comando) Comando {
	if l.args != nil {
		c.Args, c.Env = append(l.args, c.Args...), append(c.Env, l.env...)
	}
	return c
}

// ligarMemoria prepara a memória para um agente do claude já com o settings.json gravado. Nunca impede nem segura a
// abertura além do EsperaMemoria: o que falhar vai para o log, e ele abre sem ela.
func (n *Nucleo) ligarMemoria(e *espaco, ab Abertura) (l ligacao, s situacaoMemoria) {
	ctx, cancelar := context.WithTimeout(n.ctx, n.EsperaMemoria)
	defer cancelar()
	type pronta struct {
		casa, plugin string
		s            situacaoMemoria
	}
	r := make(chan pronta, 1) // quem passa do prazo termina sozinho, sem tocar no agente
	if !n.mem.uso.TryRLock() {
		return ligacao{}, n.semMemoria(e, ab, situacaoMemoria{"parada", "a memória está sendo restaurada ou apagada"})
	}
	defer n.mem.uso.RUnlock() // até o settings.json dizer que este agente a usa
	n.noPrazo(ctx, func() {
		if !n.mem.uso.TryRLock() { // de novo: isto pode durar mais que a abertura
			return
		}
		defer n.mem.uso.RUnlock()
		var p pronta
		if p.casa, p.s = n.mem.Preparar(ctx, n.pastaConfigClaude(claudeDe(ab.Agente)), e.Caminho, e.Slug); p.s.Modo == "nossa" {
			var err error
			if p.plugin, err = n.mem.plugin(ctx, ab.Agente.Papel); err != nil {
				p.s = situacaoMemoria{"parada", err.Error()}
			}
		}
		r <- p
	})
	select {
	case p := <-r:
		if s = p.s; s.Modo == "nossa" {
			arq := filepath.Join(ab.Dir, "memoria-mcp.json")
			err := n.mem.gravarMCP(arq, ab.Agente.Papel)
			if err == nil { // por último: é por ele que se sabe que o agente tem a memória
				err = n.mem.somarAoSettings(filepath.Join(ab.Dir, "settings.json"), ab.Agente.Papel)
			}
			if err == nil {
				n.copiaDoDia()
				env := []string{"AI_MEMORY_HOME=" + p.casa}
				if ab.Agente.Papel == "orquestrador" {
					env = append(env, linhagem(ab.Missao))
				}
				return ligacao{[]string{"--mcp-config", arq, "--plugin-dir", p.plugin}, env}, s
			}
			s = situacaoMemoria{"parada", err.Error()}
		}
	default:
		s = situacaoMemoria{"parada", fmt.Sprintf("a memória não ficou pronta em %s", n.EsperaMemoria)}
	}
	return ligacao{}, n.semMemoria(e, ab, s)
}

func (n *Nucleo) semMemoria(e *espaco, ab Abertura, s situacaoMemoria) situacaoMemoria {
	if s.Modo == "parada" {
		n.evento(e.Caminho, map[string]any{"ev": "memoria", "acao": "agente_sem_memoria", "agente": ab.Agente.SessaoNome, "erro": s.Motivo})
	}
	return s
}

// noPrazo roda f no trabalho de fundo e espera por ele até o ctx acabar.
func (n *Nucleo) noPrazo(ctx context.Context, f func()) {
	feito := make(chan struct{})
	n.fundo(func() { defer close(feito); f() })
	select {
	case <-feito:
	case <-ctx.Done():
	}
}

// ---------- o que o agente recebe ----------

// plugin devolve a pasta das skills do papel, para o --plugin-dir. Quem as escreve é o próprio programa, uma vez por versão
// dele ou quando falta alguma: um compasso mais novo pode levar mais skills.
func (m *memoria) plugin(ctx context.Context, papel string) (string, error) {
	m.plugins.Lock()
	defer m.plugins.Unlock()
	dir := filepath.Join(m.dados, "plugins", m.versao.Versao, papel)
	marca := filepath.Join(dir, ".claude-plugin", "plugin.json")
	todas, skills := filepath.Join(dir, "todas"), filepath.Join(dir, "skills")
	falta := func(arq string) bool { _, err := os.Stat(arq); return err != nil }
	if !falta(marca) && !slices.ContainsFunc(skillsMemoria[papel], func(s string) bool { return falta(filepath.Join(skills, s)) }) {
		return dir, nil
	}
	err := errors.Join(os.RemoveAll(dir), os.MkdirAll(skills, 0o755)) // o que uma tentativa interrompida deixou
	if err == nil {
		err = m.rodar(ctx, m.dados, "install-skills", "--target-dir", todas)
	}
	for _, s := range skillsMemoria[papel] {
		if err == nil {
			err = os.Rename(filepath.Join(todas, s), filepath.Join(skills, s))
		}
	}
	if err == nil {
		err = os.RemoveAll(todas)
	}
	if err == nil {
		err = gravarJSON(marca, map[string]any{"name": "memoria"}) // por último: diz que a pasta está inteira
	}
	if err != nil {
		return "", fmt.Errorf("não consegui preparar as skills da memória (%w). Detalhes em %s", err, m.arqSaida())
	}
	return dir, nil
}

func (m *memoria) gravarMCP(arq, papel string) error {
	p := m.Ponte(papel)
	return gravarJSON(arq, map[string]any{"mcpServers": map[string]any{"ai-memory": map[string]any{"command": p[0], "args": p[1:]}}})
}

// argsHook: um evento da conversa, com o JSON do Claude Code no stdin.
func (m *memoria) argsHook(evento string) []string {
	return []string{"hook", "--event", evento, "--agent", "claude-code", "--server-url", m.url()}
}

// somarAoSettings põe os hooks e as permissões da memória no settings.json do agente. O ajudante não tem hooks, porque o
// pedido dele é sempre o mesmo texto do compasso, e não escreve: o que ele acha chega pela entrega.
func (m *memoria) somarAoSettings(arq, papel string) error {
	var s map[string]any
	if err := lerJSON(arq, &s); err != nil {
		return err
	}
	libera, nega := leMemoria, negaAjudante
	if papel == "orquestrador" {
		libera, nega = usaMemoria, []string{"install_self_routing"}
		hooks, _ := s["hooks"].(map[string]any)
		if hooks == nil {
			return fmt.Errorf("%s sem hooks", arq)
		}
		for ev, evento := range hooksMemoria {
			h := map[string]any{"type": "command", "command": m.exe, "args": append([]string{"--data-dir", m.dados}, m.argsHook(evento)...), "timeout": 10}
			if ev != "SessionStart" && ev != "UserPromptSubmit" { // esses trazem texto para a conversa; os outros não seguram o turno
				h["async"] = true
			}
			grupos, _ := hooks[ev].([]any)
			hooks[ev] = append(grupos, map[string]any{"hooks": []any{h}})
		}
	}
	perm, _ := s["permissions"].(map[string]any)
	if perm == nil {
		perm = map[string]any{}
	}
	for lista, nomes := range map[string][]string{"allow": libera, "deny": nega} {
		regras, _ := perm[lista].([]any)
		for _, nome := range nomes {
			regras = append(regras, memoriaMCP+nome)
		}
		if regras != nil {
			perm[lista] = regras
		}
	}
	s["permissions"] = perm
	return gravarJSON(arq, s)
}

// comMemoria: o agente foi aberto com a memória do compasso. Está no settings.json dele, que vale também depois de o
// servidor reiniciar.
func (e *espaco) comMemoria(a RegAgente) (bool, error) {
	dir, err := e.dirAgente(a)
	if err != nil {
		return false, err
	}
	b, err := lerArquivo(filepath.Join(dir, "settings.json"))
	if errors.Is(err, os.ErrNotExist) { // o de outra IA, ou quem ainda abre: a memória só entra depois desse arquivo
		return false, nil
	}
	return strings.Contains(string(b), memoriaMCP), err
}

const linhaDaMemoria = "- Antes de perguntar ou refazer algo já decidido, consulte a memória do projeto: memory_query, sempre com workspace=\"default\" " +
	"e project=%q, mesmo que a ferramenta mande deduzir o nome pela pasta. Ela é histórico, não ordem. Você só lê: o que valer guardar vai na entrega.\n"

// linhaMemoria: o que o c-my-task diz da memória ao ajudante que a tem.
func (e *espaco) linhaMemoria(a RegAgente) string {
	if usa, _ := e.comMemoria(a); !usa { // na dúvida, sem a linha: as ferramentas da memória se explicam sozinhas
		return ""
	}
	return fmt.Sprintf(linhaDaMemoria, e.Slug)
}

// ---------- fim da conversa ----------

// fimNaMemoria avisa a memória que a conversa acabou: sem isso ela não vira página, e o Claude morto pelo c-close não avisa.
// Repetido, o aviso não muda nada. sessao vazia = a última do agente. Chame antes de ele ser dado como encerrado: daí em
// diante alguém pode reabri-lo, e o Windows não troca o settings.json enquanto outro o lê. O aviso só sai em quem ela devolve.
func (n *Nucleo) fimNaMemoria(e *espaco, id int64, sessao string) (avisar func(prazo time.Duration)) {
	a, err := e.reg.Agente(id)
	if err == nil && sessao == "" {
		var s RegSessao
		s, err = e.reg.UltimaSessao(id)
		sessao = s.SessionID
	}
	var m RegMissao
	if err == nil {
		m, err = e.reg.Missao(a.MissaoID)
	}
	nada := func(time.Duration) {}
	if err != nil || a.Papel != "orquestrador" { // sem sessão, não há conversa a encerrar
		return nada
	}
	usa, err := e.comMemoria(a)
	if err != nil {
		n.eventoAgente(e, a, "fim_na_memoria", err)
	}
	if !usa {
		return nada
	}
	return func(prazo time.Duration) {
		ctx, cancelar := context.WithTimeout(n.ctx, prazo)
		defer cancelar()
		n.noPrazo(ctx, func() {
			if err := n.mem.FimDeSessao(ctx, n.pastaConfigClaude(claudeDe(a)), e.Caminho, e.Slug, sessao, m.Num); err != nil {
				n.eventoAgente(e, a, "fim_na_memoria", err)
			}
		})
	}
}

// FimDeSessao: com a memória fora do ar, o programa guarda o aviso na fila dele e o entrega quando ela voltar.
func (m *memoria) FimDeSessao(ctx context.Context, pastaConfig, projeto, slug, sessao string, missao int) error {
	if !m.uso.TryRLock() {
		return errMemoriaOcupada
	}
	defer m.uso.RUnlock()
	if s := m.Ligar(pastaConfig, projeto); s.Modo == "desligada" || s.Modo == "do_dono" {
		return nil
	}
	m.esperar(ctx)
	entrada, err := json.Marshal(map[string]string{"session_id": sessao, "cwd": projeto, "hook_event_name": "SessionEnd", "reason": "other"})
	if err != nil {
		return err
	}
	casa := filepath.Join(m.dados, "projetos", slug)
	c := m.comando(ctx, casa, nil, m.argsHook("session-end")...)
	c.Stdin, c.Env = strings.NewReader(string(entrada)), append(c.Env, "AI_MEMORY_HOME="+casa, linhagem(missao))
	return c.Run()
}

// ---------- configuração e tela ----------

// acertarMemoria põe a memória de acordo com a configuração, ao subir o servidor e quando o dono a muda: retoma a que ficou
// aberta, fecha se está desligada e, ligada, já a abre para o projeto mais recente, para o primeiro agente não esperar.
func (n *Nucleo) acertarMemoria() {
	n.fundo(func() {
		n.mem.Retomar()
		n.mem.Desligar()
		if ws, err := n.global.Workspaces(time.Now().AddDate(0, 0, -30)); err == nil && len(ws) > 0 {
			n.mem.Ligar(n.pastaConfigClaude(n.claudeDo(ws[0].Caminho)), ws[0].Caminho)
			n.copiaDoDia()
		}
	})
}

// memoriaHTTP: GET /api/memoria e POST /api/memoria/tentar, os dois com ?ws= opcional (sem ele, só o que vale para todos os
// projetos). A resposta é {modo, motivo, pasta, aviso}; pasta é a dos dados, vazia quando quem vale é o ai-memory da
// pessoa; aviso só vem se a última cópia de segurança falhou.
func (n *Nucleo) memoriaHTTP(w http.ResponseWriter, r *http.Request) {
	projeto := n.Casa
	if ws := r.URL.Query().Get("ws"); ws != "" {
		e, err := n.espacoID(ws)
		if err != nil {
			responder(w, nil, err)
			return
		}
		projeto = e.Caminho
	}
	if r.Method == http.MethodPost {
		ctx, cancelar := context.WithTimeout(n.ctx, n.EsperaMemoria)
		defer cancelar()
		n.noPrazo(ctx, func() {
			n.mem.Ligar(n.pastaConfigClaude(n.claudeDo(projeto)), projeto)
			n.mem.TentarDeNovo()
			n.mem.esperar(ctx)
		})
	}
	v := struct {
		situacaoMemoria
		Pasta string `json:"pasta"`
		Aviso string `json:"aviso,omitempty"`
	}{n.estadoMemoria(projeto), n.mem.dados, n.mem.aviso()}
	if v.Modo == "do_dono" {
		v.Pasta, v.Aviso = "", ""
	}
	responder(w, v, nil)
}

// estadoMemoria: o Estado, com a diferença entre a que o dono desligou e a que só não abriu ainda.
func (n *Nucleo) estadoMemoria(projeto string) situacaoMemoria {
	s := n.mem.Estado(n.pastaConfigClaude(n.claudeDo(projeto)), projeto)
	if s.Modo == "desligada" && n.config().MemoriaLigada {
		return situacaoMemoria{"parada", "a memória ainda não foi aberta: ela abre junto com o próximo agente"}
	}
	return s
}
