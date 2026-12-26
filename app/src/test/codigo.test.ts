// A aba Código, do lado principal: a leitura da saída do git (pura) e o git de verdade sobre repositórios temporários,
// inclusive um preparado para rodar programa em quem o lê.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { PedidoCodigo, RespostaCodigo } from '../comum/codigo';
import { validadoresCodigo } from '../comum/codigo';
import { ligarCodigo, type OpcoesCodigo } from '../main/codigo';
import { rodar } from '../main/git';
import { comoNovo, filtrosDoProjeto, lerNumstat, lerPatch, lerStatus, pareceSegredo } from '../main/git-saida';

const z = (...p: string[]) => p.map(x => `${x}\0`).join('');

test('status: cada tipo de mudança, nome com espaço e acento, e saída cortada', () => {
  const saida = z(
    ' M src/a.ts',
    'M  src/b.ts',
    '?? nova pasta/ação nova.txt',
    'A  entrou.ts',
    ' D saiu.ts',
    'D  tirado.ts',
    'R  depois.ts',
    'antes.ts',
    'RM outro depois.ts',
    'outro antes.ts',
    'UU briga.ts',
    'AA os dois.ts',
    'AD nasceu e morreu.ts',
    ' T virou link',
    'D  ficou no disco.ts',
    '?? ficou no disco.ts',
  );
  assert.deepEqual(
    lerStatus(saida).map(a => [a.nome, a.tipo, a.de ?? '', !!a.fora]),
    [
      ['src/a.ts', 'mudado', '', false],
      ['src/b.ts', 'mudado', '', false],
      ['nova pasta/ação nova.txt', 'novo', '', true],
      ['entrou.ts', 'novo', '', false],
      ['saiu.ts', 'apagado', '', false],
      ['tirado.ts', 'apagado', '', false],
      ['depois.ts', 'renomeado', 'antes.ts', false],
      ['outro depois.ts', 'renomeado', 'outro antes.ts', false],
      ['briga.ts', 'conflito', '', false],
      ['os dois.ts', 'conflito', '', false],
      ['virou link', 'mudado', '', false],
      ['ficou no disco.ts', 'mudado', '', false],
    ],
  );
  // cortada no meio de um nome, e no meio de um renomeado
  assert.deepEqual(
    lerStatus(' M a\0 M pela met').map(a => a.nome),
    ['a'],
  );
  assert.deepEqual(
    lerStatus(' M a\0R  novo\0vel').map(a => a.nome),
    ['a'],
  );
  assert.deepEqual(lerStatus(''), []);
});

test('numstat: linhas, binário, renomeado e saída cortada', () => {
  const contas = lerNumstat(z('3\t1\tsrc/a b.ts', '-\t-\tfoto.png', '2\t0\t', 'antes.ts', 'depois.ts') + '9\t9\tmet');
  assert.deepEqual(
    [...contas],
    [
      ['src/a b.ts', { entrou: 3, saiu: 1 }],
      ['foto.png', { binario: true }],
      ['depois.ts', { entrou: 2, saiu: 0 }],
    ],
  );
  assert.equal(lerNumstat('1\t0\t\0antes\0').size, 0);
});

test('patch: só os trechos, binário, e o teto de linhas', () => {
  const patch = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@ f()\n-a\r\n+b\n\\ No newline\n';
  assert.deepEqual(lerPatch(patch), { linhas: ['@@ -1 +1 @@ f()', '-a', '+b', '\\ No newline'] });
  assert.deepEqual(lerPatch('diff --git a/x b/x\nBinary files a/x and b/x differ\n'), { linhas: [], binario: true });
  const grande = lerPatch(`@@ -0,0 +1,4000 @@\n${'+x\n'.repeat(4000)}`);
  assert.deepEqual([grande.linhas.length, grande.cortada], [3000, true]);
  assert.deepEqual(comoNovo('um\r\ndois\n'), { linhas: ['+um', '+dois'] });
  assert.match(comoNovo('a'.repeat(5000)).linhas[0], /linha cortada/);
});

test('cara de segredo pelo nome', () => {
  for (const s of ['.env', 'app/.env.local', 'prod.env', 'certs/site.pem', 'a.KEY', 'x.pfx', 'id_ed25519', '.npmrc'])
    assert.ok(pareceSegredo(s), s);
  for (const s of ['environment.ts', 'src/key.ts', 'chaves.md', 'env/a.ts', 'id_rsa.pub'])
    assert.ok(!pareceSegredo(s), s);
});

test('filtros: só os que o repositório configura', () => {
  const saida = z(
    'global',
    'filter.lfs.clean\ngit-lfs clean',
    'local',
    'filter.mau.clean\nx',
    'worktree',
    'filter.com.ponto=e.process\ny',
    'local',
    'filter.mau.required\ntrue',
  );
  assert.deepEqual(filtrosDoProjeto(saida), ['mau', 'com.ponto=e']);
});

