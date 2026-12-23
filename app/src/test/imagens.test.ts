// Imagem colada ou arrastada no terminal: o tipo real, o nome, a citação de cada programa, os limites, o disco que recusa,
// e a tela com lado principal e servidor novos e antigos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runInThisContext } from 'node:vm';
import { imagensColadas, MAX_BYTES, MAX_IMAGENS } from '../comum/imagens';
import type { Config } from '../comum/ipc';
import { citar, colagens, guardar, imagens, nomeGuardado, tipoImagem } from '../main/imagens';
import { ErroHttp } from '../main/pedido';

const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'));
const PNG = bytes('\x89PNG\r\n\x1a\nresto');
const JPG = bytes('\xff\xd8\xff\xe0resto');
const GIF = bytes('GIF89a resto');
const WEBP = bytes('RIFF\x10\x00\x00\x00WEBPVP8 ');
const agora = () => new Date(2026, 11, 23, 4, 5, 6);
const pastaNova = (t: { after(f: () => void): void }) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso imagem ação-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return path.join(raiz, 'M1', 'prints');
};

test('o tipo sai do conteúdo, e não do nome', () => {
  assert.deepEqual([PNG, JPG, GIF, WEBP].map(tipoImagem), ['png', 'jpg', 'gif', 'webp']);
  for (const b of ['', 'BM....', '%PDF-1.7', 'RIFF\x10\x00\x00\x00WAVEfmt ', '\x89PNG', '<svg xmlns=""/>'])
    assert.equal(tipoImagem(bytes(b)), '', b);
});

test('o nome diz a data e a origem, sem espaço, acento nem pedaço de caminho', () => {
  const nome = (s: string) => nomeGuardado(s, agora());
  assert.equal(nome('image.png'), '2026-12-23-040506-imagem');
  assert.equal(nome('Captura de Tela (ação).PNG'), '2026-12-23-040506-captura-de-tela-acao');
  assert.equal(nome('..\\..\\Windows\\x.png'), '2026-12-23-040506-windows-x');
  for (const s of ['', '.png', '日本.png']) assert.equal(nome(s), '2026-12-23-040506-imagem', s);
  assert.equal(nome(`${'a'.repeat(39)} b.png`), `2026-12-23-040506-${'a'.repeat(39)}`);
});

test('cada programa recebe o caminho citado do jeito dele', () => {
  const simples = 'C:\\p\\.compasso\\missoes\\M1\\prints\\a-1.png';
  const dificil = "C:\\Meu projeto\\d'água $x\\a.png";
  for (const tipo of ['claude', 'codex', 'antigravity', 'terminal'] as const)
    assert.equal(citar(tipo, simples), simples);
  for (const tipo of ['claude', 'codex', 'antigravity'] as const) assert.equal(citar(tipo, dificil), `"${dificil}"`);
  assert.equal(citar('claude', 'C:\\ação\\a.png'), 'C:\\ação\\a.png');
  assert.equal(citar('terminal', dificil), "'C:\\Meu projeto\\d''água $x\\a.png'");
  assert.equal(citar('terminal', 'C:\\d’água\\a.png'), "'C:\\d’’água\\a.png'");
});

test('várias imagens: uma colagem só, na ordem; no Codex, uma por imagem', () => {
  const dois = ['C:\\a b\\1.png', 'C:\\a\\2.jpg'];
  assert.deepEqual(colagens('claude', dois), ['"C:\\a b\\1.png" C:\\a\\2.jpg ']);
  assert.deepEqual(colagens('antigravity', dois), colagens('claude', dois));
  assert.deepEqual(colagens('terminal', dois), ["'C:\\a b\\1.png' C:\\a\\2.jpg "]);
  assert.deepEqual(colagens('codex', dois), ['"C:\\a b\\1.png" ', 'C:\\a\\2.jpg ']);
  assert.deepEqual(colagens('claude', []), []);
});

test('guarda com a extensão do tipo real, sem trocar o que já existe e sem deixar temporário', async t => {
  const pasta = pastaNova(t);
  const r = await guardar(
    pasta,
    [
      { nome: 'image.png', dados: PNG },
      { nome: 'image.png', dados: JPG },
      { nome: 'image.png', dados: PNG },
      { nome: 'a.txt', dados: WEBP },
    ],
    { agora },
  );
  const nomes = ['imagem.png', 'imagem.jpg', 'imagem-2.png', 'a.webp'].map(n => `2026-12-23-040506-${n}`);
  assert.deepEqual(r, { caminhos: nomes.map(n => path.join(pasta, n)), erro: '' });
  assert.deepEqual(fs.readdirSync(pasta).sort(), [...nomes].sort());
  assert.deepEqual(new Uint8Array(fs.readFileSync(r.caminhos[1])), JPG);
});

