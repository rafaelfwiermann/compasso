package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// cru manda o pedido com a chave dada, e só ela ("" = nenhuma).
func (b *bancada) cru(rota, chave string) int {
	b.t.Helper()
	metodo, caminho, _ := strings.Cut(rota, " ")
	req, _ := http.NewRequest(metodo, b.srv.URL+caminho, strings.NewReader("{}"))
	if chave != "" {
		req.Header.Set(HeaderChave, chave)
	}
	r, err := (&http.Client{Transport: http.DefaultTransport.(comAChave).puro}).Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer r.Body.Close()
	if x, _ := io.ReadAll(r.Body); r.StatusCode == http.StatusUnauthorized && !strings.Contains(string(x), "Feche e abra o compasso") {
		b.t.Fatalf("%s: recusa sem dizer o que fazer: %s", rota, x)
	}
	return r.StatusCode
}

// semChave: o MCP com estes headers e nada mais.
type semChave struct{ h headers }

func (s semChave) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	for k, v := range map[string]string{HeaderProjeto: s.h.projeto, HeaderWS: s.h.ws, HeaderAgente: s.h.agente, HeaderChave: s.h.chave} {
		if v != "" {
			r.Header.Set(k, v)
		}
	}
	return http.DefaultTransport.(comAChave).puro.RoundTrip(r)
}

// barrado: liga sem erro, sem ferramenta nenhuma, e nem o c-status responde.
func (b *bancada) barrado(nome string, h headers) {
	b.t.Helper()
	s := conectarCom(b.t, b.srv.URL, semChave{h})
	if x := s.InitializeResult(); x.Capabilities.Tools != nil || x.Instructions != errForaDoCompasso.Error() {
		b.t.Errorf("%s: %+v %q", nome, x.Capabilities.Tools, x.Instructions)
	}
	if l, err := s.ListTools(context.Background(), nil); err != nil || len(l.Tools) != 0 {
		b.t.Errorf("%s: ferramentas na lista: %v %v", nome, l, err)
	}
	for _, f := range []string{"c-status", "c-my-task", "c-prepare-task"} {
		recusa(b.t, s, f, nil, errForaDoCompasso.Error())
	}
}

// cenaChave: um orquestrador e dois ajudantes de pé.
func cenaChave(t *testing.T) (b *bancada, r respostaOrq, a1, a2 RegAgente) {
	b = novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	r, orq := b.orq(pedidoOrq{})
	return b, r, b.ate(r.WS, b.delegar(orq, "Primeira"), "vivo"), b.ate(r.WS, b.delegar(orq, "Segunda"), "vivo")
}

func (b *bancada) headers(ws string, agente int64) headers {
	id := fmt.Sprint(agente)
	return headers{b.projeto, ws, id, b.chave(ws, id)}
}

func TestRotaSemDonoNaoSobe(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("aceitou uma rota que não está em donoDaRota")
		}
	}()
	rotas{http.NewServeMux()}.HandleFunc("GET /api/nova", nil)
}

// Todas as rotas da tabela: só passa a chave do dono de cada uma.
func TestQuemPodeChamarCadaRota(t *testing.T) {
	b, r, a1, a2 := cenaChave(t)
	app, minha, dele := b.chaveDoServidor(), b.headers(r.WS, a1.ID).chave, b.headers(r.WS, a2.ID).chave
	orq := b.headers(r.WS, r.Agente).chave
	for rota, dono := range donoDaRota {
		com := fmt.Sprintf("%s?ws=%s&agente=%d", rota, r.WS, a1.ID)
		passa, barra := app, map[string]string{"sem chave": "", "inventada": novaChave(), "ajudante": minha, "outro ajudante": dele, "orquestrador": orq}
		if dono == "agente" {
			passa = minha
			delete(barra, "ajudante")
			barra["app"] = app
		} else if dono != "app" {
			t.Errorf("%s: dono %q", rota, dono)
		}
		for quem, chave := range barra {
			if cod := b.cru(com, chave); cod != http.StatusUnauthorized {
				t.Errorf("%s com a chave de %s: %d", rota, quem, cod)
			}
		}
		// a certa, sem rodar a rota: várias mexem no servidor inteiro
		metodo, caminho, _ := strings.Cut(com, " ")
		req := httptest.NewRequest(metodo, caminho, nil)
		req.Header.Set(HeaderChave, passa)
		if err := b.n.autorizar(dono, req); err != nil {
			t.Errorf("%s com a chave certa: %v", rota, err)
		}
	}
	if cod := b.cru("GET /api/arvore?ws="+r.WS, app); cod != 200 {
		t.Fatal("app com a chave:", cod)
	}
	if cod := b.cru("GET /api/nao-existe", ""); cod != 404 {
		t.Fatal("rota que não existe:", cod)
	}
	b.encerrar(r.WS, a1.ID)
	if cod := b.cru(fmt.Sprintf("GET /interno/aguardar?ws=%s&agente=%d", r.WS, a1.ID), minha); cod != http.StatusUnauthorized {
		t.Fatal("hook de quem encerrou:", cod)
	}
}

