import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// copiar.js é script comum: avaliado dentro de uma função.
const fonte = readFileSync(join(__dirname, '../renderer/copiar.js'), 'utf8');
const [tecla, aoSoltar, osc52] = runInThisContext(
  `(function () {${fonte}\nreturn [decidirTeclaCopia, textoAoSoltar, lerOsc52]; })`,
)() as [typeof decidirTeclaCopia, typeof textoAoSoltar, typeof lerOsc52];

test('ao soltar o mouse: só o botão esquerdo, com seleção, sem espaços no fim das linhas', () => {
  assert.equal(aoSoltar(0, 'ação   \r\n  número  '), 'ação\n  número');
  assert.equal(aoSoltar(0, ''), ''); // clique simples
  assert.equal(aoSoltar(0, '   \n  '), '');
  assert.equal(aoSoltar(2, 'direito'), '');
});

const t = (key: string, mods: { shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean } = {}) => ({
  ctrlKey: true,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
  key,
  ...mods,
});

test('teclas: com seleção, sem seleção e dentro da janela curta', () => {
  const ctrlC = t('c');
  assert.equal(tecla(ctrlC, true, Infinity), 'copiarELimpar');
  assert.equal(tecla(ctrlC, false, Infinity), 'passar');
  assert.equal(tecla(ctrlC, false, 999), 'engolir');
  assert.equal(tecla(ctrlC, false, 1000), 'passar');
  for (const k of [t('C', { shiftKey: true }), t('Insert')]) {
    assert.equal(tecla(k, true, Infinity), 'copiar');
    assert.equal(tecla(k, false, Infinity), 'engolir'); // nunca vira ^C
  }
  for (const k of [t('v'), t('Tab'), t('c', { altKey: true }), t('c', { ctrlKey: false })])
    assert.equal(tecla(k, true, 0), 'passar');
});

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

test('OSC 52: escrita com acentos; leitura, inválido e grande demais são ignorados', () => {
  assert.equal(osc52(`c;${b64('ação ✓')}`), 'ação ✓');
  assert.equal(osc52(`;${b64('x')}`), 'x');
  for (const ruim of ['c;?', 'c;', 'c;###', 'c;a', b64('sem ponto e vírgula'), `c;${'A'.repeat(1_000_004)}`])
    assert.equal(osc52(ruim), null, ruim.slice(0, 20));
});
