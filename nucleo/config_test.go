package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

const bypass = "--dangerously-skip-permissions"

func (b *bancada) lerConfig() (int, string) {
	b.t.Helper()
	r, err := http.Get(b.srv.URL + "/api/config")
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	return r.StatusCode, strings.TrimSpace(string(x))
}

func (b *bancada) mudar(corpo string) (int, string) {
	b.t.Helper()
	r, err := http.Post(b.srv.URL+"/api/config", "application/json", strings.NewReader(corpo))
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	x, _ := io.ReadAll(r.Body)
	return r.StatusCode, strings.TrimSpace(string(x))
}

func TestConfig(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	arq := filepath.Join(b.n.Casa, ".compasso", "dev", "config.json")
	const prazo = `,"pergunta_prazo_ligado":true,"pergunta_prazo_s":1800,"abrir_missao_em":"terminais"}`
	const ligado, desligado = `{"bypass_orquestrador":true` + prazo, `{"bypass_orquestrador":false` + prazo
	quer := func(cod int, corpo string, c int, texto string) {
		t.Helper()
		if cod != c || corpo != texto {
			t.Fatalf("%d %q, quero %d %q", cod, corpo, c, texto)
		}
	}
	lido := func(texto string) {
		t.Helper()
		cod, corpo := b.lerConfig()
		quer(cod, corpo, 200, texto)
	}

	lido(ligado) // sem arquivo
	cod, corpo := b.mudar(desligado)
	quer(cod, corpo, 200, desligado)
	lido(desligado)
	cod, corpo = b.mudar(`{}`)
	quer(cod, corpo, 200, desligado)

	// o campo de outra versão continua no arquivo, e o BOM do Bloco de Notas não estraga nada
	escrever(t, arq, "\ufeff"+`{"bypass_orquestrador":false,"tema":{"a":1}}`)
	lido(desligado)
	cod, corpo = b.mudar(ligado)
	quer(cod, corpo, 200, ligado)
	var m map[string]any
	if err := lerJSON(arq, &m); err != nil || fmt.Sprint(m) != "map[abrir_missao_em:terminais bypass_orquestrador:true pergunta_prazo_ligado:true pergunta_prazo_s:1800 tema:map[a:1]]" {
		t.Fatal(err, m)
	}

	// validação: nada é gravado
	antes := conteudo(t, arq)
	for corpo, erro := range map[string]string{
		`{"outro":1}`:                             "campo desconhecido: outro",
		`{"Bypass_Orquestrador":false}`:           "campo desconhecido: Bypass_Orquestrador",
		`{"bypass_orquestrador":"nao"}`:           "bypass_orquestrador: esperava true ou false",
		`{"bypass_orquestrador":null}`:            "bypass_orquestrador: esperava true ou false",
		`{"bypass_orquestrador":false,"outro":1}`: "campo desconhecido: outro",
		`{"pergunta_prazo_ligado":1}`:             "pergunta_prazo_ligado: esperava true ou false",
		`{"pergunta_prazo_s":9}`:                  "pergunta_prazo_s: esperava um número inteiro de segundos, de 10 a 86400",
		`{"pergunta_prazo_s":86401}`:              "pergunta_prazo_s: esperava",
		`{"pergunta_prazo_s":10.5}`:               "pergunta_prazo_s: esperava",
		`{"pergunta_prazo_s":"60"}`:               "pergunta_prazo_s: esperava",
		`{"pergunta_prazo_s":null}`:               "pergunta_prazo_s: esperava",
		`{"abrir_missao_em":"mapa"}`:              "abrir_missao_em: esperava terminais, conversa ou ultima",
		`{"abrir_missao_em":""}`:                  "abrir_missao_em: esperava",
		`{"abrir_missao_em":null}`:                "abrir_missao_em: esperava",
		`{"abrir_missao_em":1}`:                   "abrir_missao_em: esperava",
		`null`:                                    "esperava um objeto JSON",
		`[1]`:                                     "JSON inválido",
		`{`:                                       "JSON inválido",
	} {
		if cod, resp := b.mudar(corpo); cod != 400 || !strings.HasPrefix(resp, erro) {
			t.Fatalf("%s: %d %q", corpo, cod, resp)
		}
	}
	if conteudo(t, arq) != antes {
		t.Fatal("o pedido recusado gravou:", conteudo(t, arq))
	}

	// valor errado no arquivo: padrão, sem mexer nele
	escrever(t, arq, `{"bypass_orquestrador":"nao"}`)
	lido(ligado)

	// prazo: os limites valem; fora deles no arquivo, o padrão
	for _, s := range []int{10, 86400} {
		cod, corpo = b.mudar(fmt.Sprintf(`{"pergunta_prazo_ligado":false,"pergunta_prazo_s":%d}`, s))
		if c := b.n.config(); cod != 200 || c.PerguntaPrazoLigado || c.PerguntaPrazoS != s {
			t.Fatal(cod, corpo, c)
		}
	}
	escrever(t, arq, `{"pergunta_prazo_s":5}`)
	lido(ligado)

	// como a missão abre: os três valores; outro no arquivo, o padrão
	for _, v := range []string{"conversa", "ultima", "terminais"} {
		cod, corpo = b.mudar(fmt.Sprintf(`{"abrir_missao_em":%q}`, v))
		if c := b.n.config(); cod != 200 || c.AbrirMissaoEm != v {
			t.Fatal(cod, corpo, c)
		}
	}
	escrever(t, arq, `{"abrir_missao_em":"mapa"}`)
	lido(ligado)

	// estragado: padrões, o arquivo fica como estava; ao gravar, é guardado ao lado
	for _, ruim := range []string{`{"bypass_orquestrador":false,`, `null`, ``} {
		escrever(t, arq, ruim)
		lido(ligado)
		if conteudo(t, arq) != ruim {
			t.Fatal("a leitura mexeu no arquivo")
		}
	}
	escrever(t, arq, "lixo do dono")
	cod, corpo = b.mudar(desligado)
	quer(cod, corpo, 200, desligado)
	guardados, _ := filepath.Glob(arq + ".estragado-*")
	if len(guardados) != 1 || conteudo(t, guardados[0]) != "lixo do dono" {
		t.Fatal(guardados)
	}
}