func TestMCPSoComAChave(t *testing.T) {
	b, r, a1, a2 := cenaChave(t)
	meu := b.headers(r.WS, a1.ID)
	deve(t, conectarCom(t, b.srv.URL, semChave{meu}), "c-my-task", nil, "# 001-primeira")

	mudar := func(f func(*headers)) headers { h := meu; f(&h); return h }
	b.barrado("aberto por fora", headers{projeto: b.projeto})
	b.barrado("números copiados", mudar(func(h *headers) { h.chave = "" }))
	b.barrado("chave inventada", mudar(func(h *headers) { h.chave = novaChave() }))
	b.barrado("o resumo no lugar da chave", mudar(func(h *headers) { h.chave = resumoDe(meu.chave) }))
	b.barrado("como orquestrador", mudar(func(h *headers) { h.agente = fmt.Sprint(r.Agente) }))
	b.barrado("como outro ajudante", mudar(func(h *headers) { h.agente = fmt.Sprint(a2.ID) }))
	b.barrado("em outra pasta", mudar(func(h *headers) { h.projeto = t.TempDir() }))
	b.barrado("sem o workspace", mudar(func(h *headers) { h.ws = "" }))
	b.barrado("a chave do servidor", mudar(func(h *headers) { h.chave = b.chaveDoServidor() }))

	b.encerrar(r.WS, a1.ID)
	b.barrado("depois de encerrar", meu)
}

// Reabrir dá chave nova, e a da vez anterior não volta a valer nem enquanto ele ainda abre.
func TestReabrirTrocaAChave(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	proximo := b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	b.delegar(orq, "Reabrir")
	abrir := func() (eventoJSON, headers) {
		ev := proximo("abrir")
		i := slices.IndexFunc(ev.Comando.Env, func(v string) bool { return strings.HasPrefix(v, envChave+"=") })
		if i < 0 {
			t.Fatal("o app não recebeu a chave do agente")
		}
		return ev, headers{b.projeto, ev.WS, fmt.Sprint(ev.Agente), strings.TrimPrefix(ev.Comando.Env[i], envChave+"=")}
	}
	ev, velha := abrir()
	if cod, corpo := b.ola(ev.WS, ev.Agente, b.processo(ev.Agente)); cod != 200 || strings.Contains(corpo, "chave") {
		t.Fatal("no app, o olá não troca a chave que o processo já recebeu:", cod, corpo)
	}
	deve(t, conectarCom(t, b.srv.URL, semChave{velha}), "c-my-task", nil, "# 001-reabrir")
	b.sessao(ev.WS, ev.Agente, "s-1", "startup")
	// o sessao() pediu uma chave para o teste: a do processo é a que vale daqui
	velha = b.headers(ev.WS, ev.Agente)
	b.encerrar(ev.WS, ev.Agente)
	if cod, corpo := b.post("/api/ajudante/reabrir", map[string]any{"ws": ev.WS, "agente": ev.Agente}); cod != 200 {
		t.Fatal(cod, corpo)
	}
	b.barrado("a da vez anterior", velha)
	_, nova := abrir()
	deve(t, conectarCom(t, b.srv.URL, semChave{nova}), "c-my-task", nil, "# 001-reabrir")
	_ = r
}

