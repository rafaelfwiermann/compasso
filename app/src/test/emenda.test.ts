// Emenda do histórico: o terminal que muda de tamanho não perde nem repete linhas. Com o xterm do app, sem janela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

Object.assign(globalThis, { self: globalThis }); // o xterm.js é feito para a página
// eslint-disable-next-line @typescript-eslint/no-require-imports -- depois do self
const { Terminal } = require('@xterm/xterm') as typeof import('@xterm/xterm');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- idem
const { Unicode11Addon } = require('@xterm/addon-unicode11') as typeof import('@xterm/addon-unicode11');
const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}`), 'utf8');
const base = runInThisContext(`(function (window, document) {${ler('tema.js')}\nreturn TERMINAL_BASE; })`)(
  { localStorage: { getItem: () => null } },
  { documentElement: { dataset: {} } },
) as typeof TERMINAL_BASE;
const [planejar, planejarLarg, criar] = runInThisContext(
  `(function () {${ler('emenda.js')}\nreturn [planejarEmenda, planejarLargura, criarEmenda]; })`,
)() as [typeof planejarEmenda, typeof planejarLargura, typeof criarEmenda];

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

test('em tela cheia (vim), só o tamanho muda', async () => {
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

test('repor com o Claude trabalhando: o que saiu depois do redesenho não é tomado por sobra', async () => {
  // trabalhando ele não mostra o cursor, então nada separa os quadros além dos lotes; e os blocos se repetem de verdade
  const bloco = (n: number) => [`fala ${n}`, '', 'Bash(sleep)', '  (sem saída)', ''];
  const blocos = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => bloco(de + i)).flat();
  const redesenhar = (l: string[], rows: number) => `\x1b[H${l.slice(-rows).join('\x1b[K\r\n')}\x1b[K`;
  const linha = (l: string[]) => l.map(x => `\r\n${x}`).join('');
  let texto = blocos(1, 20);
  const trechos: { cols: number; rows: number; dados: string; lotes: number[] }[] = [
    { cols: 80, rows: 24, dados: texto.join('\r\n'), lotes: [] },
  ];
  for (const [cols, rows] of [
    [60, 12],
    [90, 30],
    [60, 12],
  ]) {
    const novos = [1, 2, 3, 4, 5, 6].map(k => bloco(texto.length / 5 + k));
    const lotes = [redesenhar(texto, rows), ...novos.map(linha)];
    trechos.push({ cols, rows, dados: lotes.join(''), lotes: lotes.map(l => l.length) });
    texto = [...texto, ...novos.flat()];
  }
  const term = new Terminal({ ...base, cols: 80, rows: 24, scrollback: 1000, allowProposedApi: true });
  const emenda = criar(term, () => 0);
  await emenda.repor(trechos);
  await emenda.escrever('');
  while (!texto.at(-1)) texto.pop();
  assert.deepEqual(linhas(term), texto);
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

// Daqui para baixo, a largura. A conversa inventada tem parágrafo, lista, emoji, endereço, japonês, tabela e linhas que se
// repetem de verdade; cada pedaço termina em ponto, para ser contado mesmo quebrado no meio.
const largo = (s: string) =>
  [...s].reduce((n, c) => n + (/[\u3000-\u9fff]|\p{Emoji_Presentation}/u.test(c) ? 2 : 1), 0);
const pedacos = (nome: string, n: number) => Array.from({ length: n }, (_, i) => `${nome}x${i}.`);
/** Quebra como o Claude Code: nos espaços, e no meio do que não cabe numa linha. */
function quebrar(s: string, cols: number): string[] {
  const saida = [''];
  for (let p of s.split(' ')) {
    const fim = saida[saida.length - 1];
    if (fim && largo(fim) + 1 + largo(p) <= cols) {
      saida[saida.length - 1] += ` ${p}`;
      continue;
    }
    if (fim) saida.push('');
    while (largo(p) > cols) {
      let cabe = '';
      for (const c of p)
        if (largo(cabe + c) <= cols) cabe += c;
        else break;
      saida.splice(-1, 1, cabe, '');
      p = p.slice(cabe.length);
    }
    saida[saida.length - 1] = p;
  }
  return saida;
}
function tabela(n: number, cols: number): string[] {
  const c = Math.min(40, Math.floor((cols - 10) / 3));
  const regua = (a: string, m: string, z: string) =>
    a +
    Array(3)
      .fill('─'.repeat(c + 2))
      .join(m) +
    z;
  const linha = (l: number) => {
    const celulas = ['a', 'b', 'c'].map(k => quebrar(pedacos(`cel${n}${l}${k}`, 3).join(' '), c));
    return Array.from(
      { length: Math.max(...celulas.map(q => q.length)) },
      (_, i) => `│${celulas.map(q => ` ${(q[i] ?? '').padEnd(c)} `).join('│')}│`,
    );
  };
  return [regua('┌', '┬', '┐'), ...linha(1), regua('├', '┼', '┤'), ...linha(2), regua('└', '┴', '┘')];
}
const REPETE = 'o trabalho repete.';
const variada = (blocos: number, cols: number) =>
  Array.from({ length: blocos }, (_, n) => [
    ...quebrar(`● ${pedacos(`par${n}`, 30).join(' ')}`, cols),
    ...['', REPETE],
    ...quebrar(`- ação 😀 ${pedacos(`item${n}`, 9).join(' 😀 ')}`, cols),
    ...[REPETE, ''],
    ...quebrar(`https://${pedacos(`url${n}`, 20).join('/')}`, cols),
    ...quebrar(pedacos(`漢字${n}`, 14).join(''), cols),
    ...(n % 3 ? [] : tabela(n, cols)),
    '',
  ]).flat();
