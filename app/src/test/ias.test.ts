// O Codex e o Antigravity em "Suas IAs", do lado do app: a conta sem o e-mail, a versão, o diagnóstico, os terminais de entrar
// e atualizar, e como cada avulso abre. Com programas de mentira: nunca o codex nem o agy de verdade.
import { test, type TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { PedidoIaClaude, RespostaIaClaude } from '../comum/ia-claude';
import type { Config, IaTela } from '../comum/ipc';
import { validar } from '../comum/ipc';
import { argumentos, Avulsos, type ComandoIa, soPadrao } from '../main/avulsos';
import { ConfigServidor } from '../main/config';
import { Falhas } from '../main/falhas';
import { antigravity, lerContaAgy } from '../main/ia-antigravity';
import { codex, lerContaCodex, lerDoctorCodex } from '../main/ia-codex';
import { arrumarIas, paginaIas } from '../main/ias';
import { ErroHttp } from '../main/pedido';
import { nodeFalso } from './node-falso';

const EMAIL = 'pessoa@example.com';
const pasta = (t: TestContext) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso é '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
};
/** Um PATH só com esta pasta: nenhum programa da máquina é achado. */
const ambiente = (dir: string): NodeJS.ProcessEnv => ({
  PATH: dir,
  USERPROFILE: dir,
  SystemRoot: process.env.SystemRoot,
});

function pagina(env: NodeJS.ProcessEnv, pedir: (rota: string) => unknown = () => ({}), nova = '') {
  const feito: string[] = [];
  let ultima: RespostaIaClaude | null | undefined;
  const atender = paginaIas({
    servidor: {
      pedir: async <T>(rota: string, corpo?: object) => {
        feito.push(`${rota} ${corpo ? JSON.stringify(corpo) : ''}`.trim());
        return pedir(rota) as T;
      },
      lerConfig: async () => void feito.push('config'),
    },
    comando: async (ia, qual) => void feito.push(`terminal ${ia} ${qual}`),
    abrirPasta: async p => (feito.push(p), ''),
    buscar: async endereco => (feito.push(endereco), nova),
    responder: (_n, r) => (ultima = r),
    env,
  });
  return {
    feito,
    mandar: async (p: PedidoIaClaude) => {
      await atender(...validar('ia-claude', [1, p]));
      return ultima;
    },
  };
}

test('modelos: cada IA na rota dela', async () => {
  const p = pagina({}, () => ({ novos: ['GPT-9'], conferida: true }));
  await p.mandar({ ia: 'codex', tipo: 'modelos', mudanca: { padrao: 'gpt-9' } });
  assert.deepEqual(await p.mandar({ ia: 'antigravity', tipo: 'atualizar-modelos' }), {
    pedido: 'atualizar-modelos',
    ok: { novos: ['GPT-9'], conferida: true, aviso: '' },
  });
  await p.mandar({ ia: 'codex', tipo: 'entrar' });
  assert.deepEqual(p.feito, [
    '/api/ia/codex/modelos {"padrao":"gpt-9"}',
    'config',
    '/api/ia/antigravity/modelos/atualizar {}',
    'config',
    'terminal codex entrar',
  ]);
  const antigo = pagina({}, () => {
    throw new ErroHttp(404, '404 page not found');
  });
  assert.equal(await antigo.mandar({ ia: 'codex', tipo: 'atualizar-modelos' }), null);
});

test('conta: só a situação sai do texto; frase desconhecida ou falta de internet é dúvida, e não "fora"', () => {
  const casos: [typeof lerContaCodex, number | null, string, string][] = [
    [lerContaCodex, 0, 'Logged in using ChatGPT\n', 'assinatura'],
    [lerContaCodex, 0, 'Logged in using an API key - sk-***', 'outra'],
    [lerContaCodex, 0, 'API key configured - ***', 'outra'],
    [lerContaCodex, 1, 'Not logged in\n', 'fora'],
    [lerContaCodex, 1, 'Error loading config.toml: x', 'duvida'],
    [lerContaCodex, null, '', 'duvida'],
    [lerContaAgy, 0, `Signed in as ${EMAIL}`, 'assinatura'],
    [lerContaAgy, 0, 'Signed in via Gemini API key (GEMINI_API_KEY).', 'outra'],
    [lerContaAgy, 1, "Error: not signed in; run 'agy login' to sign in", 'fora'],
    [lerContaAgy, 1, 'Error: could not verify saved credentials: Post "https://x/token": Forbidden', 'duvida'],
    [lerContaAgy, 1, 'Error: flags provided but not defined: -settings', 'duvida'],
    [lerContaAgy, null, '', 'duvida'],
  ];
  for (const [ler, codigo, texto, situacao] of casos)
    assert.deepEqual(ler(codigo, texto), { situacao, plano: '' }, `${codigo} ${texto}`);
});

