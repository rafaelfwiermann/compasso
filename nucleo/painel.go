package main

// Adaptador do Windows Terminal (docs/arquitetura-v2.md, seções 5 e 6): o Abridor dos agentes com terminal "wt" e o
// arrumador, a única goroutine que divide painéis, escreve <dados>\wt\paineis-M<n>.json e ajusta o layout. Ele anda
// pelos eventos do servidor (Assinar) e, com ajuste pendente, pela troca da janela da frente: não há vigia nem laço.

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// AbridorWT: o Abridor do servidor (n.Abridor = NovoAbridorWT(n)). O lançador usa o mesmo Abrir para o orquestrador.
// Os campos são as pontas com o Windows (o teste troca).
type AbridorWT struct {
	AbrirWT func(args []string) error // roda o wt.exe
	Medir   func(pids []int) ([]Tam, error)
	Janela  func(pids map[uint32]bool) uintptr
	Ajustar func(jan string, h uintptr, ids []string, ps []passo) error
	Assenta time.Duration // o wt leva um instante para refazer os painéis: só se mede depois disto

	n           *Nucleo
	pedidos     chan pedidoWT
	mudou       chan struct{}         // a janela da frente trocou
	ouvirFrente func(chan<- struct{}) // ligado no 1º ajuste pendente
}

type pedidoWT struct {
	c   Comando
	ab  Abertura
	fim chan error
}

// chaveWT: uma árvore de painéis por janela de missão.
type chaveWT struct {
	ws     string
	missao int64
}

// arvoreWT: paineis-M<n>.json. Orq é o dono da aba (o painel 0); os ajudantes de um orquestrador anterior ficaram na
// aba dele e não entram.
type arvoreWT struct {
	Orq  int64 `json:"orq"`
	Raiz *no   `json:"raiz"`
}

var errParado = errors.New("o servidor está saindo")

// NovoAbridorWT já assina os eventos e põe o arrumador a rodar até o n.Soltar/n.Parar.
func NovoAbridorWT(n *Nucleo) *AbridorWT {
	a := &AbridorWT{AbrirWT: abrirWT, Medir: medirPaineis, Janela: janelaDe, Ajustar: ajustarWT, Assenta: 700 * time.Millisecond,
		n: n, pedidos: make(chan pedidoWT), mudou: make(chan struct{}, 1), ouvirFrente: aoMudarFrente}
	eventos, sair := n.Assinar()
	n.fundo(func() { a.arrumador(eventos, sair) })
	return a
}

// Abrir: o orquestrador ganha uma aba na janela da missão (quem chama pode ser outro processo, o lançador); o ajudante,
// um painel dela, pelo arrumador.
func (a *AbridorWT) Abrir(c Comando, ab Abertura) error {
	if ab.Agente.Papel == "orquestrador" {
		ps1, err := a.gravarPS1("abrir.ps1", c, ab)
		if err != nil {
			return err
		}
		return a.AbrirWT(append([]string{"-w", janelaMissao(ab.Slug, ab.Missao), "new-tab", "-d", ab.Projeto,
			"--title", ab.Agente.SessaoNome, "--suppressApplicationTitle"}, psArgs(ps1)...))
	}
	p := pedidoWT{c, ab, make(chan error, 1)}
	select {
	case a.pedidos <- p:
	case <-a.n.ctx.Done():
		return errParado
	}
	select {
	case err := <-p.fim:
		return err
	case <-a.n.ctx.Done():
		return errParado
	}
}

func (a *AbridorWT) arrumador(eventos <-chan Evento, sair func()) {
	defer func() { sair() }()
	vistas, sujas, pendentes := map[chaveWT]bool{}, map[chaveWT]bool{}, map[chaveWT]bool{}
	var hora <-chan time.Time
	marcar := func(ks map[chaveWT]bool, espera time.Duration) {
		for k := range ks {
			sujas[k] = true
		}
		if len(sujas) > 0 {
			hora = time.After(espera)
		}
	}
	for {
		select {
		case <-a.n.ctx.Done():
			return
		case p := <-a.pedidos:
			vistas[chaveWT{p.ab.WS, p.ab.Agente.MissaoID}] = true
			p.fim <- a.dividir(p.c, p.ab)
		case ev, ok := <-eventos:
			if !ok { // ficou para trás: assina de novo e relê o registro de tudo o que já viu
				eventos, sair = a.n.Assinar()
				marcar(vistas, a.Assenta)
				continue
			}
			mexidas := map[chaveWT]bool{}
			for k := range pendentes { // qualquer evento é ocasião de tentar o que ficou para depois
				mexidas[k] = true
			}
			if k, ok := a.janelaDoEvento(ev); ok {
				vistas[k], mexidas[k] = true, true
			}
			if len(mexidas) > 0 {
				marcar(mexidas, a.Assenta)
			}
		case <-a.mudou:
			if len(pendentes) > 0 {
				marcar(pendentes, a.Assenta+time.Second) // quem acabou de clicar ainda não está parado há 1 s
			}
		case <-hora:
			for k := range sujas {
				if !a.arrumar(k) {
					delete(pendentes, k)
					continue
				}
				pendentes[k] = true
				if a.ouvirFrente != nil {
					a.ouvirFrente(a.mudou)
					a.ouvirFrente = nil
				}
			}
			clear(sujas)
		}
	}
}