// Servidor novo com agentes vivos: quem tem chave segue com a mesma; quem a versão antiga abriu segue sem, e só ele.
func TestTrocaDeVersaoComAgenteVivo(t *testing.T) {
	b, r, antigo, novo := cenaChave(t)
	minha := b.headers(r.WS, novo.ID)
	_ = b.headers(r.WS, antigo.ID)
	chaveVelha := b.chaveDoServidor()
	arq, err := b.reg(r.WS).arqAcesso(antigo)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(arq); err != nil { // a versão antiga não o gravava, nem punha a chave nos hooks
		t.Fatal(err)
	}
	hooks := filepath.Join(filepath.Dir(arq), "settings.json")
	escrever(t, hooks, strings.ReplaceAll(lerArq(t, hooks), HeaderChave, "X-Outro"))
	b.parar()

	b2 := novaBancada(t, b.n.Casa, b.projeto, nil)
	if b2.chaveDoServidor() == chaveVelha || b2.cru("GET /api/arvore?ws="+r.WS, chaveVelha) != http.StatusUnauthorized {
		t.Fatal("a chave do servidor não trocou na partida")
	}
	deve(t, conectarCom(t, b2.srv.URL, semChave{minha}), "c-my-task", nil, "# 002-segunda")
	sem := headers{projeto: b.projeto, ws: r.WS, agente: fmt.Sprint(antigo.ID)}
	deve(t, conectarCom(t, b2.srv.URL, semChave{sem}), "c-my-task", nil, "# 001-primeira")
	hook := func(a RegAgente) string {
		return fmt.Sprintf("POST /interno/espera?ws=%s&agente=%d", r.WS, a.ID)
	}
	if cod := b2.cru(hook(antigo), ""); cod != http.StatusNoContent {
		t.Fatal("hook do antigo:", cod)
	}
	// só para o registro dele, e só até encerrar
	b2.barrado("números do que tem chave", headers{projeto: b.projeto, ws: r.WS, agente: fmt.Sprint(novo.ID)})
	if cod := b2.cru(hook(novo), ""); cod != http.StatusUnauthorized {
		t.Fatal("hook sem a chave do que tem:", cod)
	}
	if cod := b2.cru("GET /api/arvore?ws="+r.WS, ""); cod != http.StatusUnauthorized {
		t.Fatal("rota do app sem chave:", cod)
	}
	b.matar(antigo.ID)
	b2.espera(r.WS, antigo.ID, "encerrado")
	b2.barrado("o antigo, encerrado", sem)
}

// Sem o acesso.json ou o settings.json da abertura, o agente com chave não passa por antigo: quem não a tem entraria no lugar dele.
func TestArquivoDoAgentePerdidoNaoAbre(t *testing.T) {
	casos := map[string]func(acesso, settings string){
		"acesso.json estragado":  func(a, _ string) { escrever(t, a, "{") },
		"acesso.json apagado":    func(a, _ string) { _ = os.Remove(a) },
		"acesso.json de outra":   func(a, _ string) { escrever(t, a, `{"marca":"00000000","resumo":""}`) },
		"settings.json apagado":  func(_, s string) { _ = os.Remove(s) },
		"settings.json sem a ab": func(_, s string) { escrever(t, s, strings.ReplaceAll(lerArq(t, s), "ab=", "x=")) },
	}
	for nome, estragar := range casos {
		t.Run(nome, func(t *testing.T) {
			b, r, a1, _ := cenaChave(t)
			_ = b.headers(r.WS, a1.ID)
			arq, _ := b.reg(r.WS).arqAcesso(a1)
			estragar(arq, filepath.Join(filepath.Dir(arq), "settings.json"))
			b.parar()
			b2 := novaBancada(t, b.n.Casa, b.projeto, nil)
			b2.barrado(nome, headers{projeto: b.projeto, ws: r.WS, agente: fmt.Sprint(a1.ID)})
			ls, err := lerLog(b.projeto, "", true, 50)
			if err != nil || !strings.Contains(strings.Join(ls, "\n"), "recomece a sessão") {
				t.Fatal("o log não diz o que houve:", ls, err)
			}
		})
	}
}

