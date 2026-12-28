import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validadoresArquivos } from '../comum/arquivos';
import { decodificar, ler, ligarArquivos, MAX_LEITURA, MAX_LINHAS, procurar, recusa, vigia } from '../main/arquivos';
import { apagarPasta } from './apagar-pasta';

function pasta(t: TestContext, arquivos: Record<string, string | Buffer>): string {
  const raiz = mkdtempSync(join(tmpdir(), 'compasso arquivos ç '));
  t.after(() => apagarPasta(raiz));
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    mkdirSync(join(raiz, nome, '..'), { recursive: true });
    writeFileSync(join(raiz, nome), conteudo);
  }
  return raiz;
}

test('recusas: rede sem arrastar, dispositivo, parte escondida e relativo', () => {
  for (const c of [
    String.raw`\\servidor\pasta\a.txt`,
    '//servidor/pasta/a.txt',
    String.raw`\\?\C:\a.txt`,
    String.raw`\\.\PhysicalDrive0`,
    String.raw`C:\a\con`,
    String.raw`C:\a\NUL.txt`,
    String.raw`C:\a\com1.log`,
    String.raw`C:\a\x.txt:escondido`,
    String.raw`a\b.txt`,
    'C:sem-barra.txt',
  ])
    assert.ok(recusa(c, false), c);
  assert.equal(recusa(String.raw`C:\Pasta com espaço\relatório (v2).md`, false), '');
  assert.equal(recusa(String.raw`C:\a\console.log`, false), '', 'console não é o dispositivo CON');
  assert.equal(recusa(String.raw`\\servidor\pasta\a.txt`, true), '', 'arrastado pelo dono');
  assert.ok(recusa(String.raw`\\?\C:\a.txt`, true), 'dispositivo não abre nem liberado');
});

test('o relativo parte da pasta do agente e depois da do projeto; pasta não conta como arquivo', async t => {
  const raiz = pasta(t, {
    'projeto/so-no-projeto.md': '',
    'projeto/nos-dois.md': '',
    'copia/nos-dois.md': '',
    'copia/so-na-copia.md': '',
    'copia/pasta.md/x': '',
  });
  const copia = join(raiz, 'copia');
  const projeto = join(raiz, 'projeto');
  const achar = async (nome: string) => (await procurar([[nome]], [copia, projeto], projeto))[0]?.caminho;
  assert.equal(await achar('nos-dois.md'), join(copia, 'nos-dois.md'));
  assert.equal(await achar('so-na-copia.md'), join(copia, 'so-na-copia.md'));
  assert.equal(await achar('so-no-projeto.md'), join(projeto, 'so-no-projeto.md'));
  assert.equal(await achar('pasta.md'), undefined);
  assert.equal(await achar('nao-existe.md'), undefined);
  assert.equal(await achar(join(projeto, 'nos-dois.md')), join(projeto, 'nos-dois.md'), 'completo é ele mesmo');
  const gitBash = join(copia, 'so-na-copia.md')
    .replace(/^(\w):/, '/$1')
    .replaceAll('\\', '/');
  assert.equal(await achar(gitBash), join(copia, 'so-na-copia.md'));
  // sem a pasta do agente (terminal que o lado principal não conhece), vale a do projeto
  assert.equal(
    (await procurar([['nos-dois.md']], [undefined, projeto], projeto))[0]?.caminho,
    join(projeto, 'nos-dois.md'),
  );
  // vale o primeiro candidato que existe: o do nome mais comprido
  assert.deepEqual(await procurar([['ver nos-dois.md', 'nos-dois.md']], [copia], projeto), [
    { i: 1, caminho: join(copia, 'nos-dois.md') },
  ]);
});

test('caminho de rede escrito não é procurado', async () => {
  const rede = String.raw`\\servidor-que-nao-existe\pasta\a.txt`;
  assert.deepEqual(await procurar([[rede]], ['C:\\'], 'C:\\'), [null]);
  const ficha = await ler(rede, false);
  assert.equal(ficha.tipo, 'erro');
  assert.match((ficha as { motivo: string }).motivo, /arraste/);
});

test('codificação: UTF-8, UTF-16, Windows-1252; binário não é texto', () => {
  assert.deepEqual(decodificar(Buffer.from('ação €'), false), { texto: 'ação €', codificacao: 'UTF-8' });
  assert.deepEqual(decodificar(Buffer.from([0xef, 0xbb, 0xbf, 0x61]), false), { texto: 'a', codificacao: 'UTF-8' });
  assert.deepEqual(decodificar(Buffer.from([0x61, 0xe7, 0xe3, 0x6f, 0x20, 0x80, 0x93]), false), {
    texto: 'ação €“',
    codificacao: 'Windows-1252',
  });
  assert.deepEqual(decodificar(Buffer.from('\ufeffoi', 'utf16le'), false), { texto: 'oi', codificacao: 'UTF-16' });
  assert.equal(decodificar(Buffer.from([0x4d, 0x5a, 0, 0, 1]), false), null);
  // cortado no meio de um caractere: continua UTF-8
  const meio = Buffer.from('linha\nação').subarray(0, 8);
  assert.deepEqual(decodificar(meio, true), { texto: 'linha\n', codificacao: 'UTF-8' });
  assert.deepEqual(decodificar(Buffer.from('ação').subarray(0, 2), true), { texto: 'a', codificacao: 'UTF-8' });
});

