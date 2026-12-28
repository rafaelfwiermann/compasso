package main

// Os dados da memória do compasso (memoria.go): cópia de segurança, restauração, apagar um projeto ou tudo, e o que a tela
// mostra deles. Restaurar e apagar nunca mexem na pasta em uso: montam outra ao lado, já pronta e provada, gravam a decisão
// num arquivo e só então trocam as pastas por renomeação. Interrompido antes da decisão, nada mudou; depois dela, a próxima
// abertura termina (terminarTroca).

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	memoriaCopias     = 7               // quantas ficam: uma semana de uso, com uma cópia automática por dia
	prazoTrocaMemoria = 5 * time.Minute // cada passo do programa ao restaurar ou apagar; só um travado chega aqui
	confirmaTudo      = "apagar tudo"
)

var errMemoriaOcupada = recusado("a memória está ocupada com uma cópia ou com um agente que está abrindo ou fechando. Tente de novo em instantes")

func (m *memoria) pastaCopias() string { return m.dados + "-copias" }
func (m *memoria) pastaVelha() string  { return m.dados + "-velha" }
func (m *memoria) arqTroca() string    { return m.dados + "-troca.json" }
func (m *memoria) banco() string       { return filepath.Join(m.dados, "db", "memory.sqlite") }

// ---------- cópia de segurança ----------

type copiaMemoria struct {
	Nome    string `json:"nome"`
	Quando  string `json:"quando"`
	Versao  string `json:"versao"` // do ai-memory que gravou os dados
	Tamanho int64  `json:"tamanho"`
}

var nomeCopia = regexp.MustCompile(`^(\d{4}-\d{2}-\d{2}-\d{6})-v([0-9A-Za-z.]+)\.tar\.gz$`)

const horaCopia = "2006-01-02-150405" // a hora no nome da cópia

// horaNova: a hora do nome de uma cópia nova. A de outra cópia não se repete, que o rename a substituiria: avança o segundo,
// e passa também das feitas no último minuto, para a nova não ficar atrás delas quando o rodízio abre um vão. Conta a hora
// como está escrita no nome, sem fuso. cs vem de listarCopias.
func horaNova(agora time.Time, cs []copiaMemoria) string {
	t, _ := time.Parse(horaCopia, agora.Format(horaCopia))
	for _, c := range slices.Backward(cs) { // a mais velha primeiro
		usada, _ := time.Parse(horaCopia, c.Nome[:len(horaCopia)])
		if d := usada.Sub(t); d >= 0 && d < time.Minute {
			t = usada.Add(time.Second)
		}
	}
	return t.Format(horaCopia)
}

// listarCopias: a mais nova primeiro.
func (m *memoria) listarCopias() ([]copiaMemoria, error) {
	es, err := os.ReadDir(m.pastaCopias())
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	cs := []copiaMemoria{}
	for _, e := range es {
		p := nomeCopia.FindStringSubmatch(e.Name())
		if p == nil {
			continue
		}
		quando, err := time.ParseInLocation(horaCopia, p[1], time.Local)
		st, err2 := e.Info()
		if err == nil && err2 == nil && st.Mode().IsRegular() {
			cs = append(cs, copiaMemoria{e.Name(), quando.Format(time.RFC3339), p[2], st.Size()})
		}
	}
	slices.SortFunc(cs, func(a, b copiaMemoria) int { return strings.Compare(b.Nome, a.Nome) })
	return cs, nil
}

// Copiar agora. Na diária, a que já existe de hoje serve.
func (m *memoria) Copiar(diaria bool) error {
	if !m.uso.TryRLock() {
		return errMemoriaOcupada
	}
	defer m.uso.RUnlock()
	return m.copiar(diaria, true)
}

