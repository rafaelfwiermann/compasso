package main

// Configurações do dono: config.json na pasta do usuário do canal, lido e gravado só pelo servidor (GET e POST /api/config).

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

type Config struct {
	BypassOrquestrador bool `json:"bypass_orquestrador"`
	// pergunta sem resposta segue com a recomendada depois do prazo
	PerguntaPrazoLigado bool `json:"pergunta_prazo_ligado"`
	PerguntaPrazoS      int  `json:"pergunta_prazo_s"`
	// como o app mostra a missão na primeira vez; ultima: do jeito em que o dono a deixou
	AbrirMissaoEm string `json:"abrir_missao_em"`
	// ao abrir a missão, o orquestrador já conta como ela está (orquestrador.go); desligada, ele abre parado, sem gastar
	PedirSituacao bool `json:"pedir_situacao"`
	textosDoDono       // o que o dono acrescenta às mensagens automáticas (mensagens.go)
	// fila de ajudantes (fila.go): com o computador apertado, o ajudante novo espera
	FilaLigada         bool `json:"fila_ligada"`
	FilaMemoriaPct     int  `json:"fila_memoria_pct"`     // do total do computador, o que deve sobrar livre
	FilaProcessadorPct int  `json:"fila_processador_pct"` // 100: não olhar o processador
	FilaAvisoS         int  `json:"fila_aviso_s"`         // espera a partir da qual o orquestrador é avisado
	// quem parou pelo limite de uso continua sozinho quando ele volta (limite.go); vale na próxima abertura de cada agente
	LimiteContinuar bool `json:"limite_continuar"`
	// o app avisa no sino quando o limite acaba e quando volta
	LimiteAvisar bool `json:"limite_avisar"`
	// o orquestrador pausado volta sozinho quando chega um aviso (despausar.go); desligada, o aviso espera por ele
	PausadoVolta bool `json:"orquestrador_pausado_volta"`
	// com as 5 horas do Claude no teto, o ajudante novo espera na fila (fila_teto.go), mesmo com a fila do computador desligada
	FilaLimite5h bool `json:"fila_limite_5h"`
	// memória entre conversas (memoria.go); vale para os agentes abertos depois. Não mexe no ai-memory da própria pessoa
	MemoriaLigada bool `json:"memoria_ligada"`
	// imagem colada no terminal do app; arquivo: guardar e escrever o caminho (prints.go); area: o programa lê a área de transferência
	ColarImagem string `json:"colar_imagem"`
	// com que programa o app abre o terminal comum; novo: o PowerShell mais novo. Quem acha e abre é o app (shells.ts)
	TerminalComum string `json:"terminal_comum"`
	// quanto já se usou do limite em cada IA (limites_ligar.go); desligada, nenhum programa é aberto para ler
	UsoLigado   bool `json:"uso_ligado"`
	UsoACadaMin int  `json:"uso_a_cada_min"` // com agente vivo
	// a partir daqui o app avisa. São os do Claude, e só o das 5 horas segura ajudante novo (fila_limite_5h)
	UsoTeto5hPct     int `json:"uso_teto_5h_pct"`
	UsoTetoSemanaPct int `json:"uso_teto_semana_pct"`
	// ajudante que pede permissão para um comando (permissao.go); esperar: a pergunta fica na tela até o dono responder
	AjudantePermissao string `json:"ajudante_permissao"`
	// F5 no app redesenha a tela sem parar os terminais; desligada, a tecla vai ao programa de dentro
	F5Reorganiza bool `json:"f5_reorganiza"`
	// o navegador embutido do app (navegador.ts, lá): o painel de sites, e voltar às abas dele ao reabrir o projeto
	NavegadorLigado bool `json:"navegador_ligado"`
	NavegadorAbas   bool `json:"navegador_abas"`
	// orquestrador e ajudantes usam páginas deste computador, cada um na sua aba (navegador.go); precisa do navegador_ligado
	NavegadorAgentes bool `json:"navegador_agentes"`
	// aonde eles vão além deste computador (app, navegador-sites.ts). sites: todos, só os da lista (que vale também para os
	// subdomínios) ou nenhum; rede: os endereços internos, que a lista não abre
	NavegadorSites      string   `json:"navegador_sites"`
	NavegadorSitesLista []string `json:"navegador_sites_lista"`
	NavegadorRede       bool     `json:"navegador_rede"`
	// abrir um projeto retoma a conversa do orquestrador da missão mais recente (projetos.go); desligada, espera o clique
	ProjetoRetomar bool `json:"projeto_retomar"`
	// projetos (chavePasta) em que o Claude usa a chave, o endereço ou o comando que os arquivos de configuração mandam; nos
	// outros, só a assinatura (cobranca.go). Vale na próxima abertura. É pela pasta, e não pelo id do projeto, porque o id
	// fica no banco dele, que um repositório baixado pode trazer pronto
	ArquivoManda map[string]bool `json:"arquivo_manda,omitempty"`
	// a página do Claude em Suas IAs (ia_claude.go). Desligado, nada novo abre com ele; os abertos continuam
	ClaudeLigado bool     `json:"claude_ligado"`
	IasOrdem     []string `json:"ias_ordem"` // no menu de abrir e na barra dos limites
	// só dos terminais que o dono abre; sem escolha dele, começa igual à do orquestrador
	ClaudePermissao string `json:"claude_permissao"`
	// os quatro seguintes valem para todo Claude novo; no padrão, vale o que está no Claude da pessoa
	ClaudeVerbose   bool   `json:"claude_verbose"`
	ClaudeIdioma    string `json:"claude_idioma"`
	ClaudeCompactar string `json:"claude_compactar"`
	ClaudeAssinar   bool   `json:"claude_assinar"` // Co-Authored-By nos commits e a linha dele nos pull requests
	// quais limites do Claude aparecem na barra; esconder não desliga os tetos
	ClaudeBarra5h     bool `json:"claude_barra_5h"`
	ClaudeBarraSemana bool `json:"claude_barra_semana"`
	ClaudeBarraFable  bool `json:"claude_barra_fable"`
	// o modelo que o dono abre pelo menu vira o padrão
	ClaudeUltimoPadrao bool      `json:"claude_ultimo_padrao"`
	ClaudeModelos      ModelosIA `json:"claude_modelos"` // só muda pelas rotas dela (ia_modelos.go)
	// as páginas do Codex (ia_codex.go) e do Antigravity (ia_antigravity.go). Valem no próximo terminal que o dono abrir; no
	// padrão, nada vai na linha de comando, e vale o que está no programa da pessoa
	CodexLigado       bool      `json:"codex_ligado"`
	CodexPermissao    string    `json:"codex_permissao"`
	CodexVerbose      bool      `json:"codex_verbose"`
	CodexIdioma       string    `json:"codex_idioma"`
	CodexCompactar    string    `json:"codex_compactar"`
	CodexRapido       bool      `json:"codex_rapido"` // responde mais depressa e gasta mais do limite
	CodexBarra5h      bool      `json:"codex_barra_5h"`
	CodexBarraSemana  bool      `json:"codex_barra_semana"`
	CodexUltimoPadrao bool      `json:"codex_ultimo_padrao"`
	CodexModelos      ModelosIA `json:"codex_modelos"`

	AntigravityLigado       bool      `json:"antigravity_ligado"`
	AntigravityPermissao    string    `json:"antigravity_permissao"`
	AntigravityVerbose      bool      `json:"antigravity_verbose"`
	AntigravityBarra5h      bool      `json:"antigravity_barra_5h"`
	AntigravityBarraSemana  bool      `json:"antigravity_barra_semana"`
	AntigravityUltimoPadrao bool      `json:"antigravity_ultimo_padrao"`
	AntigravityModelos      ModelosIA `json:"antigravity_modelos"`
	// o teto de cada IA; o do Claude é o uso_teto_*. Sem escolha (0), segue o dele, que já foi o das três (herdados)
	CodexTeto5hPct           int `json:"codex_teto_5h_pct"`
	CodexTetoSemanaPct       int `json:"codex_teto_semana_pct"`
	AntigravityTeto5hPct     int `json:"antigravity_teto_5h_pct"`
	AntigravityTetoSemanaPct int `json:"antigravity_teto_semana_pct"`
	// as contas a mais de cada IA (contas_limites.go). Não muda pelo POST /api/config
	Contas map[string][]ContaIA `json:"contas,omitempty"`
	// o resto do cadastro (contas_cadastro.go), por IA e só pelas rotas dele: o nome da conta do programa; em qual abre o projeto sem
	// escolha; a de cada projeto (chavePasta); e a função ligada, que é o padrão. Conta é "claude", a do programa, ou "claude-2-7f3a"
	ContasDoPrograma map[string]string            `json:"contas_do_programa,omitempty"`
	ContaPadrao      map[string]string            `json:"conta_padrao,omitempty"`
	ContaDoProjeto   map[string]map[string]string `json:"conta_do_projeto,omitempty"`
	VariasContas     map[string]bool              `json:"varias_contas"` // sempre vai: é por ela que a tela sabe que o servidor tem contas
	cadastroPerdido  string                       // o config.json em que algum destes cinco não se leu, sem leitura boa antes; vazio = leu, ou só há a conta do programa
	// ao delegar, um modelo de fora escolhe a linha da tabela "Quem faz cada tarefa" (decisor.go). Só roda com a chave de um
	// serviço (decisor_chave.go) e com linhas na tabela. servico: o que é perguntado primeiro
	DecisorLigado  bool   `json:"decisor_ligado"`
	DecisorServico string `json:"decisor_servico"`
	// falar em vez de digitar. groq: o app grava e o servidor transcreve (voz.go), com a tecla, o modo e o vocabulário daqui;
	// claude: o /voice do próprio Claude Code nos Claudes abertos depois (ia_claude.go), que usa a tecla dele
	VozServico     string `json:"voz_servico"`
	VozTecla       string `json:"voz_tecla"`
	VozModo        string `json:"voz_modo"`
	VozVocabulario string `json:"voz_vocabulario"`
	VozModelo      string `json:"voz_modelo"` // o do Groq
	// o ajudante abre só com o compasso, a memória, os MCPs do projeto e os pedidos (mcps.go); vale na próxima abertura
	AjudanteMCPsEnxutos bool `json:"ajudante_mcps_enxutos"`
	// o orquestrador pode abrir ajudante no Codex (ajudante_codex.go); desligada, o c-delegate recusa. Vale no próximo ajudante
	AjudanteCodex bool `json:"ajudante_codex"`
	// com o Claude no teto, o ajudante de linha marcada na tabela abre no Codex (fila_teto.go); precisa da de cima
	AjudanteCodexNoTeto bool `json:"ajudante_codex_no_teto"`
	// o ajudante só abre no Codex se o gasto esperado da task couber até o teto dele (fila_cabe.go); desligada, só o teto segura
	CodexSoSeCouber bool `json:"codex_so_se_couber"`
	// o ajudante do Claude abre sem o que não usa (comando.go, enxugar); vale na próxima abertura
	AjudanteEnxuto bool `json:"ajudante_enxuto"`
	// ajudante parado sem entregar por este tempo: o orquestrador é avisado (parado.go); vale para quem parar depois
	ParadoAvisoMin int `json:"parado_aviso_min"`
	// skills, agents, plugins e MCPs desligados nas sessões do compasso, por "" (todos os projetos) ou pela pasta do projeto
	// (extras_aplicar.go); muda só por POST /api/extras. Vale nos próximos terminais
	ClaudeExtras map[string]map[string]bool `json:"claude_extras,omitempty"`
	// só na resposta: o arquivo que não deu para ler, ou o campo errado nele, e por quê; "" = está certo
	Estragado string `json:"estragado,omitempty"`
}

