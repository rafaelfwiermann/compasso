// A página do Claude, do lado do app: o que se pede ao servidor, a versão, o terminal da atualização e o diagnóstico. Sem
// Electron, sem internet e sem o Claude de verdade.
import { test, type TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { PedidoIaClaude, RespostaIaClaude } from '../comum/ia-claude';
import { validar, type AvulsoTela, type Config, type IaTela } from '../comum/ipc';
import { Avulsos, soPadrao } from '../main/avulsos';
import { ConfigServidor } from '../main/config';
import { lerDiagnostico } from '../main/diagnostico';
import { Falhas } from '../main/falhas';
import { enderecoDaVersao, lerConta } from '../main/ia-claude';
import { arrumarIas, paginaIas } from '../main/ias';
import { ErroHttp } from '../main/pedido';
import { nodeFalso } from './node-falso';

const pasta = (t: TestContext) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso é '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
};

/** O que a página recebe. pedir: o servidor de mentira; feito: a ordem do que aconteceu. */
function pagina(o: {
  pedir?: (rota: string, corpo?: object) => unknown;
  env?: NodeJS.ProcessEnv;
  nova?: string;
  pastaNaoAbre?: string;
}) {
  const feito: string[] = [];
  let ultima: RespostaIaClaude | null | undefined;
  const pedir = paginaIas({
    servidor: {
      pedir: async <T>(rota: string, corpo?: object) => {
        feito.push(`${rota} ${JSON.stringify(corpo)}`);
        return o.pedir?.(rota, corpo) as T;
      },
      lerConfig: async () => void feito.push('config'),
    },
    comando: async (ia, qual) => void feito.push(`terminal ${ia} ${qual}`),
    abrirPasta: async p => (feito.push(p), o.pastaNaoAbre ?? ''),
    buscar: async endereco => {
      feito.push(endereco);
      if (!o.nova) throw new Error('fetch failed');
      return o.nova;
    },
    responder: (n, r) => {
      feito.push(`resposta ${n}`);
      ultima = r;
    },
    env: o.env ?? {},
  });
  return {
    feito,
    mandar: async (p: PedidoIaClaude) => {
      await pedir(...validar('ia-claude', [3, p]));
      return ultima;
    },
  };
}

test('modelos: a mudança vai ao servidor, e a config chega à tela antes da resposta', async () => {
  const p = pagina({ pedir: () => ({ novos: ['Opus 9'], conferida: true }) });
  assert.deepEqual(await p.mandar({ tipo: 'modelos', mudanca: { padrao: 'opus' } }), { pedido: 'modelos', ok: true });
  assert.deepEqual(p.feito, ['/api/ia/claude/modelos {"padrao":"opus"}', 'config', 'resposta 3']);
  assert.deepEqual(await p.mandar({ tipo: 'atualizar-modelos' }), {
    pedido: 'atualizar-modelos',
    ok: { novos: ['Opus 9'], conferida: true, aviso: '' },
  });
  assert.deepEqual(await p.mandar({ tipo: 'adicionar-modelo', id: 'claude-opus-9' }), {
    pedido: 'adicionar-modelo',
    ok: { nome: 'Opus 9' },
  });
});

test('modelos: a recusa diz o campo; servidor antigo responde null; fora do ar, a frase de sempre', async () => {
  const com = (e: Error) =>
    pagina({
      pedir: () => {
        throw e;
      },
    }).mandar({ tipo: 'adicionar-modelo', id: 'x' });
  const erro = (texto: string, campo = '') => ({ pedido: 'adicionar-modelo', erro: texto, campo });
  assert.deepEqual(
    await com(new ErroHttp(400, 'não existe', { erro: 'não existe', campo: 'id' })),
    erro('não existe', 'id'),
  );
  assert.deepEqual(await com(new ErroHttp(409, 'espere', { erro: 'espere' })), erro('espere'));
  assert.equal(await com(new ErroHttp(404, '404 page not found')), null);
  assert.deepEqual(
    await com(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })),
    erro('O servidor do compasso não respondeu. Tente de novo.'),
  );
});

