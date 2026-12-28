// A escolha dos testes do app\testar.mjs ("só o que mudou"), dos dois lados, e o que o git conta como mudado.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { apagarPasta } from './apagar-pasta';

interface Escolha {
  tudo: string | null;
  testes: string[];
  semTeste: string[];
}
interface Testar {
  mudados(raiz: string): { contra: string; arquivos: string[] };
  frasesTiradas(diff: string): string[];
  escolherApp(arquivos: string[], testes: Map<string, { usa: Set<string>; texto: string }>): Escolha;
  escolherGo(
    arquivos: string[],
    textos: Map<string, string>,
    frases?: string[],
  ): Escolha & { arquivos: string[]; atualizador: boolean };
}
// o tsc (commonjs) trocaria o import() por require, que não abre um .mjs no Node 22.13
const importar = new Function('u', 'return import(u)') as (u: string) => Promise<Testar>;
const testar = () => importar(pathToFileURL(join(__dirname, '../../testar.mjs')).href);

const um = (usa: string[], texto = '') => ({ usa: new Set(usa), texto });
const DO_APP = new Map([
  ['abas', um(['test/abas.test.ts', 'main/abas.ts', 'comum/ipc.ts'])],
  ['tela', um(['test/tela.test.ts'], `["pecas", "config"].map(ler); readFileSync(join(x, '../renderer/tema.css'))`)],
  ['design', um(['test/design.test.ts'], `join(x, "../../src/renderer"); readdirSync(y)`)],
  ['contrato', um(['test/contrato.test.ts'], `join(x, '../../src'); "main/servidor.ts"; "cobranca.go"`)],
]);

test('app: import, script pelo nome, fonte lido como texto, arquivo do servidor e pasta inteira', async () => {
  const { escolherApp } = await testar();
  const de = (...arquivos: string[]) => escolherApp(arquivos, DO_APP).testes;
  assert.deepEqual(de('app/src/comum/ipc.ts'), ['abas']);
  assert.deepEqual(de('app/src/test/abas.test.ts'), ['abas']);
  assert.deepEqual(de('app/src/renderer/pecas.ts'), ['design', 'tela']);
  assert.deepEqual(de('app/src/renderer/tema.css'), ['design', 'tela']);
  assert.deepEqual(de('app/src/main/servidor.ts'), ['contrato']);
  assert.deepEqual(de('nucleo/cobranca.go'), ['contrato']);
  // só CSS que ninguém cita: quem lê a pasta inteira confere
  assert.deepEqual(escolherApp(['app/src/renderer/novo.css'], DO_APP), {
    tudo: null,
    testes: ['design'],
    semTeste: [],
  });
});

test('app: sem teste próprio é dito, e o que toca tudo roda tudo', async () => {
  const { escolherApp } = await testar();
  const e = escolherApp(
    ['app/src/renderer/novo.ts', 'app/src/main/index.ts', 'README.md', 'nucleo/fila.go', 'atualizar.ps1'],
    DO_APP,
  );
  assert.deepEqual(e.semTeste, ['app/src/renderer/novo.ts', 'app/src/main/index.ts']);
  assert.deepEqual(e.testes, ['design']); // passa pelo arquivo novo, mas não o prova
  for (const f of ['app/package.json', 'app/tsconfig.json', 'nucleo/testdata/contrato/regras.json']) {
    const t = escolherApp([f], DO_APP);
    assert.equal(t.tudo, f);
    assert.equal(t.testes.length, DO_APP.size);
  }
});

const go = (nome: string, ...corpo: string[]) => `func ${nome}(t *testing.T) {\n${corpo.join('\n')}\n}\n`;
const DO_GO = new Map(
  Object.entries({
    'fila.go': 'func regraDaFila() {}\n',
    'fila_test.go': go('TestFila'),
    'fila_teto_test.go': go('TestTeto'), // não há fila_teto.go: é da fila
    'memoria.go': '//go:embed versao.json\nvar versaoFixa []byte\n',
    'memoria_test.go': go('TestMemoria'),
    'solto.go': 'func regraSolta() {}\n',
    'usa_test.go': go('TestUsa', 'regraSolta()'),
    'orfao.go': 'func ninguemChama() {}\n',
    'contrato_test.go': go('TestContrato', 'filepath.Glob("*.go")'),
    'atualizar_test.go': go('TestAtualizador'),
  }),
);