// herdados: o campo que ninguém escolheu segue outro, de que se separou; ao mudar o outro, fica com o valor que tinha.
var herdados = map[string]string{"claude_permissao": "bypass_orquestrador",
	"codex_teto_5h_pct": "uso_teto_5h_pct", "codex_teto_semana_pct": "uso_teto_semana_pct",
	"antigravity_teto_5h_pct": "uso_teto_5h_pct", "antigravity_teto_semana_pct": "uso_teto_semana_pct"}

func (c *Config) herdar() {
	if c.ClaudePermissao == "" {
		c.ClaudePermissao = permissaoHerdada(c.BypassOrquestrador)
	}
	c.CodexTeto5hPct = cmp.Or(c.CodexTeto5hPct, c.UsoTeto5hPct)
	c.CodexTetoSemanaPct = cmp.Or(c.CodexTetoSemanaPct, c.UsoTetoSemanaPct)
	c.AntigravityTeto5hPct = cmp.Or(c.AntigravityTeto5hPct, c.UsoTeto5hPct)
	c.AntigravityTetoSemanaPct = cmp.Or(c.AntigravityTetoSemanaPct, c.UsoTetoSemanaPct)
}

var configPadrao = Config{BypassOrquestrador: true, PerguntaPrazoLigado: true, PerguntaPrazoS: 30 * 60, AbrirMissaoEm: "terminais",
	FilaLigada: true, FilaMemoriaPct: 10, FilaProcessadorPct: 60, FilaAvisoS: 15 * 60, LimiteContinuar: true,
	LimiteAvisar: true, PausadoVolta: true, FilaLimite5h: true, MemoriaLigada: true, ColarImagem: "arquivo", TerminalComum: "novo",
	UsoLigado: true, UsoACadaMin: 5, UsoTeto5hPct: 90, UsoTetoSemanaPct: 90, AjudantePermissao: "recusar",
	F5Reorganiza: true, ProjetoRetomar: true, PedirSituacao: true, NavegadorLigado: true, NavegadorAbas: true, NavegadorAgentes: true,
	NavegadorSites: "todos", NavegadorSitesLista: []string{}, VariasContas: map[string]bool{},
	ClaudeLigado: true, IasOrdem: iasConhecidas, ClaudeIdioma: opcoesIdioma[0], ClaudeCompactar: opcoesCompacta[0], ClaudeAssinar: true,
	ClaudeBarra5h: true, ClaudeBarraSemana: true, ClaudeModelos: modelosPadrao,
	CodexLigado: true, CodexPermissao: permissaoPadrao, CodexIdioma: opcoesIdioma[0], CodexCompactar: opcoesCompactaCodex[0],
	CodexBarra5h: true, CodexBarraSemana: true, CodexModelos: semModelos,
	AntigravityLigado: true, AntigravityPermissao: permissaoPadrao, AntigravityBarra5h: true, AntigravityBarraSemana: true,
	AntigravityModelos: semModelos,
	// o decisor nasce desligado: manda texto para fora. O OpenRouter vem primeiro porque aceita a exigência de não guardar
	DecisorServico: "openrouter",
	// a voz também: manda áudio para fora
	VozServico: vozDesligada, VozTecla: "F9", VozModo: "segurar", VozVocabulario: vocabularioPadrao,
	VozModelo: modeloVozPreciso, AjudanteMCPsEnxutos: true, AjudanteEnxuto: true, ParadoAvisoMin: 2, CodexSoSeCouber: true}

