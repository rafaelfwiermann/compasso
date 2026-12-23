// O atualizar-memoria.mjs (raiz do repositório): quais versões contam, o que impede a troca da versão fixada do ai-memory,
// o que ele aponta como mudança e o aviso da rotina de publicar. O GitHub, o download e o exe são de mentira.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const raizDoRepo = join(__dirname, '..', '..', '..');
// o tsc (commonjs) trocaria o import() por require, que não abre um .mjs no Node 22.13
const importar = new Function('u', 'return import(u)') as (u: string) => Promise<Atualizar>;
const atualizar = () => importar(pathToFileURL(join(raizDoRepo, 'atualizar-memoria.mjs')).href);

type Buscar = (endereco: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<Uint8Array> }>;
type Arquivo = { name: string; browser_download_url: string; digest?: string };
type Release = { versao: string; notas: string; arquivos: Record<string, Arquivo> };
type Oferece = Record<'ferramentas' | 'skills' | 'eventos' | 'opcoes' | 'comandos', Record<string, unknown>>;
interface Atualizar {
  finais(desde: string, buscar: Buscar): Promise<Release[]>;
  depoisDe(lista: Release[], fixada: string): Release[];
  trocar(pedido: {
    raiz: string;
    release: Release;
    pasta: string;
    buscar: Buscar;
    extrair: (zip: string, pasta: string) => void;
    conferirDll: (exe: string) => void;
    avisar?: (texto: string) => void;
  }): Promise<unknown>;
  comparar(antes: Oferece, depois: Oferece): { secoes: string[]; decidir: string[] };
  opcoesDoConfig(texto: string): Record<string, string>;
  eventos(saida: string): Record<string, string>;
  dllAntiga(exe: Buffer, vcVersao: string): string;
  notasDe(changelog: string, versoes: string[]): { inteiro: string; resumo: string } | null;
  avisar(pedido: { raiz: string; buscar: Buscar; dizer: (texto: string) => void }): Promise<void>;
}

const resposta = (corpo: string): Awaited<ReturnType<Buscar>> => ({
  ok: true,
  status: 200,
  arrayBuffer: async () => Buffer.from(corpo),
});
const sha = (texto: string) => createHash('sha256').update(texto).digest('hex');

const noGitHub = (etiqueta: string, extra = {}) => ({
  tag_name: etiqueta,
  prerelease: false,
  draft: false,
  body: `notas ${etiqueta}`,
  assets: [],
  ...extra,
});
const lista =
  (...releases: object[]): Buscar =>
  async () =>
    resposta(JSON.stringify(releases));

const ZIP = 'ai-memory-windows-x86_64.zip';
const endereco = `https://github.com/akitaonrails/ai-memory/releases/download/v9.0.0/${ZIP}`;
const release = (digest?: string, mais: Arquivo[] = []): Release => ({
  versao: '9.0.0',
  notas: '',
  arquivos: Object.fromEntries([{ name: ZIP, browser_download_url: endereco, digest }, ...mais].map(a => [a.name, a])),
});

const fixa = {
  versao: '8.0.0',
  endereco: 'https://x',
  sha256_zip: 'a',
  sha256_exe: 'b',
  vc_versao: '14.52.1',
  sha256_dll: 'c',
};

function repo() {
  const raiz = mkdtempSync(join(tmpdir(), 'memória nova '));
  mkdirSync(join(raiz, 'nucleo'));
  mkdirSync(join(raiz, 'temp'));
  writeFileSync(join(raiz, 'nucleo', 'memoria-versao.json'), `${JSON.stringify(fixa, null, 2)}\n`);
  const ler = () => readFileSync(join(raiz, 'nucleo', 'memoria-versao.json'), 'utf8');
  const extrair = (_: string, pasta: string) => writeFileSync(join(pasta, 'ai-memory.exe'), 'exe novo');
  return { raiz, pasta: join(raiz, 'temp'), ler, extrair, conferirDll: () => {} };
}

