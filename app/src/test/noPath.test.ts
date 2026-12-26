// Achar as IAs e o PowerShell no PATH quando a pasta tem acento ou outro alfabeto, com arquivos de mentira.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { acharIa } from '../main/avulsos';
import { acharExe } from '../main/claude';
import { acharShell } from '../main/shells';

const DO_NPM =
  'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe';

function pasta(t: TestContext, nome: string, ...arquivos: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${nome} `));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const em = (f: string) => path.join(dir, f);
  for (const f of arquivos) {
    fs.mkdirSync(path.dirname(em(f)), { recursive: true });
    fs.writeFileSync(em(f), '');
  }
  const env = (...pastas: string[]): NodeJS.ProcessEnv => ({
    Path: pastas.map(em).join(';'),
    LOCALAPPDATA: em('l'),
    SystemRoot: 'C:\\Windows',
  });
  return { dir, em, env };
}

for (const nome of ['João Ação', '文 Ж']) {
  test(`${nome}: codex, agy, pwsh e o que o servidor manda abrir`, async t => {
    const p = pasta(t, nome, 'a/codex.exe', 'a/agy.exe', 'a/pwsh.exe', 'b/codex.exe', 'b/agy.exe', 'b/pwsh.exe');
    const env = p.env('a', 'b'); // dois no PATH: vale o primeiro
    assert.equal(await acharIa('codex', env), p.em('a/codex.exe'));
    assert.equal(await acharIa('antigravity', env), p.em('a/agy.exe'));
    assert.equal(acharShell(env), p.em('a/pwsh.exe'));
    assert.equal(acharExe('codex', env), p.em('a/codex.exe'));
    assert.equal(acharExe('agy.exe', env), p.em('a/agy.exe'));
  });

  test(`${nome}: o .exe do npm ao lado do codex.cmd vale mais que um codex.exe no PATH`, async t => {
    const p = pasta(t, nome, 'npm/codex.cmd', `npm/${DO_NPM}`, 'b/codex.exe');
    assert.equal(await acharIa('codex', p.env('npm', 'b')), p.em(`npm/${DO_NPM}`));
  });

  test(`${nome}: nenhum no PATH`, async t => {
    const p = pasta(t, nome, 'npm/codex.cmd'); // sem o .exe do pacote
    const env = p.env('npm', 'vazia');
    assert.equal(await acharIa('codex', env), '');
    assert.equal(await acharIa('antigravity', env), '');
    assert.equal(acharShell(env), path.join('C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'));
    assert.throws(() => acharExe('codex', env), /codex: não há \.exe no PATH/);
  });

  test(`${nome}: o atalho que o stat não lê (como o da Store) serve ao PowerShell e ao servidor`, t => {
    const p = pasta(t, nome, 'b/pwsh.exe');
    fs.mkdirSync(p.em('a'));
    fs.symlinkSync(p.em('sumiu'), p.em('a/pwsh.exe'), 'junction'); // sem admin, é o que o teste consegue criar
    assert.equal(acharShell(p.env('a', 'b')), p.em('a/pwsh.exe'));
    assert.equal(acharExe('pwsh', p.env('a', 'b')), p.em('a/pwsh.exe'));
  });

  test(`${nome}: PATH com aspas é lido, e pasta relativa é ignorada`, async t => {
    const p = pasta(t, nome, 'bin/codex.exe');
    assert.equal(await acharIa('codex', { PATH: `"${p.em('bin')}"` }), p.em('bin/codex.exe'));
    const antes = process.cwd();
    process.chdir(p.dir); // de dentro dela: entre discos não há caminho relativo
    try {
      assert.equal(await acharIa('codex', { PATH: 'bin' }), '');
    } finally {
      process.chdir(antes); // antes do t.after, que apaga a pasta
    }
  });
}
