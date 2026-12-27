package main

// A pasta em que o ajudante trabalha (o campo pasta do c-delegate): conferir a que o orquestrador pediu, achá-la de novo a
// cada abertura e levar para fora da pasta do projeto o que o Claude Code só acha dentro dela. Ela fica no escolha.json.
// Aqui mora também a trava do projeto que é o próprio compasso, de onde o app do dono roda.

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// pastaPedida confere a pasta do c-delegate; "" = a do projeto.
func (n *Nucleo) pastaPedida(projeto, pedida string) (string, error) {
	pedida = strings.TrimSpace(pedida)
	if pedida == "" {
		return "", nil
	}
	if !filepath.IsAbs(pedida) {
		return "", fmt.Errorf(`pasta %q: mande o caminho completo, como C:\projeto\copia`, pedida)
	}
	p := filepath.Clean(pedida)
	if st, err := os.Stat(p); errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("a pasta %s não existe: crie a cópia de trabalho antes de delegar", p)
	} else if err != nil {
		return "", fmt.Errorf("não consegui abrir a pasta %s: %w", p, err)
	} else if !st.IsDir() {
		return "", fmt.Errorf("%s é um arquivo: mande a pasta", p)
	}
	if app, err := dirApp(n.Exe); err == nil && estaEm(p, app) {
		return "", fmt.Errorf("%s é de onde o compasso está rodando: um engano ali derruba o app do dono. Use uma cópia de trabalho", p)
	}
	if mesmaPasta(p, projeto) {
		return "", nil
	}
	if estaEm(p, projeto) {
		return p, nil
	}
	igual, err := mesmoRepositorio(p, projeto)
	if err == nil && !igual {
		err = errors.New("ela é de outro repositório")
	}
	if err != nil {
		return "", fmt.Errorf("a pasta %s não é deste projeto: use uma cópia de trabalho dele (git worktree) ou uma pasta dentro de %s (%w)", p, projeto, err)
	}
	return p, nil
}

// estaEm: a pasta é a raiz ou fica dentro dela, mesmo escrita de outro jeito (mesmaPasta).
func estaEm(pasta, raiz string) bool {
	for {
		if mesmaPasta(pasta, raiz) {
			return true
		}
		acima := filepath.Dir(pasta)
		if acima == pasta {
			return false
		}
		pasta = acima
	}
}

// mesmoRepositorio: as cópias de trabalho de um repositório dividem a mesma pasta .git.
func mesmoRepositorio(a, b string) (bool, error) {
	var comum [2]string
	for i, p := range []string{a, b} {
		ctx, cancelar := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancelar()
		out, err := exec.CommandContext(ctx, "git", "-C", p, "rev-parse", "--path-format=absolute", "--git-common-dir").Output()
		if err != nil {
			var saiu *exec.ExitError
			if errors.As(err, &saiu) {
				err = errors.New(strings.TrimSpace(string(saiu.Stderr)))
			}
			return false, fmt.Errorf("git em %s: %w", p, err)
		}
		comum[i] = strings.TrimSpace(string(out))
	}
	return mesmaPasta(comum[0], comum[1]), nil
}

// pastaDe: onde o agente trabalha, exista ela ou não.
func (e *espaco) pastaDe(a RegAgente) (string, error) {
	dir, err := e.dirAgente(a)
	if err != nil {
		return "", err
	}
	g, err := lerEscolha(dir)
	return cmp.Or(g.Pasta, e.Caminho), err
}

// pastaParaAbrir: sem saber onde ele trabalhava, ou sem a pasta, não abre. Na do projeto, faria nela o que era para a cópia.
func (e *espaco) pastaParaAbrir(a RegAgente) (string, error) {
	p, err := e.pastaDe(a)
	if err != nil {
		return "", recusado("não consegui ler em que pasta o %s trabalha (%v): delegue a task de novo", a.Codigo(), err)
	}
	if st, err := os.Stat(p); p != e.Caminho && (err != nil || !st.IsDir()) {
		return "", semAPasta{recusado("a pasta em que o %s trabalha não existe mais: %s. Crie a cópia de novo nesse lugar ou delegue a task outra vez", a.Codigo(), p)}
	}
	return p, nil
}

// semAPasta marca a recusa da pasta que não existe mais, sem mudar o texto dela.
type semAPasta struct{ error }

func (p semAPasta) Unwrap() error { return p.error }

