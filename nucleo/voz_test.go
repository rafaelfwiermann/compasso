package main

// A voz contra um Groq de mentira nesta máquina, com áudio inventado: o que vai no pedido, o texto limpo, cada falha, a chave
// e o que não pode aparecer em lugar nenhum. A chave falsa é a do teste do decisor (chaveFalsa).

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	textoFalado  = "abre a gaveta secreta do cofre azul"
	marcaDoAudio = "AUDIO-INVENTADO-7f3a"
)

var audioTeste = append([]byte{0x1a, 0x45, 0xdf, 0xa3}, marcaDoAudio...)

type pedidoGroq struct {
	rota, chave, arquivo, audio string
	campos                      map[string]string
}

type groqFalso struct {
	mu       sync.Mutex
	pedidos  []pedidoGroq
	responde http.HandlerFunc
}

func (g *groqFalso) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := pedidoGroq{rota: r.Method + " " + r.URL.Path, chave: r.Header.Get("Authorization"), campos: map[string]string{}}
	if r.ParseMultipartForm(8<<20) == nil {
		for nome, v := range r.MultipartForm.Value {
			p.campos[nome] = v[0]
		}
		if f, h, err := r.FormFile("file"); err == nil {
			b, _ := io.ReadAll(f)
			p.arquivo, p.audio = h.Filename, string(b)
		}
	}
	_, _ = io.Copy(io.Discard, r.Body) // sem ler tudo, o servidor não percebe o cancelamento
	g.mu.Lock()
	g.pedidos = append(g.pedidos, p)
	responde := g.responde
	g.mu.Unlock()
	responde(w, r)
}

func (g *groqFalso) passaA(f http.HandlerFunc) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.responde = f
}

func (g *groqFalso) recebidos() []pedidoGroq {
	g.mu.Lock()
	defer g.mu.Unlock()
	return append([]pedidoGroq(nil), g.pedidos...)
}

func diz(cod int, corpo string, cabecalhos ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		for i := 0; i+1 < len(cabecalhos); i += 2 {
			w.Header().Set(cabecalhos[i], cabecalhos[i+1])
		}
		w.WriteHeader(cod)
		_, _ = io.WriteString(w, corpo)
	}
}

const falaBoa = `{"text":"x","segments":[{"text":" ` + textoFalado + `","no_speech_prob":0.01,"avg_logprob":-0.2}]}`

type cenaVoz struct {
	*bancada
	groq *groqFalso
}

// novaCenaVoz liga a voz pelo Groq de mentira e grava a chave falsa.
func novaCenaVoz(t *testing.T) cenaVoz {
	t.Helper()
	g := &groqFalso{responde: diz(200, falaBoa)}
	srv := httptest.NewServer(g)
	t.Cleanup(srv.Close)
	c := cenaVoz{novaBancada(t, t.TempDir(), t.TempDir(), func(n *Nucleo) {
		n.voz = voz{prazo: paciencia, transcrever: srv.URL + "/transcrever", testar: srv.URL + "/modelos"}
	}), g}
	c.ok("/api/config", map[string]any{"voz_servico": "groq"})
	c.ok("/api/voz/chave", map[string]any{"chave": chaveFalsa})
	return c
}

func (c cenaVoz) ok(rota string, corpo any) string {
	c.t.Helper()
	cod, texto := c.post(rota, corpo)
	if cod != 200 {
		c.t.Fatal(rota, cod, texto)
	}
	return strings.TrimSpace(texto)
}

func fala(ms int, audio []byte) map[string]any {
	return map[string]any{"audio": base64.StdEncoding.EncodeToString(audio), "ms": ms}
}

func (c cenaVoz) falar(pedido any) string {
	c.t.Helper()
	return c.ok("/api/voz/transcrever", pedido)
}

func dizIgual(t *testing.T, veio, quer string) {
	t.Helper()
	if veio != quer {
		t.Errorf("veio  %s\nqueria %s", veio, quer)
	}
}

