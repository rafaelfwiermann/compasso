package main

// Miúdos de arquivo e texto usados no servidor inteiro: JSON no disco, a hora do registro e nome de pasta.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

// dirNucleo: a pasta do núcleo antigo, que a migração e o log ainda leem.
func dirNucleo(projeto string) string { return filepath.Join(projeto, ".nucleo") }

func agora() string { return time.Now().Format(time.RFC3339) }

// agoraMs: para as horas de sessão, que se comparam entre si e podem cair no mesmo segundo.
func agoraMs() string { return time.Now().Format("2006-01-02T15:04:05.000Z07:00") }

// lerArquivo lê o que outro pode estar gravando: no instante da troca (gravarTrocando), o Windows diz a quem lê que o arquivo
// está em uso, e a leitura espera como a gravação espera.
func lerArquivo(caminho string) ([]byte, error) { return lerTentando(caminho, insistir) }

func lerTentando(caminho string, tentar func(ler func() error) error) (b []byte, err error) {
	_ = tentar(func() error {
		if b, err = os.ReadFile(caminho); errors.Is(err, windows.ERROR_SHARING_VIOLATION) {
			return err
		}
		return nil // lido, ou um erro que esperar não resolve
	})
	return b, err
}

// lerJSON aceita o BOM: o Bloco de Notas e o PowerShell 5 gravam com ele.
func lerJSON(caminho string, v any) error {
	b, err := lerArquivo(caminho)
	if err != nil {
		return err
	}
	return json.Unmarshal(semBOM(b), v)
}

func semBOM(b []byte) []byte { return bytes.TrimPrefix(b, []byte("\ufeff")) }

func gravarJSON(caminho string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return gravarAtomico(caminho, string(b))
}

// insistir por até 2 s: o Windows recusa trocar ou abrir um arquivo enquanto outro programa (o antivírus, por exemplo) está
// nele. O que não existe não aparece esperando.
func insistir(f func() error) (err error) {
	for range 20 {
		if err = f(); err == nil || errors.Is(err, os.ErrNotExist) {
			return err
		}
		time.Sleep(100 * time.Millisecond)
	}
	return err
}

// gravarAtomico: quem lê vê o arquivo velho ou o novo inteiro. Com alguém no arquivo, insiste: quem grava com trava na mão
// segura os outros por até 2 s (a ordem das travas está em nucleo.go), e nunca com a n.trava.
func gravarAtomico(arq, texto string) error { return gravarTrocando(arq, texto, insistir) }

// gravarUmaVez é o gravarAtomico que não insiste: para o que se refaz sozinho logo depois.
func gravarUmaVez(arq, texto string) error {
	return gravarTrocando(arq, texto, func(trocar func() error) error { return trocar() })
}

var errMudou = errors.New("o arquivo mudou enquanto se gravava")

// gravarSeNaoMudou troca o arquivo só se ele ainda é o que se leu (era; vazio, também o que não existe), olhando de novo a cada tentativa.
// shortcut: entre olhar e trocar sobra um instante, porque o Windows não faz os dois juntos; usar a trava do programa dono do arquivo, se
// ele disser qual é.
func gravarSeNaoMudou(arq, texto string, era []byte) error {
	mudou := false
	err := gravarTrocando(arq, texto, func(trocar func() error) error {
		return insistir(func() error {
			agora, err := os.ReadFile(arq)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			if mudou = !bytes.Equal(semBOM(agora), era); mudou {
				return nil
			}
			return trocar()
		})
	})
	if mudou {
		return errMudou
	}
	return err
}

func gravarTrocando(arq, texto string, tentar func(trocar func() error) error) error {
	if err := os.MkdirAll(filepath.Dir(arq), 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(arq), "*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name()) // depois do Rename não há o que apagar
	_, err = f.WriteString(texto)
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	return tentar(func() error { return os.Rename(f.Name(), arq) })
}

// gravarGuardando grava o arquivo (task.md, F3.md); o anterior, se mudou, fica ao lado como task-1.md, F3-1.md. É uma cópia: numa
// queda no meio, o arquivo continua no lugar.
func gravarGuardando(arq, texto string) error {
	velho, err := lerArquivo(arq)
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return err
	case string(velho) == texto:
		return nil
	default:
		if err := guardarAoLado(arq, string(velho)); err != nil {
			return err
		}
	}
	return gravarAtomico(arq, texto)
}

// guardarAoLado grava o texto velho de arq no primeiro nome livre: task-1.md, task-2.md.
func guardarAoLado(arq, velho string) error {
	ext := filepath.Ext(arq)
	copia := func(i int) string { return fmt.Sprintf("%s-%d%s", strings.TrimSuffix(arq, ext), i, ext) }
	i := 1
	for existe(copia(i)) {
		i++
	}
	return gravarAtomico(copia(i), velho)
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

// Histórico numerado (00000001.ext): o da tabela e o de cada workflow.
const maxCopias = 20

var reCopia = regexp.MustCompile(`^[0-9]{8}$`)

// copiasNumeradas: os ids das cópias de uma pasta, do mais velho ao mais novo.
func copiasNumeradas(dir, ext string) ([]string, error) {
	itens, err := os.ReadDir(dir) // já vem em ordem de nome
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	var ids []string
	for _, x := range itens {
		if id, ok := strings.CutSuffix(x.Name(), ext); ok && reCopia.MatchString(id) {
			ids = append(ids, id)
		}
	}
	return ids, nil
}

// guardarNumerada grava a próxima cópia e apaga as que passam de maxCopias.
func guardarNumerada(dir, ext string, b []byte) error {
	ids, err := copiasNumeradas(dir, ext)
	if err != nil {
		return err
	}
	num := 0
	if len(ids) > 0 {
		fmt.Sscanf(ids[len(ids)-1], "%d", &num)
	}
	id := fmt.Sprintf("%08d", num+1)
	if err := gravarAtomico(filepath.Join(dir, id+ext), string(b)); err != nil {
		return err
	}
	ids = append(ids, id)
	for _, velho := range ids[:max(0, len(ids)-maxCopias)] {
		os.Remove(filepath.Join(dir, velho+ext)) // o que não sair agora sai na próxima
	}
	return nil
}