test('ler: texto, grande, muitas linhas, o que não é texto e o que sumiu', async t => {
  const raiz = pasta(t, {
    'a.txt': 'um\ndois\n',
    'grande.log': `${'x'.repeat(99)}\n`.repeat(30_000),
    'linhas.txt': 'a\n'.repeat(MAX_LINHAS + 5),
    'certo.txt': 'a\n'.repeat(MAX_LINHAS),
    'foto.PNG': 'parece texto',
    'programa.bin': Buffer.from([0, 1, 2]),
  });
  const de = async (nome: string) => ler(join(raiz, nome), false);
  const a = await de('a.txt');
  assert.ok(a.tipo === 'texto' && a.texto === 'um\ndois\n' && !a.cortado && a.tamanho === 8);
  const grande = await de('grande.log');
  assert.ok(grande.tipo === 'texto' && grande.cortado && grande.texto.length <= MAX_LEITURA);
  assert.ok(grande.tipo === 'texto' && grande.texto.endsWith('\n'), 'corta no fim de uma linha');
  const linhas = await de('linhas.txt');
  assert.ok(linhas.tipo === 'texto' && linhas.cortado && linhas.texto.split('\n').length === MAX_LINHAS);
  const certo = await de('certo.txt');
  assert.ok(certo.tipo === 'texto' && !certo.cortado, 'no limite não é cortado');
  assert.equal((await de('foto.PNG')).tipo, 'outro');
  assert.equal((await de('programa.bin')).tipo, 'outro');
  const sumido = await de('nao-existe.txt');
  assert.ok(sumido.tipo === 'erro' && sumido.sumiu);
  const ehPasta = await ler(raiz, false);
  assert.ok(ehPasta.tipo === 'erro' && !ehPasta.sumiu);
});

test('o vigia avisa quando o arquivo muda, some e volta, e para quando sai da lista', async t => {
  const raiz = pasta(t, { 'a.txt': '1' });
  const a = join(raiz, 'a.txt');
  let avisou: (existe: boolean) => void = () => {};
  const proximo = () => new Promise<boolean>(r => (avisou = r));
  const vigiar = vigia((_c, existe) => avisou(existe), 20);
  t.after(() => vigiar([]));
  const sumiuAntes = proximo();
  vigiar([join(raiz, 'nunca.txt')]);
  assert.equal(await sumiuAntes, false, 'o que não existe é dito na hora');
  vigiar([a]);
  // a primeira consulta do Node só guarda a data: mexe até ele ver. O aviso da mexida anterior pode chegar atrasado, e não conta
  const mexer = async (quer: boolean, fazer: (n: number) => void) => {
    let n = 0;
    const relogio = setInterval(() => fazer(++n), 50);
    try {
      while ((await proximo()) !== quer);
    } finally {
      clearInterval(relogio);
      fazer(++n); // provoca o atrasado
    }
  };
  await mexer(true, n => writeFileSync(a, 'x'.repeat(n + 1)));
  await mexer(false, () => rmSync(a, { force: true }));
  await mexer(true, n => writeFileSync(a, 'y'.repeat(n + 1)));
});

test('a página pede e recebe; só o arrastado libera a rede; o link e a pasta vão ao Windows', async t => {
  const raiz = pasta(t, { 'a.txt': 'oi' });
  const ouvintes = new Map<string, (...a: never[]) => void>();
  const enviados: [string, ...unknown[]][] = [];
  let chegou: () => void = () => {};
  const abertas: string[] = [];
  const ligado = ligarArquivos({
    receber: (canal, f) => void ouvintes.set(canal, f as (...a: never[]) => void),
    enviar: (canal, ...a) => {
      enviados.push([canal, ...a]);
      chegou();
    },
    bases: () => [raiz],
    raiz,
    windows: { mostrarNaPasta: c => abertas.push(c), abrirPagina: u => abertas.push(u) },
  });
  t.after(() => ligado.parar());
  const pedir = async (canal: string, ...a: unknown[]) => {
    const resposta = new Promise<void>(r => (chegou = r));
    ouvintes.get(canal)!(...(a as never[]));
    await resposta;
    return enviados.at(-1)!;
  };
  assert.deepEqual(await pedir('arquivo-procurar', 1, { id: 'a1', grupos: [['a.txt']] }), [
    'arquivo-achados',
    1,
    [{ i: 0, caminho: join(raiz, 'a.txt') }],
  ]);
  const [, , lido] = await pedir('arquivo-ler', 2, join(raiz, 'a.txt'));
  assert.equal((lido as { texto: string }).texto, 'oi');
  ouvintes.get('arquivo-mostrar')!(join(raiz, 'a.txt') as never);
  ouvintes.get('arquivo-mostrar')!(String.raw`\\servidor\x` as never);
  ouvintes.get('arquivo-link')!('https://exemplo.test/' as never);
  assert.deepEqual(abertas, [join(raiz, 'a.txt'), 'https://exemplo.test/']);
});

test('o que vem da página é conferido', () => {
  const v = validadoresArquivos;
  assert.deepEqual(v['arquivo-link'](['https://a.test/x y']), ['https://a.test/x%20y']);
  for (const ruim of ['file:///C:/a.exe', 'javascript:alert(1)', 'ms-settings:', 'C:\\a.exe', '', 7])
    assert.throws(() => v['arquivo-link']([ruim]), String(ruim));
  assert.throws(() => v['arquivo-ler']([1, 'a\0b']));
  assert.throws(() => v['arquivo-ler']([0, 'a']));
  assert.throws(() => v['arquivo-procurar']([1, { id: 'a b', grupos: [] }]));
  assert.throws(() => v['arquivo-procurar']([1, { id: 'a1', grupos: [Array(25).fill('a')] }]));
  assert.throws(() => v['arquivo-vigiar']([Array(31).fill('a')]));
  assert.throws(() => v['arquivo-mostrar'](['a', 'b']));
});
