// Avulsos e deteccao das IAs, sem Electron e sem as CLIs de verdade. Roda com: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { EstadoTela, PedidoAvulso } from '../comum/ipc';
import { argumentos, Avulsos, CERTIFICADOS, lerIas, SO_ASSINATURA, soAssinatura, soPadrao } from '../main/avulsos';
import { Falhas } from '../main/falhas';
import { Ptys } from '../main/ptys';
import { Tela } from '../main/recarga';
import { nodeFalso } from './node-falso';

const pedido = (p: Partial<PedidoAvulso> = {}): PedidoAvulso => ({
  tipo: 'terminal',
  modelo: '',
  effort: '',
  missao: '',
  ...p,
});

// Só o que o teste poe no PATH existe.
const ambiente = (dir: string): NodeJS.ProcessEnv => ({
  PATH: dir,
  PATHEXT: '.EXE;.CMD',
  LOCALAPPDATA: dir,
  SystemRoot: process.env.SystemRoot,
});

async function esperar(f: () => boolean, ms = 30000) {
  for (const fim = Date.now() + ms; Date.now() < fim; await new Promise(r => setTimeout(r, 50))) if (f()) return;
  throw new Error('tempo esgotado');
}

test('CLI ausente: instalada false, sem erro', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ias-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ias = await lerIas(ambiente(dir));
  assert.deepEqual(
    ias.map(i => [i.chave, i.instalada, i.versao, i.caminho]),
    [
      ['claude', false, '', ''],
      ['codex', false, '', ''],
      ['antigravity', false, '', ''],
    ],
  );
});

test('CLI no PATH mostra versao; a que nao responde no prazo fica sem versao e nao trava', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ias-'));
  t.after(() =>
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    }),
  );
  const exe = path.join(dir, 'agy.exe');
  nodeFalso(exe); // um "agy" que responde a --version
  const agy = async (prazo?: number) => (await lerIas(ambiente(dir), prazo))[2];
  assert.deepEqual(await agy(), {
    chave: 'antigravity',
    nome: 'Antigravity',
    instalada: true,
    versao: process.versions.node,
    caminho: exe,
  });
  // um cmd.exe no lugar ignora o --version e fica esperando o stdin
  fs.rmSync(exe); // gravar por cima do elo trocaria o node.exe de todos
  fs.copyFileSync(path.join(process.env.SystemRoot!, 'System32', 'cmd.exe'), exe);
  const antes = Date.now();
  const lenta = await agy(500);
  assert.deepEqual([lenta.instalada, lenta.versao], [true, '']);
  assert.ok(Date.now() - antes < 15000);
});

test('argumentos de cada CLI', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso é '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { USERPROFILE: dir };
  const de = (tipo: PedidoAvulso['tipo'], bypass = false) => {
    const p = pedido({ tipo, modelo: 'm', effort: 'high' });
    return argumentos(p, { ...soPadrao(p), permissao: bypass ? 'bypassPermissions' : '' }, env);
  };
  const nada = soPadrao(pedido());
  const claude = ['--dangerously-skip-permissions', '--model', 'm', '--effort', 'high'];
  assert.deepEqual(de('claude', true).args, ['--settings', soAssinatura(env), ...claude]);
  // o dono mandou valer o que está nos arquivos do projeto: abre como antes
  assert.deepEqual(argumentos(pedido({ tipo: 'claude' }), { ...nada, arquivoManda: true }, env), {
    args: [],
    aviso: '',
  });
  // as escolhas do dono e a linha de status vão no mesmo --settings da assinatura, e sem ela quando o arquivo manda
  const settings = { language: 'English', statusLine: { type: 'command', command: "'C:/n é.exe' linha 'http://x'" } };
  const opcoes = { settings, permissao: 'acceptEdits', modelo: 'opus', effort: 'low' };
  const escolhido = ['--permission-mode', 'acceptEdits', '--model', 'opus', '--effort', 'low'];
  for (const arquivoManda of [false, true])
    assert.deepEqual(argumentos(pedido({ tipo: 'claude' }), { ...opcoes, arquivoManda }, env).args, [
      '--settings',
      JSON.stringify({ ...(arquivoManda ? {} : JSON.parse(soAssinatura(env))), ...settings }),
      ...escolhido,
    ]);
  assert.deepEqual(de('codex', true).args, ['--no-daemon', '-m', 'm', '-c', 'model_reasoning_effort=high']);
  assert.deepEqual(argumentos(pedido({ tipo: 'codex' }), nada, env).args, ['--no-daemon']);
  assert.deepEqual(de('antigravity', true).args, ['--no-server', '--model', 'm', '--effort', 'high']);
  assert.deepEqual(de('terminal').args, []);
  assert.match(de('terminal').aviso, /não aceita modelo nem effort/);
});

