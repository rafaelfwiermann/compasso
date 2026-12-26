import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { documento, El, focar } from './dom-falso';

// agentes.js e pecas.js são scripts comuns; a conta da posição do menu não precisa de DOM.
const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const { posicaoMenu } = runInThisContext(`(function () {${fonte}\nreturn Pecas; })`)() as typeof Pecas;

// a janela, com o DOM de mentira e o pouco do <dialog> que ela usa
function montarJanela() {
  const documentoJanela = Object.create(documento) as typeof documento;
  documentoJanela.createElement = tag => {
    const el = new El(tag);
    let fechou = () => {};
    el.addEventListener = (tipo: string, f: () => void) => void (tipo === 'close' && (fechou = f));
    el.showModal = () => {};
    el.close = () => fechou();
    return el;
  };
  return runInThisContext(`(function (document) {${fonte}\nreturn Pecas; })`)(documentoJanela) as typeof Pecas;
}

/** Abre uma janela pelo botão "b" de uma lista, muda a lista por trás e fecha: devolve onde o teclado ficou. */
function fechar(mudar: (lista: El, botao: (k: string) => El) => void) {
  documento.body.replaceChildren();
  const botao = (k: string) => {
    const b = new El('button');
    b.dataset.k = k;
    return b;
  };
  const [topo, lista, abre] = [botao('topo'), new El('div'), botao('b')];
  lista.append(botao('a'), abre);
  documento.body.append(topo, lista);
  abre.focus();
  const janela = montarJanela().janela('Título', null, []) as unknown as El & { close(): void };
  focar(documento.body); // como o navegador: com a janela aberta o foco está nela, e ao sair ela fica na página
  mudar(lista, botao);
  janela.close();
  return { foco: documento.activeElement, abre, lista, topo };
}

test('fechar a janela devolve o teclado a quem a abriu', () => {
  const r = fechar(() => {});
  assert.equal(r.foco, r.abre);
});

test('botão redesenhado: o teclado vai para o de mesmo data-k', () => {
  const r = fechar((lista, botao) => lista.replaceChildren(botao('a'), botao('b')));
  assert.equal(r.foco, r.lista.children[1]);
});

test('botão que sumiu: o teclado vai para um controle por perto, nunca para a página', () => {
  const r = fechar((lista, botao) => lista.replaceChildren(botao('a')));
  assert.equal(r.foco, r.lista.children[0]);
  const semLista = fechar(lista => lista.remove());
  assert.equal(semLista.foco, semLista.topo);
});

test('a ação já levou o teclado a outro lugar: fechar não o tira de lá', () => {
  const terminal = new El('textarea');
  const r = fechar(lista => {
    lista.replaceChildren();
    documento.body.append(terminal);
    terminal.focus();
  });
  assert.equal(r.foco, terminal);
});

const tela = { largura: 1280, altura: 720 };
const ancora = (left: number, top: number) => ({ left, top, bottom: top + 32 });

test('menu abre embaixo da âncora', () => {
  assert.deepEqual(posicaoMenu(ancora(100, 50), 288, 200, tela), { left: 100, top: 86, alturaMax: 626 });
});

test('sem lugar embaixo, abre em cima', () => {
  assert.deepEqual(posicaoMenu(ancora(100, 600), 288, 200, tela), { left: 100, top: 396, alturaMax: 588 });
});

test('não sai pela direita nem pela esquerda', () => {
  assert.equal(posicaoMenu(ancora(1200, 50), 288, 200, tela).left, 984);
  assert.equal(posicaoMenu(ancora(-40, 50), 288, 200, tela).left, 8);
});

test('maior que a janela: fica no lado com mais espaço e rola', () => {
  const p = posicaoMenu(ancora(100, 300), 288, 900, tela);
  assert.deepEqual([p.top, p.alturaMax], [336, 376]);
  const q = posicaoMenu(ancora(100, 500), 288, 900, tela);
  assert.deepEqual([q.top, q.alturaMax], [8, 488]);
});
