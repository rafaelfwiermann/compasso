package main

// O job do agente: o que ele abriu acaba com ele, o servidor que ele subiu não. Processos de verdade: a âncora do
// TestAncoraHelper, que abre a "folha" pelo Git Bash ou pelo PowerShell, como a CLI faz.

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// cascas: como a CLI roda um comando. %s é o exe da folha.
var cascas = map[string]func(exe string) []string{
	"bash": func(exe string) []string {
		return []string{`C:\Program Files\Git\bin\bash.exe`, "-c", "'" + filepath.ToSlash(exe) + "' -test.run=^TestAncoraHelper$ | cat"}
	},
	"bash em segundo plano": func(exe string) []string {
		return []string{`C:\Program Files\Git\bin\bash.exe`, "-c", "'" + filepath.ToSlash(exe) + "' -test.run=^TestAncoraHelper$ & disown; exit 0"}
	},
	"powershell": func(exe string) []string {
		return []string{"powershell.exe", "-NoProfile", "-Command", "& '" + exe + "' '-test.run=^TestAncoraHelper$'"}
	},
	"powershell em segundo plano": func(exe string) []string {
		return []string{"powershell.exe", "-NoProfile", "-Command", "Start-Process -WindowStyle Hidden '" + exe + "' '-test.run=^TestAncoraHelper$'"}
	},
}

// pidEm espera o arquivo com o pid e segura o processo dele.
func pidEm(t *testing.T, arq string) syscall.Handle {
	t.Helper()
	for fim := time.Now().Add(paciencia); time.Now().Before(fim); time.Sleep(10 * time.Millisecond) {
		x, _ := os.ReadFile(arq)
		if pid, _ := strconv.Atoi(string(x)); pid != 0 {
			return segurar(t, pid)
		}
	}
	t.Fatal("não abriu: ", arq)
	return 0
}

// abrirFolha delega um ajudante cuja âncora roda a casca; devolve o código da task e a folha, já de pé.
func (b *bancada) abrirFolha(ws string, delegar func() string, casca []string) (string, syscall.Handle) {
	b.t.Helper()
	arq := filepath.Join(b.t.TempDir(), "folha")
	b.mu.Lock()
	b.env = []string{"PROC_HELPER=", "ANCORA_HELPER=casca", "ANCORA_ARQ=" + arq, "ANCORA_CASCA=" + strings.Join(casca, "\n")}
	b.mu.Unlock()
	id := delegar()
	b.ate(ws, id, "vivo")
	escrever(b.t, arq+".ja", "")
	return id, pidEm(b.t, arq)
}

func TestFecharLevaOComando(t *testing.T) {
	for nome, casca := range cascas {
		for _, reinicia := range []bool{false, true} {
			t.Run(nome+map[bool]string{true: ", servidor reiniciado"}[reinicia], func(t *testing.T) {
				t.Parallel()
				linha := casca(os.Args[0])
				if _, err := exec.LookPath(linha[0]); err != nil {
					t.Skip("falta ", linha[0])
				}
				casa, projeto := t.TempDir(), t.TempDir()
				b := novaBancada(t, casa, projeto, nil)
				b.semFila()
				r, orq := b.orq(pedidoOrq{})
				id, folha := b.abrirFolha(r.WS, func() string { return b.delegar(orq, "Rodar") }, linha)
				_, outra := b.abrirFolha(r.WS, func() string { return b.delegar(orq, "Seguir") }, linha)
				time.Sleep(300 * time.Millisecond) // quem abriu a folha em segundo plano sai
				if reinicia {
					b.parar()
					if morreu(folha, 300) {
						t.Fatal("o servidor que saiu levou o comando")
					}
					b = novaBancada(t, casa, projeto, nil)
					orq = conectar(t, b.srv.URL, projeto, strconv.FormatInt(r.Agente, 10))
				}
				deve(t, orq, "c-close", map[string]any{"id": id}, "fechando")
				if !morreu(folha, pacienciaMs) {
					t.Error("o comando sobreviveu ao c-close")
				}
				if morreu(outra, 300) {
					t.Error("levou o comando do outro agente")
				}
			})
		}
	}
}

// Sem servidor nenhum, a âncora que morre leva o que o agente deixou rodando.
func TestAncoraMortaSemServidor(t *testing.T) {
	t.Parallel()
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	id, folha := b.abrirFolha(r.WS, func() string { return b.delegar(orq, "Rodar") }, cascas["powershell em segundo plano"](os.Args[0]))
	a := b.ate(r.WS, id, "vivo")
	b.parar()
	if morreu(folha, 300) {
		t.Fatal("o servidor que saiu levou o comando")
	}
	b.matar(a.ID)
	if !morreu(folha, pacienciaMs) {
		t.Fatal("o comando sobreviveu à âncora")
	}
}

// O "nucleo subir" chamado de dentro de um agente abre um servidor que fica de pé quando ele fecha.
func TestServidorSubidoPorAgenteFica(t *testing.T) {
	t.Parallel()
	casa, exe, porta := t.TempDir(), filepath.Join(t.TempDir(), "nucleo.exe"), portaLivre(t)
	if out, err := exec.Command("go", "build", "-o", exe, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	escrever(t, filepath.Join(casa, ".compasso", "dev", "config.json"), `{"uso_ligado":false}`) // não abre as IAs da máquina
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	r, orq := b.orq(pedidoOrq{})
	subir := "USERPROFILE='" + casa + "' '" + filepath.ToSlash(exe) + "' subir -porta " + strconv.Itoa(porta)
	id, folha := b.abrirFolha(r.WS, func() string { return b.delegar(orq, "Subir") }, []string{`C:\Program Files\Git\bin\bash.exe`, "-c",
		subir + "; '" + filepath.ToSlash(os.Args[0]) + "' -test.run=^TestAncoraHelper$ | cat"})
	ate(t, "servidor no ar", func() bool { return servidorVivo(porta) })
	servidor := segurar(t, int(donoDaPorta(porta)))
	t.Cleanup(func() { _ = syscall.TerminateProcess(servidor, 1); morreu(servidor, 5000) }) // antes de apagar as pastas
	deve(t, orq, "c-close", map[string]any{"id": id}, "fechando")
	if !morreu(folha, pacienciaMs) {
		t.Error("o comando sobreviveu ao c-close")
	}
	if morreu(servidor, 1000) {
		t.Error("o c-close levou o servidor")
	}
}
