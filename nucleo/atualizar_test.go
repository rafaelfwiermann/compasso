// O atualizar.ps1 de verdade, num repositório de mentira: go, npm e node são falsos, e nada abre. Prova que ele conserta uma
// instalação incompleta e que o -Voltar nunca leva a uma. Montar, testar e abrir o app de verdade fica fora daqui.
package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

type instalacao struct {
	t                    *testing.T
	pasta, fora, usuario string
	porta                int
	resposta             string // o que o dono digita
}

func novaInstalacao(t *testing.T) *instalacao {
	t.Helper()
	i := &instalacao{t: t, pasta: filepath.Join(t.TempDir(), "Loja ação"), fora: t.TempDir(), usuario: t.TempDir(), porta: portaLivre(t)}
	b, err := os.ReadFile(filepath.Join("..", "atualizar.ps1"))
	if err != nil {
		t.Fatal(err)
	}
	script := string(b)
	// o que abre programa vira um retorno na primeira linha da função
	for funcao, linha := range map[string]string{
		`Open-Compasso`:  `return`,
		`Close-Compasso`: `return`,
		`Test-Abriu`:     `return ($env:TESTE_FALHA -ne 'abrir')`,
		`Test-Servidor`:  `return`,
		`Test-App`:       `return`,
		`Move-Peca`:      `if ($env:TESTE_FALHA -eq 'desligar') { Stop-Process -Id $PID -Force }`, // o vigia morre junto, no rodar
	} {
		alvo := regexp.MustCompile(`(?m)^function ` + funcao + `\b.*\{$`)
		if len(alvo.FindAllString(script, -1)) != 1 {
			t.Fatalf("não achei a função %s no atualizar.ps1", funcao)
		}
		script = alvo.ReplaceAllStringFunc(script, func(s string) string { return s + "\n    " + linha })
	}
	for arq, txt := range map[string]string{
		"atualizar.ps1": script, "app/package.json": "{}", "app/package-lock.json": "{}", "nucleo/versao.txt": "1",
		".gitignore": ".compasso/\nnode_modules/\ndist/\nbin/\n",
	} {
		escrever(t, filepath.Join(i.pasta, filepath.FromSlash(arq)), txt)
	}
	for arq, txt := range map[string]string{
		"node.cmd": "@echo v22.0.0\r\n",
		// o = da linha de comando separa argumentos no cmd: o exe é o quinto
		"go.cmd": "@if \"%TESTE_FALHA%\"==\"montar\" (echo quebrou de proposito& exit /b 1)\r\n" +
			"@if exist quebrada.txt (echo nao compila& exit /b 1)\r\n@echo servidor> %5\r\n",
		// exit, sem /b: num bloco dentro de outro, o cmd perde o código do exit /b
		"npm.cmd": "@echo off\r\nif \"%1\"==\"ci\" (\r\n  if \"%TESTE_FALHA%\"==\"npm\" (echo sem internet& exit 1)\r\n" +
			"  if \"%TESTE_FALHA%\"==\"rede\" (echo npm error Exit handler never called!& exit 1)\r\n" +
			"  mkdir node_modules\\electron\\dist node_modules\\lib\r\n  echo e> node_modules\\electron\\dist\\electron.exe\r\n" +
			"  echo a> node_modules\\lib\\a.js\r\n  echo b> node_modules\\lib\\b.js\r\n)\r\n" +
			"if \"%2\"==\"compilar\" (\r\n  mkdir dist\\main dist\\renderer\r\n  echo m> dist\\main\\index.js\r\n  echo r> dist\\renderer\\index.html\r\n)\r\nexit /b 0\r\n",
	} {
		escrever(t, filepath.Join(i.fora, "bin", arq), txt)
	}
	origem := filepath.Join(i.fora, "origem.git")
	gitEm(t, i.fora, "init", "-q", "--bare", "-b", "main", origem)
	gitEm(t, i.pasta, "init", "-q", "-b", "main")
	gitEm(t, i.pasta, "remote", "add", "origin", origem)
	i.publicar("1")
	return i
}

