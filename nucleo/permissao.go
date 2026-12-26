package main

// O ajudante que pede permissão para um comando: o compasso recusa na hora e diz como refazer, para ele não ficar parado
// esperando o dono (configuração ajudante_permissao). Mesmo em bypass, o Claude Code pergunta antes de alguns comandos.

// maxRecusas por turno: quem insiste depois disso não achou outro jeito, e a pergunta aparece para o dono.
const maxRecusas = 3

const recadoRecusa = "compasso: o comando NÃO rodou, porque o programa em que você roda pediu permissão para ele e aqui ninguém responde na hora. " +
	"O motivo mais comum é apagar um alvo que só se descobre na hora. " +
	"Refaça com o caminho inteiro escrito por extenso, sem $(...), sem variável e sem *. " +
	"Se não há outro jeito, chame c-deliver com estado blocked e diga o que precisa."

// recusavel: só comando de ajudante. A pergunta ao dono, o plano e as ferramentas de MCP esperam por ele.
func recusavel(a RegAgente, h sinalHook) bool {
	return a.Papel == "ajudante" && h.Evento == "PermissionRequest" && (h.Ferramenta == "Bash" || h.Ferramenta == "PowerShell")
}

// respostaRecusa: o que o hook PermissionRequest devolve para o Claude Code recusar (code.claude.com/docs/en/hooks).
func respostaRecusa() map[string]any {
	return map[string]any{"hookSpecificOutput": map[string]any{"hookEventName": "PermissionRequest",
		"decision": map[string]any{"behavior": "deny", "message": recadoRecusa}}}
}
