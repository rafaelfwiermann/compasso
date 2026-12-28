// As contas a mais do Claude e do Codex, do lado principal: a pasta e o ambiente de cada uma, o login lido e comparado sem sair
// daqui, tirar com o logout, e o terminal avulso na conta do projeto. Com programas de mentira e pastas temporárias.
import { test, type TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Config } from '../comum/config';
import { type AbertoNaConta, levadoDoServidor, mudancaContas } from '../comum/contas';
import type { PedidoIaClaude, RespostaIaClaude } from '../comum/ia-claude';
import { validar } from '../comum/ipc';
import { Avulsos, type ModoAvulso, soPadrao } from '../main/avulsos';
import { ConfigServidor } from '../main/config';
import {
  type AvulsoNaConta,
  type ContaAberta,
  contaDoServidor,
  envDaConta,
  haOutraConta,
  pastaDasContas,
} from '../main/contas';
import { idPainel } from '../main/estado';
import { Falhas } from '../main/falhas';
import { donoDoLogin } from '../main/ia-claude';
import { paginaIas } from '../main/ias';
import { ErroHttp } from '../main/pedido';
import { nodeFalso } from './node-falso';

const EMAIL = 'pessoa@example.com';
const pasta = (t: TestContext) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso é '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
};
const CONFIG: Config = {
  bypass_orquestrador: true,
  contas: {
    claude: [
      { id: 'claude-2-7f3a', nome: 'Pessoal' },
      { id: 'claude-3-7f3a', nome: 'Velha', tirada: true },
      { id: 'claude-4-7f3a', nome: 'Extra' },
    ],
    codex: [{ id: 'codex-2-7f3a', nome: 'Estudos' }],
  },
  contas_do_programa: { claude: 'Empresa', codex: 'Trabalho' },
  varias_contas: {},
};

test('a pasta da conta: uma regra só, e o env do servidor só passa se for exatamente ela', () => {
  const contas = pastaDasContas('C:\\Users\\zé da silva\\.compasso\\dev\\servidor-1.chave');
  assert.equal(contas, 'C:\\Users\\zé da silva\\.compasso\\dev\\contas');
  assert.deepEqual(envDaConta('claude', 'claude', contas), {}); // a do programa nunca leva a variável
  const certo = `${contas}\\claude-2-7f3a`;
  assert.deepEqual(envDaConta('claude', 'claude-2-7f3a', contas), { CLAUDE_CONFIG_DIR: certo });
  for (const conta of [
    'codex-2-7f3a',
    'claude-2',
    'claude-2-7F3A',
    'claude-2-7f3',
    'claude-1-7f3a',
    'claude-02-7f3a',
    'claude-2-7f3a\\..',
    '..',
    '',
  ])
    assert.throws(() => envDaConta('claude', conta, contas), /pasta desta conta/, conta);
  assert.throws(() => envDaConta('claude', 'claude-2-7f3a', ''));

  for (const nada of [undefined, null, []])
    assert.deepEqual(contaDoServidor('claude', nada, contas), { id: 'claude', env: {} });
  const bom = { id: 'claude-2-7f3a', env: { CLAUDE_CONFIG_DIR: certo } };
  assert.deepEqual(
    contaDoServidor(
      'claude',
      [`CLAUDE_CONFIG_DIR=${certo.toUpperCase().replace('CLAUDE-2-7F3A', 'claude-2-7f3a')}`],
      contas,
    ),
    bom,
  );
  assert.deepEqual(contaDoServidor('codex', [`CODEX_HOME=${contas}\\codex-2-7f3a`], contas).env, {
    CODEX_HOME: `${contas}\\codex-2-7f3a`,
  });
  for (const ruim of [
    [`CLAUDE_CONFIG_DIR=${certo}`, 'NODE_OPTIONS=--require C:\\x.js'], // variável a mais
    [`CLAUDE_CONFIG_DIR=${certo}`, `CLAUDE_CONFIG_DIR=${certo}`],
    ['PATH=C:\\x'],
    ['ANTHROPIC_BASE_URL=http://x/claude-2-7f3a'],
    [`CODEX_HOME=${certo}`], // a variável da outra IA
    [`CLAUDE_CONFIG_DIR=${contas}\\codex-2-7f3a`],
    ['CLAUDE_CONFIG_DIR=C:\\outra\\claude-2-7f3a'], // fora da pasta das contas
    [`CLAUDE_CONFIG_DIR=${contas}\\..\\claude-2-7f3a`],
    [`CLAUDE_CONFIG_DIR=${contas}\\x\\claude-2-7f3a`],
    [`CLAUDE_CONFIG_DIR=${contas}`],
    ['CLAUDE_CONFIG_DIR='],
    `CLAUDE_CONFIG_DIR=${certo}`,
    [7],
    { CLAUDE_CONFIG_DIR: certo },
  ])
    assert.throws(() => contaDoServidor('claude', ruim, contas), /Não abri/, JSON.stringify(ruim));
  assert.throws(() => contaDoServidor('antigravity', [`CLAUDE_CONFIG_DIR=${certo}`], contas), /Não abri/);
});

