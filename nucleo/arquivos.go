package main

// Miúdos de arquivo e texto usados no servidor inteiro: JSON no disco, a hora do registro e nome de pasta.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// dirNucleo: a pasta do núcleo antigo, que a migração e o log ainda leem.
func dirNucleo(projeto string) string { return filepath.Join(projeto, ".nucleo") }

func agora() string { return time.Now().Format(time.RFC3339) }

func lerJSON(caminho string, v any) error {
	b, err := os.ReadFile(caminho)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func gravarJSON(caminho string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(caminho), 0o755); err != nil {
		return err
	}
	tmp := caminho + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, caminho)
}

var semAcento = strings.NewReplacer("á", "a", "à", "a", "â", "a", "ã", "a", "é", "e", "ê", "e", "í", "i", "ó", "o", "ô", "o", "õ", "o", "ú", "u", "ü", "u", "ç", "c")

// slug: até 4 palavras (de 3 letras ou mais) do texto, sem acento, ligadas por hífen; vazio vira padrao.
func slug(texto, padrao string) string {
	var pal []string
	for _, p := range strings.FieldsFunc(semAcento.Replace(strings.ToLower(texto)), func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')
	}) {
		if len(pal) < 4 && len(p) > 2 {
			pal = append(pal, p)
		}
	}
	s := strings.Join(pal, "-")
	if len(s) > 40 {
		s = strings.TrimRight(s[:40], "-")
	}
	if s == "" {
		s = padrao
	}
	return s
}