// configSegura é a reserva de quando o arquivo não diz e ainda não houve leitura boa: o que amplia permissão, gasta ou decide sem
// o dono fica desligado.
func configSegura() Config {
	c := configPadrao
	c.BypassOrquestrador, c.LimiteContinuar, c.PerguntaPrazoLigado, c.PausadoVolta, c.PedirSituacao = false, false, false, false, false
	c.NavegadorAgentes, c.NavegadorSites = false, "nenhum"
	c.ClaudePermissao, c.CodexPermissao, c.AntigravityPermissao = permissaoPerguntar, permissaoPerguntar, permissaoPerguntar
	return c
}

const (
	prazoMinS, prazoMaxS                         = 10, 24 * 60 * 60
	filaMemoriaMinPct, filaMemoriaMaxPct         = 5, 50
	filaProcessadorMinPct, filaProcessadorMaxPct = 50, 100
	filaAvisoMinS, filaAvisoMaxS                 = 60, 24 * 60 * 60
	usoACadaMinMin, usoACadaMaxMin               = 5, 60
	usoTetoMinPct, usoTetoMaxPct                 = 50, 100
	paradoAvisoMinMin, paradoAvisoMaxMin         = 1, 30
)

var (
	errConfigEstragado = errors.New("não é um objeto JSON")
	errCampo           = errors.New("campo desconhecido")
)