// janelaDoEvento: a janela cujos painéis o evento mudou.
func (a *AbridorWT) janelaDoEvento(ev Evento) (chaveWT, bool) {
	if ev.Tipo != "vivo" && ev.Tipo != "encerrado" && ev.Tipo != "falhou" {
		return chaveWT{}, false
	}
	e, err := a.n.espacoID(ev.WS)
	if err != nil {
		return chaveWT{}, false
	}
	ag, err := e.reg.Agente(ev.Agente)
	return chaveWT{ev.WS, ag.MissaoID}, err == nil && ag.Terminal == "wt"
}

// lerArvore devolve a árvore da missão já sem quem não está mais de pé, e os agentes dela por sessao_nome (o id das
// folhas e o título do painel).
func (a *AbridorWT) lerArvore(e *espaco, missao int64) (arq string, t arvoreWT, de map[string]RegAgente, err error) {
	m, err := e.reg.Missao(missao)
	if err != nil {
		return "", t, nil, err
	}
	ags, err := e.reg.Agentes(missao)
	if err != nil {
		return "", t, nil, err
	}
	de = map[string]RegAgente{}
	for _, ag := range ags {
		de[ag.SessaoNome] = ag
	}
	arq = filepath.Join(e.dir, "wt", fmt.Sprintf("paineis-M%d.json", m.Num))
	if lerJSON(arq, &t) != nil { // sem arquivo ou ilegível: o layout é melhor esforço
		t = arvoreWT{}
	}
	antes := folhas(t.Raiz)
	t.Raiz = podar(t.Raiz, func(id string) bool { return de[id].Estado == "abrindo" || de[id].Estado == "vivo" })
	for _, f := range antes {
		if x := de[f.ID]; x.Estado != "abrindo" && x.Estado != "vivo" {
			logPainel(e.Caminho, "fechado", codigoTask(e, x), x.PID, "", len(folhas(t.Raiz)))
		}
	}
	return arq, t, de, nil
}

func codigoTask(e *espaco, a RegAgente) string {
	t, _ := e.reg.Task(a.TaskID)
	return t.Codigo
}

// janelaDaArvore: a janela do wt com o orquestrador e os painéis dele.
func (a *AbridorWT) janelaDaArvore(t arvoreWT, de map[string]RegAgente) uintptr {
	pids := map[uint32]bool{}
	for _, ag := range de {
		if ag.Estado == "vivo" && (ag.ID == t.Orq || ag.PaiID == t.Orq) {
			pids[uint32(ag.PID)] = true
		}
	}
	return a.Janela(pids)
}

// dividir abre o painel do ajudante. Só o arrumador chama.
// shortcut: assume a aba do orquestrador ativa na janela e só com os painéis do núcleo.
func (a *AbridorWT) dividir(c Comando, ab Abertura) error {
	e, err := a.n.espacoID(ab.WS)
	if err != nil {
		return err
	}
	arq, t, de, err := a.lerArvore(e, ab.Agente.MissaoID)
	if err != nil {
		return err
	}
	if t.Orq != ab.Agente.PaiID {
		t = arvoreWT{Orq: ab.Agente.PaiID}
	}
	ps1, err := a.gravarPS1("run.ps1", c, ab)
	if err != nil {
		return err
	}
	var ids []string
	for _, f := range folhas(t.Raiz) {
		ids = append(ids, f.ID)
	}
	nosso, nome := a.janelaDaArvore(t, de), ab.Agente.SessaoNome
	k, dir, alvo := escolher(t.Raiz)
	args := argsWT(k, painelPorTitulo(titulo(nosso), ids), dir, janelaMissao(ab.Slug, ab.Missao), ab.Projeto, nome, ps1)
	antes := frente()
	if err := a.AbrirWT(args); err != nil {
		return fmt.Errorf("wt: %w", err)
	}
	// o split traz a janela da missão para a frente (medido no wt 1.25): se o dono estava em outra, ela volta
	if nosso != 0 && antes != 0 && antes != nosso {
		devolverQuandoTomar(antes, nosso, nome, 3*time.Second)
	}
	t.Raiz = inserir(t.Raiz, alvo, nome, dir)
	logPainel(e.Caminho, "aberto", codigoTask(e, ab.Agente), 0, dir, len(folhas(t.Raiz)))
	if err := gravarJSON(arq, t); err != nil { // o painel já abriu: não é "não abriu"
		a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "erro": err.Error()})
	}
	return nil
}

