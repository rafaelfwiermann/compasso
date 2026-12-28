import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apagarPasta } from './apagar-pasta';

test('a pasta com um processo parado dentro é apagada quando ele sai', async t => {
  const pasta = mkdtempSync(join(tmpdir(), 'compasso apagar ç '));
  // diz que está de pé e sai quando o stdin fecha
  const filho = spawn(process.execPath, ['-e', "process.stdin.resume(); process.stdout.write('de pé')"], {
    cwd: pasta,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const saiu = once(filho, 'exit');
  t.after(async () => {
    filho.stdin.end();
    await saiu;
    await apagarPasta(pasta);
  });
  await once(filho.stdout, 'data');
  const apagando = apagarPasta(pasta); // a primeira tentativa encontra a pasta ocupada
  filho.stdin.end();
  await apagando;
  assert.equal(existsSync(pasta), false);
});