test('o pedido da tela: só o que o cadastro aceita, sem repetir o que veio no erro', () => {
  const pasta = 'C:\\Projetos\\loja é';
  for (const bom of [
    { fazer: 'adicionar', nome: 'Pessoal' },
    { fazer: 'renomear', conta: 'claude', nome: 'Empresa' },
    { fazer: 'tirar', conta: 'claude-2-7f3a' },
    { fazer: 'tetos', conta: 'claude-2-7f3a', teto_5h_pct: 0, teto_semana_pct: 100 },
    { fazer: 'projeto', projeto: pasta, conta: '' },
    { fazer: 'ligar', ligado: false },
    { fazer: 'adicionar', nome: 'Pessoal', levar: true },
    { fazer: 'levar', conta: 'claude-2-7f3a', gravar: false, trocar: ['CLAUDE.md'] },
  ])
    assert.deepEqual(mudancaContas('claude', { ...bom, sobra: 1 }), bom);
  for (const ruim of [
    null,
    { fazer: 'apagar', conta: 'claude-2-7f3a' },
    { fazer: 'adicionar', nome: 7 },
    { fazer: 'tirar', conta: 'codex-2-7f3a' },
    { fazer: 'tirar', conta: 'claude-2-7f3a/..' },
    { fazer: 'tetos', conta: 'claude-2-7f3a', teto_5h_pct: 49, teto_semana_pct: 0 },
    { fazer: 'projeto', projeto: 'loja', conta: '' },
    { fazer: 'ligar', ligado: 'sim' },
    { fazer: 'renomear', conta: EMAIL, nome: 'x' },
    { fazer: 'levar', conta: 'claude-2-7f3a', gravar: 'sim', trocar: [] },
    { fazer: 'levar', conta: 'claude-2-7f3a', gravar: true },
    { fazer: 'levar', conta: 'claude-2-7f3a', gravar: true, trocar: [7] },
    { fazer: 'levar', conta: 'codex-2-7f3a', gravar: true, trocar: [] },
  ])
    assert.throws(
      () => mudancaContas('claude', ruim),
      (e: Error) => !e.message.includes(EMAIL),
      JSON.stringify(ruim),
    );
  assert.deepEqual(mudancaContas('claude', { fazer: 'adicionar', nome: 'x', levar: 'sim' }), {
    fazer: 'adicionar',
    nome: 'x',
  });
  const pedido = (p: object) => validar('ia-claude', [1, p])[1];
  assert.deepEqual(pedido({ tipo: 'entrar', conta: 'claude-2-7f3a' }), { tipo: 'entrar', conta: 'claude-2-7f3a' });
  for (const p of [
    { tipo: 'entrar', conta: 'codex-2-7f3a' },
    { tipo: 'atualizar', conta: 'claude-2-7f3a' },
    { ia: 'antigravity', tipo: 'entrar', conta: 'claude-2-7f3a' },
    { ia: 'antigravity', tipo: 'contas', mudanca: { fazer: 'ligar', ligado: true } },
  ])
    assert.throws(() => pedido(p), Error, JSON.stringify(p));
});

/**
 * claude.exe e codex.exe de mentira. O login é o arquivo "login.json" da pasta da conta; "preso", ao lado dele, faz o logout não
 * sair. Cada um que roda anota o que recebeu em rodou.txt.
 */
