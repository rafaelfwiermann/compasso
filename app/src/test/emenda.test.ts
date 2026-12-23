// Emenda do histórico: o terminal que muda de altura não perde nem repete linhas. Com o xterm do app, sem janela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

Object.assign(globalThis, { self: globalThis }); // o xterm.js é feito para a página
// eslint-disable-next-line @typescript-eslint/no-require-imports -- depois do self
const { Terminal } = require('@xterm/xterm') as typeof import('@xterm/xterm');
const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}`), 'utf8');
const base = runInThisContext(`(function (window, document) {${ler('tema.js')}\nreturn TERMINAL_BASE; })`)(
  { localStorage: { getItem: () => null } },
  { documentElement: { dataset: {} } },
) as typeof TERMINAL_BASE;
const [planejar, criar] = runInThisContext(
  `(function () {${ler('emenda.js')}\nreturn [planejarEmenda, criarEmenda]; })`,
)() as [typeof planejarEmenda, typeof criarEmenda];

type Term = import('@xterm/xterm').Terminal;
const novoTerm = (rows: number) =>
  new Terminal({ ...base, cols: 40, rows, scrollback: 1000, allowProposedApi: true }) as Term;
const linhas = (t: Term) => {
  const b = t.buffer.active;
  const l = Array.from({ length: b.length }, (_, i) => b.getLine(i)!.translateToString(true).trimEnd());
  while (l.length && !l[l.length - 1]) l.pop();
  return l;
};
const conversa = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => `linha ${de + i}`);
const RODAPE = ['----------', '>', '----------', '  modo'];
/** O redesenho do Claude Code: a tela inteira, com as últimas linhas da conversa. */
const redesenho = (texto: string[], rows: number) => {
  const tela = [...texto, ...RODAPE].slice(-rows);
  return `\x1b[?25l\x1b[H${tela.map(l => `${l}\x1b[K`).join('\r\n')}\x1b[J\x1b[${tela.length - 2};3H\x1b[?25h`;
};

/** Terminal com a conversa já escrita e um relógio que só anda quando o teste manda. */
async function comConversa(rows: number, texto: string[]) {
  const relogio = { agora: 0 };
  const term = novoTerm(rows);
  const emenda = criar(term, () => relogio.agora);
  const mandar = async (dados: string) => {
    await emenda.escrever(dados);
    await emenda.escrever(''); // a emenda, se houve, já entrou
  };
  await mandar([...texto, ...RODAPE].join('\r\n') + '\x1b[3A\x1b[3G');
  return { term, emenda, mandar, relogio };
}

test('crescer, encolher e voltar: cada linha uma vez, com o Claude parado', async () => {
  const texto = conversa(1, 100);
  const { term, emenda, mandar } = await comConversa(30, texto);
  for (const rows of [62, 30, 12, 60, 62, 50, 62]) {
    emenda.redimensionar(40, rows);
    await mandar(redesenho(texto, rows));
    assert.deepEqual(linhas(term), [...texto, ...RODAPE], `${rows} linhas`);
    assert.equal(term.rows, rows);
  }
});

test('várias mudanças antes do redesenho, e linhas novas no meio', async () => {
  const texto = conversa(1, 100);
  const { term, emenda, mandar } = await comConversa(40, texto);
  for (const rows of [30, 55, 20, 48]) emenda.redimensionar(40, rows);
  texto.push(...conversa(101, 105));
  await mandar(redesenho(texto, 48));
  assert.deepEqual(linhas(term), [...texto, ...RODAPE]);
  // e o que o processo desenha depois cai no lugar certo
  await mandar(`\x1b[45;1H\x1b[J${['linha 106', ...RODAPE].join('\r\n')}`);
  assert.deepEqual(linhas(term), [...texto, 'linha 106', ...RODAPE]);
});

test('a linha reposta mantém as cores; o cursor e quem rolou para cima ficam onde estavam', async () => {
  const texto = conversa(1, 100);
  texto[94] = 'a \x1b[1;38;2;1;2;3mb\x1b[m \x1b[48;5;9m 日本\x1b[m fim'; // está na tela de 12 e some ao encolher
  const { term, emenda, mandar } = await comConversa(12, texto);
  term.scrollToLine(5);
  emenda.redimensionar(40, 6);
  const b = term.buffer.active;
  const lendo = b.viewportY; // o próprio xterm o desloca ao encolher
  await mandar(redesenho(texto, 6));
  assert.deepEqual([b.viewportY, b.cursorX, b.cursorY], [lendo, 2, 3]);
  // crescer tira a linha do histórico; encolher logo em seguida a devolve, com as cores
  emenda.redimensionar(40, 30);
  await mandar(redesenho(texto, 30));
  emenda.redimensionar(40, 5);
  await mandar(redesenho(texto, 5));
  assert.equal(linhas(term).length, texto.length + RODAPE.length);
  const linha = b.getLine(94)!;
  assert.equal(linha.translateToString(true), 'a b  日本 fim');
  const celula = (i: number) => linha.getCell(i)!;
  assert.deepEqual([!!celula(2).isBold(), celula(2).isFgRGB(), celula(2).getFgColor()], [true, true, 0x010203]);
  assert.deepEqual([celula(4).isBgPalette(), celula(4).getBgColor()], [true, 9]);
  assert.ok(celula(10).isAttributeDefault());
});

test('programa que não redesenha (PowerShell) fica como o ConPTY mandou', async () => {
  const term = novoTerm(20);
  const emenda = criar(term, () => 0);
  const texto = [...conversa(1, 50), 'PS C:\\>'];
  await emenda.escrever(texto.join('\r\n'));
  let topo = texto.length - 20;
  for (const rows of [35, 20, 10, 30]) {
    if (rows < term.rows) topo = Math.max(topo, texto.length - rows);
    emenda.redimensionar(40, rows);
    const tela = [...texto.slice(topo), ...Array(rows).fill('')].slice(0, rows);
    await emenda.escrever(`\x1b[H${tela.map(l => `${l}\x1b[K`).join('\r\n')}\x1b[${texto.length - topo};8H`);
    await emenda.escrever('');
    assert.deepEqual(linhas(term), texto, `${rows} linhas`);
  }
});

test('passado o prazo, a mesma listagem de novo na tela não apaga a de antes', async () => {
  const texto = conversa(1, 30);
  const { term, emenda, mandar, relogio } = await comConversa(20, texto);
  emenda.redimensionar(40, 24);
  relogio.agora = 5000;
  await mandar(redesenho(texto, 24));
  assert.ok(linhas(term).filter(l => l === 'linha 14').length > 1);
});

test('em tela cheia (vim) e ao mudar a largura, só o tamanho muda', async () => {
  const { term, emenda, mandar } = await comConversa(20, conversa(1, 50));
  await mandar('\x1b[?1049h\x1b[Hvim');
  emenda.redimensionar(40, 30);
  await mandar('\x1b[Hvim maior');
  assert.deepEqual(linhas(term), ['vim maior']);
  emenda.redimensionar(50, 25);
  assert.deepEqual([term.cols, term.rows], [50, 25]);
  await mandar('\x1b]7077;3;0\x07'); // o processo não muda o tamanho por conta própria
  assert.equal(term.rows, 25);
});

test('o pedido de tamanho espera o que já está na fila, e já conta como o tamanho', async () => {
  const { term, emenda } = await comConversa(20, conversa(1, 50));
  const escrita = emenda.escrever('x');
  emenda.redimensionar(40, 33);
  assert.deepEqual([term.rows, emenda.tamanho().rows], [20, 33]);
  await escrita;
  await emenda.escrever('');
  assert.deepEqual([term.rows, emenda.tamanho().rows], [33, 33]);
});

test('a saída reposta depois da recarga sai igual à tela viva', async () => {
  const texto = conversa(1, 100);
  const trechos = [30, 62, 20, 62].map((rows, i) => ({
    ...{ cols: 40, rows },
    dados: i ? redesenho(texto, rows) : [...texto, ...RODAPE].join('\r\n'),
  }));
  const term = novoTerm(24);
  const emenda = criar(term, () => 0);
  const fim = emenda.repor(trechos);
  assert.equal(emenda.repondo(), true);
  await fim;
  await emenda.escrever('');
  assert.equal(emenda.repondo(), false);
  assert.deepEqual(linhas(term), [...texto, ...RODAPE]);
});

test('o plano: nada a fazer, sem prova, e texto que só existe no histórico nunca sai', () => {
  const nada = { tirar: 0, por: [0, 0], sobras: [] };
  const c = ['a', 'b', 'c', 'd', 'e', '', 'f'];
  assert.deepEqual(planejar(c, ['a', 'b'], ['c', 'd', 'e']), nada);
  assert.deepEqual(planejar(c, ['a', 'b', 'c'], ['b', 'c', 'd']), { tirar: 2, por: [1, 1], sobras: [] });
  assert.deepEqual(planejar(c, ['a'], ['d', 'e', '', 'f']), { tirar: 0, por: [1, 3], sobras: [] });
  assert.equal(planejar(c, ['a', 'b'], ['x', 'c', 'd']), null);
  assert.equal(planejar(c, ['a', 'b'], ['c', '', '']), null); // uma linha igual é pouco
  assert.deepEqual(planejar(c, ['a', 'b', 'só aqui', 'c'], ['b', 'c', 'd']), { tirar: 3, por: [1, 1], sobras: [2] });
  assert.deepEqual(planejar(c, ['a', 'só aqui'], ['b', 'c', 'd']), nada);
  // texto que se repete: o que menos muda
  assert.deepEqual(planejar(['x', 'x', 'x', 'x', 'x'], ['x', 'x'], ['x', 'x', 'x']), nada);
});
