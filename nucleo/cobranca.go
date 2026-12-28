// Variáveis que trocam a assinatura da pessoa por cobrança por uso ou por outro serviço (Claude Code, Codex e
// Antigravity). Nenhum agente nem leitura de limite as recebe; o proxy da empresa e a escolha de modelo continuam.
// Do Claude, também o que os arquivos de configuração põem no lugar da assinatura (os que têm isso: cobranca_arquivo.go).
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// semCobranca: a mesma expressão do COBRANCA de app\src\main\ptys.ts (o contrato.test.ts compara as duas). Vale para o Go e
// para o -match do PowerShell, então sem (?i): os dois lados ligam isso por fora.
const semCobranca = `^(ANTHROPIC_([A-Z]+_)*(API_KEY|AUTH_TOKEN|BASE_URL)|ANTHROPIC_(CONFIG_DIR|CUSTOM_HEADERS|PROFILE|FEDERATION_RULE_ID|IDENTITY_TOKEN(_FILE)?)|AWS_BEARER_TOKEN_BEDROCK|OPENAI_(API_KEY|BASE_URL|FEDERATION_RULE_ID|IDENTITY_TOKEN_FILE)|CODEX_(API_KEY|ACCESS_TOKEN)|GEMINI_API_KEY|GOOGLE_(API_KEY|GEMINI_BASE_URL|VERTEX_BASE_URL|GENAI_USE_(VERTEXAI|ENTERPRISE))|AGY_(ADC_AUTH|LLM_GATEWAY_(API_KEY|URL)))$`

var reCobranca = regexp.MustCompile(`(?i)` + semCobranca)

// soAssinatura vai no --settings do Claude, que vence os arquivos da pessoa e do projeto sem mexer neles (a política da
// empresa ainda vence). O mesmo texto do SO_ASSINATURA de app\src\main\avulsos.ts (o contrato.test.ts compara os dois).
// Vazio desliga; null faria o Claude pular o --settings inteiro, com os hooks. O perfil é um que não existe, porque vazio
// seria o padrão da pessoa. O CLAUDE_CODE_OAUTH_TOKEN fica de fora: é a assinatura da pessoa (claude setup-token), e o Claude
// não o aceita de um arquivo do projeto. Conferido na 2.1.357.
const soAssinatura = `{"apiKeyHelper":"","customHeadersHelper":"","forceLoginMethod":"claudeai","env":{` +
	`"ANTHROPIC_API_KEY":"","ANTHROPIC_AUTH_TOKEN":"","ANTHROPIC_BASE_URL":"","ANTHROPIC_CUSTOM_HEADERS":"",` +
	`"ANTHROPIC_FEDERATION_RULE_ID":"","ANTHROPIC_IDENTITY_TOKEN":"","ANTHROPIC_IDENTITY_TOKEN_FILE":"","ANTHROPIC_PROFILE":"compasso-sem-perfil",` +
	`"CLAUDE_CODE_USE_ANTHROPIC_AWS":"","CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD":"","CLAUDE_CODE_USE_BEDROCK":"",` +
	`"CLAUDE_CODE_USE_FOUNDRY":"","CLAUDE_CODE_USE_GATEWAY":"","CLAUDE_CODE_USE_MANTLE":"","CLAUDE_CODE_USE_VERTEX":""}}`

// certificados: as variáveis que dizem em que certificado o Claude confia. O projeto não escolhe: valem as da pessoa. As
// mesmas do CERTIFICADOS de app\src\main\avulsos.ts (o contrato.test.ts compara). As outras de certificado que o Claude
// Code documenta não precisam disto (conferido na 2.1.357).
var certificados = []string{"NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED"}

// certificadosDaPessoa: o que o settings.json dela diz ou, sem ele, o Windows; vazio = o padrão do Claude. Com o arquivo
// ilegível vale o Windows, como no próprio Claude. pasta: a da conta. Lê também pasta de rede: é a pasta da pessoa, e sem o certificado da
// empresa nada conecta.
func certificadosDaPessoa(pasta string) map[string]string {
	var s struct{ Env map[string]any }
	b, _ := lerPequeno(filepath.Join(pasta, "settings.json"))
	if json.Unmarshal(b, &s) != nil {
		s.Env = nil
	}
	valores := map[string]string{}
	for _, nome := range certificados {
		valores[nome] = os.Getenv(nome)
		for _, k := range ordenadas(s.Env) {
			if v := s.Env[k]; v != nil && strings.EqualFold(k, nome) {
				valores[nome] = fmt.Sprint(v) // o Claude aceita 0 sem aspas
			}
		}
	}
	return valores
}

// forcarAssinatura soma ao settings.json de um agente o soAssinatura e os certificados da pessoa, os da pasta da conta em que ele abre.
func forcarAssinatura(s map[string]any, pasta string) {
	if err := json.Unmarshal([]byte(soAssinatura), &s); err != nil {
		panic(err) // a constante está errada
	}
	env := s["env"].(map[string]any)
	for nome, valor := range certificadosDaPessoa(pasta) {
		env[nome] = valor
	}
}

// arquivoManda: o dono escolheu, para este projeto, valer o que os arquivos de configuração mandam.
func (n *Nucleo) arquivoManda(projeto string) bool {
	return n.config().ArquivoManda[chavePasta(projeto)]
}

// ignorados é a linha do c-delegate que diz em que arquivos do projeto há chave, endereço, certificado ou comando que o
// ajudante não vai usar. Vazia: não há, o dono mandou usar, ou a CLI não é o claude. pasta é onde ele trabalha: o Claude lê os
// arquivos dela, e não os do projeto.
func (n *Nucleo) ignorados(projeto, pasta, exe string) string {
	if !ehClaude(exe) {
		return ""
	}
	if n.arquivoManda(projeto) {
		return faltaNaPasta(projeto, pasta, n.Casa)
	}
	var r respostaCobranca
	r.claudeDoProjeto(pasta, n.Casa)
	var nomes []string
	for _, a := range r.Achados {
		nome := `.claude\` + filepath.Base(a.Arquivo)
		if len(nomes) == 0 || nomes[len(nomes)-1] != nome { // os de um arquivo vêm juntos
			nomes = append(nomes, nome)
		}
	}
	if len(nomes) == 0 {
		return ""
	}
	return "\nO ajudante abre pela assinatura do dono: a chave, o endereço, o certificado ou o comando de acesso em " + strings.Join(nomes, " e ") +
		" do projeto foi ignorado."
}

// faltaNaPasta: no projeto liberado, o settings.local.json costuma ficar fora do git, e a cópia de trabalho não o tem: o que
// ele manda não vale para quem abre nela.
func faltaNaPasta(projeto, pasta, casa string) string {
	const local = `.claude\settings.local.json`
	var r respostaCobranca
	r.claude("projeto", filepath.Join(projeto, local))
	if _, err := os.Stat(filepath.Join(pasta, local)); len(r.Achados) == 0 || err == nil {
		return ""
	}
	return "\nAtenção: a chave, o endereço ou o comando de acesso que o dono liberou está em " + local + " do projeto, e a pasta do ajudante não " +
		"tem esse arquivo: ele abre sem isso."
}
