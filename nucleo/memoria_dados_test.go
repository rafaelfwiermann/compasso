package main

// Cópia, restauração e apagar, com o ai-memory de mentira do memoria_test.go. O roteiro com o de verdade está no fim, fora do
// go test comum (veja memoria_real_test.go).

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"compress/zlib"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
)

// desempacotar: o "restore" do programa de mentira.
func desempacotar(arq, destino string) error {
	f, err := os.Open(arq)
	if err != nil {
		return err
	}
	defer f.Close()
	z, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	for t := tar.NewReader(z); ; {
		h, err := t.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		p := filepath.Join(destino, filepath.FromSlash(h.Name))
		b, err := io.ReadAll(t)
		if err = errors.Join(err, os.MkdirAll(filepath.Dir(p), 0o755)); err != nil {
			return err
		}
		if err := os.WriteFile(p, b, 0o600); err != nil {
			return err
		}
	}
}

const palavraAlfa, palavraBeta = "abacaxi7alfa", "abacaxi7beta"

func livre() error { return nil }

// guardar enche a memória de mentira: dois projetos com página, linha no banco, histórico, log e pedido na espera.
func (c *cenaMemoria) guardar() {
	c.t.Helper()
	d := c.m.dados
	for slug, palavra := range map[string]string{"alfa": palavraAlfa, "beta": palavraBeta} {
		escrever(c.t, filepath.Join(d, "wiki", "pagina-"+slug), palavra)
		escrever(c.t, filepath.Join(d, "projetos", slug, ".ai-memory.toml"), slug)
		escrever(c.t, filepath.Join(d, "hook-spool", slug+".json"), fmt.Sprintf(`{"url":"http://127.0.0.1:1/hook?event=x&project=%s","body":"%s"}`, slug, palavra))
	}
	escrever(c.t, filepath.Join(d, "hook-spool", "cortado.json"), palavraAlfa)
	escrever(c.t, filepath.Join(d, "wiki", ".git", "objects", "00"), palavraAlfa)
	escrever(c.t, filepath.Join(d, "logs", "x.log"), palavraAlfa)
	c.linha("alfa")
}

// linha grava no banco de verdade da memória de mentira e devolve quantas há.
func (c *cenaMemoria) linha(texto string) (n int) {
	c.t.Helper()
	if err := os.MkdirAll(filepath.Dir(c.m.banco()), 0o755); err != nil {
		c.t.Fatal(err)
	}
	db, err := sql.Open("sqlite", c.m.banco())
	if err == nil {
		defer db.Close()
		_, err = db.Exec("CREATE TABLE IF NOT EXISTS t (x TEXT)")
	}
	if err == nil && texto != "" {
		_, err = db.Exec("INSERT INTO t VALUES (?)", texto)
	}
	if err == nil {
		err = db.QueryRow("SELECT count(*) FROM t").Scan(&n)
	}
	if err != nil {
		c.t.Fatal(err)
	}
	return n
}

// trocando roda f enquanto o relógio das memórias que abrem anda.
func (c *cenaMemoria) trocando(f func() error) error {
	c.t.Helper()
	r := make(chan error, 1)
	go func() { r <- f() }()
	var err error
	c.ate("terminar a troca", func() bool {
		c.passar(memoriaOlhaACada)
		select {
		case err = <-r:
			return true
		default:
			return false
		}
	})
	return err
}

func (c *cenaMemoria) nossa() {
	c.t.Helper()
	c.ate("abrir de novo", func() bool { c.passar(memoriaOlhaACada); return c.m.Estado("", c.projeto).Modo == "nossa" })
}

func (c *cenaMemoria) nomesCopias() (ns []string) {
	c.t.Helper()
	cs, err := c.m.listarCopias()
	if err != nil {
		c.t.Fatal(err)
	}
	for _, x := range cs {
		ns = append(ns, x.Nome)
	}
	return ns
}

// semRestos: nada da troca ficou ao lado da pasta.
func (c *cenaMemoria) semRestos() {
	c.t.Helper()
	for _, p := range []string{c.m.aoLado().dados, c.m.pastaVelha(), c.m.arqTroca()} {
		if existe(p) {
			c.t.Fatal("sobrou", p)
		}
	}
}

