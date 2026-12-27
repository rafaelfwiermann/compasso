// Dois projetos abertos ao mesmo tempo, com páginas de mentira, um servidor HTTP falso e processos node.exe de verdade: cada
// página só alcança o que é do projeto dela.
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test, type TestContext } from 'node:test';
import { idPainel } from '../main/estado';
import { Gerais } from '../main/gerais';
import { Projeto } from '../main/projeto';
import { paginaFalsa } from './pagina-falsa';

const A = 'aaaa0000-0000-4000-8000-000000000001';
const B = 'bbbb0000-0000-4000-8000-000000000002';
const ORQ = { [A]: idPainel(A, 1), [B]: idPainel(B, 1) };
// repete o que recebe, para se ver em qual terminal a tecla caiu
const ECO = `process.stdin.setRawMode(true);process.stdin.on('data',d=>process.stdout.write('<'+d+'>'));process.stdout.write('pronto');`;
const comando = { exe: process.execPath, args: ['-e', ECO], env: [], cwd: os.tmpdir() };

const esperar = async (oque: string, f: () => boolean) => {
  for (const fim = Date.now() + 8000; Date.now() < fim; await new Promise(r => setTimeout(r, 15))) if (f()) return;
  throw new Error(`não veio: ${oque}`);
};

async function montar(t: TestContext) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'projeto-'));
  for (const ws of [A, B]) fs.mkdirSync(path.join(base, ws)); // a pasta de cada um tem o nome do id dele
  const pedidos: { rota: string; corpo: Record<string, unknown> }[] = [];
  const ouvintes: http.ServerResponse[] = [];
  const ligacoes: string[] = [];
  const navegador: Record<string, unknown[]> = { [A]: [], [B]: [] };
  const deNovo = new Set<string>(); // os projetos em que o servidor manda abrir de novo quem cai
  let config = { bypass_orquestrador: true, projeto_retomar: true };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/api/eventos') {
      ligacoes.push(u.search);
      ouvintes.push(res);
      return void res.writeHead(200).write(': conectado\n\n');
    }
    let txt = '';
    req.on('data', d => (txt += d));
    req.on('end', () => {
      const corpo = JSON.parse(txt || '{}');
      pedidos.push({ rota: u.pathname + u.search, corpo });
      const ok = (r: object) => void res.end(JSON.stringify(r));
      const ws = path.basename(corpo.projeto ?? u.searchParams.get('ws') ?? u.searchParams.get('projeto') ?? '');
      if (u.pathname === '/api/orquestrador')
        return ok({ ws, agente: 1, missao: 1, sessao_nome: 'orq-M1-O1', comando });
      if (u.pathname === '/api/arvore') return ok({ ws, nome: ws.slice(0, 4), caminho: ws, missoes: [] });
      if (u.pathname === '/api/config') return ok((config = { ...config, ...corpo }));
      if (u.pathname === '/interno/ola') return ok({});
      if (u.pathname === '/interno/caiu') return ok({ de_novo: deNovo.has(corpo.ws) });
      res.writeHead(404).end('404 page not found\n');
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  const porta = (srv.address() as AddressInfo).port;
  const abertos: { p: Projeto; pg: ReturnType<typeof paginaFalsa> }[] = [];
  const gerais = new Gerais({
    servidor: { pedir: async () => assert.fail('ninguém pediu os limites') },
    vista: () => abertos[0].pg.pagina,
    buscar: async () => '',
    abrirPasta: async () => '',
    abrirPagina: () => {},
  });
  const criar = async (ws: string) => {
    const pg = paginaFalsa();
    // a tela mede o terminal e pede o processo
    pg.aoMandar((canal, id) => canal === 'aba-abrir' && pg.tela('pty-abrir', id as string, 100, 30));
    const p = new Projeto({
      ...{ ws, nome: ws.slice(0, 4), caminho: path.join(base, ws), pagina: pg.pagina, gerais, porta, versao: '1' },
      ...{ subir: async () => {}, copiar: async () => true, mudou: () => {} },
      abrirJanela: () => assert.fail('ninguém pediu uma janela'),
      irAoProjeto: () => {},
      navegador: {
        ligar: responder => void navegador[ws].push(responder),
        evento: e => (e as { tipo: string }).tipo === 'navegador' && !!navegador[ws].push(e),
        religou: () => {},
        acabou: agente => void navegador[ws].push(agente),
      },
    });
    abertos.push({ p, pg });
    await pg.pagina.carregar('index.html');
    return {
      p,
      pg,
      texto: (id: string) =>
        pg
          .de('pty-dados')
          .filter(([i]) => i === id)
          .map(([, d]) => d)
          .join(''),
    };
  };
  t.after(async () => {
    for (const { p } of abertos) p.parar();
    await Promise.all(abertos.map(({ p }) => p.encerrar()));
    srv.closeAllConnections();
    srv.close();
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const evento = (e: object) => ouvintes.forEach(o => o.write(`data: ${JSON.stringify(e)}\n\n`));
  return { pedidos, evento, gerais, deNovo, ligacoes, navegador, a: await criar(A), b: await criar(B), ouvintes };
}

test('a página de um projeto não alcança nada de outro', async t => {
  const m = await montar(t);
  await m.a.p.partir({ missao: 'M1', retomar: true });
  await m.b.p.partir({ missao: 'M1', retomar: true });
  await esperar('os dois terminais', () => [m.a.texto(ORQ[A]), m.b.texto(ORQ[B])].every(s => /pronto/.test(s)));

  // o ajudante delegado em B abre só em B, e uma vez, com os dois ouvindo
  m.evento({ tipo: 'abrir', ws: B, agente: 2, sessao_nome: 'aj-M1-A2', missao: 1, comando });
  await esperar('o ajudante de B', () => /pronto/.test(m.b.texto(idPainel(B, 2))));
  assert.deepEqual(
    m.a.pg.de('aba-abrir').map(([id]) => id),
    [ORQ[A]],
  );
  assert.deepEqual(
    m.b.pg.de('aba-abrir').map(([id]) => id),
    [ORQ[B], idPainel(B, 2)],
  );

  m.b.pg.tela('avulso-abrir', { tipo: 'terminal', modelo: '', effort: '', missao: '' });
  await esperar('o avulso de B', () => m.b.p.avulsosVivos() === 1);
  const antes = m.pedidos.length;
  const { tela } = m.a.pg;
  tela('pty-escrever', ORQ[B], 'invadi');
  tela('pty-abrir', ORQ[B], 50, 10);
  tela('pty-redimensionar', ORQ[B], 50, 10);
  tela('avulso-fechar', 'v1');
  tela('agente-fechar', ORQ[B]);
  tela('agente-reabrir', ORQ[B]);
  tela('agente-abrir-agora', ORQ[B]);
  tela('sessao-recomecar', ORQ[B]);
  tela('conversa-ver', ORQ[B]);
  tela('conversa-interromper', ORQ[B]);
  tela('conversa-enviar', 1, ORQ[B], [{ texto: 'invadi', colado: false }]);
  tela('conversa-copiar', ORQ[B], false);
  tela('imagens-guardar', ORQ[B], [{ nome: 'x.png', dados: new Uint8Array([1]) }]);
  await esperar('as recusas em A', () => m.a.pg.de('imagens-guardadas').length > 0 && m.a.pg.de('erro').length >= 4);
  // a tecla certa em cada um prova que a errada não chegou a nenhum
  m.b.pg.tela('pty-escrever', ORQ[B], 'daqui');
  await esperar('a tecla de B', () => m.b.texto(ORQ[B]).includes('<daqui>'));
  assert.ok(!m.b.texto(ORQ[B]).includes('invadi') && !m.a.texto(ORQ[A]).includes('invadi'));
  assert.equal(m.b.p.vivos().length, 3);
  // conversa-ver de um id que não é dela não pode virar pedido sobre B
  // a árvore é o próprio B que relê, um pouco depois de cada evento dele
  const sobreB = m.pedidos.slice(antes).filter(p => JSON.stringify(p).includes(B) && !p.rota.startsWith('/api/arvore'));
  assert.deepEqual(sobreB, []);
});

test('o servidor sabe dos Codex abertos: quando um abre e quando ele volta, só com os que estão de pé', async t => {
  const m = await montar(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-'));
  // um cmd.exe no lugar ignora os argumentos e fica aberto; só ele no PATH, para o Codex da máquina nunca abrir
  fs.copyFileSync(path.join(process.env.SystemRoot!, 'System32', 'cmd.exe'), path.join(dir, 'codex.exe'));
  const antes = process.env.PATH;
  process.env.PATH = dir;
  t.after(async () => {
    process.env.PATH = antes;
    await m.a.p.encerrar();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const contados = () => m.pedidos.filter(p => p.rota === '/api/ia/codex/abertos').map(p => p.corpo);
  const pids = () => contados().map(c => c.pids as number[]);
  await m.a.p.partir({ missao: '', retomar: false });
  const abrir = () => m.a.pg.tela('avulso-abrir', { tipo: 'codex', modelo: '', effort: '', missao: '' });
  abrir();
  await esperar('o primeiro', () => contados().length === 1);
  abrir();
  await esperar('o segundo', () => contados().length === 2);
  assert.equal(contados()[0].projeto, m.a.p.caminho);
  const [[um], dois] = pids();
  assert.ok(um > 0 && dois.length === 2 && dois[0] === um);

  m.a.pg.tela('avulso-fechar', 'v1');
  m.ouvintes[0].destroy(); // o servidor caiu e voltou
  await esperar('a lista de novo', () => contados().length === 3);
  assert.deepEqual(pids()[2], [dois[1]]);
  assert.deepEqual(m.a.pg.de('erro'), []); // servidor antigo, sem a rota: nada na tela
});

test('o login do Claude abre só no projeto que pediu, na pasta do usuário; a resposta vem depois da config', async t => {
  const m = await montar(t);
  const falso = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-')), 'claude.cmd');
  fs.writeFileSync(falso, '@echo [%CD%] %*\r\n');
  const antes = process.env.COMPASSO_APP_CLAUDE;
  process.env.COMPASSO_APP_CLAUDE = falso;
  t.after(() => {
    if (antes === undefined) delete process.env.COMPASSO_APP_CLAUDE;
    else process.env.COMPASSO_APP_CLAUDE = antes;
    fs.rmSync(path.dirname(falso), { recursive: true, force: true });
  });
  m.b.pg.tela('ia-claude', 1, { tipo: 'entrar' });
  await esperar('o login em B', () => m.b.texto('v1').includes('"auth" "login"'));
  assert.ok(m.b.texto('v1').includes(`[${process.env.USERPROFILE}]`), m.b.texto('v1'));
  assert.deepEqual(m.b.pg.de('ia-claude'), [[1, { pedido: 'entrar', ok: true }]]);
  assert.deepEqual([m.a.pg.de('aba-abrir'), m.a.pg.de('ia-claude')], [[], []]);

  // a config com a lista nova demora a chegar à página: a resposta espera por ela
  let chegar = () => {};
  const pg = paginaFalsa();
  m.gerais.ligar(pg.pagina, {
    servidor: {
      ws: () => '',
      pedir: async <T>() => ({}) as T,
      lerConfig: async () => m.gerais.configurou(null),
      mudarConfig: async () => {},
    },
    config: () => new Promise<void>(ok => (chegar = ok)),
    comandoIa: async () => {},
  });
  pg.tela('ia-claude', 2, { tipo: 'modelos', mudanca: { padrao: 'opus' } });
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(pg.de('ia-claude'), []);
  chegar();
  await esperar('a resposta', () => pg.de('ia-claude').length === 1);
  m.gerais.soltar(pg.pagina);
});

test('a configuração mudada num projeto chega aos dois; fechar um não encosta no outro', async t => {
  const m = await montar(t);
  await m.a.p.partir({ missao: '', retomar: false }); // só mostra: nenhum processo
  await m.b.p.partir({ missao: 'M1', retomar: true });
  await esperar('o terminal de B', () => /pronto/.test(m.b.texto(ORQ[B])));
  assert.deepEqual([m.a.p.vivos(), m.a.pg.de('estado').length > 0], [[], true]);
  assert.ok(!m.pedidos.some(p => p.rota === '/api/orquestrador' && String(p.corpo.projeto).endsWith(A)));

  m.a.pg.tela('config-mudar', { projeto_retomar: false });
  await esperar('a config em B', () => m.b.pg.de('config').some(([c]) => c?.projeto_retomar === false));

  m.a.p.parar();
  await m.a.p.encerrar();
  m.b.pg.tela('pty-escrever', ORQ[B], 'segue');
  await esperar('B responde', () => m.b.texto(ORQ[B]).includes('<segue>'));
});

test('quem cai ao abrir segue abrindo só no projeto dele, e volta nele com a chave nova', async t => {
  const m = await montar(t);
  for (const ws of [A, B]) m.deNovo.add(ws);
  await m.a.p.partir({ missao: '', retomar: false });
  await m.b.p.partir({ missao: '', retomar: false });
  const abrir = (ws: string, codigo: string, env: string[] = []) =>
    m.evento({
      ...{ tipo: 'abrir', ws, agente: 2, sessao_nome: 'aj-M1-A2', missao: 1 },
      comando: { ...comando, args: ['-e', codigo], env },
    });
  const [emA, emB] = [idPainel(A, 2), idPainel(B, 2)];
  const cai = 'process.exit(1)';
  abrir(A, cai);
  abrir(B, cai);
  await esperar('as duas quedas', () => /abre de novo/.test(m.a.texto(emA)) && /abre de novo/.test(m.b.texto(emB)));
  const quedas = m.pedidos
    .filter(p => p.rota === '/interno/caiu')
    .map(p => [p.corpo.ws, p.corpo.codigo, p.corpo.digitou]);
  assert.deepEqual(quedas.sort(), [
    [A, 1, false],
    [B, 1, false],
  ]);
  const falhou = (x: typeof m.a) => x.pg.de('falhas').some(([f]) => f.itens.length > 0);
  for (const x of [m.a, m.b]) assert.deepEqual([x.pg.de('pty-saiu'), falhou(x)], [[], false]);

  m.evento({ tipo: 'encerrado', ws: A, agente: 2 });
  abrir(A, `console.log('de volta', process.env.COMPASSO_CHAVE);${ECO}`, ['COMPASSO_CHAVE=nova']);
  await esperar('a segunda vez em A', () => /de volta nova/.test(m.a.texto(emA)));
  assert.deepEqual([m.a.p.vivos(), m.b.p.vivos()], [[emA], []]);

  m.deNovo.clear();
  abrir(B, cai);
  await esperar('a falha em B', () => falhou(m.b) && m.b.pg.de('pty-saiu').length === 1);
  assert.deepEqual([m.a.pg.de('pty-saiu'), falhou(m.a)], [[], false]);
});

test('o que o dono digitou no terminal vai junto da queda', async t => {
  const m = await montar(t);
  await m.a.p.partir({ missao: '', retomar: false });
  const codigo = `process.stdin.setRawMode(true);process.stdin.on('data',()=>process.exit(1));process.stdout.write('pronto')`;
  m.evento({
    ...{ tipo: 'abrir', ws: A, agente: 2, sessao_nome: 'aj-M1-A2', missao: 1 },
    comando: { ...comando, args: ['-e', codigo] },
  });
  await esperar('o terminal', () => /pronto/.test(m.a.texto(idPainel(A, 2))));
  m.a.pg.tela('pty-escrever', idPainel(A, 2), 'x');
  await esperar('o relato', () => m.pedidos.some(p => p.rota === '/interno/caiu' && p.corpo.digitou === true));
});

test('o navegador dos agentes: a ligação diz de que projeto é, o pedido só chega a ele, e o processo que sai é avisado', async t => {
  const m = await montar(t);
  await m.a.p.partir({ missao: 'M1', retomar: true });
  await m.b.p.partir({ missao: 'M1', retomar: true });
  await esperar('os dois terminais', () => [m.a.texto(ORQ[A]), m.b.texto(ORQ[B])].every(s => /pronto/.test(s)));
  assert.deepEqual(m.ligacoes.sort(), [`?navegador=${A}`, `?navegador=${B}`]);
  const pedido = { tipo: 'navegador', ws: B, agente: 1, pedido: { n: 1, acao: 'ler' } };
  m.evento(pedido);
  await esperar('o pedido em B', () => m.navegador[B].length === 2);
  assert.deepEqual([m.navegador[A].length, m.navegador[B][1]], [1, pedido]);
  await (m.navegador[B][0] as (r: object) => Promise<unknown>)({ n: 1, texto: 'lido' }).catch(() => {});
  // outro pedido entra depois da resposta: a releitura da árvore, que vem um pouco depois de um evento
  const arvores = () => m.pedidos.filter(p => p.rota.startsWith('/api/arvore')).length;
  const antes = arvores();
  m.evento({ tipo: 'encerrado', ws: A, agente: 9 });
  await esperar('a árvore de A', () => arvores() > antes);
  const respostas = m.pedidos.filter(p => p.rota === '/api/navegador/resposta');
  assert.deepEqual(
    respostas.map(p => p.corpo),
    [{ n: 1, texto: 'lido' }],
  );
  // um avulso, cujo id também acaba em número, não é agente nenhum
  m.a.pg.tela('avulso-abrir', { tipo: 'terminal', modelo: '', effort: '', missao: '' });
  await esperar('o avulso de A', () => m.a.p.avulsosVivos() === 1);
  await Promise.all([m.a.p.encerrar(), m.b.p.encerrar()]);
  await esperar('o fim dos processos', () => [A, B].every(ws => m.navegador[ws].includes(1)));
  assert.deepEqual([m.navegador[A].slice(1), m.navegador[B].slice(2)], [[1], [1]]);
});