test('só contam versões finais, em ordem de número', async () => {
  const { finais, depoisDe } = await atualizar();
  const buscar = lista(
    noGitHub('v3.10.0'),
    noGitHub('v3.11.0', { prerelease: true }),
    noGitHub('v3.12.0', { draft: true }),
    noGitHub('v4.0.0-rc.1'),
    noGitHub('v3.8.0'),
    noGitHub('v3.9.0'),
    noGitHub('v3.7.0'), // uma anterior à pedida: é onde a leitura para
  );
  const todas = await finais('3.8.0', buscar);
  assert.deepEqual(
    depoisDe(todas, '3.8.0').map(r => r.versao),
    ['3.9.0', '3.10.0'],
  );
  assert.deepEqual(depoisDe(todas, '3.10.0'), []);
});

test('sha256 errado, internet caindo no meio ou DLL desconhecida: nada muda', async () => {
  const { trocar } = await atualizar();
  const r = repo();
  try {
    const antes = r.ler();
    const cortado: Buscar = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: () => Promise.reject(new Error('terminated')),
    });
    const inteiro: Buscar = async () => resposta('zip');
    const com = (buscar: Buscar, digest: string, conferirDll = r.conferirDll) =>
      trocar({ ...r, release: release(`sha256:${digest}`), buscar, conferirDll });

    await assert.rejects(com(inteiro, sha('outro zip')), /não confere/);
    await assert.rejects(com(cortado, sha('zip')), /Confira a internet/);
    await assert.rejects(
      com(inteiro, sha('zip'), () => {
        throw new Error('pede x.dll');
      }),
      /x\.dll/,
    );
    assert.equal(r.ler(), antes);
    assert.deepEqual(readdirSync(join(r.raiz, 'nucleo')), ['memoria-versao.json']);
  } finally {
    rmSync(r.raiz, { recursive: true, force: true });
  }
});

test('a troca grava a versão nova inteira e não toca na DLL', async () => {
  const { trocar } = await atualizar();
  const r = repo();
  try {
    // sem o digest da API, vale o arquivo .sha256 do Release
    const arqSha = { name: `${ZIP}.sha256`, browser_download_url: `${endereco}.sha256` };
    const buscar: Buscar = async e => resposta(e.endsWith('.sha256') ? `${sha('zip')}  ${ZIP}\n` : 'zip');
    await trocar({ ...r, release: release(undefined, [arqSha]), buscar });
    assert.deepEqual(JSON.parse(r.ler()), {
      ...fixa,
      versao: '9.0.0',
      endereco,
      sha256_zip: sha('zip'),
      sha256_exe: sha('exe novo'),
    });
    assert.deepEqual(readdirSync(join(r.raiz, 'nucleo')), ['memoria-versao.json']);
  } finally {
    rmSync(r.raiz, { recursive: true, force: true });
  }
});