const ROTEIRO = `
const fs = require('fs'), path = require('path');
const eh = nome => path.basename(process.execPath).startsWith(nome);
const casa = process.env.USERPROFILE;
const pasta = eh('claude') ? process.env.CLAUDE_CONFIG_DIR || path.join(casa, '.claude') : process.env.CODEX_HOME || path.join(casa, '.codex');
const [, um = '', ...resto] = process.argv; // o node troca o primeiro por um caminho
const args = [path.basename(um), ...resto].join(' '), arq = path.join(pasta, 'login.json');
fs.appendFileSync(path.join(casa, 'rodou.txt'), [path.basename(process.execPath, '.exe'), args.split(' --')[0], path.basename(pasta)].join('|') + '\\n');
const login = fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8')) : null;
if (/logout$/.test(args)) { if (login && !fs.existsSync(path.join(pasta, 'preso'))) fs.rmSync(arq); process.exit(0); }
if (args.startsWith('auth status')) { console.log(JSON.stringify(login ? { loggedIn: true, authMethod: 'claude.ai', ...login } : { loggedIn: false })); process.exit(login ? 0 : 1); }
if (args.startsWith('login status')) { console.error(login ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(login ? 0 : 1); }
if (args.startsWith('app-server')) for (const b = Buffer.alloc(9999); ; ) { // sem esperar por evento: depois daqui o node abriria o "app-server"
  const n = fs.readSync(0, b);
  if (!n) process.exit(0);
  for (const m of b.toString('utf8', 0, n).trim().split('\\n').map(l => JSON.parse(l))) {
    if (m.id === 0) fs.writeSync(1, '{"method":"aviso"}\\n{"id":0,"result":{}}\\n');
    if (m.id === 1) fs.writeSync(1, JSON.stringify({ id: 1, result: { account: { type: 'chatgpt', ...login } } }) + '\\n');
  }
}
process.exit(9);
`;
const WS = '3f2b9c1e-7a44-4d0b-9a51-2c6e8f1b0d23';
function cena(t: TestContext) {
  const dir = pasta(t);
  for (const exe of ['claude.exe', 'codex.exe']) nodeFalso(path.join(dir, exe));
  fs.writeFileSync(path.join(dir, 'roteiro.cjs'), ROTEIRO);
  const env = {
    ...{ PATH: dir, USERPROFILE: dir, SystemRoot: process.env.SystemRoot },
    NODE_OPTIONS: `--require "${path.join(dir, 'roteiro.cjs').replaceAll('\\', '/')}"`,
  };
  const dasContas = path.join(dir, 'contas');
  const onde = (conta: string) => (/-\d/.test(conta) ? path.join(dasContas, conta) : path.join(dir, `.${conta}`));
  const entrar = (conta: string, login: object | null) => {
    fs.mkdirSync(onde(conta), { recursive: true });
    if (login) fs.writeFileSync(path.join(onde(conta), 'login.json'), JSON.stringify(login));
  };
  const pedidos: string[] = [];
  const prazos = new Map<string, number>();
  const terminais: (ContaAberta | undefined)[] = [];
  let abertos: AvulsoNaConta[] = [];
  const fechados: string[] = [];
  let recusa: Error | undefined;
  let soNa = '';
  let resposta: unknown = CONFIG;
  let ultima: RespostaIaClaude | null | undefined;
  const atender = paginaIas({
    servidor: {
      pedir: async <T>(rota: string, corpo?: object, prazoMs = 0) => {
        prazos.set(rota, prazoMs);
        pedidos.push(`${rota} ${JSON.stringify(corpo)}`);
        if (recusa && rota.startsWith(soNa)) throw recusa;
        return resposta as T;
      },
      lerConfig: async () => void pedidos.push('config'),
    },
    comando: async (_ia, _qual, conta) => void terminais.push(conta),
    abrirPasta: async p => (pedidos.push(p), ''),
    buscar: async () => '',
    responder: (_n, r) => (ultima = r),
    contas: () => ({ config: CONFIG, dasContas }),
    abertosNaConta: () => abertos,
    env,
  });
  const rodou = () =>
    (fs.existsSync(path.join(dir, 'rodou.txt')) ? fs.readFileSync(path.join(dir, 'rodou.txt'), 'utf8') : '')
      .split('\n')
      .filter(Boolean)
      .sort();
  return {
    ...{ dir, env, dasContas, onde, entrar, pedidos, prazos, terminais, rodou, fechados },
    comAbertos: (l: string[]) =>
      (abertos = l.map((nome, i) => ({ ws: WS, id: `v${i + 1}`, nome, fechar: async () => void fechados.push(nome) }))),
    recusar: (e?: Error, rota = '') => ([recusa, soNa] = [e, rota]),
    devolver: (r: unknown) => (resposta = r),
    mandar: async (p: PedidoIaClaude) => {
      await atender(...validar('ia-claude', [1, p]));
      return ultima;
    },
  };
}