test('o que não serve é recusado com o motivo, e o resto entra', async t => {
  const pasta = pastaNova(t);
  const grande = new Uint8Array(MAX_BYTES + 1);
  grande.set(PNG);
  let r = await guardar(pasta, [
    { nome: 'nota.pdf', dados: bytes('%PDF') },
    { nome: 'a.png', dados: PNG },
  ]);
  assert.deepEqual([r.caminhos.length, r.erro], [1, '"nota.pdf" não é uma imagem PNG, JPG, GIF ou WebP.']);
  r = await guardar(pasta, [
    { nome: 'g.png', dados: grande },
    { nome: 'x', dados: bytes('') },
  ]);
  assert.deepEqual(r, {
    caminhos: [],
    erro: '"g.png" passa de 20 MB. Diminua a imagem e tente de novo. Mais 1 não entrou.',
  });
  r = await guardar(pasta, [{ nome: 'no limite.png', dados: grande.subarray(0, MAX_BYTES) }]);
  assert.deepEqual([r.caminhos.length, r.erro], [1, '']);
  const antes = fs.readdirSync(pasta).length;
  r = await guardar(pasta, Array(MAX_IMAGENS + 1).fill({ nome: 'a.png', dados: PNG }));
  assert.match(r.erro, /até 10 imagens por vez\. Nenhuma foi guardada/);
  assert.equal(fs.readdirSync(pasta).length, antes);
});

test('disco que recusa: diz por quê, para ali e apaga o temporário', async t => {
  const pasta = pastaNova(t);
  let vezes = 0;
  const falha = (code: string) => async (arquivo: string) => {
    vezes++;
    fs.writeFileSync(arquivo, 'pela metade');
    throw Object.assign(new Error(`${code}: x`), { code });
  };
  const duas = [
    { nome: 'a.png', dados: PNG },
    { nome: 'b.png', dados: PNG },
  ];
  assert.match((await guardar(pasta, duas, { escrever: falha('ENOSPC') })).erro, /sem espaço.*Mais 1 não entrou/);
  assert.match(
    (await guardar(pasta, duas, { escrever: falha('EPERM') })).erro,
    /O Windows não deixou gravar em .*prints/,
  );
  assert.match((await guardar(pasta, duas, { escrever: falha('EIO') })).erro, /Não guardei a imagem em .*EIO/);
  assert.equal(vezes, 3);
  assert.deepEqual(fs.readdirSync(pasta), []);
});

test('a pasta é a do servidor: agente pelo número, avulso pela missão; a ordem dos pedidos fica', async t => {
  const pasta = pastaNova(t);
  const rotas: string[] = [];
  const respostas: [string, string[], string][] = [];
  let recusa: Error | undefined;
  const pedir = imagens({
    servidor: {
      ws: () => 'w 1',
      alvo: id => ({ ws: 'w 1', agente: Number(id.split('-')[1]) }),
      pedir: async <T>(rota: string) => {
        rotas.push(rota);
        if (recusa) throw recusa;
        return { pasta } as T;
      },
    },
    avulso: id => ({ v1: { tipo: 'terminal' as const, missao: 'M2' }, v2: { tipo: 'codex' as const, missao: '' } })[id],
    responder: (...a) => void respostas.push(a),
  });
  const uma = [{ nome: 'a.png', dados: PNG }];
  await Promise.all([pedir('w1-7', [...uma, ...uma]), pedir('v1', uma), pedir('v2', [...uma, ...uma])]);
  assert.deepEqual(
    rotas,
    ['agente=7', 'missao=M2', 'missao='].map(q => `/api/prints?ws=w%201&${q}`),
  );
  assert.deepEqual(
    respostas.map(r => [r[0], r[1].length, r[2]]),
    [
      ['w1-7', 1, ''],
      ['v1', 1, ''],
      ['v2', 2, ''],
    ],
  );
  assert.match(respostas[0][1][0], /^"[^"]*\.png" "[^"]*\.png" $/); // sem o "-2": o segundo do relógio pode virar entre as duas
  assert.match(respostas[1][1][0], /^'.*\.png' $/);

  for (const [erro, texto] of [
    [new ErroHttp(503, 'x'), 'A imagem não foi guardada. O servidor do compasso não respondeu. Tente de novo.'],
    [new ErroHttp(400, 'missão desconhecida: M2'), 'A imagem não foi guardada. missão desconhecida: M2'],
  ] as const) {
    recusa = erro;
    await pedir('v1', uma);
    assert.deepEqual(respostas.at(-1), ['v1', [], texto]);
  }
});

