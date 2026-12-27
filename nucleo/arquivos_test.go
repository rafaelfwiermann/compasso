package main

// Os miúdos de arquivo (arquivos.go): o BOM, e o arquivo que uma queda no meio da gravação não estraga.

import (
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// O PowerShell 5 grava com BOM, e o clis.json assim barrava toda delegação.
func TestClisComBOM(t *testing.T) {
	dir := t.TempDir()
	escrever(t, filepath.Join(dir, "clis.json"), "\ufeff"+`{"claude":"claude --x"}`)
	if c := regOk(lerCLIs(dir))(t); c["claude"] != "claude --x" {
		t.Fatal(c)
	}
}

// ligar dá um segundo nome ao arquivo: quem grava por cima dele, em vez de trocar o arquivo inteiro, muda os dois.
func ligar(t *testing.T, arq string) (outro string) {
	t.Helper()
	outro = filepath.Join(t.TempDir(), "ligado")
	if err := os.Link(arq, outro); err != nil {
		t.Fatal(err)
	}
	return outro
}

func TestEntregaGravadaInteira(t *testing.T) {
	c := novaCenaParado(t)
	arq := filepath.Join(c.b.projeto, ".compasso", "dev", "missoes", "M1", "tasks", c.id, "entrega-1.md")
	escrever(t, arq, "de antes")
	outro := ligar(t, arq)
	aj := conectar(t, c.b.srv.URL, c.b.projeto, "2")
	deve(t, aj, "c-deliver", map[string]any{"estado": "blocked", "resumo": "Qual das duas?"}, "Entregue")
	if conteudo(t, outro) != "de antes" || conteudo(t, arq) == "de antes" {
		t.Fatal("gravou direto no arquivo")
	}
}

func TestGravarGuardando(t *testing.T) {
	dir := t.TempDir()
	arq := filepath.Join(dir, "nova", "task.md")
	gravar := func(texto string) {
		t.Helper()
		if err := gravarGuardando(arq, texto); err != nil || conteudo(t, arq) != texto {
			t.Fatal(texto, err)
		}
	}
	gravar("um")
	outro := ligar(t, arq)
	gravar("dois")
	velho := filepath.Join(dir, "nova", "task-1.md")
	// o anterior não saiu do lugar para o novo entrar: numa queda, haveria task.md
	if a, b := regOk(os.Stat(outro))(t), regOk(os.Stat(velho))(t); os.SameFile(a, b) || conteudo(t, outro) != "um" || conteudo(t, velho) != "um" {
		t.Fatal("o anterior foi movido ou mudado")
	}
	gravar("dois") // igual: nada a guardar
	gravar("três")
	if es := regOk(os.ReadDir(filepath.Dir(arq)))(t); len(es) != 3 || conteudo(t, filepath.Join(dir, "nova", "task-2.md")) != "dois" {
		t.Fatal(es)
	}
}

// Um antivírus lê o arquivo na hora da troca: as gravações que têm de dar certo esperam ele sair.
func TestGravarComLeitor(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "comando.json")
	for nome, gravar := range map[string]func() error{
		"gravarJSON":  func() error { return gravarJSON(arq, "novo") },
		"gravarSoMeu": func() error { return gravarSoMeu(arq, `"novo"`) },
	} {
		escrever(t, arq, `"velho"`)
		leitor := regOk(os.Open(arq))(t) // o Go abre sem deixar trocar
		if err := gravarUmaVez(arq, "x"); err == nil {
			t.Fatal("o leitor não segura o arquivo: o teste não prova nada")
		}
		time.AfterFunc(200*time.Millisecond, func() { leitor.Close() })
		if err := gravar(); err != nil || conteudo(t, arq) != `"novo"` {
			t.Fatal(nome, err, conteudo(t, arq))
		}
	}
	if es := regOk(os.ReadDir(filepath.Dir(arq)))(t); len(es) != 1 {
		t.Fatal("sobrou o temporário:", es)
	}
	vezes := 0
	if err := insistir(func() error { vezes++; return os.Remove(arq + ".nao-ha") }); !errors.Is(err, os.ErrNotExist) || vezes != 1 {
		t.Fatal("esperou pelo que não existe:", vezes, err)
	}
}

// abrirSozinho abre o arquivo sem o dividir com ninguém, como ele fica no instante em que é trocado.
func abrirSozinho(t *testing.T, arq string) (soltar func()) {
	t.Helper()
	h, err := windows.CreateFile(regOk(windows.UTF16PtrFromString(arq))(t), windows.GENERIC_READ, 0, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	soltar = sync.OnceFunc(func() { windows.CloseHandle(h) })
	t.Cleanup(soltar)
	return soltar
}

func TestLerEnquantoTrocam(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "config.json")
	escrever(t, arq, "novo")
	soltar := abrirSozinho(t, arq)
	b, err := lerTentando(arq, func(ler func() error) error {
		if ler() == nil {
			t.Error("desistiu com o arquivo preso")
		}
		soltar()
		return ler()
	})
	if err != nil || string(b) != "novo" {
		t.Fatal(string(b), err)
	}
	vezes := 0
	if _, err := lerTentando(arq+".nao-ha", func(ler func() error) error { vezes++; return ler() }); !errors.Is(err, os.ErrNotExist) || vezes != 1 {
		t.Fatal(vezes, err)
	}
}

// No primeiro uso de um projeto, um pedido lê o clis.json enquanto outro o põe no lugar: quem lê insiste antes de o dar por ilegível.
func TestClisPreso(t *testing.T) {
	dir := t.TempDir()
	regOk(lerCLIs(dir))(t)
	soltar := abrirSozinho(t, filepath.Join(dir, "clis.json"))
	comeco := time.Now()
	if _, err := lerCLIs(dir); err == nil || time.Since(comeco) < time.Second { // só o mínimo: máquina lenta não o faz falhar
		t.Fatal("não insistiu:", time.Since(comeco), err)
	}
	soltar()
	if c := regOk(lerCLIs(dir))(t); c["claude"] != cliPadrao["claude"] {
		t.Fatal(c)
	}
}