test('conta: só a situação e o plano saem do claude auth status, nunca o e-mail', async t => {
  const status = (mais: object) => JSON.stringify({ loggedIn: true, email: 'x@example.com', ...mais });
  const assinatura = { authMethod: 'claude.ai', subscriptionType: 'max' };
  assert.deepEqual(lerConta(0, status(assinatura)), { situacao: 'assinatura', plano: 'max' });
  assert.deepEqual(lerConta(0, status({ authMethod: 'api_key' })), { situacao: 'outra', plano: '' });
  // com uma chave em vigor, o login da assinatura continua lá, e é com ele que o compasso abre
  const comChave = { authMethod: 'api_key', storedClaudeAiLogin: true };
  assert.deepEqual(lerConta(0, status(comChave)), { situacao: 'assinatura', plano: '' });
  assert.equal(lerConta(1, '{"loggedIn":false}').situacao, 'fora');
  for (const [codigo, saida] of [
    [0, 'Logged in'],
    [0, '{}'],
    [0, 'null'],
    [null, ''],
    [2, status(assinatura)],
  ] as const)
    assert.equal(lerConta(codigo, saida).situacao, 'duvida', `${codigo} ${saida}`);

  const dir = pasta(t);
  const cmd = path.join(dir, 'claude.cmd');
  fs.writeFileSync(path.join(dir, 'saida.txt'), status(assinatura));
  fs.writeFileSync(cmd, '@echo off\r\nif not %1=="auth" exit /b 9\r\ntype "%~dp0saida.txt"\r\n');
  const env = { ...process.env, COMPASSO_APP_CLAUDE: cmd, USERPROFILE: dir };
  const p = pagina({ env });
  const daPessoa = path.join(dir, '.claude');
  assert.deepEqual(await p.mandar({ tipo: 'conta' }), {
    pedido: 'conta',
    ok: { situacao: 'assinatura', plano: 'max', pasta: daPessoa },
  });
  assert.deepEqual(await p.mandar({ tipo: 'entrar' }), { pedido: 'entrar', ok: true });
  assert.deepEqual(await p.mandar({ tipo: 'pasta' }), { pedido: 'pasta', ok: true });
  assert.deepEqual(p.feito, ['resposta 3', 'terminal claude entrar', 'resposta 3', daPessoa, 'resposta 3']);
  assert.deepEqual(await pagina({ env, pastaNaoAbre: 'não existe' }).mandar({ tipo: 'pasta' }), {
    pedido: 'pasta',
    erro: 'Não abri a pasta: não existe',
    campo: '',
  });
});

test('versão: instalada, mais nova, sem internet e sem o programa', async t => {
  const dir = pasta(t);
  const exe = path.join(dir, 'claude.exe');
  nodeFalso(exe); // um "claude" que responde a --version
  const env = { ...process.env, COMPASSO_APP_CLAUDE: exe, USERPROFILE: dir };
  const instalada = process.versions.node;
  const ver = async (nova: string | undefined, checar = true) => {
    const p = pagina({ env, nova });
    const r = await p.mandar({ tipo: 'versao', checar });
    assert.ok(r && 'ok' in r && r.pedido === 'versao');
    return { ...r.ok, buscou: p.feito.filter(f => f.startsWith('http')) };
  };
  const base = { caminho: exe, instalada, disponivel: '', emDia: null, erro: '', buscou: [] as string[] };
  assert.deepEqual(await ver('9999.0.0', false), base);
  const oficial = 'https://downloads.claude.ai/claude-code-releases/latest';
  assert.deepEqual(await ver('9999.0.0\n'), { ...base, disponivel: '9999.0.0', emDia: false, buscou: [oficial] });
  assert.deepEqual(await ver('{"version":"1.0.0"}'), { ...base, disponivel: '1.0.0', emDia: true, buscou: [oficial] });
  for (const ruim of [undefined, '<html>', '{"version":7}', '{']) {
    const r = await ver(ruim);
    assert.deepEqual([r.instalada, r.disponivel, r.emDia], [instalada, '', null]);
    assert.match(r.erro, /downloads\.claude\.ai\. Confira a internet/);
  }
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '\ufeff{"autoUpdatesChannel":"stable"}');
  assert.deepEqual((await ver('1.0.0')).buscou, ['https://downloads.claude.ai/claude-code-releases/stable']);
  assert.equal(
    enderecoDaVersao('C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe', 'latest'),
    'https://registry.npmjs.org/@anthropic-ai/claude-code/latest',
  );
  const falta = pagina({ env: { COMPASSO_APP_CLAUDE: path.join(dir, 'nada.exe') }, nova: '1.0.0' });
  assert.deepEqual(await falta.mandar({ tipo: 'versao', checar: true }), {
    pedido: 'versao',
    ok: { caminho: '', instalada: '', disponivel: '', emDia: null, erro: '' },
  });
  assert.deepEqual(falta.feito, ['resposta 3']);
  const semDoctor = await falta.mandar({ tipo: 'diagnostico' });
  assert.ok(semDoctor && 'erro' in semDoctor && /Não achei o Claude Code/.test(semDoctor.erro));
});