test('Claude: lê todas as contas, acusa a repetida, e nem o e-mail nem a organização saem', async t => {
  const c = cena(t);
  const empresa = { email: EMAIL, orgId: 'org-secreta', subscriptionType: 'max' };
  c.entrar('claude', empresa);
  c.entrar('claude-2-7f3a', { ...empresa, email: EMAIL.toUpperCase() }); // entrou com o mesmo login
  const r = await c.mandar({ tipo: 'conta' });
  assert.ok(r && 'ok' in r && r.pedido === 'conta');
  const conta = (id: string, mais: object) => ({ conta: id, pasta: path.join(c.dasContas, id), plano: '', ...mais });
  assert.deepEqual(r.ok, {
    ...{ situacao: 'assinatura', plano: 'max', pasta: path.join(c.dir, '.claude'), mesmo: ['claude-2-7f3a'] },
    outras: [
      conta('claude-2-7f3a', { situacao: 'assinatura', plano: 'max', repetida: true, mesmo: ['claude'] }),
      conta('claude-4-7f3a', { situacao: 'fora', repetida: false }), // a pasta não existe
    ],
  });
  assert.ok(!/example|secreta/i.test(JSON.stringify(r)));
  assert.ok(!fs.existsSync(path.join(c.dasContas, 'claude-4-7f3a')), 'conferir não cria a pasta que sumiu');
  assert.deepEqual(c.rodou(), ['claude|auth status|.claude', 'claude|auth status|claude-2-7f3a']);
  // o levar só é perguntado, pela conta do programa; a repetida não é lida
  assert.deepEqual(c.pedidos, ['/api/contas/levar {"conta":"claude"}', '/api/uso/ler?conta=claude {}']);

  c.entrar('claude-2-7f3a', { ...empresa, orgId: 'outra' }); // a mesma pessoa em duas organizações são duas contas
  const outra = await c.mandar({ tipo: 'conta' });
  assert.ok(outra && 'ok' in outra && outra.pedido === 'conta' && outra.ok.outras![0].repetida === false);
  assert.ok(c.pedidos.includes('/api/uso/ler?conta=claude-2-7f3a {}'));
  // sem a organização não dá para saber: na dúvida, não acusa
  c.entrar('claude', { email: EMAIL });
  c.entrar('claude-2-7f3a', { email: EMAIL });
  const duvida = await c.mandar({ tipo: 'conta' });
  assert.ok(duvida && 'ok' in duvida && duvida.pedido === 'conta' && duvida.ok.outras![0].repetida === false);
  for (const sem of [
    '',
    '{}',
    'null',
    '{"loggedIn":true}',
    '{"loggedIn":true,"orgId":"o"}',
    '{"loggedIn":false,"email":"a@b"}',
  ])
    assert.equal(donoDoLogin(sem), '', sem);
});

test('Codex: o plano e o dono vêm do app-server da conta; plano diferente, ou de empresa, não é repetida', async t => {
  const c = cena(t);
  c.entrar('codex', { email: EMAIL, planType: 'plus' });
  c.entrar('codex-2-7f3a', { email: EMAIL, planType: 'plus' });
  const ler = async () => {
    const r = await c.mandar({ ia: 'codex', tipo: 'conta' });
    assert.ok(r && 'ok' in r && r.pedido === 'conta' && !JSON.stringify(r).includes(EMAIL));
    return [r.ok.plano, r.ok.outras!.map(x => [x.situacao, x.plano, x.repetida])];
  };
  assert.deepEqual(await ler(), ['plus', [['assinatura', 'plus', true]]]);
  c.entrar('codex-2-7f3a', { email: EMAIL, planType: 'business' });
  assert.deepEqual(await ler(), ['plus', [['assinatura', 'business', false]]]);
  c.entrar('codex', { email: EMAIL, planType: 'business' }); // podem ser duas empresas, e o Codex não diz
  assert.deepEqual(await ler(), ['business', [['assinatura', 'business', false]]]);
});

test('entrar, pasta e diagnóstico na conta pedida; sem a pasta dela, nada roda', async t => {
  const c = cena(t);
  c.entrar('claude-2-7f3a', null);
  const conta = 'claude-2-7f3a';
  const env = { CLAUDE_CONFIG_DIR: path.join(c.dasContas, conta) };
  assert.deepEqual(await c.mandar({ tipo: 'entrar', conta }), { pedido: 'entrar', ok: true });
  await c.mandar({ tipo: 'entrar', conta: 'claude' });
  await c.mandar({ tipo: 'entrar' });
  assert.deepEqual(c.terminais, [
    { id: conta, nome: 'Pessoal', env },
    { id: 'claude', nome: 'Empresa', env: {} },
    undefined,
  ]);
  await c.mandar({ tipo: 'pasta', conta });
  assert.deepEqual(c.pedidos, [env.CLAUDE_CONFIG_DIR]);
  await c.mandar({ tipo: 'diagnostico', conta });
  assert.deepEqual(c.rodou(), ['claude|doctor|claude-2-7f3a']);
  for (const tipo of ['entrar', 'pasta', 'diagnostico'] as const) {
    const r = await c.mandar({ tipo, conta: 'claude-4-7f3a' });
    assert.ok(r && 'erro' in r && /pasta desta conta sumiu/.test(r.erro), tipo);
  }
  assert.equal(c.terminais.length, 3);
});

