package main

// O lado do ajudante e a leitura da entrega: c-my-task, c-deliver e c-result.

import (
	"cmp"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

type argsMinha struct {
	ID string `json:"id,omitempty" jsonschema:"opcional: o servidor já sabe a sua task"`
}
type argsResultado struct {
	ID       string `json:"id" jsonschema:"id da task (005-slug ou só 005)"`
	N        int    `json:"n,omitempty" jsonschema:"número da entrega; sem ele, a última"`
	Completo bool   `json:"completo,omitempty" jsonschema:"true: a entrega inteira; sem ele, a longa vem cortada"`
}
type argsEntregar struct {
	ID       string `json:"id,omitempty" jsonschema:"opcional: o servidor já sabe a sua task"`
	Estado   string `json:"estado" jsonschema:"done, blocked ou failed"`
	Resumo   string `json:"resumo" jsonschema:"3-6 linhas: o que foi feito e o resultado; em blocked, a pergunta"`
	Detalhes string `json:"detalhes,omitempty" jsonschema:"entregáveis, arquivo:linha, riscos"`
	RegProva
}

func (n *Nucleo) minhaTask(c chamador, a argsMinha) (string, error) {
	t, err := c.minha(a.ID)
	if err != nil {
		return "", err
	}
	codex, err := c.e.emCodex(c.a)
	if err != nil {
		return "", err
	}
	if codex {
		if err := n.conferirGuarda(c); err != nil {
			return "", err
		}
	}
	b, err := os.ReadFile(filepath.Join(c.e.dirTask(c.m, t), "task.md"))
	if err != nil {
		return "", err
	}
	recado, err := c.e.avisos(c.a.ID, "resposta") // o que o c-continue mandou a quem estava pausado
	if err != nil {
		return "", err
	}
	dir := filepath.Join(c.e.dirTask(c.m, t), c.a.Codigo())
	p := protocoloDoClaude
	p.extra = linhaSkills(dir) + c.e.linhaMemoria(c.a) + linhaMCPs(dir)
	if n.recusaNavegador(c.e, c.a) == nil {
		p.extra += linhaDoNavegador
	}
	if codex {
		p = protocoloDoCodex
	}
	dono := blocoDoDono(n.config().TextoProtocolo)
	if dono != "" {
		dono += "\n"
	}
	return c.cabecalho() + "\n\n" + recado + textoDoProtocolo(t.Codigo, p, c.e.linhaPasta(c.m, t, c.a)+p.extra) + dono + string(b), nil
}

// textoDoProtocolo: o que vai antes da task. linhas: as que dependem deste ajudante (pasta, skills, memória, MCPs).
func textoDoProtocolo(task string, p protocolo, linhas string) string {
	return fmt.Sprintf(`# Protocolo do ajudante (task %s)
- Faça o que a task pede, do jeito mais direto; decida sozinho os detalhes.
- Cuidado: não apague nem reescreva o que a task não pede; nada de git commit/push nem SVN de escrita; não mexa em .compasso\.
- Pasta temporária: anote o caminho ao criar e apague por ele, escrito por extenso%s.
- Mexeu em código: rode o build e os testes que existirem.
- Só pare (estado blocked) se faltar dado ou decisão que só o dono tem; diga o que precisa.
%s- No fim: c-deliver(estado done|blocked|failed, resumo do que foi feito, detalhes). O compasso avisa o orquestrador%s.
- Mudou arquivo? No c-deliver, preencha também arquivos, provas (cada coisa que rodou ou olhou, o que deu e se passou; a que falhou também entra) e nao_conferi (o que ficou sem conferir e por quê).
%s- Não feche a janela: o orquestrador fecha.

`, task, p.apagar, linhas, p.recado, p.reaberto)
}

// protocolo: o que muda no texto do c-my-task conforme o programa em que o ajudante roda.
type protocolo struct{ apagar, extra, recado, reaberto string }

var protocoloDoClaude = protocolo{apagar: "; rm com $(...), variável ou * trava", recado: "; não mande SendMessage",
	reaberto: "- Reaberto depois de entregar: converse com o dono e só chame c-deliver de novo se o resultado mudar.\n"}

func (n *Nucleo) entregar(c chamador, a argsEntregar) (string, error) {
	if a.Estado != "done" && a.Estado != "blocked" && a.Estado != "failed" {
		return "", fmt.Errorf("estado %q: use done, blocked ou failed", a.Estado)
	}
	a.Resumo = strings.TrimSpace(a.Resumo)
	if a.Resumo == "" {
		return "", errors.New("resumo vazio")
	}
	t, err := c.minha(a.ID)
	if err != nil {
		return "", err
	}
	dir := filepath.Join(c.e.dirTask(c.m, t), c.a.Codigo())
	prova, err := pedirProva(dir, a.Estado, a.RegProva.limpa())
	if err != nil {
		return "", err
	}
	ent, err := c.e.reg.Entregar(c.a.ID, a.Estado, a.Resumo, prova)
	if err != nil {
		return "", err
	}
	md := fmt.Sprintf("# Resultado — %s\n## Status: %s\n## Resumo\n%s\n%s## Detalhes\n%s\n", t.Codigo, a.Estado, a.Resumo, secaoProva(ent.Prova), strings.TrimSpace(a.Detalhes))
	err = gravarAtomico(arqEntrega(c, t, ent.N), md)
	n.evento(c.e.Caminho, map[string]any{"ev": "aviso", "task": t.Codigo, "estado": a.Estado, "agente": c.a.SessaoNome, "n": ent.N})
	n.publicar(Evento{Tipo: "entrega", WS: c.e.ID, Agente: c.a.ID})
	n.avisar(c.e, c.m.ID) // depois do arquivo, que o c-result vai ler
	n.fundo(func() { n.copiar(c.e, c.a) })
	if err != nil {
		return "", fmt.Errorf("a entrega %d ficou só com o resumo, o arquivo não foi gravado (chame c-deliver de novo): %w", ent.N, err)
	}
	return fmt.Sprintf("Entregue (%s). O orquestrador é avisado pelo compasso. Não feche a janela.", a.Estado), nil
}

func arqEntrega(c chamador, t RegTask, n int) string {
	return filepath.Join(c.e.dirTask(c.m, t), fmt.Sprintf("entrega-%d.md", n))
}

func (n *Nucleo) resultado(c chamador, a argsResultado) (string, error) {
	t, err := c.task(a.ID)
	if err != nil {
		return "", err
	}
	ent, err := c.e.reg.LerEntrega(t.ID, a.N, c.a.ID)
	if errors.Is(err, sql.ErrNoRows) {
		aj, err := c.e.ajudante(t)
		if err != nil {
			return "", err
		}
		return "", fmt.Errorf("%s sem essa entrega: %s", t.Codigo, c.e.linhaTask(c.m, t, aj))
	}
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(arqEntrega(c, t, ent.N))
	if err != nil {
		return fmt.Sprintf("# Resultado — %s\n## Status: %s\n## Resumo\n%s\n%s(arquivo da entrega ilegível: %v)\n", t.Codigo, ent.Estado, ent.Resumo, secaoProva(ent.Prova), err), nil
	}
	md := string(b)
	fim := corteResultado(md, cmp.Or(secaoProva(ent.Prova), ent.Resumo))
	if a.Completo || fim == len(md) {
		return md, nil
	}
	qual := ""
	if a.N != 0 {
		qual = fmt.Sprintf(", n: %d", a.N)
	}
	return fmt.Sprintf("%s\n\n[cortado: faltam %d de %d caracteres. Para ver tudo: c-result(%q%s, completo: true) ou o arquivo %s]\n",
		strings.TrimRight(md[:fim], "\r\n"), utf8.RuneCountInString(md[fim:]), utf8.RuneCountInString(md), t.Codigo, qual, arqEntrega(c, t, ent.N)), nil
}

// maxResultado (bytes): o quanto da entrega o c-result mostra sem completo; na M1 a mediana é 3,4 mil.
const maxResultado = 6000

// corteResultado diz até onde mostrar: no fim de uma linha quando há uma perto, sem partir caractere e nunca antes do
// fim de inteiro (a prova ou, sem ela, o resumo). Sobrando pouco, mostra tudo.
func corteResultado(md, inteiro string) int {
	fim := maxResultado
	if i := strings.Index(md, inteiro); i >= 0 {
		fim = max(fim, i+len(inteiro))
	}
	if len(md) <= fim+500 {
		return len(md)
	}
	if i := strings.LastIndexByte(md[:fim], '\n'); i >= fim-500 {
		return i
	}
	for !utf8.RuneStart(md[fim]) {
		fim--
	}
	return fim
}
