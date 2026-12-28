// A tela "Vamos começar" com um claude.cmd de mentira num usuário temporário: nada é instalado nem lido do dono.
import { test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import { once } from 'node:events';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { EstadoPrimeira, validar } from '../comum/ipc';
import { cuidadosPasta, Primeira, versaoMenor } from '../main/primeira';
import { nodeFalso } from './node-falso';
import { carregar } from './carregar';

type Conectar = ConstructorParameters<typeof Primeira>[0]['conectar'];

// o .cmd repassa %* como o do npm; quem responde é o node
const FALSO = `const { existsSync, readFileSync } = require('fs');
const ha = nome => existsSync(__dirname + '/' + nome);
const args = process.argv.slice(2).join(' ');
if (args === '--version') console.log(readFileSync(__dirname + '/versao.txt', 'utf8'));
else process.exit(args !== 'auth status' ? 7 : ha('conta-ok') ? 0 : ha('conta-muda') ? 9 : 1);
`;

function preparar(
  t: TestContext,
  { projeto = '', semPasta = false, env = {} as NodeJS.ProcessEnv, sumida = '', conectar = undefined as Conectar } = {},
) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'primeira-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const casa = path.join(base, 'João da Silva');
  const bin = path.join(casa, 'meus programas');
  fs.mkdirSync(bin, { recursive: true });
  const estados: EstadoPrimeira[] = [];
  const abertos: { exe: string; args: string[]; env: Record<string, string> }[] = [];
  const preparadas: string[] = [];
  const p = { recusa: '', escolha: '', fechados: 0 };
  const criar = () => {
    const tela: Primeira = new Primeira({
      projeto,
      semPasta,
      sumida,
      conectar,
      arquivo: path.join(casa, 'primeira.json'),
      ptys: {
        abrir: (_id, exe, args, _cwd, _c, _r, e) => abertos.push({ exe, args, env: e! }),
        fechar: id => {
          p.fechados++;
          void tela.saiu(id);
        },
      },
      estado: e => void estados.push(e),
      aba: () => {},
      escolherPasta: async () => p.escolha,
      abrirPagina: () => {},
      preparar: async pasta => {
        if (p.recusa) throw new Error(p.recusa);
        preparadas.push(pasta);
      },
      env: {
        ...{ PATH: bin, USERPROFILE: casa, LOCALAPPDATA: casa, SystemRoot: process.env.SystemRoot },
        ...{ ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, PSModulePath: 'do 7', ...env },
      },
    });
    return tela;
  };
  const instalar = (versao: string, conta = '') => {
    fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "%~dp0claude.js" %*\r\n`);
    fs.writeFileSync(path.join(bin, 'claude.js'), FALSO);
    fs.writeFileSync(path.join(bin, 'versao.txt'), `${versao} (Claude Code)\r\n`);
    if (conta) fs.writeFileSync(path.join(bin, conta), '');
  };
  const agora = () => estados[estados.length - 1];
  const ate = async (f: (e: EstadoPrimeira) => boolean) => {
    for (const fim = Date.now() + 8000; Date.now() < fim; await new Promise(r => setTimeout(r, 10)))
      if (estados.length && f(agora())) return agora();
    throw new Error(`não chegou; último: ${JSON.stringify(agora())}`);
  };
  return { p, casa, bin, estados, abertos, preparadas, criar, instalar, agora, ate };
}
const ID = Primeira.ID;

test('do zero: instala só depois do clique, entra na conta, usa a pasta sugerida e abre', async t => {
  const c = preparar(t);
  const tela = c.criar();
  const abriu = tela.esperar();
  await c.ate(e => e.claude.situacao === 'falta');
  assert.equal(c.agora().conta, 'espera');
  assert.equal(c.abertos.length, 0, 'nada roda sem clique');

  await tela.fazer('instalar');
  await tela.fazer('instalar'); // clique repetido
  tela.abrirPty(ID, 80, 12);
  tela.abrirPty(ID, 80, 12);
  assert.equal(c.abertos.length, 1);
  assert.match(c.abertos[0].exe, /WindowsPowerShell\\v1\.0\\powershell\.exe$/);
  assert.deepEqual(c.abertos[0].args, ['-NoProfile', '-Command', 'irm https://claude.ai/install.ps1 | iex']);
  assert.ok(!('PSModulePath' in c.abertos[0].env));
  assert.deepEqual([c.agora().claude.situacao, c.agora().terminal], ['instalando', 'claude']);
  c.instalar('2.1.357');
  await tela.saiu(ID);
  assert.deepEqual([c.agora().claude.situacao, c.agora().conta, c.agora().terminal], ['pronto', 'fora', '']);

  await tela.fazer('entrar');
  tela.abrirPty(ID, 80, 12);
  assert.deepEqual(c.abertos[1].args, ['auth', 'login']);
  fs.writeFileSync(path.join(c.bin, 'conta-ok'), '');
  await tela.saiu(ID);
  assert.deepEqual([c.agora().conta, c.agora().terminal, c.agora().abrir], ['pronto', '', 'falta']);

  const sugerida = path.join(c.casa, 'Compasso', 'Meu projeto');
  assert.equal(fs.existsSync(sugerida), false, 'a sugerida só nasce no clique');
  await tela.fazer('sugerida');
  assert.ok(fs.statSync(sugerida).isDirectory());
  assert.deepEqual([c.agora().abrir, c.agora().pasta.cuidados], ['pronto', []]);
  await tela.fazer('abrir');
  assert.equal(await abriu, sugerida);
  assert.deepEqual(c.preparadas, [sugerida]);
  assert.equal(fs.existsSync(path.join(c.casa, 'primeira.json')), false);
});

test('a caminho da Home: confere o Claude Code e a conta, e não pede pasta', async t => {
  const c = preparar(t, { semPasta: true });
  const tela = c.criar();
  assert.equal(await tela.conferir(), false, 'sem o Claude Code, a tela aparece');
  const abriu = tela.esperar();
  c.instalar('2.1.357');
  await tela.fazer('procurar');
  assert.deepEqual([c.agora().conta, c.agora().abrir, c.agora().semPasta], ['fora', 'falta', true]);
  fs.writeFileSync(path.join(c.bin, 'conta-ok'), '');
  await tela.fazer('conferir');
  assert.equal(c.agora().abrir, 'pronto');
  await tela.fazer('abrir');
  assert.equal(await abriu, '');
  assert.deepEqual(c.preparadas, [], 'nada é gravado em pasta nenhuma');
  assert.equal(await c.criar().conferir(), true, 'da próxima vez, direto na Home');
});

test('instalação que falha: diz se foi a internet, e deixa tentar de novo ou cancelar', async t => {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as net.AddressInfo;
  const c = preparar(t, { env: { COMPASSO_APP_INSTALADOR: `http://127.0.0.1:${port}/install.ps1` } });
  const tela = c.criar();
  void tela.esperar();
  await c.ate(e => e.claude.situacao === 'falta');
  const tentar = async () => {
    await tela.fazer('instalar');
    tela.abrirPty(ID, 80, 12);
    await tela.saiu(ID);
    return c.agora();
  };
  assert.deepEqual((await tentar()).claude, { situacao: 'falhou', versao: '', motivo: 'saida' });
  assert.equal(c.agora().terminal, 'claude', 'o motivo continua à vista');
  assert.match(c.abertos[0].args[2], /^irm http:\/\/127\.0\.0\.1:\d+\/install\.ps1 \| iex$/);
  s.close();
  await once(s, 'close');
  assert.equal((await tentar()).claude.motivo, 'rede');

  await tela.fazer('instalar');
  tela.abrirPty(ID, 80, 12);
  await tela.fazer('cancelar');
  await c.ate(e => e.claude.situacao === 'falta');
  assert.deepEqual([c.p.fechados, c.agora().terminal], [1, '']);
  await tela.fazer('instalar'); // cancelado antes de a tela pedir o terminal
  await tela.fazer('cancelar');
  await c.ate(e => e.claude.situacao === 'falta');
  assert.equal(c.abertos.length, 3);
});