// copiar grava a cópia num temporário e a renomeia. Funciona com a memória aberta ou fechada, de qualquer versão. O
// histórico Git das páginas fica de fora: copiado no meio de uma gravação, impediria a memória de abrir. O programa cria
// outro, e o banco tem as versões antigas das páginas.
func (m *memoria) copiar(diaria, rodizio bool) (err error) {
	m.copiando.Lock()
	defer m.copiando.Unlock()
	cs, err := m.listarCopias()
	if err == nil && diaria && len(cs) > 0 && strings.HasPrefix(cs[0].Nome, m.agora().Format("2006-01-02")) {
		return nil
	}
	defer func() {
		aviso := ""
		if err != nil {
			err = fmt.Errorf("não consegui fazer a cópia de segurança da memória: %w", err)
			aviso = err.Error()
			m.evento(map[string]any{"acao": "copia", "erro": aviso})
		}
		m.avisoCopia.Store(&aviso)
	}()
	if err != nil {
		return err
	}
	if _, err := os.Stat(m.banco()); errors.Is(err, os.ErrNotExist) {
		return nil // nada guardado ainda
	}
	if err := os.MkdirAll(m.pastaCopias(), 0o755); err != nil {
		return err
	}
	foto, parcial := filepath.Join(m.pastaCopias(), "parcial.sqlite"), filepath.Join(m.pastaCopias(), "parcial.tar.gz")
	limpar := func() error { return errors.Join(removerSeHouver(foto), removerSeHouver(parcial)) }
	defer limpar()
	if err := limpar(); err != nil { // o que uma cópia interrompida deixou
		return err
	}
	if err := regFoto(m.banco(), foto); err != nil {
		return err
	}
	if err := empacotar(parcial, foto, filepath.Join(m.dados, "wiki")); err != nil {
		return err
	}
	versao := m.versao.Versao
	var a memoriaAberta
	if lerJSON(m.arqAberta(), &a) == nil && a.Versao != "" {
		versao = a.Versao
	}
	if cs, err = m.listarCopias(); err != nil {
		return err
	}
	nome := horaNova(m.agora(), cs) + "-v" + versao + ".tar.gz"
	if err := insistir(func() error { return os.Rename(parcial, filepath.Join(m.pastaCopias(), nome)) }); err != nil {
		return err
	}
	m.evento(map[string]any{"acao": "copia", "nome": nome})
	if !rodizio {
		return nil
	}
	if cs, err = m.listarCopias(); err != nil {
		return err
	}
	for _, c := range cs[min(len(cs), memoriaCopias):] {
		err = errors.Join(err, os.Remove(filepath.Join(m.pastaCopias(), c.Nome)))
	}
	return err
}

// empacotar no formato que o "restore" do programa aceita: db/memory.sqlite e as páginas em wiki/.
func empacotar(destino, banco, wiki string) error {
	f, err := os.Create(destino)
	if err != nil {
		return err
	}
	defer f.Close()
	z := gzip.NewWriter(f)
	t := tar.NewWriter(z)
	por := func(arq, nome string) error {
		o, err := os.Open(arq)
		if err != nil {
			return err
		}
		defer o.Close()
		st, err := o.Stat()
		if err != nil {
			return err
		}
		if err := t.WriteHeader(&tar.Header{Name: nome, Mode: 0o600, Size: st.Size(), ModTime: st.ModTime()}); err != nil {
			return err
		}
		_, err = io.CopyN(t, o, st.Size()) // a página pode crescer durante a cópia
		return err
	}
	if err := por(banco, "db/memory.sqlite"); err != nil {
		return err
	}
	err = andar(wiki, func(rel string) bool { return rel == ".git" }, func(rel string) error {
		err := por(filepath.Join(wiki, rel), "wiki/"+filepath.ToSlash(rel))
		if errors.Is(err, os.ErrNotExist) {
			return nil // a página foi apagada durante a cópia
		}
		return err
	})
	return errors.Join(err, t.Close(), z.Close(), f.Sync(), f.Close())
}