// publicar: um commit no GitHub de mentira, que esta pasta já tem.
func (i *instalacao) publicar(versao string) {
	i.t.Helper()
	escrever(i.t, filepath.Join(i.pasta, "nucleo", "versao.txt"), versao)
	gitEm(i.t, i.pasta, "add", "-A")
	gitEm(i.t, i.pasta, "commit", "-qm", versao)
	gitEm(i.t, i.pasta, "push", "-q", "origin", "main")
}

// rodar o atualizador; falha é o passo que quebra de propósito (npm, rede, montar, abrir ou desligar). O vigia dele morre com o job.
func (i *instalacao) rodar(falha string, args ...string) (saida string, ok bool) {
	i.t.Helper()
	job, err := NovoJob()
	if err != nil {
		i.t.Fatal(err)
	}
	defer job.Fechar()
	c := exec.Command("powershell.exe", append([]string{"-NoProfile", "-ExecutionPolicy", "Bypass", "-File", filepath.Join(i.pasta, "atualizar.ps1"),
		"-Usuario", i.usuario, "-Porta", fmt.Sprint(i.porta)}, args...)...)
	c.Env = append(os.Environ(), "PATH="+filepath.Join(i.fora, "bin")+";"+os.Getenv("PATH"), "TESTE_FALHA="+falha)
	var texto strings.Builder
	c.Stdin, c.Stdout, c.Stderr = strings.NewReader(i.resposta), &texto, &texto
	if err := c.Start(); err != nil {
		i.t.Fatal(err)
	}
	if err := job.Por(c.Process.Pid); err != nil {
		i.t.Error(err)
	}
	err = c.Wait()
	return texto.String(), err == nil
}

func (i *instalacao) caminho(rel string) string {
	return filepath.Join(i.pasta, filepath.FromSlash(rel))
}

func (i *instalacao) apagar(rel string) {
	i.t.Helper()
	if err := os.RemoveAll(i.caminho(rel)); err != nil {
		i.t.Fatal(err)
	}
}

func (i *instalacao) copias() []string {
	achadas, _ := filepath.Glob(i.caminho(".compasso/*copia-*"))
	return achadas
}

func (i *instalacao) versao() string {
	b, _ := os.ReadFile(i.caminho("nucleo/versao.txt"))
	return string(b)
}

func (i *instalacao) faltando() (falta []string) {
	for _, f := range []string{"nucleo/bin/nucleo.exe", "app/dist/main/index.js", "app/dist/renderer/index.html",
		"app/node_modules/electron/dist/electron.exe", "app/node_modules/lib/a.js", "app/node_modules/lib/b.js"} {
		if _, err := os.Stat(i.caminho(f)); err != nil {
			falta = append(falta, f)
		}
	}
	return falta
}

// espera confere o fim de uma rodada: o código de saída, o texto e se a instalação ficou inteira.
func (i *instalacao) espera(texto string, ok, inteira bool, falha string, args ...string) {
	i.t.Helper()
	saida, deu := i.rodar(falha, args...)
	if deu != ok || !strings.Contains(saida, texto) || (len(i.faltando()) == 0) != inteira {
		i.t.Fatalf("queria ok=%v, inteira=%v e %q; veio ok=%v, faltando %v:\n%s", ok, inteira, texto, deu, i.faltando(), saida)
	}
}

func TestAtualizadorConserta(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	i.espera("Pronto", true, true, "") // do zero
	i.espera("Voce ja esta na versao mais nova", true, true, "")
	// a sobra de uma queda na faxina sai junto
	escrever(t, i.caminho(".compasso/parcial-copia-20260101-000000/versao.json"), `{"incompleta":  true}`)
	// só o dist faltando não pede as bibliotecas de novo
	i.apagar("app/dist")
	i.espera("consertado", true, true, "npm")
	if c := i.copias(); len(c) != 0 {
		t.Fatalf("instalação incompleta virou cópia: %v", c)
	}
}