// um computador ocupado passa do prazo numa tentativa: quem decide é a segunda
test('uma conexão que falha é tentada de novo antes de o app dizer que não conectou', async t => {
  for (const [respostas, motivo] of [
    [[true], 'saida'],
    [[false, true], 'saida'],
    [[false, false], 'rede'],
  ] as const) {
    let tentativas = 0;
    const c = preparar(t, { conectar: async () => respostas[tentativas++] });
    const tela = c.criar();
    void tela.esperar();
    await c.ate(e => e.claude.situacao === 'falta');
    await tela.fazer('instalar');
    tela.abrirPty(ID, 80, 12);
    await tela.saiu(ID);
    assert.deepEqual([c.agora().claude.motivo, tentativas], [motivo, respostas.length], String(respostas));
  }
});

test('o endereço de teste só vale neste computador', async t => {
  for (const ruim of ['http://exemplo.com/x.ps1', 'http://127.0.0.1:80/x; calc', 'http://127.0.0.1:80@mau.com/x']) {
    const c = preparar(t, { env: { COMPASSO_APP_INSTALADOR: ruim } });
    const tela = c.criar();
    void tela.esperar();
    await c.ate(e => e.claude.situacao === 'falta');
    await tela.fazer('instalar');
    tela.abrirPty(ID, 80, 12);
    assert.equal(c.abertos[0].args[2], 'irm https://claude.ai/install.ps1 | iex');
  }
});