test('diz o que surgiu, sumiu e mudou, e o que falta decidir', async () => {
  const { comparar, opcoesDoConfig, eventos } = await atualizar();
  const config = [
    'bind = "127.0.0.1:1"',
    '# reranker = "llm"',
    '#   reranker = "local"',
    '# [sessions] idle = N (texto corrido, não é seção)',
    '# [handoff]',
    '# claim_on_session_start = true # comentário',
    '[auth]',
    `token_pepper = "${'ab'.repeat(32)}"`,
  ].join('\n');
  assert.deepEqual(opcoesDoConfig(config), {
    bind: '"127.0.0.1:1"',
    reranker: '"llm" | "local"',
    'handoff.claim_on_session_start': 'true',
    'auth.token_pepper': '(sorteado)',
  });
  const hook = { command: 'x', args: ['--data-dir', 'd', 'hook', '--event', 'stop'], timeout: 10, async: true };
  assert.deepEqual(eventos(`# config\n\n${JSON.stringify({ hooks: { Stop: [{ hooks: [hook] }] } }, null, 2)}\n`), {
    Stop: 'stop, até 10 s, sem segurar o turno',
  });

  const antes: Oferece = {
    ferramentas: { memory_query: ['query*', 'scope*', 'kind'], memory_lint: [] },
    skills: { handoff: 'a' },
    eventos: { Stop: '10 s' },
    opcoes: { bind: '1' },
    comandos: { serve: ['--bind'] },
  };
  const depois: Oferece = {
    ferramentas: { memory_query: ['query*', 'scope', 'kind*', 'limit'], memory_apagar_tudo: [] },
    skills: { handoff: 'b', nova: 'c' },
    eventos: { Stop: '30 s' },
    opcoes: { bind: '1' },
    comandos: { serve: [], purge: [] },
  };
  const { secoes, decidir } = comparar(antes, depois);
  const texto = secoes.join('\n');
  for (const linha of [
    'surgiu  memory_apagar_tudo',
    'sumiu   memory_lint',
    'mudou   memory_query: ganhou limit; passou a exigir kind; deixou de exigir scope',
    'mudou   handoff (o texto dela mudou)',
    'mudou   Stop: 10 s → 30 s',
    'mudou   serve: perdeu --bind',
    'surgiu  purge',
  ])
    assert.match(texto, new RegExp(linha.replace(/[()+]/g, '\\$&')));
  assert.deepEqual(decidir, [
    'surgiu em Ferramentas do MCP: memory_apagar_tudo',
    'sumiu em Ferramentas do MCP: memory_lint',
    'surgiu em Skills: nova',
  ]);
  assert.deepEqual(comparar(antes, antes).decidir, []);
});

test('as notas saem do CHANGELOG, uma frase por item', async () => {
  const { notasDe } = await atualizar();
  const changelog = [
    '## [Unreleased]',
    '- ainda não.',
    '## [9.1.0] - 2026-01-02',
    '',
    '### Added',
    '',
    '- Opção `a.b` nova. O resto do item',
    '  fica no arquivo.',
    '- Item de uma frase só',
    '',
    '  Parágrafo solto do mesmo item.',
    '## [9.0.0] - 2026-01-01',
    '- antiga.',
  ].join('\r\n');
  const notas = notasDe(changelog, ['9.1.0']);
  assert.equal(notas?.resumo, '## [9.1.0] - 2026-01-02\n### Added\n- Opção `a.b` nova.\n- Item de uma frase só');
  assert.match(notas?.inteiro ?? '', /fica no arquivo[\s\S]*Parágrafo solto/);
  assert.doesNotMatch(notas?.inteiro ?? '', /ainda não|antiga/);
  assert.equal(notasDe(changelog, ['9.1.0', '9.2.0']), null);
});

test('avisa quando o exe pede uma DLL do Visual C++ mais nova que a fixada', async () => {
  const { dllAntiga } = await atualizar();
  const exe = Buffer.alloc(200);
  exe.writeUInt32LE(100, 60); // onde começa o cabeçalho PE
  exe.set([14, 44], 126); // o ligador: 24 do cabeçalho opcional, mais 2
  assert.equal(dllAntiga(exe, '14.52.37029'), '');
  exe.set([14, 60], 126);
  assert.match(dllAntiga(exe, '14.52.37029'), /14\.60.*vc_\*/s);
});

test('o aviso da publicação nunca reprova', async () => {
  const { avisar } = await atualizar();
  const r = repo();
  try {
    const dito: string[] = [];
    const dizer = (t: string) => dito.push(t);
    await avisar({ ...r, dizer, buscar: lista(noGitHub('v8.1.0'), noGitHub('v8.0.0'), noGitHub('v7.0.0')) });
    await avisar({ ...r, dizer, buscar: lista(noGitHub('v8.0.0'), noGitHub('v7.0.0')) });
    await avisar({ ...r, dizer, buscar: () => Promise.reject(new Error('sem rede')) });
    assert.match(dito[0], /Há o ai-memory 8\.1\.0 e o compasso leva o 8\.0\.0/);
    assert.match(dito[1], /é o mais novo/);
    assert.match(dito[2], /Não consegui ver/);
    assert.equal(dito.length, 3);
  } finally {
    rmSync(r.raiz, { recursive: true, force: true });
  }
});