// aplicar põe um campo no Config. É a lista do que existe: configuração nova entra aqui.
func (c *Config) aplicar(nome string, valor json.RawMessage) error {
	switch nome {
	case "bypass_orquestrador":
		return ligaDesliga(&c.BypassOrquestrador, nome, valor)
	case "pergunta_prazo_ligado":
		return ligaDesliga(&c.PerguntaPrazoLigado, nome, valor)
	case "pergunta_prazo_s":
		return inteiro(&c.PerguntaPrazoS, nome, " de segundos", prazoMinS, prazoMaxS, valor)
	case "fila_ligada":
		return ligaDesliga(&c.FilaLigada, nome, valor)
	case "fila_memoria_pct":
		return inteiro(&c.FilaMemoriaPct, nome, " de %", filaMemoriaMinPct, filaMemoriaMaxPct, valor)
	case "fila_processador_pct":
		return inteiro(&c.FilaProcessadorPct, nome, " de %", filaProcessadorMinPct, filaProcessadorMaxPct, valor)
	case "fila_aviso_s":
		return inteiro(&c.FilaAvisoS, nome, " de segundos", filaAvisoMinS, filaAvisoMaxS, valor)
	case "limite_continuar":
		return ligaDesliga(&c.LimiteContinuar, nome, valor)
	case "limite_avisar":
		return ligaDesliga(&c.LimiteAvisar, nome, valor)
	case "orquestrador_pausado_volta":
		return ligaDesliga(&c.PausadoVolta, nome, valor)
	case "fila_limite_5h":
		return ligaDesliga(&c.FilaLimite5h, nome, valor)
	case "memoria_ligada":
		return ligaDesliga(&c.MemoriaLigada, nome, valor)
	case "f5_reorganiza":
		return ligaDesliga(&c.F5Reorganiza, nome, valor)
	case "navegador_ligado":
		return ligaDesliga(&c.NavegadorLigado, nome, valor)
	case "navegador_abas":
		return ligaDesliga(&c.NavegadorAbas, nome, valor)
	case "navegador_agentes":
		return ligaDesliga(&c.NavegadorAgentes, nome, valor)
	case "navegador_sites":
		return umDe(&c.NavegadorSites, nome, valor, "todos", "lista", "nenhum")
	case "navegador_sites_lista":
		return listaDeSites(&c.NavegadorSitesLista, nome, valor)
	case "navegador_rede":
		return ligaDesliga(&c.NavegadorRede, nome, valor)
	case "projeto_retomar":
		return ligaDesliga(&c.ProjetoRetomar, nome, valor)
	case "uso_ligado":
		return ligaDesliga(&c.UsoLigado, nome, valor)
	case "uso_a_cada_min":
		return inteiro(&c.UsoACadaMin, nome, " de minutos", usoACadaMinMin, usoACadaMaxMin, valor)
	case "uso_teto_5h_pct":
		return inteiro(&c.UsoTeto5hPct, nome, " de %", usoTetoMinPct, usoTetoMaxPct, valor)
	case "uso_teto_semana_pct":
		return inteiro(&c.UsoTetoSemanaPct, nome, " de %", usoTetoMinPct, usoTetoMaxPct, valor)
	case "abrir_missao_em":
		return umDe(&c.AbrirMissaoEm, nome, valor, "terminais", "conversa", "ultima")
	case "pedir_situacao":
		return ligaDesliga(&c.PedirSituacao, nome, valor)
	case "texto_instrucoes", "texto_entrega", "texto_modelo_task", "texto_protocolo":
		return ateLetras(c.textoDoDono(nome), nome, maxTextoDono, valor)
	case "colar_imagem":
		return umDe(&c.ColarImagem, nome, valor, "arquivo", "area")
	case "terminal_comum":
		return umDe(&c.TerminalComum, nome, valor, "novo", "windows", "gitbash", "cmd")
	case "arquivo_manda":
		return porPasta(&c.ArquivoManda, nome, valor)
	case "ajudante_permissao":
		return umDe(&c.AjudantePermissao, nome, valor, "recusar", "esperar")
	case "ajudante_mcps_enxutos":
		return ligaDesliga(&c.AjudanteMCPsEnxutos, nome, valor)
	case "ajudante_codex":
		return ligaDesliga(&c.AjudanteCodex, nome, valor)
	case "ajudante_codex_no_teto":
		return ligaDesliga(&c.AjudanteCodexNoTeto, nome, valor)
	case "codex_so_se_couber":
		return ligaDesliga(&c.CodexSoSeCouber, nome, valor)
	case "ajudante_enxuto":
		return ligaDesliga(&c.AjudanteEnxuto, nome, valor)
	case "parado_aviso_min":
		return inteiro(&c.ParadoAvisoMin, nome, " de minutos", paradoAvisoMinMin, paradoAvisoMaxMin, valor)
	case "claude_extras":
		return escolhasExtras(&c.ClaudeExtras, nome, valor)
	case "contas":
		return contasDoArquivo(&c.Contas, nome, valor)
	case "contas_do_programa":
		return nomesDoPrograma(&c.ContasDoPrograma, nome, valor)
	case "conta_padrao":
		return contasPorIA(&c.ContaPadrao, nome, valor)
	case "conta_do_projeto":
		return contasPorPasta(&c.ContaDoProjeto, nome, valor)
	case "varias_contas":
		return ligadasPorIA(&c.VariasContas, nome, valor)
	case "claude_ligado":
		return ligaDesliga(&c.ClaudeLigado, nome, valor)
	case "ias_ordem":
		return ordemDasIas(&c.IasOrdem, nome, valor)
	case "claude_permissao":
		return umDe(&c.ClaudePermissao, nome, valor, permissaoBypass, permissaoEdicoes, permissaoPerguntar)
	case "claude_verbose":
		return ligaDesliga(&c.ClaudeVerbose, nome, valor)
	case "claude_idioma":
		return umDe(&c.ClaudeIdioma, nome, valor, opcoesIdioma...)
	case "claude_compactar":
		return umDe(&c.ClaudeCompactar, nome, valor, opcoesCompacta...)
	case "claude_assinar":
		return ligaDesliga(&c.ClaudeAssinar, nome, valor)
	case "claude_barra_5h":
		return ligaDesliga(&c.ClaudeBarra5h, nome, valor)
	case "claude_barra_semana":
		return ligaDesliga(&c.ClaudeBarraSemana, nome, valor)
	case "claude_barra_fable":
		return ligaDesliga(&c.ClaudeBarraFable, nome, valor)
	case "claude_ultimo_padrao":
		return ligaDesliga(&c.ClaudeUltimoPadrao, nome, valor)
	case "claude_modelos":
		return modelosDoArquivo(&c.ClaudeModelos, usoClaude, valor)
	case "codex_modelos":
		return modelosDoArquivo(&c.CodexModelos, usoCodex, valor)
	case "antigravity_modelos":
		return modelosDoArquivo(&c.AntigravityModelos, usoAntigravity, valor)
	case "codex_ligado":
		return ligaDesliga(&c.CodexLigado, nome, valor)
	case "codex_permissao":
		return umDe(&c.CodexPermissao, nome, valor, permissaoPadrao, permissaoBypass, permissaoPerguntar)
	case "codex_verbose":
		return ligaDesliga(&c.CodexVerbose, nome, valor)
	case "codex_idioma":
		return umDe(&c.CodexIdioma, nome, valor, opcoesIdioma...)
	case "codex_compactar":
		return umDe(&c.CodexCompactar, nome, valor, opcoesCompactaCodex...)
	case "codex_rapido":
		return ligaDesliga(&c.CodexRapido, nome, valor)
	case "codex_barra_5h":
		return ligaDesliga(&c.CodexBarra5h, nome, valor)
	case "codex_barra_semana":
		return ligaDesliga(&c.CodexBarraSemana, nome, valor)
	case "codex_ultimo_padrao":
		return ligaDesliga(&c.CodexUltimoPadrao, nome, valor)
	case "codex_teto_5h_pct":
		return inteiro(&c.CodexTeto5hPct, nome, " de %", usoTetoMinPct, usoTetoMaxPct, valor)
	case "codex_teto_semana_pct":
		return inteiro(&c.CodexTetoSemanaPct, nome, " de %", usoTetoMinPct, usoTetoMaxPct, valor)
	case "antigravity_ligado":
		return ligaDesliga(&c.AntigravityLigado, nome, valor)
	case "antigravity_permissao":
		return umDe(&c.AntigravityPermissao, nome, valor, permissaoPadrao, permissaoBypass, permissaoEdicoes, permissaoPerguntar)
	case "antigravity_verbose":
		return ligaDesliga(&c.AntigravityVerbose, nome, valor)
	case "antigravity_barra_5h":
		return ligaDesliga(&c.AntigravityBarra5h, nome, valor)
	case "antigravity_barra_semana":
		return ligaDesliga(&c.AntigravityBarraSemana, nome, valor)
	case "antigravity_ultimo_padrao":
		return ligaDesliga(&c.AntigravityUltimoPadrao, nome, valor)
	case "antigravity_teto_5h_pct":
		return inteiro(&c.AntigravityTeto5hPct, nome, " de %", usoTetoMinPct, usoTetoMaxPct, valor)
	case "antigravity_teto_semana_pct":
		return inteiro(&c.AntigravityTetoSemanaPct, nome, " de %", usoTetoMinPct, usoTetoMaxPct, valor)
	case "decisor_ligado":
		return ligaDesliga(&c.DecisorLigado, nome, valor)
	case "decisor_servico":
		return umDe(&c.DecisorServico, nome, valor, idsDecisor()...)
	case "voz_servico":
		return umDe(&c.VozServico, nome, valor, vozDesligada, vozGroq, vozClaude)
	case "voz_tecla":
		return umDe(&c.VozTecla, nome, valor, teclasDeVoz...)
	case "voz_modo":
		return umDe(&c.VozModo, nome, valor, "segurar", "alternar")
	case "voz_modelo":
		return umDe(&c.VozModelo, nome, valor, modeloVozPreciso, modeloVozRapido)
	case "voz_vocabulario":
		return ateLetras(&c.VozVocabulario, nome, maxVocabulario, valor)
	}
	return fmt.Errorf("%w: %s", errCampo, nome)
}

