package main

// O "nucleo hook-codex", que o ajudante em Codex chama nos hooks dele (ajudante_codex.go): repassa o que veio ao servidor e, antes
// de cada ferramenta, nega git commit, git push e a pergunta ao dono. A negação é decidida aqui: vale com o servidor fora.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
	"unicode/utf16"
)

const (
	negaGit      = "compasso: o comando NÃO rodou. O ajudante não faz git commit nem git push: quem faz é o orquestrador. Siga sem isso."
	negaPergunta = "compasso: a pergunta NÃO foi feita, porque aqui ninguém responde. Decida você ou, se só o dono pode decidir, chame c-deliver com estado blocked e a pergunta."
	negaSemLer   = "compasso: não entendi o que o Codex ia rodar, e por isso neguei. Chame c-deliver com estado blocked e conte isto."
)

// reGitNegado: git, as opções dele, com ou sem valor, e então commit ou push. Pega também dentro de cmd /c "..." e bash -c '...'.
// shortcut: alias, variável e script passam, como no Claude; para fechar, só um git próprio no PATH do ajudante.
var reGitNegado = func() *regexp.Regexp {
	const valor = `(?:"[^"]*"|'[^']*'|[^\s"'])+`
	const opcao = `(?:-[cC]\s+` + valor + `|--(?:git-dir|work-tree|namespace|exec-path|super-prefix|config-env|attr-source)\s+` + valor + `|-` + valor + `)`
	return regexp.MustCompile(`(?i)\bgit(?:\.exe)?["']?\s+(?:` + opcao + `\s+)*["']?(?:commit|commit-tree|push)(?:[^\w.=/\\-]|$)`)
}()

// negarNoCodex: por que a ferramenta não roda; "" = roda. O texto de um arquivo que ele escreve não é comando, e as
// ferramentas de MCP não passam pela guarda, como no Claude.
func negarNoCodex(h sinalHook) string {
	switch {
	case strings.HasPrefix(h.Ferramenta, "request_user_input"):
		return negaPergunta
	case h.Ferramenta == "apply_patch" || strings.HasPrefix(h.Ferramenta, "mcp__"):
		return ""
	}
	var entrada any
	if json.Unmarshal(h.Entrada, &entrada) != nil {
		return negaSemLer
	}
	if reGitNegado.MatchString(strings.Join(textosDe(entrada), " ")) {
		return negaGit
	}
	return ""
}

// textosDe: todos os textos do JSON, na ordem das listas: o comando pode vir partido.
func textosDe(v any) (s []string) {
	switch v := v.(type) {
	case string:
		return []string{v}
	case []any:
		for _, x := range v {
			s = append(s, textosDe(x)...)
		}
	case map[string]any:
		for _, k := range ordenadas(v) {
			s = append(s, textosDe(v[k])...)
		}
	}
	return s
}

func hookDoCodex(entrada io.Reader, saida io.Writer) error {
	corpo, err := io.ReadAll(entrada)
	var h sinalHook
	if err == nil {
		err = json.Unmarshal(corpo, &h)
	}
	motivo := ""
	if err != nil { // pode ser o de antes de uma ferramenta
		motivo = negaSemLer
	} else if h.Evento == "PreToolUse" {
		motivo = negarNoCodex(h)
	}
	if motivo != "" {
		// com código de saída diferente de 0 o Codex ignoraria a resposta e rodaria o comando
		b, _ := json.Marshal(map[string]any{"hookSpecificOutput": map[string]any{"hookEventName": "PreToolUse",
			"permissionDecision": "deny", "permissionDecisionReason": motivo}})
		_, err := io.WriteString(saida, soASCII(b))
		return err
	}
	rota := "/interno/espera"
	switch h.Evento {
	case "SessionStart", "SessionEnd":
		rota = "/interno/sessao"
	case "PreToolUse": // o servidor só precisa saber que a guarda rodou: o comando não vai
		corpo, _ = json.Marshal(map[string]string{"hook_event_name": guardaDoCodex, "session_id": h.Sessao, "transcript_path": h.Transcricao})
	}
	var resposta bytes.Buffer
	if err := hookCliente(os.Getenv("COMPASSO_URL")+rota+"?"+os.Getenv(envDoHookCodex), bytes.NewReader(corpo), &resposta); err != nil {
		return err
	}
	if json.Valid(resposta.Bytes()) { // o texto solto do SessionStart é da conversa do orquestrador
		_, err = io.WriteString(saida, soASCII(resposta.Bytes()))
	}
	return err
}

// soASCII: a resposta passa pelo PowerShell, que trocaria os acentos.
func soASCII(js []byte) string {
	var b strings.Builder
	for _, r := range string(js) {
		if r < 0x80 {
			b.WriteRune(r)
			continue
		}
		for _, u := range utf16.Encode([]rune{r}) {
			fmt.Fprintf(&b, `\u%04x`, u)
		}
	}
	return b.String()
}
