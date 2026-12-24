package main

// "nucleo linha <url>": a linha de status do Claude que o compasso abre. A cada resposta o Claude Code entrega nela, em
// JSON, quanto já se usou da conta: daqui esses números vão ao servidor (limites_vivos.go), e nada mais do JSON é lido. O
// --settings da sessão toma o lugar da linha da pessoa; por isso ela é rodada aqui, com a mesma entrada e a mesma saída.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	prazoVivo = time.Second           // sem linha da pessoa ninguém espera por isto
	folgaVivo = 50 * time.Millisecond // o máximo que o envio atrasa a linha da pessoa, depois de ela terminar
)

// comandoLinha: o "command" da statusLine que manda os números a rota; "" sem Git Bash, porque aí o Claude Code abriria um
// PowerShell a cada resposta. Sem ela, vale a linha da pessoa como sempre e a leitura periódica.
func (n *Nucleo) comandoLinha(rota string) string {
	if acharGitBash() == "" {
		return ""
	}
	aspas := func(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }
	return aspas(filepath.ToSlash(n.Exe)) + " linha " + aspas(n.url()+rota)
}

// porStatusLine põe no settings.json de uma abertura a linha de status que conta os limites na rota de quem abre. No projeto
// liberado, não: os números viriam do endereço dele, e não da conta.
func (n *Nucleo) porStatusLine(s map[string]any, projeto, rota string) {
	if n.arquivoManda(projeto) {
		return
	}
	if linha := n.comandoLinha(rota); linha != "" {
		s["statusLine"] = map[string]any{"type": "command", "command": linha} // só isto: o resto é o da pessoa
	}
}

// acharGitBash: o bash em que o Claude Code roda a linha de status, qualquer que seja o defaultShell (visto na 2.1.357).
func acharGitBash() string {
	if f := soExe(os.Getenv("CLAUDE_CODE_GIT_BASH_PATH")); f != "" {
		if nome := strings.ToLower(filepath.Base(f)); nome == "bash.exe" || nome == "sh.exe" {
			return f
		}
	}
	if git := noPathUso("git.exe"); git != "" { // Git\cmd, Git\bin ou Git\mingw64\bin
		for _, sobe := range []string{"..", `..\..`} {
			if f := soExe(filepath.Join(filepath.Dir(git), sobe, "bin", "bash.exe")); f != "" {
				return f
			}
		}
	}
	for _, base := range []string{"ProgramFiles", "ProgramFiles(x86)"} {
		if f := emPasta(base, "Git/bin/bash.exe"); f != "" {
			return f
		}
	}
	return emPasta("LOCALAPPDATA", "Programs/Git/bin/bash.exe")
}

// linhaDeStatus devolve o código de saída da linha da pessoa; 0, sem escrever nada, se ela não tem nenhuma.
func linhaDeStatus(endereco string, entrada io.Reader, saida, erros io.Writer) int {
	dados, err := io.ReadAll(entrada)
	ctx, cancelar := context.WithTimeout(context.Background(), prazoVivo)
	defer cancelar()
	mandou := make(chan error, 1)
	go func() { mandou <- errors.Join(err, mandarVivos(ctx, endereco, dados)) }()

	cod, folga := 0, prazoVivo
	if comando := linhaDaPessoa(); comando != "" {
		cod, folga = rodarLinha(comando, dados, saida, erros), folgaVivo
	}
	select {
	case err = <-mandou:
	case <-time.After(folga):
		err = context.DeadlineExceeded
	}
	if errors.Is(err, context.DeadlineExceeded) { // o prazo do envio pode vencer antes, com a linha da pessoa ainda rodando
		err = errors.New("o servidor não respondeu a tempo")
	}
	if err != nil { // o Claude Code só o mostra no --debug; o número vai de novo na próxima vez
		fmt.Fprintln(erros, "compasso: não mandei os limites:", err)
	}
	return cod
}