test('tirar: com terminal aberto não tira; tirada, sai do login; o logout que não pegou aparece; e nada disso vai ao log', async t => {
  const c = cena(t);
  const log: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => void log.push(a.join(' ')));
  const login = { email: EMAIL, orgId: 'o' };
  c.entrar('claude-2-7f3a', login);
  const tirar = () => c.mandar({ tipo: 'contas', mudanca: { fazer: 'tirar', conta: 'claude-2-7f3a' } });
  const arq = path.join(c.onde('claude-2-7f3a'), 'login.json');

  c.comAbertos(['Claude 1 · Pessoal (loja)']);
  const aberto = await tirar();
  assert.ok(aberto && 'erro' in aberto && /Feche antes: Claude 1 · Pessoal \(loja\)/.test(aberto.erro));
  c.comAbertos([]);
  c.recusar(new ErroHttp(409, 'ainda há terminal aberto'));
  const recusada = await tirar();
  assert.ok(recusada && 'erro' in recusada && /ainda há terminal/.test(recusada.erro));
  assert.deepEqual([c.rodou(), fs.existsSync(arq)], [[], true]); // o login só sai depois de o servidor aceitar
  c.recusar();

  fs.writeFileSync(path.join(c.onde('claude-2-7f3a'), 'preso'), '');
  const preso = await tirar();
  assert.ok(preso && 'ok' in preso && preso.pedido === 'contas' && /não confirmou que saiu/.test(preso.ok.aviso));
  fs.rmSync(path.join(c.onde('claude-2-7f3a'), 'preso'));
  assert.deepEqual(await tirar(), { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } });
  assert.ok(!fs.existsSync(arq) && fs.existsSync(c.onde('claude-2-7f3a')), 'saiu do login, e a pasta fica');
  assert.ok(c.rodou().includes('claude|auth logout|claude-2-7f3a'));
  assert.ok(!c.rodou().some(l => l.endsWith('|.claude')), 'a conta do programa não é tocada');
  assert.ok(c.prazos.get('/api/contas/tirar')! >= 20000, 'o servidor espera 5 s por projeto que não responde');
  assert.deepEqual(c.pedidos.slice(-2), ['/api/contas/tirar {"conta":"claude-2-7f3a"}', 'config']);
  assert.ok(!/pessoal|example/i.test(log.join('\n')), log.join('\n'));
});

test('tirar com avulso e agente abertos: uma lista só; fecha o que o dono viu, e só depois de o servidor aceitar', async t => {
  const c = cena(t);
  const conta = 'claude-2-7f3a';
  c.entrar(conta, { email: EMAIL, orgId: 'o' });
  const tirar = async (fechar?: AbertoNaConta[]) => {
    const r = await c.mandar({ tipo: 'contas', mudanca: { fazer: 'tirar', conta, ...(fechar && { fechar }) } });
    assert.ok(r);
    return 'erro' in r ? { erro: r.erro, abertos: r.abertos ?? [] } : { erro: '', abertos: [] };
  };
  c.comAbertos(['Claude 1 · Pessoal (loja)']);
  const agentes = [
    { ws: WS, agente: 3, nome: 'O1 da M1 (loja)' },
    { ws: WS, agente: 4, nome: 'A1 da M1 (loja)', sem_entrega: true },
  ];
  c.devolver({ ...CONFIG, abertos: agentes });
  const visto = await tirar();
  assert.equal(
    visto.erro,
    'Ainda há terminal aberto nesta conta. Feche antes: O1 da M1 (loja), A1 da M1 (loja), Claude 1 · Pessoal (loja).',
  );
  assert.deepEqual(
    visto.abertos.map(a => [a.id, a.agente, a.semEntrega]),
    [
      [idPainel(WS, 3), 3, undefined],
      [idPainel(WS, 4), 4, true],
      ['v1', undefined, undefined],
    ],
  );
  const pediu = () => c.pedidos.filter(p => p.startsWith('/api/contas/tirar'));
  assert.deepEqual([pediu(), c.fechados, c.rodou()], [[], [], []]);
  // surgiu um agente que o dono não viu: o servidor recusa, e nada fecha
  const novo = { abertos: [{ ws: WS, agente: 5, nome: 'A2 da M1 (loja)' }] };
  c.recusar(new ErroHttp(409, 'x', novo), '/api/contas/tirar');
  assert.deepEqual(
    (await tirar(visto.abertos)).abertos.map(a => a.nome),
    ['A2 da M1 (loja)', 'Claude 1 · Pessoal (loja)'],
  );
  assert.deepEqual([c.fechados, c.rodou()], [[], []]);
  c.recusar();
  c.pedidos.length = 0;
  assert.equal((await tirar(visto.abertos)).erro, '');
  const fechar = [3, 4].map(agente => ({ ws: WS, agente }));
  assert.deepEqual(pediu(), [`/api/contas/tirar ${JSON.stringify({ conta, fechar })}`]);
  assert.deepEqual(c.fechados, ['Claude 1 · Pessoal (loja)']);
  assert.ok(c.rodou().includes(`claude|auth logout|${conta}`));
  // o servidor de antes não lista: ficam os avulsos, e dá para fechar tudo do mesmo jeito
  c.comAbertos(['Claude 2 · Pessoal (loja)']);
  c.recusar(new ErroHttp(404, '404 page not found'), '/api/contas/abertos');
  assert.deepEqual(
    (await tirar()).abertos.map(a => a.nome),
    ['Claude 2 · Pessoal (loja)'],
  );
});

