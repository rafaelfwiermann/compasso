package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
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

// computador de mentira, de 16 GB e folgado: nenhum teste depende da máquina
func folgada() (Amostra, error) { return Amostra{Livre: 12 * gb, Total: 16 * gb}, nil }

func TestConfig(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Medir = folgada })
	arq := filepath.Join(b.n.Casa, ".compasso", "dev", "config.json")
	const prazo = `,"pergunta_prazo_ligado":true,"pergunta_prazo_s":1800,"abrir_missao_em":"terminais",` +
		`"fila_ligada":true,"fila_memoria_pct":10,"fila_processador_pct":60,"fila_aviso_s":900,"limite_continuar":true,"limite_avisar":true,"memoria_ligada":true,"colar_imagem":"arquivo",` +
		`"uso_ligado":true,"uso_a_cada_min":5,"uso_teto_5h_pct":90,"uso_teto_semana_pct":90,"ajudante_permissao":"recusar","f5_reorganiza":true,"projeto_retomar":true,` +
		`"claude_ligado":true,"ias_ordem":["claude","codex","antigravity"],"claude_permissao":"bypass","claude_verbose":false,"claude_idioma":"padrao",` +
		`"claude_compactar":"automatico","claude_assinar":true,"claude_barra_5h":true,"claude_barra_semana":true,"claude_barra_fable":false,` +
		`"claude_ultimo_padrao":false}`
	const ligado, desligado = `{"bypass_orquestrador":true` + prazo, `{"bypass_orquestrador":false` + prazo
	modelos, _ := json.Marshal(modelosPadrao) // vão na resposta, mas não se mudam por aqui
	quer := func(cod int, corpo string, c int, texto string) {
		t.Helper()
		texto = strings.TrimSuffix(texto, "}") + `,"claude_modelos":` + string(modelos) + "}"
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
	escrever(t, arq, "\ufeff"+`{"bypass_orquestrador":false,"claude_permissao":"bypass","tema":{"a":1}}`)
	lido(desligado)
	cod, corpo = b.mudar(ligado)
	quer(cod, corpo, 200, ligado)
	var m map[string]any
	if err := lerJSON(arq, &m); err != nil || fmt.Sprint(m) != "map[abrir_missao_em:terminais ajudante_permissao:recusar bypass_orquestrador:true "+
		"claude_assinar:true claude_barra_5h:true claude_barra_fable:false claude_barra_semana:true claude_compactar:automatico claude_idioma:padrao "+
		"claude_ligado:true claude_permissao:bypass claude_ultimo_padrao:false claude_verbose:false colar_imagem:arquivo f5_reorganiza:true fila_aviso_s:900 fila_ligada:true "+
		"fila_memoria_pct:10 fila_processador_pct:60 ias_ordem:[claude codex antigravity] limite_avisar:true limite_continuar:true memoria_ligada:true pergunta_prazo_ligado:true pergunta_prazo_s:1800 projeto_retomar:true tema:map[a:1] "+
		"uso_a_cada_min:5 uso_ligado:true uso_teto_5h_pct:90 uso_teto_semana_pct:90]" {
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
		`{"fila_ligada":1}`:                       "fila_ligada: esperava true ou false",
		`{"fila_memoria_pct":4}`:                  "fila_memoria_pct: esperava um número inteiro de %, de 5 a 50",
		`{"fila_memoria_pct":51}`:                 "fila_memoria_pct: esperava",
		`{"fila_memoria_pct":10.5}`:               "fila_memoria_pct: esperava",
		`{"fila_processador_pct":49}`:             "fila_processador_pct: esperava um número inteiro de %, de 50 a 100",
		`{"fila_processador_pct":101}`:            "fila_processador_pct: esperava",
		`{"fila_aviso_s":59}`:                     "fila_aviso_s: esperava um número inteiro de segundos, de 60 a 86400",
		`{"fila_aviso_s":86401}`:                  "fila_aviso_s: esperava",
		`{"fila_aviso_s":null}`:                   "fila_aviso_s: esperava",
		`{"limite_continuar":"sim"}`:              "limite_continuar: esperava true ou false",
		`{"limite_continuar":null}`:               "limite_continuar: esperava",
		`{"limite_avisar":0}`:                     "limite_avisar: esperava true ou false",
		`{"memoria_ligada":"sim"}`:                "memoria_ligada: esperava true ou false",
		`{"memoria_ligada":null}`:                 "memoria_ligada: esperava",
		`{"colar_imagem":"sim"}`:                  "colar_imagem: esperava arquivo ou area",
		`{"colar_imagem":null}`:                   "colar_imagem: esperava",
		`{"uso_ligado":"sim"}`:                    "uso_ligado: esperava true ou false",
		`{"uso_a_cada_min":4}`:                    "uso_a_cada_min: esperava um número inteiro de minutos, de 5 a 60",
		`{"uso_a_cada_min":61}`:                   "uso_a_cada_min: esperava",
		`{"uso_teto_5h_pct":49}`:                  "uso_teto_5h_pct: esperava um número inteiro de %, de 50 a 100",
		`{"uso_teto_5h_pct":101}`:                 "uso_teto_5h_pct: esperava",
		`{"uso_teto_semana_pct":49}`:              "uso_teto_semana_pct: esperava um número inteiro de %, de 50 a 100",
		`{"uso_teto_semana_pct":90.5}`:            "uso_teto_semana_pct: esperava",
		`{"ajudante_permissao":"sim"}`:            "ajudante_permissao: esperava recusar ou esperar",
		`{"ajudante_permissao":null}`:             "ajudante_permissao: esperava",
		`{"f5_reorganiza":"sim"}`:                 "f5_reorganiza: esperava true ou false",
		`{"projeto_retomar":null}`:                "projeto_retomar: esperava true ou false",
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
	escrever(t, arq, `{"abrir_missao_em":"mapa","colar_imagem":"nada"}`)
	lido(ligado)
	for _, v := range []string{"area", "arquivo"} {
		if cod, corpo = b.mudar(fmt.Sprintf(`{"colar_imagem":%q}`, v)); cod != 200 || b.n.config().ColarImagem != v {
			t.Fatal(cod, corpo)
		}
	}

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
	if err != nil || len(m) != 22 || // e o claude_permissao, que se separa do orquestrador na primeira mudança dele
		b.n.config().BypassOrquestrador {
		t.Fatal(err, len(m), m)
	}
}

// A fila vem ligada: sem arquivo ou sem o campo, liga; quem gravou desligada continua com a escolha dele.
func TestConfigFilaPadraoEEscolhaGravada(t *testing.T) {
	n := NovoNucleo()
	n.Casa = t.TempDir()
	if !n.config().FilaLigada {
		t.Fatal("sem arquivo")
	}
	for arquivo, ligada := range map[string]bool{`{"fila_memoria_pct":20}`: true, `{"fila_ligada":false}`: false} {
		escreverArq(t, n.arqConfig(), arquivo)
		if n.config().FilaLigada != ligada {
			t.Fatalf("%s: quero %t", arquivo, ligada)
		}
	}
}

// Os campos da fila: os limites valem, gravam e voltam.
func TestConfigFila(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) { n.Medir = folgada })
	for _, q := range []Config{
		{FilaLigada: true, FilaMemoriaPct: 5, FilaProcessadorPct: 50, FilaAvisoS: 60},
		{FilaMemoriaPct: 50, FilaProcessadorPct: 100, FilaAvisoS: 86400},
	} {
		cod, corpo := b.mudar(fmt.Sprintf(`{"fila_ligada":%t,"fila_memoria_pct":%d,"fila_processador_pct":%d,"fila_aviso_s":%d}`,
			q.FilaLigada, q.FilaMemoriaPct, q.FilaProcessadorPct, q.FilaAvisoS))
		c := b.n.config()
		if cod != 200 || c.FilaLigada != q.FilaLigada || c.FilaMemoriaPct != q.FilaMemoriaPct ||
			c.FilaProcessadorPct != q.FilaProcessadorPct || c.FilaAvisoS != q.FilaAvisoS {
			t.Fatal(cod, corpo, c)
		}
	}
}

// Lido a cada 5 s, o arquivo estragado vai para o log uma vez; consertado e estragado de novo, outra.
func TestConfigEstragadoNaoEncheOLog(t *testing.T) {
	n := NovoNucleo()
	n.Casa, n.Medir = t.TempDir(), folgada
	arq := n.arqConfig()
	linhas := func() int {
		b, _ := os.ReadFile(arqLog(n.Casa, time.Now()))
		return strings.Count(string(b), `"ev":"config"`)
	}
	for i, texto := range []string{`{`, `{"fila_aviso_s":1,"fila_memoria_pct":0}`} {
		escrever(t, arq, texto)
		for range 5 {
			n.config()
		}
		if l := linhas(); l != i+1 {
			t.Fatal(texto, l)
		}
	}
	escrever(t, arq, `{}`)
	n.config()
	escrever(t, arq, `{`)
	n.config()
	n.config()
	if l := linhas(); l != 3 {
		t.Fatal(l)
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
