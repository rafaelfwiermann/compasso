// Arquivos de configuração que fazem uma IA cobrar por uso ou falar com outro endereço (o ambiente do Windows é do
// cobranca.go). Só lê: não abre, não bloqueia, não roda o apiKeyHelper e nunca devolve, registra ou repete um valor.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

// o que o campo faz
const (
	cobraChave       = "chave"
	cobraEndereco    = "endereco"
	cobraComando     = "comando"
	cobraCertificado = "certificado" // só o do projeto: o da pessoa é escolha dela
)

// fonteCobranca: o arquivo lido. De é "pessoa", "projeto" ou "computador" (a política instalada pelo administrador).
type fonteCobranca struct {
	IA      string `json:"ia"` // como em /api/uso: claude, codex, antigravity
	De      string `json:"de"`
	Arquivo string `json:"arquivo"`
}

type campoPago struct {
	fonteCobranca
	Campo string `json:"campo"`
	Tipo  string `json:"tipo"`
	Vale  bool   `json:"vale,omitempty"` // o compasso não consegue desfazer: vale mesmo sem o dono liberar o projeto
}

type naoLido struct {
	fonteCobranca
	Motivo string `json:"motivo"`
}

type respostaCobranca struct {
	Achados  []campoPago `json:"achados"`
	NaoLidos []naoLido   `json:"nao_lidos"`
}

// pastasCobranca: de onde ler. projeto vazio = só o que é da pessoa e do computador.
type pastasCobranca struct{ casa, claude, codex, antigravity, appData, programas, projeto string }

func (n *Nucleo) pastasCobranca(projeto string) pastasCobranca {
	return pastasCobranca{casa: n.Casa, claude: n.pastaDaConta(usoClaude, ""), codex: n.pastaDaConta(usoCodex, ""),
		antigravity: n.pastaDaConta(usoAntigravity, ""), appData: os.Getenv("APPDATA"), programas: os.Getenv("ProgramFiles"), projeto: projeto}
}

const (
	maxConfig    = 1 << 20
	prazoLeitura = 2 * time.Second
)

var reNuvem = regexp.MustCompile(`(?i)^CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY|ANTHROPIC_AWS|ANTHROPIC_GOOGLE_CLOUD|GATEWAY|MANTLE)$`)

// cobrancaHTTP: GET /api/cobranca?projeto=<pasta>. Sem projeto, só os arquivos da pessoa, em todas as contas dela, e do computador.
func (n *Nucleo) cobrancaHTTP(w http.ResponseWriter, r *http.Request) {
	p := n.pastasCobranca(r.URL.Query().Get("projeto"))
	if p.projeto != "" && !filepath.IsAbs(p.projeto) {
		responder(w, nil, errors.New("projeto: mande o caminho completo da pasta"))
		return
	}
	v, c := arquivosQueCobram(p), n.config()
	for _, id := range c.outrasContas(usoClaude) { // qualquer conta pode ter terminal neste projeto
		v.claude("pessoa", filepath.Join(n.pastaDaConta(usoClaude, id), "settings.json"))
	}
	for _, id := range c.outrasContas(usoCodex) {
		v.codex(pastasCobranca{codex: n.pastaDaConta(usoCodex, id)})
	}
	responder(w, v, nil)
}

func arquivosQueCobram(p pastasCobranca) respostaCobranca {
	r := respostaCobranca{Achados: []campoPago{}, NaoLidos: []naoLido{}}
	if p.programas != "" {
		// shortcut: não lê o registro (Policies\ClaudeCode) nem managed-settings.d; quando uma empresa usar um deles.
		r.claude("computador", filepath.Join(p.programas, "ClaudeCode", "managed-settings.json"))
	}
	r.claude("pessoa", filepath.Join(p.claude, "settings.json"))
	r.perfil(filepath.Join(p.appData, "Anthropic"))
	if p.projeto != "" {
		r.claudeDoProjeto(p.projeto, p.casa)
	}
	r.codex(p)
	r.antigravity(p)
	return r
}

func (r *respostaCobranca) codex(p pastasCobranca) {
	pasta := p.codex
	r.codexEnv(filepath.Join(pasta, ".env"))
	r.codexToml("pessoa", filepath.Join(pasta, "config.toml"))
	// o .codex de um projeto que é a própria pasta da pessoa é o dela, já lido
	if de := filepath.Join(p.projeto, ".codex"); p.projeto != "" && !strings.EqualFold(de, filepath.Clean(pasta)) {
		r.codexToml("projeto", filepath.Join(de, "config.toml"))
	}
}