test('versão antiga: oferece atualizar; continuou antiga, falhou; nova, segue', async t => {
  const c = preparar(t);
  c.instalar('2.1.99', 'conta-ok');
  const tela = c.criar();
  void tela.esperar();
  await c.ate(e => e.claude.situacao === 'antiga');
  assert.equal(c.agora().conta, 'espera');
  await tela.fazer('atualizar');
  tela.abrirPty(ID, 80, 12);
  assert.deepEqual(c.abertos[0].args, ['update']);
  await tela.saiu(ID);
  assert.deepEqual(c.agora().claude, { situacao: 'falhou', versao: '2.1.99', motivo: 'saida' });
  await tela.fazer('atualizar');
  tela.abrirPty(ID, 80, 12);
  c.instalar('2.1.139');
  await tela.saiu(ID);
  assert.deepEqual([c.agora().claude.situacao, c.agora().conta], ['pronto', 'pronto']);
});

test('já instalado fora do PATH e variável errada', async t => {
  const c = preparar(t);
  const oficial = path.join(c.casa, '.local', 'bin', 'claude.exe');
  fs.mkdirSync(path.dirname(oficial), { recursive: true });
  nodeFalso(oficial); // responde a --version
  const tela = c.criar();
  void tela.esperar();
  const e = await c.ate(x => !['procurando'].includes(x.claude.situacao));
  assert.equal(e.claude.versao, process.versions.node);

  const v = preparar(t, { env: { COMPASSO_APP_CLAUDE: 'C:\\não há\\claude.exe' } });
  const outra = v.criar();
  void outra.esperar();
  await v.ate(x => x.claude.situacao === 'variavel');
  await outra.fazer('instalar');
  assert.equal(v.agora().terminal, '', 'instalar não resolveria');
});

test('conta: login que falha, cancelado e que não responde', async t => {
  const c = preparar(t);
  c.instalar('2.1.357');
  const tela = c.criar();
  void tela.esperar();
  await c.ate(e => e.conta === 'fora');
  await tela.fazer('entrar');
  tela.abrirPty(ID, 80, 12);
  await tela.saiu(ID);
  assert.deepEqual([c.agora().conta, c.agora().terminal], ['falhou', 'conta']);
  await tela.fazer('entrar');
  tela.abrirPty(ID, 80, 12);
  await tela.fazer('cancelar');
  await c.ate(e => e.conta === 'fora' && e.terminal === '');
  await tela.fazer('pular');
  assert.equal(c.preparadas.length, 0, 'sem projeto, não se pula a conta');
  fs.writeFileSync(path.join(c.bin, 'conta-muda'), '');
  await tela.fazer('conferir');
  assert.equal(c.agora().conta, 'duvida');
  await tela.fazer('sugerida');
  assert.equal(c.agora().abrir, 'pronto', 'dúvida não prende: o Claude pede no terminal');
});

test('quem já tem projeto: tudo certo ou Claude mudo, a tela não aparece; sem conta ou sem Claude, aparece', async t => {
  const c = preparar(t, { projeto: 'C:\\meu projeto' });
  assert.equal(await c.criar().conferir(), false, 'sem Claude');
  c.instalar('2.1.357');
  const tela = c.criar();
  assert.equal(await tela.conferir(), false, 'sem conta');
  const abriu = tela.esperar();
  await tela.fazer('escolher');
  await tela.fazer('sugerida');
  assert.equal(c.agora().pasta.caminho, 'C:\\meu projeto', 'a pasta não muda aqui');
  await tela.fazer('pular');
  assert.equal(await abriu, 'C:\\meu projeto');
  c.instalar('sem número', 'conta-ok');
  assert.equal(await c.criar().conferir(), true, 'mudo');
  c.instalar('2.1.357');
  assert.equal(await c.criar().conferir(), true);
  c.instalar('2.1.99');
  assert.equal(await c.criar().conferir(), false, 'antiga');
});

test('pasta: a escolhida volta ao reabrir, cancelar mantém, recusa e sugerida ocupada aparecem', async t => {
  const c = preparar(t, { sumida: 'D:\\foi' });
  c.instalar('2.1.357', 'conta-ok');
  const minha = path.join(c.casa, 'Projeto de ação');
  fs.mkdirSync(minha);
  let tela = c.criar();
  void tela.esperar();
  c.p.escolha = minha;
  await tela.fazer('escolher');
  c.p.escolha = '';
  await tela.fazer('escolher');
  assert.equal(c.agora().pasta.caminho, minha);
  await c.ate(x => x.abrir === 'pronto'); // a primeira abertura termina: os estados dela não se misturam aos da outra

  tela = c.criar(); // fechou e abriu de novo
  c.estados.length = 0;
  void tela.esperar();
  const e = await c.ate(x => x.abrir === 'pronto');
  assert.deepEqual([e.pasta.caminho, e.sumida], [minha, 'D:\\foi']);
  c.p.recusa = 'a pasta não aceita gravar';
  await tela.fazer('abrir');
  assert.deepEqual([c.agora().erro, c.agora().abrir], [c.p.recusa, 'pronto']);

  fs.writeFileSync(path.join(c.casa, 'Compasso'), 'um arquivo no caminho');
  await tela.fazer('sugerida');
  assert.match(c.agora().pasta.erro, /Não consegui criar .*Escolha outra/);
  assert.equal(c.agora().pasta.caminho, minha);

  fs.rmSync(minha, { recursive: true });
  tela = c.criar();
  tela.mandar();
  assert.equal(c.agora().pasta.caminho, '', 'a guardada que sumiu não volta');
  fs.writeFileSync(path.join(c.casa, 'primeira.json'), '{');
  c.criar().mandar();
  assert.equal(c.agora().pasta.caminho, '');
});

