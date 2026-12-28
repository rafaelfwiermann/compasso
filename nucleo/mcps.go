package main

// Os MCPs que o Claude Code abriria numa pasta, achados só pelos arquivos dele (nenhum programa é aberto), e os que o
// ajudante não leva: esses vão em deniedMcpServers no settings.json dele, e o programa nem nasce. Daqui só saem nomes e
// origem: comando, argumentos, endereço e ambiente podem ter senha, e não vão para resposta, log nem arquivo.
// Não se usa allowedMcpServers: ele recusa nome de plugin e para o ajudante num aviso até alguém dar Enter (2.1.358).

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// de onde o MCP vem
const (
	mcpDoProjeto    = "projeto"     // .mcp.json dentro do repositório
	mcpDeAcima      = "acima"       // .mcp.json de pasta acima do repositório: vale para outros projetos também
	mcpDaPessoa     = "pessoa"      // .claude.json, em todos os projetos
	mcpDaPessoaAqui = "pessoa-aqui" // .claude.json, só neste projeto
	mcpDePlugin     = "plugin"
)

type mcpAchado struct {
	Nome   string `json:"nome"` // o que o deniedMcpServers aceita; o de plugin é plugin:PLUGIN:SERVIDOR
	Origem string `json:"origem"`
	Sempre bool   `json:"sempre"` // vai em todo ajudante: o compasso, a memória, os do projeto e os que o dono marcou
	// Memoria: é o ai-memory; Desligado: o dono desligou no compasso (extras_aplicar.go)
	Memoria   bool `json:"-"`
	Desligado bool `json:"-"`
}

// memoriaDoCompasso: o nome com que o compasso liga a dele (memoria_ligar.go), por --mcp-config.
const memoriaDoCompasso = "ai-memory"

// mcpsDaPasta: os MCPs de um agente do projeto que trabalha na pasta, na conta (id) em que ele abre, em ordem de nome.
func (n *Nucleo) mcpsDaPasta(conta, projeto, pasta string) ([]mcpAchado, error) {
	achados, err := n.LerMCPs(n.Casa, n.pastaConfigClaude(conta), projeto, pasta)
	escolhas := escolhasDoClaude(n.config(), projeto)
	for i, a := range achados {
		liga, fala := escolhas[extraMCP+":"+a.Nome]
		achados[i].Desligado = fala && !liga && !a.Memoria && protegido(n.nomeMCP(), extraMCP, a.Nome) == ""
		achados[i].Sempre = a.Sempre || a.Nome == n.nomeMCP() || escolhas[chaveTodoAjudante+a.Nome]
	}
	return achados, err
}

// mcpsDoClaude: pastaConfig é a pasta da conta ("" = a do programa). Um arquivo ilegível é erro: sem ele não se sabe o
// que negar.
func mcpsDoClaude(casa, pastaConfig, projeto, pasta string) ([]mcpAchado, error) {
	pastaClaude, claudeJSON := arquivosDoClaude(casa, pastaConfig)
	raizes := []string{raizDoRepositorio(projeto), raizDoRepositorio(pasta)}
	noRepositorio := func(dir string) bool {
		return slices.ContainsFunc(raizes, func(r string) bool { return estaEm(dir, r) })
	}
	// as chaves com que o Claude Code guarda o que é "só deste projeto": as pastas até a raiz do repositório
	doProjeto := map[string]bool{}
	dirs := map[string]string{} // as que podem ter um .mcp.json que ele lê
	for _, p := range []string{pasta, projeto} {
		for _, dir := range atePorCima(p) {
			if noRepositorio(dir) {
				doProjeto[chavePasta(dir)] = true
			}
			dirs[chavePasta(dir)] = dir
		}
	}

	achados := map[string]mcpAchado{}
	somar := func(nome, origem string, memoria bool) {
		a, ja := achados[nome]
		if !ja || origem == mcpDoProjeto { // o nome repetido é o do projeto, qualquer que seja a ordem
			a.Nome, a.Origem = nome, origem
		}
		a.Memoria = a.Memoria || memoria
		a.Sempre = a.Sempre || memoria || origem == mcpDoProjeto
		achados[nome] = a
	}
	servidores := func(m map[string]servidorMCP, origem string) {
		for nome, s := range m {
			somar(nome, origem, nome == memoriaDoCompasso || ehMemoria(nome, s))
		}
	}

	for _, dir := range dirs {
		var l claudeLido
		if _, err := lerDoClaude(filepath.Join(dir, ".mcp.json"), filepath.Join(dir, ".mcp.json"), &l); err != nil {
			return nil, err
		}
		origem := mcpDeAcima
		if noRepositorio(dir) {
			origem = mcpDoProjeto
		}
		servidores(l.MCPServers, origem)
	}

	var pessoa claudeLido
	if _, err := lerDoClaude(".claude.json", claudeJSON, &pessoa); err != nil {
		return nil, err
	}
	for chave, p := range pessoa.Projects {
		if doProjeto[chavePasta(chave)] {
			servidores(p.MCPServers, mcpDaPessoaAqui)
		}
	}
	servidores(pessoa.MCPServers, mcpDaPessoa)

	if err := mcpsDePlugins(pastaClaude, []string{projeto, pasta}, doProjeto, somar); err != nil {
		return nil, err
	}
	return slices.SortedFunc(maps.Values(achados), func(a, b mcpAchado) int { return cmp.Compare(a.Nome, b.Nome) }), nil
}