// Nenhum arquivo do projeto nem da pasta do compasso tem chave de agente; a do servidor só está no arquivo dela, que só o
// usuário do Windows abre.
func TestChaveSoOndeDeve(t *testing.T) {
	b := novaBancada(t, t.TempDir(), t.TempDir(), nil)
	b.semFila()
	escrever(t, filepath.Join(b.projeto, ".mcp.json"), `{"mcpServers":{"compasso-dev":{"type":"http","headers":{}}}}`)
	proximo := b.app()
	r, orq := b.orq(pedidoOrq{Terminal: "app"})
	b.delegar(orq, "Procurar")
	ev := proximo("abrir")
	chaves := []string{b.headers(r.WS, r.Agente).chave}
	for _, env := range [][]string{r.Comando.Env, ev.Comando.Env} {
		for _, v := range env {
			if c, ok := strings.CutPrefix(v, envChave+"="); ok {
				chaves = append(chaves, c)
			}
		}
	}
	if len(chaves) != 3 || slices.Contains(chaves, "") {
		t.Fatalf("%d chaves, quero 3", len(chaves))
	}
	if x := strings.Join(slices.Concat(r.Comando.Args, ev.Comando.Args), " "); slices.ContainsFunc(chaves, func(c string) bool { return strings.Contains(x, c) }) {
		t.Error("chave na linha de comando")
	}
	servidor := arqChave(b.n.dados(b.n.Casa), b.n.Porta)
	for _, raiz := range []string{b.n.Casa, b.projeto} {
		_ = filepath.WalkDir(raiz, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			x, err := os.ReadFile(p)
			if err != nil {
				t.Error(err)
			}
			for i, c := range append(slices.Clone(chaves), b.chaveDoServidor()) {
				if strings.Contains(string(x), c) && (i < len(chaves) || p != servidor) {
					t.Errorf("chave %d em %s", i, p)
				}
			}
			return nil
		})
	}
	if x := lerArq(t, filepath.Join(b.projeto, ".mcp.json")); !strings.Contains(x, `"X-Compasso-Chave": "${COMPASSO_CHAVE:-}"`) {
		t.Error(".mcp.json de antes não passou a mandar a chave:", x)
	}

	sd, err := windows.GetNamedSecurityInfo(servidor, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	if !soDoUsuario(sd, u.User.Sid) {
		t.Error("permissão do arquivo da chave:", sd.String())
	}
}

// soDoUsuario olha a entrada em si: no texto o Windows troca alguns SIDs por apelidos (o administrador local vira LA).
func soDoUsuario(sd *windows.SECURITY_DESCRIPTOR, usuario *windows.SID) bool {
	controle, _, err := sd.Control()
	if err != nil || controle&windows.SE_DACL_PROTECTED == 0 {
		return false
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil || dacl.AceCount != 1 {
		return false
	}
	var ace *windows.ACCESS_ALLOWED_ACE
	if windows.GetAce(dacl, 0, &ace) != nil {
		return false
	}
	const acessoTotal = 0x1f01ff // FILE_ALL_ACCESS, o "FA" do texto
	return ace.Header.AceType == windows.ACCESS_ALLOWED_ACE_TYPE && ace.Header.AceFlags == 0 &&
		ace.Mask == acessoTotal && (*windows.SID)(unsafe.Pointer(&ace.SidStart)).Equals(usuario)
}

func TestSoDoUsuario(t *testing.T) {
	admin, err := windows.StringToSid("LA")
	if err != nil {
		t.Fatal(err)
	}
	for sddl, quer := range map[string]bool{
		"D:P(A;;FA;;;LA)":                     true,
		"D:P(A;;FA;;;" + admin.String() + ")": true,
		"D:P(A;;FA;;;WD)":                     false, // outro usuário
		"D:P(A;;FA;;;LA)(A;;FA;;;WD)":         false, // duas entradas
		"D:(A;;FA;;;LA)":                      false, // herda da pasta
		"D:P(A;ID;FA;;;LA)":                   false, // entrada herdada
		"D:P(A;;FR;;;LA)":                     false, // só leitura
		"D:P(D;;FA;;;LA)":                     false, // nega
	} {
		sd, err := windows.SecurityDescriptorFromString(sddl)
		if err != nil {
			t.Fatal(sddl, err)
		}
		if soDoUsuario(sd, admin) != quer {
			t.Error(sddl, "quero", quer)
		}
	}
}

// O api() lê a chave antes de o servidor novo a trocar: recusado, manda de novo com a nova, uma vez.
func TestApiComAChaveDaPartidaAnterior(t *testing.T) {
	casa := t.TempDir()
	t.Setenv("USERPROFILE", casa)
	var vieram []string
	var porta int
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		vieram = append(vieram, r.Header.Get(HeaderChave))
		escrever(t, arqChave(dirUsuario(), porta), "nova")
		if vieram[len(vieram)-1] != "nova" {
			responder(w, nil, errSemChave)
			return
		}
		responder(w, map[string]any{}, nil)
	}))
	defer s.Close()
	u, _ := url.Parse(s.URL)
	porta, _ = strconv.Atoi(u.Port())
	escrever(t, arqChave(dirUsuario(), porta), "velha")
	if err := api(porta, "POST", "/x", map[string]int{"a": 1}, new(any)); err != nil || !slices.Equal(vieram, []string{"velha", "nova"}) {
		t.Fatal(err, vieram)
	}
}