test('versões e cuidados com a pasta', () => {
  assert.deepEqual(
    [
      ['2.1.99', '2.1.139'],
      ['2.1.139', '2.1.139'],
      ['2.2.0', '2.1.139'],
      ['1.9.999', '2.1.139'],
      ['2.1.139-beta', '2.1.139'],
      ['3', '2.1.139'],
    ].map(([a, b]) => versaoMenor(a, b)),
    [true, false, false, true, false, false],
  );
  const env = { USERPROFILE: 'C:\\Users\\Ana', SystemRoot: 'C:\\Windows', OneDrive: 'D:\\Nuvem' };
  const casos: [string, string[]][] = [
    ['C:\\', ['raiz']],
    ['c:\\users\\ana', ['usuario']],
    ['C:\\Users', ['usuario']],
    ['C:\\Users\\Ana\\Projeto', []],
    ['C:\\Users\\Ana\\..projeto', []],
    ['C:\\Windows\\Temp\\x', ['windows']],
    ['C:\\Windows antigo', []],
    ['D:\\Nuvem\\p', ['onedrive']],
    ['C:\\Users\\Ana\\OneDrive - Empresa Boa\\Documentos', ['onedrive']],
    ['C:\\Users\\Ana\\OneDrives', []],
  ];
  for (const [pasta, quer] of casos) assert.deepEqual(cuidadosPasta(pasta, env), quer, pasta);
});

test('a página: todo estado tem texto, e todo botão é uma ação que o lado principal aceita', () => {
  const { claude, conta, pasta, abrir } = carregar(
    ['agentes', 'marcas', 'pecas-menu', 'pecas', 'primeira'],
    '{ claude: linhaClaude, conta: linhaConta, pasta: linhaPasta, abrir: textoAbrir }',
    ['window', 'document'],
  )({}, { getElementById: () => null });
  const base: EstadoPrimeira = {
    ...{ novo: true, minimo: '2.1.139', sumida: '', terminal: '', abrir: 'falta', erro: '', conta: 'espera' },
    claude: { situacao: 'falta', versao: '', motivo: '' },
    pasta: { caminho: '', cuidados: [], erro: '' },
    sugerida: { caminho: 'C:\\s', existe: false },
  };
  const linhas = [
    ...['procurando', 'falta', 'variavel', 'mudo', 'antiga', 'instalando', 'atualizando', 'falhou', 'pronto'].flatMap(
      s =>
        ['', 'denovo', 'rede', 'saida'].map(motivo =>
          claude({ ...base, claude: { situacao: s, versao: s === 'antiga' ? '2.1.99' : '', motivo } }),
        ),
    ),
    ...['espera', 'conferindo', 'fora', 'entrando', 'falhou', 'duvida', 'pronto'].flatMap(c =>
      [true, false].map(novo => conta({ ...base, conta: c, novo })),
    ),
    pasta(base),
    pasta({ ...base, pasta: { caminho: 'C:\\', cuidados: ['raiz', 'onedrive', 'usuario', 'windows'], erro: '' } }),
  ];
  for (const l of linhas) {
    assert.ok(l.frase || l.erro, JSON.stringify(l));
    assert.doesNotMatch(JSON.stringify(l), /undefined|null/);
    for (const b of l.botoes) if (b.acao) assert.deepEqual(validar('primeira-fazer', [b.acao]), [b.acao]);
  }
  assert.throws(() => validar('primeira-fazer', ['apagar']), /acao invalida/);
  assert.match(abrir({ ...base, abrir: 'pronto' }), /duas perguntas .* Quem responde é você/);
  // atualizar que falhou volta a atualizar; instalar, a instalar
  const falhou = (versao: string) =>
    claude({ ...base, claude: { situacao: 'falhou', versao, motivo: 'saida' } }).botoes[0].acao;
  assert.deepEqual([falhou(''), falhou('2.1.99')], ['instalar', 'atualizar']);
});