func TestVozTranscreve(t *testing.T) {
	c := novaCenaVoz(t)
	dizIgual(t, c.falar(fala(3000, audioTeste)), `{"texto":"`+textoFalado+`"}`)
	p := c.groq.recebidos()[0]
	if p.rota != "POST /transcrever" || p.chave != "Bearer "+chaveFalsa || p.arquivo != "fala.webm" || p.audio != string(audioTeste) {
		t.Fatalf("%+v", p)
	}
	for campo, quer := range map[string]string{"model": "whisper-large-v3", "language": "pt", "response_format": "verbose_json", "prompt": vocabularioPadrao} {
		dizIgual(t, p.campos[campo], quer)
	}

	com := fala(3000, audioTeste)
	com["vocabulario"] = "Firebird\nuniGUI"
	c.falar(com)
	c.ok("/api/config", map[string]any{"voz_vocabulario": ""})
	c.falar(fala(3000, audioTeste))
	ps := c.groq.recebidos()
	dizIgual(t, ps[1].campos["prompt"], "Firebird uniGUI")
	if _, tem := ps[2].campos["prompt"]; tem {
		t.Error("vocabulário vazio não vai no pedido")
	}

	// controle e quebra de linha viram espaço: no terminal, um encerraria o colar e a outra enviaria
	c.groq.passaA(diz(200, `{"text":"","segments":[{"text":" um\u001b[201~\r\ndois\u009b\u2028três\u0000","no_speech_prob":0,"avg_logprob":0},
		{"text":" inventado no silêncio","no_speech_prob":0.9,"avg_logprob":-1.5},
		{"text":" baixo mas falado","no_speech_prob":0.9,"avg_logprob":-0.5},
		{"text":" ruim mas falado","no_speech_prob":0.1,"avg_logprob":-2}]}`))
	dizIgual(t, c.falar(fala(3000, audioTeste)), `{"texto":"um [201~ dois três baixo mas falado ruim mas falado"}`)

	const nada = `{"caso":"nada","motivo":"Não ouvi nada."}`
	for _, corpo := range []string{`{"text":""}`, `{"text":"Obrigado.","segments":[{"text":"Obrigado.","no_speech_prob":0.9,"avg_logprob":-1.5}]}`,
		`{"text":" \n ","segments":[]}`} {
		c.groq.passaA(diz(200, corpo))
		dizIgual(t, c.falar(fala(3000, audioTeste)), nada)
	}
}

func TestVozModelo(t *testing.T) {
	c := novaCenaVoz(t)
	c.falar(fala(3000, audioTeste))
	c.ok("/api/config", map[string]any{"voz_modelo": "whisper-large-v3-turbo"})
	c.falar(fala(3000, audioTeste))
	if cod, texto := c.post("/api/config", map[string]any{"voz_modelo": "whisper-inventado"}); cod != 400 {
		t.Error("modelo inventado:", cod, texto)
	}
	c.falar(fala(3000, audioTeste)) // o recusado não troca o que estava
	ps := c.groq.recebidos()
	for i, quer := range []string{"whisper-large-v3", "whisper-large-v3-turbo", "whisper-large-v3-turbo"} {
		dizIgual(t, ps[i].campos["model"], quer)
	}
}

