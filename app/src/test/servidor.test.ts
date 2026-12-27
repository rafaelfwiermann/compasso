// O lado do app no servidor, com um servidor HTTP falso e processos node.exe de verdade no pty. Roda com: npm test
import { test, TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { Ptys } from '../main/ptys';
import { Tela } from '../main/recarga';
import type { Config, EstadoTela, FalhasTela } from '../comum/ipc';
import type { Comando } from '../main/aberturas';
import { arquivador } from '../main/arquivar';
import { Arvore, estadoTela } from '../main/estado';
import { Falhas } from '../main/falhas';
import { Servidor } from '../main/servidor';

// O "agente": imprime o que recebeu de env e cwd e fica vivo, repetindo de qual abertura é.
const AGENTE = `process.stdout.write('ag='+process.env.COMPASSO_AGENTE+' cwd='+process.cwd()+' fim');setInterval(()=>process.stdout.write(' vez='+process.env.VEZ+';'),15);`;

const vivo = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
let situacao = () => ''; // do último montar(): sem isto, "tempo esgotado" não diz se o processo abriu, morreu ou calou
// 8 s cobre a morte de um processo: quando o fechar do ConPTY não basta, o node-pty só o mata depois de 5 s.
const esperar = async (f: () => boolean, ms = 8000) => {
  for (const fim = Date.now() + ms; Date.now() < fim; await new Promise(r => setTimeout(r, 20))) if (f()) return;
  throw new Error(`tempo esgotado: ${situacao()}`);
};

// Prazos que só vencem quando o teste manda (relogio). Um dia: se escaparem do relógio falso, não vencem sozinhos.
const RESERVA = 86_400_000;
const JUNTAR = RESERVA + 1;

/** Relógio falso só para RESERVA e JUNTAR; os outros prazos (node-pty, esperar) seguem no relógio de verdade. */
function relogio(t: TestContext) {
  const marcar = globalThis.setTimeout;
  const desmarcar = globalThis.clearTimeout;
  const correndo = new Map<unknown, { ms?: number; f: () => void }>();
  t.mock.method(globalThis, 'setTimeout', (f: () => void, ms?: number) => {
    if (ms !== RESERVA && ms !== JUNTAR) return marcar(f, ms);
    const id = {};
    correndo.set(id, { ms, f });
    return id;
  });
  t.mock.method(globalThis, 'clearTimeout', (id?: NodeJS.Timeout) => {
    if (!correndo.delete(id)) desmarcar(id);
  });
  return {
    correndo: (ms: number) => [...correndo.values()].filter(p => p.ms === ms).length,
    vencer: (ms: number) => {
      for (const [id, p] of [...correndo]) if (p.ms === ms && correndo.delete(id)) p.f();
    },
  };
}

async function montar(
  statusOla: (agente: number) => number | Promise<number>,
  // semConfig: servidor antigo, sem /api/config
  {
    semConfig = false,
    semArquivar = false, // servidor antigo, sem a rota de arquivar
    aoAbrir = undefined as object | undefined, // a resposta de /api/ia/claude/abrir; sem ela, servidor antigo
    recusaOrquestrador = '', // a frase de um 409
    orquestradorPausado = false, // o pedido automático acha o orquestrador pausado
    // o que a tela faz ao receber a aba; o padrão é responder na hora
    tela = undefined as ((id: string) => void) | undefined,
    reservaMs = undefined as number | undefined,
    juntarMs = 20,
  } = {},
) {
  const pasta = fs.realpathSync.native(os.tmpdir());
  const comando = (n: number, vez = 1): Comando => ({
    exe: process.execPath,
    args: ['-e', AGENTE],
    env: [`COMPASSO_AGENTE=${n}`, `VEZ=${vez}`],
    cwd: pasta,
  });
  const pedidos: { rota: string; corpo: Record<string, unknown> }[] = [];
  let sse: http.ServerResponse | undefined;
  const arvore: Arvore = { ws: 'ab-cd', nome: 'proj', caminho: pasta, missoes: [] };
  let buscas = 0;
  const olasAcabados: number[] = []; // a conexão fechou: o app já tratou a resposta
  let config: Config = { bypass_orquestrador: true };
  const srv = http.createServer((req, res) => {
    if (req.url!.startsWith('/api/eventos')) {
      sse = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return void res.write(': conectado\n\n');
    }
    if (req.url === '/api/arvore?ws=ab-cd' || req.url!.startsWith('/api/arvore?projeto=')) {
      buscas++;
      return void res.end(JSON.stringify(arvore));
    }
    if (req.url === '/api/ia/claude/abrir' && aoAbrir) return void res.end(JSON.stringify(aoAbrir));
    // a rota é só de POST: ao GET, o Go responde 405; o servidor antigo, 404
    if (['/api/missao/arquivar', '/api/agente/continuar'].includes(req.url!) && req.method === 'GET')
      return void res
        .writeHead(semArquivar ? 404 : 405)
        .end(semArquivar ? '404 page not found\n' : 'Method Not Allowed\n');
    if (req.url?.startsWith('/api/ia/')) return void res.writeHead(404).end('404 page not found\n'); // servidor antigo
    if (req.url === '/api/config' && semConfig) return void res.writeHead(404).end('404 page not found\n');
    if (req.url === '/api/config' && req.method === 'GET') return void res.end(JSON.stringify(config));
    let txt = '';
    req.on('data', d => (txt += d));
    req.on('end', async () => {
      const corpo = JSON.parse(txt);
      pedidos.push({ rota: req.url!, corpo });
      if (req.url === '/interno/ola') req.socket.once('close', () => olasAcabados.push(corpo.agente));
      if (req.url === '/api/config') {
        if ('outro' in corpo) return void res.writeHead(400).end('campo desconhecido: outro\n');
        config = { ...config, ...corpo };
        return void res.end(JSON.stringify(config));
      }
      let status = req.url === '/interno/ola' ? await statusOla(corpo.agente) : 200;
      let r: object = {};
      if (req.url === '/api/orquestrador') {
        // M1 (ou vazio) é o agente 1; qualquer outra missão é a M2, do agente 11
        const missao = ['', 'M1'].includes(corpo.missao) ? 1 : 2;
        const agente = missao === 1 ? 1 : 11;
        r = { ws: 'ab-cd', agente, missao, sessao_nome: missao === 1 ? 'orq' : 'orq2', comando: comando(agente) };
        if (orquestradorPausado) r = { ws: 'ab-cd', missao, pausado: true };
      }
      if (req.url!.startsWith('/api/ajudante/')) status = corpo.agente === 9 ? 409 : 200;
      let erro = 'recusado';
      if (req.url === '/api/orquestrador' && recusaOrquestrador) [status, erro] = [409, recusaOrquestrador];
      if (req.url === '/api/missao/arquivar' && corpo.missao === 'M9') [status, erro] = [409, 'não dá: O1 trabalhando'];
      res.writeHead(status).end(JSON.stringify(status === 200 ? r : { erro }));
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));

  const saida: Record<string, string> = {};
  const saiu: string[] = [];
  const avisos: string[] = [];
  const abas: string[] = [];
  const missoes: number[] = [];
  const erros: string[] = [];
  const ordem: string[] = []; // abas pedidas e processos que saíram, na ordem
  const pids: number[] = [];
  const tamanhos: string[] = [];
  const estados: EstadoTela[] = [];
  const falhas: FalhasTela[] = [];
  const configs: (Config | null)[] = [];
  const usos: string[] = [];
  const ptys = new Ptys({
    dados: (id, d) => (saida[id] = (saida[id] ?? '') + d),
    saiu: (id, codigo) => void (saiu.push(`${id} código ${codigo}`), ordem.push(`saiu ${id}`), void s.saiu(id, codigo)),
  });
  const abrir = ptys.abrir.bind(ptys);
  ptys.abrir = (...a) => {
    const pid = abrir(...a);
    pids.push(pid);
    tamanhos.push(`${a[4]}x${a[5]}`);
    return pid;
  };
  const vistos = new Set<string>(); // ids por que o Servidor perguntou
  const saidaDoPty = ptys.saida.bind(ptys);
  ptys.saida = id => (vistos.add(id), saidaDoPty(id));
  situacao = () => JSON.stringify({ ordem, pids, vivos: ptys.vivos(), saiu, avisos, erros });
  let subidas = 0;
  const s: Servidor = new Servidor({
    porta: (srv.address() as AddressInfo).port,
    subir: async () => void subidas++,
    ptys,
    aba: (id, titulo, missao) => {
      abas.push(titulo);
      missoes.push(missao);
      ordem.push(`aba ${id}`);
      saida[id] = ''; // terminal novo
      if (tela) tela(id);
      else void s.abrirPty(id, 200, 30);
    },
    aviso: (_id, t) => avisos.push(t),
    estado: e => estados.push(e),
    erro: m => erros.push(m),
    config: c => configs.push(c),
    uso: () => usos.push('mudou'),
    falhas: new Falhas(f => falhas.push(f)),
    pausaMs: 20,
    reservaMs,
    juntarMs,
  });
  const evento = (e: object) => sse!.write(`data: ${JSON.stringify(e)}\n\n`);
  // Resolve quando tudo o que evento() mandou antes já foi tratado: o SSE chega em ordem, e o "falhou" de um agente que
  // não existe só faz o Servidor perguntar por ele.
  let marcos = 0;
  const tratados = async () => {
    evento({ tipo: 'falhou', ws: 'marco', agente: ++marcos });
    await esperar(() => vistos.has(`marco-${marcos}`));
  };
  const olas = () => pedidos.filter(p => p.rota === '/interno/ola').map(p => p.corpo);
  const fim = async () => {
    await s.encerrar();
    await ptys.fecharTodos();
    srv.closeAllConnections();
    srv.close();
  };
  return {
    s,
    ptys,
    pasta,
    comando,
    pedidos,
    evento,
    tratados,
    olas,
    olasAcabados,
    saida,
    saiu,
    avisos,
    abas,
    missoes,
    erros,
    ordem,
    pids,
    tamanhos,
    estados,
    falhas,
    configs,
    usos,
    arvore,
    buscas: () => buscas,
    cairSse: () => sse!.end(),
    fim,
    subidas: () => subidas,
  };
}

test('abre com env/cwd do Comando, manda o olá e, ao fechar, encerra e nada fica vivo', async () => {
  const m = await montar(() => 200);
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    const abrir = { tipo: 'abrir', ws: 'ab-cd', agente: 2, sessao_nome: 'aj', comando: m.comando(2) };
    m.evento(abrir);
    m.evento(abrir); // repetido não abre de novo
    await esperar(() => m.olas().length === 2 && Object.values(m.saida).filter(t => t.includes('fim')).length === 2);

    assert.deepEqual(m.abas, ['orq', 'aj']);
    assert.deepEqual(m.missoes, [1, 1]); // evento sem "missao" (servidor antigo): a do orquestrador
    assert.deepEqual(
      m.olas().map(o => [o.ws, o.agente, o.pid]),
      [
        ['ab-cd', 1, m.pids[0]],
        ['ab-cd', 2, m.pids[1]],
      ],
    );
    assert.equal(m.pedidos[0].corpo.terminal, 'app');
    const tudo = Object.values(m.saida).join('\n');
    for (const n of [1, 2]) assert.ok(tudo.includes(`ag=${n} `), tudo);
    assert.ok(tudo.toLowerCase().includes(`cwd=${path.resolve(m.pasta).toLowerCase()}`), tudo);
    assert.ok(m.pids.every(vivo));

    await m.fim();
    assert.equal(m.pedidos.at(-1)!.rota, '/interno/encerrar');
    await esperar(() => !m.pids.some(vivo));
  } finally {
    await m.fim();
  }
});

test('olá recusado mata o processo; 503 sobe o servidor e repete', async () => {
  let n503 = 1;
  const m = await montar(agente => (agente === 1 ? (n503-- > 0 ? 503 : 200) : 410));
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    await esperar(() => m.olas().length === 2);
    assert.equal(m.subidas(), 2); // a do conectar e a do 503

    m.evento({ tipo: 'abrir', ws: 'ab-cd', agente: 2, sessao_nome: 'aj', comando: m.comando(2) });
    await esperar(() => m.saiu.length === 1);
    assert.match(m.avisos.join(), /recusado/);
    await esperar(() => !vivo(m.pids[1]));
    assert.ok(vivo(m.pids[0]));
  } finally {
    await m.fim();
  }
});

type Ag = Arvore['missoes'][number]['agentes'][number];
const ag = (id: number, codigo: string, estado: Ag['estado'], task?: string): Ag => ({
  id,
  codigo,
  estado,
  ...(task ? { papel: 'ajudante', pai: 1, task } : { papel: 'orquestrador' }),
});

test('orquestrador: abrindo até o Claude ficar pronto, e parado desde quando o turno acabou', () => {
  const de = (extra: Partial<Ag>) => {
    const missao = { codigo: 'M1', nome: 'm', agentes: [{ ...ag(1, 'O1', 'vivo'), ...extra }], tasks: [] };
    const { situacao, parado, desde } = estadoTela({ ws: 'ab', nome: 'p', caminho: 'c', missoes: [missao] }, 1)
      .missoes[0].agentes[0];
    return [situacao, parado, desde];
  };
  const hora = { aberto_em: '2026-01-01T10:00:00Z' };
  assert.deepEqual(de(hora), ['trabalhando', undefined, hora.aberto_em], 'trabalhando, ou o servidor antigo');
  assert.deepEqual(de({ ...hora, parado_desde: '2026-01-01T11:00:00Z' }), [
    'trabalhando',
    true,
    '2026-01-01T11:00:00Z',
  ]);
  assert.deepEqual(de({ ...hora, trava: 'abrindo' }), ['abrindo', undefined, '']);
  assert.deepEqual(de({ ...hora, trava: 'incerto' }), ['trabalhando', undefined, hora.aberto_em]);
  assert.deepEqual(de({ estado: 'encerrado', trava: 'abrindo', fim_em: 'f' }), ['encerrado', undefined, 'f']);
});

test('converte a árvore em EstadoTela', () => {
  const e = estadoTela(
    {
      ws: 'ab-cd',
      nome: 'proj',
      caminho: 'C:\\proj',
      missoes: [
        {
          codigo: 'M1',
          nome: 'velha',
          agentes: [{ ...ag(1, 'O1', 'encerrado'), modelo: 'opus', effort: 'high' }],
          tasks: [],
        },
        {
          codigo: 'M2',
          nome: 'nova',
          agentes: [
            ag(2, 'O1', 'vivo'),
            ag(3, 'A1', 'vivo', '001-a'),
            ag(4, 'A2', 'encerrado', '002-b'),
            ag(5, 'A3', 'encerrado', '003-c'),
            ag(6, 'A4', 'falhou', '004-d'),
            ag(7, 'A5', 'abrindo', '005-e'),
            ag(8, 'A6', 'vivo', '004-d'), // 004-d redelegada: o A4 não herda o estado novo
          ],
          tasks: [
            { codigo: '001-a', estado: 'delegada' },
            { codigo: '002-b', estado: 'done' },
            { codigo: '003-c', estado: 'sem_entrega' },
            { codigo: '004-d', estado: 'done' },
            { codigo: '005-e', estado: 'delegada' },
          ],
        },
      ],
    },
    2,
  );
  assert.deepEqual([e.projeto, e.caminho], ['proj', 'C:\\proj']);
  assert.deepEqual(
    e.missoes.map(m => [m.codigo, m.nome, m.atual, m.aberta]),
    [
      ['M1', 'velha', false, false],
      ['M2', 'nova', true, true],
    ],
  );
  assert.deepEqual(
    e.missoes[1].agentes.map(a => [a.codigo, a.situacao]),
    [
      ['O1', 'trabalhando'],
      ['A1', 'trabalhando'],
      ['A2', 'entregou'],
      ['A3', 'falhou'],
      ['A4', 'falhou'],
      ['A5', 'abrindo'],
      ['A6', 'entregou'],
    ],
  );
  assert.deepEqual(e.missoes[0].agentes[0], {
    id: 'abcd-1',
    pai: null,
    codigo: 'O1',
    papel: 'orquestrador',
    situacao: 'encerrado',
    fechado: false,
    task: null,
    modelo: 'opus',
    effort: 'high',
    anterior: false,
    reaberto: false,
    precisa: false,
    pergunta: '',
    desde: '',
    resumo: '',
    prova: null,
  });
  // árvore sem frentes nem perguntas (servidor antigo): listas vazias
  assert.deepEqual([e.missoes[0].frentes, e.missoes[0].perguntas], [[], []]);
  const a1 = e.missoes[1].agentes[1];
  assert.deepEqual([a1.id, a1.pai, a1.task, a1.modelo, a1.effort], ['abcd-3', 'abcd-1', '001-a', '', '']);
});

test('situação do ajudante pelo estado da task, com o processo vivo e encerrado', () => {
  const casos = [
    ['done', 'entregou'],
    ['blocked', 'travou'],
    ['failed', 'falhou'],
    ['sem_entrega', 'falhou'],
  ];
  for (const [estado, situacao] of casos)
    for (const processo of ['vivo', 'encerrado'] as const) {
      const missao = {
        codigo: 'M1',
        nome: 'm',
        agentes: [ag(2, 'A1', processo, 't')],
        tasks: [{ codigo: 't', estado }],
      };
      const e = estadoTela({ ws: 'ab', nome: 'p', caminho: 'c', missoes: [missao] }, 1);
      assert.equal(e.missoes[0].agentes[0].situacao, situacao, `${estado}, ${processo}`);
    }
});

const h = (m: number) => `2026-12-22T12:${String(m).padStart(2, '0')}:00-03:00`;
type Task = Arvore['missoes'][number]['tasks'][number];
const dono = (agentes: Ag[], tasks: Task[] = []) =>
  estadoTela(
    { ws: 'ab', nome: 'p', caminho: 'c', missoes: [{ codigo: 'M1', nome: 'm', agentes, tasks }] },
    1,
  ).missoes[0].agentes.map(a => [a.precisa, a.pergunta, a.desde, a.resumo]);
// ajudante da task t, criado às 12:01 e de pé desde 12:02
const aj = (estado: Ag['estado'], mais: Partial<Ag> = {}, id = 2): Ag => ({
  ...ag(id, 'A1', estado, 't'),
  criado_em: h(1),
  aberto_em: h(2),
  ...mais,
});
const entregue = (estado: string): Task => ({ codigo: 't', estado, resumo: 'r?', entregue_em: h(5) });
const espera = { esperando: true, pergunta: 'qual?', esperando_desde: h(3) };

test('quem espera o dono: diálogo, blocked e blocked reaberto', () => {
  const delegada = [{ codigo: 't', estado: 'delegada' }];
  assert.deepEqual(dono([aj('vivo', espera)], delegada), [[true, 'qual?', h(3), '']]);
  assert.deepEqual(dono([{ ...ag(1, 'O1', 'vivo'), ...espera }]), [[true, 'qual?', h(3), '']]);
  assert.deepEqual(dono([aj('vivo')], delegada), [[false, '', h(2), '']]);
  assert.deepEqual(dono([aj('vivo', { aberto_em: undefined })], delegada), [[false, '', h(1), '']]);
  for (const p of ['vivo', 'encerrado'] as const)
    assert.deepEqual(dono([aj(p)], [entregue('blocked')]), [[true, 'r?', h(5), 'r?']]);

  const reaberto = { reaberto: true, aberto_em: h(9) };
  assert.deepEqual(dono([aj('vivo', reaberto)], [entregue('blocked')]), [[false, '', h(5), 'r?']]);
  assert.deepEqual(dono([aj('abrindo', { aberto_em: undefined })], [entregue('blocked')]), [[false, '', h(5), 'r?']]);
  assert.deepEqual(dono([aj('vivo', { ...reaberto, ...espera })], [entregue('blocked')]), [
    [true, 'qual?', h(3), 'r?'],
  ]);
  // reaberto que entregou blocked de novo volta a precisar
  const denovo = { ...entregue('blocked'), entregue_em: h(10) };
  assert.deepEqual(dono([aj('vivo', reaberto)], [denovo]), [[true, 'r?', h(10), 'r?']]);
});

test('desde e resumo de done, failed, sem_entrega, encerrado e substituído', () => {
  for (const estado of ['done', 'failed'])
    assert.deepEqual(dono([aj('vivo')], [entregue(estado)]), [[false, '', h(5), 'r?']]);
  const fim = { fim_em: h(7) };
  assert.deepEqual(dono([aj('encerrado', fim)], [{ codigo: 't', estado: 'sem_entrega' }]), [[false, '', h(7), '']]);
  assert.deepEqual(dono([aj('encerrado', fim)], [{ codigo: 't', estado: 'delegada' }]), [[false, '', h(7), '']]);

  // o substituto (criado depois da entrega) e o substituído não ficam com a pergunta nem o resumo
  const novo = aj('vivo', { criado_em: h(6), aberto_em: h(6) }, 3);
  assert.deepEqual(dono([aj('encerrado', fim), novo], [entregue('delegada')]), [
    [false, '', h(7), ''],
    [false, '', h(6), ''],
  ]);
});

test('servidor sem os campos novos e texto longo cortado sem partir caractere', () => {
  assert.deepEqual(dono([ag(2, 'A1', 'vivo', 't')], [{ codigo: 't', estado: 'blocked' }]), [[true, '', '', '']]);
  assert.deepEqual(dono([ag(1, 'O1', 'vivo')]), [[false, '', '', '']]);

  const longo = 'é😀'.repeat(3000);
  const [[, pergunta, , resumo]] = dono([aj('vivo')], [{ ...entregue('blocked'), resumo: longo }]);
  assert.equal(pergunta, `${'é😀'.repeat(1999)}é…`);
  assert.equal(resumo, `${'é😀'.repeat(999)}é…`);
});

test('frentes, etapas, perguntas e prova vêm da árvore; etapa estranha e agente ausente não passam', () => {
  const prova = { passaram: 4, falharam: 0, ressalva: true };
  const etapa = { codigo: 'F3.2', nome: 'Ver .md', situacao: 'andando' };
  const e = estadoTela(
    {
      ws: 'ab',
      nome: 'p',
      caminho: 'c',
      missoes: [
        {
          codigo: 'M1',
          nome: 'm',
          agentes: [ag(2, 'A1', 'encerrado', 't'), ag(12, 'A2', 'vivo', 't')],
          tasks: [{ codigo: 't', estado: 'done', prova }],
          frentes: [
            {
              codigo: 'F3',
              nome: 'Arquivos',
              parada: false,
              etapas: [
                { ...etapa, agente: 12 },
                { ...etapa, situacao: 'inventada', agente: 99 },
                { ...etapa, situacao: 'esperando você', nome: 'x'.repeat(600) },
              ],
            },
            { codigo: 'F4', nome: 'vazia', parada: true, etapas: null },
          ],
          perguntas: [
            { codigo: 'P7', texto: 'qual?', vence_em: h(30), por: '' },
            { codigo: 'P8', texto: 'x'.repeat(5000), por: 'dono' },
            { codigo: 'P9', texto: 'cor?', por: 'prazo', so_dono: false, resposta: 'azul', nao_vista: true },
            { codigo: 'P10', texto: 'pago?', por: '', so_dono: true },
            { codigo: 'P11', texto: 'sigo?', por: '', tipo: 'pausa', frente: 'F3' },
            { codigo: 'P12', texto: 'sigo?', por: '', tipo: 'pausa', frente: 'F3 <b>' },
          ],
        },
      ],
    },
    1,
  ).missoes[0];
  assert.deepEqual(e.frentes, [
    {
      codigo: 'F3',
      nome: 'Arquivos',
      parada: false,
      etapas: [
        { ...etapa, agente: 'ab-12' },
        { ...etapa, situacao: 'a fazer', agente: null },
        { ...etapa, situacao: 'esperando você', nome: `${'x'.repeat(499)}…`, agente: null },
      ],
    },
    { codigo: 'F4', nome: 'vazia', parada: true, etapas: [] },
  ]);
  assert.deepEqual(e.perguntas, [
    { codigo: 'P7', texto: 'qual?', vence: h(30), por: '' },
    { codigo: 'P8', texto: `${'x'.repeat(3999)}…`, vence: '', por: 'dono' },
    // só o servidor novo manda os três; sem eles (P7 e P8), a tela fica como antes
    { codigo: 'P9', texto: 'cor?', vence: '', por: 'prazo', soDono: false, naoVista: true, resposta: 'azul' },
    { codigo: 'P10', texto: 'pago?', vence: '', por: '', soDono: true, naoVista: false, resposta: '' },
    { codigo: 'P11', texto: 'sigo?', vence: '', por: '', tipo: 'pausa', frente: 'F3' },
    { codigo: 'P12', texto: 'sigo?', vence: '', por: '', tipo: 'pausa' },
  ]);
  assert.deepEqual(
    e.agentes.map(a => a.prova),
    [null, prova],
  );
});

test('fechado: só com c-close pedido e o processo acabado', () => {
  const agentes: Ag[] = [
    { ...ag(2, 'A1', 'encerrado', '001-a'), fechamento_pedido: true }, // fechado com a task done
    ag(3, 'A2', 'encerrado', '002-b'), // caiu sozinho
    { ...ag(4, 'A3', 'vivo', '003-c'), fechamento_pedido: true }, // ainda vivo
    { ...ag(5, 'A4', 'falhou', '004-d'), fechamento_pedido: true }, // fechado antes de abrir
  ];
  const tasks = [{ codigo: '001-a', estado: 'done' }];
  const e = estadoTela(
    { ws: 'ab', nome: 'p', caminho: 'c', missoes: [{ codigo: 'M1', nome: 'm', agentes, tasks }] },
    1,
  );
  assert.deepEqual(
    e.missoes[0].agentes.map(a => a.fechado),
    [true, false, false, true],
  );
});

test('evento do SSE manda o estado novo; estado igual não é reenviado; reconectar busca de novo', async t => {
  const r = relogio(t);
  const m = await montar(() => 200, { juntarMs: JUNTAR });
  const buscar = async () => {
    await esperar(() => r.correndo(JUNTAR) === 1);
    r.vencer(JUNTAR);
  };
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    await buscar();
    await esperar(() => m.estados.length === 1);
    assert.deepEqual(m.estados[0], { projeto: 'proj', caminho: m.pasta, missoes: [], arquiva: true, pausa: true });

    m.arvore.missoes.push({ codigo: 'M1', nome: 'um', agentes: [ag(1, 'O1', 'vivo')], tasks: [] });
    for (let i = 0; i < 5; i++) m.evento({ tipo: 'vivo', ws: 'ab-cd', agente: 1 });
    await m.tratados();
    assert.equal(r.correndo(JUNTAR), 1); // a rajada virou uma busca
    r.vencer(JUNTAR);
    await esperar(() => m.estados.length === 2);
    assert.equal(m.estados[1].missoes[0].atual, true);

    m.evento({ tipo: 'vivo', ws: 'outro', agente: 1 });
    await m.tratados();
    assert.deepEqual([r.correndo(JUNTAR), m.buscas()], [0, 2]);

    m.evento({ tipo: 'sessao', ws: 'ab-cd', agente: 1 }); // mesma árvore: não reenvia (conferido no fim)
    await buscar();
    await esperar(() => m.buscas() === 3);

    m.arvore.missoes[0].frentes = [{ codigo: 'F1', nome: 'f', parada: false, etapas: [] }];
    m.evento({ tipo: 'sessao', ws: 'ab-cd', agente: 1 });
    await buscar();
    await esperar(() => m.estados.length === 3);
    m.evento({ tipo: 'sessao', ws: 'ab-cd', agente: 1 }); // mesma árvore com frentes: não reenvia
    await buscar();
    await esperar(() => m.buscas() === 5);

    m.arvore.missoes[0].nome = 'renomeada';
    m.cairSse();
    await buscar();
    await esperar(() => m.estados.at(-1)!.missoes[0].nome === 'renomeada');
    // uma busca por vez: um reenvio teria chegado antes deste último estado
    assert.deepEqual(
      m.estados.map(e => [e.missoes[0]?.nome, e.missoes[0]?.frentes.length]),
      [
        [undefined, undefined],
        ['um', 0],
        ['um', 1],
        ['renomeada', 1],
      ],
    );
  } finally {
    await m.fim();
  }
});