// arrumar: a árvore da janela em dia com o registro e as divisões no lugar. true = o ajuste ficou pendente.
func (a *AbridorWT) arrumar(k chaveWT) bool {
	e, err := a.n.espacoID(k.ws)
	if err != nil {
		return false
	}
	arq, t, de, err := a.lerArvore(e, k.missao)
	if err != nil || t.Orq == 0 {
		return false
	}
	na := map[string]bool{}
	for _, f := range folhas(t.Raiz) {
		na[f.ID] = true
	}
	// shortcut: o olá que chega depois do prazo volta à árvore no lugar que escolher() daria, não no que o wt dividiu
	for nome, ag := range de {
		if ag.Estado == "vivo" && ag.PaiID == t.Orq && ag.Terminal == "wt" && !na[nome] {
			_, dir, alvo := escolher(t.Raiz)
			t.Raiz = inserir(t.Raiz, alvo, nome, dir)
		}
	}
	if err := gravarJSON(arq, t); err != nil {
		a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "erro": err.Error()})
	}
	fs := folhas(t.Raiz)
	orqVivo := false
	for _, x := range de {
		orqVivo = orqVivo || (x.ID == t.Orq && x.Estado == "vivo")
	}
	if len(fs) < 2 || !orqVivo { // sem o painel do orquestrador a contagem do nextInOrder muda
		return false
	}
	ids, pids := make([]string, len(fs)), make([]int, len(fs))
	for i, f := range fs {
		if ids[i], pids[i] = f.ID, de[f.ID].PID; pids[i] == 0 {
			return false // ainda sem olá: o "vivo" dele chama de novo
		}
	}
	falha := func(msg string) bool {
		a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "erro": msg})
		return false
	}
	ts, err := a.Medir(pids)
	if err != nil || len(ts) != len(fs) || slices.ContainsFunc(ts, func(x Tam) bool { return x.L <= 0 || x.C <= 0 }) {
		return falha(fmt.Sprintf("não consegui medir os painéis (%v); nada mexido", err))
	}
	tam := map[string]Tam{}
	for i, f := range fs {
		tam[f.ID] = ts[i]
	}
	ps := passos(t.Raiz, tam)
	if len(ps) == 0 {
		return false
	}
	m, err := e.reg.Missao(k.missao)
	if err != nil {
		return falha(err.Error())
	}
	switch err := a.Ajustar(janelaMissao(e.Slug, m.Num), a.janelaDaArvore(t, de), ids, ps); {
	case errors.Is(err, errPendente):
		return true
	case err != nil:
		return falha(err.Error())
	}
	a.n.evento(e.Caminho, map[string]any{"ev": "painel", "acao": "layout", "ajustes": len(ps)})
	return false
}

// ---- wt ----

// janelaMissao: a janela do wt da missão (wt -w <nome> cria ou reusa). O slug do workspace já traz o "-dev" do canal.
func janelaMissao(slug string, missao int) string {
	return fmt.Sprintf("compasso-%s-M%d", slug, missao)
}

// focoArgs: foca o painel k da aba (0 = orquestrador; "focus-pane -t" não serve: o id do wt é o de criação).
func focoArgs(jan string, k int) []string {
	a := []string{"-w", jan, "move-focus", "first"}
	for range k {
		a = append(a, ";", "move-focus", "nextInOrder")
	}
	return a
}

func psArgs(ps1 string) []string {
	return []string{"powershell.exe", "-NoLogo", "-ExecutionPolicy", "Bypass", "-File", ps1}
}