// copiaDoDia em segundo plano, para não segurar quem está abrindo. O erro já foi para o log e para o aviso da tela.
func (n *Nucleo) copiaDoDia() {
	n.fundo(func() {
		ctx, cancelar := context.WithTimeout(n.ctx, memoriaSobeEm)
		defer cancelar()
		if n.mem.esperar(ctx); n.mem.vista.Load().Modo == "nossa" {
			_ = n.mem.Copiar(true)
		}
	})
}

// ---------- trocar a pasta ----------

// trocaMemoria: o arquivo da decisão. Existe enquanto falta trocar as pastas ou apagar o que saiu.
type trocaMemoria struct {
	Apagar bool `json:"apagar"` // as cópias também guardam o texto, e saem junto
}

// trocar fecha a memória, monta a pasta nova ao lado e a põe no lugar. Com erro, a de antes volta como estava. livre diz se
// nenhum agente a está usando; é conferido depois de barrar os que forem abrir.
func (m *memoria) trocar(oque string, livre func() error, t trocaMemoria, montar func(ctx context.Context, nova *memoria) error) (err error) {
	if !m.uso.TryLock() {
		return errMemoriaOcupada
	}
	defer m.uso.Unlock()
	if err := livre(); err != nil {
		return err
	}
	m.trava.Lock()
	defer m.trava.Unlock()
	m.passo() // este fim não é queda
	m.matar()
	m.mostrar("parada", oque, false)
	defer func() {
		if m.ligada {
			m.quedas = 0
			m.abrir()
		} else {
			m.mostrar("desligada", "", false)
		}
		ev := map[string]any{"acao": "troca", "oque": oque}
		if err != nil {
			ev["erro"] = err.Error()
		}
		m.evento(ev)
	}()
	if err := m.terminarTroca(); err != nil {
		return err
	}
	if p := m.pendencia(); p != "" {
		return errors.New(p)
	}
	ctx, cancelar := context.WithTimeout(m.ctx, prazoTrocaMemoria)
	defer cancelar()
	nova := m.aoLado()
	err = os.MkdirAll(nova.dados, 0o755)
	if err == nil {
		err = montar(ctx, nova)
	}
	nova.Parar(false)
	if err == nil {
		err = m.ctx.Err() // o compasso está fechando
	}
	if err == nil {
		err = gravarJSON(m.arqTroca(), t)
	}
	if err == nil {
		err = m.terminarTroca()
	}
	if err != nil && !existe(m.dados) && existe(nova.dados) { // nem voltar a de antes deu: a decisão fica, com as duas pastas
		return fmt.Errorf("a troca da memória parou no meio, sem perder nada, e o compasso a termina na próxima vez que abrir: %w", err)
	}
	if err != nil {
		_ = os.Rename(nova.arqSaida(), filepath.Join(m.dados, "troca.log")) // para investigar; pode nem existir
		return fmt.Errorf("nada mudou na memória: %w", errors.Join(err, removerSeHouver(m.arqTroca()), m.limparNova()))
	}
	return nil
}

// terminarTroca, com a trava e a memória fechada: conclui a troca decidida e joga fora a montagem que não chegou à decisão.
// O erro é de quando a pasta certa não ficou no lugar. O que só faltou apagar vai para o log e para a pendencia.
func (m *memoria) terminarTroca() error {
	var t trocaMemoria
	if err := lerJSON(m.arqTroca(), &t); errors.Is(err, os.ErrNotExist) {
		return m.limparNova()
	} else if err != nil {
		return fmt.Errorf("não consegui ler %s, que diz o que falta fazer na memória: %w", m.arqTroca(), err)
	}
	nova := m.aoLado().dados
	if existe(nova) {
		if existe(m.dados) {
			if err := insistir(func() error { return os.Rename(m.dados, m.pastaVelha()) }); err != nil {
				return fmt.Errorf("algum programa está usando a pasta da memória: %w", err)
			}
		}
		if err := insistir(func() error { return os.Rename(nova, m.dados) }); err != nil {
			if existe(m.pastaVelha()) {
				err = errors.Join(err, insistir(func() error { return os.Rename(m.pastaVelha(), m.dados) }))
			}
			return fmt.Errorf("não consegui pôr a pasta nova da memória no lugar: %w", err)
		}
	}
	err := insistir(func() error { return os.RemoveAll(m.pastaVelha()) })
	if t.Apagar {
		err = errors.Join(err, insistir(func() error { return os.RemoveAll(m.pastaCopias()) }))
	}
	if err == nil {
		err = os.Remove(m.arqTroca())
	}
	if err != nil {
		m.evento(map[string]any{"acao": "apagar_resto", "erro": err.Error()})
	}
	return nil
}