// atePorCima: a pasta e todas as de cima.
func atePorCima(p string) []string {
	p = filepath.Clean(p)
	out := []string{p}
	for acima := filepath.Dir(p); acima != p; p, acima = acima, filepath.Dir(acima) {
		out = append(out, acima)
	}
	return out
}

// raizDoRepositorio: a primeira pasta, de p para cima, com .git (pasta, ou arquivo na cópia de trabalho); sem nenhuma, p.
func raizDoRepositorio(p string) string {
	for _, dir := range atePorCima(p) {
		if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
			return dir
		}
	}
	return filepath.Clean(p)
}

// ---------- plugins ----------

// mcpsDePlugins: os instalados (installed_plugins.json) e os sincronizados do claude.ai (plugins/synced), que ficam ligados
// sem aparecer no settings.json. Fica de fora o que a pessoa desligou.
// shortcut: não vê MCP declarado só no marketplace.json, em arquivo .mcpb nem plugin posto em skills/ (esses abrem como
// antes); upgrade: quando o Claude Code tiver um comando que liste os MCPs sem abri-los.
func mcpsDePlugins(pastaClaude string, pastas []string, doProjeto map[string]bool, somar func(nome, origem string, memoria bool)) error {
	ligados := map[string]any{} // o último arquivo que fala do plugin vale
	arqs := []string{filepath.Join(pastaClaude, "settings.json")}
	for _, p := range pastas {
		arqs = append(arqs, filepath.Join(p, ".claude", "settings.json"), filepath.Join(p, ".claude", "settings.local.json"))
	}
	for _, arq := range arqs {
		var l claudeLido
		if _, err := lerDoClaude(arq, arq, &l); err != nil {
			return err
		}
		maps.Copy(ligados, l.EnabledPlugins)
	}

	var instalados struct {
		Plugins map[string][]struct{ InstallPath, ProjectPath string }
	}
	if _, err := lerDoClaude("installed_plugins.json", filepath.Join(pastaClaude, "plugins", "installed_plugins.json"), &instalados); err != nil {
		return err
	}
	for chave, copias := range instalados.Plugins {
		liga, fala := ligados[chave]
		if liga == false {
			continue
		}
		nome, _, _ := strings.Cut(chave, "@")
		for _, c := range copias {
			// instalado só para outro projeto
			if !fala && c.ProjectPath != "" && !doProjeto[chavePasta(c.ProjectPath)] || !filepath.IsAbs(c.InstallPath) {
				continue
			}
			if err := mcpsDoPlugin(c.InstallPath, nome, somar); err != nil {
				return err
			}
		}
	}

	sincronizados, _ := filepath.Glob(filepath.Join(pastaClaude, "plugins", "synced", "*", "*", ".claude-plugin", "plugin.json"))
	for _, manifesto := range sincronizados {
		dir := filepath.Dir(filepath.Dir(manifesto))
		var p struct{ Name string }
		if _, err := lerDoClaude(manifesto, manifesto, &p); err != nil {
			return err
		}
		nome := cmp.Or(p.Name, filepath.Base(dir))
		if ligados[nome+"@synced"] == false {
			continue
		}
		if err := mcpsDoPlugin(dir, nome, somar); err != nil {
			return err
		}
	}
	return nil
}

// mcpsDoPlugin lê o .mcp.json e o mcpServers do plugin.json: um objeto, o caminho de um arquivo ou uma lista dos dois.
func mcpsDoPlugin(dir, nome string, somar func(nome, origem string, memoria bool)) error {
	var manifesto struct {
		Name       string
		MCPServers json.RawMessage
	}
	arq := filepath.Join(dir, ".claude-plugin", "plugin.json")
	if _, err := lerDoClaude(arq, arq, &manifesto); err != nil {
		return err
	}
	nome = cmp.Or(manifesto.Name, nome)
	var ler func(json.RawMessage) error
	doArquivo := func(rel string) error {
		arq := filepath.Join(dir, rel)
		var bruto map[string]json.RawMessage
		if existe, err := lerDoClaude(arq, arq, &bruto); err != nil || !existe {
			return err
		}
		m, embrulhado := bruto["mcpServers"]
		if !embrulhado {
			m, _ = json.Marshal(bruto)
		}
		return ler(m)
	}
	ler = func(v json.RawMessage) error {
		var caminho string
		var lista []json.RawMessage
		var m map[string]servidorMCP
		switch {
		case len(v) == 0:
			return nil
		case json.Unmarshal(v, &caminho) == nil:
			if !filepath.IsLocal(caminho) || !strings.EqualFold(filepath.Ext(caminho), ".json") {
				return nil
			}
			return doArquivo(caminho)
		case json.Unmarshal(v, &lista) == nil:
			var erros []error
			for _, x := range lista {
				erros = append(erros, ler(x))
			}
			return errors.Join(erros...)
		case json.Unmarshal(v, &m) != nil:
			return fmt.Errorf("não entendi os MCPs do plugin em %s", dir)
		}
		for servidor, s := range m {
			somar("plugin:"+nome+":"+servidor, mcpDePlugin, nome == memoriaDoCompasso || ehMemoria(servidor, s))
		}
		return nil
	}
	if err := doArquivo(".mcp.json"); err != nil {
		return err
	}
	return ler(manifesto.MCPServers)
}

