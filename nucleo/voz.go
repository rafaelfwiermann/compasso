package main

// A voz: o app grava o que o dono fala, o servidor manda ao Whisper do Groq e devolve o texto limpo. O áudio vive só na
// memória; a chave é a de chave_servico.go; nada é repetido sozinho; e o log leva só o caso da falha, nunca a chave, o áudio,
// o texto ou a resposta do serviço.
//
// O formato, conferido em 26/12/2026:
//   - pedido e resposta: https://console.groq.com/docs/speech-to-text (multipart; verbose_json traz os trechos)
//   - erros: https://console.groq.com/docs/errors; 429 e retry-after: https://console.groq.com/docs/rate-limits
//   - limite de gasto (400, blocked_api_access): https://console.groq.com/docs/spend-limits

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime/multipart"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// o voz_servico
const vozDesligada, vozGroq, vozClaude = "desligada", "groq", "claude"

const (
	chaveDaVoz = "voz-groq" // o nome do arquivo dela
	// shortcut: a lista é fixa; outro modelo do Groq entra aqui e em app/src/comum/config.ts
	modeloVozPreciso, modeloVozRapido = "whisper-large-v3", "whisper-large-v3-turbo"
	// 5 minutos em opus a 32 kbps, como o app grava, dão 1,2 MB
	vozMaxAudio = 2 << 20
	// shortcut: a duração é a que o app diz (o webm do MediaRecorder não a traz no cabeçalho), e quem segura de verdade é o
	// teto de bytes; ler os blocos do webm se outro, que não o app, passar a mandar áudio. A folga é a do parar de gravar
	vozMaxDuracao  = 5*time.Minute + 5*time.Second
	vozMaxResposta = 1 << 20
	// o prompt do Whisper aceita até 224 tokens; 600 letras de português cabem neles
	maxVocabulario    = 600
	vocabularioPadrao = "Ditado em português do Brasil com termos técnicos em inglês: commit, branch, merge, push, build, " +
		"deploy, task, prompt, Claude Code, compasso, TypeScript, SQL."
)

// teclasDeVoz: as de função que nem o app (F5, F6), nem o Windows (F1, F10) nem o costume (F3, F11, F12) já usam.
var teclasDeVoz = []string{"F2", "F4", "F7", "F8", "F9"}

// voz: os endereços e o prazo; o teste os troca.
type voz struct {
	transcrever, testar string // testar: GET que só confere a chave, sem áudio e sem custo
	prazo               time.Duration
}

func vozPadrao() voz {
	return voz{prazo: 30 * time.Second, transcrever: "https://api.groq.com/openai/v1/audio/transcriptions",
		testar: "https://api.groq.com/openai/v1/models"}
}

// respostaVoz: sem Caso, o Texto é o que foi falado. Caso "nada" não é erro. A tela decide pelo Caso e mostra o Motivo.
type respostaVoz struct {
	Texto   string `json:"texto,omitempty"`
	Caso    string `json:"caso,omitempty"`
	Motivo  string `json:"motivo,omitempty"`
	EsperaS int    `json:"espera_s,omitempty"` // no limite: daqui a quanto tentar de novo
	codigo  int    // o do serviço, para o log
}

func falhou(caso, motivo string) respostaVoz { return respostaVoz{Caso: caso, Motivo: motivo} }

var vozGrande = falhou("grande", "Gravação grande demais.")

// falhaDoGroq: do corpo de um erro só se lê o código, e nada dele vai para a resposta ou o log.
func falhaDoGroq(cod int, cabecalho http.Header, corpo []byte) respostaVoz {
	var e struct{ Error struct{ Code, Type string } }
	_ = json.Unmarshal(corpo, &e)
	var r respostaVoz
	switch {
	case cod == http.StatusUnauthorized:
		r = falhou("recusada", "O Groq recusou a chave. Confira em Configurações > Ditado.")
	case cod == http.StatusForbidden:
		r = falhou("recusada", "O Groq não deu permissão a esta chave. Confira em Configurações > Ditado.")
	case cod == http.StatusTooManyRequests:
		r = falhou("limite", "Limite do Groq atingido. Tente de novo daqui a pouco.")
		if s, err := strconv.ParseFloat(cabecalho.Get("retry-after"), 64); err == nil && s > 0 {
			r.EsperaS = int(math.Ceil(min(s, 24*60*60)))
			r.Motivo = fmt.Sprintf("Limite do Groq atingido. Tente de novo em %d s.", r.EsperaS)
		}
	case cod == http.StatusBadRequest && (e.Error.Code == "blocked_api_access" || e.Error.Type == "blocked_api_access"):
		r = falhou("gasto", "O limite de gasto que você definiu no Groq foi atingido.")
	case cod == http.StatusRequestEntityTooLarge:
		r = vozGrande
	case cod == http.StatusRequestTimeout || cod >= 500 || cod == 498: // 498: sem vaga, só do Groq
		r = falhou("servico", "O Groq está com problema agora. Tente de novo.")
	default:
		r = falhou("falhou", fmt.Sprintf("O Groq não aceitou o pedido (código %d).", cod))
	}
	r.codigo = cod
	return r
}

