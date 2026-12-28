package main

// Junção do Windows: uma pasta que é outra. Diferente do atalho simbólico, não pede administrador nem o modo de desenvolvedor.
// Apagar por dentro dela apaga o original: quem cria uma aqui nunca apaga o que ela mostra.

import (
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"

	"golang.org/x/sys/windows"
)

// criarJuncao faz onde, que não pode existir, mostrar a pasta alvo. Nasce com outro nome e só no fim ganha o dela: não fica pela metade.
func criarJuncao(onde, alvo string) error {
	tmp, err := os.MkdirTemp(filepath.Dir(onde), "*.tmp")
	if err != nil {
		return err
	}
	if err = apontarPasta(tmp, alvo); err == nil {
		err = insistir(func() error { return os.Rename(tmp, onde) })
	}
	if err != nil {
		return errors.Join(err, os.Remove(tmp)) // só a junção: o Remove não entra nela
	}
	return nil
}

// apontarPasta grava na pasta, vazia, o REPARSE_DATA_BUFFER de uma junção.
func apontarPasta(pasta, alvo string) error {
	nome, err := windows.UTF16PtrFromString(pasta)
	if err != nil {
		return err
	}
	h, err := windows.CreateFile(nome, windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return &os.PathError{Op: "abrir", Path: pasta, Err: err}
	}
	defer windows.CloseHandle(h)
	real, mostra := utf16.Encode([]rune(`\??\`+alvo)), utf16.Encode([]rune(alvo))
	nomes := append(append(append(real, 0), mostra...), 0)
	b := binary.LittleEndian.AppendUint32(nil, windows.IO_REPARSE_TAG_MOUNT_POINT)
	for _, x := range []int{8 + 2*len(nomes), 0, 0, 2 * len(real), 2 * (len(real) + 1), 2 * len(mostra)} {
		b = binary.LittleEndian.AppendUint16(b, uint16(x))
	}
	for _, x := range nomes {
		b = binary.LittleEndian.AppendUint16(b, x)
	}
	var veio uint32
	if err := windows.DeviceIoControl(h, windows.FSCTL_SET_REPARSE_POINT, &b[0], uint32(len(b)), nil, 0, &veio, nil); err != nil {
		return &os.PathError{Op: "ligar", Path: pasta, Err: err}
	}
	return nil
}

// caminhoReal segue junções e atalhos até a pasta de verdade. O filepath.EvalSymlinks não serve: ele para nas junções.
func caminhoReal(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	b := make([]uint16, windows.MAX_LONG_PATH)
	tam, err := windows.GetFinalPathNameByHandle(windows.Handle(f.Fd()), &b[0], uint32(len(b)), 0)
	if err != nil || int(tam) >= len(b) {
		return "", fmt.Errorf("não consegui saber onde fica a pasta: %w", errors.Join(err, os.ErrInvalid))
	}
	s := windows.UTF16ToString(b[:tam])
	if rede, ok := strings.CutPrefix(s, `\\?\UNC\`); ok {
		return `\\` + rede, nil
	}
	return strings.TrimPrefix(s, `\\?\`), nil
}