test('servidor: mesmo nome, quem usa o nome, embutido, e os que leem todo o fonte', async () => {
  const { escolherGo } = await testar();
  const de = (f: string) => escolherGo([`nucleo/${f}`], DO_GO).testes;
  assert.deepEqual(de('fila.go'), ['TestContrato', 'TestFila', 'TestTeto']);
  assert.deepEqual(de('solto.go'), ['TestContrato', 'TestUsa']);
  assert.deepEqual(de('versao.json'), ['TestContrato', 'TestMemoria']);
  assert.deepEqual(de('usa_test.go'), ['TestContrato', 'TestUsa']);
  assert.equal(escolherGo(['nucleo/orfao.go'], DO_GO).tudo, 'nucleo/orfao.go (nenhum teste é ligado a ele)');
  assert.deepEqual(escolherGo(['nucleo/dev.ps1'], DO_GO).semTeste, ['nucleo/dev.ps1']);
  assert.deepEqual(escolherGo(['app/src/main/abas.ts', 'nucleo/LEIA.md'], DO_GO).testes, []);
  for (const f of ['nucleo/go.mod', 'nucleo/bancada_test.go', 'nucleo/testdata/contrato/regras.json'])
    assert.equal(escolherGo([f], DO_GO).tudo, f);
  assert.equal(escolherGo(['nucleo/sumiu.go'], DO_GO).tudo, 'nucleo/sumiu.go (apagado)');
});

test('servidor: texto que saiu puxa o teste que o espera, mesmo sem ligação de nome', async () => {
  const { escolherGo, frasesTiradas } = await testar();
  const diff = [
    '--- a/nucleo/fila.go',
    '-return recusado("%s já está aberto", "curto", codigo)',
    '+return recusado("%s está em uso agora", codigo)',
  ].join('\n');
  assert.deepEqual(frasesTiradas(diff), ['já está aberto']);
  const textos = new Map([...DO_GO, ['reabrir_test.go', go('TestReabrir', 'quer("A1 já está aberto")')]]);
  assert.ok(escolherGo(['nucleo/fila.go'], textos, frasesTiradas(diff)).testes.includes('TestReabrir'));
});

test('servidor: o atualizador só entra quando o script ou o teste dele mudaram', async () => {
  const { escolherGo } = await testar();
  assert.equal(escolherGo(['nucleo/fila.go'], DO_GO).atualizador, false);
  for (const f of ['atualizar.ps1', 'nucleo/atualizar_test.go']) {
    const e = escolherGo([f], DO_GO);
    assert.equal(e.atualizador, true);
    assert.ok(e.testes.includes('TestAtualizador'), f);
  }
});

test('mudou: commits do ramo, não gravado, novo, apagado e renomeado, com acento, com e sem origin', async t => {
  const { mudados } = await testar();
  const raiz = mkdtempSync(join(tmpdir(), 'cópia de trabalho '));
  t.after(() => apagarPasta(raiz));
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', ...a], {
      cwd: raiz,
      stdio: 'pipe',
    });
  const grava = (f: string, texto = f) => {
    mkdirSync(join(raiz, dirname(f)), { recursive: true });
    writeFileSync(join(raiz, f), texto);
  };
  git('init', '-q', '-b', 'main');
  for (const f of ['fica.txt', 'apaga.txt', 'velho.txt', 'mexe.txt']) grava(f);
  git('add', '-A');
  git('commit', '-qm', 'base');
  assert.deepEqual(mudados(raiz).arquivos, []);

  git('checkout', '-qb', 'ramo');
  grava('no commit.txt');
  git('add', '-A');
  git('commit', '-qm', 'ramo');
  grava('mexe.txt', 'outro');
  grava('pasta/ção nova.txt');
  rmSync(join(raiz, 'apaga.txt'));
  git('mv', 'velho.txt', 'novo.txt');
  const esperado = ['apaga.txt', 'mexe.txt', 'no commit.txt', 'novo.txt', 'pasta/ção nova.txt', 'velho.txt'];
  const semOrigin = mudados(raiz);
  assert.deepEqual(semOrigin.arquivos, esperado);
  assert.match(semOrigin.contra, /^main \(/);

  // a main do GitHub vale mais que a daqui, mesmo atrasada ou adiantada
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const comOrigin = mudados(raiz);
  assert.match(comOrigin.contra, /^origin\/main \(/);
  assert.ok(!comOrigin.arquivos.includes('no commit.txt'));

  git('update-ref', '-d', 'refs/remotes/origin/main');
  git('branch', '-qD', 'main');
  assert.match(mudados(raiz).contra, /não há main/);
});