test('ajudantes do orquestrador anterior aparecem sob o atual', () => {
  const agentes: Ag[] = [
    { ...ag(1, 'O1', 'encerrado'), anterior: true },
    ag(2, 'O2', 'vivo'),
    { ...ag(3, 'A1', 'vivo', '001-a'), reaberto: true }, // pai: 1, o O1
  ];
  const missoes = [{ codigo: 'M1', nome: 'm', agentes, tasks: [] }];
  const e = estadoTela({ ws: 'ab', nome: 'p', caminho: 'c', missoes }, 1);
  assert.deepEqual(
    e.missoes[0].agentes.map(a => [a.codigo, a.pai, a.anterior, a.reaberto]),
    [
      ['O1', null, true, false],
      ['O2', null, false, false],
      ['A1', 'ab-2', false, true],
    ],
  );
});

test('duas missões abertas ao mesmo tempo, criar missão e recusas viram mensagem para a tela', async () => {
  const m = await montar(() => 200);
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    await m.s.abrirMissao('M2');
    await m.s.criarMissao('Tela nova', 'o objetivo');
    await esperar(() => m.olas().length === 2);
    assert.deepEqual(m.abas, ['orq', 'orq2']); // a M2 já aberta não duplica
    assert.deepEqual(m.missoes, [1, 2]);
    assert.ok(m.pids.every(vivo));
    assert.deepEqual(m.pedidos.filter(p => p.rota === '/api/orquestrador').at(-1)!.corpo, {
      projeto: m.pasta,
      missao: 'Tela nova',
      objetivo: 'o objetivo',
      terminal: 'app',
    });

    await m.s.reabrir('abcd-9');
    await m.s.reabrir('outro-3');
    await m.s.reabrir('abcd-3');
    await m.s.fechar('abcd-9');
    await m.s.fechar('outro-3');
    await m.s.fechar('abcd-3');
    const recusas = ['recusado', 'agente desconhecido: outro-3'];
    assert.deepEqual(m.erros, [...recusas, ...recusas]);
    assert.deepEqual(
      m.pedidos.filter(p => p.rota === '/api/ajudante/fechar').map(p => p.corpo),
      [
        { ws: 'ab-cd', agente: 9 },
        { ws: 'ab-cd', agente: 3 },
      ],
    );
    assert.deepEqual(
      m.pedidos.filter(p => p.rota === '/api/ajudante/reabrir').map(p => p.corpo),
      [
        { ws: 'ab-cd', agente: 9 },
        { ws: 'ab-cd', agente: 3 },
      ],
    );
  } finally {
    await m.fim();
  }
});

