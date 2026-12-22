// Ciclo de vida do PTY com processo falso (node.exe), sem Electron e sem Claude Code. Roda com: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as os from 'os';
import { envLimpo, Ptys } from '../main/ptys';

// Processo falso: imprime "pronto", devolve o que chega entre <>, imprime o tamanho a cada resize e,
// ao receber "q", escreve "tchau" e sai com codigo 3.
const FALSO =
  `process.stdin.setRawMode(true);process.stdout.write('pronto\\n');` +
  `process.stdout.on('resize',()=>process.stdout.write('tam='+process.stdout.columns+'x'+process.stdout.rows+'\\n'));` +
  `process.stdin.on('data',d=>{const s=d.toString();if(s==='q'){process.stdout.write('tchau');process.exit(3);}` +
  `process.stdout.write('<'+s+'>');});`;

function sessao() {
  const saida: Record<string, string> = {};
  const codigo: Record<string, number> = {};
  const saidaAoSair: Record<string, string> = {};
  const tamanhos: string[] = [];
  const ptys = new Ptys({
    tamanho: (id, c, r) => void tamanhos.push(`${id} ${c}x${r}`),
    dados: (id, d) => {
      saida[id] = (saida[id] ?? '') + d;
    },
    saiu: (id, c) => {
      codigo[id] = c;
      saidaAoSair[id] = saida[id] ?? '';
    },
  });
  const esperar = async (f: () => boolean, ms = 8000) => {
    for (const fim = Date.now() + ms; Date.now() < fim; await new Promise(r => setTimeout(r, 50))) if (f()) return;
    throw new Error('tempo esgotado; saida=' + JSON.stringify(saida));
  };
  const abrir = (id: string) => ptys.abrir(id, process.execPath, ['-e', FALSO], os.tmpdir(), 80, 24);
  const pronto = (id: string) => esperar(() => /pronto/.test(saida[id] ?? ''));
  return { ptys, saida, codigo, saidaAoSair, tamanhos, esperar, abrir, pronto };
}

test('avisa o tamanho ao abrir e ao mudar; painel oculto e sessao inexistente nao avisam', async () => {
  const s = sessao();
  s.abrir('a');
  s.ptys.redimensionar('a', 100, 30);
  s.ptys.redimensionar('a', 0, 0);
  s.ptys.redimensionar('outra', 90, 20);
  await s.ptys.fecharTodos();
  assert.deepEqual(s.tamanhos, ['a 80x24', 'a 100x30']);
});

test('abre, escreve, recebe eco e fecha', async () => {
  const s = sessao();
  assert.ok(s.abrir('a') > 0);
  await s.pronto('a');
  s.ptys.escrever('a', 'olá');
  await s.esperar(() => s.saida.a.includes('<olá>'));
  assert.deepEqual(s.ptys.vivos(), ['a']);
  s.ptys.fechar('a');
  assert.deepEqual(s.ptys.vivos(), []);
  await s.esperar(() => 'a' in s.codigo);
});

test('processo que sai sozinho: codigo de saida e saida pendente entregue antes do saiu', async () => {
  const s = sessao();
  s.abrir('b');
  await s.pronto('b');
  s.ptys.escrever('b', 'q');
  await s.esperar(() => 'b' in s.codigo);
  assert.equal(s.codigo.b, 3);
  assert.match(s.saidaAoSair.b, /tchau/);
  assert.deepEqual(s.ptys.vivos(), []);
  s.ptys.escrever('b', 'x'); // sessao morta: escrever, redimensionar e fechar nao lancam
  s.ptys.redimensionar('b', 10, 10);
  s.ptys.fechar('b');
});

test('saida sozinha nao deixa conhost do ConPTY vivo (patch do node-pty)', async () => {
  const conhosts = () =>
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} and Name='conhost.exe'").Count`,
      ],
      { encoding: 'utf8' },
    ).trim();
  const s = sessao();
  s.abrir('f');
  await s.pronto('f');
  assert.equal(conhosts(), '1');
  s.ptys.escrever('f', 'q');
  await s.esperar(() => 'f' in s.codigo);
  await s.esperar(() => conhosts() === '0', 5000); // sem o patch o conhost headless fica vivo e prende o Electron
});

test('redimensionar chega ao processo; 0x0 (painel oculto) e ignorado', async () => {
  const s = sessao();
  s.abrir('c');
  await s.pronto('c');
  s.ptys.redimensionar('c', 0, 0);
  s.ptys.redimensionar('c', 100, 30);
  await s.esperar(() => /tam=100x30/.test(s.saida.c));
  assert.doesNotMatch(s.saida.c, /tam=0x|tam=1x/);
  await s.ptys.fecharTodos();
});

test('id repetido e recusado; fecharTodos encerra todas', async () => {
  const s = sessao();
  s.abrir('d');
  s.abrir('e');
  assert.throws(() => s.abrir('d'), /ja aberta/);
  await s.pronto('d');
  await s.pronto('e');
  await s.ptys.fecharTodos(); // resolve so depois que as duas sessoes sairam
  assert.ok('d' in s.codigo && 'e' in s.codigo);
  assert.equal(typeof s.codigo.d, 'number'); // morta pelo kill o node-pty pode entregar undefined; o Ptys troca por -1
  assert.deepEqual(s.ptys.vivos(), []);
  await s.ptys.fecharTodos(); // sem sessoes: resolve na hora
});

test('envLimpo tira o papel de quem abriu o app e liga truecolor', () => {
  const e = envLimpo({
    PATH: 'x',
    CLAUDECODE: '1',
    CLAUDE_CODE_SESSION_ID: 's',
    COMPASSO_TASK: 't',
    AI_AGENT: 'a',
    HARNESS_HOME: 'h',
    ELECTRON_RUN_AS_NODE: '1',
    compasso_x: 'y',
  });
  assert.deepEqual(e, { PATH: 'x', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
});
