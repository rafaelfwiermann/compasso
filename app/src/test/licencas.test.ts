// Confere que app\THIRD_PARTY_LICENSES cobre o que o pacote leva e que o pacote leva as listas. A parte gerada vem de
// licencas.mjs (docs\instalador.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const app = join(__dirname, '../..');
const ler = (nome: string) => readFileSync(join(app, nome), 'utf8');
const json = (nome: string) => JSON.parse(ler(nome));

const gerado = ler('THIRD_PARTY_LICENSES').split('######## Daqui para baixo é gerado por licencas.mjs')[1] ?? '';
const tabela = new Set(
  [...(gerado.split('| --- | --- | --- |\n')[1]?.split('\n\n')[0] ?? '').matchAll(/^\| (.+?) \| (.+?) \| /gm)].map(
    l => `${l[1]} ${l[2]}`,
  ),
);
const comTexto = new Set([...gerado.matchAll(/^Usado por: (.+)$/gm)].flatMap(l => l[1].split('; ')));

// o que o electron-builder leva: as dependências que não são de desenvolvimento, e o próprio Electron
const pacotes: Record<string, { version: string; dev?: boolean; devOptional?: boolean }> =
  json('package-lock.json').packages;
const distribuidos = Object.entries(pacotes)
  .filter(([chave, p]) => chave && ((!p.dev && !p.devOptional) || chave === 'node_modules/electron'))
  .map(([chave, p]) => ({ chave, nome: `${chave.split('node_modules/').pop()} ${p.version}` }));

test('cada dependência que vai no pacote tem linha e texto de licença', () => {
  assert.ok(distribuidos.length > 1, 'não li o package-lock.json');
  const semLinha = distribuidos.filter(d => !tabela.has(d.nome)).map(d => d.nome);
  assert.deepEqual(semLinha, [], 'faltam na tabela: rode node licencas.mjs');
  const semTexto = [...tabela].filter(nome => !comTexto.has(nome));
  assert.deepEqual(semTexto, [], 'faltam os textos: rode node licencas.mjs');
});

test('os programas prontos dentro das dependências estão citados', () => {
  const soltos = distribuidos.flatMap(({ chave }) => {
    const pasta = join(app, chave, 'prebuilds/win32-x64');
    if (!existsSync(pasta)) return [];
    return readdirSync(pasta, { recursive: true, encoding: 'utf8' }).filter(a => /\.(exe|dll)$/i.test(a));
  });
  assert.ok(soltos.length, 'não achei os programas do node-pty: rode npm ci');
  const faltam = soltos.map(a => a.split(/[\\/]/).pop()!).filter(nome => !gerado.includes(nome));
  assert.deepEqual(faltam, [], 'programa sem licença: acrescente em licencas.mjs');
});

test('o pacote leva as três listas de licenças', () => {
  const pacote = json('electron-builder.json');
  assert.ok(pacote.files.includes('THIRD_PARTY_LICENSES'));
  const extras: string[] = pacote.extraResources.map((e: { from: string }) => e.from);
  for (const lista of ['../nucleo/THIRD_PARTY_LICENSES', '../nucleo/THIRD_PARTY_LICENSES_AI_MEMORY']) {
    assert.ok(extras.includes(lista), `o electron-builder.json não inclui ${lista}`);
    assert.ok(existsSync(join(app, lista)), `falta o arquivo ${lista}`);
  }
});
