package main

// Os miúdos de arquivo (arquivos.go): o BOM, e o arquivo que uma queda no meio da gravação não estraga.

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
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