test('id encerrado abre de novo; com o pty antigo saindo, espera e não recebe a saída dele', async () => {
  const m = await montar(() => 200);
  const id = 'abcd-2';
  const abrir = (vez: number) =>
    m.evento({ tipo: 'abrir', ws: 'ab-cd', agente: 2, missao: 2, sessao_nome: 'aj', comando: m.comando(2, vez) });
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    abrir(1);
    await esperar(() => !!m.saida[id]?.includes('vez=1;'));

    // o servidor deu por encerrado, o pty ainda não saiu; o "abrir" repetido não duplica
    m.evento({ tipo: 'encerrado', ws: 'ab-cd', agente: 2 });
    abrir(2);
    abrir(2);
    await esperar(() => !!m.saida[id]?.includes('vez=2;'));
    assert.deepEqual(
      m.ordem.filter(o => o.endsWith(id)),
      [`aba ${id}`, `saiu ${id}`, `aba ${id}`],
    );
    assert.ok(!m.saida[id].includes('vez=1;'), m.saida[id]);
    assert.equal(m.pids.length, 3);
    await esperar(() => !vivo(m.pids[1]));
    assert.ok(vivo(m.pids[2]));
    assert.equal(m.missoes.at(-1), 2);

    // já saiu: abre direto
    m.ptys.fechar(id);
    await esperar(() => m.saiu.length === 2);
    abrir(3);
    await esperar(() => !!m.saida[id]?.includes('vez=3;'));
  } finally {
    await m.fim();
  }
});