// pendencia: o que ainda guarda o que devia ter saído, e desde quando sai. "" = nada.
func (m *memoria) pendencia() string {
	var t trocaMemoria
	if lerJSON(m.arqTroca(), &t) != nil {
		return ""
	}
	resta := []string{}
	if existe(m.pastaVelha()) {
		resta = append(resta, m.pastaVelha())
	}
	if t.Apagar && existe(m.pastaCopias()) {
		resta = append(resta, m.pastaCopias())
	}
	if len(resta) == 0 {
		return ""
	}
	return "Ainda guarda o texto antigo: " + strings.Join(resta, " e ") + ". Algum programa está com um arquivo aberto ali. " +
		"O compasso apaga na próxima vez que abrir; se preferir, feche esse programa e apague você mesmo"
}

// aoLado: a memória da pasta em montagem, com porta sorteada e o mesmo programa.
func (m *memoria) aoLado() *memoria {
	v := &memoria{exe: m.exe, dados: m.dados + "-nova", versao: m.versao, depois: m.depois, agora: m.agora, ctx: m.ctx, desarmar: func() {},
		evento: func(ev map[string]any) { ev["pasta"] = "nova"; m.evento(ev) }}
	v.mostrar("desligada", "", false)
	return v
}

// limparNova apaga a montagem que não foi usada, com o programa que um compasso derrubado deixou aberto nela.
func (m *memoria) limparNova() error {
	nova := m.aoLado()
	if !existe(nova.dados) {
		return nil
	}
	if a, viva := nova.deixadaAberta(); viva && nova.adotar(a.PID, a.Inicio) == nil {
		nova.Parar(false)
	}
	if err := insistir(func() error { return os.RemoveAll(nova.dados) }); err != nil {
		return fmt.Errorf("não consegui apagar %s, que sobrou de uma troca interrompida: %w", nova.dados, err)
	}
	return nil
}

// ---------- restaurar e apagar ----------

// Restaurar põe a cópia no lugar da memória, depois de guardar uma cópia da de agora ou, estragada, os arquivos dela.
func (m *memoria) Restaurar(nome string, livre func() error) error {
	cs, err := m.listarCopias()
	if err != nil {
		return err
	}
	// só um nome que está na lista: nenhum caminho vem de fora
	if !slices.ContainsFunc(cs, func(c copiaMemoria) bool { return c.Nome == nome }) {
		return fmt.Errorf("não achei a cópia %q", nome)
	}
	return m.trocar("a memória está sendo restaurada", livre, trocaMemoria{}, func(ctx context.Context, nova *memoria) error {
		if err := nova.conferirExe(); err != nil {
			return err
		}
		if _, err := m.levar(nova, "", "projetos", "plugins"); err != nil {
			return err
		}
		if err := nova.gravarConfig(); err != nil {
			return err
		}
		if err := nova.rodar(ctx, nova.dados, "restore", "--from", filepath.Join(m.pastaCopias(), nome), "--force"); err != nil {
			return fmt.Errorf("a cópia não pôde ser lida (%w). Detalhes em %s", err, filepath.Join(m.dados, "troca.log"))
		}
		if err := nova.provar(ctx); err != nil {
			return fmt.Errorf("a memória não abriu com essa cópia, que pode estar estragada ou ser de uma versão mais nova do compasso. Detalhes em %s", filepath.Join(m.dados, "troca.log"))
		}
		err := m.copiar(false, false) // sem o rodízio: ele poderia levar justo a que está sendo restaurada
		if regEstragado(err) {
			return m.guardarEstragada()
		}
		return err
	})
}