// linhaDaPessoa: o comando que valeria sem o compasso. Do projeto (só a pasta em que o Claude abriu) e depois da pessoa; a
// gerenciada vence o --settings, e aí isto nem roda. O padding, o refreshInterval e o resto o Claude Code soma sozinho.
func linhaDaPessoa() string {
	pessoa := os.Getenv("CLAUDE_CONFIG_DIR")
	if pessoa == "" {
		casa, _ := os.UserHomeDir()
		pessoa = filepath.Join(casa, ".claude")
	}
	projeto := os.Getenv("CLAUDE_PROJECT_DIR")
	if projeto == "" { // versão antiga
		projeto = "."
	}
	for _, arq := range []string{
		filepath.Join(projeto, ".claude", "settings.local.json"),
		filepath.Join(projeto, ".claude", "settings.json"),
		filepath.Join(pessoa, "settings.json"),
	} {
		var s struct {
			StatusLine struct {
				Command *string `json:"command"`
			} `json:"statusLine"`
		}
		b, _ := lerPequeno(arq)
		if json.Unmarshal(bytes.TrimPrefix(b, []byte("\ufeff")), &s) == nil && s.StatusLine.Command != nil {
			return *s.StatusLine.Command
		}
	}
	return ""
}

// rodarLinha roda o comando da pessoa como o Claude Code rodaria.
func rodarLinha(comando string, dados []byte, saida, erros io.Writer) int {
	bash := acharGitBash()
	// o Git\bin\bash.exe só prepara o ambiente e abre este; já preparado para nós, de novo ele repetiria pastas no PATH
	if f := soExe(filepath.Join(filepath.Dir(bash), `..\usr\bin\bash.exe`)); f != "" {
		bash = f
	}
	c := exec.Command(bash, "-c", comando)
	c.Stdin, c.Stdout, c.Stderr = bytes.NewReader(dados), saida, erros
	err := c.Run()
	var saiu *exec.ExitError
	if err != nil && !errors.As(err, &saiu) {
		fmt.Fprintln(erros, "compasso: não rodei a sua linha de status:", err)
		return 1
	}
	return c.ProcessState.ExitCode()
}

// mandarVivos entrega ao servidor os limites que vieram em dados, se mudaram desde a última vez que este Claude mandou: quem
// está parado redesenha a linha com o número velho, e ele não pode passar por novo.
func mandarVivos(ctx context.Context, endereco string, dados []byte) error {
	var linha struct {
		RateLimits limitesVivos `json:"rate_limits"`
	}
	if err := json.Unmarshal(dados, &linha); err != nil {
		return errors.New("não entendi o que o Claude Code mandou") // o erro do Go citaria o conteúdo
	}
	if linha.RateLimits == (limitesVivos{}) { // antes da primeira resposta, ou conta sem assinatura
		return nil
	}
	corpo, err := json.Marshal(linha.RateLimits)
	if err != nil {
		return err
	}
	guardado := filepath.Join(dirVivos(dirUsuario()), resumoDe(endereco + "|" + os.Getenv("CLAUDE_PID"))[:16]+".json")
	if antes, _ := os.ReadFile(guardado); bytes.Equal(antes, corpo) {
		return nil
	}
	u, err := url.Parse(endereco)
	if err != nil {
		return err
	}
	chave := os.Getenv(envChave)
	if chave == "" { // o avulso não tem chave de agente: vale a do servidor, como na linha de comando
		porta, _ := strconv.Atoi(u.Port())
		chave = lerChave(porta)
	}
	req, err := http.NewRequestWithContext(ctx, "POST", endereco, bytes.NewReader(corpo))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(HeaderChave, chave)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	resp.Body.Close()
	if resp.StatusCode >= 300 {
		return errors.New("o servidor recusou: " + resp.Status)
	}
	if err := os.MkdirAll(filepath.Dir(guardado), 0o755); err != nil {
		return err
	}
	return os.WriteFile(guardado, corpo, 0o644)
}
