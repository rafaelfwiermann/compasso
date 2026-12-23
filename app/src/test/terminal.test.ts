// As opções do terminal (TERMINAL_BASE, em tema.ts) no xterm do app, sem janela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

Object.assign(globalThis, { self: globalThis }); // o xterm.js é feito para a página
// eslint-disable-next-line @typescript-eslint/no-require-imports -- depois do self
const { Terminal } = require('@xterm/xterm') as typeof import('@xterm/xterm');
const tema = readFileSync(join(__dirname, '../renderer/tema.js'), 'utf8');
const base = runInThisContext(`(function (window, document) {${tema}\nreturn TERMINAL_BASE; })`)(
  { localStorage: { getItem: () => null } },
  { documentElement: { dataset: {} } },
) as typeof TERMINAL_BASE;

test('crescer com o cursor na última linha não perde linhas do histórico', async () => {
  const term = new Terminal({ ...base, cols: 40, rows: 40, allowProposedApi: true });
  const texto = Array.from({ length: 60 }, (_, i) => `linha ${i + 1}`);
  await new Promise<void>(ok => term.write(texto.join('\r\n'), ok));
  term.resize(40, 50);
  // o que o ConPTY manda: a mesma tela no alto e linhas vazias embaixo
  const tela = [...texto.slice(-40), ...Array(10).fill('')];
  await new Promise<void>(ok => term.write(`\x1b[H${tela.map(l => `${l}\x1b[K`).join('\r\n')}\x1b[40;9H`, ok));
  const b = term.buffer.active;
  const linhas = Array.from({ length: b.length }, (_, i) => b.getLine(i)!.translateToString(true)).filter(Boolean);
  assert.deepEqual(linhas, texto);
});
