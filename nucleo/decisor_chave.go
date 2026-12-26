package main

// A chave de cada serviço do decisor: um arquivo por serviço, que só o usuário do Windows abre (gravarSoMeu) e cifrado pelo
// Windows para ele (DPAPI), ao lado do config.json. Ela entra pela rota de gravar e só sai no cabeçalho do pedido ao serviço:
// nenhuma resposta, erro, log ou linha de comando a leva.

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	reChaveDecisor    = regexp.MustCompile(`^[!-~]{8,512}$`)
	travaChaveDecisor sync.Mutex // gravar e apagar
	errChaveFechada   = errors.New("a chave gravada não abre neste computador ou neste usuário do Windows: grave-a de novo")
)

func (n *Nucleo) arqChaveDecisor(servico string) string {
	return filepath.Join(n.dados(n.Casa), "decisor-"+servico+".chave")
}

// peloWindows cifra ou abre com a senha do usuário do Windows. Sem janela: quem chama é um servidor.
func peloWindows(entra []byte, cifrar bool) ([]byte, error) {
	if len(entra) == 0 {
		return nil, errChaveFechada
	}
	in, out := windows.DataBlob{Size: uint32(len(entra)), Data: &entra[0]}, windows.DataBlob{}
	var err error
	if cifrar {
		err = windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return slices.Clone(unsafe.Slice(out.Data, out.Size)), nil
}

// chaveDecisor: "" = não há chave gravada.
func (n *Nucleo) chaveDecisor(servico string) (string, error) {
	b, err := os.ReadFile(n.arqChaveDecisor(servico))
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("não consegui ler o arquivo da chave: %w", err)
	}
	cifrada, err := base64.StdEncoding.DecodeString(string(b))
	if err != nil {
		return "", errChaveFechada
	}
	chave, err := peloWindows(cifrada, false)
	if err != nil || !reChaveDecisor.Match(chave) {
		return "", errChaveFechada
	}
	return string(chave), nil
}

func (n *Nucleo) gravarChaveDecisor(servico, chave string) error {
	chave = strings.TrimSpace(chave)
	if !reChaveDecisor.MatchString(chave) {
		return errors.New("isso não parece uma chave: esperava de 8 a 512 letras, números e sinais, sem espaço")
	}
	cifrada, err := peloWindows([]byte(chave), true)
	if err != nil {
		return fmt.Errorf("o Windows não cifrou a chave: %w", err)
	}
	travaChaveDecisor.Lock()
	defer travaChaveDecisor.Unlock()
	if err := os.MkdirAll(n.dados(n.Casa), 0o755); err != nil {
		return err
	}
	return gravarSoMeu(n.arqChaveDecisor(servico), base64.StdEncoding.EncodeToString(cifrada))
}

func (n *Nucleo) apagarChaveDecisor(servico string) error {
	travaChaveDecisor.Lock()
	defer travaChaveDecisor.Unlock()
	err := insistir(func() error { return os.Remove(n.arqChaveDecisor(servico)) })
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// ---------- as rotas, só do app ----------

type servicoNaTela struct {
	ID       string `json:"id"` // o do decisor_servico
	Nome     string `json:"nome"`
	TemChave bool   `json:"tem_chave"`
	Erro     string `json:"erro,omitempty"` // há uma gravada, e ela não abre
}

type listaDecisor struct {
	Servicos []servicoNaTela `json:"servicos"`
}

func (n *Nucleo) responderDecisor(w http.ResponseWriter, err error) {
	v := listaDecisor{[]servicoNaTela{}}
	for _, s := range n.decisor.servicos {
		chave, erro := n.chaveDecisor(s.id)
		x := servicoNaTela{ID: s.id, Nome: s.nome, TemChave: chave != ""}
		if erro != nil {
			x.Erro = erro.Error()
		}
		v.Servicos = append(v.Servicos, x)
	}
	responder(w, v, err)
}

func (n *Nucleo) decisorHTTP(w http.ResponseWriter, _ *http.Request) { n.responderDecisor(w, nil) }

func (n *Nucleo) servicoDecisor(id string) (servicoDecisor, error) {
	i := slices.IndexFunc(n.decisor.servicos, func(s servicoDecisor) bool { return s.id == id })
	if i < 0 {
		return servicoDecisor{}, fmt.Errorf("serviço %q não existe: use %s", id, strings.Join(idsDecisor(), " ou "))
	}
	return n.decisor.servicos[i], nil
}

func (n *Nucleo) gravarChaveHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Servico string `json:"servico"`
		Chave   string `json:"chave"`
	}
	if !ler(w, r, &p) {
		return
	}
	s, err := n.servicoDecisor(p.Servico)
	if err == nil {
		err = n.gravarChaveDecisor(s.id, p.Chave)
	}
	n.responderDecisor(w, err)
}

func (n *Nucleo) apagarChaveHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Servico string `json:"servico"`
	}
	if !ler(w, r, &p) {
		return
	}
	s, err := n.servicoDecisor(p.Servico)
	if err == nil {
		err = n.apagarChaveDecisor(s.id)
	}
	n.responderDecisor(w, err)
}

// testarChaveHTTP pergunta ao serviço se a chave gravada vale; nenhum texto de task vai junto.
func (n *Nucleo) testarChaveHTTP(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Servico string `json:"servico"`
	}
	if !ler(w, r, &p) {
		return
	}
	s, err := n.servicoDecisor(p.Servico)
	if err != nil {
		responder(w, nil, err)
		return
	}
	v := struct {
		OK     bool   `json:"ok"`
		Motivo string `json:"motivo,omitempty"`
	}{Motivo: "não há chave gravada"}
	if s.chave, s.erroChave = n.chaveDecisor(s.id); s.chave != "" || s.erroChave != nil {
		_, falha := n.decisor.chamar(r.Context(), s, http.MethodGet, s.testar, nil)
		v.OK, v.Motivo = falha == nil, ""
		if falha != nil {
			v.Motivo = falha.motivo
		}
	}
	responder(w, v, nil)
}
