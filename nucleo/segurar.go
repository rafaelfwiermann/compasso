package main

// O app aberto a partir do código-fonte segura os arquivos que usa (issue #173): apagar, renomear, regravar, reinstalar ou
// montar por engano na pasta dele falha com "arquivo em uso". É a trava do próprio Windows: cada arquivo fica aberto neste
// processo, o "nucleo app", só com leitura para os outros. Os handles não são herdáveis, e o Windows os fecha quando o
// processo sai, de qualquer jeito que saia.

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os/exec"
	"path/filepath"
	"slices"
	"sync"

	"golang.org/x/sys/windows"
)

// argRecarga: quem mexe no código abre com "nucleo app -recarga", sem a trava; o app, com esta opção, vigia o src.
const argRecarga = "--recarga"

// pastasDoApp: o que o app lê da pasta dele enquanto está aberto. package.json e recursos são do git e ficam soltos, para
// um git pull não parar no meio.
var pastasDoApp = []string{"dist", `node_modules\electron`, `node_modules\node-pty`, `node_modules\node-pty-nativo`, `node_modules\@xterm`}

// aoMesmoTempo: um de cada vez, a primeira abertura de arquivos novos levou 33 s; 16 de cada vez, 2,4 s.
const aoMesmoTempo = 16

// segurarApp segura o nucleo.exe, a memória ao lado dele e o app que a linha c vai abrir; o que devolve solta tudo. Não faz
// nada com -recarga nem no programa instalado. O que não der para segurar vai para o log, e o app abre assim mesmo. Tem de
// terminar antes de o app abrir: feito junto, um rm chegou antes.
func segurarApp(exe string, c *exec.Cmd) (soltar func()) {
	if slices.Contains(c.Args, argRecarga) || filepath.Base(c.Path) == exeInstalado {
		return func() {}
	}
	app := c.Args[1] // no código-fonte a linha é "electron.exe <app> …"
	raizes := []string{filepath.Join(filepath.Dir(exe), "memoria")}
	for _, p := range pastasDoApp {
		raizes = append(raizes, filepath.Join(app, p))
	}
	arqs := []string{exe}
	var falhas []error
	for _, raiz := range raizes {
		_ = filepath.WalkDir(raiz, func(p string, d fs.DirEntry, err error) error {
			switch {
			case errors.Is(err, fs.ErrNotExist): // nem toda instalação tem todas
			case err != nil:
				falhas = append(falhas, err)
			case d.Type().IsRegular():
				arqs = append(arqs, p)
			}
			return nil
		})
	}
	presos, erros := make([]windows.Handle, len(arqs)), make([]error, len(arqs))
	vagas := make(chan struct{}, aoMesmoTempo)
	var wg sync.WaitGroup
	for i, a := range arqs {
		vagas <- struct{}{}
		wg.Go(func() {
			presos[i], erros[i] = prender(a)
			<-vagas
		})
	}
	wg.Wait()
	for _, err := range erros {
		if err != nil {
			falhas = append(falhas, err)
		}
	}
	if len(falhas) > 0 {
		log.Printf("não consegui proteger %d arquivo(s) do app, que abre assim mesmo; o primeiro: %v", len(falhas), falhas[0])
	}
	return func() {
		for i, h := range presos {
			if erros[i] == nil {
				_ = windows.CloseHandle(h)
			}
		}
	}
}

// prender abre o arquivo deixando os outros só lerem: sem FILE_SHARE_WRITE nem FILE_SHARE_DELETE, o Windows nega regravar,
// renomear e apagar, inclusive a pasta onde ele está.
func prender(arq string) (windows.Handle, error) {
	p, err := windows.UTF16PtrFromString(arq)
	if err != nil {
		return 0, err
	}
	h, err := windows.CreateFile(p, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return 0, fmt.Errorf("%s: %w", arq, err)
	}
	return h, nil
}
