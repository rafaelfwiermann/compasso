package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func portaLivre(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}

func ate(t *testing.T, que string, ok func() bool) {
	t.Helper()
	for fim := time.Now().Add(15 * time.Second); time.Now().Before(fim); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("não aconteceu:", que)
}

// Servidor de verdade (o binário compilado, perfil falso): depois da recarga o ajudante segue vivo e com handle.
func TestRecarga(t *testing.T) {
	casa, projeto := t.TempDir(), t.TempDir()
	exe := filepath.Join(t.TempDir(), "nucleo.exe")
	if out, err := exec.Command("go", "build", "-o", exe, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	escrever(t, filepath.Join(casa, ".compasso", "dev", "config.json"), `{"uso_ligado":false}`) // não abre as IAs da máquina
	t.Setenv("USERPROFILE", casa)                                                               // é onde o api() lê a chave do servidor
	porta := portaLivre(t)
	url := fmt.Sprintf("http://127.0.0.1:%d", porta)
	srv := exec.Command(exe, "serve", "-porta", fmt.Sprint(porta))
	if err := srv.Start(); err != nil {
		t.Fatal(err)
	}
	var pidNovo int
	t.Cleanup(func() {
		_ = srv.Process.Kill()
		_ = srv.Wait()
		if p, err := os.FindProcess(pidNovo); pidNovo != 0 && err == nil {
			_ = p.Kill()
			_, _ = p.Wait()
		}
		time.Sleep(200 * time.Millisecond) // o Windows solta os arquivos do TempDir
	})
	ate(t, "servidor no ar", func() bool { return servidorVivo(porta) })

	// o app de mentira: sem ele o terminal "app" é recusado
	if err := api(porta, "GET", "/api/config", nil, new(any)); err != nil { // daqui em diante a chave é a desta partida
		t.Fatal(err)
	}
	pedido, _ := http.NewRequest("GET", url+"/api/eventos", nil)
	pedido.Header.Set(HeaderChave, lerChave(porta))
	app, err := http.DefaultClient.Do(pedido)
	if err != nil || app.StatusCode != 200 {
		t.Fatal(app, err)
	}
	defer app.Body.Close()
	go func() { _, _ = io.Copy(io.Discard, bufio.NewReader(app.Body)) }()

	b := &bancada{t: t, projeto: projeto, proc: map[int64]*exec.Cmd{}}
	post := func(rota string, corpo, saida any) {
		t.Helper()
		if saida == nil {
			saida = new(any)
		}
		if err := api(porta, "POST", rota, corpo, saida); err != nil {
			t.Fatal(rota, err)
		}
	}
	processo := func() *exec.Cmd {
		c := exec.Command(os.Args[0], "-test.run=^TestProcHelper$")
		c.Env = append(os.Environ(), "PROC_HELPER=dormir")
		if err := c.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = c.Process.Kill(); _ = c.Wait() })
		return c
	}
	var r respostaOrq
	post("/api/orquestrador", pedidoOrq{Projeto: projeto, Terminal: "app"}, &r)
	post("/interno/ola", map[string]any{"ws": r.WS, "agente": r.Agente, "pid": processo().Process.Pid}, nil)
	chave, _ := strings.CutPrefix(r.Comando.Env[len(r.Comando.Env)-1], envChave+"=")
	orq := conectarCom(t, url, headers{projeto, r.WS, fmt.Sprint(r.Agente), chave})
	id := b.delegar(orq, "Sobreviver")
	ajudante := func() (a arvoreAgente) {
		var v arvore
		if err := api(porta, "GET", "/api/arvore?ws="+r.WS, nil, &v); err != nil {
			t.Fatal(err)
		}
		for _, m := range v.Missoes {
			for _, x := range m.Agentes {
				if x.Papel == "ajudante" {
					a = x
				}
			}
		}
		return a
	}
	aj := processo()
	post("/interno/ola", map[string]any{"ws": r.WS, "agente": ajudante().ID, "pid": aj.Process.Pid}, nil)

	var resp struct {
		PID int
		Exe string
	}
	post("/interno/recarregar", nil, &resp)
	pidNovo = resp.PID
	if err := srv.Wait(); err != nil {
		t.Fatal("o velho saiu com erro:", err)
	}
	var ms float64 = -1
	ate(t, "evento recarga", func() bool {
		arqs, _ := filepath.Glob(filepath.Join(casa, ".compasso", "dev", "eventos-*.jsonl"))
		for _, a := range arqs {
			txt, _ := os.ReadFile(a)
			for _, l := range strings.Split(string(txt), "\n") {
				var ev map[string]any
				if json.Unmarshal([]byte(l), &ev) == nil && ev["ev"] == "recarga" {
					ms, _ = ev["ms"].(float64)
				}
			}
		}
		return ms >= 0
	})
	t.Logf("recarga em %.0f ms", ms)
	// o alvo é < 1 s, mas com a máquina ocupada só subir o processo passa disso: aqui só se pega recarga travada
	if ms >= 10000 {
		t.Fatalf("recarga em %.0f ms, quero < 10000", ms)
	}
	if a := ajudante(); a.Estado != "vivo" || a.PID != aj.Process.Pid {
		t.Fatalf("depois da recarga: %+v", a)
	}
	deve(t, orq, "c-status", nil, id+" | delegada") // a mesma sessão MCP e a mesma chave, sem reconectar
	// o dono digitou nele: a queda é fim, e não uma abertura a repetir (de_novo.go)
	post("/interno/caiu", quedaNoApp{WS: r.WS, Agente: ajudante().ID, PID: aj.Process.Pid, Codigo: 1, Digitou: true}, nil)
	_ = aj.Process.Kill() // só o handle readotado avisa o fim
	ate(t, "fim visto pelo handle", func() bool { return ajudante().Motivo == "saiu" })
}

func TestRecargaSoNoDev(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Canal = "stable" })
	if cod, corpo := b.post("/interno/recarregar", nil); cod != 404 {
		t.Fatal("stable:", cod, corpo)
	}
}

// Erro de compilação: o dev.ps1 sai com 1, não troca o exe e não fala com o servidor.
func TestDevErroNaoTroca(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "bin", "nucleo.exe")
	for arq, txt := range map[string]string{"go.mod": "module x\n\ngo 1.22\n", "main.go": "package main\nfunc main() { nada() }\n", "bin/nucleo.exe": "velho"} {
		_ = os.MkdirAll(filepath.Dir(filepath.Join(dir, arq)), 0o755)
		if err := os.WriteFile(filepath.Join(dir, arq), []byte(txt), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	pedidos := make(chan struct{}, 8)
	go func() {
		for c, err := ln.Accept(); err == nil; c, err = ln.Accept() {
			pedidos <- struct{}{}
			c.Close()
		}
	}()
	out, err := exec.Command("powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "dev.ps1",
		"-Fonte", dir, "-Porta", fmt.Sprint(ln.Addr().(*net.TCPAddr).Port), "-Uma").CombinedOutput()
	if err == nil || !strings.Contains(string(out), "ERRO de compilacao") || !strings.Contains(string(out), "nada") {
		t.Fatalf("%v\n%s", err, out)
	}
	if b, _ := os.ReadFile(exe); string(b) != "velho" || len(pedidos) != 0 {
		t.Fatalf("trocou: %q, %d pedidos\n%s", b, len(pedidos), out)
	}
}