// Os dois clientes dos hooks mandam a chave do ambiente do agente, e o settings.json só diz o nome da variável.
func TestHooksMandamAChave(t *testing.T) {
	t.Setenv(envChave, "a-do-agente")
	n := 0
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if n++; r.Header.Get(HeaderChave) != "a-do-agente" {
			t.Errorf("%s sem a chave", r.Method)
		}
	}))
	defer s.Close()
	if err := hookCliente(s.URL, strings.NewReader("{}"), io.Discard); err != nil {
		t.Fatal(err)
	}
	if _, err := aguardarCliente(context.Background(), s.URL, nil); err != nil || n != 2 {
		t.Fatal(err, n)
	}
}

// O script do terminal desiste de um olá em 30 s e manda outro; o primeiro, se terminar depois, não troca a chave.
func TestOlaAtrasadoNaoTrocaAChave(t *testing.T) {
	b, r, a1, _ := cenaChave(t)
	ola := func(vez int) (chave string) {
		cod, corpo := b.post("/interno/ola", map[string]any{"ws": r.WS, "agente": a1.ID, "pid": a1.PID, "vez": vez})
		var x struct {
			Chave string `json:"chave"`
		}
		if err := json.Unmarshal([]byte(corpo), &x); cod != 200 || err != nil {
			t.Fatal("olá:", cod, corpo)
		}
		return x.Chave
	}
	recebida := ola(1)
	if atrasada := ola(0); recebida == "" || atrasada != "" {
		t.Fatalf("quem perdeu a vez recebeu chave (%v) ou a da vez não recebeu (%v)", atrasada != "", recebida == "")
	}
	h := headers{b.projeto, r.WS, fmt.Sprint(a1.ID), recebida}
	deve(t, conectarCom(t, b.srv.URL, semChave{h}), "c-my-task", nil, "# 001-primeira")
}