// ondeEsta procura o texto em todos os arquivos de raiz, também dentro dos comprimidos (objetos do Git e cópias), sem
// diferenciar maiúsculas, que o índice de busca não guarda.
func ondeEsta(t *testing.T, raiz, texto string) (onde []string) {
	t.Helper()
	quer := bytes.ToLower([]byte(texto))
	err := filepath.WalkDir(raiz, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Name() == ".serve.lock" { // este é vazio, e o programa o tranca
			return err
		}
		b, err := os.ReadFile(p)
		if errors.Is(err, fs.ErrNotExist) {
			return nil // o journal do SQLite some entre a listagem e a leitura: o que não existe não guarda nada
		}
		if err != nil && d.Name() == "memory.sqlite-shm" {
			return nil // trancado com o banco aberto; não guarda texto, e com ele fechado a busca o lê
		}
		if err != nil {
			return err
		}
		abertos := [][]byte{b}
		if z, err := zlib.NewReader(bytes.NewReader(b)); err == nil {
			x, _ := io.ReadAll(z)
			abertos = append(abertos, x)
		}
		if z, err := gzip.NewReader(bytes.NewReader(b)); err == nil {
			x, _ := io.ReadAll(z)
			abertos = append(abertos, x)
		}
		if slices.ContainsFunc(abertos, func(b []byte) bool { return bytes.Contains(bytes.ToLower(b), quer) }) {
			rel, _ := filepath.Rel(raiz, p)
			onde = append(onde, rel)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return onde
}

func TestMemoriaCopias(t *testing.T) {
	c := novaCenaMemoria(t)
	c.hora.Store(time.Date(2026, 12, 1, 9, 0, 0, 0, time.Local).UnixNano())
	if err := c.m.Copiar(true); err != nil || existe(c.m.pastaCopias()) {
		t.Fatal("sem nada guardado não há o que copiar:", err)
	}
	c.guardar()
	c.pronta()
	escrever(t, filepath.Join(c.m.pastaCopias(), "parcial.tar.gz"), "cortada") // interrompida no meio
	escrever(t, filepath.Join(c.m.pastaCopias(), "parcial.sqlite"), "cortada")
	escrever(t, filepath.Join(c.m.pastaCopias(), "minha.txt"), "da pessoa")
	for dia := range memoriaCopias + 2 {
		for range 2 { // a segunda do dia não repete
			if err := c.m.Copiar(true); err != nil {
				t.Fatal(err)
			}
			c.hora.Add(int64(time.Hour))
		}
		if n := len(c.nomesCopias()); n != min(dia+1, memoriaCopias) {
			t.Fatal("dia", dia, "cópias:", n)
		}
		c.hora.Add(int64(22 * time.Hour))
	}
	ns := c.nomesCopias()
	if ns[0] != "2026-12-09-090000-v"+c.m.versao.Versao+".tar.gz" || ns[memoriaCopias-1][:10] != "2026-12-03" {
		t.Fatal(ns)
	}
	if err := c.m.Copiar(false); err != nil || len(c.nomesCopias()) != memoriaCopias || c.nomesCopias()[0] == ns[0] {
		t.Fatal("a pedida:", err, c.nomesCopias())
	}
	es, _ := os.ReadDir(c.m.pastaCopias())
	if len(es) != memoriaCopias+1 || !existe(filepath.Join(c.m.pastaCopias(), "minha.txt")) {
		t.Fatal(es)
	}
	aberta := t.TempDir()
	if err := desempacotar(filepath.Join(c.m.pastaCopias(), ns[0]), aberta); err != nil || ondeEsta(t, aberta, palavraBeta) == nil ||
		!existe(filepath.Join(aberta, "db", "memory.sqlite")) || existe(filepath.Join(aberta, "wiki", ".git")) {
		t.Fatal(err)
	}
	if ondeEsta(t, aberta, tokenFalso) != nil {
		t.Fatal("token na cópia")
	}

	// sem onde gravar: a memória segue, e a falha aparece
	if err := os.RemoveAll(c.m.pastaCopias()); err != nil {
		t.Fatal(err)
	}
	escrever(t, c.m.pastaCopias(), "um arquivo no lugar da pasta")
	if err := c.m.Copiar(true); err == nil || c.m.aviso() != err.Error() || !strings.Contains(err.Error(), "cópia de segurança") {
		t.Fatal(err, c.m.aviso())
	}
	c.quer("nossa", "")
	if err := os.Remove(c.m.pastaCopias()); err != nil {
		t.Fatal(err)
	}
	if err := c.m.Copiar(true); err != nil || c.m.aviso() != "" {
		t.Fatal(err, c.m.aviso())
	}
}

func TestMemoriaCopiaAntesDeOutraVersao(t *testing.T) {
	for _, falha := range []bool{false, true} {
		c := novaCenaMemoria(t)
		c.guardar()
		c.pronta()
		velha := c.m.versao.Versao
		c.m.Parar(false)
		if falha {
			escrever(t, c.m.pastaCopias(), "um arquivo no lugar da pasta")
		}
		c.m = c.servidor()
		c.m.versao.Versao = "9.9.9"
		c.pronta() // falhando ou não, abre
		if falha {
			if c.m.aviso() == "" {
				t.Fatal("a falha não apareceu")
			}
			continue
		}
		if ns := c.nomesCopias(); len(ns) != 1 || !strings.HasSuffix(ns[0], "-v"+velha+".tar.gz") {
			t.Fatal(ns)
		}
		c.m.Parar(false)
		c.pronta() // a mesma versão não copia de novo
		if ns := c.nomesCopias(); len(ns) != 1 {
			t.Fatal(ns)
		}
	}
}

func TestMemoriaRestaurar(t *testing.T) {
	c := novaCenaMemoria(t)
	c.guardar()
	c.pronta()
	if err := c.m.Copiar(false); err != nil {
		t.Fatal(err)
	}
	boa := c.nomesCopias()[0]
	c.hora.Add(int64(time.Hour))
	c.linha("depois da cópia")
	pagina := filepath.Join(c.m.dados, "wiki", "pagina-beta")
	escrever(t, pagina, "mudou")

	igual := func(quando string) {
		t.Helper()
		c.nossa()
		c.semRestos()
		if conteudo(t, pagina) != "mudou" || c.linha("") != 2 {
			t.Fatal(quando, "mudou a memória")
		}
	}
	ruim, naoAbre := "2020-01-01-000000-v1.0.0.tar.gz", "2020-01-02-000000-v1.0.0.tar.gz"
	escrever(t, filepath.Join(c.m.pastaCopias(), ruim), "não é um gzip")
	cai := t.TempDir()
	escrever(t, filepath.Join(cai, "wiki", "cai"), "")
	escrever(t, filepath.Join(cai, "banco"), "")
	if err := empacotar(filepath.Join(c.m.pastaCopias(), naoAbre), filepath.Join(cai, "banco"), filepath.Join(cai, "wiki")); err != nil {
		t.Fatal(err)
	}
	for nome, trecho := range map[string]string{ruim: "não pôde ser lida", naoAbre: "não abriu com essa cópia",
		"2021-01-01-000000-v1.0.0.tar.gz": "não achei a cópia", `..\` + boa: "não achei a cópia", "minha.txt": "não achei a cópia"} {
		if err := c.trocando(func() error { return c.m.Restaurar(nome, livre) }); err == nil || !strings.Contains(err.Error(), trecho) {
			t.Fatal(nome, err)
		}
		igual(nome)
	}
	// a cópia da de agora não coube: não restaura
	tranca := filepath.Join(c.m.pastaCopias(), "parcial.sqlite")
	if err := os.MkdirAll(filepath.Join(tranca, "x"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := c.trocando(func() error { return c.m.Restaurar(boa, livre) }); err == nil || !strings.Contains(err.Error(), "cópia de segurança") {
		t.Fatal(err)
	}
	igual("sem a cópia de antes")
	if err := os.RemoveAll(tranca); err != nil {
		t.Fatal(err)
	}

	antes := len(c.nomesCopias())
	if err := c.trocando(func() error { return c.m.Restaurar(boa, livre) }); err != nil {
		t.Fatal(err)
	}
	c.nossa()
	c.semRestos()
	if conteudo(t, pagina) != palavraBeta || c.linha("") != 1 || !existe(filepath.Join(c.m.dados, "hook-spool", "beta.json")) {
		t.Fatal("não voltou ao que era na cópia")
	}
	ns := c.nomesCopias()
	if len(ns) != antes+1 || !slices.Contains(ns, boa) {
		t.Fatal(ns)
	}
	if err := c.trocando(func() error { return c.m.Restaurar(ns[0], livre) }); err != nil || c.linha("") != 2 { // desfaz
		t.Fatal(err)
	}
}

// Várias no mesmo segundo ficam todas, a mais nova primeiro, mesmo depois de o rodízio levar a que tinha a hora do relógio.
// E restaurar com o limite cheio não troca nem apaga a cópia em uso.
func TestMemoriaCopiasNoMesmoSegundo(t *testing.T) {
	c := novaCenaMemoria(t)
	c.hora.Store(time.Date(2026, 12, 1, 9, 0, 0, 0, time.Local).UnixNano())
	c.guardar()
	c.pronta()
	ler := func(nome string) string { return conteudo(t, filepath.Join(c.m.pastaCopias(), nome)) }
	var feitas []string // a mais velha primeiro
	for i := range memoriaCopias + 2 {
		c.linha("mais uma")
		if err := c.m.Copiar(false); err != nil {
			t.Fatal(err)
		}
		ns := c.nomesCopias()
		if len(ns) != min(i+1, memoriaCopias) || slices.Contains(feitas, ns[0]) {
			t.Fatal("cópia", i, "tomou o lugar de outra:", ns)
		}
		feitas = append(feitas, ns[0])
	}

	usada := c.nomesCopias()[memoriaCopias-1] // a mais velha: a primeira que o limite levaria
	antes := ler(usada)
	if err := c.trocando(func() error { return c.m.Restaurar(usada, livre) }); err != nil {
		t.Fatal(err)
	}
	c.nossa()
	// uma linha do guardar e três até a terceira cópia, a mais velha que sobrou
	if ns := c.nomesCopias(); len(ns) != memoriaCopias+1 || ler(usada) != antes || c.linha("") != 4 {
		t.Fatal("mexeu na cópia em uso:", c.nomesCopias(), c.linha(""))
	}
}

func TestMemoriaApagar(t *testing.T) {
	c := novaCenaMemoria(t)
	c.guardar()
	c.pronta()
	if err := c.m.Copiar(false); err != nil {
		t.Fatal(err)
	}
	raiz := filepath.Dir(c.m.dados)
	if err := c.trocando(func() error { return c.m.ApagarProjeto("gama", livre) }); err == nil || !strings.Contains(err.Error(), `não achei o projeto "gama"`) {
		t.Fatal(err)
	}
	c.nossa()
	c.semRestos()
	if ondeEsta(t, raiz, palavraAlfa) == nil || len(c.nomesCopias()) != 1 {
		t.Fatal("a recusa apagou")
	}
	if err := c.trocando(func() error { return c.m.ApagarProjeto("alfa", livre) }); err != nil {
		t.Fatal(err)
	}
	c.nossa()
	c.semRestos()
	if onde := ondeEsta(t, raiz, palavraAlfa); onde != nil {
		t.Fatal("ainda em", onde)
	}
	if existe(c.m.pastaCopias()) || !existe(filepath.Join(c.m.dados, "hook-spool", "beta.json")) || !existe(filepath.Join(c.m.dados, "projetos", "beta")) ||
		conteudo(t, filepath.Join(c.m.dados, "wiki", "pagina-beta")) != palavraBeta || c.linha("") != 1 || c.ler(`auth-tokens\default`) != tokenFalso {
		t.Fatal("o outro projeto não ficou inteiro")
	}

	// desligada: apaga do mesmo jeito e continua desligada
	c.m.Parar(false)
	if err := c.m.Copiar(false); err != nil {
		t.Fatal(err)
	}
	if err := c.trocando(func() error { return c.m.ApagarTudo(livre) }); err != nil {
		t.Fatal(err)
	}
	c.quer("desligada", "")
	c.semRestos()
	if onde := ondeEsta(t, raiz, palavraBeta); onde != nil {
		t.Fatal("ainda em", onde)
	}
	for len(c.eventos) > 0 { // os das aberturas anteriores
		<-c.eventos
	}
	c.pronta()
}

func TestMemoriaTrocaRecusa(t *testing.T) {
	c := novaCenaMemoria(t)
	c.guardar()
	pid := c.pronta()
	ocupado := func() error { return recusado("feche o O1") }
	if err := c.m.ApagarTudo(ocupado); !errors.Is(err, ErrRegTransicao) || !strings.Contains(err.Error(), "O1") {
		t.Fatal(err)
	}
	c.m.uso.RLock() // um agente abrindo, ou uma cópia
	if err := c.m.ApagarTudo(livre); !errors.Is(err, errMemoriaOcupada) {
		t.Fatal(err)
	}
	c.m.uso.RUnlock()
	c.m.uso.Lock() // uma troca em curso
	if err := errors.Join(c.m.Copiar(false)); !errors.Is(err, errMemoriaOcupada) {
		t.Fatal(err)
	}
	if err := c.m.FimDeSessao(context.Background(), "", c.projeto, "alfa", "s", 1); !errors.Is(err, errMemoriaOcupada) {
		t.Fatal(err)
	}
	c.m.uso.Unlock()
	c.quer("nossa", "")
	if inicioProc(pid) == 0 {
		t.Fatal("a recusa fechou a memória")
	}

	// um arquivo preso na pasta em uso: nada muda. O Go abre sem deixar apagar
	preso, err := os.Open(filepath.Join(c.m.dados, "logs", "x.log"))
	if err != nil {
		t.Fatal(err)
	}
	if err := c.trocando(func() error { return c.m.ApagarTudo(livre) }); err == nil || !strings.Contains(err.Error(), "nada mudou") {
		t.Fatal(err)
	}
	preso.Close()
	c.nossa()
	c.semRestos()
	if ondeEsta(t, c.m.dados, palavraBeta) == nil {
		t.Fatal("apagou")
	}

	// preso numa cópia: apagou o resto, diz o que falta, e a próxima abertura termina
	if err := c.m.Copiar(false); err != nil {
		t.Fatal(err)
	}
	if preso, err = os.Open(filepath.Join(c.m.pastaCopias(), c.nomesCopias()[0])); err != nil {
		t.Fatal(err)
	}
	if err := c.trocando(func() error { return c.m.ApagarTudo(livre) }); err != nil {
		t.Fatal(err)
	}
	if p := c.m.pendencia(); !strings.Contains(p, c.m.pastaCopias()) || ondeEsta(t, c.m.dados, palavraBeta) != nil {
		t.Fatal(p)
	}
	preso.Close()
	c.m.Parar(false)
	c.m = c.servidor()
	c.m.Retomar() // mesmo sem abrir a memória
	c.semRestos()
	if c.m.pendencia() != "" || existe(c.m.pastaCopias()) {
		t.Fatal("não terminou")
	}
}

// O compasso caiu no meio. Antes da decisão, nada mudou; depois dela, a próxima abertura termina.
func TestMemoriaTrocaInterrompida(t *testing.T) {
	for nome, x := range map[string]struct {
		nova, troca, velha, semAtual, programa, trocou bool
	}{
		"montando":                          {nova: true},
		"montando, com o programa aberto":   {nova: true, programa: true},
		"decidida":                          {nova: true, troca: true, trocou: true},
		"entre as duas renomeações":         {nova: true, troca: true, velha: true, semAtual: true, trocou: true},
		"trocada, com a velha e as cópias":  {troca: true, velha: true, trocou: true},
		"trocada, só falta tirar a decisão": {troca: true, trocou: true},
	} {
		t.Run(nome, func(t *testing.T) {
			c := novaCenaMemoria(t)
			nova := c.m.aoLado().dados
			escrever(t, filepath.Join(c.m.pastaCopias(), "2026-01-01-000000-v1.tar.gz"), palavraAlfa)
			atual, outra := palavraAlfa, "nova"
			if x.trocou && !x.nova {
				atual = "nova"
			}
			if !x.semAtual {
				escrever(t, filepath.Join(c.m.dados, "wiki", "texto"), atual)
			}
			if x.nova {
				escrever(t, filepath.Join(nova, "wiki", "texto"), outra)
			}
			if x.velha {
				escrever(t, filepath.Join(c.m.pastaVelha(), "wiki", "texto"), palavraAlfa)
			}
			if x.troca {
				if err := gravarJSON(c.m.arqTroca(), trocaMemoria{Apagar: true}); err != nil {
					t.Fatal(err)
				}
			}
			acabou, fim := procFim()
			if x.programa {
				p, err := procAbrir(procTeste("dormir"), fim)
				if err != nil {
					t.Fatal(err)
				}
				defer p.Matar()
				if err := gravarJSON(filepath.Join(nova, "servidor.json"), memoriaAberta{p.PID(), p.Inicio(), 1, "x"}); err != nil {
					t.Fatal(err)
				}
			}
			c.pronta()
			c.semRestos()
			quer := palavraAlfa
			if x.trocou {
				quer = "nova"
			}
			if b := c.ler(`wiki\texto`); b != quer || existe(c.m.pastaCopias()) == x.trocou {
				t.Fatalf("%q, cópias: %v", b, existe(c.m.pastaCopias()))
			}
			if x.programa {
				select {
				case <-acabou:
				case <-time.After(paciencia):
					t.Fatal("o programa da montagem ficou aberto")
				}
			}
		})
	}
}

func (b *bancada) dadosMemoria(rota string, corpo any) (int, string, dadosMemoria) {
	b.t.Helper()
	var cod int
	var txt string
	if corpo == nil {
		r, err := http.Get(b.srv.URL + rota)
		if err != nil {
			b.t.Fatal(err)
		}
		defer r.Body.Close()
		x, _ := io.ReadAll(r.Body)
		cod, txt = r.StatusCode, string(x)
	} else {
		cod, txt = b.post(rota, corpo)
	}
	var d dadosMemoria
	if err := json.Unmarshal([]byte(txt), &d); err != nil || strings.Contains(txt, tokenFalso) {
		b.t.Fatal(rota, cod, txt, err)
	}
	return cod, txt, d
}

func TestMemoriaDadosHTTP(t *testing.T) {
	var hora atomic.Int64 // o nome da cópia vem do relógio: parado, só anda quando o teste manda
	hora.Store(time.Date(2026, 12, 1, 9, 0, 0, 0, time.Local).UnixNano())
	b := bancadaMemoria(t, func(n *Nucleo) { n.mem.agora = func() time.Time { return time.Unix(0, hora.Load()) } })
	c := &cenaMemoria{t: t, n: b.n, m: b.n.mem}
	r, _ := b.orq(pedidoOrq{})
	const slug = "aplicacao-loja-dev"
	c.linha("x")
	cod, txt, d := b.dadosMemoria("/api/memoria/copiar", map[string]any{})
	if cod != 200 || d.Modo != "nossa" || len(d.Copias) == 0 || d.Copias[0].Tamanho == 0 || d.Tamanho == 0 || len(d.Projetos) != 1 ||
		d.Projetos[0] != (projetoMemoria{Nome: slug, Pasta: b.projeto, Paginas: 2, Atividade: "2026-12-23T08:42:44Z"}) {
		t.Fatal(cod, txt)
	}
	copia := d.Copias[0].Nome
	recusa := func(rota string, corpo map[string]any, quer int, trecho string) {
		t.Helper()
		cod, txt, _ := b.dadosMemoria("/api/memoria/"+rota, corpo)
		if cod != quer || !strings.Contains(txt, trecho) {
			t.Fatal(rota, corpo, cod, txt)
		}
	}
	// com o orquestrador aberto
	recusa("apagar", map[string]any{"projeto": slug, "confirma": slug}, 409, r.SessaoNome)
	recusa("apagar", map[string]any{"tudo": true, "confirma": confirmaTudo}, 409, "feche antes")
	recusa("restaurar", map[string]any{"copia": copia, "confirma": copia}, 409, r.SessaoNome)
	b.encerrar(r.WS, r.Agente)
	recusa("apagar", map[string]any{}, 400, "falta confirmar")
	recusa("apagar", map[string]any{"projeto": slug}, 400, "falta confirmar")
	recusa("apagar", map[string]any{"projeto": slug, "confirma": "outro"}, 400, "falta confirmar")
	recusa("apagar", map[string]any{"tudo": true, "confirma": slug}, 400, "falta confirmar")
	recusa("apagar", map[string]any{"tudo": true, "projeto": slug, "confirma": confirmaTudo}, 400, "não os dois")
	recusa("restaurar", map[string]any{"copia": copia}, 400, "falta confirmar")
	for _, x := range []string{`..\..\compasso.db`, "C:/Windows/win.ini", "../" + copia, "parcial.tar.gz"} {
		recusa("restaurar", map[string]any{"copia": x, "confirma": x}, 400, "não achei a cópia")
	}
	recusa("apagar", map[string]any{"projeto": `..\copias`, "confirma": `..\copias`}, 400, "não achei o projeto")

	if cod, txt, d = b.dadosMemoria("/api/memoria/restaurar", map[string]any{"copia": copia, "confirma": copia}); cod != 200 || d.Modo != "nossa" {
		t.Fatal(cod, txt)
	}
	hora.Add(int64(time.Hour)) // as cópias saem junto: sem isto, a nova pode repetir o nome da que saiu
	if cod, txt, d = b.dadosMemoria("/api/memoria/apagar", map[string]any{"projeto": slug, "confirma": slug}); cod != 200 || d.Modo != "nossa" || len(d.Projetos) != 0 ||
		d.Projetos == nil || d.Pendente != "" || len(d.Copias) != 1 || d.Copias[0].Nome == copia {
		t.Fatal(cod, txt)
	}
	b.orq(pedidoOrq{}) // o projeto volta a existir quando for usado
	if _, txt, d = b.dadosMemoria("/api/memoria/dados", nil); len(d.Projetos) != 1 {
		t.Fatal(txt)
	}

	// passou a ser da pessoa: recusa tudo e não mostra nem toca em nada
	escrever(t, filepath.Join(b.n.Casa, ".claude", "settings.json"), `{"enabledPlugins":{"ai-memory@ai-memory":true}}`)
	for rota, corpo := range map[string]map[string]any{"copiar": {}, "restaurar": {"copia": copia, "confirma": copia}, "apagar": {"tudo": true, "confirma": confirmaTudo}} {
		recusa(rota, corpo, 409, "só vale para a memória do compasso")
	}
	if cod, txt, d = b.dadosMemoria("/api/memoria/dados", nil); cod != 200 || d.Modo != "do_dono" || d.Projetos != nil || len(d.Copias) != 0 || d.Tamanho != 0 {
		t.Fatal(cod, txt)
	}
	if !existe(c.m.banco()) || len(c.nomesCopias()) == 0 {
		t.Fatal("mexeu na memória")
	}
}

// Com o ai-memory de verdade: a palavra some de todos os arquivos, e o outro projeto continua consultável.
func TestMemoriaRealDados(t *testing.T) {
	if os.Getenv("COMPASSO_MEMORIA_REAL") != "1" {
		t.Skip("só com COMPASSO_MEMORIA_REAL=1")
	}
	ctx, cancelar := context.WithTimeout(context.Background(), 100*time.Second)
	defer cancelar()
	home, _, _ := perfilFalso(t)
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	n := NovoNucleo()
	n.Casa = filepath.Join(home, "文") // curto: com as preferências, o caminho das páginas passaria de 260 letras
	var err error
	if n.Exe, err = filepath.Abs(filepath.Join("bin", "nucleo.exe")); err != nil {
		t.Fatal(err)
	}
	m := n.novaMemoria()
	m.porta = portaLivre(t)
	m.evento = func(ev map[string]any) { t.Log(ev) }
	t.Cleanup(func() { m.Parar(false) })
	raiz := filepath.Dir(m.dados)
	medir := func(oque string, f func() error) {
		t.Helper()
		t0 := time.Now()
		if err := f(); err != nil {
			t.Fatal(oque, err)
		}
		t.Log("TEMPO", oque, time.Since(t0).Round(time.Millisecond))
	}
	casas := map[string]string{}
	preparar := func(slug string) {
		t.Helper()
		casa, e := m.Preparar(ctx, "", home, slug)
		if e.Modo != "nossa" {
			t.Fatal(slug, e)
		}
		casas[slug] = casa
	}
	rodar := func(slug, entrada string, args ...string) (string, error) {
		var s bytes.Buffer
		c := m.comando(ctx, casas[slug], &s, args...)
		c.Env, c.Stdin = append(c.Env, "AI_MEMORY_HOME="+casas[slug]), strings.NewReader(entrada)
		err := c.Run()
		return s.String(), err
	}
	hook := func(slug, evento, sessao, texto string) {
		t.Helper()
		b, _ := json.Marshal(map[string]string{"session_id": sessao, "cwd": home, "prompt": texto, "source": "startup", "reason": "other"})
		if s, err := rodar(slug, string(b), m.argsHook(evento)...); err != nil {
			t.Fatal(err, s)
		}
	}
	pagina := func(slug, nome, texto string) {
		t.Helper()
		if s, err := rodar(slug, "", "write-page", "--workspace", "default", "--project", slug, "--path", nome, "--body", texto); err != nil {
			t.Fatal(err, s)
		}
	}
	acha := func(slug, texto string) bool {
		s, err := rodar(slug, "", "search", texto, "--project", slug)
		return err == nil && strings.Contains(s, "result(s)") && !strings.HasPrefix(s, "0 ")
	}
	encher := func(slug, palavra string) {
		t.Helper()
		preparar(slug)
		sessao := uuid.NewString()
		hook(slug, "session-start", sessao, "")
		hook(slug, "user-prompt-submit", sessao, "pedido "+palavra)
		hook(slug, "user-prompt-submit", sessao, "em todos os projetos, sempre use "+palavra)
		hook(slug, "stop", sessao, "")
		hook(slug, "session-end", sessao, "")
		for i := range 12 { // páginas grandes: é nelas que o banco deixa sobra no fim do arquivo
			pagina(slug, fmt.Sprintf("decisions/nota%d.md", i), "# Nota "+palavra+"\n"+palavra+" "+strings.Repeat(uuid.NewString()+" ", 700))
		}
		ate(t, "virar página de sessão", func() bool {
			return slices.ContainsFunc(ondeEsta(t, m.dados, "pedido "+palavra), func(p string) bool { return strings.Contains(p, `\sessions\`) })
		})
		if s, err := rodar(slug, "", "profile", "rebuild"); err != nil { // sozinho, o programa só aprende minutos depois
			t.Fatal(err, s)
		}
		ate(t, "aprender a preferência", func() bool {
			return slices.ContainsFunc(ondeEsta(t, m.dados, palavra), func(p string) bool { return strings.Contains(p, `\profile\`) })
		})
	}
	encher("alfa", palavraAlfa)
	encher("beta", palavraBeta)
	medir("copiar", func() error { return m.Copiar(false) })
	copia := func() string { cs, _ := m.listarCopias(); return cs[0].Nome }
	primeira := copia()
	m.Parar(false)
	for slug, p := range map[string]string{"alfa": palavraAlfa, "beta": palavraBeta} { // fora do ar: vai para a espera
		hook(slug, "user-prompt-submit", uuid.NewString(), "na espera "+p)
	}
	t.Log("antes, a palavra está em", len(ondeEsta(t, raiz, palavraAlfa)), "arquivos:", ondeEsta(t, raiz, palavraAlfa))
	if len(ondeEsta(t, filepath.Join(m.dados, "hook-spool"), palavraAlfa)) == 0 || len(ondeEsta(t, filepath.Join(m.dados, "wiki", ".git"), palavraAlfa)) == 0 ||
		len(ondeEsta(t, m.pastaCopias(), palavraAlfa)) == 0 {
		t.Fatal("a busca não acha onde devia")
	}
	preparar("beta")

	medir("apagar um projeto", func() error { return m.ApagarProjeto("alfa", livre) })
	for _, p := range []string{palavraAlfa, "alfa"} { // nem o nome do projeto fica
		if onde := ondeEsta(t, raiz, p); onde != nil {
			t.Fatalf("%q ainda em %v", p, onde)
		}
	}
	m.esperar(ctx)
	preparar("beta")
	if !acha("beta", palavraBeta) || acha("beta", palavraAlfa) || len(ondeEsta(t, filepath.Join(m.dados, "hook-spool"), palavraBeta)) == 0 {
		t.Fatal("o outro projeto não ficou inteiro")
	}
	ps, err := m.listar(ctx)
	i := slices.IndexFunc(ps, func(p projetoMemoria) bool { return p.Nome == "beta" })
	// o outro é o _global, das preferências: a do beta continua lá
	if err != nil || len(ps) != 2 || i < 0 || ps[i].Paginas != 14 || ps[i].Atividade == "" ||
		!slices.ContainsFunc(ondeEsta(t, m.dados, palavraBeta), func(p string) bool { return strings.Contains(p, `\profile\`) }) {
		t.Fatal(ps, err)
	}
	encher("alfa", "goiaba9alfa") // abre e grava de novo, no mesmo nome
	if !acha("alfa", "goiaba9alfa") || ondeEsta(t, raiz, palavraAlfa) != nil {
		t.Fatal("depois de gravar de novo")
	}

	if err := m.Copiar(false); err != nil {
		t.Fatal(err)
	}
	segunda := copia()
	if segunda == primeira {
		t.Fatal(segunda)
	}
	pagina("beta", "decisions/depois.md", "# depois\nmelancia8beta")
	medir("restaurar", func() error { return m.Restaurar(segunda, livre) })
	m.esperar(ctx)
	preparar("beta")
	if !acha("beta", palavraBeta) || acha("beta", "melancia8beta") {
		t.Fatal("não voltou à cópia")
	}
	pagina("beta", "decisions/nova.md", "# nova\nframboesa6beta")
	if !acha("beta", "framboesa6beta") {
		t.Fatal("não grava depois de restaurar")
	}
	medir("apagar tudo", func() error { return m.ApagarTudo(livre) })
	for _, p := range []string{palavraBeta, "goiaba9alfa", "melancia8beta", "framboesa6beta"} {
		if onde := ondeEsta(t, raiz, p); onde != nil {
			t.Fatalf("%q ainda em %v", p, onde)
		}
	}
	m.esperar(ctx)
	preparar("beta")
	pagina("beta", "decisions/x.md", "# x\njabuticaba5beta")
	if !acha("beta", "jabuticaba5beta") {
		t.Fatal("não grava depois de apagar tudo")
	}
	m.Parar(false)
	for _, p := range []string{palavraAlfa, palavraBeta, "goiaba9alfa"} {
		if onde := ondeEsta(t, raiz, p); onde != nil {
			t.Fatalf("fechada: %q ainda em %v", p, onde)
		}
	}
}

// memoriaReal: a memória com o programa de verdade e os dados numa casa temporária.
func memoriaReal(casa string, evento func(map[string]any)) *memoria {
	n := NovoNucleo()
	n.Casa, n.Porta = casa, -2 // porta 0: sorteada
	n.Exe, _ = filepath.Abs(filepath.Join("bin", "nucleo.exe"))
	m := n.novaMemoria()
	m.evento = evento
	return m
}

// init: com MEMORIA_INTERROMPER, este binário é o compasso que o teste derruba no meio de uma operação.
func init() {
	oque := os.Getenv("MEMORIA_INTERROMPER")
	if oque == "" {
		return
	}
	m := memoriaReal(os.Getenv("MEMORIA_CASA"), func(map[string]any) {})
	fmt.Println("começou")
	var err error
	switch oque {
	case "copiar":
		err = m.Copiar(false)
	case "restaurar":
		cs, _ := m.listarCopias()
		err = m.Restaurar(cs[0].Nome, livre)
	case "apagar":
		err = m.ApagarProjeto("alfa", livre)
	}
	fmt.Println("acabou", err)
	os.Exit(0)
}

// O compasso é derrubado em vários instantes de cada operação, com o programa de verdade; a abertura seguinte tem de achar
// a memória como estava ou terminar o que foi decidido.
func TestMemoriaRealInterrompida(t *testing.T) {
	if os.Getenv("COMPASSO_MEMORIA_REAL") != "1" {
		t.Skip("só com COMPASSO_MEMORIA_REAL=1")
	}
	ctx, cancelar := context.WithTimeout(context.Background(), 100*time.Second)
	defer cancelar()
	home, _, _ := perfilFalso(t)
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	modelo := filepath.Join(home, "modelo")
	m := memoriaReal(modelo, func(map[string]any) {})
	defer m.Parar(false)
	rodar := func(m *memoria, args ...string) (string, error) {
		var s bytes.Buffer
		err := m.comando(ctx, m.dados, &s, args...).Run()
		return s.String(), err
	}
	por := func(m *memoria, slug, nome, texto string) {
		if s, err := rodar(m, "write-page", "--workspace", "default", "--project", slug, "--path", nome, "--body", texto); err != nil {
			t.Error(err, s)
		}
	}
	for slug, palavra := range map[string]string{"alfa": palavraAlfa, "beta": palavraBeta} {
		if _, e := m.Preparar(ctx, "", home, slug); e.Modo != "nossa" {
			t.Fatal(e)
		}
		for i := range 8 {
			por(m, slug, fmt.Sprintf("decisions/n%d.md", i), "# "+palavra+"\n"+strings.Repeat(uuid.NewString()+" ", 500))
		}
	}
	if err := m.Copiar(false); err != nil {
		t.Fatal(err)
	}
	por(m, "beta", "decisions/depois.md", "# depois\nmelancia8beta")
	m.Parar(false)

	var mu sync.Mutex
	fins := map[string]int{}
	rodada := func(oque string, espera time.Duration) {
		casa := filepath.Join(home, fmt.Sprint(oque, espera.Milliseconds()))
		if err := andar(modelo, func(string) bool { return false }, func(rel string) error {
			return copiarArquivo(filepath.Join(modelo, rel), filepath.Join(casa, rel))
		}); err != nil {
			t.Error(err)
			return
		}
		c := exec.Command(os.Args[0])
		c.Env = append(os.Environ(), "MEMORIA_INTERROMPER="+oque, "MEMORIA_CASA="+casa)
		saida, err := c.StdoutPipe()
		if err = errors.Join(err, c.Start()); err != nil {
			t.Error(err)
			return
		}
		linhas := bufio.NewScanner(saida)
		linhas.Scan()
		time.Sleep(espera) // o instante da queda é o que se varia
		_ = c.Process.Kill()
		fim := "derrubado"
		if linhas.Scan() {
			fim = linhas.Text()
		}
		_ = c.Wait()

		m := memoriaReal(casa, func(map[string]any) {})
		defer m.Parar(false)
		m.Retomar()
		if _, e := m.Preparar(ctx, "", home, "beta"); e.Modo != "nossa" {
			t.Error(oque, espera, "não abriu:", e)
			return
		}
		raiz := filepath.Dir(m.dados)
		ps, err := m.listar(ctx)
		tem := map[string]int{}
		for _, p := range ps {
			tem[p.Nome] = p.Paginas
		}
		cs, _ := m.listarCopias()
		alfa, depois := ondeEsta(t, raiz, palavraAlfa) != nil, ondeEsta(t, m.dados, "melancia8beta") != nil
		ok := err == nil && !existe(m.aoLado().dados) && !existe(m.pastaVelha()) && !existe(m.arqTroca())
		switch oque {
		case "apagar": // ou nada, ou tudo
			ok = ok && tem["beta"] == 10 && depois && (alfa && tem["alfa"] == 9 && len(cs) == 1 || !alfa && tem["alfa"] == 0 && len(cs) == 0)
			fim += fmt.Sprint(" / alfa ficou: ", alfa)
		case "restaurar": // ou a de agora, ou a da cópia
			ok = ok && tem["alfa"] == 9 && (depois && tem["beta"] == 10 || !depois && tem["beta"] == 9 && len(cs) == 2)
			fim += fmt.Sprint(" / restaurou: ", !depois)
		case "copiar":
			ok = ok && tem["alfa"] == 9 && tem["beta"] == 10
			for _, x := range cs {
				ok = ok && desempacotar(filepath.Join(m.pastaCopias(), x.Nome), filepath.Join(casa, "aberta", x.Nome)) == nil
			}
			fim += fmt.Sprint(" / cópias: ", len(cs))
		}
		por(m, "beta", "decisions/nova.md", "# nova") // e grava de novo
		mu.Lock()
		defer mu.Unlock()
		fins[oque+": "+fim]++
		if !ok {
			t.Errorf("%s aos %s: %v, alfa %v, depois %v, cópias %v, %v", oque, espera, tem, alfa, depois, cs, err)
		}
	}
	vagas := make(chan struct{}, 4)
	var todas sync.WaitGroup
	for oque, passo := range map[string]time.Duration{"apagar": 180, "restaurar": 180, "copiar": 60} {
		for i := range 14 {
			todas.Go(func() {
				vagas <- struct{}{}
				defer func() { <-vagas }()
				rodada(oque, time.Duration(i)*passo*time.Millisecond)
			})
		}
	}
	todas.Wait()
	for f, n := range fins {
		t.Log(n, "x", f)
	}
}

// Com a memória de agora ilegível, a cópia boa entra do mesmo jeito, e a estragada fica guardada inteira.
func TestMemoriaRestaurarPorCimaDaEstragada(t *testing.T) {
	c := novaCenaMemoria(t)
	c.guardar()
	c.pronta()
	if err := c.m.Copiar(false); err != nil {
		t.Fatal(err)
	}
	boa := c.nomesCopias()
	const lixo = "isto não é um banco"
	for _, suf := range []string{"-wal", "-shm"} {
		if err := removerSeHouver(c.m.banco() + suf); err != nil {
			t.Fatal(err)
		}
	}
	escrever(t, c.m.banco(), lixo)
	escrever(t, filepath.Join(c.m.dados, "wiki", "pagina-beta"), "de depois da cópia")
	if err := c.m.Copiar(false); err == nil || c.m.aviso() == "" {
		t.Fatal("a cópia da estragada deveria falhar")
	}
	if err := c.trocando(func() error { return c.m.Restaurar(boa[0], livre) }); err != nil {
		t.Fatal(err)
	}
	c.nossa()
	c.semRestos()
	if c.linha("") != 1 || conteudo(t, filepath.Join(c.m.dados, "wiki", "pagina-beta")) != palavraBeta || c.m.aviso() != "" {
		t.Fatal("a cópia boa não entrou:", c.m.aviso())
	}
	guardadas := regOk(filepath.Glob(filepath.Join(c.m.pastaCopias(), "estragada-*")))(t)
	if len(guardadas) != 1 || conteudo(t, filepath.Join(guardadas[0], "db", "memory.sqlite")) != lixo ||
		conteudo(t, filepath.Join(guardadas[0], "wiki", "pagina-beta")) != "de depois da cópia" || ondeEsta(t, guardadas[0], tokenFalso) != nil {
		t.Fatal("a estragada não ficou guardada:", guardadas)
	}
	if ns := c.nomesCopias(); !slices.Equal(ns, boa) {
		t.Fatal("ela entrou na lista de cópias:", ns)
	}
	if err := c.trocando(func() error { return c.m.ApagarTudo(livre) }); err != nil || existe(guardadas[0]) {
		t.Fatal("apagar tudo a deixou:", err)
	}
}

func TestBancoEstragado(t *testing.T) {
	dir := t.TempDir()
	foto := func(b []byte, para string) error {
		arq := filepath.Join(dir, "banco.db")
		_ = os.Remove(arq)
		escrever(t, arq, string(b))
		return regFoto(arq, filepath.Join(dir, para))
	}
	r := regOk(abrirRegistro(filepath.Join(dir, "bom.db")))(t)
	regOk(r.db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"))(t)
	r.Fechar()
	bom := []byte(conteudo(t, filepath.Join(dir, "bom.db")))
	meio := slices.Clone(bom)
	for i := 4096; i < len(meio); i++ {
		meio[i] = 0xff
	}
	for nome, c := range map[string]struct {
		err       error
		estragado bool
	}{
		"bom":             {foto(bom, "a"), false},
		"outra coisa":     {foto([]byte(strings.Repeat("lixo ", 1000)), "b"), true},
		"meio estragado":  {foto(meio, "c"), true},
		"sem onde gravar": {foto(bom, `não há\d`), false},
	} {
		if regEstragado(c.err) != c.estragado || (c.err == nil) != (nome == "bom") {
			t.Errorf("%s: %v", nome, c.err)
		}
	}
}