test('o pedido da página: número da pasta, e nunca um caminho', () => {
  const v = (p: unknown) => validadoresCodigo.codigo([1, p]);
  assert.equal(v({ missao: 'M1', pasta: 0 })[1].pasta, 0);
  for (const ruim of [
    { missao: 'M1', pasta: 'C:\\Windows' },
    { missao: 'M1', pasta: -1 },
    { missao: 'x', pasta: 0 },
    { missao: 'M1', pasta: 0, caminho: 'C:\\' },
    { missao: 'M1', pasta: 0, arquivo: 7 },
  ])
    assert.throws(() => v(ruim), JSON.stringify(ruim));
});

// ---------- com o git de verdade ----------

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso-codigo-'));
after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
// sem a configuração do computador de quem roda o teste
const env: NodeJS.ProcessEnv = { ...process.env, HOME: temp, USERPROFILE: temp, XDG_CONFIG_HOME: temp };
for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];

const git = (pasta: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'core.autocrlf=false',
      '-c',
      'protocol.file.allow=always',
      ...args,
    ],
    { cwd: pasta, env, stdio: ['ignore', 'pipe', 'ignore'] },
  ).toString();
function escrever(pasta: string, nome: string, texto: string | Buffer) {
  fs.mkdirSync(path.dirname(path.join(pasta, nome)), { recursive: true });
  fs.writeFileSync(path.join(pasta, nome), texto);
}
/** Um repositório com os arquivos já gravados. */
function repo(nome: string, arquivos: Record<string, string> = {}): string {
  const p = path.join(temp, nome);
  fs.mkdirSync(p);
  git(p, 'init', '-q', '-b', 'main');
  for (const [a, t] of Object.entries(arquivos)) escrever(p, a, t);
  if (Object.keys(arquivos).length) {
    git(p, 'add', '-A');
    git(p, 'commit', '-qm', 'um');
  }
  return p;
}

function ligado(projeto: string, extra: Partial<OpcoesCodigo> = {}) {
  let ouvir: (n: number, p: PedidoCodigo) => void = () => {};
  const esperando = new Map<number, (r: RespostaCodigo) => void>();
  ligarCodigo({
    projeto,
    env,
    ajudantes: () => [],
    ...extra,
    receber: (_c, f) => void (ouvir = f as typeof ouvir),
    enviar: (_c, ...a) => esperando.get(a[0] as number)!(a[1] as unknown as RespostaCodigo),
  });
  let n = 0;
  const pedir = <T extends RespostaCodigo['tipo'] = 'lista'>(p: Partial<PedidoCodigo> = {}) =>
    new Promise<Extract<RespostaCodigo, { tipo: T }>>(ok => {
      esperando.set(++n, ok as (r: RespostaCodigo) => void);
      ouvir(n, { missao: 'M1', pasta: 0, ...p });
    });
  return pedir;
}
const resumo = (r: Extract<RespostaCodigo, { tipo: 'lista' }>) =>
  Object.fromEntries(r.arquivos.map(a => [a.nome, `${a.tipo} +${a.entrou ?? '?'} -${a.saiu ?? '?'}`]));

