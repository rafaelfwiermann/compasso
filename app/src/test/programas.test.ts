// O que abre e o que executa (main/programas.ts), com o Windows de mentira: nada aqui abre nem roda de verdade.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validadoresArquivos, type FichaArquivo, type PedidoAbrir } from '../comum/arquivos';
import { ler, ligarArquivos } from '../main/arquivos';
import { abrirFora, comFora, extensaoDe, nomeEngana, oQueFaz, programaDe } from '../main/programas';
import { apagarPasta } from './apagar-pasta';

const bloco = async () => 'txtfile\n"C:\\Windows\\System32\\NOTEPAD.EXE" %1';
const python = async () => 'Python.File\n"C:\\WINDOWS\\py.exe" "%L" %*';

function pasta(t: TestContext, ...nomes: string[]): string {
  const raiz = mkdtempSync(join(tmpdir(), 'compasso fora ç '));
  t.after(() => apagarPasta(raiz));
  for (const n of nomes) writeFileSync(join(raiz, n), 'echo oi');
  return raiz;
}

/** O Windows de mentira: guarda o que seria aberto. */
function windows(programa = bloco) {
  const abertos: string[] = [];
  return {
    abertos,
    abrir: async (c: string) => (abertos.push(c), ''),
    programaDe: programa,
  };
}
const marcaDe = async (c: string) => ((await ler(c, false)) as { marca: string }).marca;

test('cada família: programa sempre pergunta, documento abre, roteiro depende do programa do PC', async () => {
  for (const ext of 'exe com scr bat cmd msi msix lnk url reg hta jar cpl msc chm inf appref-ms settingcontent-ms'.split(
    ' ',
  ))
    assert.equal(await oQueFaz(`C:\\a\\x.${ext.toUpperCase()}`, bloco), 'executar', ext);
  for (const ext of 'png jpg pdf xlsx docx zip mp4 txt md json html csv'.split(' '))
    assert.equal(await oQueFaz(`C:\\a\\x.${ext}`, python), 'abrir', ext);
  for (const ext of 'ps1 js vbs wsf py pyw rb sh ahk'.split(' ')) {
    assert.equal(await oQueFaz(`C:\\a\\x.${ext}`, bloco), 'abrir', `${ext} num editor`);
    assert.equal(await oQueFaz(`C:\\a\\x.${ext}`, python), 'executar', `${ext} num interpretador`);
    assert.equal(await oQueFaz(`C:\\a\\x.${ext}`, async () => ''), 'executar', `${ext} sem saber`);
  }
  for (const editor of [
    'AppX1\n AppUserModelID REG_SZ Microsoft.WindowsNotepad_8wekyb3d8bbwe!App',
    'VSCode.ps1\n"C:\\Users\\a\\Microsoft VS Code\\Code.exe" "%1"',
    'Applications\\notepad++.exe\n',
  ])
    assert.equal(await oQueFaz('C:\\a\\x.ps1', async () => editor), 'abrir', editor);
});

test('o que este computador põe no PATHEXT também é programa', async t => {
  const antes = process.env.PATHEXT;
  t.after(() => (process.env.PATHEXT = antes));
  process.env.PATHEXT = '.EXE;.ZZZ';
  assert.equal(await oQueFaz('C:\\a\\x.zzz', python), 'executar');
});

test('ponto, espaço e letra invisível no fim não enganam', async t => {
  for (const nome of [
    'x.exe.',
    'x.exe ',
    'x.exe . .',
    'x.exe\u200b',
    'x.exe\u00a0',
    'x.exe\u3164',
    'x.bat\u2800',
    'anexo\u202efdp.exe',
  ]) {
    assert.ok(nomeEngana(`C:\\a\\${nome}`), JSON.stringify(nome));
    assert.equal(await oQueFaz(`C:\\a\\${nome}`, bloco), 'executar', JSON.stringify(nome));
    const w = windows();
    assert.match(await abrirFora({ caminho: `C:\\a\\${nome}`, executar: true, marca: '' }, w), /engana/);
    assert.deepEqual(w.abertos, []);
  }
  assert.equal(extensaoDe('C:\\pasta.exe\\leia'), '', 'o ponto da pasta não é extensão');
  assert.equal(nomeEngana('C:\\a\\relatório final (v2).pdf'), false);
  const raiz = pasta(t, 'sem-extensao', 'sem-extensao.bat');
  const w = windows();
  assert.match(await abrirFora({ caminho: join(raiz, 'sem-extensao'), executar: true, marca: '' }, w), /sem extensão/);
  assert.deepEqual(w.abertos, [], 'sem extensão o Windows poderia rodar o .bat vizinho');
});

test('executar só com a resposta do dono, e só o arquivo que foi mostrado', async t => {
  const raiz = pasta(t, 'publicar.bat');
  const caminho = join(raiz, 'publicar.bat');
  const w = windows();
  const marca = await marcaDe(caminho);
  assert.match(await abrirFora({ caminho, executar: false, marca }, w), /o executa/);
  assert.match(await abrirFora({ caminho, executar: true, marca: 'outra' }, w), /mudou/);
  writeFileSync(caminho, 'del tudo'); // trocado depois de mostrado
  assert.match(await abrirFora({ caminho, executar: true, marca }, w), /mudou/);
  assert.deepEqual(w.abertos, []);
  assert.equal(await abrirFora({ caminho, executar: true, marca: await marcaDe(caminho) }, w), '');
  assert.deepEqual(w.abertos, [caminho]);
});

