package main

// A conversa de um agente lida do disco: as linhas de um arquivo, para a frente e para trás, e a posição nas várias
// sessões dele. O que cada linha diz quem sabe é o conversa.go.

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// ---------- ler o arquivo ----------

// linhasDeTras chama f com cada linha completa antes de fim, da última para a primeira, até f devolver false. O que vem
// depois da última quebra ainda está sendo escrito e fica de fora.
func linhasDeTras(r io.ReaderAt, fim int64, f func(pos int64, l []byte) bool) error {
	var buf []byte
	aparado := false
	for ini, bloco := fim, int64(1<<20); ini > 0; {
		k := min(bloco, ini)
		novo := make([]byte, k+int64(len(buf)))
		if _, err := r.ReadAt(novo[:k], ini-k); err != nil {
			return err
		}
		copy(novo[k:], buf)
		buf, ini = novo, ini-k
		if !aparado {
			i := bytes.LastIndexByte(buf, '\n')
			buf = buf[:i+1]
			aparado = i >= 0
		}
		for len(buf) > 0 {
			i := bytes.LastIndexByte(buf[:len(buf)-1], '\n')
			if i < 0 && ini > 0 { // o começo da linha está no bloco anterior
				break
			}
			if !f(ini+int64(i+1), buf[i+1:len(buf)-1]) {
				return nil
			}
			buf = buf[:i+1]
		}
		if int64(len(buf)) >= bloco { // linha enorme (imagem): blocos maiores, para não recopiar muitas vezes
			bloco *= 2
		}
	}
	return nil
}

// linhasAdiante chama f com cada linha completa a partir de ini, até f devolver false; prox é o byte da linha seguinte.
func linhasAdiante(r io.ReaderAt, ini, fim int64, f func(pos int64, l []byte) bool) error {
	b := bufio.NewReaderSize(io.NewSectionReader(r, ini, max(fim-ini, 0)), 64<<10)
	for {
		l, err := b.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if !f(ini, l[:len(l)-1]) {
			return nil
		}
		ini += int64(len(l))
	}
}

// ---------- posição e sessões ----------

// posConversa vai e volta pela tela como texto fechado: sessão:byte, e no depois também o estado que a tela já conhece
// (sem ele, um "ocupado" que mudasse entre dois pedidos só apareceria no fim da espera).
type posConversa struct {
	sessao string // "" = o agente ainda não tinha sessão
	byte   int64
	estado string
}

func (p posConversa) String() string {
	s := fmt.Sprintf("%s:%d", p.sessao, p.byte)
	if p.estado != "" {
		s += ":" + p.estado
	}
	return s
}

func lerPosConversa(s string) (p posConversa, err error) {
	ps := strings.Split(s, ":")
	if len(ps) == 2 || len(ps) == 3 {
		p.sessao = ps[0]
		if p.byte, err = strconv.ParseInt(ps[1], 10, 64); err == nil && p.byte >= 0 {
			if len(ps) == 3 {
				p.estado = ps[2]
			}
			return p, nil
		}
	}
	return p, errors.New("posição da conversa inválida")
}

// leitorConversa lê as sessões de um agente como uma conversa só, da mais velha para a atual.
type leitorConversa struct {
	dir string // onde fica a cópia do compasso
	ss  []RegSessao
	naoLidos
}

func (e *espaco) leitorConversa(a RegAgente) (*leitorConversa, error) {
	ss, err := e.reg.Sessoes(a.ID)
	if err != nil {
		return nil, err
	}
	ss = slices.DeleteFunc(ss, func(s RegSessao) bool { return s.Transcricao == "" }) // o SessionStart não chegou
	slices.SortStableFunc(ss, func(x, y RegSessao) int {                              // a mesma ordem da UltimaSessao
		tx, _ := time.Parse(time.RFC3339, x.AbertaEm)
		ty, _ := time.Parse(time.RFC3339, y.AbertaEm)
		return tx.Compare(ty)
	})
	return &leitorConversa{dir: e.dir, ss: ss}, nil
}

// achar: -1 = de antes da primeira sessão. Sessão que não é deste agente é recusada.
func (l *leitorConversa) achar(p posConversa) (int, error) {
	if p.sessao == "" {
		return -1, nil
	}
	i := slices.IndexFunc(l.ss, func(s RegSessao) bool { return s.SessionID == p.sessao })
	if i < 0 {
		return 0, errors.New("a posição é de uma sessão que não é deste agente")
	}
	return i, nil
}