func TestAtualizadorConsertaPecas(t *testing.T) {
	t.Parallel()
	for _, pecas := range [][]string{{"app/node_modules", "app/dist/renderer/index.html"}, {"app/node_modules/lib/b.js", "nucleo/bin/nucleo.exe"}} {
		t.Run(filepath.Base(pecas[0]), func(t *testing.T) {
			t.Parallel()
			i := novaInstalacao(t)
			i.espera("Pronto", true, true, "")
			for _, peca := range pecas {
				i.apagar(peca)
				i.espera("consertado", true, true, "")
			}
		})
	}
}

func TestAtualizadorConsertoFalha(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	i.espera("Pronto", true, true, "")
	i.apagar("app/dist")
	i.espera("continua incompleta", false, false, "montar")
	// falhou depois da troca: a peça que não existia sai de novo
	i.espera("Voltou", false, false, "abrir")
	if f := i.faltando(); len(f) != 2 {
		t.Fatalf("devia faltar só o dist: %v", f)
	}
	// sem o GitHub, conserta com o que há
	if err := os.Rename(filepath.Join(i.fora, "origem.git"), filepath.Join(i.fora, "sumiu.git")); err != nil {
		t.Fatal(err)
	}
	i.espera("Nao consegui falar com o GitHub", true, true, "")
	// alteração do dono: recusa, como sempre
	i.apagar("app/dist")
	escrever(t, i.caminho("nucleo/versao.txt"), "do dono")
	i.espera("ha arquivos do compasso alterados aqui", false, false, "")
	if i.versao() != "do dono" {
		t.Fatal("passou por cima da mudança do dono")
	}
}

func TestAtualizadorVoltarDepoisDoConserto(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	i.espera("Pronto", true, true, "")
	i.publicar("2")
	gitEm(t, i.pasta, "reset", "-q", "--hard", "HEAD~1")
	i.espera("atualizado e aberto", true, true, "")
	i.apagar("app/node_modules/lib/b.js")
	i.espera("Nao da para voltar", false, false, "", "-Voltar") // a cópia usa as bibliotecas que estão em uso
	if i.versao() != "2" {
		t.Fatal("mexeu no código sem voltar")
	}
	i.espera("consertado", true, true, "")
	if c := i.copias(); len(c) != 1 {
		t.Fatalf("queria só a cópia boa: %v", c)
	}
	i.espera("Versao anterior reposta", true, true, "", "-Voltar")
	if i.versao() != "1" {
		t.Fatal("ficou na versão", i.versao())
	}

	// incompleta e com versão nova: a nova entra direto, e a de antes não vira cópia
	i.apagar("app/dist")
	i.espera("nao virou copia", true, true, "")
	if c := i.copias(); i.versao() != "2" || len(c) != 1 {
		t.Fatalf("versão %s, cópias %v", i.versao(), c)
	}
}

// Incompleta, e a versão nova não monta: a de hoje volta inteira, em vez de esperar um conserto que não chega.
func TestAtualizadorVersaoNovaNaoEntra(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	i.espera("Pronto", true, true, "")
	escrever(t, i.caminho("nucleo/quebrada.txt"), "x")
	i.publicar("2")
	gitEm(t, i.pasta, "reset", "-q", "--hard", "HEAD~1")
	i.apagar("app/dist")
	i.espera("Vou consertar a de hoje", true, true, "")
	if i.versao() != "1" {
		t.Fatal("ficou na versão", i.versao())
	}
}