/** Um claude.cmd que só responde ao doctor. */
function doctorFalso(dir: string, linhas: string[]): NodeJS.ProcessEnv {
  const cmd = path.join(dir, 'claude.cmd'); // como o do npm, repassa o %* a um programa
  fs.writeFileSync(path.join(dir, 'saida.txt'), linhas.join('\r\n'));
  fs.writeFileSync(cmd, '@echo off\r\nfor %%a in (%*) do if not %%a=="doctor" exit /b 9\r\ntype "%~dp0saida.txt"\r\n');
  return { ...process.env, COMPASSO_APP_CLAUDE: cmd, USERPROFILE: dir };
}

const DOCTOR = [
  'Claude Code doctor',
  '',
  'Running: npm-global (2.1.357)',
  'Platform: win32-x64',
  'Search: OK (bundled)',
  'Auto-updates: enabled',
  '',
  'API connectivity',
  '- API (api.anthropic.com): answered HTTP 200 in 15 ms',
  '- Sign-in (platform.claude.com): answered HTTP 200 in 15 ms',
  '- ANTHROPIC_BASE_URL: not set · NODE_EXTRA_CA_CERTS: not set',
  '',
  'Remote Control',
  'Control this session from claude.ai/code or the Claude mobile app',
  '',
  'No installation issues found.',
  '',
  'For a full setup checkup that can also fix issues, run /doctor in a Claude Code session on this machine.',
];

test('diagnóstico: a saída do claude doctor vira uma lista', async t => {
  const r = await pagina({ env: doctorFalso(pasta(t), DOCTOR) }).mandar({ tipo: 'diagnostico' });
  assert.ok(r && 'ok' in r && r.pedido === 'diagnostico');
  assert.deepEqual(
    r.ok.itens.map(i => `${i.nivel} ${i.texto}`),
    [
      'ok Instalado pelo npm, versão 2.1.357',
      'ok Atualização automática ligada',
      'ok A Anthropic respondeu',
      'ok A página de entrar na conta respondeu',
      'ok Nenhum problema na instalação',
      'ok Arquivos de configuração sem erros',
    ],
  );
  assert.match(r.ok.saida, /^Claude Code doctor\n\nRunning: npm-global/);
});

