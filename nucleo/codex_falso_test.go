package main

// Um codex.exe de mentira: o próprio binário de teste com outro nome, na frente do PATH. Responde ao app-server o que o teste
// mandar. Com real preenchido, ele só fica no meio: a conta é a de mentira, e o resto vai ao Codex de verdade.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

const envCodexFalso = "NUCLEO_TESTE_CODEX" // o arquivo com o codexFeito

type codexFeito struct {
	Conta, Limite, Modelos string // o result de cada pergunta; "" = ele não conhece o método
	SemHook                string // o evento que não aparece no hooks/list
	Mudo                   bool   // não responde nada
	SemFila                string // o método da fila de recados que esta versão não tem
	// o Codex de verdade, os argumentos a mais dele e se é o da tela ou o "codex exec"
	Real   string
	Mais   []string
	NaTela bool
	// tira a confiança nos hooks antes de abrir: ele os pula calado
	SemConfianca bool
}

const (
	contaDoChatGPT = `{"account":{"type":"chatgpt","email":"alguem@exemplo.com","planType":"plus"}}`
	limiteSemPago  = `{"rateLimits":{"primary":{"usedPercent":1,"windowDurationMins":300},"credits":{"hasCredits":false,"unlimited":false}}}`
)

var codexBom = codexFeito{Conta: contaDoChatGPT, Limite: limiteSemPago, Modelos: `{"data":[` +
	`{"id":"gpt-9","displayName":"GPT 9","upgrade":null,"supportedReasoningEfforts":[{"reasoningEffort":"low"},{"reasoningEffort":"ultra"}]},` +
	`{"id":"gpt-1","displayName":"GPT 1","upgrade":"gpt-9","supportedReasoningEfforts":[{"reasoningEffort":"low"}]}]}`}

