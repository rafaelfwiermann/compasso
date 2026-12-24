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

// terminal.js é script comum: avaliado com o xterm e os addons de mentira.
const terminais = (globais: Record<string, unknown>) =>
  runInThisContext(
    `(function (${Object.keys(globais).join(', ')}) {${readFileSync(join(__dirname, '../renderer/terminal.js'), 'utf8')}
return Terminais; })`,
  )(...Object.values(globais)) as typeof Terminais;

test('o clique num link copia o endereço de verdade e o mostra; com texto selecionado, não mexe', async () => {
  let opcoes: import('@xterm/xterm').ITerminalOptions = {};
  let selecao = false;
  let copia = true;
  const copiados: string[] = [];
  const avisos: string[] = [];
  const nada = () => {};
  class Falso {
    unicode = {};
    constructor(o: typeof opcoes) {
      opcoes = o;
    }
    hasSelection = () => selecao;
    loadAddon = nada;
    open = nada;
    attachCustomKeyEventHandler = nada;
    onData = nada;
    onBinary = nada;
  }
  class Vazio {
    observe = nada;
  }
  terminais({
    ...{ Terminal: Falso, FitAddon: { FitAddon: Vazio }, Unicode11Addon: { Unicode11Addon: Vazio } },
    ...{ ResizeObserver: Vazio, TERMINAL_BASE: {}, TEMAS: {}, aparencia: {}, criarEmenda: () => ({}) },
    ligarCopia: () => async (texto: string) => {
      if (copia) copiados.push(texto);
      return copia;
    },
  }).criar('a', { addEventListener: nada } as unknown as HTMLElement, {
    ponte: { aoDados: nada, aoSair: nada } as unknown as Parameters<typeof Terminais.criar>[2]['ponte'],
    ...{ abas: new Map(), paineis: { proximo: nada, saiu: nada }, sincronizar: nada },
    avisar: m => avisos.push(m),
  });
  const clicar = async (uri: string) => {
    opcoes.linkHandler!.activate({} as MouseEvent, uri, {} as import('@xterm/xterm').IBufferRange);
    await new Promise(ok => setImmediate(ok));
  };
  await clicar('https://exemplo.invalid/a?b=1');
  assert.deepEqual(copiados, ['https://exemplo.invalid/a?b=1']);
  assert.deepEqual(avisos, ['Endereço do link copiado: https://exemplo.invalid/a?b=1']);
  await clicar('https://ex\u0430mplo.invalid/\u202egpj'); // um "a" cirílico e a marca que inverte o texto
  assert.equal(avisos[1], 'Endereço do link copiado: https://xn--exmplo-4nf.invalid/%E2%80%AEgpj');
  copia = false;
  await clicar('https://exemplo.invalid/');
  assert.equal(avisos[2], 'Não copiei o endereço do link: https://exemplo.invalid/');
  selecao = true;
  await clicar('https://exemplo.invalid/');
  assert.deepEqual([copiados.length, avisos.length], [2, 3]);
});

test('sem o dono pedir, o terminal ativo só leva o teclado se ele estava solto ou em outro terminal', () => {
  const { levaTeclado } = terminais({});
  const em = (onde: string) => ({ matches: (s: string) => s.split(', ').includes(onde) }) as unknown as Element;
  assert.equal(levaTeclado(false, em('button')), false, 'lateral, busca do Histórico, janela');
  assert.equal(levaTeclado(true, em('button')), true);
  for (const foco of [null, em('body'), em('.xterm *')]) assert.equal(levaTeclado(false, foco), true);
});