test('diagnóstico: rede, configuração com erro, bloco desconhecido e saída que mudou', () => {
  const trocar = (de: string, ...para: string[]) => DOCTOR.flatMap(l => (l === de ? para : [l])).join('\n');
  const ruins = (saida: string) =>
    lerDiagnostico(saida)
      .filter(i => i.nivel !== 'ok')
      .map(i => [i.nivel, i.texto, i.detalhe]);
  const rede = 'failed after 2 ms: Connection refused (ECONNREFUSED)';
  assert.deepEqual(ruins(trocar(DOCTOR[8], `- API (api.anthropic.com) via https_proxy: ${rede}`)), [
    ['erro', 'A Anthropic não respondeu como devia: confira a internet, o proxy e o antivírus', rede],
  ]);
  const configuracao = [
    '- C:\\x\\settings.json › permissions.allow: Expected array\n  Suggested fix: use []',
    '- C:\\x\\settings.json: Invalid or malformed JSON',
  ];
  assert.deepEqual(ruins(trocar('Remote Control', 'Invalid settings', ...configuracao, '', 'Remote Control')), [
    ...configuracao.map(c => ['erro', 'Erro num arquivo de configuração do Claude', c.slice(2)]),
  ]);
  assert.deepEqual(ruins(trocar(DOCTOR[15], 'Multiple installations found', '- npm-global at C:\\npm')), [
    ['aviso', 'Multiple installations found', '- npm-global at C:\\npm'],
  ]);
  assert.match(ruins('tudo certo')[0][1], /não entende/);
});

test('atualizar: um terminal à vista com claude update, um por vez, sem as chaves pagas; ao sair, avisa', async t => {
  const dir = pasta(t);
  const exe = path.join(dir, 'claude.exe');
  fs.writeFileSync(exe, '');
  const casa = path.join(dir, 'casa'); // e não a do projeto, que escolheria a conta do login
  const abertos: { id: string; args: string[]; pasta: string; chave: boolean }[] = [];
  let lista: AvulsoTela[] = [];
  let acabou = 0;
  const falhas = new Falhas(() => {});
  const a: Avulsos = new Avulsos({
    pasta: dir,
    ptys: {
      abrir: (id, _exe, args, cwd, _c, _l, env = {}) =>
        abertos.push({ id, args, pasta: cwd, chave: 'ANTHROPIC_API_KEY' in env }),
      fechar: () => {},
      saida: () => undefined,
    },
    falhas,
    estado: e => (lista = e.avulsos!),
    aba: () => {},
    dados: () => {},
    saiu: () => {},
    tirar: () => {},
    erro: () => {},
    modo: async () => {
      throw new Error('desligado'); // atualizar não depende de o Claude estar ligado no compasso
    },
    env: { COMPASSO_APP_CLAUDE: exe, USERPROFILE: casa, ANTHROPIC_API_KEY: 'inventada' },
  });
  await a.comandoIa('claude', 'atualizar', () => acabou++);
  assert.deepEqual(abertos, [{ id: 'v1', args: ['update'], pasta: casa, chave: false }]);
  assert.equal(lista[0].pasta, casa); // a tela não diz que é a do projeto
  assert.equal(lista[0].comando, true); // nem que é um PowerShell
  assert.deepEqual([lista[0].titulo, lista[0].tipo, a.conversa('v1')], ['Atualizar o Claude Code', 'terminal', '']);
  await assert.rejects(
    a.comandoIa('claude', 'atualizar', () => {}),
    /já está rodando/,
  );
  a.saiu('v1', 1); // na hora e com erro: a caixinha tenta o mesmo comando, e não um terminal comum
  assert.equal(acabou, 1);
  await falhas.tentar('v1');
  assert.deepEqual([abertos[1].id, abertos[1].args, abertos[1].pasta], ['v2', ['update'], casa]);
  a.saiu('v2', 0);
  assert.equal(acabou, 2);
  await a.comandoIa('claude', 'atualizar', () => {});
  assert.equal(abertos.length, 3);
  // o login não espera a atualização, e também é um por vez
  await a.comandoIa('claude', 'entrar', () => acabou++);
  assert.deepEqual([abertos[3].args, abertos[3].pasta, abertos[3].chave], [['auth', 'login'], casa, false]);
  await assert.rejects(
    a.comandoIa('claude', 'entrar', () => {}),
    /login já está aberto/,
  );
  a.saiu('v4', 0);
  assert.equal(acabou, 3);
});