// guardarEstragada copia, arquivo por arquivo, a memória de agora que não se lê como banco. Fica na pasta das cópias, fora da
// lista e do rodízio, e sai com elas ao apagar.
func (m *memoria) guardarEstragada() error {
	destino := filepath.Join(m.pastaCopias(), "estragada-"+m.agora().Format(horaCopia))
	for _, x := range []string{"db", "wiki"} {
		de := filepath.Join(m.dados, x)
		if err := andar(de, func(rel string) bool { return rel == ".git" }, func(rel string) error {
			return copiarArquivo(filepath.Join(de, rel), filepath.Join(destino, x, rel))
		}); err != nil {
			return fmt.Errorf("a memória de agora está estragada, e não consegui guardá-la em %s: %w", destino, err)
		}
	}
	m.evento(map[string]any{"acao": "estragada", "pasta": destino})
	semAviso := ""
	m.avisoCopia.Store(&semAviso) // a falha era da que sai
	return nil
}

// ApagarTudo troca a pasta por uma vazia, que o programa prepara de novo ao abrir.
func (m *memoria) ApagarTudo(livre func() error) error {
	return m.trocar("a memória está sendo apagada", livre, trocaMemoria{Apagar: true}, func(context.Context, *memoria) error { return nil })
}

// ApagarProjeto monta uma pasta só com o que fica. O purge do programa não basta: o texto sobra no histórico Git, nos logs,
// na fila de espera e até no fim do arquivo do banco. Por isso só vai para a pasta nova o que está na lista daqui.
func (m *memoria) ApagarProjeto(projeto string, livre func() error) error {
	return m.trocar("a memória está apagando um projeto", livre, trocaMemoria{Apagar: true}, func(ctx context.Context, nova *memoria) error {
		tinha, err := m.levar(nova, projeto, "projetos", "plugins", "db", "wiki")
		if err != nil {
			return err
		}
		if err := nova.provar(ctx); err != nil {
			return err
		}
		ps, err := nova.listar(ctx)
		if err != nil {
			return err
		}
		var esquecidas []string
		for _, p := range ps {
			if p.Nome != projeto {
				continue
			}
			tinha = true
			if esquecidas, err = nova.esquecerPreferencias(ctx, p.Workspace+"/"+projeto); err != nil { // antes do purge, que é quem compacta
				return err
			}
			if err := nova.rodar(ctx, nova.dados, "purge-project", "--workspace="+p.Workspace, "--project="+projeto, "--confirm", "--compact"); err != nil {
				return fmt.Errorf("o ai-memory não apagou o projeto (%w). Detalhes em %s", err, filepath.Join(m.dados, "troca.log"))
			}
		}
		if !tinha {
			return fmt.Errorf("não achei o projeto %q na memória", projeto)
		}
		nova.Parar(false)
		if err := errors.Join(regEsquecerPreferencias(nova.banco(), esquecidas), regCompactar(nova.banco())); err != nil {
			return err
		}
		// ao abrir, o programa pôs as páginas no histórico antes de o projeto sair
		for _, x := range []string{filepath.Join("wiki", ".git"), "logs", "saida.log"} {
			if err := insistir(func() error { return os.RemoveAll(filepath.Join(nova.dados, x)) }); err != nil {
				return err
			}
		}
		return nil
	})
}