test('o que mudou, por arquivo, com as linhas, e as mudanças de um', async () => {
  const p = repo('comum', {
    'a b/ação.txt': 'um\ndois\ntrês\n',
    'velho nome.txt': 'linha 1\nlinha 2\nlinha 3\n',
    'some.txt': 'x\n',
    'igual.txt': 'não muda\n',
    '.env': 'SENHA=antiga\n',
  });
  escrever(p, 'a b/ação.txt', 'um\nDOIS\ntrês\nquatro\n');
  git(p, 'mv', 'velho nome.txt', 'nome novo.txt');
  fs.rmSync(path.join(p, 'some.txt'));
  escrever(p, 'novo.txt', 'n1\nn2');
  escrever(p, 'foto.bin', Buffer.from([1, 0, 2, 3]));
  escrever(p, '.env', 'SENHA=nova\n');
  fs.utimesSync(path.join(p, 'igual.txt'), new Date(), new Date(Date.now() + 5000)); // tocado, sem mudar

  const indice = fs.statSync(path.join(p, '.git', 'index')).mtimeMs;
  const pedir = ligado(p);
  const r = await pedir();
  assert.deepEqual(resumo(r), {
    '.env': 'mudado +1 -1',
    'a b/ação.txt': 'mudado +2 -1',
    'foto.bin': 'novo +? -?',
    'nome novo.txt': 'renomeado +0 -0',
    'novo.txt': 'novo +2 -0',
    'some.txt': 'apagado +0 -1',
  });
  assert.equal(r.arquivos.find(a => a.nome === 'foto.bin')!.binario, true);
  assert.equal(r.arquivos.find(a => a.nome === 'nome novo.txt')!.de, 'velho nome.txt');
  assert.equal(r.juncao, undefined);
  assert.equal(r.raiz.toLowerCase(), fs.realpathSync.native(p).toLowerCase());
  // ler não grava o índice
  assert.equal(fs.statSync(path.join(p, '.git', 'index')).mtimeMs, indice);

  const de = (arquivo: string, mostrar?: boolean) => pedir<'mudancas'>({ arquivo, mostrar });
  const acao = await de('a b/ação.txt');
  assert.deepEqual(
    acao.linhas.filter(l => /^[+-]/.test(l)),
    ['-dois', '+DOIS', '+quatro'],
  );
  assert.deepEqual((await de('novo.txt')).linhas, ['+n1', '+n2']);
  assert.equal((await de('foto.bin')).binario, true);
  assert.deepEqual((await de('nome novo.txt')).linhas, []);
  assert.deepEqual((await de('some.txt')).linhas, ['@@ -1 +0,0 @@', '-x']);
  // segredo: nada sem o clique
  const env1 = await de('.env');
  assert.deepEqual([env1.segredo, env1.linhas], [true, []]);
  assert.ok((await de('.env', true)).linhas.includes('+SENHA=nova'));
  // o que não veio na lista não se lê, esteja onde estiver
  for (const fora of ['igual.txt', '../fora.txt', '.git/config', 'C:\\Windows\\win.ini']) {
    const d = await de(fora);
    assert.deepEqual([d.linhas, /lista mudou/.test(d.nota!)], [[], true], fora);
  }
});

test('só as pastas oferecidas: a do projeto e as cópias dos ajudantes de pé', async () => {
  const p = repo('principal', { 'a.txt': 'a\n' });
  const copia = path.join(temp, 'cópia de um');
  git(p, 'worktree', 'add', '-q', copia, '-b', 'um');
  escrever(copia, 'da copia.txt', 'c\n');
  let dePe = [
    { codigo: 'A2', pasta: copia },
    { codigo: 'A3', pasta: copia },
    { codigo: 'A4', pasta: p },
  ];
  const pedir = ligado(p, { ajudantes: m => (m === 'M1' ? dePe : []) });
  const r = await pedir();
  assert.deepEqual(
    r.pastas.map(x => [x.id, x.nome]),
    [
      [0, 'Pasta do projeto'],
      [1, 'A2, A3: cópia de um'],
    ],
  );
  assert.deepEqual(resumo(r), {});
  assert.deepEqual(Object.keys(resumo(await pedir({ pasta: 1 }))), ['da copia.txt']);
  for (const pasta of [2, 99]) assert.match((await pedir<'sem'>({ pasta })).motivo, /não está mais aberta/);
  assert.match((await pedir<'sem'>({ pasta: 1, missao: 'M2' })).motivo, /não está mais aberta/);
  dePe = [];
  assert.match((await pedir<'sem'>({ pasta: 1 })).motivo, /não está mais aberta/);
});

test('sem o que ler: pasta sem git, SVN, git ausente, nada mudado, repositório sem commit, janela fora da vista', async () => {
  const solta = path.join(temp, 'solta');
  fs.mkdirSync(solta);
  assert.match((await ligado(solta)<'sem'>()).motivo, /não usa git/);
  fs.mkdirSync(path.join(solta, '.svn'));
  assert.match((await ligado(solta)<'sem'>()).motivo, /SVN/);
  assert.match((await ligado(solta, { env: { ...env, PATH: '', Path: '' } })<'sem'>()).motivo, /não está instalado/);
  assert.match((await ligado(path.join(temp, 'nao existe'))<'sem'>()).motivo, /não existe/);
  assert.deepEqual((await ligado(repo('limpo', { a: 'a\n' }))()).arquivos, []);
  const vazio = repo('vazio');
  escrever(vazio, 'na fila.txt', 'um\n');
  git(vazio, 'add', '-A');
  assert.deepEqual(resumo(await ligado(vazio)()), { 'na fila.txt': 'novo +1 -0' });
  assert.equal((await ligado(vazio, { aVista: () => false })<'parado'>()).tipo, 'parado');
});

test('no meio de uma junção: o conflito aparece marcado, com o arquivo como está', async () => {
  const p = repo('briga', { 'a.txt': 'base\n' });
  git(p, 'checkout', '-qb', 'outro');
  escrever(p, 'a.txt', 'do outro\n');
  git(p, 'commit', '-qam', 'outro');
  git(p, 'checkout', '-q', 'main');
  escrever(p, 'a.txt', 'do main\n');
  git(p, 'commit', '-qam', 'main');
  assert.throws(() => git(p, 'merge', 'outro'));
  const pedir = ligado(p);
  const r = await pedir();
  assert.deepEqual([r.juncao, r.arquivos.map(a => a.tipo)], ['uma junção', ['conflito']]);
  const d = await pedir<'mudancas'>({ arquivo: 'a.txt' });
  assert.match(d.nota!, /conflito/);
  assert.ok(d.linhas.includes('+<<<<<<< HEAD'));
});

