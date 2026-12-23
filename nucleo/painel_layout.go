package main

// O layout dos painéis no Windows Terminal, só a conta: qual painel dividir, a árvore e as teclas que igualam os tamanhos.

import (
	"math"
)

// Layout da aba: orquestrador = painel 0 (metade esquerda, nunca muda); os workers formam a árvore da metade direita.
// Alvo: até 4 workers, uma coluna de alturas iguais; de 5 a 8, as linhas se dividem em duas subcolunas.
// O wt 1.25 só divide painéis folha pela linha de comando: o worker novo divide a maior folha (empate: a última, para a
// coluna ser a cadeia W1/(W2/(W3...)), em que toda divisão tem um painel para focar). Depois de abrir ou fechar,
// layout() mede os painéis e corrige cada divisão com a tecla resizePane do wt (Alt+Shift+seta), como o Igualar-Paineis.
type no struct {
	ID  string `json:"id,omitempty"`  // folha: id da task
	Dir string `json:"dir,omitempty"` // nó: H = B abaixo de A; V = B à direita de A
	A   *no    `json:"a,omitempty"`
	B   *no    `json:"b,omitempty"`
}

type folha struct {
	ID   string
	W, H float64 // fração da metade direita no layout alvo
}

// conta: linhas (dir H) ou colunas (dir V) da subárvore no layout alvo; somam na mesma direção, a maior vale na outra.
func conta(n *no, dir string) float64 {
	if n.ID != "" {
		return 1
	}
	a, b := conta(n.A, dir), conta(n.B, dir)
	if n.Dir == dir {
		return a + b
	}
	return max(a, b)
}

// fracaoA: quanto do nó o 1º filho ocupa no alvo (linhas iguais, subcolunas iguais).
func fracaoA(n *no) float64 {
	a, b := conta(n.A, n.Dir), conta(n.B, n.Dir)
	return a / (a + b)
}

func folhas(n *no) []folha {
	var out []folha
	var anda func(n *no, w, h float64)
	anda = func(n *no, w, h float64) {
		switch {
		case n == nil:
		case n.ID != "":
			out = append(out, folha{n.ID, w, h})
		case n.Dir == "V":
			f := fracaoA(n)
			anda(n.A, w*f, h)
			anda(n.B, w*(1-f), h)
		default:
			f := fracaoA(n)
			anda(n.A, w, h*f)
			anda(n.B, w, h*(1-f))
		}
	}
	anda(n, 1, 1)
	return out
}

// escolher: quantos "nextInOrder" a partir do orquestrador até o painel a dividir, a direção e o id dele.
func escolher(raiz *no) (k int, dir, alvo string) {
	fs := folhas(raiz)
	if len(fs) == 0 {
		return 0, "V", "" // 1º worker: divide o orquestrador ao meio
	}
	m := 0
	for i, f := range fs {
		if f.W*f.H >= fs[m].W*fs[m].H-1e-9 {
			m = i
		}
	}
	dir = "H"
	if fs[m].H <= 0.25+1e-9 {
		dir = "V"
	}
	return m + 1, dir, fs[m].ID
}

func inserir(raiz *no, alvo, id, dir string) *no {
	if raiz == nil {
		return &no{ID: id}
	}
	if raiz.ID != "" {
		if raiz.ID == alvo {
			return &no{Dir: dir, A: raiz, B: &no{ID: id}}
		}
		return raiz
	}
	return &no{Dir: raiz.Dir, A: inserir(raiz.A, alvo, id, dir), B: inserir(raiz.B, alvo, id, dir)}
}

// remover: como o wt, o irmão herda o espaço do painel fechado.
func remover(raiz *no, id string) *no {
	return podar(raiz, func(x string) bool { return x != id })
}

func podar(n *no, fica func(string) bool) *no {
	if n == nil {
		return nil
	}
	if n.ID != "" {
		if fica(n.ID) {
			return n
		}
		return nil
	}
	a, b := podar(n.A, fica), podar(n.B, fica)
	switch {
	case a == nil:
		return b
	case b == nil:
		return a
	}
	return &no{Dir: n.Dir, A: a, B: b}
}

// ---- redimensionar ----

// Tam: linhas e colunas visíveis do console de um painel.
type Tam struct{ L, C int }

// passo: focar o painel K (nextInOrder a partir do orquestrador) e dar Vezes toques de Alt+Shift+Seta.
type passo struct {
	K     int
	Seta  string // down | up | right | left
	Vezes int
}

// medida: tamanho medido da subárvore na direção dir (soma na mesma direção, a maior na outra).
func medida(n *no, dir string, tam map[string]Tam) float64 {
	if n.ID != "" {
		if dir == "H" {
			return float64(tam[n.ID].L)
		}
		return float64(tam[n.ID].C)
	}
	a, b := medida(n.A, dir, tam), medida(n.B, dir, tam)
	if n.Dir == dir {
		return a + b
	}
	return max(a, b)
}

// alca: folha cuja divisão mais próxima na direção dir é a do nó pai (o resizePane do wt move essa divisão).
func alca(n *no, dir string) *no {
	if n.ID != "" {
		return n
	}
	if n.Dir == dir {
		return nil
	}
	if f := alca(n.A, dir); f != nil {
		return f
	}
	return alca(n.B, dir)
}

// passos: para cada divisão, os toques que levam a fração medida do 1º filho à do alvo. O wt move 5% do nó por toque,
// e para baixo ou para a direita o 1º filho cresce. A proporção de cada nó é relativa, então uma medição basta.
func passos(raiz *no, tam map[string]Tam) []passo {
	idx := map[string]int{}
	for i, f := range folhas(raiz) {
		idx[f.ID] = i + 1
	}
	var out []passo
	var anda func(x *no)
	anda = func(x *no) {
		if x == nil || x.ID != "" {
			return
		}
		h := alca(x.A, x.Dir)
		if h == nil {
			h = alca(x.B, x.Dir)
		}
		a, b := medida(x.A, x.Dir, tam), medida(x.B, x.Dir, tam)
		if h != nil && a+b > 0 {
			v := int(math.Round((fracaoA(x) - a/(a+b)) / 0.05))
			seta := map[string][2]string{"H": {"down", "up"}, "V": {"right", "left"}}[x.Dir]
			switch {
			case v > 0:
				out = append(out, passo{idx[h.ID], seta[0], v})
			case v < 0:
				out = append(out, passo{idx[h.ID], seta[1], -v})
			}
		}
		anda(x.A)
		anda(x.B)
	}
	anda(raiz)
	return out
}