// esquecerPreferencias tira as preferências que o programa aprendeu no projeto (workspace/nome) e valem em todos: a página de
// cada uma repete a frase do dono e o nome do projeto. A que também veio de outro projeto ele aprende de novo, sozinho.
func (m *memoria) esquecerPreferencias(ctx context.Context, projeto string) (paginas []string, err error) {
	wiki := filepath.Join(m.dados, "wiki")
	err = andar(wiki, func(rel string) bool { return rel == ".git" }, func(rel string) error {
		_, pagina, ok := strings.Cut(filepath.ToSlash(rel), "/profile/")
		if !ok {
			return nil
		}
		b, err := os.ReadFile(filepath.Join(wiki, rel))
		if err != nil || !strings.Contains(string(b), "\n- project: "+projeto+"\n") {
			return err
		}
		paginas = append(paginas, "profile/"+pagina)
		return nil
	})
	for _, p := range paginas {
		if err == nil {
			err = m.rodar(ctx, m.dados, "profile", "forget", p)
		}
	}
	if err != nil {
		return nil, fmt.Errorf("não consegui tirar as preferências que vieram do projeto: %w", err)
	}
	return paginas, nil
}

// levar copia para a pasta nova o acesso (token e configuração), as pastas pedidas e a fila de espera, sem o que for do
// projeto que sai. tinha: havia algo dele na fila ou nas marcas.
func (m *memoria) levar(nova *memoria, sai string, pastas ...string) (tinha bool, err error) {
	for _, x := range append([]string{"auth-header", "auth-token", "auth-tokens", "config.toml", "hook-spool"}, pastas...) {
		de := filepath.Join(m.dados, x)
		err := andar(de, func(rel string) bool {
			if x == "projetos" && sai != "" && rel == sai {
				tinha = true
				return true
			}
			return x == "wiki" && rel == ".git"
		}, func(rel string) error {
			if x == "db" && rel == "memory.sqlite-shm" {
				return nil // só vale com o banco aberto
			}
			arq := filepath.Join(de, rel)
			if x == "hook-spool" && sai != "" {
				dono, err := donoDaEspera(arq)
				if tinha = tinha || err == nil && dono == sai; err != nil || dono == sai {
					return nil // o que não dá para ler também não vai: pode ser dele
				}
			}
			return copiarArquivo(arq, filepath.Join(nova.dados, x, rel))
		})
		if err != nil {
			return tinha, fmt.Errorf("não consegui montar a pasta nova da memória: %w", err)
		}
	}
	return tinha, nil
}

// donoDaEspera: o projeto de um pedido que a memória, fora do ar, não recebeu.
func donoDaEspera(arq string) (string, error) {
	var p struct{ URL string }
	if err := lerJSON(arq, &p); err != nil {
		return "", err
	}
	u, err := url.Parse(p.URL)
	if err != nil {
		return "", err
	}
	if dono := u.Query().Get("project"); dono != "" {
		return dono, nil
	}
	return "", errors.New("sem projeto")
}

// provar abre a memória da pasta em montagem e espera ela responder. Quem chama fecha.
func (m *memoria) provar(ctx context.Context) error {
	m.trava.Lock()
	m.ligada = true
	m.abrir()
	m.trava.Unlock()
	m.esperar(ctx)
	if e := m.vista.Load(); e.Modo != "nossa" {
		return errors.New(e.Motivo)
	}
	return nil
}

// ---------- arquivos ----------

func removerSeHouver(p string) error {
	if err := os.Remove(p); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// andar passa por cada arquivo de raiz (que pode ser um arquivo, com rel ".", ou não existir), sem entrar no que fora disser.
func andar(raiz string, fora func(rel string) bool, f func(rel string) error) error {
	if !existe(raiz) {
		return nil
	}
	return filepath.WalkDir(raiz, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil // apagado enquanto se andava
			}
			return err
		}
		rel, err := filepath.Rel(raiz, p)
		switch {
		case err != nil:
			return err
		case d.IsDir() && fora(rel):
			return fs.SkipDir
		case !d.Type().IsRegular():
			return nil
		}
		return f(rel)
	})
}

