// O que o publicar.mjs (raiz do repositório) recusa e o que ele pede ao gh, com um gh de mentira.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const raizDoRepo = join(__dirname, '..', '..', '..');
// o tsc (commonjs) trocaria o import() por require, que não abre um .mjs no Node 22.13
const importar = new Function('u', 'return import(u)') as (u: string) => Promise<Publicar>;
const publicar = () => importar(pathToFileURL(join(raizDoRepo, 'publicar.mjs')).href);

type Pedido = { raiz: string; ramo: string; gh: (args: string[]) => string };
interface Publicar {
  conferir(p: Pedido): string;
  rascunho(p: Pedido & { commit: string; exe: string; sha256: string }): void;
}

function repo(texto = '# novidades') {
  const raiz = mkdtempSync(join(tmpdir(), 'publicar é '));
  mkdirSync(join(raiz, 'app'));
  mkdirSync(join(raiz, 'docs', 'versoes'), { recursive: true });
  writeFileSync(join(raiz, 'app', 'package.json'), JSON.stringify({ version: '0.2.0-beta.2' }));
  if (texto) writeFileSync(join(raiz, 'docs', 'versoes', '0.2.0-beta.2.md'), texto);
  return raiz;
}

function ghDeMentira(etiquetas = '', releases = '') {
  const chamadas: string[][] = [];
  const gh = (args: string[]) => {
    chamadas.push(args);
    if (args[0] !== 'api') return '';
    return args[2].includes('matching-refs') ? etiquetas : releases;
  };
  return { gh, chamadas };
}

const ramo = 'refs/heads/main';

test('recusa fora da main, sem o texto da versão e com etiqueta já usada', async () => {
  const { conferir } = await publicar();
  const raiz = repo();
  const semTexto = repo('');
  const emBranco = repo('  \n');
  try {
    const { gh } = ghDeMentira('refs/tags/v0.2.0-beta.20\n', 'v0.2.0-beta.1\n');
    assert.equal(conferir({ raiz, ramo, gh }), '0.2.0-beta.2'); // a beta.20 não é a beta.2
    assert.throws(() => conferir({ raiz, ramo: 'refs/heads/outro', gh }), /a partir da main/);
    assert.throws(() => conferir({ raiz: semTexto, ramo, gh }), /Falta o texto da versão/);
    assert.throws(() => conferir({ raiz: emBranco, ramo, gh }), /Falta o texto da versão/);
    const comEtiqueta = ghDeMentira('refs/tags/v0.2.0-beta.2\n').gh;
    assert.throws(() => conferir({ raiz, ramo, gh: comEtiqueta }), /já existe/);
    const comRascunho = ghDeMentira('', 'v0.2.0-beta.2\r\n').gh;
    assert.throws(() => conferir({ raiz, ramo, gh: comRascunho }), /já existe/);
  } finally {
    for (const r of [raiz, semTexto, emBranco]) rmSync(r, { recursive: true, force: true });
  }
});

test('o rascunho leva o mesmo arquivo da prova, com a versão no nome e o sha256', async () => {
  const { rascunho } = await publicar();
  const raiz = repo();
  try {
    const exe = join(raiz, 'Compasso Setup.exe');
    writeFileSync(exe, 'instalador');
    const sha256 = createHash('sha256').update('instalador').digest('hex');
    const trocado = ghDeMentira();
    assert.throws(
      () => rascunho({ raiz, ramo, commit: 'abc', exe, sha256: 'f'.repeat(64), gh: trocado.gh }),
      /não é o que passou na prova/,
    );
    assert.ok(!trocado.chamadas.some(a => a[0] === 'release'), 'criou o Release de um arquivo trocado');

    const { gh, chamadas } = ghDeMentira();
    rascunho({ raiz, ramo, commit: 'abc', exe, sha256: sha256.toUpperCase(), gh });
    const criar = chamadas.at(-1)!;
    const novo = join(raiz, 'Compasso-Setup-0.2.0-beta.2.exe');
    assert.deepEqual(criar.slice(0, 5), ['release', 'create', 'v0.2.0-beta.2', novo, `${novo}.sha256`]);
    for (const opcao of ['--draft', '--prerelease', 'abc', 'compasso 0.2.0 beta 2'])
      assert.ok(criar.includes(opcao), `faltou ${opcao}`);
    assert.equal(readFileSync(`${novo}.sha256`, 'utf8'), `${sha256}  Compasso-Setup-0.2.0-beta.2.exe\n`);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('a versão atual tem o texto dela e o mesmo número no lock', () => {
  const ler = (nome: string) => JSON.parse(readFileSync(join(raizDoRepo, 'app', nome), 'utf8'));
  const { version } = ler('package.json');
  assert.ok(existsSync(join(raizDoRepo, 'docs', 'versoes', `${version}.md`)), `falta docs\\versoes\\${version}.md`);
  const lock = ler('package-lock.json');
  assert.deepEqual([lock.version, lock.packages[''].version], [version, version]);
});
