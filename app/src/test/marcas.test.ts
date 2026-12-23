import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// agentes.js, marcas.js e pecas.js são scripts comuns: avaliados dentro de uma função, com um document que só guarda.
const fonte = ['agentes', 'marcas', 'pecas']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const documento = { createElement: () => ({ setAttribute() {}, append() {}, className: '', innerHTML: '' }) };
const t = runInThisContext(
  `(function (document) {${fonte}\nreturn { MARCAS, TRACOS, URGENCIA, iaDoTitulo, icone: Pecas.icone, svg }; })`,
)(documento) as {
  MARCAS: typeof MARCAS;
  TRACOS: Record<string, string>;
  URGENCIA: typeof URGENCIA;
  iaDoTitulo: typeof iaDoTitulo;
  icone: (nome: string, lado?: number) => HTMLElement;
  svg: (nome: string, lado: number) => string;
};

test('o desenho da OpenAI é o oficial: forma intacta, só branco ou preto', () => {
  const { traco } = t.MARCAS.codex;
  const forma = / d="([^"]+)"/.exec(traco)![1];
  // do OAI_OpenAI-Blossom_White.svg de openai.com/brand (DESIGN.md)
  assert.equal(
    createHash('sha256').update(forma).digest('hex'),
    '68f124fd05f3b1a4783d1a941d7f0ece8da163532cb23d24799fcc4ee53d7f60',
  );
  assert.match(traco, /fill="CanvasText" stroke="none"/);
});

test('o painel do avulso acha a IA pelo título', () => {
  const achadas = ['Claude 1', 'Codex 2', 'Antigravity 3', 'Terminal 4', ''].map(t.iaDoTitulo);
  assert.deepEqual(achadas, ['claude', 'codex', 'antigravity', null, null]);
});

test('IA que a tela não conhece ganha o desenho comum', () => {
  assert.equal(t.icone('outra', 14).innerHTML, t.icone('ia', 14).innerHTML);
  assert.notEqual(t.icone('codex', 14).innerHTML, t.icone('ia', 14).innerHTML);
});

test('nenhum desenho se repete, a não ser o ×; os de situação têm o traço mais forte', () => {
  const { falhou, ...outros } = t.TRACOS;
  assert.equal(outros.fechar, falhou);
  const todos = [...Object.values(outros), ...Object.values(t.MARCAS).map(m => m.traco)];
  assert.equal(new Set(todos).size, todos.length);
  for (const s of t.URGENCIA) assert.match(t.svg(s, 14), /stroke-width="2.25"/);
  assert.match(t.svg('fechar', 14), /stroke-width="1.75"/);
});