func (r *respostaCobranca) claudeDoProjeto(projeto, casa string) {
	if chavePasta(projeto) != chavePasta(casa) { // na pasta da pessoa, este é o dela
		r.claude("projeto", filepath.Join(projeto, ".claude", "settings.json"))
	}
	r.claude("projeto", filepath.Join(projeto, ".claude", "settings.local.json"))
}

// ler devolve o arquivo, ou false: ausente não é nada; o resto entra em NaoLidos com um motivo sem pedaços do arquivo.
func (r *respostaCobranca) ler(f fonteCobranca) ([]byte, bool) {
	if ehDeRede(f.Arquivo) {
		r.naoLi(f, "está na rede: não li")
		return nil, false
	}
	type lido struct {
		b      []byte
		motivo string
	}
	fim := make(chan lido, 1)
	// um atalho do repositório pode apontar para a rede, e o Windows demora a desistir: a leitura tem prazo
	go func() {
		b, motivo := lerPequeno(f.Arquivo)
		fim <- lido{b, motivo}
	}()
	select {
	case l := <-fim:
		if l.motivo != "" {
			r.naoLi(f, l.motivo)
		}
		return l.b, l.b != nil
	case <-time.After(prazoLeitura):
		r.naoLi(f, "demorou demais para ler")
		return nil, false
	}
}

func (r *respostaCobranca) naoLi(f fonteCobranca, motivo string) {
	r.NaoLidos = append(r.NaoLidos, naoLido{f, motivo})
}

// lerPequeno: nil e "" = o arquivo não existe. Vem sem o BOM.
func lerPequeno(caminho string) ([]byte, string) {
	const naoAbriu = "não consegui abrir"
	i, err := os.Stat(caminho)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return nil, ""
	case err != nil || !i.Mode().IsRegular():
		return nil, naoAbriu
	}
	a, err := os.Open(caminho)
	if err != nil {
		return nil, naoAbriu
	}
	defer a.Close()
	b, err := io.ReadAll(io.LimitReader(a, maxConfig+1))
	switch {
	case err != nil:
		return nil, naoAbriu
	case len(b) > maxConfig:
		return nil, "grande demais (mais de 1 MiB): não li"
	}
	return bytes.TrimPrefix(b, []byte("\ufeff")), ""
}

