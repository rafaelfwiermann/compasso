package main

// Log de eventos do núcleo: <projeto>\.compasso\eventos-AAAA-MM.jsonl (mês em UTC), um JSON por linha, nunca apagado.
// Falha ao gravar nunca derruba quem chamou: o erro do log é ignorado.

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// travasLog: pasta do projeto -> *sync.Mutex. Uma por projeto: a pasta de rede que não responde não segura o log dos outros.
var travasLog sync.Map

var agoraLog = time.Now // o teste troca para gravar em outro mês

func dirEventos(projeto string) string { return filepath.Join(projeto, ".compasso") }

var canalLog string // "dev" separa os eventos, como o banco do dev; o main.go é quem põe

func dirLog(projeto string) string {
	if canalLog == "dev" {
		return filepath.Join(dirEventos(projeto), "dev")
	}
	return dirEventos(projeto)
}

func arqLog(projeto string, mes time.Time) string {
	return filepath.Join(dirLog(projeto), "eventos-"+mes.UTC().Format("2006-01")+".jsonl")
}

// gravarLog acrescenta o evento (map com "ev" e demais campos; "ts" é posto aqui) numa única Write em O_APPEND.
func gravarLog(projeto string, ev map[string]any) {
	b, err := json.Marshal(ev)
	if err != nil {
		return
	}
	agora := agoraLog().UTC()
	ts, _ := json.Marshal(agora.Format("2006-01-02T15:04:05.000Z"))
	linha := append([]byte(`{"ts":`+string(ts)), ',')
	if len(b) > 2 {
		linha = append(linha, b[1:]...)
	} else {
		linha = append(linha[:len(linha)-1], '}')
	}
	linha = append(linha, '\n')

	trava, _ := travasLog.LoadOrStore(projeto, &sync.Mutex{})
	trava.(*sync.Mutex).Lock()
	defer trava.(*sync.Mutex).Unlock()
	if _, err := os.Stat(projeto); err != nil {
		return // a pasta mudou de nome ou de lugar: criá-la de novo faria dela um projeto vazio
	}
	caminho := arqLog(projeto, agora)
	if err := os.MkdirAll(filepath.Dir(caminho), 0o755); err != nil {
		return
	}
	// o .compasso não vai para o git; O_EXCL não sobrescreve um .gitignore que já exista
	if g, err := os.OpenFile(filepath.Join(dirLog(projeto), ".gitignore"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644); err == nil {
		_, _ = g.WriteString("*\n")
		_ = g.Close()
	}
	f, err := os.OpenFile(caminho, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.Write(linha)
}

// logPainel: evento "painel". Também serve ao vigiar (painel.go) para registrar worker morto:
// logPainel(projeto, "fechado", id, pid, "", len(folhas(raiz))).
func logPainel(projeto, acao, task string, pid int, dir string, paineis int) {
	ev := map[string]any{"ev": "painel", "acao": acao, "task": task, "pid": pid, "paineis": paineis}
	if dir != "" {
		ev["dir"] = dir
	}
	gravarLog(projeto, ev)
}

// argsParaLog: os argumentos da ferramenta sem o "id" (vai em "task" do evento); texto longo, lista e objeto viram só o tamanho
// (<campo>_len), e o endereço de uma página também: pode levar um token.
func argsParaLog(a any) (args map[string]any, id string) {
	b, err := json.Marshal(a)
	if err != nil {
		return nil, ""
	}
	var m map[string]any
	if json.Unmarshal(b, &m) != nil {
		return nil, ""
	}
	id, _ = m["id"].(string)
	delete(m, "id")
	for k, v := range m {
		if s, ok := v.(string); ok && (len(s) > 200 || k == "task" || k == "resumo" || k == "detalhes" || k == "recado" || k == "url") {
			delete(m, k)
			m[k+"_len"] = len(s)
		} else if l, ok := v.([]any); ok {
			delete(m, k)
			m[k+"_len"] = len(l)
		} else if o, ok := v.(map[string]any); ok {
			delete(m, k)
			m[k+"_len"] = len(o)
		}
	}
	return m, id
}

// arqsLog: os arquivos de eventos, do mais antigo ao mais novo. O legado vem primeiro: o eventos-legado.jsonl
// e, enquanto o projeto não foi migrado, o log.1.jsonl e o log.jsonl do .nucleo (a migração os move).
func arqsLog(projeto string) ([]string, error) {
	var arqs []string
	if canalLog != "dev" { // o legado é do stable
		arqs = []string{
			filepath.Join(dirEventos(projeto), "eventos-legado.jsonl"),
			filepath.Join(dirNucleo(projeto), "log.1.jsonl"),
			filepath.Join(dirNucleo(projeto), "log.jsonl"),
		}
	}
	ents, err := os.ReadDir(dirLog(projeto)) // já em ordem de nome, que é a ordem dos meses
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	for _, e := range ents {
		mes, ok := strings.CutPrefix(e.Name(), "eventos-")
		mes, ok2 := strings.CutSuffix(mes, ".jsonl")
		if _, err := time.Parse("2006-01", mes); ok && ok2 && err == nil {
			arqs = append(arqs, filepath.Join(dirLog(projeto), e.Name()))
		}
	}
	return arqs, nil
}

// lerLog devolve as últimas n linhas (legado e meses, em ordem) que passam no filtro: task ("" = todas) e soErros (ok:false ou erro não vazio).
func lerLog(projeto, task string, soErros bool, n int) ([]string, error) {
	var out []string
	arqs, err := arqsLog(projeto)
	if err != nil {
		return nil, err
	}
	for _, arq := range arqs {
		f, err := os.Open(arq)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return nil, err
		}
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 0, 64*1024), 4<<20)
		for sc.Scan() {
			var ev map[string]any
			if json.Unmarshal(sc.Bytes(), &ev) != nil {
				continue
			}
			if t, _ := ev["task"].(string); task != "" && t != task {
				continue
			}
			if e, _ := ev["erro"].(string); soErros && ev["ok"] != false && e == "" {
				continue
			}
			out = append(out, sc.Text())
		}
		f.Close()
	}
	if n > 0 && len(out) > n {
		out = out[len(out)-n:]
	}
	return out, nil
}
