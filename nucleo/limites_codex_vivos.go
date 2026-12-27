package main

// O número vivo do Codex: ele grava quanto já se usou no arquivo da conversa, em CODEX_HOME\sessions, junto com cada resposta. Cada
// conta tem a pasta dela, e é a pasta que diz de quem é o número.
// Aqui: quais Codex o app abriu, a vigia da pasta enquanto houver um e a leitura do que cresceu. O arquivo tem a conversa
// inteira: dele só saem os números, e nenhum texto vai para log, erro ou banco. Formato interno dele, conferido no 0.180.0: o
// que não se entende é ignorado, e vale a leitura completa (limites.go).

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	maxLerCodex = 256 << 10              // por vez, do fim do arquivo; a linha dos números tem menos de 1 KB
	juntaCodex  = 200 * time.Millisecond // uma resposta vira uma leitura ou duas, e não vinte
	olhaCodex   = time.Second
	// o arquivo que se mostrou de fora e não para de crescer: a pergunta de quem usa custa processador
	olhaForaCodex = 10 * time.Second
	pausaCodex    = 5 * time.Second // parado por isso e voltando, quem escreve pode ser outro
	esperaPastaC  = time.Second     // a pasta das conversas só nasce na primeira
	// a conversa mexida há menos disso é olhada quando a vigia começa: o Codex pode já estar aberto e ter respondido
	recenteCodex = 10 * time.Minute
)

type codexAbertos struct {
	mu       sync.Mutex
	pids     map[int]codexAberto
	ctx      context.Context    // o das vigias
	parar    context.CancelFunc // as vigias; nil = paradas
	vigiadas map[string]bool    // as contas com vigia
	vez      int                // quantos já chegaram
}

type codexAberto struct {
	inicio time.Time
	soltar func() bool
}