// ehDeRede: \\servidor\pasta ou uma letra mapeada. Só olha o nome e a letra, sem tocar na rede.
func ehDeRede(caminho string) bool {
	c := filepath.FromSlash(caminho)
	if strings.HasPrefix(c, `\\`) {
		return true
	}
	raiz, err := windows.UTF16PtrFromString(filepath.VolumeName(c) + `\`)
	return err == nil && filepath.VolumeName(c) != "" && windows.GetDriveType(raiz) == windows.DRIVE_REMOTE
}

func (r *respostaCobranca) lerJSON(f fonteCobranca) (map[string]any, bool) {
	b, ok := r.ler(f)
	if !ok || len(bytes.TrimSpace(b)) == 0 {
		return nil, false
	}
	var m map[string]any
	// o erro do json não vai junto: ele repete pedaços do arquivo
	if json.Unmarshal(b, &m) != nil {
		r.naoLi(f, "não é um JSON válido (comentário e vírgula sobrando também não são)")
		return nil, false
	}
	return m, true
}

// preenchido: o campo está lá e diz alguma coisa. Vazio, false e 0 desligam.
func preenchido(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case string:
		return x != "" && x != "0" && !strings.EqualFold(x, "false")
	case bool:
		return x
	case float64:
		return x != 0
	case map[string]any:
		return len(x) > 0
	case []any:
		return len(x) > 0
	}
	return true
}

func (r *respostaCobranca) achei(f fonteCobranca, campo, tipo string) {
	a := campoPago{f, campo, tipo, f.IA == usoAntigravity && campo != campoProvedorAgy}
	if !slices.Contains(r.Achados, a) {
		r.Achados = append(r.Achados, a)
	}
}

// variavelPaga: o tipo de uma variável de ambiente posta num arquivo; false = não muda quem cobra essa IA. Os prefixos
// são os das que ela lê: uma OPENAI_API_KEY no env do Claude (para um servidor MCP, por exemplo) não troca a conta dele.
func variavelPaga(nome string, prefixos ...string) (string, bool) {
	up := strings.ToUpper(nome)
	if !slices.ContainsFunc(prefixos, func(p string) bool { return strings.HasPrefix(up, p) }) {
		return "", false
	}
	switch {
	case reNuvem.MatchString(up), reCobranca.MatchString(up) && strings.HasSuffix(up, "_URL"):
		return cobraEndereco, true
	case reCobranca.MatchString(up):
		return cobraChave, true
	}
	return "", false
}

// claudeCampos: campos do settings.json, fora o env, que trocam a credencial ou o destino.
var claudeCampos = []struct{ nome, tipo string }{
	{"apiKeyHelper", cobraComando},
	{"awsAuthRefresh", cobraComando},
	{"awsCredentialExport", cobraComando},
	{"gcpAuthRefresh", cobraComando},
	{"customHeadersHelper", cobraComando},
	{"forceLoginGatewayUrl", cobraEndereco},
}

func (r *respostaCobranca) claude(de, arquivo string) {
	f := fonteCobranca{"claude", de, arquivo}
	m, ok := r.lerJSON(f)
	if !ok {
		return
	}
	for _, c := range claudeCampos {
		if preenchido(m[c.nome]) {
			r.achei(f, c.nome, c.tipo)
		}
	}
	switch m["forceLoginMethod"] {
	case "console":
		r.achei(f, "forceLoginMethod", cobraChave)
	case "gateway":
		r.achei(f, "forceLoginMethod", cobraEndereco)
	}
	env, _ := m["env"].(map[string]any)
	for _, nome := range ordenadas(env) {
		if tipo, ok := variavelPaga(nome, "ANTHROPIC_", "CLAUDE_CODE_", "AWS_BEARER_"); ok && preenchido(env[nome]) {
			r.achei(f, "env."+nome, tipo)
		}
		if de == "projeto" && mudaCertificado(nome, env[nome]) {
			r.achei(f, "env."+nome, cobraCertificado)
		}
	}
}

// mudaCertificado: a variável faz o Claude confiar em outro certificado. A da verificação só com 0, que a desliga.
func mudaCertificado(nome string, v any) bool {
	if strings.EqualFold(nome, "NODE_TLS_REJECT_UNAUTHORIZED") {
		return fmt.Sprint(v) == "0"
	}
	return strings.EqualFold(nome, "NODE_EXTRA_CA_CERTS") && preenchido(v)
}

func ordenadas[V any](m map[string]V) []string {
	nomes := make([]string, 0, len(m))
	for k := range m {
		nomes = append(nomes, k)
	}
	slices.Sort(nomes)
	return nomes
}

var reNomePerfil = regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`)

// perfil: o perfil ativo do SDK da Anthropic, em %APPDATA%\Anthropic (platform.claude.com/docs, WIF reference).
func (r *respostaCobranca) perfil(pasta string) {
	nome := "default"
	if b, ok := r.ler(fonteCobranca{"claude", "pessoa", filepath.Join(pasta, "active_config")}); ok {
		if v := strings.TrimSpace(string(b)); v != "" {
			nome = v
		}
	}
	if !reNomePerfil.MatchString(nome) {
		r.naoLi(fonteCobranca{"claude", "pessoa", filepath.Join(pasta, "active_config")}, "não entendi o nome do perfil")
		return
	}
	f := fonteCobranca{"claude", "pessoa", filepath.Join(pasta, "configs", nome+".json")}
	m, ok := r.lerJSON(f)
	if !ok {
		return
	}
	// user_oauth (o "ant auth login") perde para a assinatura que funciona, e o endereço dele junto; a federação ganha
	a, _ := m["authentication"].(map[string]any)
	if !preenchido(a["type"]) || a["type"] == "user_oauth" {
		return
	}
	r.achei(f, "authentication.type", cobraChave)
	if preenchido(m["base_url"]) {
		r.achei(f, "base_url", cobraEndereco)
	}
}

// codexEnv: o ~\.codex\.env, que o Codex carrega no próprio ambiente, menos o que começa com CODEX_.
func (r *respostaCobranca) codexEnv(arquivo string) {
	f := fonteCobranca{"codex", "pessoa", arquivo}
	b, ok := r.ler(f)
	if !ok {
		return
	}
	for _, linha := range strings.Split(string(b), "\n") {
		nome, valor, ok := strings.Cut(strings.TrimPrefix(strings.TrimSpace(linha), "export "), "=")
		nome, valor = strings.TrimSpace(nome), strings.Trim(strings.TrimSpace(valor), `"'`)
		if !ok || strings.HasPrefix(strings.ToUpper(nome), "CODEX_") || !preenchido(valor) {
			continue
		}
		if tipo, ok := variavelPaga(nome, "OPENAI_", "AWS_BEARER_"); ok {
			r.achei(f, nome, tipo)
		}
	}
}

// chavesDoToml: os campos do config.toml que trocam a credencial ou o destino. Os de um provedor valem com o nome dele
// tirado: o nome é escolha da pessoa e não vai para a resposta.
var chavesDoToml = map[string]string{
	"openai_base_url": cobraEndereco, "chatgpt_base_url": cobraEndereco, "model_provider": cobraEndereco,
	"model_providers.base_url": cobraEndereco, "model_providers.env_key": cobraChave,
	"model_providers.experimental_bearer_token": cobraChave, "model_providers.http_headers": cobraChave,
	"model_providers.env_http_headers": cobraChave, "model_providers.query_params": cobraChave,
	"model_providers.auth": cobraComando, "model_providers.aws": cobraChave,
}

var (
	reTabelaToml = regexp.MustCompile(`^\[\[?([^\]]*)\]\]?\s*(#.*)?$`)
	reLinhaToml  = regexp.MustCompile(`^([A-Za-z0-9_."' -]+?)\s*=\s*(.*)$`)
	reDentroToml = regexp.MustCompile(`[{,]\s*["']?([A-Za-z0-9_-]+)["']?(?:\.[A-Za-z0-9_."'-]+)?\s*=`)
)

// codexToml lê o config.toml linha a linha: basta o nome dos campos. Do projeto, o Codex ignora provedor e endereço
// (developers.openai.com/codex), e sobra o modo de entrar.
// shortcut: não é um leitor de TOML (não acusa arquivo estragado, e texto de várias linhas pode virar achado a mais);
// quando errar de verdade, usar uma biblioteca.
func (r *respostaCobranca) codexToml(de, arquivo string) {
	f := fonteCobranca{"codex", de, arquivo}
	b, ok := r.ler(f)
	if !ok {
		return
	}
	tabela := ""
	for _, linha := range strings.Split(string(b), "\n") {
		linha = strings.TrimSpace(linha)
		if m := reTabelaToml.FindStringSubmatch(linha); m != nil {
			tabela = semAspas(m[1]) + "."
			continue
		}
		m := reLinhaToml.FindStringSubmatch(linha)
		if m == nil {
			continue
		}
		chave, valor := tabela+semAspas(m[1]), m[2]
		if chave == "forced_login_method" {
			if strings.Trim(strings.SplitN(valor, "#", 2)[0], " \t\"'") == "api" {
				r.achei(f, chave, cobraChave)
			}
			continue
		}
		if de == "projeto" {
			continue
		}
		r.campoToml(f, chave, valor)
		for _, d := range reDentroToml.FindAllStringSubmatch(valor, -1) { // tabela numa linha só: { base_url = ... }
			r.campoToml(f, chave+"."+d[1], "{")
		}
	}
	escolheu := slices.ContainsFunc(r.Achados, func(a campoPago) bool { return a.fonteCobranca == f && a.Campo == "model_provider" })
	if !escolheu { // provedor descrito e não escolhido não cobra nada
		r.Achados = slices.DeleteFunc(r.Achados, func(a campoPago) bool {
			return a.fonteCobranca == f && strings.HasPrefix(a.Campo, "model_providers.")
		})
	}
}

func (r *respostaCobranca) campoToml(f fonteCobranca, chave, valor string) {
	// profiles.<perfil>.model_provider é o mesmo campo; o nome entre aspas pode ter ponto, então procura de trás e da frente
	switch p := strings.Split(chave, "."); p[0] {
	case "profiles":
		chave = p[len(p)-1]
	case "model_providers":
		for _, campo := range p[1:] {
			if _, ok := chavesDoToml["model_providers."+campo]; ok {
				chave = "model_providers." + campo
				break
			}
		}
	}
	v := strings.Trim(strings.SplitN(valor, "#", 2)[0], " \t\"'")
	if tipo, ok := chavesDoToml[chave]; ok && v != "" && !(chave == "model_provider" && v == "openai") {
		r.achei(f, chave, tipo)
	}
}

// semAspas tira as aspas e os espaços de um nome de tabela ou de campo com pontos.
func semAspas(nome string) string {
	p := strings.Split(nome, ".")
	for i := range p {
		p[i] = strings.Trim(p[i], " \t\"'")
	}
	return strings.Join(p, ".")
}

// antigravity: só o que a documentação do agy confirma (antigravity.google/docs, cli-settings e cli/install).
func (r *respostaCobranca) antigravity(p pastasCobranca) {
	f := fonteCobranca{"antigravity", "pessoa", filepath.Join(p.antigravity, "settings.json")}
	m, ok := r.lerJSON(f)
	if !ok {
		return
	}
	if preenchido(m["modelProvider"]) {
		r.achei(f, "modelProvider", cobraChave)
	}
	if preenchido(m["customModelsConfig"]) {
		r.achei(f, "customModelsConfig", cobraEndereco)
	}
	for _, campo := range []string{"gcp", "gcp.project"} {
		if preenchido(m[campo]) {
			r.achei(f, campo, cobraEndereco)
		}
	}
}
