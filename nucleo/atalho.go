package main

// O atalho "Compasso" da Área de Trabalho (nucleo instalar -atalho-app) guarda a pasta de um projeto, mas o app abre na Home.
// Em vez de regravar o atalho de quem já o tem, o "nucleo app" reconhece que veio dele e deixa a pasta de lado. Quem chama
// com -projeto de propósito, num terminal ou num atalho com outro nome, abre direto no projeto.

import (
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/sys/windows"
)

// nomeAtalhoApp: "Compasso" no stable e "Compasso dev" no dev.
func nomeAtalhoApp() string {
	return "Compasso" + strings.Replace(strings.TrimPrefix(nomeServidor(), "compasso"), "-", " ", 1)
}

// atalhoDeOrigem: o .lnk em que o dono clicou para abrir este processo; "" = não foi por um. É o Windows quem conta.
func atalhoDeOrigem() string {
	const tituloEhAtalho = 0x800 // STARTF_TITLEISLINKNAME
	var si windows.StartupInfo
	if err := windows.GetStartupInfo(&si); err != nil || si.Flags&tituloEhAtalho == 0 {
		return ""
	}
	return windows.UTF16PtrToString(si.Title)
}

// semProjetoDoAtalho tira o -projeto dos argumentos (os de depois do "app") do atalho do próprio compasso. Só quando não há
// nada além do que ele já gravou ali, em qualquer ordem: com outro argumento, o atalho faz o que o dono escreveu.
func semProjetoDoAtalho(lnk string, args []string) []string {
	if len(args)%2 != 0 || !strings.EqualFold(filepath.Base(lnk), nomeAtalhoApp()+".lnk") {
		return args
	}
	var resto []string
	for par := range slices.Chunk(args, 2) {
		switch par[0] {
		case "-projeto":
		case "-app", "-porta":
			resto = append(resto, par...)
		default:
			return args
		}
	}
	return resto
}