// argsWT: foca o painel k, divide ao meio e devolve o foco ao painel volta (aquele em que o dono estava).
func argsWT(k, volta int, dir, jan, projeto, titulo, ps1 string) []string {
	a := append(focoArgs(jan, k), ";", "split-pane", "-"+dir, "-s", "0.5", "-p", "worker", "-d", projeto,
		"--title", titulo, "--suppressApplicationTitle")
	a = append(append(a, psArgs(ps1)...), ";", "move-focus", "first")
	for range focoDepois(volta, k) {
		a = append(a, ";", "move-focus", "nextInOrder")
	}
	return a
}

func q(s string) string { return strings.ReplaceAll(s, "'", "''") }

func (a *AbridorWT) gravarPS1(nome string, c Comando, ab Abertura) (string, error) {
	u, err := url.Parse(ab.URL)
	if err != nil {
		return "", err
	}
	arq := filepath.Join(ab.Dir, nome)
	if err := os.MkdirAll(ab.Dir, 0o755); err != nil {
		return "", err
	}
	return arq, os.WriteFile(arq, []byte(scriptPS1(c, ab, a.n.Exe, u.Port(), arqChave(a.n.dados(a.n.Casa), a.n.Porta))), 0o644)
}

// scriptPS1: a âncora do agente. Limpa o ambiente de sessão herdado e o que cobraria por uso, manda o olá e só com o 200 abre a CLI (é no olá que
// o ajudante entra no job). Servidor fora (ou saindo, 503): "nucleo subir" e de novo; qualquer outra recusa (400, 404,
// 409, 410) sai sem abrir. O script fica em disco e não tem chave nenhuma: o olá vai com a do servidor, lida na hora, e traz a
// do agente. Os argumentos vão citados um a um; aspas duplas dentro deles o PowerShell 5 perde.
func scriptPS1(c Comando, ab Abertura, exe, porta, arqChave string) string {
	var b strings.Builder
	b.WriteString("\uFEFFGet-ChildItem env: | Where-Object { $_.Name -match '^(CLAUDE|COMPASSO)|^NO_COLOR$|" + semCobranca + "' } | " +
		"ForEach-Object { Remove-Item -LiteralPath \"env:$($_.Name)\" }\r\n")
	for _, v := range c.Env {
		nome, valor, _ := strings.Cut(v, "=")
		fmt.Fprintf(&b, "Set-Item -LiteralPath 'env:%s' -Value '%s'\r\n", q(nome), q(valor))
	}
	fmt.Fprintf(&b, "Set-Location -LiteralPath '%s'\r\n", q(c.Cwd))
	fmt.Fprintf(&b, "$arq = '%s'\r\n", q(arqChave))
	fmt.Fprintf(&b, `$ola = '{"ws":"%s","agente":%d,"pid":' + $PID + ',"vez":'
$vivo = $false
for ($i = 0; $i -lt 30 -and -not $vivo; $i++) {
  try {
    $h = @{}
    if (Test-Path -LiteralPath $arq) { $h['`+HeaderChave+`'] = [IO.File]::ReadAllText($arq) }
    $r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri '%s/interno/ola' -Headers $h -ContentType 'application/json' -Body ($ola + $i + '}') -TimeoutSec 30
    $env:`+envChave+` = ($r.Content | ConvertFrom-Json).chave
    $vivo = $true
  } catch {
    $cod = 0
    if ($_.Exception.Response) { $cod = [int]$_.Exception.Response.StatusCode }
    if ($cod -eq 401 -and $i -lt 3) { Start-Sleep -Seconds 1; continue } # o servidor acabou de subir e trocou a chave
    if ($cod -ne 0 -and $cod -ne 503) { Write-Host "compasso: olá recusado ($cod), a CLI não vai abrir. $_"; exit 1 }
    & '%s' subir -porta %s
    Start-Sleep -Seconds 1
  }
}
if (-not $vivo) { Write-Host 'compasso: o servidor não respondeu, a CLI não vai abrir.'; exit 1 }
$global:LASTEXITCODE = 1
`, q(ab.WS), ab.Agente.ID, q(ab.URL), q(exe), porta)
	b.WriteString("& '" + q(c.Exe) + "'")
	for _, x := range c.Args {
		b.WriteString(" '" + q(x) + "'")
	}
	b.WriteString("\r\nexit $LASTEXITCODE\r\n")
	return b.String()
}

func abrirWT(args []string) error { return exec.Command("wt.exe", args...).Start() }