// pedir devolve o corpo de um 200. Falha nil = deu certo.
func (v voz) pedir(ctx context.Context, metodo, endereco, chave, tipo string, corpo []byte) ([]byte, *respostaVoz) {
	falha := func(r respostaVoz) ([]byte, *respostaVoz) { return nil, &r }
	comPrazo, cancelar := context.WithTimeout(ctx, v.prazo)
	defer cancelar()
	req, err := http.NewRequestWithContext(comPrazo, metodo, endereco, bytes.NewReader(corpo))
	if err != nil {
		return falha(falhou("falhou", "O endereço do Groq é inválido."))
	}
	req.Header.Set("Authorization", "Bearer "+chave)
	if tipo != "" {
		req.Header.Set("Content-Type", tipo)
	}
	resp, err := clienteSemRedirecionar.Do(req)
	var b []byte
	if err == nil {
		defer resp.Body.Close()
		b, err = io.ReadAll(io.LimitReader(resp.Body, vozMaxResposta+1))
	}
	switch {
	case ctx.Err() != nil: // o app desistiu, e a chamada caiu junto
		return falha(falhou("cancelado", "Cancelado."))
	case resp != nil && resp.StatusCode != http.StatusOK:
		return falha(falhaDoGroq(resp.StatusCode, resp.Header, b))
	case comPrazo.Err() != nil:
		return falha(falhou("prazo", "O Groq demorou demais. Tente de novo."))
	case err != nil:
		return falha(falhou("sem_rede", "Sem conexão com o Groq. A gravação está guardada até você tentar de novo ou cancelar."))
	case len(b) > vozMaxResposta:
		return falha(respostaIlegivel())
	}
	return b, nil
}

func respostaIlegivel() respostaVoz {
	return falhou("resposta", "A resposta do Groq não deu para entender. Tente de novo.")
}

// limparTexto: o texto vai para um terminal, onde um caractere de controle encerra o colar e uma quebra de linha envia.
func limparTexto(s string) string {
	return strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, s)), " ")
}

// lerFala tira o texto de um verbose_json, sem os trechos que o Whisper marca como silêncio (os cortes usuais dele): no
// silêncio ele inventa frases.
func lerFala(corpo []byte) respostaVoz {
	var r struct {
		Text     *string
		Segments []struct {
			Text         string
			NoSpeechProb float64 `json:"no_speech_prob"`
			AvgLogprob   float64 `json:"avg_logprob"`
		}
	}
	if json.Unmarshal(corpo, &r) != nil || r.Text == nil {
		return respostaIlegivel()
	}
	texto := *r.Text
	if r.Segments != nil {
		var b strings.Builder
		for _, s := range r.Segments {
			if s.NoSpeechProb <= 0.6 || s.AvgLogprob >= -1 {
				b.WriteString(s.Text)
			}
		}
		texto = b.String()
	}
	if texto = limparTexto(texto); texto == "" {
		return falhou("nada", "Não ouvi nada.")
	}
	return respostaVoz{Texto: texto}
}

// formularioDaFala: o multipart do pedido, montado na memória. O nome do arquivo é o que diz o formato ao serviço.
func formularioDaFala(audio []byte, modelo, vocabulario string) (corpo []byte, tipo string, err error) {
	var b bytes.Buffer
	f := multipart.NewWriter(&b)
	arq, err := f.CreateFormFile("file", "fala.webm")
	if err == nil {
		_, err = arq.Write(audio)
	}
	campos := [][2]string{{"model", modelo}, {"language", "pt"}, {"response_format", "verbose_json"}, {"prompt", vocabulario}}
	for _, c := range campos {
		if err == nil && c[1] != "" {
			err = f.WriteField(c[0], c[1])
		}
	}
	if err == nil {
		err = f.Close()
	}
	return b.Bytes(), f.FormDataContentType(), err
}

// chaveParaUsar: a chave do Groq, ou por que não dá para chamá-lo. Fora do groq, ninguém é chamado.
func (n *Nucleo) chaveParaUsar() (string, *respostaVoz) {
	falha := func(caso, motivo string) (string, *respostaVoz) {
		r := falhou(caso, motivo)
		return "", &r
	}
	if n.config().VozServico != vozGroq {
		return falha("desligada", "A voz pelo Groq está desligada: escolha o serviço em Configurações > Ditado.")
	}
	chave, err := n.chaveServico(chaveDaVoz)
	switch {
	case err != nil:
		return falha("chave", err.Error())
	case chave == "":
		return falha("sem_chave", "Cadastre a chave do Groq em Configurações > Ditado.")
	}
	return chave, nil
}

