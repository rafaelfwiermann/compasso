// Quem cai ao abrir, do lado do app: o que se conta ao servidor e a espera pelo programa que está sendo trocado.
// Roda com: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Abertura, abrirProcesso, digitou, esperarPrograma, sumiu, voltaSozinho } from '../main/aberturas';
import type { Ptys } from '../main/ptys';
import { nodeFalso } from './node-falso';
import { apagarPasta } from './apagar-pasta';

const abertura = () => ({ agente: { ws: 'ab', agente: 2 }, exe: 'claude', desde: 0 }) as Abertura;

test('conta ao servidor só a queda com erro nos primeiros segundos, e se o dono digitou', async () => {
  const contados: object[] = [];
  let resposta: object | Error = { de_novo: true };
  const servidor = {
    pedir: async <T>(_rota: string, corpo?: object) => {
      contados.push(corpo!);
      if (resposta instanceof Error) throw resposta;
      return resposta as T;
    },
  };
  const a = abertura();
  digitou(a, '\x1b[?62;4c'); // o terminal respondendo sozinho
  assert.equal(await voltaSozinho(servidor, a, 7, 250, 1), true);
  digitou(a, 'x');
  await voltaSozinho(servidor, a, 7, 250, 1);
  assert.deepEqual(contados, [
    { ws: 'ab', agente: 2, pid: 7, codigo: 1, digitou: false },
    { ws: 'ab', agente: 2, pid: 7, codigo: 1, digitou: true },
  ]);
  assert.equal(await voltaSozinho(servidor, a, 7, 250, 0), false, 'sem erro');
  assert.equal(await voltaSozinho(servidor, a, 7, 15000, 1), false, 'tarde');
  assert.equal(contados.length, 2);
  for (resposta of [{}, new Error('404')])
    assert.equal(await voltaSozinho(servidor, a, 7, 250, 1), false, 'servidor antigo');
});

test('espera o programa que já esteve lá; o que nunca foi achado falta na hora', async () => {
  let faltam = 0;
  const achar = (exe: string) => {
    if (faltam-- > 0) throw new Error('não achei');
    return exe;
  };
  let pausas = 0;
  const pausa = async () => void pausas++;
  faltam = 1;
  assert.equal(sumiu('novo', achar), false, 'nunca foi achado');
  assert.equal(sumiu('novo', achar), false);
  faltam = 3;
  await esperarPrograma('novo', () => false, pausa, achar);
  assert.equal(pausas, 3, 'até voltar');
  [faltam, pausas] = [1e9, 0];
  await esperarPrograma('novo', () => false, pausa, achar);
  assert.equal(pausas, 30, 'com prazo');
  pausas = 0;
  await esperarPrograma('novo', () => pausas === 2, pausa, achar);
  assert.equal(pausas, 2, 'fechado durante a espera');
});

test('o texto que o npm põe no lugar do claude.exe durante a troca não é o programa, nem na primeira abertura', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reserva é-'));
  t.after(() => apagarPasta(dir));
  const exe = path.join(dir, 'claude.exe');
  fs.writeFileSync(exe, 'echo "Error: claude native binary not installed." >&2');
  assert.equal(sumiu(exe), true);
  await esperarPrograma(
    exe,
    () => false,
    async () => nodeFalso(exe),
  );
  assert.equal(sumiu(exe), false);
  const cmd = path.join(dir, 'claude.cmd'); // esse é texto mesmo
  fs.writeFileSync(cmd, '@echo off');
  assert.equal(sumiu(cmd), false);
});

test('o agente abre na conta dele mesmo com a variável escrita de outro jeito no Windows', t => {
  const antes = process.env.CODEX_HOME;
  t.after(() => {
    delete process.env.CODEX_HOME; // o Windows não separa maiúsculas: sai com qualquer grafia
    if (antes !== undefined) process.env.CODEX_HOME = antes;
  });
  delete process.env.CODEX_HOME;
  process.env.Codex_Home = 'C:\\do programa';
  let veio: Record<string, string> = {};
  const abrir: Ptys['abrir'] = (_i, _e, _a, _p, _c, _l, env = {}) => {
    veio = env;
    return 1;
  };
  const a = abertura();
  a.agente.comando = { exe: process.execPath, args: [], env: ['CODEX_HOME=C:\\conta=2', 'COMPASSO_WS=w'], cwd: '.' };
  abrirProcesso({ abrir } as Ptys, 'aj-1', a, 80, 24);
  const nomes = Object.entries(veio).filter(([k]) => /^codex_home$/i.test(k));
  assert.deepEqual(nomes, [['CODEX_HOME', 'C:\\conta=2']]);
  assert.equal(veio.COMPASSO_WS, 'w');
  a.agente.comando.env = null; // na conta do programa, vale a do Windows
  abrirProcesso({ abrir } as Ptys, 'aj-2', a, 80, 24);
  assert.equal(veio.Codex_Home, 'C:\\do programa');
});
