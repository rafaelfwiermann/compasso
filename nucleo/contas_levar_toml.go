package main

// O que vai do config.toml do Codex para uma conta nova. Não é um leitor de TOML: parte o texto em instruções, entende o nome de cada
// uma, inclusive dentro de { }, e copia inteiras as que estão na lista. Na dúvida, o arquivo não vai.

import (
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// camposCodex: o que vai do primeiro nível do config.toml. Os que têm nome da pessoa ou parte que não vai estão no codexVai.
var camposCodex = strings.Fields(`
	allow_login_shell analytics approval_policy approvals_reviewer auto_review background_terminal_max_timeout check_for_update_on_startup
	compact_prompt default_permissions developer_instructions disable_paste_burst features feedback file_opener hide_agent_reasoning history
	hooks include_apps_instructions include_collaboration_mode_instructions include_environment_context include_environment_context_time
	include_permissions_instructions instructions memories model model_auto_compact_token_limit model_auto_compact_token_limit_scope
	model_context_window model_reasoning_effort model_reasoning_summary model_verbosity notice notify permissions personality
	plan_mode_reasoning_effort project_doc_fallback_filenames project_doc_max_bytes project_root_markers projects review_model sandbox_mode
	sandbox_workspace_write service_tier show_raw_agent_reasoning skills suppress_unstable_features_warning tool_output_token_limit tools tui
	web_search windows`)

// partesCodex: as tabelas de que só vai uma parte. O set da shell_environment_policy pode ter chave, e os agents.<nome> apontam para
// arquivos ao lado do config.toml.
var partesCodex = map[string][]string{
	"agents":                   strings.Fields("enabled max_depth max_threads max_concurrent_threads_per_session interrupt_message default_subagent_model default_subagent_reasoning_effort"),
	"shell_environment_policy": strings.Fields("inherit ignore_default_excludes exclude include_only filters experimental_use_profile"),
}

// camposMCPCodex: o servidor vai inteiro ou não vai: sem um campo desconhecido, ele poderia abrir com mais do que a pessoa deixou.
var camposMCPCodex = strings.Fields(`
	args bearer_token_env_var command cwd default_tools_approval_mode disabled_tools enabled enabled_tools env env_http_headers env_vars
	http_headers http_headers_helper http_headers_helper_env_vars name oauth oauth_resource omit_tools_from required scopes startup_readiness
	startup_timeout_ms startup_timeout_sec supports_parallel_tool_calls tool_input_schema_max_bytes tool_timeout_sec tools url`)

// doProvedor: com outro provedor escolhido, estes são dele, e na assinatura o Codex não acharia o modelo.
var doProvedor = strings.Fields("model review_model model_context_window model_auto_compact_token_limit model_auto_compact_token_limit_scope")

// comSenhaCodex: roda comando ou fala com um serviço, e a pessoa pode ter escrito uma senha ali.
var comSenhaCodex = strings.Fields("hooks mcp_servers notify")

var (
	reLoginCodex = regexp.MustCompile(`^(forced_|cli_auth_|mcp_oauth_|openai_|chatgpt_|oss_provider|model_provider|model_catalog|otel)`)
	// dentro das tabelas que vão, o que tem nome de chave ou de endereço de serviço não vai
	reChaveCodex = regexp.MustCompile(`(?i)(api_?key|secret|password|bearer|base_url|headers|^env_key$|^auth$|^token$|_token$)`)
)

type instrucaoToml struct {
	texto    string
	tabela   bool
	caminhos [][]string // o nome inteiro, com o da tabela; mais de um quando o valor é { }
}

var errToml = errors.New("não entendi o arquivo: ele parece estragado")

func levarToml(orig, atual []byte) (a arquivoNovo, err error) {
	todas, err := partirToml(string(orig))
	if err != nil {
		return a, err
	}
	umTexto := func(campo string) string { // do primeiro nível
		for _, x := range todas {
			if _, valor, _ := strings.Cut(x.texto, "="); !x.tabela && len(x.caminhos[0]) == 1 && x.caminhos[0][0] == campo {
				return strings.Trim(valor, " \t\"'")
			}
		}
		return ""
	}
	provedor := !slices.Contains([]string{"", "openai"}, umTexto("model_provider"))
	perfil := umTexto("profile") // o que vale ao abrir: sem ele no arquivo, o Codex não abre
	ruins, perfis := map[string]bool{}, map[string]bool{}
	for _, x := range todas {
		for _, c := range x.caminhos {
			switch {
			case c[0] == "mcp_servers" && len(c) > 2 && !slices.Contains(camposMCPCodex, c[2]):
				ruins[nomeToml(c)] = true
			case c[0] == "profiles" && len(c) > 1:
				perfis[c[1]] = true
				if len(c) > 2 && !codexVai(c[2:], provedor) {
					ruins[nomeToml(c)] = true
				}
			}
		}
	}
	vai := func(c []string) bool {
		if c[0] == "profile" {
			return perfis[perfil] && !ruins["profiles."+perfil]
		}
		return !ruins[nomeToml(c)] && codexVai(c, provedor)
	}
	var b strings.Builder
	for _, x := range todas {
		fora := slices.IndexFunc(x.caminhos, func(c []string) bool { return !vai(c) })
		switch {
		case fora >= 0:
			a.deixar(nomeToml(x.caminhos[fora]), motivoToml(x.caminhos[fora], provedor))
			if fora > 0 {
				a.deixar(nomeToml(x.caminhos[0]), "Está numa linha só, entre { }, com algo que não vai, e ficou inteira: o que ela proíbe ou esconde também não foi.")
			}
			continue
		case x.tabela && b.Len() > 0:
			b.WriteString("\n")
		}
		b.WriteString(x.texto + "\n")
		if nome := nomeToml(x.caminhos[0]); !x.tabela {
			a.levar(nome)
			if slices.Contains(comSenhaCodex, x.caminhos[0][0]) || reSenhaNoEndereco.MatchString(x.texto) {
				a.marcarSenha(nome)
			}
		}
	}
	if len(a.leva) == 0 {
		return a, nil
	}
	a.texto = b.String()
	a.igual = string(atual) == a.texto
	return a, nil
}

// codexVai: c é o nome inteiro. Se o de uma tabela não vai, nada debaixo dela vai: sozinho, cairia na tabela de cima. provedor: o arquivo escolhe outro que não a OpenAI.
func codexVai(c []string, provedor bool) bool {
	nomesDaPessoa := c[0] == "projects" || c[0] == "permissions" // o nome é uma pasta, um arquivo ou um site, e pode ser o que ela proibiu
	switch partes, tem := partesCodex[c[0]]; {
	case c[0] == "mcp_servers" || c[0] == "profiles":
		return true // já conferidos, cada um inteiro
	case tem:
		return len(c) == 1 || slices.Contains(partes, c[1])
	case !nomesDaPessoa && slices.ContainsFunc(c[1:], reChaveCodex.MatchString):
		return false
	}
	return slices.Contains(camposCodex, c[0]) && !(provedor && slices.Contains(doProvedor, c[0]))
}

// nomeToml: como o campo aparece na resposta. O nome que a pessoa deu a um provedor não sai.
func nomeToml(c []string) string {
	if _, tem := partesCodex[c[0]]; len(c) > 1 && (tem || c[0] == "mcp_servers" || c[0] == "profiles") {
		return c[0] + "." + c[1]
	}
	return c[0]
}

func motivoToml(c []string, provedor bool) string {
	switch {
	case reLoginCodex.MatchString(c[0]):
		return foraLogin
	case provedor && slices.Contains(doProvedor, c[0]):
		return "É do provedor que você usa no Codex, e ele não vai."
	case c[0] == "mcp_servers":
		return foraMCP
	case c[0] == "profiles" || c[0] == "profile":
		return "O perfil usa algo que não vai, e pela metade ele mudaria: o que ele proíbe também não foi."
	case c[0] == "apps" || c[0] == "plugins":
		return "Não está na lista do que o compasso leva: o que você desligou aí volta ligado na conta nova."
	case slices.Contains(camposCodex, c[0]):
		return "Tem dentro um campo com nome de chave ou de endereço."
	}
	return foraDesconhecido
}

// partirToml: as instruções, sem os comentários, que podem ter uma chave guardada.
func partirToml(s string) (todas []instrucaoToml, err error) {
	linhas, ok := cortarToml(semComentarios(s), '\n')
	if !ok {
		return nil, errToml
	}
	var tabela []string
	for _, l := range linhas {
		if l = strings.TrimSpace(l); l == "" {
			continue
		}
		x := instrucaoToml{texto: l}
		if l[0] == '[' {
			abre := l[:len(l)-len(strings.TrimLeft(l, "["))]
			nome, resto, ok := nomeDoToml(l[len(abre):])
			if !ok || len(abre) > 2 || strings.ReplaceAll(resto, " ", "") != strings.Repeat("]", len(abre)) {
				return nil, errToml
			}
			tabela, x.tabela, x.caminhos = nome, true, [][]string{nome}
		} else if x.caminhos, ok = camposToml(tabela, l); !ok {
			return nil, errToml
		}
		todas = append(todas, x)
	}
	return todas, nil
}

// camposToml: os nomes de uma instrução "nome = valor", com os de dentro do valor quando ele é { }.
func camposToml(acima []string, s string) (todos [][]string, ok bool) {
	nome, resto, ok := nomeDoToml(s)
	if !ok || !strings.HasPrefix(resto, "=") {
		return nil, false
	}
	nome = slices.Concat(acima, nome)
	valor := strings.TrimSpace(resto[1:])
	if valor == "" {
		return nil, false
	}
	if valor[0] != '{' {
		return [][]string{nome}, true
	}
	if !strings.HasSuffix(valor, "}") {
		return nil, false
	}
	partes, ok := cortarToml(valor[1:len(valor)-1], ',')
	if !ok {
		return nil, false
	}
	todos = [][]string{nome}
	for _, p := range partes {
		if p = strings.TrimSpace(p); p == "" {
			continue
		}
		dentro, ok := camposToml(nome, p)
		if !ok {
			return nil, false
		}
		todos = append(todos, dentro...)
	}
	return todos, true
}

var reSoltaToml = regexp.MustCompile(`^[A-Za-z0-9_-]+`)

// nomeDoToml lê a."b.c".'d' do começo de s.
func nomeDoToml(s string) (partes []string, resto string, ok bool) {
	for {
		s = strings.TrimLeft(s, " \t")
		p := reSoltaToml.FindString(s)
		fim := len(p)
		if p == "" {
			if s == "" || s[0] != '"' && s[0] != '\'' {
				return nil, "", false
			}
			if fim, ok = saltarToml(s, 0); !ok {
				return nil, "", false
			}
			p = s[1 : fim-1]
			if s[0] == '"' {
				var err error
				if p, err = strconv.Unquote(s[:fim]); err != nil {
					return nil, "", false
				}
			}
		}
		partes, s = append(partes, p), strings.TrimLeft(s[fim:], " \t")
		if !strings.HasPrefix(s, ".") {
			return partes, s, true
		}
		s = s[1:]
	}
}

// cortarToml parte s no separador que está fora de textos, listas e { }. false: acabou no meio de um deles.
func cortarToml(s string, sep byte) (partes []string, ok bool) {
	fundo, inicio := 0, 0
	for i := 0; i < len(s); {
		switch c := s[i]; {
		case c == '[' || c == '{':
			fundo++
		case c == ']' || c == '}':
			if fundo--; fundo < 0 {
				return nil, false
			}
		case c == sep && fundo == 0:
			partes, inicio = append(partes, s[inicio:i]), i+1
		}
		if i, ok = saltarToml(s, i); !ok {
			return nil, false
		}
	}
	return append(partes, s[inicio:]), fundo == 0
}

// saltarToml: onde acaba o texto entre aspas que começa em i; o que não é texto é um byte só.
func saltarToml(s string, i int) (int, bool) {
	aspa := s[i]
	if aspa != '"' && aspa != '\'' {
		return i + 1, true
	}
	fecha, longo := s[i:i+1], false
	if tres := strings.Repeat(fecha, 3); strings.HasPrefix(s[i:], tres) {
		fecha, longo = tres, true
	}
	for j := i + len(fecha); j < len(s); j++ {
		switch {
		case aspa == '"' && s[j] == '\\':
			j++
		case s[j] == '\n' && !longo:
			return 0, false
		case strings.HasPrefix(s[j:], fecha):
			j += len(fecha)
			for k := 0; longo && k < 2 && j < len(s) && s[j] == aspa; k++ { // o texto pode acabar com até duas aspas
				j++
			}
			return j, true
		}
	}
	return 0, false
}

func semComentarios(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); {
		if s[i] == '#' {
			if i += strings.IndexByte(s[i:]+"\n", '\n'); i >= len(s) {
				break
			}
		}
		fim, ok := saltarToml(s, i)
		if !ok {
			return b.String() + s[i:] // quem corta acusa
		}
		b.WriteString(s[i:fim])
		i = fim
	}
	return b.String()
}