test('árvore atrasada não fecha o agente vivo, e o "fechado" velho sai antes da aba reaberta', async () => {
  const m = await montar(() => 200);
  const id = 'abcd-2';
  const fechado = () => m.estados.at(-1)?.missoes[0]?.agentes[0].fechado;
  const abrir = () => m.evento({ tipo: 'abrir', ws: 'ab-cd', agente: 2, sessao_nome: 'aj', comando: m.comando(2) });
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    abrir();
    await esperar(() => m.olas().length === 2);
    // a árvore é a de antes da reabertura: c-close pedido e encerrado
    const velho: Ag = { ...ag(2, 'A1', 'encerrado', '001-a'), fechamento_pedido: true };
    m.arvore.missoes.push({ codigo: 'M1', nome: 'um', agentes: [velho], tasks: [] });
    m.evento({ tipo: 'sessao', ws: 'ab-cd', agente: 2 });
    await esperar(() => fechado() === false);

    m.ptys.fechar(id); // o pty saiu: agora o painel pode sair
    await esperar(() => fechado() === true);

    const antes = m.estados.length;
    abrir();
    await esperar(() => m.olas().length === 3);
    assert.equal(m.estados[antes].missoes[0].agentes[0].fechado, false);
    // uma busca por vez: quando a segunda chega, a resposta da primeira já foi tratada
    for (let i = 0; i < 2; i++) {
      const buscas = m.buscas();
      m.evento({ tipo: 'sessao', ws: 'ab-cd', agente: 2 });
      await esperar(() => m.buscas() > buscas);
    }
    assert.equal(fechado(), false);
  } finally {
    await m.fim();
  }
});

