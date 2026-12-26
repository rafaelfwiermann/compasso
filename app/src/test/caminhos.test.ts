// Os caminhos no texto do terminal: o que se separa (renderer/caminhos.ts) e o que de fato existe (main/arquivos.ts), numa
// pasta de verdade. E as contas puras do leitor (leitor.ts, arquivos.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runInThisContext } from 'node:vm';
import { procurar } from '../main/arquivos';

function script<T>(nome: string): T {
  const fonte = readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
  return runInThisContext(`(function () {${fonte}\nreturn ${nome[0].toUpperCase()}${nome.slice(1)}; })`)() as T;
}
interface Trecho {
  candidatos: { de: number; texto: string }[];
  ate: number;
  linha?: number;
}
const Caminhos = script<{
  achar(t: string, emendas?: number[]): { trechos: Trecho[]; rede: { de: number; ate: number }[] };
  linhaInteira(
    buffer: unknown,
    y: number,
    cols: number,
  ): { texto: string; celulas: [number, number][]; emendas: number[] };
  doHistorico(buffer: unknown, cols: number, max: number): Trecho[];
}>('caminhos');
const Leitor = script<{
  destino(base: string, href: string): { tipo: string; alvo: string };
  pastaCurta(caminho: string, projeto: string): string;
  tamanhoLegivel(b: number): string;
}>('leitor');
const Arquivos = script<{
  lugarAoLado(
    t: { id: string; de: number; ate: number }[],
    origem: string,
    area: { de: number; ate: number },
    min: number,
  ): { de: number; ate: number } | null;
  lerGuardados(g: string | null): Record<string, string[]>;
}>('arquivos');