test('ids v1, v2; estado junta missoes e avulsos; sair sozinho; fechar; recarga', async t => {
  const estados: EstadoTela[] = [];
  const mandadas: unknown[][] = [];
  const erros: string[] = [];
  const saida: Record<string, string> = {};
  const tela = new Tela(
    (canal, ...a) => void mandadas.push([canal, ...a]),
    async () => {},
  );
  const ptys = new Ptys({
    dados: (id, d) => (saida[id] = (saida[id] ?? '') + d),
    saiu: (id, codigo) => avulsos.saiu(id, codigo),
  });
  const avulsos: Avulsos = new Avulsos({
    pasta: os.tmpdir(),
    ptys,
    estado: e => {
      estados.push(e);
      tela.enviar('estado', e);
    },
    aba: (id, titulo, missao) => tela.enviar('aba-abrir', id, titulo, missao),
    falhas: new Falhas(() => {}),
    dados: () => {},
    saiu: () => {},
    tirar: id => tela.tirar(id),
    erro: m => void erros.push(m),
    modo: async p => soPadrao(p),
  });
  t.after(() => ptys.fecharTodos());
  const ultimo = () => estados[estados.length - 1];
  const resumo = () => ultimo().avulsos!.map(a => [a.id, a.missao, a.vivo]);

  await avulsos.abrir(pedido({ missao: 'M1' }));
  await avulsos.abrir(pedido());
  assert.deepEqual(resumo(), [
    ['v1', 'M1', true],
    ['v2', '', true],
  ]);
  assert.deepEqual(
    mandadas.filter(m => m[0] === 'aba-abrir').map(m => [m[1], m[3]]),
    [
      ['v1', 1],
      ['v2', 0],
    ],
  );
  // o estado com o avulso chega antes da aba dele
  assert.equal(mandadas[0][0], 'estado');

  // estado novo do servidor: missoes dele, avulsos do app
  const missao = {
    codigo: 'M1',
    nome: 'm',
    atual: true,
    aberta: false,
    agentes: [],
    frentes: [],
    perguntas: [],
  };
  avulsos.estado({ projeto: 'p', caminho: 'c', missoes: [missao] });
  assert.equal(ultimo().missoes.length, 1);
  assert.equal(resumo().length, 2);

  await esperar(() => !!saida.v2);
  ptys.escrever('v2', 'exit\r');
  await esperar(() => !ultimo().avulsos![1].vivo);
  assert.equal(ultimo().missoes.length, 1);

  avulsos.fechar('v1');
  assert.deepEqual(resumo(), [['v2', '', false]]);
  avulsos.fechar('v1'); // repetido: nada
  avulsos.fechar('v2');
  assert.deepEqual(resumo(), []);

  await avulsos.abrir(pedido({ effort: 'low' }));
  assert.deepEqual(resumo(), [['v3', '', true]]); // id nunca repete
  assert.equal(erros.length, 1);

  mandadas.length = 0;
  tela.prender();
  tela.repor();
  assert.deepEqual(
    mandadas.filter(m => m[0] === 'aba-abrir').map(m => m[1]),
    ['v3'],
  );

  avulsos.encerrar();
  await avulsos.abrir(pedido()); // o app fechando: nada abre
  assert.equal(resumo().length, 1);
});

