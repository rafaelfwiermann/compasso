package main

// O que o Windows conta de graça sobre arquivos: que algo mudou numa pasta e quais processos estão com um arquivo aberto.

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

// abrirDividido abre para leitura sem atrapalhar quem escreve, renomeia ou apaga (o os.Open impede os dois últimos).
func abrirDividido(arq string) (*os.File, error) {
	p, err := windows.UTF16PtrFromString(arq)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(p, windows.GENERIC_READ, dividir, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(h), arq), nil
}

const dividir = windows.FILE_SHARE_READ | windows.FILE_SHARE_WRITE | windows.FILE_SHARE_DELETE

// quemUsa: os pids com o arquivo aberto, este processo inclusive. Pasta de rede não sabe dizer, e dá erro.
func quemUsa(f *os.File) ([]int, error) {
	const processIdsUsingFile = 47 // FileProcessIdsUsingFileInformation
	var b [65]uintptr              // a conta e os pids; mais do que isso dá erro
	var io windows.IO_STATUS_BLOCK
	if err := windows.NtQueryInformationFile(windows.Handle(f.Fd()), &io, (*byte)(unsafe.Pointer(&b[0])), uint32(unsafe.Sizeof(b)), processIdsUsingFile); err != nil {
		return nil, err
	}
	var pids []int
	for _, p := range b[1:][:min(int(uint32(b[0])), len(b)-1)] {
		pids = append(pids, int(p))
	}
	return pids, nil
}

// vigiarPasta chama mudou com os caminhos inteiros do que mudou na pasta e abaixo dela, até o ctx acabar (nil) ou a pasta não
// servir mais. abriu roda quando a vigia já está de pé. Parada, só ocupa uma thread que dorme. O que muda enquanto o mudou roda
// fica guardado no Windows; se for demais, perde-se.
func vigiarPasta(ctx context.Context, pasta string, abriu func(), mudou func(caminhos []string)) error {
	p, err := windows.UTF16PtrFromString(pasta)
	if err != nil {
		return err
	}
	h, err := windows.CreateFile(p, windows.FILE_LIST_DIRECTORY, dividir, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OVERLAPPED, 0)
	if err != nil {
		return err
	}
	cancelou := make(chan struct{})
	soltar := context.AfterFunc(ctx, func() { _ = windows.CancelIoEx(h, nil); close(cancelou) })
	defer func() {
		if !soltar() {
			<-cancelou // o handle não pode fechar com o cancelamento em cima dele
		}
		_ = windows.CloseHandle(h)
	}()
	b := make([]uint32, 16<<10) // 64 KB, o teto numa pasta de rede; uint32 pelo alinhamento que o Windows pede
	for primeira := true; ; primeira = false {
		var o windows.Overlapped
		err := windows.ReadDirectoryChanges(h, (*byte)(unsafe.Pointer(&b[0])), uint32(len(b)*4), true,
			windows.FILE_NOTIFY_CHANGE_FILE_NAME|windows.FILE_NOTIFY_CHANGE_SIZE|windows.FILE_NOTIFY_CHANGE_LAST_WRITE, nil, &o, 0)
		if err != nil && !errors.Is(err, windows.ERROR_IO_PENDING) {
			return err
		}
		if primeira {
			abriu()
		}
		if ctx.Err() != nil { // o cancelamento pode ter vindo antes do pedido
			_ = windows.CancelIoEx(h, nil)
		}
		var n uint32
		err = windows.GetOverlappedResult(h, &o, &n, true)
		if ctx.Err() != nil {
			return nil
		}
		if err != nil {
			return err
		}
		if caminhos := lerAvisos(b, n, pasta); len(caminhos) > 0 {
			mudou(caminhos)
		}
	}
}

// lerAvisos: cada caminho uma vez, na ordem.
func lerAvisos(b []uint32, n uint32, pasta string) (caminhos []string) {
	vistos := map[string]bool{}
	for o := uint32(0); n > 0; {
		i := (*windows.FileNotifyInformation)(unsafe.Pointer(&b[o/4]))
		c := filepath.Join(pasta, windows.UTF16ToString(unsafe.Slice(&i.FileName, i.FileNameLength/2)))
		if !vistos[c] {
			vistos[c] = true
			caminhos = append(caminhos, c)
		}
		if i.NextEntryOffset == 0 {
			break
		}
		o += i.NextEntryOffset
	}
	return caminhos
}