/** codex.exe e agy.exe de mentira: elos do node, que seguem o roteiro do NODE_OPTIONS. */
function programas(t: TestContext, roteiro: string): { dir: string; env: NodeJS.ProcessEnv } {
  const dir = pasta(t);
  for (const exe of ['codex.exe', 'agy.exe']) nodeFalso(path.join(dir, exe));
  const js = path.join(dir, 'roteiro.cjs');
  fs.writeFileSync(js, roteiro);
  return { dir, env: { ...ambiente(dir), NODE_OPTIONS: `--require "${js.replaceAll('\\', '/')}"` } };
}

test('conta e pasta: o texto vem da saída de erro, o plano vem do servidor, e o e-mail não passa', async t => {
  const { dir, env } = programas(t, "console.error('Logged in using ChatGPT'); process.exit(0);");
  const p = pagina(env, () => ({ plano: 'pro' }));
  const casa = path.join(dir, '.codex');
  assert.deepEqual(await p.mandar({ ia: 'codex', tipo: 'conta' }), {
    pedido: 'conta',
    ok: { situacao: 'assinatura', plano: 'pro', pasta: casa },
  });
  assert.deepEqual(p.feito, ['/api/ia/codex/plano']);
  const semRede = pagina(env, () => {
    throw new ErroHttp(400, 'sem internet');
  });
  const r = await semRede.mandar({ ia: 'codex', tipo: 'conta' });
  assert.ok(r && 'ok' in r && r.pedido === 'conta' && r.ok.situacao === 'assinatura' && r.ok.plano === '');
  const cmd = path.join(dir, 'agy.cmd'); // o node recusaria o --no-server
  fs.writeFileSync(cmd, `@echo off\r\necho %*>"%~dp0args.txt"\r\necho Signed in as ${EMAIL}\r\n`);
  assert.deepEqual(await antigravity.conta(cmd, env), { situacao: 'assinatura', plano: '' }); // sem o e-mail
  assert.match(fs.readFileSync(path.join(dir, 'args.txt'), 'utf8'), /^"--no-server" "--settings" .*"login" "--status"/);
  assert.equal(antigravity.pasta(env), path.join(dir, '.gemini', 'antigravity-cli'));
  assert.equal(codex.pasta({ ...env, CODEX_HOME: 'D:\\cx' }), 'D:\\cx');
  assert.match(antigravity.enderecoDaVersao('', { PROCESSOR_ARCHITECTURE: 'ARM64' }), /windows_arm64\.json$/);
});

test('versão: instalada, a mais nova no endereço de cada uma, e sem o programa', async t => {
  const { dir, env } = programas(t, '');
  const ver = async (ia: 'codex' | 'antigravity', nova: string) => {
    const p = pagina(env, undefined, nova);
    const r = await p.mandar({ ia, tipo: 'versao', checar: true });
    assert.ok(r && 'ok' in r && r.pedido === 'versao');
    return { ...r.ok, buscou: p.feito[0] };
  };
  const instalada = process.versions.node;
  assert.deepEqual(await ver('codex', '{"name":"x","version":"999.0.0"}'), {
    ...{ caminho: path.join(dir, 'codex.exe'), instalada, disponivel: '999.0.0', emDia: false, erro: '' },
    buscou: 'https://registry.npmjs.org/@openai/codex/latest',
  });
  const agy = await ver('antigravity', '{"version":"1.0.0","url":"x"}');
  assert.deepEqual([agy.emDia, agy.disponivel], [true, '1.0.0']);
  assert.match(agy.buscou, /\/manifests\/windows_amd64\.json$/);
  assert.match((await ver('antigravity', '<html>')).erro, /mais nova em antigravity-cli-auto-updater/);
  const falta = pagina(ambiente(pasta(t)));
  const r = await falta.mandar({ ia: 'codex', tipo: 'diagnostico' });
  assert.ok(r && 'erro' in r && /Codex não está/.test(r.erro));
});