// motivoDeNaoAbrir é o motivo do falhou para o erro de uma abertura.
func motivoDeNaoAbrir(err error) string {
	if errors.As(err, &semAPasta{}) {
		return semPasta
	}
	if ehRecusaConta(err) { // o ponto quem põe é o aviso
		return porRecusa + strings.TrimSuffix(textoRecusa(err), ".")
	}
	if errors.As(err, &recusaAgente{}) {
		return porRecusa + textoRecusa(err)
	}
	if r := (recusaCodex{}); errors.As(err, &r) {
		return porRecusa + r.motivo
	}
	return "nao_abriu"
}

// doAjudante é o que a árvore mostra do escolha.json de um ajudante.
type doAjudante struct{ pasta, escolha, membro string }

// doEscolha: a pasta do agente ("" = a do projeto) e quem escolheu a linha dele; vazios também quando não se sabe. Quem chama
// já tem a missão e a task dele: procurá-las no banco eram duas consultas por ajudante, e no projeto solto cada uma abre o arquivo.
func (e *espaco) doEscolha(m RegMissao, t RegTask, a RegAgente) doAjudante {
	if a.TaskID == 0 { // o orquestrador trabalha sempre na do projeto
		return doAjudante{}
	}
	acabou := !a.DePe() // antes disso o escolha.json pode ainda não estar gravado
	if d, sabe := e.escolhas.Load(a.ID); acabou && sabe {
		return d.(doAjudante)
	}
	g, err := lerEscolha(filepath.Join(e.dirTask(m, t), a.Codigo()))
	if err != nil {
		return doAjudante{}
	}
	d := doAjudante{g.Pasta, g.naTela(), g.Membro}
	if g.Abriu == "" && g.NoTeto != nil && a.CLI == usoCodex { // aberto por um compasso de antes do recibo
		g.Abriu = "Foi para o Codex: as 5 horas do Claude estavam no teto"
	}
	if g.Abriu != "" {
		d.escolha = strings.TrimPrefix(d.escolha+". ", ". ") + g.Abriu
	}
	if d.pasta == e.Caminho {
		d.pasta = ""
	}
	if acabou {
		e.escolhas.Store(a.ID, d)
	}
	return d
}

const linhaDaPasta = "- A sua pasta é %s, e não a do projeto (%s). Mude, instale, monte e teste só nela, mesmo que ela fique dentro de .compasso\\; " +
	"caminho relativo da task é a partir dela. Fora dela, só leia.\n"

// linhaPasta é a do c-my-task.
func (e *espaco) linhaPasta(m RegMissao, t RegTask, a RegAgente) string {
	p := e.doEscolha(m, t, a).pasta
	if p == "" {
		return ""
	}
	return fmt.Sprintf(linhaDaPasta, p, e.Caminho)
}

// mcpDaPasta: fora da pasta do projeto não há o .mcp.json dele, ou há o de outra época. A entrada do compasso vai à parte, e
// o --mcp-config vence o arquivo da pasta e não pede aprovação (conferido na 2.1.358).
func (n *Nucleo) mcpDaPasta(e *espaco, dirAgente string) ([]string, error) {
	arq := filepath.Join(dirAgente, "compasso-mcp.json")
	return []string{"--mcp-config", arq}, gravarJSON(arq, map[string]any{"mcpServers": map[string]any{n.nomeMCP(): entradaMCP(e.Caminho, n.Porta)}})
}

// ---------- a trava do app ----------

// voltaParaCasa: o cd de um comando não vale para o seguinte, no Bash e no PowerShell (conferido na 2.1.358).
const voltaParaCasa = "CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1"

// appNoProjeto: a pasta do app em uso, se ela fica dentro do projeto, o que só acontece no repositório do compasso; senão "".
// Um ajudante deu cd para lá, rodou "npm ci" no comando seguinte e apagou o app aberto do dono (issue #173).
func (n *Nucleo) appNoProjeto(e *espaco) string {
	if app, err := dirApp(n.Exe); err == nil && estaEm(app, e.Caminho) {
		return app
	}
	return ""
}

// negadasDoApp: o que o app aberto usa e não volta sozinho. O resto da pasta fica livre: as provas gravam em app\out.
// shortcut: não pega quem escreve a pasta do app no próprio comando do npm, nem quem apaga a pasta mãe; upgrade: hook
// PreToolUse que leia o comando.
func negadasDoApp(app string) (regras []string) {
	raiz := filepath.ToSlash(app)
	if len(raiz) > 1 && raiz[1] == ':' { // a regra quer //c/pasta
		raiz = "//" + strings.ToLower(raiz[:1]) + raiz[2:]
	}
	for _, p := range []string{"node_modules", "dist"} {
		regras = append(regras, "Edit("+raiz+"/"+p+")")
	}
	return regras
}