func TestVozFalhas(t *testing.T) {
	c := novaCenaVoz(t)
	// o serviço ecoa a chave e o texto no erro: nada disso pode voltar
	eco := `{"error":{"message":"` + chaveFalsa + " " + textoFalado + `","type":"x"}}`
	var disse strings.Builder
	falha := func(responde http.HandlerFunc, quer string) {
		t.Helper()
		c.groq.passaA(responde)
		antes := len(c.groq.recebidos())
		veio := c.falar(fala(3000, audioTeste))
		disse.WriteString(veio)
		dizIgual(t, veio, quer)
		if n := len(c.groq.recebidos()) - antes; n != 1 {
			t.Error("pedidos ao Groq:", n, "(nada é repetido sozinho)")
		}
	}
	recusada := `{"caso":"recusada","motivo":"O Groq recusou a chave. Confira em Configurações \u003e Ditado."}`
	falha(diz(401, eco), recusada)
	falha(diz(403, eco), `{"caso":"recusada","motivo":"O Groq não deu permissão a esta chave. Confira em Configurações \u003e Ditado."}`)
	falha(diz(429, eco, "retry-after", "37"), `{"caso":"limite","motivo":"Limite do Groq atingido. Tente de novo em 37 s.","espera_s":37}`)
	falha(diz(429, eco, "retry-after", "1.2"), `{"caso":"limite","motivo":"Limite do Groq atingido. Tente de novo em 2 s.","espera_s":2}`)
	falha(diz(429, eco, "retry-after", "1e99"), `{"caso":"limite","motivo":"Limite do Groq atingido. Tente de novo em 86400 s.","espera_s":86400}`)
	for _, ruim := range []string{"", "amanhã", "-3", "NaN"} {
		falha(diz(429, eco, "retry-after", ruim), `{"caso":"limite","motivo":"Limite do Groq atingido. Tente de novo daqui a pouco."}`)
	}
	falha(diz(400, `{"error":{"code":"blocked_api_access"}}`), `{"caso":"gasto","motivo":"O limite de gasto que você definiu no Groq foi atingido."}`)
	falha(diz(400, eco), `{"caso":"falhou","motivo":"O Groq não aceitou o pedido (código 400)."}`)
	falha(diz(413, eco), `{"caso":"grande","motivo":"Gravação grande demais."}`)
	for _, cod := range []int{408, 498, 500, 503} {
		falha(diz(cod, eco), `{"caso":"servico","motivo":"O Groq está com problema agora. Tente de novo."}`)
	}
	// seguir o redirecionamento levaria o áudio a outro endereço
	falha(diz(302, eco, "Location", "/outro"), `{"caso":"falhou","motivo":"O Groq não aceitou o pedido (código 302)."}`)
	ilegivel := `{"caso":"resposta","motivo":"A resposta do Groq não deu para entender. Tente de novo."}`
	for _, corpo := range []string{"", "<html>" + textoFalado, `{"segments":[]}`, `{"text":1}`,
		`{"text":"` + strings.Repeat("a", vozMaxResposta) + `"}`} {
		falha(diz(200, corpo), ilegivel)
	}
	if s := disse.String(); strings.Contains(s, chaveFalsa) || strings.Contains(s, textoFalado) || strings.Contains(s, marcaDoAudio) {
		t.Error("a resposta de erro levou o que não podia:", s)
	}

	// sem rede
	c.n.voz.transcrever = "http://127.0.0.1:1/x"
	dizIgual(t, c.falar(fala(3000, audioTeste)),
		`{"caso":"sem_rede","motivo":"Sem conexão com o Groq. A gravação está guardada até você tentar de novo ou cancelar."}`)
}

// demora faz o Groq não responder até o pedido cair; chegou e caiu avisam o teste.
func demora() (f http.HandlerFunc, chegou, caiu chan struct{}) {
	chegou, caiu = make(chan struct{}, 1), make(chan struct{}, 1)
	return func(_ http.ResponseWriter, r *http.Request) {
		chegou <- struct{}{}
		<-r.Context().Done()
		caiu <- struct{}{}
	}, chegou, caiu
}

func TestVozDemora(t *testing.T) {
	c := novaCenaVoz(t)
	f, _, caiu := demora()
	c.groq.passaA(f)
	c.n.voz.prazo = 200 * time.Millisecond
	dizIgual(t, c.falar(fala(3000, audioTeste)), `{"caso":"prazo","motivo":"O Groq demorou demais. Tente de novo."}`)
	<-caiu
}

func TestVozCancelar(t *testing.T) {
	c := novaCenaVoz(t)
	f, chegou, caiu := demora()
	c.groq.passaA(f)
	ctx, cancelar := context.WithCancel(context.Background())
	corpo, _ := json.Marshal(fala(3000, audioTeste))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.srv.URL+"/api/voz/transcrever", bytes.NewReader(corpo))
	if err != nil {
		t.Fatal(err)
	}
	fim := make(chan struct{})
	go func() {
		defer close(fim)
		if r, err := http.DefaultClient.Do(req); err == nil {
			r.Body.Close()
		}
	}()
	<-chegou
	cancelar()
	select {
	case <-caiu:
	case <-time.After(paciencia):
		t.Fatal("o app desistiu, e a chamada ao Groq continuou")
	}
	<-fim
}