const ARQUIVOS = [
  'app/src/main/index.ts',
  'docs/plano.md',
  'leia-me.md',
  'docs/nota com espaço.txt',
  'relatório final.md',
  'fotos/relatório (v2).txt',
  'app/src/renderer/um-nome-bem-comprido-de-arquivo.ts',
  'Makefile.d/regras',
];
function projeto(t: TestContext): string {
  const raiz = mkdtempSync(join(tmpdir(), 'compasso-caminhos-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const a of ARQUIVOS) {
    mkdirSync(join(raiz, a, '..'), { recursive: true });
    writeFileSync(join(raiz, a), '');
  }
  return raiz;
}
/** O que vira link: [o texto clicável, o arquivo, a linha]. */
async function links(texto: string, raiz: string, emendas?: number[]): Promise<[string, string, number?][]> {
  const { trechos } = Caminhos.achar(texto, emendas);
  const achados = await procurar(
    trechos.map(x => x.candidatos.map(c => c.texto)),
    [raiz],
    raiz,
  );
  const saida: [string, string, number?][] = [];
  let ate = 0;
  achados.forEach((a, i) => {
    if (!a) return;
    const tr = trechos[i];
    const de = tr.candidatos[a.i].de;
    if (de < ate) return;
    ate = tr.ate;
    const nome = relative(raiz, a.caminho).replaceAll('\\', '/');
    saida.push(tr.linha ? [texto.slice(de, tr.ate), nome, tr.linha] : [texto.slice(de, tr.ate), nome]);
  });
  return saida;
}

test('os jeitos de um caminho aparecer no terminal', async t => {
  const raiz = projeto(t);
  const casos: [string, [string, string, number?][]][] = [
    ['veja app/src/main/index.ts agora', [['app/src/main/index.ts', 'app/src/main/index.ts']]],
    [String.raw`em app\src\main\index.ts.`, [[String.raw`app\src\main\index.ts`, 'app/src/main/index.ts']]],
    ['app/src/main/index.ts:42:7 - erro', [['app/src/main/index.ts:42:7', 'app/src/main/index.ts', 42]]],
    [String.raw`● Update(app\src\main\index.ts)`, [[String.raw`app\src\main\index.ts`, 'app/src/main/index.ts']]],
    ['abra leia-me.md, por favor', [['leia-me.md', 'leia-me.md']]],
    ['está em docs/nota com espaço.txt', [['docs/nota com espaço.txt', 'docs/nota com espaço.txt']]],
    ['gravei relatório final.md', [['relatório final.md', 'relatório final.md']]],
    ['("fotos/relatório (v2).txt")', [['fotos/relatório (v2).txt', 'fotos/relatório (v2).txt']]],
    ['e Makefile.d/regras serve', [['Makefile.d/regras', 'Makefile.d/regras']]],
    ['docs/plano.md(12,3): aviso', [['docs/plano.md(12,3)', 'docs/plano.md', 12]]],
    ['docs/plano.md#L7', [['docs/plano.md#L7', 'docs/plano.md', 7]]],
    ['File "docs/plano.md", line 9', [['docs/plano.md", line 9', 'docs/plano.md', 9]]],
    [
      'docs/plano.md e leia-me.md',
      [
        ['docs/plano.md', 'docs/plano.md'],
        ['leia-me.md', 'leia-me.md'],
      ],
    ],
    [`"${join(raiz, 'leia-me.md')}"`, [[join(raiz, 'leia-me.md'), 'leia-me.md']]],
  ];
  for (const [texto, quer] of casos) assert.deepEqual(await links(texto, raiz), quer, texto);
});

test('o que não pode virar link', async t => {
  const raiz = projeto(t);
  for (const texto of [
    'sim and/or não',
    'versão 1.5 pronta',
    'e.g. assim',
    'veja http://exemplo.test/leia-me.md',
    'file:///C:/leia-me.md',
    'docs/ e app/src',
    'leia-me.mdx',
  ])
    assert.deepEqual(await links(texto, raiz), [], texto);
  assert.deepEqual(Caminhos.achar('versão 1.5 de http://a.test/x.md').trechos, []);
});

test('caminho de rede vira aviso, sem ser procurado', () => {
  for (const texto of [String.raw`em \\servidor\pasta\a.txt.`, 'em //servidor/pasta/a.txt.']) {
    const { trechos, rede } = Caminhos.achar(texto);
    assert.deepEqual(trechos, [], texto);
    assert.deepEqual(rede, [{ de: 3, ate: texto.length - 1 }], texto);
  }
});

/** O buffer do xterm de mentira: cada linha, e se é continuação pela largura. */
function buffer(linhas: (string | [string])[]) {
  return {
    length: linhas.length,
    getLine(y: number) {
      const l = linhas[y];
      if (l === undefined) return undefined;
      const texto = Array.isArray(l) ? l[0] : l;
      return {
        isWrapped: Array.isArray(l),
        getCell: (x: number) => ({ getWidth: () => 1, getChars: () => texto[x] ?? '' }),
      };
    },
  };
}

test('linha quebrada pela largura e quebrada pelo próprio programa', async t => {
  const raiz = projeto(t);
  const inteiro = 'app/src/renderer/um-nome-bem-comprido-de-arquivo.ts';
  const quer = [[inteiro, inteiro]];
  const de = async (b: ReturnType<typeof buffer>, y: number, cols: number) => {
    const junta = Caminhos.linhaInteira(b, y, cols);
    return { junta, links: await links(junta.texto, raiz, junta.emendas) };
  };
  // pelo xterm, na largura
  const largura = buffer([`ver ${inteiro.slice(0, 26)}`, [inteiro.slice(26)]]);
  for (const y of [0, 1]) assert.deepEqual((await de(largura, y, 30)).links, quer, `linha ${y}`);
  // pelo programa, no meio do nome, recuando a continuação
  const programa = await de(buffer([`● ${inteiro.slice(0, 27)}`, `  ${inteiro.slice(27)}`]), 1, 30);
  assert.deepEqual(programa.links, quer);
  assert.deepEqual(programa.junta.celulas[2], [2, 0], 'o começo está na primeira linha');
  assert.deepEqual(programa.junta.celulas[programa.junta.texto.length - 1], [2 + inteiro.length - 27 - 1, 1]);
  // o programa quebrou num espaço do nome, na borda ou antes dela: o espaço volta
  for (const cols of [24, 30]) {
    const espaco = await de(buffer(['● está em docs/nota com', '  espaço.txt e mais um tanto de texto']), 0, cols);
    const achados = espaco.links.map(l => l[1]);
    assert.deepEqual(achados, ['docs/nota com espaço.txt'], `${cols} colunas`);
  }
  // o nome acaba na borda, ou começa na linha de baixo: a junção não os gruda no vizinho
  const fim = await de(buffer(['● abra o docs/plano.md', '  para ver']), 0, 24);
  assert.deepEqual(fim.links, [['docs/plano.md', 'docs/plano.md']]);
  const comeco = await de(buffer(['● o arquivo se chama', '  leia-me.md agora']), 0, 22);
  assert.deepEqual(comeco.links, [['leia-me.md', 'leia-me.md']]);
  // linha curta e a de baixo recuada não são a mesma
  assert.equal(Caminhos.linhaInteira(buffer(['leia-me.md', '  outra coisa']), 0, 80).texto, 'leia-me.md');
});

test('"Arquivos citados" anda do mais novo para o mais velho, até o limite', () => {
  const b = buffer(['um.md', 'nada', 'dois.md e três.md']);
  const nomes = (max: number) => Caminhos.doHistorico(b, 40, max).map(t => t.candidatos.at(-1)!.texto);
  assert.deepEqual(nomes(10), ['três.md', 'dois.md', 'um.md']);
  assert.deepEqual(nomes(1), ['três.md']);
});

test('para onde leva o link de um .md', () => {
  const base = String.raw`C:\p\docs\a.md`;
  const d = (href: string) => Leitor.destino(base, href);
  assert.deepEqual(d('https://a.test/x'), { tipo: 'web', alvo: 'https://a.test/x' });
  assert.deepEqual(d('#um-t%C3%ADtulo'), { tipo: 'ancora', alvo: 'um-t%C3%ADtulo' });
  assert.deepEqual(d('b%20c.md#x'), { tipo: 'arquivo', alvo: String.raw`C:\p\docs\b c.md` });
  assert.deepEqual(d('../src/./x.ts'), { tipo: 'arquivo', alvo: String.raw`C:\p\src\x.ts` });
  assert.deepEqual(d('../../../../x'), { tipo: 'arquivo', alvo: String.raw`C:\x` });
  assert.deepEqual(d('D:/y.txt'), { tipo: 'arquivo', alvo: String.raw`D:\y.txt` });
  assert.equal(Leitor.destino(String.raw`\\srv\p\a.md`, 'b.md').alvo, String.raw`\\srv\p\b.md`);
  for (const nada of [
    'file:///C:/a.exe',
    'javascript:void',
    'data:text/html,x',
    '//srv/x',
    '/etc/passwd',
    'mailto:a@b',
    '%5C%5Csrv%5Cx',
  ])
    assert.equal(d(nada).tipo, 'nada', nada);
});

test('pasta e tamanho como se leem', () => {
  assert.equal(Leitor.pastaCurta(String.raw`C:\p\docs\a.md`, String.raw`C:\p`), 'docs');
  assert.equal(Leitor.pastaCurta(String.raw`C:\p\a.md`, 'C:\\p\\'), 'na raiz do projeto');
  assert.equal(Leitor.pastaCurta(String.raw`C:\pois\a.md`, String.raw`C:\p`), String.raw`C:\pois`);
  assert.equal(Leitor.tamanhoLegivel(900), '900 B');
  assert.equal(Leitor.tamanhoLegivel(50 * 1024 * 1024), '50 MB');
});

test('o leitor vai ao menor lugar ao lado que não cobre o terminal de origem', () => {
  const area = { de: 192, ate: 1920 };
  const grade = [
    { id: 'o', de: 192, ate: 960 },
    { id: 'a1', de: 960, ate: 1440 },
    { id: 'a2', de: 1440, ate: 1920 },
  ];
  assert.deepEqual(Arquivos.lugarAoLado(grade, 'o', area, 480), { de: 1440, ate: 1920 }, 'no empate, a direita');
  assert.deepEqual(Arquivos.lugarAoLado(grade, 'a2', area, 480), { de: 960, ate: 1440 });
  const um = [{ id: 'o', de: 192, ate: 1920 }];
  assert.equal(Arquivos.lugarAoLado(um, 'o', area, 480), null, 'um terminal só: cobre tudo');
  assert.equal(Arquivos.lugarAoLado(grade, 'x', area, 480), null, 'origem fora da tela');
  // ao lado dos terminais há lugar livre (a grade não ocupa tudo)
  assert.deepEqual(Arquivos.lugarAoLado([{ id: 'o', de: 192, ate: 900 }], 'o', area, 480), { de: 900, ate: 1920 });
});

test('a lista guardada estragada não derruba nada', () => {
  for (const ruim of [null, '', '{', '[]', '7', '{"p": "a"}', '{"p": [1]}'])
    assert.deepEqual(Arquivos.lerGuardados(ruim), {}, String(ruim));
  assert.deepEqual(Arquivos.lerGuardados('{"p": ["a"], "q": 3}'), { p: ['a'] });
});