const comRodape = (blocos: number, cols: number) => [
  ...variada(blocos, cols),
  ...['─'.repeat(cols), '>', '─'.repeat(cols), '  modo'],
];
const redesenhoLargo = (blocos: number, cols: number, rows: number) => {
  const tela = comRodape(blocos, cols).slice(-rows);
  return `\x1b[?25l\x1b[H${tela.map(l => `\x1b[2K${l}`).join('\r\n')}\x1b[J\x1b[${tela.length - 2};3H\x1b[?25h`;
};
/**
 * Cada pedaço que aparece, juntando o que a largura quebrou. O de tabela conta uma vez só: a linha dela que o alto da tela
 * corta ao meio fica inteira no histórico, e o resto dela se repete na tela.
 */
const contar = (l: string[]) => {
  const todos = l
    .join('')
    .replace(/[\s─-╿]/g, '')
    .match(/(?:par|item|url|cel|漢字)\d+[abc]?x\d+\.|otrabalhorepete\./g)!;
  return todos.filter((p, i) => !p.startsWith('cel') || todos.indexOf(p) === i).sort();
};
async function comVariada(blocos: number, cols: number, rows: number, scrollback = 1000) {
  const relogio = { agora: 0 };
  const term = new Terminal({ ...base, cols, rows, scrollback, allowProposedApi: true });
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  const emenda = criar(term, () => relogio.agora);
  const mandar = async (dados: string) => {
    await emenda.escrever(dados);
    await emenda.escrever('');
  };
  await mandar(comRodape(blocos, cols).join('\r\n'));
  /** Passados ms, muda o tamanho e chega o redesenho. */
  const mudar = async (cols: number, rows: number, texto = blocos, ms = 2000) => {
    relogio.agora += ms;
    emenda.redimensionar(cols, rows);
    await mandar(redesenhoLargo(texto, cols, rows));
  };
  return { term, emenda, mandar, mudar, relogio };
}

test('ampliar e voltar 10 vezes: cada pedaço da conversa uma vez', async () => {
  const { term, mudar } = await comVariada(12, 77, 40);
  for (let i = 0; i < 20; i++) {
    await mudar(i % 2 ? 77 : 200, 40);
    assert.deepEqual(contar(linhas(term)), contar(variada(12, 77)), `mudança ${i}`);
  }
});

test('de 1 a 4 colunas, com a altura junto e o texto crescendo', async () => {
  const { term, mudar } = await comVariada(10, 200, 50);
  let blocos = 10;
  for (const [cols, rows] of [
    [98, 50],
    [64, 50],
    [47, 50],
    [64, 24],
    [98, 24],
    [200, 50],
    [47, 40],
  ]) {
    await mudar(cols, rows, ++blocos);
    assert.deepEqual(contar(linhas(term)), contar(variada(blocos, cols)), `${cols}x${rows}`);
  }
});

test('largura: linha igual a outra, escrita logo depois do redesenho, não sai do histórico', async () => {
  const { term, mandar, mudar } = await comVariada(8, 98, 30);
  await mudar(64, 30);
  const antes = linhas(term);
  // texto novo empurra a tela, e as linhas repetidas passam para o histórico; em seguida, outro redesenho
  const novas = Array.from({ length: 34 }, (_, i) => (i % 2 ? REPETE : `nova ${i}`));
  await mandar(`\x1b[30;1H\r\n${novas.join('\r\n')}`);
  await mandar(
    `\x1b[?25l\x1b[H${novas
      .slice(-30)
      .map(l => `\x1b[2K${l}`)
      .join('\r\n')}\x1b[?25h`,
  );
  assert.deepEqual(linhas(term), [...antes, ...novas]);
});

test('largura com o histórico cheio: só sai o começo, que não cabe mais', async () => {
  const { term, mudar } = await comVariada(60, 98, 30, 900);
  for (const cols of [47, 98, 200, 64]) {
    await mudar(cols, 30);
    const todos = contar(variada(60, 98)).filter(p => p.startsWith('par') || p.startsWith('url'));
    const ficou = contar(linhas(term)).filter(p => p.startsWith('par') || p.startsWith('url'));
    const bloco = (p: string) => Number(/\d+/.exec(p)![0]);
    const primeiro = Math.min(...ficou.map(bloco));
    assert.ok(primeiro > 0, 'o histórico encheu');
    const inteiros = (l: string[]) => l.filter(p => bloco(p) > primeiro);
    assert.deepEqual(inteiros(ficou), inteiros(todos), `${cols} colunas`);
  }
});

test('largura: quem rolou para cima continua no mesmo texto', async () => {
  const { term, mudar } = await comVariada(20, 98, 30);
  const b = term.buffer.active;
  const noTopo = () => b.getLine(b.viewportY)!.translateToString(true);
  term.scrollToLine(linhas(term).findIndex(l => l.startsWith('● par5x0.')));
  for (const cols of [64, 47, 200, 98]) {
    await mudar(cols, 30);
    assert.match(noTopo(), /^● par5x0\./, `${cols} colunas`);
  }
});

test('largura: programa que não redesenha nem quebra o texto não perde nada', async () => {
  const term = new Terminal({ ...base, cols: 90, rows: 20, scrollback: 1000, allowProposedApi: true });
  const emenda = criar(term, () => 0);
  const texto = Array.from({ length: 40 }, (_, n) => pedacos(`par${n}`, 25).join(' '));
  await emenda.escrever(texto.join('\r\n'));
  for (const cols of [160, 90, 50, 120]) {
    emenda.redimensionar(cols, 20);
    // o ConPTY repinta a tela dele: as últimas linhas do terminal, com a continuação de cada uma sem \r\n
    const partes = texto
      .flatMap(l => l.match(new RegExp(`.{1,${cols}}`, 'g'))!.map((p, i) => ({ p, segue: i > 0 })))
      .slice(-20);
    await emenda.escrever(
      `\x1b[H${partes.map(({ p, segue }, i) => (i && !segue ? '\r\n' : '') + p + (p.length < cols ? '\x1b[K' : '')).join('')}`,
    );
    await emenda.escrever('');
    assert.equal(linhas(term).join('').replace(/\s/g, ''), texto.join('').replace(/\s/g, ''), `${cols} colunas`);
  }
});

test('o plano da largura: corta no meio da linha, repõe o que falta e guarda o que não está em outro lugar', () => {
  const c = ['um dois tres', 'quatro cinco seis', '', 'sete oito', 'nove dez', '────', 'fim'];
  const plano = (historico: string[], tela: string[]) => {
    const p = planejarLarg(c, historico, tela);
    return p && [p.ficam, p.ate, p.letras, p.sobras];
  };
  // a tela começa no meio da segunda linha: dela fica só "quatro"
  assert.deepEqual(plano(c.slice(0, 4), ['cinco seis', '', 'sete', 'oito nove']), [1, 1, 6, []]);
  assert.deepEqual(plano(c.slice(0, 1), ['sete', 'oito', 'nove dez']), [1, 3, 0, []]);
  // já está certo; a régua muda de comprimento e continua a mesma
  assert.deepEqual(plano(c.slice(0, 3), ['sete', 'oito nove', 'dez', '──', 'fim']), [3, 0, 0, []]);
  // o que só existe no histórico fica, e uma linha sozinha igual a outra também
  assert.deepEqual(plano([...c.slice(0, 4), 'novo'], ['sete oito', 'nove dez']), [3, 3, 0, [4]]);
  assert.deepEqual(plano([...c.slice(0, 3), 'novo', 'um dois tres', 'outro'], ['sete oito', 'nove dez']), [
    6,
    0,
    0,
    [],
  ]);
  assert.equal(plano(c, ['nada', 'a ver']), null);
  assert.equal(plano(c, ['sete oito', '']), null); // uma linha igual é pouco
});