test('o olá da abertura velha, recusado depois, não mata o processo reaberto', async () => {
  let recusar = () => {};
  let n = 0;
  const m = await montar(agente =>
    agente === 2 && n++ === 0 ? new Promise<number>(r => (recusar = () => r(410))) : 200,
  );
  const abrir = () => m.evento({ tipo: 'abrir', ws: 'ab-cd', agente: 2, sessao_nome: 'aj', comando: m.comando(2) });
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    abrir();
    await esperar(() => m.olas().length === 2);
    m.evento({ tipo: 'encerrado', ws: 'ab-cd', agente: 2 });
    abrir();
    await esperar(() => m.olas().length === 3);
    recusar();
    await esperar(() => m.olasAcabados.length === 3);
    assert.ok(m.ptys.vivos().includes('abcd-2') && vivo(m.pids[2]));
    assert.deepEqual(m.avisos, []);
  } finally {
    await m.fim();
  }
});

// pedidos a /api/orquestrador: o do_zero de cada um
test('blocked fechado por c-close não precisa do dono; aberto ou caído sozinho precisa', () => {
  const t = [entregue('blocked')];
  for (const p of ['encerrado', 'falhou'] as const)
    assert.deepEqual(dono([aj(p, { fechamento_pedido: true })], t), [[false, '', h(5), 'r?']]);
  // fechamento pedido e processo ainda de pé, ou sem pedido nenhum
  assert.deepEqual(dono([aj('vivo', { fechamento_pedido: true })], t), [[true, 'r?', h(5), 'r?']]);
  assert.deepEqual(dono([aj('encerrado')], t), [[true, 'r?', h(5), 'r?']]);
});