test('diagnóstico do Codex: um item por conferência, sem os detalhes, que têm caminhos da pessoa', () => {
  const checks = {
    'config.load': { status: 'ok', summary: 'config loaded', remediation: null, details: { x: EMAIL } },
    'network.x': { status: 'fail', summary: 'unreachable', remediation: 'Check proxy.' },
    'updates.status': { status: 'warning', summary: 'old' },
    'novo.x': { status: 'skipped', summary: '' },
  };
  const r = lerDoctorCodex(JSON.stringify({ checks }))!;
  assert.deepEqual(r.itens, [
    { nivel: 'ok', texto: 'config loaded', detalhe: '' },
    { nivel: 'erro', texto: 'unreachable', detalhe: 'Check proxy.' },
    { nivel: 'aviso', texto: 'old', detalhe: '' },
    { nivel: 'aviso', texto: 'novo.x', detalhe: '' },
  ]);
  assert.match(r.saida, /^ok config\.load: config loaded\nfail network\.x: unreachable\n/);
  assert.ok(!JSON.stringify(r).includes(EMAIL));
  for (const ruim of ['', 'texto', '{}', '{"checks":{}}', 'null']) assert.equal(lerDoctorCodex(ruim), null);
});

/** Avulsos com codex.exe e agy.exe vazios e um terminal que só anota. */
function avulsos(t: TestContext, modo: ConstructorParameters<typeof Avulsos>[0]['modo']) {
  const dir = pasta(t);
  for (const exe of ['codex.exe', 'agy.exe']) fs.writeFileSync(path.join(dir, exe), '');
  const abertos: { exe: string; args: string[]; pasta: string; chaves: string[] }[] = [];
  const erros: string[] = [];
  const falhas = new Falhas(() => {});
  let titulos: string[] = [];
  const a = new Avulsos({
    pasta: path.join(dir, 'projeto'),
    ptys: {
      abrir: (_id, exe, args, cwd, _c, _l, env = {}) =>
        abertos.push({
          ...{ exe: path.basename(exe), args, pasta: cwd },
          chaves: Object.keys(env).filter(k => /KEY|CODEX_HOME/.test(k)),
        }),
      fechar: () => {},
      saida: () => undefined,
    },
    falhas,
    estado: e => (titulos = e.avulsos!.map(x => x.titulo)),
    aba: () => {},
    dados: () => {},
    saiu: () => {},
    tirar: () => {},
    erro: m => void erros.push(m),
    modo,
    env: { ...ambiente(dir), OPENAI_API_KEY: 'x', GEMINI_API_KEY: 'x', CODEX_HOME: 'D:\\cx' },
  });
  return { a, dir, abertos, erros, falhas, titulos: () => titulos };
}

test('entrar e atualizar: o comando de cada uma, na pasta do usuário, sem chave paga, um por vez', async t => {
  const m = avulsos(t, async () => {
    throw new Error('desligada'); // não depende de a IA estar ligada no compasso
  });
  const comandos: ['codex' | 'antigravity', ComandoIa][] = [
    ['codex', 'atualizar'],
    ['codex', 'entrar'],
    ['antigravity', 'atualizar'],
    ['antigravity', 'entrar'],
  ];
  let acabou = 0;
  for (const [ia, qual] of comandos) await m.a.comandoIa(ia, qual, () => acabou++);
  const comum = { pasta: m.dir, chaves: ['CODEX_HOME'] }; // é onde está o login dela
  assert.deepEqual(m.abertos, [
    { exe: 'codex.exe', args: ['update'], ...comum },
    { exe: 'codex.exe', args: ['login'], ...comum },
    { exe: 'agy.exe', args: ['update'], ...comum },
    { exe: 'agy.exe', args: ['--no-server', '--settings', '{"modelProvider":""}', 'login'], ...comum },
  ]);
  assert.deepEqual(m.titulos(), [
    'Atualizar o Codex',
    'Entrar na conta do Codex',
    'Atualizar o Antigravity',
    'Entrar na conta do Antigravity',
  ]);
  await assert.rejects(
    m.a.comandoIa('codex', 'entrar', () => {}),
    /login já está aberto/,
  );
  m.a.saiu('v2', 1); // na hora e com erro: a caixinha tenta o mesmo comando, do mesmo programa
  await m.falhas.tentar('v2');
  assert.deepEqual([acabou, m.abertos[4].exe, m.abertos[4].args], [1, 'codex.exe', ['login']]);
  await assert.rejects(
    m.a.comandoIa('claude', 'entrar', () => {}),
    /Não achei o Claude Code/,
  );
});