// ---------- o que o ajudante leva ----------

// nomesPedidaveis: os que o ajudante só leva se a delegação pedir.
func nomesPedidaveis(achados []mcpAchado) (nomes []string) {
	for _, a := range achados {
		if !a.Sempre && !a.Desligado {
			nomes = append(nomes, a.Nome)
		}
	}
	return nomes
}

// semLeitura: sem saber os MCPs, o ajudante abre como antes, com todos; o motivo vai para o log.
func (n *Nucleo) semLeitura(e *espaco, err error) {
	n.evento(e.Caminho, map[string]any{"ev": "mcps", "acao": "nao_leu", "erro": err.Error()})
}

// mcpsNegados: os que este ajudante não leva.
func (n *Nucleo) mcpsNegados(e *espaco, a RegAgente) (negados []map[string]string) {
	if !n.config().AjudanteMCPsEnxutos {
		return nil
	}
	var g escolhaGuardada
	dir, err := e.dirAgente(a)
	if err == nil {
		g, err = lerEscolha(dir)
	}
	if err != nil { // sem saber o que foi pedido, negaria o que a task precisa
		n.semLeitura(e, err)
		return nil
	}
	achados, err := n.mcpsDaPasta(claudeDe(a), e.Caminho, cmp.Or(g.Pasta, e.Caminho))
	if err != nil {
		n.semLeitura(e, err)
		return nil
	}
	for _, nome := range nomesPedidaveis(achados) {
		if !slices.Contains(g.MCPs, nome) {
			negados = append(negados, map[string]string{"serverName": nome})
		}
	}
	return negados
}

// pedirMCPs confere o campo mcps do c-delegate e devolve os nomes como o Claude Code os conhece. conta: o id da em que o ajudante abre.
func (n *Nucleo) pedirMCPs(e *espaco, conta, pasta string, pedidos []string) ([]string, error) {
	var limpos []string
	for _, p := range pedidos {
		if p = strings.TrimSpace(p); p != "" {
			limpos = append(limpos, p)
		}
	}
	if len(limpos) == 0 {
		return nil, nil
	}
	achados, err := n.mcpsDaPasta(conta, e.Caminho, pasta)
	if err != nil { // ele vai abrir com todos (mcpsNegados); o pedido fica para quando der para ler
		n.semLeitura(e, err)
		return limpos, nil
	}
	for i, p := range limpos {
		j := slices.IndexFunc(achados, func(a mcpAchado) bool { return strings.EqualFold(a.Nome, p) })
		if j < 0 {
			return nil, fmt.Errorf("mcps: não há MCP %q. Os que você pode pedir: %s", p,
				cmp.Or(strings.Join(nomesPedidaveis(achados), ", "), "nenhum, todo ajudante já leva os que há"))
		}
		if achados[j].Desligado {
			return nil, fmt.Errorf("mcps: o dono desligou o MCP %q no compasso (Configurações, Skills e MCPs)", achados[j].Nome)
		}
		limpos[i] = achados[j].Nome
	}
	slices.Sort(limpos)
	return slices.Compact(limpos), nil
}

// textoMCPsPedidaveis é a linha do c-prepare-task; "" = nenhum a pedir, ou a opção desligada.
func (n *Nucleo) textoMCPsPedidaveis(e *espaco, conta string) string {
	if !n.config().AjudanteMCPsEnxutos {
		return ""
	}
	achados, err := n.mcpsDaPasta(conta, e.Caminho, e.Caminho)
	if err != nil {
		n.semLeitura(e, err)
		return ""
	}
	nomes := nomesPedidaveis(achados)
	if len(nomes) == 0 {
		return ""
	}
	return "\nMCPs que o ajudante só leva se você pedir em mcps: " + strings.Join(nomes, ", ") + ".\n"
}

const linhaDosMCPsDeFora = "- Ficaram de fora desta sessão os MCPs %s. Se a task não sai sem um deles, entregue blocked dizendo qual e por quê.\n"

// linhaMCPs é a do c-my-task: lê o que foi negado de fato no settings.json dele.
func linhaMCPs(dirAjudante string) string {
	var s struct {
		DeniedMcpServers []struct{ ServerName string }
	}
	if lerJSON(filepath.Join(dirAjudante, "settings.json"), &s) != nil || len(s.DeniedMcpServers) == 0 {
		return ""
	}
	var nomes []string
	for _, x := range s.DeniedMcpServers {
		nomes = append(nomes, x.ServerName)
	}
	return fmt.Sprintf(linhaDosMCPsDeFora, strings.Join(nomes, ", "))
}