test('fila: o campo da árvore vai à tela só em quem está abrindo, com a hora de entrada', () => {
  const desde = '2026-12-23T10:00:00-03:00';
  const fila = { posicao: 2, motivo: 'processador', desde, demorou: true };
  const [a1, a2, a3] = estadoTela(
    {
      ws: 'ab-cd',
      nome: 'p',
      caminho: 'c',
      missoes: [
        {
          codigo: 'M1',
          nome: 'm',
          agentes: [
            { ...ag(1, 'A1', 'abrindo', '001-a'), fila },
            ag(2, 'A2', 'abrindo', '002-b'), // servidor antigo, ou fora da fila
            { ...ag(3, 'A3', 'vivo', '003-c'), fila },
          ],
          tasks: [],
        },
      ],
    },
    1,
  ).missoes[0].agentes;
  assert.deepEqual(
    [a1.situacao, a1.desde, a1.fila],
    ['abrindo', desde, { posicao: 2, motivo: 'processador', demorou: true }],
  );
  assert.deepEqual([a2.desde, 'fila' in a2, 'fila' in a3], ['', false, false]);
});

test('saiu da fila sem abrir não é falha; sem o campo, como antes', () => {
  const sem = [{ codigo: '002-b', estado: 'sem_entrega' }];
  const tela = (extra: object) =>
    estadoTela(
      {
        ws: 'ab-cd',
        nome: 'p',
        caminho: 'c',
        missoes: [
          {
            codigo: 'M1',
            nome: 'm',
            agentes: [{ ...ag(2, 'A2', 'falhou', '002-b'), fim_em: h(5), fechamento_pedido: true, ...extra }],
            tasks: sem,
          },
        ],
      },
      1,
    ).missoes[0].agentes[0];
  const novo = tela({ nao_abriu: 'dono' });
  assert.deepEqual(
    [novo.situacao, novo.naoAbriu, novo.desde, novo.precisa, novo.fechado],
    ['encerrado', 'dono', h(5), false, true],
  );
  const antigo = tela({});
  assert.deepEqual([antigo.situacao, 'naoAbriu' in antigo], ['falhou', false]);
  // a pasta de quem trabalha numa cópia: só quando vem
  assert.deepEqual([tela({ pasta: 'C:\\cópia' }).pasta, 'pasta' in antigo], ['C:\\cópia', false]);
});

test('fila: abrir agora vai ao servidor, a recusa vira mensagem e o evento na_fila relê a árvore', async () => {
  const m = await montar(() => 200);
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    await m.s.abrirAgora('abcd-2');
    assert.deepEqual(m.pedidos.at(-1), { rota: '/api/ajudante/abrir-agora', corpo: { ws: 'ab-cd', agente: 2 } });
    await m.s.abrirAgora('abcd-9');
    assert.deepEqual(m.erros, ['recusado']);
    await m.tratados();
    const antes = m.buscas();
    m.evento({ tipo: 'na_fila', ws: 'ab-cd', agente: 2 });
    await esperar(() => m.buscas() > antes);
  } finally {
    await m.fim();
  }
});

