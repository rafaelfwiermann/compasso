package main

import (
	"flag"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// Da linha do "nucleo app" à linha que chega ao Electron.
func TestLinhaDoAppComESemProjeto(t *testing.T) {
	_, projeto, _ := perfilFalso(t)
	dir, exe := pacoteFalso(t)
	porta := portaLivre(t)
	p := strconv.Itoa(porta)
	base := []string{filepath.Join(dir, exeInstalado), "--nucleo", exe, "--porta", p, "--chave", arqChave(dirUsuario(), porta)}
	t.Chdir(projeto)
	rodar := func(lnk string, args ...string) ([]string, error) {
		t.Helper()
		fs := flag.NewFlagSet("app", flag.ContinueOnError)
		porta, pasta := fs.Int("porta", 1, ""), fs.String("projeto", ".", "")
		pedido, err := lerPedidoApp(fs, pasta, semProjetoDoAtalho(lnk, args))
		if err != nil {
			return nil, err
		}
		c, err := prepararApp(exe, *porta, pedido)
		if err != nil {
			t.Fatal(args, err)
		}
		return c.Args, nil
	}
	const meu = `C:\Users\João\Desktop\Compasso dev.lnk`
	home, noProjeto := append(slices.Clone(base), "--home"), append(slices.Clone(base), "--pasta", projeto)

	// a Home não prepara pasta nenhuma, nem a do atalho
	for nome, args := range map[string][]string{"sem nada": {"-porta", p}, meu: {"-projeto", projeto, "-porta", p}, strings.ToUpper(meu): {"-projeto", projeto, "-porta", p},
		`D:\Compasso dev.lnk`: {"-porta", p, "-projeto", projeto}} {
		if got, err := rodar(nome, args...); err != nil || !slices.Equal(got, home) {
			t.Fatalf("%s %q: %q %v", nome, args, got, err)
		}
	}
	if instalado(projeto, porta) || ultimoProjeto() != "" {
		t.Fatal("a Home gravou no projeto")
	}
	for _, x := range []struct {
		lnk  string
		args []string
		mais []string
	}{
		{"", []string{"-projeto", projeto, "-porta", p}, nil},
		{"", []string{"-projeto", ".", "-porta", p}, nil},
		{"", []string{"-projeto=", "-porta", p}, nil}, // o último, que é o de cima
		{`C:\x\Minha loja.lnk`, []string{"-projeto", projeto, "-porta", p}, nil},
		{meu, []string{"-projeto", projeto, "-missao", "M1", "-porta", p}, []string{"--missao", "M1"}}, // o dono mudou o atalho
		{"", []string{"-projeto", projeto, "-do-zero", "-porta", p}, []string{"--do-zero"}},
	} {
		if got, err := rodar(x.lnk, x.args...); err != nil || !slices.Equal(got, append(slices.Clone(noProjeto), x.mais...)) {
			t.Errorf("%s %q: %q %v", x.lnk, x.args, got, err)
		}
	}
	for _, args := range [][]string{{"-missao", "M1"}, {"-do-zero"}} {
		if _, err := rodar("", args...); err == nil || !strings.Contains(err.Error(), "-projeto <pasta>") {
			t.Errorf("%q: %v", args, err)
		}
	}
}

func TestSemProjetoDoAtalho(t *testing.T) {
	const meu = `C:\Users\João\Desktop\Compasso dev.lnk`
	for _, x := range []struct{ lnk, args, quer string }{
		{meu, "-projeto X -porta 9", "-porta 9"},
		{meu, "-projeto X -app Y", "-app Y"},
		{meu, "-projeto X -app Y -porta 9", "-app Y -porta 9"},
		{meu, "-porta 9 -app Y -projeto X", "-porta 9 -app Y"},
		{meu, "-app Y -porta 9", "-app Y -porta 9"},
		// com qualquer outra coisa, vale o que está escrito
		{meu, "-projeto X -app Y -missao M1", "-projeto X -app Y -missao M1"},
		{meu, "-projeto X -app Y -do-zero", "-projeto X -app Y -do-zero"},
		{meu, "-projeto=X -app Y", "-projeto=X -app Y"},
		{"", "-projeto X -app Y", "-projeto X -app Y"}, // do terminal
		{`C:\x\Minha loja.lnk`, "-projeto X -app Y", "-projeto X -app Y"},
	} {
		if got := strings.Join(semProjetoDoAtalho(x.lnk, strings.Fields(x.args)), " "); got != x.quer {
			t.Errorf("%s %q: %q, quero %q", x.lnk, x.args, got, x.quer)
		}
	}
}

// O atalho que o próprio instalar grava, aberto pelo Windows como nos dois cliques: o processo sabe de qual .lnk veio, e o
// projeto some da linha. O binário de teste faz o papel do nucleo.exe (TestMain).
func TestAtalhoAbreNaHome(t *testing.T) {
	dir := pastaNova(t, "Área de Trabalho")
	eu, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(dir, "nucleo.test.exe")
	if err := os.WriteFile(exe, eu, 0o755); err != nil {
		t.Fatal(err)
	}
	args := `app -projeto "C:\João e cia" -porta 7999`
	abrir := func(nome string) string {
		t.Helper()
		lnk, saida := filepath.Join(dir, nome+".lnk"), filepath.Join(t.TempDir(), "args")
		if err := criarAtalho(lnk, exe, args, dir, 7); err != nil {
			t.Fatal(err)
		}
		c := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "Start-Process -Wait -FilePath $env:LNK")
		c.Env = append(os.Environ(), "NUCLEO_TESTE_ATALHO="+saida, "LNK="+lnk)
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatal(err, string(out))
		}
		return lerArq(t, saida)
	}
	if got := abrir(nomeAtalhoApp()); got != "-porta|7999" {
		t.Errorf("pelo atalho do compasso: %q", got)
	}
	args = `app -projeto "C:\João e cia" -app "C:\João e cia\app"` // o que o dono tem, gravado à mão
	if got := abrir(nomeAtalhoApp()); got != `-app|C:\João e cia\app` {
		t.Errorf("pelo atalho com a pasta do app: %q", got)
	}
	args = `app -projeto "C:\João e cia" -porta 7999`
	if got := abrir("Minha loja"); got != `-projeto|C:\João e cia|-porta|7999` {
		t.Errorf("por outro atalho: %q", got)
	}
	if lnk := atalhoDeOrigem(); lnk != "" && !strings.HasSuffix(strings.ToLower(lnk), ".lnk") {
		t.Errorf("fora de atalho: %q", lnk)
	}
}
