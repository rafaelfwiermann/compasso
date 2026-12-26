import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// agentes.js, marcas.js e pecas.js são scripts comuns: avaliados dentro de uma função, com um document que só guarda.
const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const documento = { createElement: () => ({ setAttribute() {}, append() {}, className: '', innerHTML: '' }) };
const t = runInThisContext(
  `(function (document) {${fonte}\nreturn { MARCAS, TRACOS, URGENCIA, iaDoTitulo, iaDoComando, icone: Pecas.icone, svg }; })`,
)(documento) as {
  MARCAS: typeof MARCAS;
  TRACOS: Record<string, string>;
  URGENCIA: typeof URGENCIA;
  iaDoTitulo: typeof iaDoTitulo;
  iaDoComando: typeof iaDoComando;
  icone: (nome: string, lado?: number) => HTMLElement;
  svg: (nome: string, lado: number) => string;
};

test('cada marca tem nome e desenho', () => {
  for (const ia of ['claude', 'codex', 'antigravity'] as const) {
    assert.ok(t.MARCAS[ia].nome, ia);
    assert.match(t.icone(ia, 14).innerHTML, /<path [^>]*d="/, ia);
  }
});

test('nenhuma marca traz script nem endereço externo', () => {
  for (const { nome, traco } of Object.values(t.MARCAS)) {
    assert.doesNotMatch(traco, /<script|<image|<foreignObject|\son\w+=|href=|https?:|data:/i, nome);
    assert.doesNotMatch(traco, /url\((?!#)/, nome);
  }
});

// id repetido faz um ícone usar o degradê de outro, e ficar sem cor se aquele estiver escondido
test('dois ícones iguais na página não dividem id, e cada um aponta para os seus', () => {
  for (const ia of ['claude', 'codex', 'antigravity']) {
    const [um, outro] = [1, 2].map(() => {
      const html = t.icone(ia, 14).innerHTML;
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
      for (const [, alvo] of html.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(alvo), `${ia}: ${alvo}`);
      return ids;
    });
    assert.equal(new Set([...um, ...outro]).size, um.length + outro.length, ia);
  }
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

test('o terminal que atualiza ou entra leva a marca da IA dele', () => {
  const titulos = ['Atualizar o Codex', 'Entrar na conta do Antigravity', 'Atualizar o Claude Code', 'outro'];
  assert.deepEqual(titulos.map(t.iaDoComando), ['codex', 'antigravity', 'claude', 'claude']);
});
