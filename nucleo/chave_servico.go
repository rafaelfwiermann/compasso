package main

// A chave de um serviço de fora (o decisor e a voz): um arquivo por chave, que só o usuário do Windows abre (gravarSoMeu) e
// cifrado pelo Windows para ele (DPAPI), ao lado do config.json. Ela entra pela rota de gravar e só sai no cabeçalho do pedido
// ao serviço: nenhuma resposta, erro, log ou linha de comando a leva.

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
	reChaveServico    = regexp.MustCompile(`^[!-~]{8,512}$`)
	travaChaveServico sync.Mutex // gravar e apagar
	errChaveFechada   = errors.New("a chave gravada não abre neste computador ou neste usuário do Windows: grave-a de novo")
)

// clienteSemRedirecionar é o de todo pedido que leva uma chave: redirecionar levaria o que foi mandado, e talvez a chave, a
// outro endereço; e numa conexão guardada o Go escreve no log o que o serviço mandar a mais, que pode ser a chave.
var clienteSemRedirecionar = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport:     semGuardarConexao(),
}

// semGuardarConexao: o transporte de sempre (com o proxy do ambiente), uma conexão por pedido.
func semGuardarConexao() http.RoundTripper {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.DisableKeepAlives = true
	return t
}

func (n *Nucleo) arqChaveServico(nome string) string {
	return filepath.Join(n.dados(n.Casa), nome+".chave")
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

// chaveServico: "" = não há chave gravada.
func (n *Nucleo) chaveServico(nome string) (string, error) {
	b, err := os.ReadFile(n.arqChaveServico(nome))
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
	if err != nil || !reChaveServico.Match(chave) {
		return "", errChaveFechada
	}
	return string(chave), nil
}

func (n *Nucleo) gravarChaveServico(nome, chave string) error {
	chave = strings.TrimSpace(chave)
	if !reChaveServico.MatchString(chave) {
		return errors.New("isso não parece uma chave: esperava de 8 a 512 letras, números e sinais, sem espaço")
	}
	cifrada, err := peloWindows([]byte(chave), true)
	if err != nil {
		return fmt.Errorf("o Windows não cifrou a chave: %w", err)
	}
	travaChaveServico.Lock()
	defer travaChaveServico.Unlock()
	if err := os.MkdirAll(n.dados(n.Casa), 0o755); err != nil {
		return err
	}
	return gravarSoMeu(n.arqChaveServico(nome), base64.StdEncoding.EncodeToString(cifrada))
}

func (n *Nucleo) apagarChaveServico(nome string) error {
	travaChaveServico.Lock()
	defer travaChaveServico.Unlock()
	err := insistir(func() error { return os.Remove(n.arqChaveServico(nome)) })
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