// transcrever: duracao e vocabulario são os do pedido. Cancelar ctx cancela a chamada.
func (n *Nucleo) transcrever(ctx context.Context, audio []byte, duracao time.Duration, vocabulario string) respostaVoz {
	chave, falha := n.chaveParaUsar()
	switch {
	case falha != nil:
		return *falha
	case duracao > vozMaxDuracao:
		return falhou("grande", "Gravação grande demais: o limite é de 5 minutos.")
	case duracao <= 0 || !bytes.HasPrefix(audio, []byte{0x1a, 0x45, 0xdf, 0xa3}): // o começo de todo webm
		return falhou("audio", "O áudio não veio no formato esperado. Grave de novo.")
	case utf8.RuneCountInString(vocabulario) > maxVocabulario:
		return falhou("vocabulario", fmt.Sprintf("O vocabulário passa de %d letras.", maxVocabulario))
	}
	corpo, tipo, err := formularioDaFala(audio, n.config().VozModelo, limparTexto(vocabulario))
	if err != nil {
		return falhou("falhou", "Não consegui montar o pedido ao Groq.")
	}
	resposta, falha := n.voz.pedir(ctx, http.MethodPost, n.voz.transcrever, chave, tipo, corpo)
	if falha != nil {
		return *falha
	}
	return lerFala(resposta)
}

// ---------- as rotas, só do app ----------

// pedidoFala é o que o app manda para transcrever.
type pedidoFala struct {
	Audio       string  `json:"audio"`       // webm/opus, em base64
	MS          int     `json:"ms"`          // quanto durou a gravação
	Vocabulario *string `json:"vocabulario"` // vale no lugar do das configurações
}

// lerFalado: o ler das outras rotas, com o teto do áudio em base64 e o erro na mão de quem chama.
func lerFalado(w http.ResponseWriter, r *http.Request, v any) error {
	return json.NewDecoder(http.MaxBytesReader(w, r.Body, int64(base64.StdEncoding.EncodedLen(vozMaxAudio))+16<<10)).Decode(v)
}

// transcreverHTTP: todo pedido é respondido com 200 e uma respostaVoz.
func (n *Nucleo) transcreverHTTP(w http.ResponseWriter, r *http.Request) {
	var p pedidoFala
	err := lerFalado(w, r, &p)
	var audio []byte
	if err == nil {
		audio, err = base64.StdEncoding.DecodeString(p.Audio)
	}
	var grande *http.MaxBytesError
	var resposta respostaVoz
	switch {
	case errors.As(err, &grande) || len(audio) > vozMaxAudio:
		resposta = vozGrande
	case err != nil:
		resposta = falhou("audio", "O áudio não chegou inteiro. Tente de novo.")
	default:
		vocabulario := n.config().VozVocabulario
		if p.Vocabulario != nil {
			vocabulario = *p.Vocabulario
		}
		resposta = n.transcrever(r.Context(), audio, time.Duration(p.MS)*time.Millisecond, vocabulario)
	}
	switch resposta.Caso {
	case "", "nada", "cancelado", "desligada":
	default:
		n.evento(n.Casa, map[string]any{"ev": "voz", "caso": resposta.Caso, "codigo": resposta.codigo})
	}
	responder(w, resposta, nil)
}

// chaveVozTela é o que a tela sabe da chave: se há, e nunca qual.
type chaveVozTela struct {
	TemChave bool   `json:"tem_chave"`
	Erro     string `json:"erro,omitempty"` // há uma gravada, e ela não abre
}

func (n *Nucleo) responderVoz(w http.ResponseWriter, err error) {
	chave, erro := n.chaveServico(chaveDaVoz)
	v := chaveVozTela{TemChave: chave != ""}
	if erro != nil {
		v.Erro = erro.Error()
	}
	responder(w, v, err)
}

func (n *Nucleo) vozHTTP(w http.ResponseWriter, _ *http.Request) { n.responderVoz(w, nil) }

func (n *Nucleo) gravarChaveVozHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Chave string `json:"chave"`
	}
	if !ler(w, r, &p) {
		return
	}
	n.responderVoz(w, n.gravarChaveServico(chaveDaVoz, p.Chave))
}

func (n *Nucleo) apagarChaveVozHTTP(w http.ResponseWriter, _ *http.Request) {
	n.responderVoz(w, n.apagarChaveServico(chaveDaVoz))
}

// testarChaveVozHTTP pergunta ao Groq se a chave gravada vale; nenhum áudio vai junto.
func (n *Nucleo) testarChaveVozHTTP(w http.ResponseWriter, r *http.Request) {
	chave, falha := n.chaveParaUsar()
	if falha == nil {
		_, falha = n.voz.pedir(r.Context(), http.MethodGet, n.voz.testar, chave, "", nil)
	}
	v := struct {
		OK     bool   `json:"ok"`
		Motivo string `json:"motivo,omitempty"`
	}{OK: falha == nil}
	if falha != nil {
		v.Motivo = falha.Motivo
	}
	responder(w, v, nil)
}