test('erro diz o que houve: sem programa, sumiu e o Windows recusou', async t => {
  const raiz = pasta(t, 'a.xyz', 'a.pdf');
  const pedido = (nome: string): PedidoAbrir => ({ caminho: join(raiz, nome), executar: false, marca: '' });
  assert.match(
    await abrirFora(
      pedido('a.xyz'),
      windows(async () => ''),
    ),
    /não tem programa para arquivos \.xyz/,
  );
  await assert.rejects(abrirFora(pedido('nao-existe.pdf'), windows()), { code: 'ENOENT' });
  const recusa = { ...windows(), abrir: async () => 'Failed to open path' };
  assert.match(await abrirFora(pedido('a.pdf'), recusa), /O Windows não abriu/);
});

test('a ficha diz o que o botão faz, e o que veio da internet', async t => {
  const raiz = pasta(t, 'baixado.exe', 'daqui.exe', 'a.md');
  writeFileSync(join(raiz, 'baixado.exe:Zone.Identifier'), '[ZoneTransfer]\r\nZoneId=3\r\n');
  writeFileSync(join(raiz, 'daqui.exe:Zone.Identifier'), '[ZoneTransfer]\r\nZoneId=1\r\n');
  const de = async (nome: string) =>
    (await comFora(await ler(join(raiz, nome), false), bloco)) as FichaArquivo & { tipo: 'outro' };
  assert.deepEqual([(await de('baixado.exe')).fora, (await de('baixado.exe')).internet], ['executar', true]);
  assert.equal((await de('daqui.exe')).internet, false);
  assert.equal((await de('a.md')).fora, 'abrir');
  assert.equal(((await comFora(await ler(join(raiz, 'a.md'), false))) as { fora?: string }).fora, undefined);
});

test('o registro: a escolha do dono vale mais que a do sistema; sem nada, não há programa', async () => {
  const chaves = (mapa: Record<string, string>) => async (chave: string) =>
    Object.entries(mapa).find(([fim]) => chave.endsWith(fim))?.[1] ?? '';
  const sz = (v: string) => `    (padrão)    REG_SZ    ${v}\r\n`;
  const com = await programaDe(
    'ps1',
    chaves({
      '.ps1\\UserChoice': '    ProgId    REG_SZ    AppX1\r\n',
      'HKCR\\.ps1': sz('Outro'),
      'AppX1\\shell': sz('open'),
      'AppX1\\shell\\open': sz('Notepad.exe'),
    }),
  );
  assert.match(com, /^AppX1\n[\s\S]*Notepad/);
  assert.equal(await programaDe('jar', chaves({ 'HKCR\\.jar': sz('(valor não definido)') })), '');
  assert.equal(await programaDe('x', chaves({ '.x\\OpenWithProgids': '    a    REG_NONE\r\n' })), '?');
  const quebrado = async () => {
    throw new Error('sem reg.exe');
  };
  assert.equal(await programaDe('x', quebrado), '?', 'na dúvida não diz que falta programa');
});

test('pedido da página: forjado não passa, rede só a arrastada, e nada além do botão abre', async t => {
  const raiz = pasta(t, 'a.bat');
  const ouvintes = new Map<string, (...a: never[]) => void>();
  const respostas: unknown[][] = [];
  let chegou: () => void = () => {};
  const w = windows();
  const ligado = ligarArquivos({
    receber: (canal, f) => void ouvintes.set(canal, f as (...a: never[]) => void),
    enviar: (canal, ...a) => {
      respostas.push([canal, ...a]);
      chegou();
    },
    bases: () => [raiz],
    raiz,
    windows: { ...w, mostrarNaPasta: () => {}, abrirPagina: () => {} },
  });
  t.after(() => ligado.parar());
  const pedir = async (canal: string, ...a: unknown[]) => {
    const resposta = new Promise<void>(r => (chegou = r));
    ouvintes.get(canal)!(...(a as never[]));
    await resposta;
    return respostas.at(-1)!;
  };
  // procurar, ler, vigiar e arrastar não abrem nada
  await pedir('arquivo-procurar', 1, { id: 'a1', grupos: [['a.bat']] });
  await pedir('arquivo-ler', 2, join(raiz, 'a.bat'));
  ouvintes.get('arquivo-arrastado')!(join(raiz, 'a.bat') as never);
  const rede = String.raw`\\servidor-que-nao-existe\pasta\a.exe`;
  const [, , motivo] = await pedir('arquivo-abrir', { caminho: rede, executar: true, marca: 'x' });
  assert.match(String(motivo), /rede/);
  const [, , forjado] = await pedir('arquivo-abrir', { caminho: join(raiz, 'a.bat'), executar: true, marca: '' });
  assert.match(String(forjado), /mudou/);
  const [, , sumiu] = await pedir('arquivo-abrir', { caminho: join(raiz, 'b.bat'), executar: true, marca: '' });
  assert.match(String(sumiu), /não existe mais/);
  assert.deepEqual(w.abertos, []);

  const v = validadoresArquivos['arquivo-abrir'];
  const bom = { caminho: 'C:\\a.pdf', executar: false, marca: '1' };
  assert.deepEqual(v([{ ...bom, extra: 1 }]), [bom]);
  for (const ruim of [
    null,
    {},
    { ...bom, executar: 'sim' },
    { ...bom, marca: 'x'.repeat(101) },
    { ...bom, caminho: 7 },
  ])
    assert.throws(() => v([ruim]), JSON.stringify(ruim));
});