func ligaDesliga(destino *bool, nome string, valor json.RawMessage) error {
	var v *bool // ponteiro: null não é um valor
	if err := json.Unmarshal(valor, &v); err != nil || v == nil {
		return fmt.Errorf("%s: esperava true ou false", nome)
	}
	*destino = *v
	return nil
}

// ordemDasIas: a IA que não veio vai para o fim, na ordem de sempre.
func ordemDasIas(destino *[]string, nome string, valor json.RawMessage) error {
	var v []string
	err := json.Unmarshal(valor, &v)
	for i, ia := range v {
		if !slices.Contains(iasConhecidas, ia) || slices.Index(v, ia) != i {
			err = errCampo
		}
	}
	if err != nil || len(v) == 0 {
		return fmt.Errorf("%s: esperava uma lista com %s, sem repetir", nome, strings.Join(iasConhecidas, ", "))
	}
	for _, ia := range iasConhecidas {
		if !slices.Contains(v, ia) {
			v = append(v, ia)
		}
	}
	*destino = v
	return nil
}

const maxSites = 200

// nomeDeSite: já como o navegador o escreve (minúsculas, acento em xn--), sem protocolo, porta nem caminho; IP não é nome.
var nomeDeSite = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$`)

func listaDeSites(destino *[]string, nome string, valor json.RawMessage) error {
	var v []string
	err := json.Unmarshal(valor, &v)
	if err != nil || v == nil || len(v) > maxSites || slices.ContainsFunc(v, func(s string) bool { return len(s) > 253 || !nomeDeSite.MatchString(s) }) {
		return fmt.Errorf("%s: esperava uma lista de até %d nomes de site, como exemplo.com.br", nome, maxSites)
	}
	*destino = v
	return nil
}

// porPasta: um ligar e desligar para cada pasta de projeto.
func porPasta(destino *map[string]bool, nome string, valor json.RawMessage) error {
	var v map[string]*bool
	if err := json.Unmarshal(valor, &v); err != nil || v == nil {
		return fmt.Errorf("%s: esperava um objeto com o caminho de cada projeto e true ou false", nome)
	}
	m := map[string]bool{}
	for pasta, liga := range v {
		if liga == nil || !filepath.IsAbs(pasta) {
			return fmt.Errorf("%s: esperava o caminho completo do projeto e true ou false", nome)
		}
		m[chavePasta(pasta)] = *liga
	}
	*destino = m
	return nil
}

// juntarPastas muda só os projetos recebidos: com dois projetos abertos, a tela de um não desfaz a escolha do outro.
func juntarPastas(nome string, antes, muda json.RawMessage) (json.RawMessage, error) {
	var a, b map[string]bool
	if err := porPasta(&b, nome, muda); err != nil {
		return nil, err
	}
	if porPasta(&a, nome, antes) != nil { // ausente, ou estragado e já no log: nenhum
		a = map[string]bool{}
	}
	maps.Copy(a, b)
	maps.DeleteFunc(a, func(_ string, liga bool) bool { return !liga })
	return json.Marshal(a)
}

func umDe(destino *string, nome string, valor json.RawMessage, opcoes ...string) error {
	var v string // null vira "", que também não serve
	if err := json.Unmarshal(valor, &v); err != nil || !slices.Contains(opcoes, v) {
		ultima := len(opcoes) - 1
		return fmt.Errorf("%s: esperava %s ou %s", nome, strings.Join(opcoes[:ultima], ", "), opcoes[ultima])
	}
	*destino = v
	return nil
}

// ateLetras: texto livre, com teto.
func ateLetras(destino *string, nome string, maximo int, valor json.RawMessage) error {
	var v *string
	if err := json.Unmarshal(valor, &v); err != nil || v == nil || utf8.RuneCountInString(*v) > maximo {
		return fmt.Errorf("%s: esperava um texto de até %d letras", nome, maximo)
	}
	*destino = *v
	return nil
}

func inteiro(destino *int, nome, unidade string, menor, maior int, valor json.RawMessage) error {
	var v *int
	if err := json.Unmarshal(valor, &v); err != nil || v == nil || *v < menor || *v > maior {
		return fmt.Errorf("%s: esperava um número inteiro%s, de %d a %d", nome, unidade, menor, maior)
	}
	*destino = *v
	return nil
}

func (n *Nucleo) arqConfig() string { return filepath.Join(n.dados(n.Casa), "config.json") }

// camposConfig: o arquivo campo a campo, para o desconhecido sobreviver à gravação. Sem arquivo = nenhum campo.
func (n *Nucleo) camposConfig() (map[string]json.RawMessage, error) {
	var m map[string]json.RawMessage
	err := lerJSON(n.arqConfig(), &m)
	switch leitura := (*os.PathError)(nil); {
	case errors.Is(err, os.ErrNotExist):
		return map[string]json.RawMessage{}, nil
	case errors.As(err, &leitura):
		return nil, err
	case err != nil || m == nil:
		return nil, errConfigEstragado
	}
	return m, nil
}

// avisarConfig registra o problema uma vez, até ele mudar ou sumir (vazio): a fila lê o arquivo a cada 5 s. A tela lê de novo a
// cada mudança dele. Só com a travaConfig na mão.
func (n *Nucleo) avisarConfig(problema string) {
	if problema != n.configAvisado {
		n.publicar(Evento{Tipo: "config"})
	}
	if problema != "" && problema != n.configAvisado {
		n.evento(n.Casa, map[string]any{"ev": "config", "arquivo": n.arqConfig(), "erro": problema})
	}
	n.configAvisado = problema
}

// camposDe: a configuração campo a campo, como no arquivo.
func camposDe(c Config) (m map[string]json.RawMessage) {
	b, _ := json.Marshal(c)
	_ = json.Unmarshal(b, &m)
	return m
}

// montarConfig: os padrões com o que o arquivo traz de válido. No lugar do inválido vale a última configuração boa ou, sem ela, a
// segura; com o arquivo ilegível (err), ela inteira. Só com a travaConfig na mão.
func (n *Nucleo) montarConfig(campos map[string]json.RawMessage, err error) (Config, string) {
	c, reserva, problema := configPadrao, configSegura(), ""
	reserva.cadastroPerdido = n.arqConfig()
	if n.configBoa != nil {
		reserva = *n.configBoa
	}
	if err != nil {
		c, problema = reserva, err.Error()
	} else {
		var ruins []string
		daReserva := camposDe(reserva)
		for _, nome := range slices.Sorted(maps.Keys(campos)) { // em ordem: o mesmo arquivo dá o mesmo texto
			// o campo desconhecido é de outra versão: fica no arquivo, sem aviso
			if err := c.aplicar(nome, campos[nome]); err != nil && !errors.Is(err, errCampo) {
				ruins = append(ruins, err.Error())
				if !errors.Is(err, errEmParte) {
					_ = c.aplicar(nome, daReserva[nome]) // vazio na reserva: fica o padrão dele, que é o seguro
					if slices.Contains(camposDasContas, nome) {
						c.cadastroPerdido = reserva.cadastroPerdido
					}
				}
			}
		}
		problema = strings.Join(ruins, "; ")
	}
	if err == nil {
		boa := c // antes da herança: o que ninguém escolheu segue o valor de agora do outro campo
		n.configBoa = &boa
	}
	if c.cadastroPerdido != "" && !n.haOutraConta() {
		c.cadastroPerdido = ""
	}
	c.herdar()
	if problema != "" {
		c.Estragado = n.arqConfig() + ": " + problema
	}
	return c, problema
}

// config nunca falha: o que não deu para ler vai para o log e para a tela.
func (n *Nucleo) config() Config {
	n.travaConfig.Lock()
	defer n.travaConfig.Unlock()
	c, problema := n.montarConfig(n.camposConfig())
	n.avisarConfig(problema)
	return c
}

// mudarConfig grava só os campos recebidos, já validados.
func (n *Nucleo) mudarConfig(mudancas map[string]json.RawMessage) (Config, error) {
	return n.mudarConfigCom(func(Config) (map[string]json.RawMessage, error) { return mudancas, nil })
}

// mudarConfigCom: f recebe a configuração de agora e diz o que muda, sem ninguém gravar no meio. O arquivo estragado é
// copiado ao lado antes de ser trocado, e o que valia no lugar dele passa a estar escrito.
func (n *Nucleo) mudarConfigCom(f func(Config) (map[string]json.RawMessage, error)) (Config, error) {
	n.travaConfig.Lock()
	defer n.travaConfig.Unlock()
	campos, err := n.camposConfig()
	atual, _ := n.montarConfig(campos, err)
	mudancas, recusa := f(atual)
	if recusa != nil {
		return Config{}, recusa
	}
	if errors.Is(err, errConfigEstragado) {
		if atual.cadastroPerdido != "" { // o arquivo novo sairia sem as contas, e sem aviso
			return Config{}, atual.semCadastro()
		}
		guardado := n.arqConfig() + ".estragado-" + time.Now().Format("20060102-150405.000")
		texto, erro := os.ReadFile(n.arqConfig())
		if erro == nil {
			erro = gravarAtomico(guardado, string(texto))
		}
		if erro != nil {
			return Config{}, fmt.Errorf("%s está estragado, e não consegui guardar uma cópia antes de trocá-lo: %w", n.arqConfig(), erro)
		}
		n.avisarConfig(fmt.Sprintf("%s; guardado em %s", errConfigEstragado, guardado))
		campos, err = camposDe(atual), nil
		padrao := camposDe(configPadrao)
		maps.DeleteFunc(campos, func(nome string, v json.RawMessage) bool { return nome == "estragado" || bytes.Equal(v, padrao[nome]) })
	}
	if err != nil {
		return Config{}, err
	}
	const porProjeto = "arquivo_manda"
	antes := campos[porProjeto]
	valem := camposDe(atual)
	for campo, outro := range herdados {
		if _, tem := campos[campo]; !tem && mudancas[outro] != nil {
			campos[campo] = valem[campo]
		}
	}
	maps.Copy(campos, mudancas)
	if muda, tem := mudancas[porProjeto]; tem {
		if campos[porProjeto], err = juntarPastas(porProjeto, antes, muda); err != nil {
			return Config{}, err
		}
	}
	if err := gravarJSON(n.arqConfig(), campos); err != nil {
		return Config{}, err
	}
	depois, problema := n.montarConfig(campos, nil)
	n.avisarConfig(problema)
	return depois, nil
}

func (n *Nucleo) lerConfigHTTP(w http.ResponseWriter, _ *http.Request) {
	responder(w, n.config(), nil)
}

func (n *Nucleo) mudarConfigHTTP(w http.ResponseWriter, r *http.Request) {
	var mudancas map[string]json.RawMessage
	if !ler(w, r, &mudancas) {
		return
	}
	if mudancas == nil {
		http.Error(w, "esperava um objeto JSON", http.StatusBadRequest)
		return
	}
	var confere Config
	for nome, v := range mudancas {
		err := confere.aplicar(nome, v)
		if ia, ok := strings.CutSuffix(nome, "_modelos"); ok && slices.Contains(iasConhecidas, ia) { // a lista inteira apagaria o modelo que entrou no meio
			err = fmt.Errorf("%s: muda por POST /api/ia/%s/modelos", nome, ia)
		}
		if nome == "claude_extras" { // a tela que manda o mapa inteiro desfaria o que mudou no meio
			err = fmt.Errorf("%s: muda por POST /api/extras", nome)
		}
		if slices.Contains(camposDasContas, nome) {
			err = fmt.Errorf("%s: muda pelas rotas /api/contas", nome)
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	c, err := n.mudarConfig(mudancas)
	if ehRecusaConta(err) {
		responder(w, nil, err)
		return
	}
	if err != nil {
		http.Error(w, "não gravei a configuração: "+err.Error(), http.StatusInternalServerError)
		return
	}
	if _, mudou := mudancas["memoria_ligada"]; mudou {
		n.acertarMemoria()
	}
	n.conferirPerguntas() // o prazo delas pode ter mudado
	if _, mudou := mudancas["orquestrador_pausado_volta"]; mudou {
		n.chamarTodos(n.projetos()) // ligada, o aviso que esperava traz o orquestrador; desligada, a tela passa a contá-lo
	}
	for nome := range mudancas {
		if strings.HasPrefix(nome, "uso_") || strings.Contains(nome, "_teto_") || nome == "ias_ordem" {
			n.mudouUso(c.UsoLigado)
			break
		}
	}
	responder(w, c, nil)
}