// O que se recusa antes de chamar, e quem nem chama.
func TestVozNaoChama(t *testing.T) {
	c := novaCenaVoz(t)
	formato := `{"caso":"audio","motivo":"O áudio não veio no formato esperado. Grave de novo."}`
	dizIgual(t, c.falar(map[string]any{}), `{"caso":"audio","motivo":"O áudio não veio no formato esperado. Grave de novo."}`)
	dizIgual(t, c.falar(map[string]any{"audio": "não é base64", "ms": 3000}), `{"caso":"audio","motivo":"O áudio não chegou inteiro. Tente de novo."}`)
	dizIgual(t, c.falar(fala(0, audioTeste)), formato)
	dizIgual(t, c.falar(fala(3000, nil)), formato)
	dizIgual(t, c.falar(fala(3000, []byte("RIFF....WAVE"))), formato)
	dizIgual(t, c.falar(fala(305001, audioTeste)), `{"caso":"grande","motivo":"Gravação grande demais: o limite é de 5 minutos."}`)
	grande := append(append([]byte{}, audioTeste...), make([]byte, vozMaxAudio)...)
	dizIgual(t, c.falar(fala(3000, grande)), `{"caso":"grande","motivo":"Gravação grande demais."}`)
	dizIgual(t, c.falar(fala(3000, append(grande, grande...))), `{"caso":"grande","motivo":"Gravação grande demais."}`)
	longo := fala(3000, audioTeste)
	longo["vocabulario"] = strings.Repeat("a", maxVocabulario+1)
	dizIgual(t, c.falar(longo),
		`{"caso":"vocabulario","motivo":"O vocabulário passa de 600 letras."}`)

	for _, servico := range []string{"desligada", "claude"} {
		c.ok("/api/config", map[string]any{"voz_servico": servico})
		const fora = `"A voz pelo Groq está desligada: escolha o serviço em Configurações \u003e Ditado."`
		dizIgual(t, c.falar(fala(3000, audioTeste)), `{"caso":"desligada","motivo":`+fora+`}`)
		dizIgual(t, c.ok("/api/voz/chave/testar", nil), `{"ok":false,"motivo":`+fora+`}`)
	}
	c.ok("/api/config", map[string]any{"voz_servico": "groq"})
	dizIgual(t, c.ok("/api/voz/chave/apagar", nil), `{"tem_chave":false}`)
	semChave := `"Cadastre a chave do Groq em Configurações \u003e Ditado."`
	dizIgual(t, c.falar(fala(3000, audioTeste)), `{"caso":"sem_chave","motivo":`+semChave+`}`)
	dizIgual(t, c.ok("/api/voz/chave/testar", nil), `{"ok":false,"motivo":`+semChave+`}`)
	if ps := c.groq.recebidos(); len(ps) != 0 {
		t.Fatalf("o Groq foi chamado: %+v", ps)
	}
}

func TestVozChave(t *testing.T) {
	c := novaCenaVoz(t)
	dizIgual(t, c.ok("/api/voz/chave/testar", nil), `{"ok":true}`)
	if ps := c.groq.recebidos(); len(ps) != 1 || ps[0].rota != "GET /modelos" || ps[0].chave != "Bearer "+chaveFalsa || ps[0].audio != "" {
		t.Fatalf("%+v", ps)
	}
	c.groq.passaA(diz(401, chaveFalsa))
	dizIgual(t, c.ok("/api/voz/chave/testar", nil), `{"ok":false,"motivo":"O Groq recusou a chave. Confira em Configurações \u003e Ditado."}`)
	if cod, _ := c.post("/api/voz/chave", map[string]any{"chave": "com espaço"}); cod != 400 {
		t.Error("texto que não parece chave:", cod)
	}
	b, err := os.ReadFile(c.n.arqChaveServico(chaveDaVoz))
	if err != nil || strings.Contains(string(b), "mentira") {
		t.Fatal("a chave não está cifrada:", err)
	}
	escrever(t, c.n.arqChaveServico(chaveDaVoz), "ZGUgb3V0cm8=") // a de outro computador
	if v := c.falar(fala(3000, audioTeste)); !strings.HasPrefix(v, `{"caso":"chave","motivo":"a chave gravada não abre`) {
		t.Error(v)
	}
	dizIgual(t, c.ok("/api/voz/chave/apagar", nil), `{"tem_chave":false}`)
	dizIgual(t, c.ok("/api/voz/chave/apagar", nil), `{"tem_chave":false}`)
}