// abertosCodexHTTP: POST /api/ia/codex/abertos, os Codex que o app tem abertos. Ele repete a lista quando o servidor volta. Quem
// avisa que um fechou é o Windows. shortcut: um codex.exe que só abre outro não é reconhecido, porque o arquivo é do filho;
// procurar os filhos se algum instalador fizer isso.
func (n *Nucleo) abertosCodexHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Projeto string `json:"projeto"`
		Pids    []int  `json:"pids"`
	}
	if !ler(w, r, &p) {
		return
	}
	if !filepath.IsAbs(p.Projeto) {
		responder(w, nil, erroCampo{"projeto", "esperava o caminho completo da pasta"})
		return
	}
	if !n.arquivoManda(p.Projeto) { // no projeto liberado os números podem ser de outro endereço
		for _, pid := range p.Pids {
			if err := n.abriuCodex(pid); err != nil { // já saiu, ou o pid não existe
				log.Printf("limite do Codex: %v", err)
			}
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (n *Nucleo) abriuCodex(pid int) error {
	ligado, c := n.uso.leitor.permitida(), &n.uso.codex
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ja := c.pids[pid]; ja || n.ctx.Err() != nil {
		return nil
	}
	h, err := procAdotar(pid, 0, time.Time{}, func(int) { n.fechouCodex(pid) })
	if err != nil {
		return err
	}
	if c.pids == nil {
		c.pids = map[int]codexAberto{}
	}
	c.pids[pid] = codexAberto{procHora(h.Inicio()), context.AfterFunc(n.ctx, h.Fechar)}
	c.vez++
	n.acertarVigia(ligado)
	return nil
}

func (n *Nucleo) fechouCodex(pid int) {
	c := &n.uso.codex
	c.mu.Lock()
	defer c.mu.Unlock()
	c.pids[pid].soltar()
	delete(c.pids, pid)
	n.acertarVigia(c.parar != nil)
}

// acertarVigia, com o mu do codex na mão: uma vigia por conta, só com um Codex aberto e a leitura dos limites ligada. A conta nova
// ganha a dela no próximo Codex que abrir; a tirada segue vigiada até o último fechar, e o leitor ignora o número dela.
func (n *Nucleo) acertarVigia(ligado bool) {
	c := &n.uso.codex
	switch quer := ligado && len(c.pids) > 0; {
	case quer:
		if c.parar == nil {
			c.ctx, c.parar = context.WithCancel(n.ctx)
			c.vigiadas = map[string]bool{}
		}
		for _, conta := range append([]string{usoCodex}, n.config().outrasContas(usoCodex)...) {
			if c.vigiadas[conta] {
				continue
			}
			c.vigiadas[conta] = true
			ctx, pasta := c.ctx, filepath.Join(n.pastaDaConta(separarConta(conta)), "sessions")
			n.fundo(func() { n.vigiarCodex(ctx, conta, pasta) })
		}
	case c.parar != nil:
		c.parar()
		c.parar = nil
	}
}

// donoCodex: quando abriu o Codex nosso que está entre os pids (false = nenhum é nosso), e quantos já chegaram.
func (n *Nucleo) donoCodex(pids []int) (desde time.Time, nosso bool, vez int) {
	c := &n.uso.codex
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, pid := range pids {
		if a, ok := c.pids[pid]; ok {
			return a.inicio, true, c.vez
		}
	}
	return time.Time{}, false, c.vez
}

// vigiarCodex: o aviso do Windows diz em que arquivo se mexeu, e a olhada confere o tamanho dos que já apareceram. As duas coisas porque o
// aviso de um arquivo que continua aberto só vem quando quem escreve força o disco, ou quando alguém, como o antivírus, o abre.
func (n *Nucleo) vigiarCodex(ctx context.Context, conta, pasta string) {
	avisos, acabou := make(chan []string), make(chan struct{})
	go func() { defer close(acabou); avisarCodex(ctx, pasta, avisos) }()
	defer func() { <-acabou }()
	olhar := time.NewTicker(olhaCodex)
	defer olhar.Stop()
	vistos := map[string]*arquivoCodex{}
	estranho := false
	comeco := time.After(juntaCodex) // um instante, para a lista do app chegar inteira
	for {
		var arqs []string
		select {
		case <-ctx.Done():
			return
		case <-comeco:
			arqs = conversasCodex(pasta, time.Now().Add(-recenteCodex))
		case arqs = <-avisos:
		case <-olhar.C:
			arqs = slices.Collect(maps.Keys(vistos))
		}
		for _, arq := range arqs {
			if err := n.lerCodexVivo(conta, arq, vistos); err != nil && !estranho {
				estranho = true
				log.Printf("limite do Codex pelo arquivo da conversa: %v; vale a leitura de tempos em tempos", err)
			}
		}
		dormirAte(ctx, juntaCodex)
	}
}

// avisarCodex manda os arquivos de conversa em que se mexeu, até o ctx acabar. Enquanto ninguém recebe, o Windows junta.
func avisarCodex(ctx context.Context, pasta string, avisos chan<- []string) {
	mudou := func(arqs []string) {
		arqs = slices.DeleteFunc(arqs, func(a string) bool { return !strings.EqualFold(filepath.Ext(a), ".jsonl") })
		if len(arqs) == 0 {
			return
		}
		select {
		case avisos <- arqs:
		case <-ctx.Done():
		}
	}
	for faltava := false; ctx.Err() == nil; faltava = true {
		_ = vigiarPasta(ctx, pasta, func() { // sem a pasta, ou sem poder vigiar: tenta de novo
			if faltava { // a pasta acabou de nascer, e do que já há nela ninguém avisou
				mudou(conversasCodex(pasta, time.Time{}))
			}
		}, mudou)
		dormirAte(ctx, esperaPastaC)
	}
}

// conversasCodex: os arquivos de conversa da pasta mexidos depois de desde.
func conversasCodex(pasta string, desde time.Time) (arqs []string) {
	achados, _ := fs.Glob(os.DirFS(pasta), "*/*/*/*.jsonl")
	for _, a := range achados {
		a = filepath.Join(pasta, a)
		if i, err := os.Stat(a); err == nil && i.ModTime().After(desde) {
			arqs = append(arqs, a)
		}
	}
	return arqs
}

func dormirAte(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// arquivoCodex: o que se sabe de um arquivo de conversa em que se mexeu.
type arquivoCodex struct {
	tamanho   int64     // o da última conferência
	lido      int64     // até onde
	pids      []int     // quem o tinha aberto
	perguntou time.Time // quando se soube
	vez       int       // quantos dos nossos já tinham chegado então
	visto     int64     // o tamanho na última olhada, lido ou não
	cresceu   time.Time // quando ele mudou
}

// lerCodexVivo lê o que cresceu no arquivo, se quem o tem aberto é um Codex nosso. O erro nunca traz texto do arquivo.
func (n *Nucleo) lerCodexVivo(conta, arq string, vistos map[string]*arquivoCodex) error {
	if !n.uso.leitor.permitida() {
		return nil
	}
	i, err := os.Stat(arq)
	if err != nil { // apagado, ou arquivado pelo Codex
		delete(vistos, arq)
		return nil
	}
	a := vistos[arq]
	if a == nil {
		a = &arquivoCodex{}
		vistos[arq] = a
	}
	agora := n.uso.leitor.agora()
	if i.Size() != a.visto {
		if agora.Sub(a.cresceu) >= pausaCodex {
			a.perguntou = time.Time{}
		}
		a.visto, a.cresceu = i.Size(), agora
	}
	if i.Size() == a.tamanho {
		return nil
	}
	// O Codex só solta o arquivo ao sair, então a resposta vale enquanto ele estiver aberto. Perguntar custa uns 40 ms de
	// processador: o arquivo de um Codex de fora, que cresce o tempo todo, não pode custar isso a cada linha.
	desde, nosso, vez := n.donoCodex(a.pids)
	espera := olhaCodex
	if len(a.pids) > 0 && a.vez == vez { // é de fora, e não chegou nenhum dos nossos desde então
		espera = olhaForaCodex
	}
	if !nosso && agora.Sub(a.perguntou) < espera {
		return nil
	}
	f, err := abrirDividido(arq)
	if err != nil {
		return nil // idem, ou preso por um instante: a próxima olhada tenta de novo
	}
	defer f.Close()
	if !nosso {
		a.perguntou, a.vez = agora, vez
		if a.pids, err = quemUsa(f); err != nil {
			return err
		}
		desde, nosso, _ = n.donoCodex(a.pids)
	}
	if !nosso {
		a.tamanho = i.Size()
		return nil
	}
	v, ate, err := ultimoLimiteCodex(f, i.Size(), a.lido, desde)
	if err != nil {
		return err
	}
	a.tamanho, a.lido = i.Size(), ate
	if v == nil {
		return nil
	}
	js, err := v.janelas(n.uso.leitor.agora())
	if err != nil {
		return err
	}
	n.chegaramVivos(conta, js)
	return nil
}

// ultimoLimiteCodex acha o último limite nas linhas inteiras depois de lido, olhando no máximo maxLerCodex a partir do fim. ate:
// de onde continuar; a linha pela metade fica para a próxima. nil = nenhum. O que é de antes de desde, numa conversa
// retomada, não conta: pode ser de outra conta.
func ultimoLimiteCodex(r io.ReaderAt, tamanho, lido int64, desde time.Time) (v *limitesVivos, ate int64, err error) {
	if tamanho < lido { // trocado por outro
		lido = 0
	}
	de := max(lido, tamanho-maxLerCodex)
	b := make([]byte, tamanho-de)
	defer clear(b) // tem conversa
	n, err := r.ReadAt(b, de)
	if err != nil && err != io.EOF {
		return nil, lido, err
	}
	fim := bytes.LastIndexByte(b[:n], '\n')
	if fim < 0 {
		return nil, lido, nil
	}
	// a primeira pode ser o fim de uma linha cortada pelo teto: não é um JSON inteiro, e não passa
	for linhas := b[:fim]; ; {
		i := bytes.LastIndexByte(linhas, '\n')
		if v = limiteDaLinha(linhas[i+1:], desde); v != nil || i < 0 {
			return v, de + int64(fim) + 1, nil
		}
		linhas = linhas[:i]
	}
}

type janelaRollout struct {
	Usado *float64 `json:"used_percent"`
	Min   int      `json:"window_minutes"`
	Volta *int64   `json:"resets_at"`
}

// limiteDaLinha: nil = não é a linha dos limites da conta. A janela de outra duração, ou sem duração, fica de fora: sem
// nenhuma das duas conhecidas volta vazio, que o janelas() dá como estranho.
func limiteDaLinha(linha []byte, desde time.Time) *limitesVivos {
	if !bytes.Contains(linha, []byte(`"rate_limits"`)) {
		return nil
	}
	var x struct {
		Hora    time.Time `json:"timestamp"`
		Tipo    string    `json:"type"`
		Payload struct {
			Tipo    string `json:"type"`
			Limites *struct {
				ID        string         `json:"limit_id"` // "codex" é o da conta; os outros são de um modelo
				Primary   *janelaRollout `json:"primary"`
				Secondary *janelaRollout `json:"secondary"`
			} `json:"rate_limits"`
		} `json:"payload"`
	}
	if json.Unmarshal(linha, &x) != nil || x.Tipo != "event_msg" || x.Payload.Tipo != "token_count" || x.Hora.Before(desde) {
		return nil
	}
	l := x.Payload.Limites
	if l == nil || l.ID != "" && l.ID != "codex" {
		return nil
	}
	v := &limitesVivos{}
	for _, j := range []*janelaRollout{l.Primary, l.Secondary} {
		if j == nil {
			continue
		}
		switch nomeDaDuracao(j.Min) {
		case janela5h:
			v.H5 = &janelaViva{j.Usado, j.Volta}
		case janelaSemana:
			v.Semana = &janelaViva{j.Usado, j.Volta}
		}
	}
	return v
}