test('configurações: ida e volta em ordem, e a recusa vira mensagem para a tela', async () => {
  const m = await montar(() => 200);
  try {
    await Promise.all([
      m.s.lerConfig(),
      m.s.mudarConfig({ bypass_orquestrador: false }),
      m.s.mudarConfig({ bypass_orquestrador: true }),
      m.s.mudarConfig({ bypass_orquestrador: false }),
    ]);
    await m.s.lerConfig();
    assert.deepEqual(
      m.configs.map(c => c?.bypass_orquestrador),
      [true, false, true, false, false],
    );
    await m.s.mudarConfig({ outro: 1 } as object);
    assert.deepEqual([m.erros, m.configs.length], [['campo desconhecido: outro'], 5]);
  } finally {
    await m.fim();
  }
});

test('o evento "config" lê a configuração de novo, de qualquer projeto', async () => {
  const m = await montar(() => 200);
  try {
    await m.s.conectar();
    const antes = m.configs.length;
    m.evento({ tipo: 'config', ws: '' });
    await esperar(() => m.configs.length === antes + 1);
  } finally {
    await m.fim();
  }
});

test('servidor antigo sem /api/config: a tela recebe null, sem erro', async () => {
  const m = await montar(() => 200, { semConfig: true });
  try {
    await m.s.lerConfig();
    await m.s.mudarConfig({ bypass_orquestrador: false });
    assert.deepEqual([m.configs, m.erros], [[null, null], []]);
  } finally {
    await m.fim();
  }
});

test('o avulso só usa o que o arquivo manda no projeto escolhido; sem o campo ou sem servidor, abre pela assinatura', async () => {
  for (const semConfig of [false, true]) {
    const m = await montar(() => 200, { semConfig });
    try {
      await m.s.conectar();
      await m.s.partir(m.pasta, '', false);
      const modo = async (arquivo_manda?: Record<string, boolean>) => {
        await m.s.mudarConfig({ bypass_orquestrador: true, arquivo_manda });
        return m.s.modoAvulso({ tipo: 'claude', modelo: 'opus', effort: '' }, true);
      };
      const pasta = m.pasta.toLowerCase();
      const quer = {
        permissao: semConfig ? '' : 'bypassPermissions',
        arquivoManda: false,
        settings: {},
        modelo: 'opus',
        effort: '',
      };
      assert.deepEqual(await modo(), quer); // servidor de antes do campo
      assert.deepEqual(await modo({ 'c:\\outro': true, [pasta]: false }), quer);
      assert.deepEqual(await modo({ [pasta]: true }), { ...quer, arquivoManda: !semConfig });
    } finally {
      await m.fim();
    }
  }
});

test('a linha de status do avulso vem do servidor, no settings de como abrir', async () => {
  const settings = { statusLine: { type: 'command', command: "'C:/n.exe' linha 'http://x'" } };
  const aberto = { permissao: 'default', settings, modelo: 'opus', effort: '' };
  const m = await montar(() => 200, { aoAbrir: { ...aberto, arquivo_manda: false } });
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    assert.deepEqual(await m.s.modoAvulso({ tipo: 'claude', modelo: '', effort: '' }, true), {
      ...aberto,
      arquivoManda: false,
    });
  } finally {
    await m.fim();
  }
});

const abrirAj = (m: Awaited<ReturnType<typeof montar>>, vez = 1) =>
  m.evento({ tipo: 'abrir', ws: 'ab-cd', agente: 2, sessao_nome: 'aj', comando: m.comando(2, vez) });

test('tela que nunca responde: abre pela reserva em 80x24 e manda o olá', async t => {
  const r = relogio(t);
  const m = await montar(() => 200, { tela: () => {}, reservaMs: RESERVA });
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    abrirAj(m);
    await m.tratados();
    assert.deepEqual([r.correndo(RESERVA), m.pids], [2, []]);
    r.vencer(RESERVA);
    await esperar(() => m.olas().length === 2);
    assert.deepEqual(m.tamanhos, ['80x24', '80x24']);
    assert.ok(m.pids.every(vivo));
  } finally {
    await m.fim();
  }
});

test('tela que responde a tempo: a reserva não faz nada', async t => {
  const r = relogio(t);
  const m = await montar(() => 200, { reservaMs: RESERVA });
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    await esperar(() => m.olas().length === 1);
    assert.equal(r.correndo(RESERVA), 0);
    assert.deepEqual([m.tamanhos, m.olas().length, m.avisos], [['200x30'], 1, []]);
  } finally {
    await m.fim();
  }
});

// o 'pty-abrir' como em main/terminais.ts: sessão viva só é redimensionada
test('resposta antes, junto ou depois da reserva: um processo só, redimensionado', async t => {
  const r = relogio(t);
  for (const quando of ['antes', 'junto', 'depois']) {
    const tela = new Tela(
      () => {},
      async () => {},
    );
    const tamanhos: number[][] = [];
    const m = await montar(() => 200, {
      reservaMs: RESERVA,
      tela: id => tela.enviar('aba-abrir', id, 'orq', 1),
    });
    const responder = () => {
      const id = 'abcd-1';
      if (!tela.abrir(id, m.ptys.vivos().includes(id))) return void m.s.abrirPty(id, 120, 40);
      tamanhos.push([120, 40]);
      m.ptys.redimensionar(id, 120, 40);
    };
    try {
      await m.s.conectar();
      await m.s.partir(m.pasta, '', false);
      assert.equal(r.correndo(RESERVA), 1);
      if (quando === 'antes') responder();
      r.vencer(RESERVA);
      if (quando === 'depois') await esperar(() => m.olas().length === 1);
      if (quando !== 'antes') responder();
      await esperar(() => m.olas().length === 1);
      assert.deepEqual(
        [m.tamanhos, tamanhos, m.avisos],
        quando === 'antes' ? [['120x40'], [], []] : [['80x24'], [[120, 40]], []],
        quando,
      );
    } finally {
      await m.fim();
    }
  }
});