// Pedidos ao mesmo tempo: cada um grava o seu campo e nenhum some.
func TestConfigConcorrente(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Add(2)
		go func() {
			defer wg.Done()
			if _, err := b.n.mudarConfig(map[string]json.RawMessage{fmt.Sprintf("x%d", i): json.RawMessage("1")}); err != nil {
				t.Error(err)
			}
		}()
		go func() {
			defer wg.Done()
			if cod, corpo := b.mudar(`{"bypass_orquestrador":false}`); cod != 200 {
				t.Error(cod, corpo)
			}
		}()
	}
	wg.Wait()
	m, err := b.n.camposConfig()
	if err != nil || len(m) != 21 || b.n.config().BypassOrquestrador {
		t.Fatal(err, len(m), m)
	}
}

// O orquestrador segue a configuração na abertura e na reabertura; o ajudante é sempre em bypass.
func TestConfigBypassOrquestrador(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	mudar := func(v bool) {
		t.Helper()
		if cod, corpo := b.mudar(fmt.Sprintf(`{"bypass_orquestrador":%t}`, v)); cod != 200 {
			t.Fatal(cod, corpo)
		}
	}
	abrir := func() (r respostaOrq) {
		t.Helper()
		cod, corpo := b.post("/api/orquestrador", pedidoOrq{Projeto: b.projeto})
		if err := json.Unmarshal([]byte(corpo), &r); cod != 200 || err != nil {
			t.Fatal(cod, corpo)
		}
		if cod, corpo := b.ola(r.WS, r.Agente, b.processo(r.Agente)); cod != 200 {
			t.Fatal(cod, corpo)
		}
		return r
	}

	mudar(false)
	r := abrir()
	if slices.Contains(r.Comando.Args, bypass) || !slices.Contains(r.Comando.Args, "-n") {
		t.Fatalf("abertura sem bypass: %q", r.Comando.Args)
	}
	orq := conectar(t, b.srv.URL, b.projeto, fmt.Sprint(r.Agente))
	b.ate(r.WS, b.delegar(orq, "Olhar"), "vivo")
	b.mu.Lock()
	aj := b.cmds[len(b.cmds)-1].Args
	b.mu.Unlock()
	if !slices.Contains(aj, bypass) {
		t.Fatalf("ajudante sem bypass: %q", aj)
	}
	b.sessao(r.WS, r.Agente, "s-1", "startup")

	for _, v := range []bool{true, false} {
		b.encerrar(r.WS, r.Agente)
		mudar(v)
		r2 := abrir()
		if r2.Comando.Args[0] != "--resume" || slices.Contains(r2.Comando.Args, bypass) != v {
			t.Fatalf("reabertura com %t: %q", v, r2.Comando.Args)
		}
	}
}