test('chave paga do Windows: os agentes avulsos abrem sem ela; o terminal do dono, com ela', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ias-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const exe of ['claude.exe', 'codex.exe', 'agy.exe']) fs.writeFileSync(path.join(dir, exe), '');
  const chaves = { ANTHROPIC_API_KEY: 'inventada', OPENAI_API_KEY: 'inventada', GEMINI_API_KEY: 'inventada' };
  const abertos: string[][] = [];
  const avulsos = new Avulsos({
    pasta: dir,
    ptys: {
      abrir: (_id, _cmd, _args, _cwd, _cols, _rows, env = {}) =>
        abertos.push(Object.keys(chaves).filter(k => k in env)),
      fechar: () => {},
      saida: () => undefined,
    },
    estado: () => {},
    aba: () => {},
    falhas: new Falhas(() => {}),
    dados: () => {},
    saiu: () => {},
    tirar: () => {},
    erro: () => {},
    modo: async p => soPadrao(p),
    env: { ...ambiente(dir), USERPROFILE: dir, ...chaves },
  });
  for (const tipo of ['claude', 'codex', 'antigravity', 'terminal'] as const) await avulsos.abrir(pedido({ tipo }));
  assert.deepEqual(abertos, [[], [], [], Object.keys(chaves)]);
});

test('o que força a assinatura no avulso é o mesmo que o servidor põe nos agentes', () => {
  const go = fs.readFileSync(path.join(__dirname, '../../../nucleo/cobranca.go'), 'utf8');
  const bloco = /const soAssinatura = ((?:`[^`]*`[\s+]*)+)/.exec(go)?.[1] ?? '';
  assert.equal([...bloco.matchAll(/`([^`]*)`/g)].map(m => m[1]).join(''), SO_ASSINATURA);
  // o token do claude setup-token é a assinatura da própria pessoa
  assert.ok(!SO_ASSINATURA.includes('CLAUDE_CODE_OAUTH_TOKEN'));
});

test('certificado: vale o do settings.json da pessoa, senão o do Windows, senão nenhum', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso é '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.claude'));
  const casos: [arquivo: string | undefined, windows: NodeJS.ProcessEnv, ca: string, verificar: string][] = [
    [undefined, {}, '', ''],
    [undefined, { NODE_EXTRA_CA_CERTS: 'C:\\João e cia\\ca.pem' }, 'C:\\João e cia\\ca.pem', ''],
    ['{"env":{"node_extra_ca_certs":"C:\\\\p.pem"}}', { NODE_EXTRA_CA_CERTS: 'C:\\w.pem' }, 'C:\\p.pem', ''],
    [
      '\ufeff{"env":{"NODE_EXTRA_CA_CERTS":"","NODE_TLS_REJECT_UNAUTHORIZED":0}}',
      { NODE_EXTRA_CA_CERTS: 'w' },
      '',
      '0',
    ],
    ['{"env":{"NODE_EXTRA_CA_CERTS":null}}', { node_extra_ca_certs: 'w' }, 'w', ''],
    ['{ quebrado', { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, '', '0'],
  ];
  const { env: fixo, ...resto } = JSON.parse(SO_ASSINATURA);
  for (const [arquivo, windows, ca, verificar] of casos) {
    if (arquivo) fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), arquivo);
    assert.deepEqual(JSON.parse(soAssinatura({ USERPROFILE: dir, ...windows })), {
      ...resto,
      env: { ...fixo, NODE_EXTRA_CA_CERTS: ca, NODE_TLS_REJECT_UNAUTHORIZED: verificar },
    });
  }
  const go = fs.readFileSync(path.join(__dirname, '../../../nucleo/cobranca.go'), 'utf8');
  assert.deepEqual(JSON.parse(`[${/var certificados = \[\]string\{(.*)\}/.exec(go)?.[1]}]`), CERTIFICADOS);
});