test('tirar que passa do prazo: lê o cadastro de novo, e só se a conta saiu faz o logout', async t => {
  const c = cena(t);
  c.entrar('claude-2-7f3a', { email: EMAIL, orgId: 'o' });
  const arq = path.join(c.onde('claude-2-7f3a'), 'login.json');
  const tirar = () => c.mandar({ tipo: 'contas', mudanca: { fazer: 'tirar', conta: 'claude-2-7f3a' } });
  c.recusar(Object.assign(new Error('prazo'), { name: 'TimeoutError' }), '/api/contas/tirar');

  const ainda = await tirar(); // o cadastro lido de novo ainda tem a conta
  assert.ok(ainda && 'erro' in ainda && /Pessoal ainda está na lista.*tire de novo/.test(ainda.erro), 'ainda');
  assert.deepEqual([c.rodou(), fs.existsSync(arq)], [[], true]);
  assert.deepEqual(c.pedidos.slice(-2), ['/api/config undefined', 'config']);

  const [primeira, ...resto] = CONFIG.contas!.claude!;
  c.devolver({ ...CONFIG, contas: { claude: [{ ...primeira, tirada: true }, ...resto] } });
  assert.deepEqual(await tirar(), { pedido: 'contas', ok: { conta: 'claude-2-7f3a', aviso: '' } });
  assert.ok(!fs.existsSync(arq), 'saiu do login');

  c.recusar(Object.assign(new Error('prazo'), { name: 'TimeoutError' })); // nem o cadastro se lê
  const mudo = await tirar();
  assert.ok(mudo && 'erro' in mudo && /não respondeu/.test(mudo.erro));
});

test('adicionar devolve o id que nasceu; servidor sem contas responde null', async t => {
  const c = cena(t);
  assert.deepEqual(await c.mandar({ ia: 'codex', tipo: 'contas', mudanca: { fazer: 'adicionar', nome: 'Estudos' } }), {
    pedido: 'contas',
    ok: { conta: 'codex-2-7f3a', aviso: '' },
  });
  await c.mandar({ ia: 'codex', tipo: 'contas', mudanca: { fazer: 'ligar', ligado: false } });
  assert.deepEqual(c.pedidos, [
    '/api/contas/adicionar {"ia":"codex","nome":"Estudos"}',
    'config',
    '/api/contas/ligar {"ia":"codex","ligado":false}',
    'config',
  ]);
  c.recusar(new ErroHttp(404, '404 page not found'));
  assert.equal(await c.mandar({ tipo: 'contas', mudanca: { fazer: 'ligar', ligado: true } }), null);
});

test('levar: só o servidor que tem a rota diz que sabe; a resposta chega só com o que tem a forma certa', async t => {
  const c = cena(t);
  t.mock.method(console, 'error', () => {});
  const leva = async () => {
    const r = await c.mandar({ tipo: 'conta' });
    assert.ok(r && 'ok' in r && r.pedido === 'conta');
    return r.ok.leva;
  };
  c.recusar(new ErroHttp(400, 'conta: é da conta do programa que as coisas vão'));
  assert.equal(await leva(), true);
  c.recusar(new ErroHttp(404, '404 page not found'));
  assert.equal(await leva(), undefined);
  c.recusar();

  const item = { nome: 'CLAUDE.md', tipo: 'arquivo', estado: 'levado' };
  const limpo = { ...item, motivo: '', leva: [], fora: [] };
  const conta = 'claude-2-7f3a';
  const levar = () => c.mandar({ tipo: 'contas', mudanca: { fazer: 'levar', conta, gravar: true, trocar: ['x'] } });
  c.devolver({ conta, itens: [item, { nome: 'x', estado: 'outro' }, null, 7] });
  c.pedidos.length = 0;
  const feito = { pedido: 'contas', ok: { conta, aviso: '', levado: { erro: '', itens: [limpo] } } };
  assert.deepEqual(await levar(), feito);
  assert.equal(c.pedidos[0], `/api/contas/levar {"conta":"${conta}","fazer":true,"trocar":["x"]}`);
  c.devolver('<html>');
  const estranha = await levar();
  assert.ok(estranha && 'erro' in estranha && /Não entendi a resposta/.test(estranha.erro));

  const nova = { ...CONFIG, levado: { conta, itens: [], erro: 'o disco está cheio' } };
  c.devolver(nova);
  const adicionar = () => c.mandar({ tipo: 'contas', mudanca: { fazer: 'adicionar', nome: 'Casa', levar: true } });
  const r = await adicionar();
  assert.ok(r && 'ok' in r && r.pedido === 'contas');
  assert.deepEqual(r.ok.levado, { itens: [], erro: 'o disco está cheio' });
  c.devolver(CONFIG); // servidor que não conhece o campo
  assert.deepEqual(await adicionar(), { pedido: 'contas', ok: { conta: 'claude-4-7f3a', aviso: '' } });
  for (const ruim of [null, 7, {}, { itens: 'x' }]) assert.equal(levadoDoServidor(ruim), undefined);
});

