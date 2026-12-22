package main

// Cópia da transcrição de uma sessão do Claude Code (<id>.jsonl e a pasta <id>\) para o .compasso do projeto.
// Byte a byte, sem ler o conteúdo; a origem pode estar aberta em escrita pelo claude.

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// copiarTranscricao copia origem (o transcript_path, <id>.jsonl) e a pasta <id>\ ao lado, se houver, para dentro de destino.
// Um arquivo já copiado só é sobrescrito se a origem for maior, ou do mesmo tamanho e mais nova: a cópia nunca encolhe.
func copiarTranscricao(origem, destino string) error {
	if err := copiarSeMaior(origem, filepath.Join(destino, filepath.Base(origem))); err != nil {
		return err
	}
	pasta := strings.TrimSuffix(origem, filepath.Ext(origem))
	if _, err := os.Stat(pasta); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	var erros []error // um arquivo com problema não impede os outros
	err := filepath.WalkDir(pasta, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			erros = append(erros, err)
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(pasta, p)
		if err == nil {
			err = copiarSeMaior(p, filepath.Join(destino, filepath.Base(pasta), rel))
		}
		if err != nil {
			erros = append(erros, err)
		}
		return nil
	})
	return errors.Join(append(erros, err)...)
}

// copiarSeMaior grava num temporário e renomeia: falha no meio não estraga a cópia anterior.
func copiarSeMaior(origem, destino string) error {
	in, err := os.Open(origem)
	if err != nil {
		return err
	}
	defer in.Close()
	o, err := in.Stat()
	if err != nil {
		return err
	}
	if d, err := os.Stat(destino); err == nil {
		if o.Size() < d.Size() || (o.Size() == d.Size() && !o.ModTime().After(d.ModTime())) {
			return nil
		}
	}
	if err := os.MkdirAll(filepath.Dir(destino), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(destino), "copia-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // depois do rename não há o que remover
	_, err = io.Copy(tmp, in)
	if err = errors.Join(err, tmp.Close()); err != nil {
		return err
	}
	_ = os.Chtimes(tmp.Name(), o.ModTime(), o.ModTime())
	err = os.Rename(tmp.Name(), destino)
	// no Windows o rename dá "Access denied" enquanto alguém lê o destino
	for i := 1; err != nil && i <= 5; i++ {
		time.Sleep(time.Duration(i) * 20 * time.Millisecond)
		err = os.Rename(tmp.Name(), destino)
	}
	return err
}
