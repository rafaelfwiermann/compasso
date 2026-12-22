import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// agentes.js e pecas.js são scripts comuns; a conta da posição do menu não precisa de DOM.
const fonte = ['agentes', 'pecas'].map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8')).join('\n');
const { posicaoMenu } = runInThisContext(`(function () {${fonte}\nreturn Pecas; })`)() as typeof Pecas;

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