test('como abrir: a conta do projeto; ambiente estragado, recusa ou servidor mudo não abrem na conta do programa', async t => {
  t.mock.method(console, 'error', () => {});
  let resposta: unknown;
  const s = new ConfigServidor({
    pedir: async <T>() => {
      if (resposta instanceof Error) throw resposta;
      return resposta as T;
    },
    projeto: () => 'C:\\p',
    chegou: () => {},
    erro: () => {},
  });
  const dasContas = 'C:\\x\\contas';
  const abrir = (tipo: 'claude' | 'codex', config: Config | null = CONFIG) =>
    s.modoAvulso({ tipo, modelo: '', effort: '' }, true, { config, dasContas });
  const claude = { modelo: '', effort: '', permissao: '', arquivo_manda: false, settings: {} };
  const env = (id: string) => [`CLAUDE_CONFIG_DIR=${dasContas}\\${id}`];
  resposta = { ...claude, env: env('claude-2-7f3a') };
  assert.deepEqual((await abrir('claude')).conta, {
    ...{ id: 'claude-2-7f3a', nome: 'Pessoal' },
    env: { CLAUDE_CONFIG_DIR: `${dasContas}\\claude-2-7f3a` },
  });
  resposta = claude;
  assert.deepEqual((await abrir('claude')).conta, { id: 'claude', nome: 'Empresa', env: {} });
  assert.equal((await abrir('claude', { bypass_orquestrador: true })).conta, undefined); // uma conta só: como antes
  for (const ruim of [[...env('claude-2-7f3a'), 'PATH=C:\\x'], ['CLAUDE_CONFIG_DIR=C:\\outra\\claude-2-7f3a'], 'x']) {
    resposta = { ...claude, args: [], env: ruim };
    await assert.rejects(abrir('claude'), /Não abri/);
    await assert.rejects(abrir('claude', null), /Não abri/); // nem sem saber das contas
    await assert.rejects(abrir('codex'), /Não abri/);
  }
  resposta = new ErroHttp(409, 'A conta Pessoal está sem login.');
  await assert.rejects(abrir('claude'), /sem login/);
  resposta = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
  await assert.rejects(abrir('claude'), /servidor do compasso não respondeu/);
  assert.deepEqual(await abrir('claude', null), soPadrao({ modelo: '', effort: '' }));
});

test('sem a configuração lida, é a pasta das contas que diz se o Claude pode abrir sem a resposta do servidor', async t => {
  t.mock.method(console, 'error', () => {});
  const dir = pasta(t);
  const dasContas = path.join(dir, 'contas');
  const prazos: number[] = [];
  const s = new ConfigServidor({
    pedir: async (_rota: string, _corpo?: object, prazoMs = 0) => {
      prazos.push(prazoMs);
      throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
    },
    ...{ projeto: () => dir, chegou: () => {}, erro: () => {} },
  });
  const abrir = () => s.modoAvulso({ tipo: 'claude', modelo: '', effort: '' }, true, { config: null, dasContas });
  const padrao = soPadrao({ modelo: '', effort: '' });
  assert.deepEqual([haOutraConta(''), haOutraConta(dasContas)], [false, false]);
  assert.deepEqual(await abrir(), padrao); // uma conta só: como sempre foi
  fs.mkdirSync(path.join(dasContas, 'outra coisa'), { recursive: true });
  assert.deepEqual(await abrir(), padrao);
  fs.mkdirSync(path.join(dasContas, 'claude-2-7f3a'));
  await assert.rejects(abrir(), /servidor do compasso não respondeu/);
  assert.ok(prazos[2] > 20000 && prazos[0] === 5000, `${prazos}`); // o servidor pode estar conferindo o login
  const arquivo = path.join(dir, 'arquivo');
  fs.writeFileSync(arquivo, '');
  assert.ok(haOutraConta(arquivo), 'a pasta que não se lê conta como se houvesse');
});

