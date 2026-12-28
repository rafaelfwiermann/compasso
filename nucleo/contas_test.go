package main

import (
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// envAmbiente: a pasta onde o claude de mentira (TestMain) anota o ambiente com que foi aberto.
const envAmbiente = "NUCLEO_TESTE_AMBIENTE"

func anotarAmbiente(pasta string) {
	_ = os.WriteFile(filepath.Join(pasta, strconv.Itoa(os.Getpid())), []byte(strings.Join(os.Environ(), "\n")), 0o600)
}

func TestPastaEAmbienteDaConta(t *testing.T) {
	n := NovoNucleo()
	n.Casa, n.Canal = `C:\Usuários\João da Silva`, "dev"
	contas := filepath.Join(n.Casa, ".compasso", "dev", "contas")
	doClaude, doCodex, doAgy := filepath.Join(n.Casa, ".claude"), filepath.Join(n.Casa, ".codex"), filepath.Join(n.Casa, ".gemini", "antigravity-cli")
	for _, c := range []struct{ ia, id, codexHome, pasta, env string }{
		{usoClaude, "", "", doClaude, ""},
		{usoClaude, "", `D:\cx`, doClaude, ""},
		{usoCodex, "", "", doCodex, ""},
		{usoCodex, "", `D:\cx`, `D:\cx`, ""},
		{usoAntigravity, "", "", doAgy, ""},
		{usoClaude, "claude-2-7f3a", "", filepath.Join(contas, "claude-2-7f3a"), "CLAUDE_CONFIG_DIR=" + filepath.Join(contas, "claude-2-7f3a")},
		{usoCodex, "codex-2-7f3a", `D:\cx`, filepath.Join(contas, "codex-2-7f3a"), "CODEX_HOME=" + filepath.Join(contas, "codex-2-7f3a")},
	} {
		t.Setenv("CLAUDE_CONFIG_DIR", `D:\outra`)
		t.Setenv("CODEX_HOME", c.codexHome)
		if pasta, env := n.pastaDaConta(c.ia, c.id), strings.Join(n.envDaConta(c.ia, c.id), "|"); pasta != c.pasta || env != c.env {
			t.Errorf("%s %q com CODEX_HOME %q: %q %q", c.ia, c.id, c.codexHome, pasta, env)
		}
	}
}

// O Windows não separa maiúsculas: a variável criada com outra grafia não pode vencer a da conta no programa que o servidor abre.
func TestProgramaDoServidorAbreNaConta(t *testing.T) {
	c := novaCenaContas(t)
	notas := t.TempDir()
	env := append(slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(strings.ToUpper(v), "CODEX_HOME=") }), `Codex_Home=D:\outra`, envAmbiente+"="+notas)
	quer := c.n.envDaConta(usoCodex, "codex-2-7f3a")
	_, err := conversar(t.Context(), os.Args[0], []string{"abrir"}, append(envLeitura(env), quer...), notas, soLer(func(saida io.Reader) (dadosUso, error) {
		_, err := io.Copy(io.Discard, saida)
		return dadosUso{}, err
	}))
	veio := slices.DeleteFunc(strings.Split(lerArq(t, filepath.Join(notas, regOk(os.ReadDir(notas))(t)[0].Name())), "\n"), func(v string) bool {
		return !strings.HasPrefix(strings.ToUpper(v), "CODEX_HOME=")
	})
	if err != nil || !slices.Equal(veio, quer) {
		t.Fatal(veio, err)
	}
}

// Os terminais abrem sem CLAUDE_CONFIG_DIR (ptys.ts e scriptPS1): com ela no Windows, o servidor lê a pasta deles, e não a dela.
func TestServidorLeAPastaDosTerminais(t *testing.T) {
	casa, outra, projeto := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", outra)
	agente := func(pasta, nome string) string {
		arq := filepath.Join(pasta, "agents", nome+".md")
		escrever(t, arq, "---\nname: "+nome+"\ndescription: prova\n---\nx\n")
		return arq
	}
	daCasa := agente(filepath.Join(casa, ".claude"), "da-casa")
	agente(outra, "de-fora")
	porJSON(t, filepath.Join(casa, ".claude.json"), mcpsJSON("t-da-casa"))
	porJSON(t, filepath.Join(outra, ".claude.json"), mcpsJSON("t-de-fora"))
	escrever(t, filepath.Join(casa, ".claude", "settings.json"), `{"enabledPlugins":{"ai-memory@ai-memory":true}}`)
	b := novaBancada(t, casa, projeto, nil)
	soODaCasa := func(t *testing.T, achados []mcpAchado) {
		t.Helper()
		if s := meusMCPs(achados); !slices.Equal(s, []string{"t-da-casa pessoa false"}) {
			t.Errorf("%q", s)
		}
	}

	t.Run("agentes", func(t *testing.T) {
		if a, err := b.n.agenteDasPastas("", projeto, "da-casa"); err != nil || a.arquivo != daCasa {
			t.Error(a.arquivo, err)
		}
		if a, err := b.n.agenteDasPastas("", projeto, "de-fora"); err == nil {
			t.Error("achou", a.arquivo)
		}
	})
	t.Run("mcps", func(t *testing.T) { soODaCasa(t, regOk(b.n.mcpsDaPasta("", projeto, projeto))(t)) })
	t.Run("memória", func(t *testing.T) {
		if s, fora := b.n.novaMemoria().doDono("", projeto); !fora || s.Modo != "do_dono" {
			t.Error(s, fora)
		}
	})
	t.Run("lista de skills e MCPs", func(t *testing.T) {
		escrever(t, filepath.Join(outra, "settings.json"), `{`)
		f := b.n.lerFatos("", projeto)
		if len(f.erros) != 0 {
			t.Error("leu o settings.json estragado da outra pasta:", f.erros)
		}
		soODaCasa(t, f.mcps)
	})
	t.Run("o Claude que responde a lista", func(t *testing.T) {
		notas := t.TempDir()
		t.Setenv("COMPASSO_APP_CLAUDE", os.Args[0])
		t.Setenv(envAmbiente, notas)
		lerExtrasDoClaude(t.Context(), nil, projeto, nil)
		abertos := regOk(os.ReadDir(notas))(t)
		if len(abertos) != 2 {
			t.Fatal("abriu", len(abertos))
		}
		for _, x := range abertos {
			if env := lerArq(t, filepath.Join(notas, x.Name())); strings.Contains(env, "CLAUDE_CONFIG_DIR=") {
				t.Error("abriu com a CLAUDE_CONFIG_DIR do Windows")
			}
		}
	})
}