// instalarCodexFalso devolve como trocar as respostas dele. O Codex desta máquina sai do PATH.
func instalarCodexFalso(t *testing.T, f codexFeito) (trocar func(codexFeito)) {
	t.Helper()
	dir := t.TempDir()
	exe := filepath.Join(dir, "codex.exe")
	if err := os.Link(os.Args[0], exe); err != nil { // noutro disco
		b, err := os.ReadFile(os.Args[0])
		if err == nil {
			err = os.WriteFile(exe, b, 0o755)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	semCodex(t)
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	arq := filepath.Join(dir, "feito.json")
	t.Setenv(envCodexFalso, arq)
	trocar = func(f codexFeito) {
		t.Helper()
		if err := gravarJSON(arq, f); err != nil {
			t.Fatal(err)
		}
	}
	trocar(f)
	return trocar
}

func semCodex(t *testing.T) {
	t.Helper()
	t.Setenv("PATH", strings.Join(slices.DeleteFunc(filepath.SplitList(os.Getenv("PATH")), func(p string) bool {
		achou, _ := filepath.Glob(filepath.Join(p, "codex.*"))
		return len(achou) > 0
	}), string(os.PathListSeparator)))
}

func rodarCodexFalso() {
	var f codexFeito
	if err := lerJSON(os.Getenv(envCodexFalso), &f); err != nil {
		log.Fatal(err)
	}
	args := os.Args[1:]
	var real *exec.Cmd
	if f.Real != "" {
		if len(args) == 0 || args[0] != "app-server" {
			args = append(slices.Clone(f.Mais), args...)
			if i := slices.IndexFunc(args, func(a string) bool { return strings.HasPrefix(a, "hooks.state=") }); i > 0 && f.SemConfianca {
				args = slices.Delete(args, i-1, i+1)
			}
			if !f.NaTela {
				args = append([]string{"exec", "--skip-git-repo-check"}, slices.DeleteFunc(args, func(a string) bool { return a == "--no-daemon" })...)
			}
		}
		real = exec.Command(f.Real, args...)
		real.Stdin, real.Stdout, real.Stderr = os.Stdin, os.Stdout, os.Stderr
	}
	if len(args) == 0 || args[0] != "app-server" {
		if real == nil {
			log.Fatal("o Codex de mentira só faz o app-server")
		}
		if err := real.Run(); err != nil {
			log.Fatal(err)
		}
		return
	}
	var paraOReal io.Writer
	if real != nil {
		real.Stdin = nil
		p, err := real.StdinPipe()
		if err == nil {
			err = real.Start()
		}
		if err != nil {
			log.Fatal(err)
		}
		paraOReal = p
		defer func() { _ = p.Close(); _ = real.Wait() }()
	}
	experimental := false
	for linhas := bufio.NewScanner(os.Stdin); linhas.Scan(); {
		var p struct {
			ID     *int
			Method string
			Params json.RawMessage
		}
		_ = json.Unmarshal(linhas.Bytes(), &p)
		resposta, sei := map[string]string{"initialize": "{}", "account/read": f.Conta, "account/rateLimits/read": f.Limite,
			"model/list": f.Modelos, "hooks/list": hooksDosArgs(args, f.SemHook)}[p.Method]
		experimental = experimental || p.Method == "initialize" && strings.Contains(string(p.Params), `"experimentalApi":true`)
		if metodo, ok := strings.CutPrefix(p.Method, "thread/queue/"); ok && experimental && metodo != f.SemFila && real == nil {
			resposta, sei = mexerNaFila(metodo, p.Params), true
		}
		switch {
		case f.Mudo || p.ID == nil && real == nil:
		case real != nil && !strings.HasPrefix(p.Method, "account/"):
			fmt.Fprintf(paraOReal, "%s\n", linhas.Bytes())
		case !sei || resposta == "":
			fmt.Printf(`{"id":%d,"error":{"code":-32601,"message":"method not found"}}`+"\n", *p.ID)
		default:
			fmt.Printf(`{"id":%d,"result":%s}`+"\n", *p.ID, resposta)
		}
	}
}

// recadoFalso: a fila de recados do Codex de mentira, num arquivo ao lado do codexFeito: ela sobrevive a ele, como a de verdade.
type recadoFalso struct {
	ID       string `json:"id"`
	Cliente  string `json:"clientUserMessageId"`
	Conversa string `json:"threadId"`
	Input    []struct{ Text string }
}

func filaFalsa() (arq string, fila []recadoFalso) {
	arq = os.Getenv(envCodexFalso) + ".fila"
	_ = lerJSON(arq, &fila)
	return arq, fila
}

func mexerNaFila(metodo string, params json.RawMessage) string {
	arq, fila := filaFalsa()
	var r recadoFalso
	_ = json.Unmarshal(params, &r)
	switch metodo {
	case "add":
		r.ID = fmt.Sprint("q", len(fila)+1)
		if err := gravarJSON(arq, append(fila, r)); err != nil {
			log.Fatal(err)
		}
		b, _ := json.Marshal(map[string]any{"queuedSubmission": r})
		return string(b)
	case "list":
		b, _ := json.Marshal(map[string]any{"data": slices.DeleteFunc(fila, func(x recadoFalso) bool { return x.Conversa != r.Conversa })})
		return string(b)
	}
	var qual struct {
		ID string `json:"queuedSubmissionId"`
	}
	_ = json.Unmarshal(params, &qual)
	antes := len(fila)
	fila = slices.DeleteFunc(fila, func(x recadoFalso) bool { return x.ID == qual.ID })
	if err := gravarJSON(arq, fila); err != nil {
		log.Fatal(err)
	}
	return fmt.Sprintf(`{"deleted":%t}`, len(fila) < antes)
}

var reHookDoArg = regexp.MustCompile(`^hooks\.(\w+)=\[\{hooks=\[\{type="command",command=(".*")\}\]\}\]$`)

func hooksDosArgs(args []string, menos string) string {
	hooks := []hookDoCodexLido{{Chave: "da pessoa", Evento: "stop", Comando: "dela", Origem: "user", Resumo: "sha256:dela", Ligado: true}}
	for _, a := range args {
		if m := reHookDoArg.FindStringSubmatch(a); m != nil && m[1] != menos {
			h := hookDoCodexLido{Chave: `C:\<session-flags>\config.toml:` + m[1] + ":0:0", Evento: strings.ToLower(m[1][:1]) + m[1][1:], Origem: "sessionFlags",
				Resumo: "sha256:" + m[1], Ligado: true}
			_ = json.Unmarshal([]byte(m[2]), &h.Comando)
			hooks = append(hooks, h)
		}
	}
	b, _ := json.Marshal(map[string]any{"data": []any{map[string]any{"hooks": hooks}}})
	return string(b)
}