test('o que vem da tela: só nome e bytes, com um a mais que o limite para o recado sair', () => {
  const boa = { nome: 'a.png', dados: PNG };
  assert.deepEqual(imagensColadas([boa]), [boa]);
  assert.equal(imagensColadas(Array(MAX_IMAGENS + 1).fill(boa)).length, 11);
  for (const v of [
    null,
    [],
    {},
    Array(MAX_IMAGENS + 2).fill(boa),
    [{ ...boa, caminho: 'C:\\x' }],
    [{ nome: 1, dados: PNG }],
    [{ nome: 'a'.repeat(1001), dados: PNG }],
    [{ nome: 'a', dados: 'texto' }],
    [{ nome: 'a', dados: new Uint8Array(MAX_BYTES + 2) }],
  ])
    assert.throws(() => imagensColadas(v), /imagens invalidas/);
});

// ---------- a tela
type Ponte = import('../comum/ipc').Ponte;
const script = fs.readFileSync(path.join(__dirname, '../renderer/imagens.js'), 'utf8');
const criarImagens = runInThisContext(`(function () {${script}\nreturn Imagens.criar; })`)() as (...a: unknown[]) => {
  colar(id: string, a: File[]): boolean;
  aceitar(id: string, el: EventTarget): void;
};

function telaDeMentira(semMetodo = false) {
  const mandados: Parameters<NonNullable<Ponte['guardarImagens']>>[] = [];
  const colados: string[] = [];
  const recados: string[] = [];
  let config: (c: Partial<Config> | null) => void = () => {};
  let chegou: (id: string, textos: string[], erro: string) => void = () => {};
  let mandou = () => {};
  const aba = { saiu: null as number | null, term: { paste: (s: string) => colados.push(s), focus: () => {} } };
  const ponte = {
    aoConfig: (f: typeof config) => (config = f),
    ...(!semMetodo && {
      aoImagens: (f: typeof chegou) => (chegou = f),
      guardarImagens: (...a: (typeof mandados)[number]) => {
        mandados.push(a);
        mandou();
      },
    }),
  };
  const tela = criarImagens(ponte, new Map([['v1', aba]]), (m: string) => recados.push(m));
  const el = new EventTarget();
  tela.aceitar('v1', el);
  return {
    ...{ tela, aba, mandados, colados, recados },
    config: (c: Partial<Config> | null) => config(c),
    chegou: (...a: Parameters<typeof chegou>) => chegou(...a),
    envio: () => new Promise<void>(ok => (mandou = ok)),
    soltar(files: File[], types = ['Files']) {
      const e = Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { files, types } });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    },
  };
}
const arquivo = (nome: string, dados = PNG) => new File([Buffer.from(dados)], nome, { type: 'image/png' });

test('tela: cola o que o lado principal devolve, um por vez, e mostra o que não entrou', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = telaDeMentira();
  m.config({ colar_imagem: 'arquivo' });
  let envio = m.envio();
  assert.equal(m.tela.colar('v1', [arquivo('a b.png'), arquivo('c.png', GIF)]), true);
  await envio;
  assert.deepEqual(m.mandados[0], [
    'v1',
    [
      { nome: 'a b.png', dados: PNG },
      { nome: 'c.png', dados: GIF },
    ],
  ]);
  m.chegou('v1', ['"C:\\a b.png" ', 'C:\\c.png '], 'faltou uma');
  assert.deepEqual([m.colados, m.recados], [['"C:\\a b.png" ', 'C:\\c.png '], ['faltou uma']]);
  t.mock.timers.tick(30000);
  assert.equal(m.recados.length, 1); // respondido: o prazo não fala

  envio = m.envio();
  m.tela.colar('v1', Array(50).fill(arquivo('a.png')));
  await envio;
  assert.equal(m.mandados[1][1].length, MAX_IMAGENS + 1);
  t.mock.timers.tick(20000); // lado principal antigo não responde
  assert.match(m.recados[1], /feche e abra o compasso/);

  m.aba.saiu = 0;
  m.tela.colar('v1', [arquivo('a.png')]);
  assert.match(m.recados[2], /já fechou/);
  assert.equal(m.mandados.length, 2);
});

test('tela: opção antiga, servidor antigo e preload antigo deixam o colar com o programa', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [config, semMetodo] of [
    [{ colar_imagem: 'area' }, false],
    [{ bypass_orquestrador: true }, false],
    [null, false],
    [{ colar_imagem: 'arquivo' }, true],
  ] as [Partial<Config> | null, boolean][]) {
    const m = telaDeMentira(semMetodo);
    assert.equal(m.tela.colar('v1', [arquivo('a.png')]), false, 'antes da configuração chegar');
    m.config(config);
    assert.equal(m.tela.colar('v1', [arquivo('a.png')]), false);
    const antiga = config?.colar_imagem === 'area';
    const envio = m.envio();
    assert.equal(m.soltar([arquivo('a.png')]), true);
    if (antiga) await envio; // arrastar guarda nas duas opções
    assert.deepEqual([m.mandados.length, m.recados.length], antiga ? [1, 0] : [0, 1]);
  }
  const m = telaDeMentira();
  m.config({ colar_imagem: 'arquivo' });
  assert.equal(m.soltar([], ['text/plain']), false); // texto arrastado segue como era
});