test('Claude desligado: o avulso não abre, a frase do servidor aparece e o botão da falha volta', async t => {
  const dir = pasta(t);
  const exe = path.join(dir, 'claude.exe');
  fs.writeFileSync(exe, '');
  const erros: string[] = [];
  let abertos = 0;
  let desligado = false;
  const falhas = new Falhas(() => {});
  const a: Avulsos = new Avulsos({
    pasta: dir,
    ptys: { abrir: () => ++abertos, fechar: () => {}, saida: () => undefined },
    falhas,
    estado: () => {},
    aba: () => {},
    dados: () => {},
    saiu: () => {},
    tirar: () => {},
    erro: m => void erros.push(m),
    modo: async p => {
      if (desligado) throw new ErroHttp(409, 'O Claude Code está desligado no compasso');
      return soPadrao(p);
    },
    env: { COMPASSO_APP_CLAUDE: exe, USERPROFILE: dir },
  });
  const p = { tipo: 'claude', modelo: '', effort: '', missao: '' } as const;
  await a.abrir(p);
  a.saiu('v1', 1);
  desligado = true;
  await a.abrir(p);
  await falhas.tentar('v1');
  assert.deepEqual([abertos, erros.length, falhas.tem('v1'), falhas.tentando('v1')], [1, 2, true, false]);
  assert.match(erros[0], /desligado/);
});

test('como abrir o avulso: o que o servidor diz; recusa vira erro; o padrão que mudou relê a config', async () => {
  const rotas: string[] = [];
  const configs: (Config | null)[] = [];
  const erros: string[] = [];
  let resposta: object | Error = {};
  const c = new ConfigServidor({
    pedir: async <T>(rota: string, corpo?: object) => {
      rotas.push(`${rota} ${corpo ? JSON.stringify(corpo) : ''}`);
      if (rota === '/api/config') return { bypass_orquestrador: true } as T;
      if (resposta instanceof Error) throw resposta;
      return resposta as T;
    },
    projeto: () => 'C:\\p',
    chegou: x => void configs.push(x),
    erro: e => void erros.push(e.message),
  });
  const aberto = { permissao: 'default', settings: { verbose: true }, modelo: 'sonnet', effort: 'high' };
  resposta = { ...aberto, arquivo_manda: true, padrao_mudou: true, nao_guardei: 'não guardei' };
  assert.deepEqual(await c.modoAvulso({ tipo: 'claude', modelo: '', effort: '' }, true), {
    ...aberto,
    arquivoManda: true,
  });
  assert.equal(
    rotas[0],
    '/api/ia/claude/abrir {"projeto":"C:\\\\p","modelo":"","effort":"","do_menu":true,"contas":true}',
  );
  await c.pedir();
  assert.deepEqual([configs.length, erros], [2, ['não guardei']]);
  resposta = new ErroHttp(409, 'desligado');
  await assert.rejects(c.modoAvulso({ tipo: 'claude', modelo: '', effort: '' }, true), /desligado/);
  resposta = Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); // sem resposta: nunca em bypass
  assert.deepEqual(
    await c.modoAvulso({ tipo: 'claude', modelo: 'opus', effort: '' }, true),
    soPadrao({ modelo: 'opus', effort: '' }),
  );
});

test('as IAs vêm na ordem do dono, com o Claude marcado se está desligado; config antiga não muda nada', () => {
  const ia = (chave: IaTela['chave']): IaTela => ({ chave, nome: chave, instalada: true, versao: '1', caminho: 'c' });
  const ias = [ia('claude'), ia('codex'), ia('antigravity')];
  const antiga: Config = { bypass_orquestrador: true };
  assert.deepEqual(arrumarIas(ias, null), ias);
  assert.deepEqual(arrumarIas(ias, antiga), ias);
  const r = arrumarIas(ias, { ...antiga, ias_ordem: ['codex', 'claude'], claude_ligado: false });
  assert.deepEqual(
    r.map(i => [i.chave, !!i.desligada]),
    [
      ['codex', false],
      ['claude', true],
      ['antigravity', false],
    ],
  );
});