test('um repositório armado não roda nada: filtro, diff externo, textconv, monitor, hook nem submódulo', async () => {
  const marcas = path.join(temp, 'marcas');
  fs.mkdirSync(marcas);
  // roda no sh do git: deixa a marca e devolve o que recebeu
  const marca = (nome: string) => `sh -c 'echo x >> "${marcas.replaceAll('\\', '/')}/${nome}"; cat'`;
  const filho = repo('filho', { 'dentro.txt': 'f\n' });
  const p = repo('armado', {
    '.gitattributes': '*.f filter=mau\n*.g filter=a=b\n*.d diff=mau\n*.i filter=incl\n*.t diff=conv\n',
  });
  for (const [a, t] of Object.entries({
    'um.f': 'um\n',
    'dois.g': 'dois\n',
    'tres.d': 'tres\n',
    'quatro.i': 'q\n',
    'cinco.t': 'c\n',
  }))
    escrever(p, a, t);
  git(p, 'submodule', 'add', '-q', filho, 'sub');
  git(p, 'add', '-A');
  git(p, 'commit', '-qm', 'dois');

  git(p, 'config', 'filter.mau.clean', marca('clean'));
  git(p, 'config', 'filter.mau.smudge', marca('smudge'));
  git(p, 'config', 'filter.mau.required', 'true');
  git(p, 'config', 'filter.a=b.clean', marca('clean-igual'));
  escrever(p, '.git/mais', `[filter "incl"]\n\tclean = ${JSON.stringify(marca('clean-incluido'))}\n`);
  git(p, 'config', 'include.path', 'mais');
  git(p, 'config', 'diff.external', marca('externo'));
  git(p, 'config', 'diff.mau.command', marca('comando'));
  git(p, 'config', 'diff.conv.textconv', marca('textconv'));
  git(p, 'config', 'diff.submodule', 'diff');
  git(p, 'config', 'core.fsmonitor', marca('monitor'));
  escrever(p, '.git/hooks/post-index-change', `#!/bin/sh\necho x >> "${marcas.replaceAll('\\', '/')}/hook"\n`);
  // o submódulo tem a configuração dele, que o git de cima não desliga
  const sub = path.join(p, 'sub');
  escrever(p, '.git/modules/sub/info/attributes', '*.txt filter=dosub\n');
  git(sub, 'config', 'filter.dosub.clean', marca('clean-do-submodulo'));

  const sujar = (conteudo: string) => {
    for (const a of ['um.f', 'dois.g', 'tres.d', 'quatro.i', 'cinco.t', 'sub/dentro.txt'])
      escrever(p, a, `${conteudo}\n`);
  };
  // o teste só vale se o git comum de fato rodar estas coisas
  sujar('com o git comum');
  git(p, 'status');
  git(p, 'diff');
  git(p, 'diff', '--no-ext-diff'); // o textconv só roda sem o diff externo na frente
  git(p, 'add', 'um.f');
  git(p, 'reset', '-q');
  const rodou = fs.readdirSync(marcas);
  for (const m of ['clean', 'clean-igual', 'clean-incluido', 'externo', 'textconv', 'monitor', 'clean-do-submodulo'])
    assert.ok(rodou.includes(m), `a armadilha "${m}" não disparou no git comum: ${rodou.join(' ')}`);
  for (const m of rodou) fs.rmSync(path.join(marcas, m));

  sujar('pela aba Codigo');
  const pedir = ligado(p);
  const r = await pedir();
  assert.deepEqual(Object.keys(resumo(r)), ['cinco.t', 'dois.g', 'quatro.i', 'tres.d', 'um.f']);
  for (const a of r.arquivos) assert.ok((await pedir<'mudancas'>({ arquivo: a.nome })).linhas.length, a.nome);
  assert.deepEqual(fs.readdirSync(marcas), []);
});

test('saída grande para no teto, e o que demora para no prazo', async () => {
  const node = process.execPath;
  const base = { cwd: temp, env, prazo: 20_000, teto: 1000 };
  const grande = await rodar(node, ['-e', 'process.stdout.write("x".repeat(1e6)); setTimeout(()=>{}, 60000)'], base);
  assert.deepEqual([grande.cortada, grande.saida.length], [true, 1000]);
  const lento = await rodar(node, ['-e', 'setTimeout(()=>{}, 60000)'], { ...base, prazo: 500 });
  assert.equal(lento.demorou, true);
});
