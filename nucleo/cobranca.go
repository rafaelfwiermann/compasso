// Variáveis que trocam a assinatura da pessoa por cobrança por uso ou por outro serviço (Claude Code, Codex e
// Antigravity). Nenhum agente nem leitura de limite as recebe; o proxy da empresa e a escolha de modelo continuam.
package main

import "regexp"

// semCobranca: a mesma expressão do COBRANCA de app\src\main\ptys.ts (o ptys.test.ts compara as duas). Vale para o Go e
// para o -match do PowerShell, então sem (?i): os dois lados ligam isso por fora.
const semCobranca = `^(ANTHROPIC_([A-Z]+_)*(API_KEY|AUTH_TOKEN|BASE_URL)|ANTHROPIC_(CONFIG_DIR|CUSTOM_HEADERS|PROFILE|FEDERATION_RULE_ID|IDENTITY_TOKEN(_FILE)?)|AWS_BEARER_TOKEN_BEDROCK|OPENAI_(API_KEY|BASE_URL|FEDERATION_RULE_ID|IDENTITY_TOKEN_FILE)|CODEX_(API_KEY|ACCESS_TOKEN)|GEMINI_API_KEY|GOOGLE_(API_KEY|GEMINI_BASE_URL|VERTEX_BASE_URL|GENAI_USE_(VERTEXAI|ENTERPRISE))|AGY_(ADC_AUTH|LLM_GATEWAY_(API_KEY|URL)))$`

var reCobranca = regexp.MustCompile(`(?i)` + semCobranca)
