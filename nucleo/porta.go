package main

// Quem atende numa porta deste computador. Pergunta ao Windows qual é o processo, e não por HTTP: vale para um programa que
// aceita a conexão e não responde, e para o nosso servidor enquanto ainda inicia.

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var pTabelaTCP = windows.NewLazySystemDLL("iphlpapi.dll").NewProc("GetExtendedTcpTable")

var prazoConexao = 300 * time.Millisecond // o teste o dá por vencido

// servidorVivo: alguém atende na porta. Só a conexão recusada diz que não: com o computador ocupado ela pode não sair no
// prazo, e aí quem sabe é a tabela do Windows.
func servidorVivo(porta int) bool {
	c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", porta), prazoConexao)
	if err == nil {
		c.Close()
		return true
	}
	return !errors.Is(err, windows.WSAECONNREFUSED) && donoDaPorta(porta) != 0
}

// servidorNoAr: true se é o compasso quem atende na porta; erro, para o dono ler, se é outro programa.
func servidorNoAr(porta int) (bool, error) {
	if !servidorVivo(porta) {
		return false, nil
	}
	pid := donoDaPorta(porta)
	nome := nomeProcesso(pid)
	// só o começo: o dev.ps1 renomeia o exe em uso para nucleo.velho-<data>.exe
	if strings.HasPrefix(strings.ToLower(nome), "nucleo") {
		return true, nil
	}
	quem := "outro programa: " + nome
	if nome == "" { // o Windows não deixa ver processo dele nem de outra conta
		quem = "um programa do Windows ou de outra conta deste computador"
	}
	return false, fmt.Errorf("A porta %d, que o compasso usa, está ocupada por %s (PID %d). Feche esse programa e abra o compasso de novo.", porta, quem, pid)
}

// donoDaPorta: o PID de quem recebe uma conexão em 127.0.0.1:porta (0: não achei). Quem escuta no endereço exato ganha
// de quem escuta em todos; em IPv6, "todos" costuma incluir o IPv4.
func donoDaPorta(porta int) uint32 {
	for _, t := range []struct {
		familia, linha, endereco, porta, pid int // tamanho da linha e onde cada campo começa nela
		quer                                 []byte
	}{
		{windows.AF_INET, 24, 4, 8, 20, []byte{127, 0, 0, 1}},
		{windows.AF_INET, 24, 4, 8, 20, make([]byte, 4)},
		{windows.AF_INET6, 56, 0, 20, 52, make([]byte, 16)},
	} {
		b := escutasTCP(t.familia)
		if len(b) < 4 {
			continue
		}
		n := int(binary.LittleEndian.Uint32(b))
		for l := b[4:]; n > 0 && len(l) >= t.linha; n, l = n-1, l[t.linha:] {
			if int(binary.BigEndian.Uint16(l[t.porta:])) == porta && bytes.HasPrefix(l[t.endereco:], t.quer) {
				return binary.LittleEndian.Uint32(l[t.pid:])
			}
		}
	}
	return 0
}

// escutasTCP: a tabela crua de quem escuta, a quantidade de linhas e depois elas. nil: o Windows não deu.
func escutasTCP(familia int) []byte {
	const soEscutas = 3 // TCP_TABLE_OWNER_PID_LISTENER
	b := make([]byte, 16<<10)
	for range 5 { // a tabela pode crescer entre uma chamada e outra
		tam := uint32(len(b))
		r, _, _ := pTabelaTCP.Call(uintptr(unsafe.Pointer(&b[0])), uintptr(unsafe.Pointer(&tam)), 0, uintptr(familia), soEscutas, 0)
		switch windows.Errno(r) {
		case 0:
			return b
		case windows.ERROR_INSUFFICIENT_BUFFER:
			b = make([]byte, tam+4<<10)
		default:
			return nil
		}
	}
	return nil
}

// nomeProcesso: o nome do arquivo do programa ("" se o Windows não deixar ver).
func nomeProcesso(pid uint32) string {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(h)
	b := make([]uint16, windows.MAX_LONG_PATH)
	n := uint32(len(b))
	if windows.QueryFullProcessImageName(h, 0, &b[0], &n) != nil {
		return ""
	}
	return filepath.Base(windows.UTF16ToString(b[:n]))
}
