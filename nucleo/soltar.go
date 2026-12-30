package main

// O projeto que ninguém usa sai da memória e solta o banco: com ele preso, o Windows não deixa mover nem renomear a pasta,
// mesmo com o projeto fechado na tela. Quem ainda estava no meio de algo (a cópia de uma conversa, um pedido da tela) termina:
// o banco não é fechado na mão dele, só deixa de ficar aberto entre um uso e outro.

import (
	"database/sql"
	"runtime"
	"strings"
	"time"
)

// fecharSolto é a folga entre ninguém mais alcançar o registro e o banco fechar. Quem está no meio de um uso guarda só o
// *sql.DB, então o coletor pode passar com um pedido ainda na fila da conexão, que falharia com o banco fechado. O
// database/sql não diz quantos esperam, e a fila não anda em ordem de chegada: sobra dar tempo a ela. Solto, o banco não
// segura arquivo nenhum, e a espera não prende a pasta.
const fecharSolto = time.Minute

// Prender deixa o banco aberto entre um uso e outro, para quem trabalha nele.
func (r *Registro) Prender() { r.db.SetMaxIdleConns(1) }

// Soltar faz cada uso abrir e fechar o arquivo.
func (r *Registro) Soltar() { r.db.SetMaxIdleConns(-1) }

// abrirPeloDono carrega o projeto, que fica na memória até o dono o fechar.
func (n *Nucleo) abrirPeloDono(pasta string) (*espaco, error) {
	e, err := n.pegar(func() (*espaco, error) {
		return n.abrirEspaco(pasta, func(reg *Registro) (RegWorkspace, error) { return n.global.AbrirWorkspace(pasta, reg) })
	}, func(e *espaco) {
		e.doDono = true
		e.reg.Prender()
	})
	if err == nil {
		n.chamarPausados(e)
	}
	return e, err
}

// usar carrega o projeto para um pedido que pode abrir agente: até o devolver, ele não sai da memória. Sem isto, solto no meio
// do pedido e carregado de novo por outro (a árvore, o arrumador dos painéis), o segurar recusava o que o dono pediu.
func (n *Nucleo) usar(achar func() (*espaco, error)) (e *espaco, devolver func(), err error) {
	e, err = n.pegar(achar, func(e *espaco) { e.pedidos++ })
	if err != nil {
		return nil, nil, err
	}
	return e, func() {
		n.trava.Lock()
		defer n.trava.Unlock()
		e.pedidos--
	}, nil
}

// pegar acha o projeto e roda marcar, com a trava na mão, só se ele ainda está na memória; senão, carrega de novo.
func (n *Nucleo) pegar(achar func() (*espaco, error), marcar func(*espaco)) (*espaco, error) {
	for {
		e, err := achar()
		if err != nil {
			return nil, err
		}
		n.trava.Lock()
		atual := n.porID[e.ID]
		// a pasta mudou de caminho com este ainda carregado: buscar de novo pelo caminho antigo daria este mesmo, para sempre
		mudou := atual != nil && !e.solto && chavePasta(atual.Caminho) != chavePasta(e.Caminho)
		fica := atual == e || mudou
		if fica {
			marcar(e)
		}
		n.trava.Unlock()
		if fica {
			return e, nil
		}
	}
}

// segurar, com e.transicao na mão: um agente vai nascer em e. Se o projeto saiu da memória enquanto o pedido chegava, volta.
func (n *Nucleo) segurar(e *espaco) error {
	n.trava.Lock()
	defer n.trava.Unlock()
	if e.solto {
		k := chavePasta(e.Caminho)
		if n.parado || n.abertos[k] != nil || n.porID[e.ID] != nil {
			return recusado("o projeto acabou de ser fechado e aberto de novo: tente outra vez")
		}
		ab := &abrindoEspaco{e: e}
		ab.uma.Do(func() {})
		n.abertos[k], n.porID[e.ID], e.solto = ab, e, false
	}
	e.reg.Prender()
	return nil
}

// soltarSeVazio tira o projeto da memória, se o dono não o tem aberto, nenhum pedido o usa e não há agente de pé, abrindo nem
// na fila.
func (n *Nucleo) soltarSeVazio(e *espaco) error {
	e.transicao.Lock()
	defer e.transicao.Unlock()
	vivos, err := e.reg.AgentesVivos()
	if err != nil && n.VerPasta(e.Caminho) != pastaSumiu { // com a pasta foi o banco: vale só quem este servidor acompanha
		return err
	}
	if len(vivos) > 0 || n.acompanha(e) {
		return nil
	}
	n.trava.Lock()
	defer n.trava.Unlock()
	if e.doDono || e.pedidos > 0 || n.porID[e.ID] != e {
		return nil
	}
	n.esquecerEspaco(e)
	e.solto = true
	e.reg.Soltar()
	depois := n.Depois
	runtime.AddCleanup(e.reg, func(db *sql.DB) { depois(fecharSolto, func() { _ = db.Close() }) }, e.reg.db)
	return nil
}

// esquecerEspaco, com a trava na mão: os prazos das aberturas dele que ainda vencerem não acham mais a quem valer.
func (n *Nucleo) esquecerEspaco(e *espaco) {
	delete(n.porID, e.ID)
	delete(n.abertos, chavePasta(e.Caminho))
	for k := range n.aberturas {
		if strings.HasPrefix(k, e.ID+"|") {
			delete(n.aberturas, k)
		}
	}
}

// soltarVazios roda a cada leitura da medida: o último agente de um projeto fechado acabou, ou só a tela o consultou. O banco
// que não se deixa ler já foi para o log pela conferência das perguntas, que passa antes.
func (n *Nucleo) soltarVazios() {
	for _, e := range n.projetos() {
		_ = n.soltarSeVazio(e)
	}
}