func copiarArquivo(de, para string) error {
	o, err := os.Open(de)
	if err != nil {
		return err
	}
	defer o.Close()
	if err := os.MkdirAll(filepath.Dir(para), 0o755); err != nil {
		return err
	}
	d, err := os.OpenFile(para, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(d, o)
	return errors.Join(err, d.Close())
}

// ---------- o que a tela mostra ----------

type projetoMemoria struct {
	Nome      string `json:"nome"`
	Pasta     string `json:"pasta"` // "" se o compasso não conhece
	Paginas   int    `json:"paginas"`
	Atividade string `json:"atividade"` // RFC 3339, ou ""
	Workspace string `json:"-"`
}

type dadosMemoria struct {
	situacaoMemoria
	Projetos []projetoMemoria `json:"projetos"` // nil: só dá para saber com a memória funcionando
	Tamanho  int64            `json:"tamanho"`
	Copias   []copiaMemoria   `json:"copias"`
	Aviso    string           `json:"aviso"`    // a última cópia falhou
	Pendente string           `json:"pendente"` // o que ainda guarda texto apagado
}

func (m *memoria) listar(ctx context.Context) ([]projetoMemoria, error) {
	c := m.comando(ctx, m.dados, nil, "list-projects", "--json")
	c.Stdout, c.Stderr = nil, nil
	b, err := c.Output()
	var ps []struct {
		Workspace string `json:"workspace_name"`
		Nome      string `json:"project_name"`
		Paginas   int    `json:"page_count"`
		Atividade string `json:"last_updated"`
	}
	if err == nil {
		err = json.Unmarshal(b, &ps)
	}
	if err != nil {
		return nil, fmt.Errorf("a memória não disse quais projetos guarda: %w", err)
	}
	r := []projetoMemoria{}
	for _, p := range ps {
		if p.Nome == "scratch" && p.Paginas == 0 {
			continue // o programa o cria sozinho, vazio
		}
		r = append(r, projetoMemoria{p.Nome, "", p.Paginas, p.Atividade, p.Workspace})
	}
	return r, nil
}

func (n *Nucleo) dadosDaMemoria() (dadosMemoria, error) {
	m := n.mem
	d := dadosMemoria{situacaoMemoria: n.estadoMemoria(n.Casa), Copias: []copiaMemoria{}}
	if d.Modo == "do_dono" {
		return d, nil
	}
	var err error
	if d.Copias, err = m.listarCopias(); err != nil {
		return d, err
	}
	d.Pendente, d.Aviso = m.pendencia(), m.aviso()
	err = andar(m.dados, func(string) bool { return false }, func(rel string) error {
		if st, err := os.Lstat(filepath.Join(m.dados, rel)); err == nil {
			d.Tamanho += st.Size()
		}
		return nil
	})
	if err != nil || d.Modo != "nossa" {
		return d, err
	}
	ctx, cancelar := context.WithTimeout(n.ctx, prazoFimMemoria)
	defer cancelar()
	if d.Projetos, err = m.listar(ctx); err != nil {
		return d, err
	}
	ws, err := n.global.Workspaces(time.Time{})
	for i, p := range d.Projetos {
		if j := slices.IndexFunc(ws, func(w RegWorkspace) bool { return n.slugNoCanal(w) == p.Nome }); j >= 0 {
			d.Projetos[i].Pasta = ws[j].Caminho
		}
	}
	return d, err
}

func (m *memoria) aviso() string {
	if a := m.avisoCopia.Load(); a != nil {
		return *a
	}
	return ""
}

// semAgentesNaMemoria: o agente aberto com ela gravaria de volta o que foi apagado, e a ponte dele segura a pasta.
func (n *Nucleo) semAgentesNaMemoria() error {
	n.trava.Lock()
	var es []*espaco
	for _, e := range n.porID {
		es = append(es, e)
	}
	n.trava.Unlock()
	var abertos []string
	for _, e := range es {
		as, err := e.reg.AgentesVivos()
		if err != nil {
			return err
		}
		for _, a := range as {
			if a.NaFila() {
				continue
			}
			usa, err := e.comMemoria(a)
			if err != nil {
				n.eventoAgente(e, a, "usa_a_memoria", err)
				return recusado("não consegui ver se %s está usando a memória, e não mexi em nada. Tente de novo em instantes; se repetir, feche esse agente antes", a.SessaoNome)
			}
			if usa {
				abertos = append(abertos, a.SessaoNome)
			}
		}
	}
	if len(abertos) > 0 {
		slices.Sort(abertos)
		return recusado("feche antes os agentes que estão usando a memória: %s", strings.Join(abertos, ", "))
	}
	return nil
}

func (n *Nucleo) dadosDaMemoriaHTTP(w http.ResponseWriter, _ *http.Request) {
	d, err := n.dadosDaMemoria()
	responder(w, d, err)
}

type pedidoMemoria struct {
	Copia    string `json:"copia"`
	Projeto  string `json:"projeto"`
	Tudo     bool   `json:"tudo"`
	Confirma string `json:"confirma"` // repete o nome da cópia ou do projeto; para tudo, "apagar tudo"
}

// mudarMemoriaHTTP: POST /api/memoria/copiar, restaurar e apagar. Responde como o GET /api/memoria/dados, já com o resultado.
func (n *Nucleo) mudarMemoriaHTTP(w http.ResponseWriter, r *http.Request) {
	var p pedidoMemoria
	if !ler(w, r, &p) {
		return
	}
	feito := make(chan error, 1)
	n.noPrazo(n.ctx, func() { // como trabalho de fundo, para o servidor não sair no meio
		err := n.mudarMemoria(r.URL.Path, p)
		if err == nil {
			ctx, cancelar := context.WithTimeout(n.ctx, n.EsperaMemoria)
			defer cancelar()
			n.mem.esperar(ctx)
			if p.Projeto != "" {
				_ = n.mem.Copiar(true) // as cópias saíram junto com o projeto: os outros ganham uma nova já
			}
		}
		feito <- err
	})
	var d dadosMemoria
	var err error
	select {
	case err = <-feito:
	default:
		err = errors.New("o compasso está fechando. Abra de novo e confira a memória")
	}
	if err == nil {
		d, err = n.dadosDaMemoria()
	}
	responder(w, d, err)
}

func (n *Nucleo) mudarMemoria(rota string, p pedidoMemoria) error {
	if e, fora := n.mem.doDono(n.pastaConfigClaude(n.claudeDo(n.Casa)), n.Casa); fora {
		return recusado("isto só vale para a memória do compasso, e não mexi em nada: %s", e.Motivo)
	}
	alvo := p.Projeto
	switch {
	case strings.HasSuffix(rota, "/copiar"):
		return n.mem.Copiar(false)
	case strings.HasSuffix(rota, "/restaurar"):
		alvo = p.Copia
	case p.Tudo && p.Projeto != "":
		return errors.New("diga um projeto ou tudo, não os dois")
	case p.Tudo:
		alvo = confirmaTudo
	}
	if alvo == "" || p.Confirma != alvo {
		return fmt.Errorf("falta confirmar: escreva %q", alvo)
	}
	switch {
	case strings.HasSuffix(rota, "/restaurar"):
		return n.mem.Restaurar(p.Copia, n.semAgentesNaMemoria)
	case p.Tudo:
		return n.mem.ApagarTudo(n.semAgentesNaMemoria)
	}
	return n.mem.ApagarProjeto(p.Projeto, n.semAgentesNaMemoria)
}
