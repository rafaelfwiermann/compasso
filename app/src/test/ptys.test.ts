// Ciclo de vida do PTY com processo falso (node.exe), sem Electron e sem Claude Code. Roda com: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import cp, { execFileSync } from 'child_process';
import * as fs from 'fs';
import { once } from 'events';
import * as net from 'net';
import type { Socket } from 'net';
import * as pty from 'node-pty';
import * as os from 'os';
import * as path from 'path';
import type { Worker } from 'worker_threads';
import { COBRANCA, envLimpo, Ptys } from '../main/ptys';

// internos do node-pty, sem tipos publicados
interface Conout {
  _worker: Worker;
  onReady(f: () => void): void;
  connectSocket(s: Socket): void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ConoutConnection } = require('node-pty/lib/windowsConoutConnection') as {
  ConoutConnection: new (pipe: string, useConptyDll: boolean) => Conout;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { WindowsPtyAgent } = require('node-pty/lib/windowsPtyAgent') as { WindowsPtyAgent: { prototype: object } };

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

// Trechos 1 a 4 do patch do node-pty. Nenhum teste derruba processo: confere o que o trecho muda, com um terminal so.
const semTrecho = (n: number) =>
  `o trecho ${n} do patch do node-pty nao esta valendo: veja app/README.md, "Patch do node-pty"`;

// por dentro do node-pty, onde os trechos 3 e 4 moram; pegar antes de fechar, que tira a sessao do mapa
interface Agente {
  exitCode: number | undefined;
  outSocket: Socket;
  _getConsoleProcessList(): Promise<number[]>;
  _$onProcessExit(codigo: number): void;
}
const agenteDe = (ptys: Ptys, id: string) =>
  (ptys as unknown as { m: Map<string, { _agent: Agente }> }).m.get(id)!._agent;

const existe = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

// O conhost aqui e um pipe do teste. No uso real a despedida dele so as vezes cai no socket recem-fechado; para nao
// depender disso, a leitura fica parada (app ocupado) ate o worker ter uma escrita presa, e ai vem a limpeza.
test('trecho 1 do patch: a despedida do conhost chega inteira, sem EPIPE', async () => {
  const nome = `\\\\.\\pipe\\compasso-teste-${process.pid}-${Date.now()}`;
  let conhost!: Socket;
  const servidor = net.createServer(c => (conhost = c)).listen(nome);
  await once(servidor, 'listening');
  const conout = new ConoutConnection(nome, false);
  const erros: Error[] = [];
  conout._worker.on('error', e => erros.push(e));
  const workerSaiu = new Promise(r => conout._worker.on('exit', r));
  await new Promise<void>(r => conout.onReady(r));
  const saida = new net.Socket().setEncoding('utf8');
  const fechou = new Promise(r => saida.on('close', r));
  let recebido = '';
  saida.on('data', d => (recebido += d));
  conout.connectSocket(saida);
  await once(saida, 'connect');
  saida.pause();
  conhost.on('error', () => {}); // sem o trecho, o worker morre com a despedida no meio
  const pedacos = Array.from({ length: 256 }, (_, i) => `${i};`.padEnd(4096, 'x'));
  // 144 KB aceitos do conhost e o que cabe nos dois pipes (64 KB cada) mais os 16 KB que fazem o worker parar de ler:
  // esperar mais que isso poderia nao terminar nunca
  await new Promise<void>(presa => {
    const escrever = (i: number) => {
      if (i === 36) presa();
      if (i === pedacos.length) return void conhost.end();
      conhost.write(pedacos[i], () => escrever(i + 1));
    };
    escrever(0);
  });
  const agente = Object.create(WindowsPtyAgent.prototype);
  Object.assign(agente, { _outSocket: saida, _inSocket: { destroy() {} }, _conoutSocketWorker: conout });
  agente._cleanUpProcess();
  saida.resume();
  await Promise.all([fechou, workerSaiu]);
  servidor.close();
  assert.deepEqual(erros, [], semTrecho(1));
  assert.equal(recebido === pedacos.join(''), true, semTrecho(1));
});

test('processo que imprime muito e termina na hora entrega tudo antes do saiu', async () => {
  const s = sessao();
  const imprimir = "let b='';for(let i=1;i<=5000;i++)b+='linha '+i+';\\n';require('fs').writeSync(1,b)";
  s.ptys.abrir('g', process.execPath, ['-e', imprimir], os.tmpdir(), 80, 24);
  await s.esperar(() => 'g' in s.codigo);
  const linhas = [...s.saidaAoSair.g.matchAll(/linha (\d+);/g)].map(l => Number(l[1]));
  assert.deepEqual(
    linhas,
    Array.from({ length: 5000 }, (_, i) => i + 1),
  );
});

test('trecho 2 do patch: o conpty.node carregado e o do node-pty-nativo 1.2.0-beta.19', async () => {
  const s = sessao();
  s.abrir('t2'); // o node-pty so carrega o binario no primeiro spawn
  await s.pronto('t2');
  s.ptys.escrever('t2', 'q'); // um terminal terminando sozinho nao dispara a queda do binario antigo
  await s.esperar(() => 't2' in s.codigo);
  const carregados = Object.keys(require.cache).filter(f => path.basename(f) === 'conpty.node');
  assert.equal(carregados.length, 1, semTrecho(2));
  const pacote = path.resolve(carregados[0], '../../../package.json'); // de prebuilds/<arq>/ para a raiz
  const versao = JSON.parse(fs.readFileSync(pacote, 'utf8')).version;
  assert.deepEqual([path.basename(path.dirname(pacote)), versao], ['node-pty-nativo', '1.2.0-beta.19'], semTrecho(2));
});

test('trecho 3 do patch: passados os 5 s, processo que ja terminou nao e morto pelo PID', async t => {
  const s = sessao();
  const pid = s.abrir('t3');
  await s.pronto('t3');
  const agente = agenteDe(s.ptys, 't3');
  // o ajudante do node-pty que lista os processos do terminal nunca responde: vale o prazo de 5 s
  t.mock.method(cp, 'fork', () => ({ on() {}, kill() {} }));
  // nada e morto por PID aqui: o processo termina com o fechamento do pseudoconsole
  const mortos = t.mock.method(process, 'kill', () => true);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // com o processo vivo, o prazo devolve o PID: prova que o relogio falso chega ao prazo
  const lista = agente._getConsoleProcessList();
  t.mock.timers.tick(5000);
  assert.deepEqual(await lista, [pid]);
  s.ptys.fechar('t3');
  // setImmediate e Date continuam de verdade
  const fim = Date.now() + 8000;
  while (agente.exitCode === undefined && Date.now() < fim) await new Promise(r => setImmediate(r));
  assert.notEqual(agente.exitCode, undefined, 'o processo do terminal fechado nao terminou');
  t.mock.timers.tick(5000);
  await new Promise(r => setImmediate(r));
  const pedidos = mortos.mock.calls.map(c => c.arguments[0]);
  assert.deepEqual(pedidos, [], semTrecho(3));
  t.mock.timers.reset();
  await s.ptys.saida('t3');
});

test('trecho 4 do patch: o "saiu" do terminal fechado espera o processo terminar e traz o codigo real', async () => {
  const s = sessao();
  const pid = s.abrir('t4');
  await s.pronto('t4');
  const agente = agenteDe(s.ptys, 't4');
  // segura o aviso de fim do processo ate o pipe fechar: a ordem que sem o teste so acontece as vezes
  const avisar = agente._$onProcessExit.bind(agente);
  let real: number | undefined;
  agente._$onProcessExit = c => void (real = c);
  let pipeFechado = false;
  agente.outSocket.once('close', () => (pipeFechado = true));
  s.ptys.fechar('t4');
  await s.esperar(() => real !== undefined && pipeFechado);
  const saiuAntes = 't4' in s.codigo;
  avisar(real!);
  await s.esperar(() => 't4' in s.codigo);
  assert.equal(saiuAntes, false, semTrecho(4));
  assert.equal(s.codigo.t4, real, semTrecho(4));
  assert.equal(existe(pid), false);
});

// Ptys usa sempre o padrao do node-pty; o winpty (Windows abaixo da build 18309) so da para forcar por fora.
test('trecho 4 do patch: no winpty o "saiu" tambem chega, com o codigo real', async () => {
  const p = pty.spawn(process.execPath, ['-e', 'process.exit(3)'], { useConpty: false, env: envLimpo() });
  let codigo: number | undefined;
  p.onExit(e => (codigo = e.exitCode));
  for (const fim = Date.now() + 8000; codigo === undefined && Date.now() < fim;)
    await new Promise(r => setTimeout(r, 50));
  // no winpty o kill() solta o agente, mas nao o worker do conout nem o pipe de entrada: o teste nao terminaria
  const { _agent } = p as unknown as { _agent: { inSocket: Socket; _conoutSocketWorker: { dispose(): void } } };
  p.kill();
  _agent.inSocket.destroy();
  _agent._conoutSocketWorker.dispose();
  assert.equal(codigo, 3, semTrecho(4));
});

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
  const pid = s.abrir('b');
  await s.pronto('b');
  s.ptys.escrever('b', 'q');
  await s.esperar(() => 'b' in s.codigo);
  assert.equal(s.codigo.b, 3);
  assert.equal(existe(pid), false);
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

test('redimensionar no mesmo tamanho não mexe no terminal: o ConPTY repintaria a tela', async () => {
  const s = sessao();
  s.abrir('m');
  await s.pronto('m');
  await new Promise(r => setTimeout(r, 500)); // o que sobra da abertura
  s.saida.m = '';
  s.ptys.redimensionar('m', 80, 24);
  s.ptys.escrever('m', 'x');
  await s.esperar(() => /<x>/.test(s.saida.m));
  assert.doesNotMatch(s.saida.m, /pronto/); // a repintura traria a tela de novo
  assert.deepEqual(s.tamanhos, ['m 80x24']);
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
  assert.equal(typeof s.codigo.d, 'number'); // morta pelo kill, chega o codigo real (trecho 4 do patch)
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

test('envLimpo tira o que cobraria por uso e deixa o proxy e o modelo; o terminal fica com tudo', () => {
  const cobram = [
    ...['ANTHROPIC_API_KEY', 'Anthropic_Auth_Token', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_FOUNDRY_API_KEY'],
    ...['ANTHROPIC_BEDROCK_BASE_URL', 'ANTHROPIC_PROFILE', 'ANTHROPIC_IDENTITY_TOKEN_FILE', 'AWS_BEARER_TOKEN_BEDROCK'],
    ...['ANTHROPIC_CONFIG_DIR', 'ANTHROPIC_CUSTOM_HEADERS'],
    ...['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'OPENAI_FEDERATION_RULE_ID'],
    ...['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GEMINI_BASE_URL', 'GOOGLE_GENAI_USE_VERTEXAI', 'AGY_ADC_AUTH'],
  ];
  const ficam = [
    ...['HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'ANTHROPIC_MODEL', 'CODEX_HOME', 'GITHUB_TOKEN'],
    ...['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'AWS_PROFILE', 'MINHA_OPENAI_API_KEY'],
  ];
  const base = Object.fromEntries([...cobram, ...ficam].map(k => [k, 'inventada']));
  assert.deepEqual(Object.keys(envLimpo(base)), [...ficam, 'TERM', 'COLORTERM']);
  assert.deepEqual(Object.keys(envLimpo(base, true)), [...cobram, ...ficam, 'TERM', 'COLORTERM']);
});

test('a expressão do que cobra é a mesma no app e no servidor', () => {
  const go = fs.readFileSync(path.join(__dirname, '../../../nucleo/cobranca.go'), 'utf8');
  assert.equal(/const semCobranca = `([^`]+)`/.exec(go)?.[1], COBRANCA.source);
});