// Depois de acertar, falhar e testar, nem a chave, nem o texto falado, nem o áudio estão em arquivo nenhum do compasso, do
// projeto ou da pasta temporária.
func TestVozNaoDeixaRastro(t *testing.T) {
	temp := t.TempDir()
	t.Setenv("TMP", temp)
	t.Setenv("TEMP", temp)
	c := novaCenaVoz(t)
	c.falar(fala(3000, audioTeste))
	for _, cod := range []int{401, 429, 500} {
		c.groq.passaA(diz(cod, chaveFalsa+" "+textoFalado))
		c.falar(fala(3000, audioTeste))
		c.ok("/api/voz/chave/testar", nil)
	}
	c.groq.passaA(diz(200, textoFalado))
	c.falar(fala(3000, audioTeste))

	logou := false
	for _, pasta := range []string{c.n.Casa, c.projeto, temp} {
		err := filepath.WalkDir(pasta, func(arq string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			b, err := os.ReadFile(arq)
			if err != nil {
				return nil // o banco aberto: o Windows deixa ler; o que não deixar não é nosso texto
			}
			logou = logou || bytes.Contains(b, []byte(`"caso":"recusada"`))
			for _, proibido := range []string{chaveFalsa, textoFalado, marcaDoAudio} {
				if bytes.Contains(b, []byte(proibido)) {
					t.Errorf("%s tem %q", arq, proibido)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if !logou {
		t.Error("a falha não foi para o log: a procura não olhou onde ele fica")
	}
}

// O mesmo cliente do decisor: o que o Groq mandar a mais não chega à resposta nem ao log.
func TestVozChaveNaoVazaPelaRede(t *testing.T) {
	c := novaCenaVoz(t)
	logado := escutarLog(t)
	var disse strings.Builder
	for _, molde := range moldesDeVazamento {
		c.groq.passaA(ecoaCru(t, molde))
		disse.WriteString(c.falar(fala(3000, audioTeste)))
		disse.WriteString(c.ok("/api/voz/chave/testar", nil))
	}
	if x := disse.String() + logado(); strings.Contains(x, chaveFalsa) {
		t.Fatal("a chave saiu:", x)
	}
}

func TestVozNaConfig(t *testing.T) {
	c := configPadrao
	if c.VozServico != "desligada" || c.VozTecla != "F9" || c.VozModo != "segurar" || len([]rune(c.VozVocabulario)) > maxVocabulario {
		t.Fatalf("de fábrica: %q %q %q", c.VozServico, c.VozTecla, c.VozModo)
	}
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	for campo, ruim := range map[string]any{"voz_servico": "openai", "voz_tecla": "F5", "voz_modo": "toque",
		"voz_vocabulario": strings.Repeat("á", maxVocabulario+1)} {
		if cod, corpo := b.post("/api/config", map[string]any{campo: ruim}); cod != 400 {
			t.Error(campo, cod, corpo)
		}
	}
	if cod, corpo := b.post("/api/config", map[string]any{"voz_vocabulario": strings.Repeat("á", maxVocabulario)}); cod != 200 {
		t.Error(cod, corpo)
	}
}

// A opção claude liga o /voice dele só na sessão; fora dela, os Claudes abrem como antes.
func TestVozDoClaude(t *testing.T) {
	for _, servico := range []string{"desligada", "groq"} {
		c := configPadrao
		c.VozServico = servico
		if s := opcoesClaude(c); s["voice"] != nil || s["language"] != nil {
			t.Error(servico, s)
		}
	}
	for idioma, quer := range map[string]string{"padrao": "portuguese", "pt": "portuguese", "en": "English", "es": "español"} {
		c := configPadrao
		c.VozServico, c.ClaudeIdioma, c.VozModo = "claude", idioma, "alternar"
		s := opcoesClaude(c)
		voz, _ := s["voice"].(map[string]any)
		if voz["enabled"] != true || voz["mode"] != "hold" || voz["autoSubmit"] != false || s["language"] != quer {
			t.Error(idioma, s)
		}
	}
}