test('avulso: abre com a pasta, o certificado e a conversa da conta, e recomeça nela mesmo se o projeto mudou', async t => {
  const dir = pasta(t);
  fs.writeFileSync(path.join(dir, 'claude.exe'), '');
  const daConta = path.join(dir, 'contas', 'claude-2-7f3a');
  for (const [onde, ca] of [
    [path.join(dir, '.claude'), 'do programa'],
    [daConta, 'da conta'],
  ]) {
    fs.mkdirSync(onde, { recursive: true });
    fs.writeFileSync(path.join(onde, 'settings.json'), JSON.stringify({ env: { NODE_EXTRA_CA_CERTS: ca } }));
  }
  const pessoal: ContaAberta = { id: 'claude-2-7f3a', nome: 'Pessoal', env: { CLAUDE_CONFIG_DIR: daConta } };
  const empresa: ContaAberta = { id: 'claude', nome: 'Empresa', env: {} };
  const aberto: { args: string[]; pasta?: string }[] = [];
  let conta: ContaAberta | undefined = pessoal;
  let titulos: string[] = [];
  const a = new Avulsos({
    pasta: dir,
    ptys: {
      abrir: (_i, _e, args, _p, _c, _l, env = {}) => {
        // o Windows não separa maiúsculas: só pode ir uma
        const nomes = Object.keys(env).filter(k => /^claude_config_dir$/i.test(k));
        assert.ok(nomes.length < 2, nomes.join());
        aberto.push({ args, pasta: env.CLAUDE_CONFIG_DIR });
        return 42;
      },
      fechar: () => {},
      saida: () => undefined,
    },
    falhas: new Falhas(() => {}),
    estado: e => (titulos = e.avulsos!.map(x => x.titulo)),
    ...{ aba: () => {}, dados: () => {}, saiu: () => {}, tirar: () => {}, erro: () => {} },
    modo: async (p): Promise<ModoAvulso> => ({ ...soPadrao(p), settings: { de: conta?.id }, conta }),
    env: { PATH: dir, USERPROFILE: dir, claude_config_dir: 'C:\\de outro lugar' },
  });
  const p = { tipo: 'claude', modelo: '', effort: '', missao: '' } as const;
  const settings = (i: number) => JSON.parse(aberto[i].args[aberto[i].args.indexOf('--settings') + 1]);
  await a.abrir(p);
  assert.deepEqual([titulos, aberto[0].pasta], [['Claude 1 · Pessoal'], daConta]);
  assert.equal(settings(0).env.NODE_EXTRA_CA_CERTS, 'da conta');

  fs.mkdirSync(path.join(daConta, 'sessions'));
  fs.mkdirSync(path.join(daConta, 'projects', 'C--p'), { recursive: true });
  const registro = { pid: 42, sessionId: 'abc', startedAt: Date.now() + 60000 };
  fs.writeFileSync(path.join(daConta, 'sessions', '42.json'), JSON.stringify(registro));
  fs.writeFileSync(path.join(daConta, 'projects', 'C--p', 'abc.jsonl'), '{"type":"assistant"}');
  assert.equal(a.conversa('v1'), 'abc');
  conta = empresa; // o dono mudou a conta do projeto
  await a.recomecar('v1');
  assert.deepEqual(aberto[1].args.slice(0, 2), ['--resume', 'abc']);
  assert.deepEqual([aberto[1].pasta, settings(1).de], [daConta, 'claude-2-7f3a']);

  await a.abrir(p);
  assert.deepEqual([aberto[2].pasta, settings(2).env.NODE_EXTRA_CA_CERTS], [undefined, 'do programa']);
  await a.comandoIa('claude', 'entrar', () => {}, pessoal);
  assert.deepEqual(aberto[3], { args: ['auth', 'login'], pasta: daConta });
  const naConta = () => a.naConta('claude-2-7f3a').map(x => x.titulo);
  assert.deepEqual(naConta(), ['Claude 1 · Pessoal', 'Entrar na conta Pessoal do Claude']);
  await assert.rejects(
    a.comandoIa('claude', 'entrar', () => {}, pessoal),
    /já está aberto/,
  );
  a.saiu('v1', 0);
  assert.deepEqual(naConta(), ['Entrar na conta Pessoal do Claude']);
});

test('levar: "pode_ter_senha" e "aviso" são opcionais, só entram nomes com a forma certa, e valor não passa', () => {
  const base = { nome: 'settings.json', tipo: 'arquivo', estado: 'levado' };
  const ler = (mais: object, aviso?: unknown) => levadoDoServidor({ itens: [{ ...base, ...mais }], aviso })!;
  const chaves = (v: object) => Object.keys(v).sort();
  const sem = ler({}); // o servidor antigo não manda
  assert.deepEqual(chaves(sem), ['erro', 'itens']);
  assert.ok(!('pode_ter_senha' in sem.itens[0]!));
  for (const ruim of [null, 7, 'hooks', { hooks: 1 }, [], [7, null, {}]]) {
    const r = ler({ pode_ter_senha: ruim }, ruim);
    assert.ok(!('pode_ter_senha' in r.itens[0]!), JSON.stringify(ruim));
    assert.equal(r.aviso, typeof ruim === 'string' ? ruim : undefined);
  }
  const longo = ler({ pode_ter_senha: Array<string>(300).fill('n'.repeat(900)) }, 'a'.repeat(900));
  assert.equal(longo.aviso!.length, 500);
  assert.equal(longo.itens[0]!.pode_ter_senha!.length, 200);
  assert.equal(longo.itens[0]!.pode_ter_senha![0]!.length, 500);
  const comValor = ler({ pode_ter_senha: ['hooks'], valor: 'SEGREDO', valores: { hooks: 'SEGREDO' } });
  assert.doesNotMatch(JSON.stringify(comValor), /SEGREDO/);
});