// abrir devolve a transcrição ou, se o Claude Code já a apagou, a cópia do compasso; nil = não há nenhuma das duas.
func (l *leitorConversa) abrir(k int) (*os.File, int64, error) {
	s := l.ss[k]
	f, err := os.Open(s.Transcricao)
	if errors.Is(err, os.ErrNotExist) && s.Copia != "" {
		f, err = os.Open(filepath.Join(l.dir, s.Copia))
	}
	if errors.Is(err, os.ErrNotExist) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, fmt.Errorf("abrir a conversa: %w", err)
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, 0, fmt.Errorf("abrir a conversa: %w", err)
	}
	return f, st.Size(), nil
}

func (l *leitorConversa) itens(k int, pos int64, linha []byte) []itemConversa {
	return itensDaLinha(posConversa{sessao: l.ss[k].SessionID, byte: pos}.String(), linha, &l.naoLidos)
}

func (l *leitorConversa) novaSessao(k int) itemConversa {
	s := l.ss[k]
	it := itemConversa{ID: s.SessionID + ":inicio", Tipo: "nova-sessao", Em: s.AbertaEm}
	if s.Origem == "resume" || s.Origem == "compact" { // aberta_em passou a ser a hora da retomada
		it.Em = ""
	}
	return it
}

// paraTras lê da posição (em -1 = o fim) para trás. antes "" = chegou ao começo; fim = depois da última linha
// completa da sessão k.
func (l *leitorConversa) paraTras(k int, em int64) (itens []itemConversa, antes string, fim int64, err error) {
	for primeira := k; k >= 0; k, em = k-1, -1 {
		f, tam, err := l.abrir(k)
		if err != nil {
			return nil, "", 0, err
		}
		parou := int64(0)
		if f != nil {
			if em < 0 || em > tam {
				em = tam
			}
			vista := false
			err = linhasDeTras(f, em, func(pos int64, linha []byte) bool {
				if k == primeira && !vista {
					fim, vista = pos+int64(len(linha))+1, true
				}
				novos := l.itens(k, pos, linha)
				slices.Reverse(novos)
				itens = append(itens, novos...)
				parou = pos
				return len(itens) < maxItens
			})
			f.Close()
			if err != nil {
				return nil, "", 0, fmt.Errorf("ler a conversa: %w", err)
			}
		}
		if parou > 0 {
			antes = posConversa{sessao: l.ss[k].SessionID, byte: parou}.String()
			break
		}
		if k > 0 {
			itens = append(itens, l.novaSessao(k))
		}
	}
	slices.Reverse(itens)
	return itens, antes, fim, nil
}

// adiante lê o que há depois da posição, passando para a sessão seguinte quando uma acaba.
func (l *leitorConversa) adiante(k int, em int64) (itens []itemConversa, _ int, _ int64, err error) {
	for {
		if k >= 0 {
			f, tam, err := l.abrir(k)
			if err != nil {
				return nil, 0, 0, err
			}
			if f != nil {
				em = min(em, tam) // a cópia devolvida ao lugar pode ser mais curta: o que vier depois dela é novo
				err = linhasAdiante(f, em, tam, func(pos int64, linha []byte) bool {
					itens = append(itens, l.itens(k, pos, linha)...)
					em = pos + int64(len(linha)) + 1
					return len(itens) < maxItens
				})
				f.Close()
				if err != nil {
					return nil, 0, 0, fmt.Errorf("ler a conversa: %w", err)
				}
			}
		}
		if len(itens) >= maxItens || k >= len(l.ss)-1 {
			return itens, k, em, nil
		}
		k, em = k+1, 0
		if k > 0 {
			itens = append(itens, l.novaSessao(k))
		}
	}
}

// algum: há um item que serve, em qualquer sessão? Da mais nova para a mais velha, até achar.
func (l *leitorConversa) algum(serve func(itemConversa) bool) (achou bool, err error) {
	for k := len(l.ss) - 1; k >= 0 && !achou; k-- {
		f, tam, err := l.abrir(k)
		if err != nil {
			return false, err
		}
		if f == nil {
			continue
		}
		err = linhasDeTras(f, tam, func(pos int64, linha []byte) bool {
			achou = slices.ContainsFunc(l.itens(k, pos, linha), serve)
			return !achou
		})
		f.Close()
		if err != nil {
			return false, fmt.Errorf("ler a conversa: %w", err)
		}
	}
	return achou, nil
}