// O login e as conversas das contas não entram na cópia: ela sobreviveria a quem tira a conta. E voltar não mexe nas de agora.
func TestAtualizadorNaoGuardaAsContas(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	i.espera("Pronto", true, true, "")
	const login = "LOGIN-DA-CONTA"
	contas := filepath.Join(i.usuario, "contas")
	escrever(t, filepath.Join(contas, "claude-2-7f3a", ".credentials.json"), login)
	escrever(t, filepath.Join(contas, "claude-2-7f3a", "projects", "p", "c.jsonl"), login)
	escrever(t, filepath.Join(i.usuario, "config.json"), "{}")
	i.usuario += `\` // como o dono pode escrever
	i.publicar("2")
	gitEm(t, i.pasta, "reset", "-q", "--hard", "HEAD~1")
	i.espera("atualizado e aberto", true, true, "")
	c := i.copias()
	if len(c) != 1 || !existe(filepath.Join(c[0], "usuario", "config.json")) {
		t.Fatalf("a cópia perdeu o resto: %v", c)
	}
	if err := os.RemoveAll(filepath.Join(contas, "claude-2-7f3a")); err != nil {
		t.Fatal(err)
	}
	for arq, texto := range fotografar(t, i.caminho(".compasso")) {
		if strings.Contains(texto, login) {
			t.Error("a conta saiu, e o login dela ficou em", arq)
		}
	}

	escrever(t, filepath.Join(contas, "codex-2-7f3a", "auth.json"), "de agora")
	antes := fotografar(t, contas)
	i.espera("Versao anterior reposta", true, true, "", "-Voltar")
	if depois := fotografar(t, contas); i.versao() != "1" || fmt.Sprint(depois) != fmt.Sprint(antes) {
		t.Fatalf("voltar mexeu nas contas: %v", depois)
	}
}

// A internet que cai no meio do npm: ele morre sem falar dela, e a frase fala.
func TestAtualizadorInternetCaiNoNpm(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	i.espera("parece que a internet caiu", false, false, "rede")
}

// O PC desliga no meio da troca, e a versão de antes é anterior à lista dos arquivos. A rodada seguinte desfaz e atualiza: a de
// antes está inteira, então vira cópia, e a volta existe.
func TestAtualizadorVoltaDepoisDeDesligar(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	script := i.caminho("atualizar.ps1")
	novo := lerArq(t, script)
	escrever(t, script, strings.NewReplacer(".compasso-arquivos", ".outro-nome", "'lista-' + ", "").Replace(novo))
	i.publicar("velha")
	i.espera("Pronto", true, true, "")
	escrever(t, script, novo)
	i.publicar("2")
	gitEm(t, i.pasta, "reset", "-q", "--hard", "HEAD~1")
	if saida, ok := i.rodar("desligar"); ok || i.versao() != "2" || !existe(i.caminho(".compasso/atualizando.json")) {
		t.Fatalf("devia parar no meio da troca, na versão 2; está na %s:\n%s", i.versao(), saida)
	}
	i.espera("atualizado e aberto", true, true, "")
	if c := i.copias(); i.versao() != "2" || len(c) != 1 {
		t.Fatalf("versão %s, cópias %v", i.versao(), c)
	}
	i.espera("Versao anterior reposta", true, true, "", "-Voltar")
	if i.versao() != "velha" {
		t.Fatal("ficou na versão", i.versao())
	}
}

// O servidor novo muda o banco de todos os projetos da lista. A volta traz cada um da cópia que ele guardou, e diz quais não dá.
func TestAtualizadorVoltaOsOutrosProjetos(t *testing.T) {
	t.Parallel()
	i := novaInstalacao(t)
	i.espera("Pronto", true, true, "")
	const velho = 3
	projetos := t.TempDir()
	loja, sumida, semCopia, depois := filepath.Join(projetos, "Loja d'água é"), filepath.Join(projetos, "Sumida"), filepath.Join(projetos, "Sem cópia"), filepath.Join(projetos, "Depois")
	banco := func(pasta string) string { return filepath.Join(pasta, ".compasso", "dev", "compasso.db") }
	abrir := func(pasta string, formato int, missao string) {
		t.Helper()
		db, err := regAbrir(banco(pasta), regMigracoesProjeto()[:formato])
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		g := regOk(abrirRegistroGlobal(filepath.Join(i.usuario, "compasso.db")))(t)
		defer g.Fechar()
		regOk(g.AbrirWorkspace(pasta, &Registro{db}))(t)
		if _, err := db.Exec("INSERT INTO missao (num, nome, objetivo, estado, criada_em) SELECT count(*) + 1, ?, '', 'ativa', '' FROM missao", missao); err != nil {
			t.Fatal(err)
		}
	}
	// o formato do banco e as missões dele, lidos sem mudar nada
	ver := func(arq string) string {
		t.Helper()
		r, fechar, err := lerRegistro(arq)
		if err != nil {
			t.Fatal(err)
		}
		defer fechar()
		var s string
		if err := r.db.QueryRow("SELECT (SELECT user_version FROM pragma_user_version) || ' ' || group_concat(nome) FROM missao").Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	confere := func(quando string, quero map[string]string) {
		t.Helper()
		for pasta, q := range quero {
			if veio := ver(banco(pasta)); veio != q {
				t.Errorf("%s, %s: veio %q, queria %q", quando, filepath.Base(pasta), veio, q)
			}
		}
	}
	for _, p := range []string{i.pasta, loja, sumida, semCopia} {
		abrir(p, velho, "antes")
	}
	i.publicar("2")
	gitEm(t, i.pasta, "reset", "-q", "--hard", "HEAD~1")
	i.espera("atualizado e aberto", true, true, "")

	novo := len(regMigracoesProjeto())
	for _, p := range []string{i.pasta, loja, sumida, semCopia, depois} {
		abrir(p, novo, "nova")
	}
	if err := os.RemoveAll(sumida); err != nil {
		t.Fatal(err)
	}
	guardadas, _ := filepath.Glob(filepath.Join(semCopia, ".compasso", "dev", "compasso-v*.db"))
	if len(guardadas) != 1 {
		t.Fatal("queria uma cópia do servidor:", guardadas)
	}
	// uma de antes da atualização não serve: perderia mais do que o dono aceitou
	if err := os.Rename(guardadas[0], filepath.Join(filepath.Dir(guardadas[0]), "compasso-v3-20260101-000000.000-1.db")); err != nil {
		t.Fatal(err)
	}

	agora, foi := fmt.Sprintf("%d antes,nova", novo), fmt.Sprintf("%d antes", velho)
	i.espera("Nao voltei", false, true, "", "-Voltar") // sem o sim
	confere("sem o sim", map[string]string{i.pasta: agora, loja: agora, semCopia: agora, depois: fmt.Sprintf("%d nova", novo)})

	i.resposta = "s\n"
	saida, ok := i.rodar("", "-Voltar")
	if !ok || i.versao() != "1" {
		t.Fatalf("não voltou, está na versão %s:\n%s", i.versao(), saida)
	}
	for _, frase := range []string{"Loja d'água é (" + loja + "). Missoes criadas depois disso, que deixam de aparecer: 1. Tasks: 0.",
		"Sumida (" + sumida + "): a pasta nao responde", "Sem cópia (" + semCopia + "): nao ha copia", "Depois (" + depois + "): foi criado depois"} {
		if !strings.Contains(saida, frase) {
			t.Errorf("faltou %q em:\n%s", frase, saida)
		}
	}
	confere("depois da volta", map[string]string{i.pasta: foi, loja: foi, semCopia: agora, depois: fmt.Sprintf("%d nova", novo)})
	guardado, _ := filepath.Glob(filepath.Join(loja, ".compasso", "dev", "banco-guardado-*", "compasso.db"))
	if len(guardado) != 1 || ver(guardado[0]) != agora {
		t.Fatal("o banco de agora da loja não ficou guardado:", guardado)
	}
	abrir(loja, velho, "de volta") // o servidor de antes abre
	confere("na versão de antes", map[string]string{loja: foi + ",de volta"})
}