test('avulso: abre com os argumentos do servidor, e a recusa dele aparece; sem eles, a linha de sempre', async t => {
  let modo: () => ReturnType<typeof soPadrao> = () => ({
    ...soPadrao({ modelo: 'gpt-9', effort: 'high' }),
    args: ['-m', 'gpt-9'],
  });
  const m = avulsos(t, async () => modo());
  const p = { tipo: 'codex', modelo: '', effort: '', missao: '' } as const;
  await m.a.abrir(p);
  assert.deepEqual(m.abertos[0].args, ['--no-daemon', '-m', 'gpt-9']);
  assert.deepEqual([m.a.de('v1')!.modelo, m.a.de('v1')!.effort], ['gpt-9', 'high']); // o que valeu
  modo = () => {
    throw new ErroHttp(409, 'O Codex está desligado no compasso');
  };
  await m.a.abrir(p);
  assert.deepEqual([m.abertos.length, m.erros], [1, ['O Codex está desligado no compasso']]);

  const escolha = { modelo: 'm', effort: 'high', missao: '' };
  const linha = (tipo: 'codex' | 'antigravity', args?: string[]) =>
    argumentos({ tipo, ...escolha }, { ...soPadrao(escolha), ...(args && { args }) }, {}).args;
  assert.deepEqual(linha('codex'), ['--no-daemon', '-m', 'm', '-c', 'model_reasoning_effort=high']);
  assert.deepEqual(linha('antigravity'), ['--no-server', '--model', 'm', '--effort', 'high']);
  assert.deepEqual([linha('codex', []), linha('antigravity', [])], [['--no-daemon'], ['--no-server']]);
});

test('como abrir: servidor antigo, só o modelo; recusa ou servidor mudo, não abre e diz por quê', async () => {
  let resposta: object | Error = {};
  const rotas: string[] = [];
  const erros: string[] = [];
  const c = new ConfigServidor({
    pedir: async <T>(rota: string) => {
      rotas.push(rota);
      if (resposta instanceof Error) throw resposta;
      return resposta as T;
    },
    projeto: () => 'C:\\p',
    chegou: () => {},
    erro: e => void erros.push(e.message),
  });
  const p = { tipo: 'codex', modelo: 'm', effort: '' } as const;
  const abrir = () => c.modoAvulso(p, true);
  resposta = { modelo: 'm', effort: 'low', args: ['-m', 'm'], aviso: 'sem o idioma', nao_guardei: 'não guardei' };
  assert.deepEqual(await abrir(), { ...soPadrao({ modelo: 'm', effort: 'low' }), args: ['-m', 'm'] });
  assert.deepEqual([rotas, erros], [['/api/ia/codex/abrir'], ['não guardei', 'sem o idioma']]);
  resposta = new ErroHttp(404, '404 page not found');
  assert.deepEqual(await abrir(), soPadrao(p));
  resposta = new ErroHttp(400, 'GPT 9 aceita low, high', { campo: 'effort' });
  await assert.rejects(abrir(), /aceita low, high/);
  resposta = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
  await assert.rejects(abrir(), /servidor do compasso não respondeu/);
});

test('desligada: cada IA pela opção dela', () => {
  const ia = (chave: IaTela['chave']): IaTela => ({ chave, nome: chave, instalada: true, versao: '1', caminho: 'c' });
  const c: Config = { bypass_orquestrador: true, codex_ligado: false, antigravity_ligado: false };
  assert.deepEqual(
    arrumarIas([ia('claude'), ia('codex'), ia('antigravity')], c).map(i => !!i.desligada),
    [false, true, true],
  );
});