test('reserva correndo: "abrir" repetido vale o mais novo; aba cancelada não abre; reaberta abre uma vez', async t => {
  const r = relogio(t);
  const m = await montar(() => 200, { tela: () => {}, reservaMs: RESERVA });
  const id = 'abcd-2';
  // quantas reservas correm e quantos processos já abriram, com os eventos todos tratados
  const contas = async () => {
    await m.tratados();
    return [r.correndo(RESERVA), m.pids.length];
  };
  try {
    await m.s.conectar();
    abrirAj(m, 1);
    abrirAj(m, 2);
    assert.deepEqual(await contas(), [1, 0]);
    r.vencer(RESERVA);
    await esperar(() => !!m.saida[id]?.includes('vez=2;'));

    m.evento({ tipo: 'encerrado', ws: 'ab-cd', agente: 2 });
    m.ptys.fechar(id);
    await esperar(() => m.saiu.length === 1);
    abrirAj(m, 3);
    assert.deepEqual(await contas(), [1, 1]);
    m.evento({ tipo: 'falhou', ws: 'ab-cd', agente: 2 }); // fechado antes de abrir
    assert.deepEqual(await contas(), [0, 1]);

    abrirAj(m, 4);
    assert.deepEqual(await contas(), [1, 1]);
    m.evento({ tipo: 'encerrado', ws: 'ab-cd', agente: 2 });
    abrirAj(m, 5);
    assert.deepEqual(await contas(), [1, 1]);
    r.vencer(RESERVA);
    await esperar(() => !!m.saida[id]?.includes('vez=5;'));
    assert.deepEqual(await contas(), [0, 2]);
  } finally {
    await m.fim();
  }
});

test('fechar o app com a reserva correndo não abre nada', async t => {
  const r = relogio(t);
  const m = await montar(() => 200, { tela: () => {}, reservaMs: RESERVA });
  try {
    await m.s.conectar();
    await m.s.partir(m.pasta, '', false);
    assert.equal(r.correndo(RESERVA), 1);
    await m.s.encerrar();
    assert.deepEqual([r.correndo(RESERVA), m.pids, m.olas()], [0, [], []]);
  } finally {
    await m.fim();
  }
});

test('"fechar_menu" manda um Esc só ao terminal daquele agente', async () => {
  const m = await montar(() => 200);
  const escritos: [string, string][] = [];
  m.ptys.escrever = (id, d) => void escritos.push([id, d]);
  try {
    await m.s.conectar();
    m.evento({ tipo: 'limite', ws: 'ab-cd', agente: 2 });
    m.evento({ tipo: 'fechar_menu', ws: 'ab-cd', agente: 2 });
    await m.tratados();
    assert.deepEqual(escritos, [['abcd-2', '\x1b']]);
  } finally {
    await m.fim();
  }
});

test('os limites das contas são lidos ao assinar, a cada evento "uso" e de novo quando a assinatura volta', async () => {
  const m = await montar(() => 200);
  try {
    await m.s.conectar();
    assert.equal(m.usos.length, 1);
    m.evento({ tipo: 'uso', ws: '' });
    await m.tratados();
    assert.equal(m.usos.length, 2);
    m.cairSse();
    await esperar(() => m.usos.length === 3);
  } finally {
    await m.fim();
  }
});

const missaoNaArvore = (codigo: string, extra: object = {}) => ({
  codigo,
  nome: codigo,
  agentes: [],
  tasks: [],
  ...extra,
});

test('partida com o orquestrador pausado: pede sem tirar da pausa, nada abre e o andamento acaba', async () => {
  const m = await montar(() => 200, { orquestradorPausado: true });
  try {
    await m.s.partir(m.pasta, '', true);
    assert.equal(m.pedidos.find(p => p.rota === '/api/orquestrador')!.corpo.automatico, true);
    assert.deepEqual([m.abas, m.falhas.at(-1)], [[], { itens: [], andamento: null }]);
    assert.ok(m.estados.length, 'a missão é mostrada');
  } finally {
    await m.fim();
  }
});

test('arquivar: a árvore marca a arquivada, o pedido leva o projeto e a recusa vem com a frase do servidor', async () => {
  const m = await montar(() => 200);
  try {
    m.arvore.missoes.push(missaoNaArvore('M1'), missaoNaArvore('M2', { arquivada_em: '2026-12-22T12:00:00-03:00' }));
    await m.s.conectar();
    await m.s.mostrarProjeto();
    const estado = m.estados.at(-1)!;
    assert.equal(estado.arquiva, true);
    assert.deepEqual(
      estado.missoes.map(x => x.arquivada),
      [undefined, true],
    );
    const arquivar = arquivador(m.s, mensagem => m.erros.push(mensagem));
    await arquivar('M2', false);
    assert.deepEqual(m.pedidos.at(-1), {
      rota: '/api/missao/arquivar',
      corpo: { ws: 'ab-cd', missao: 'M2', arquivar: false },
    });
    await arquivar('M9', true);
    assert.deepEqual(m.erros, ['não dá: O1 trabalhando']);
  } finally {
    await m.fim();
  }
});

test('servidor antigo, sem a rota de arquivar: o estado não oferece', async () => {
  const m = await montar(() => 200, { semArquivar: true });
  try {
    await m.s.conectar();
    await m.s.mostrarProjeto();
    assert.equal('arquiva' in m.estados.at(-1)!, false);
  } finally {
    await m.fim();
  }
});

test('partida com todas as missões arquivadas: o estado chega e a caixinha fica vazia', async () => {
  const frase = 'todas as missões deste projeto estão arquivadas: comece uma nova ou desarquive uma';
  const m = await montar(() => 200, { recusaOrquestrador: frase });
  try {
    m.arvore.missoes.push(missaoNaArvore('M1', { arquivada_em: '2026-12-22T12:00:00-03:00' }));
    await m.s.partir(m.pasta, '', false);
    assert.deepEqual(m.falhas.at(-1), { itens: [], andamento: null });
    assert.deepEqual(m.erros, []);
    assert.equal(m.estados.at(-1)!.missoes[0].arquivada, true);
  } finally {
    await m.fim();
  }
});

test('fechado enquanto o servidor abria o orquestrador: o app o encerra, e ele não fica preso até o prazo', async t => {
  const m = await montar(() => 200);
  const pedir = m.s.pedir.bind(m.s);
  t.mock.method(m.s, 'pedir', async (rota: string, ...a: [object?, number?]) => {
    const r = await pedir(rota, ...a);
    if (rota === '/api/orquestrador') m.s.parar(); // o × chegou antes da resposta
    return r;
  });
  try {
    await m.s.partir(m.pasta, 'M1', false);
    assert.deepEqual(m.pedidos.at(-1), { rota: '/api/projeto/fechar', corpo: { ws: 'ab-cd' } });
    assert.deepEqual([m.abas, m.falhas.at(-1)?.itens ?? []], [[], []]);
  } finally {
    await m.fim();
  }
});
