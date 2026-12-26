// Dois cliques no programa instalado: o que vai para o "nucleo app" e o que o dono lê quando ele não abre.
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { argsNucleo, chamarNucleo } from '../main/atalho';

test('sem argumentos abre a Home; so passa o que o nucleo app conhece', () => {
  assert.deepEqual(argsNucleo(['C:\\x\\Compasso.exe']), ['app']);
  // a missao e de um projeto: sem dizer qual, o ultimo usado
  assert.deepEqual(argsNucleo(['C:\\x\\Compasso.exe', '-missao', 'M2']), ['app', '-missao', 'M2', '-projeto=']);
  assert.deepEqual(
    argsNucleo(['C:\\x\\Compasso.exe', '--updated', '-porta', '7999', '-projeto', 'C:\\João e cia', '-missao']),
    ['app', '-projeto', 'C:\\João e cia', '-porta', '7999'],
  );
});

test('nucleo.exe ausente: diz qual arquivo falta e o que fazer', async () => {
  const exe = path.join(__dirname, 'não existe', 'nucleo.exe');
  await assert.rejects(
    chamarNucleo(exe, []),
    (e: Error) => e.message.includes(exe) && /Instale o compasso/.test(e.message),
  );
});

test('nucleo que sai com erro: o motivo dele chega ao dono; com 0, segue', async () => {
  await assert.rejects(
    chamarNucleo(process.execPath, ['-e', 'console.error("motivo"); process.exit(1)']),
    /não abriu\.\n\nmotivo$/,
  );
  await chamarNucleo(process.execPath, ['-e', '']);
});