// O .mcp.json só leitura (lock do SVN): o recado diz o arquivo e o que fazer, sem sobra; já certo, nada é gravado.
func TestMCPSoLeitura(t *testing.T) {
	p := t.TempDir()
	arq := filepath.Join(p, ".mcp.json")
	antigo := `{"mcpServers":{"compasso-dev":{"type":"http","headers":{}}}}`
	escrever(t, arq, antigo)
	trancar := func() {
		t.Helper()
		if err := os.Chmod(arq, 0o444); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { _ = os.Chmod(arq, 0o644) }) // senão a pasta temporária não sai
	trancar()
	o := optsInstalar{Projeto: p, Porta: 7999, SemWT: true}
	_, erroInstalar := instalar(o)
	for _, err := range []error{mandarChaveNoMCP(p), erroInstalar} {
		if err == nil || !strings.Contains(err.Error(), arq) || !strings.Contains(err.Error(), "somente leitura") || !strings.Contains(err.Error(), "svn lock") {
			t.Fatal("recado:", err)
		}
	}
	if st, err := os.Stat(arq); err != nil || st.Mode().Perm()&0o200 != 0 || lerArq(t, arq) != antigo {
		t.Fatal("mexeu no arquivo só leitura:", err)
	}
	if sobra, _ := filepath.Glob(arq + "*"); len(sobra) != 1 {
		t.Fatal("sobrou:", sobra)
	}

	if err := os.Chmod(arq, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := instalar(o); err != nil {
		t.Fatal(err)
	}
	certo := lerArq(t, arq)
	trancar()
	if _, err := instalar(o); err != nil {
		t.Fatal("já certo, reclamou:", err)
	}
	if err := mandarChaveNoMCP(p); err != nil || lerArq(t, arq) != certo {
		t.Fatal("já certo, reclamou ou regravou:", err)
	}
}

// servidorDaPorta: um Nucleo com pasta própria, numa porta que o sistema sorteou, com a chave de outra partida no arquivo.
func servidorDaPorta(t *testing.T) (n *Nucleo, arq string) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	n = NovoNucleo()
	n.Casa, n.Porta = t.TempDir(), ln.Addr().(*net.TCPAddr).Port
	n.Medir, n.Leitura, n.Ociosa = folgada, time.Hour, time.Hour
	n.uso.leitor.instalado, n.OlhaUso = func(string) bool { return false }, time.Hour
	ln.Close()
	arq = arqChave(n.dados(n.Casa), n.Porta)
	if err := os.MkdirAll(filepath.Dir(arq), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(arq, []byte("velha"), 0o600); err != nil {
		t.Fatal(err)
	}
	return n, arq
}

func TestOuvirJaComAChaveNova(t *testing.T) {
	n, arq := servidorDaPorta(t)
	ln, err := n.ouvir()
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	nova := lerArq(t, arq)
	if !confere(nova, n.resumoChave) || confere("velha", n.resumoChave) {
		t.Fatal("ao ouvir a porta, o arquivo já tem a chave deste servidor, e a velha não vale")
	}
	// o app pode ter lido a chave assim que a porta abriu: o Iniciar não a troca de novo
	if err := n.Iniciar(func() {}); err != nil {
		t.Fatal(err)
	}
	defer n.Parar("erro")
	if lerArq(t, arq) != nova {
		t.Fatal("o Iniciar trocou a chave depois de a porta estar ouvindo")
	}
}

func TestPortaOcupadaNaoTrocaAChave(t *testing.T) {
	n, arq := servidorDaPorta(t)
	outro, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", n.Porta))
	if err != nil {
		t.Fatal(err)
	}
	defer outro.Close()
	if ln, err := n.ouvir(); err == nil {
		ln.Close()
		t.Fatal("ouviu uma porta ocupada")
	}
	if lerArq(t, arq) != "velha" {
		t.Fatal("trocou a chave de quem já estava na porta")
	}
}

// Dois "serve" na mesma hora (o app e um hook): quem ganha a porta é o dono da chave do arquivo.
func TestDoisOuvirAoMesmoTempo(t *testing.T) {
	a, arq := servidorDaPorta(t)
	b := NovoNucleo()
	b.Casa, b.Porta = a.Casa, a.Porta
	for range 30 {
		a.resumoChave, b.resumoChave = "", ""
		ns := []*Nucleo{a, b}
		lns := make([]net.Listener, 2)
		var espera sync.WaitGroup
		for i, n := range ns {
			espera.Go(func() { lns[i], _ = n.ouvir() })
		}
		espera.Wait()
		ganhou := slices.IndexFunc(lns, func(l net.Listener) bool { return l != nil })
		if ganhou < 0 || (lns[0] != nil) == (lns[1] != nil) {
			t.Fatal("um, e só um, ganha a porta:", lns)
		}
		if !confere(lerArq(t, arq), ns[ganhou].resumoChave) {
			t.Fatal("a chave do arquivo é a de quem perdeu a porta")
		}
		lns[ganhou].Close()
	}
}
