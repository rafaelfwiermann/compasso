// Do que não abre ao item da caixinha, e do botão ao terminal aberto uma vez só: um servidor HTTP falso e terminais de
// mentira, que saem quando o teste manda. Roda com: npm test
import { test, TestContext } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { FalhasTela, PedidoAvulso } from '../comum/ipc';
import { Avulsos, soPadrao } from '../main/avulsos';
import { Falhas } from '../main/falhas';
import type { Ptys } from '../main/ptys';
import { Servidor } from '../main/servidor';
import { apagarPasta } from './apagar-pasta';

const ate = async (f: () => boolean, oque: string) => {
  for (let i = 0; i < 1000; i++, await new Promise(r => setTimeout(r, 5))) if (f()) return;
  throw new Error(`não aconteceu: ${oque}`);
};

/** Terminais sem processo. falta: o que o abrir lança. */
function terminais() {
  const vivos = new Map<string, () => void>();
  const pendentes = new Map<string, Promise<void>>();
  const p = {
    abertos: [] as string[],
    falta: '',
    saiu: (() => {}) as (id: string, codigo: number) => void,
    abrir(id: string) {
      if (p.falta) throw new Error(p.falta);
      p.abertos.push(id);
      pendentes.set(id, new Promise(r => vivos.set(id, r)));
      return p.abertos.length;
    },
    sair(id: string, codigo: number) {
      const fim = vivos.get(id);
      vivos.delete(id);
      pendentes.delete(id);
      fim?.();
      p.saiu(id, codigo);
    },
    fechar: (id: string) => vivos.has(id) && p.sair(id, 1),
    vivos: () => [...vivos.keys()],
    saida: (id: string) => pendentes.get(id),
  };
  return p;
}

type Resposta = [status: number, corpo: object];
async function montar(t: TestContext) {
  const comando = { exe: process.execPath, args: [], env: null, cwd: os.tmpdir() };
  const aberto = { ws: 'ab', agente: 1, missao: 1, sessao_nome: 'orq', comando };
  const s = {
    orquestrador: (() => [200, aberto]) as (corpo: { do_zero?: boolean }) => Resposta,
    reabrir: (() => [200, {}]) as () => Resposta,
    ola: (() => [200, {}]) as () => Resposta,
    caiu: (() => [200, {}]) as () => Resposta,
    agentes: [] as object[],
    tasks: [] as object[],
    prender: false, // a próxima árvore fica no ar, como estava quando foi pedida, até o soltar()
    soltar: undefined as (() => void) | undefined,
  };
  const pedidos: string[] = [];
  let sse: http.ServerResponse | undefined;
  const srv = http.createServer((req, res) => {
    if (req.url!.startsWith('/api/eventos')) return void (sse = res).writeHead(200).write(': oi\n\n');
    if (req.url === '/api/missao/arquivar') return void res.writeHead(405).end();
    if (req.url!.startsWith('/api/arvore')) {
      const missoes = [{ codigo: 'M1', nome: 'm', agentes: s.agentes, tasks: s.tasks }];
      const arvore = JSON.stringify({ ws: 'ab', nome: 'proj', caminho: 'c', missoes });
      if (!s.prender) return void res.end(arvore);
      s.prender = false;
      return void (s.soltar = () => res.end(arvore));
    }
    let txt = '';
    req.on('data', d => (txt += d));
    req.on('end', () => {
      pedidos.push(req.url!);
      const [status, corpo] =
        req.url === '/api/orquestrador'
          ? s.orquestrador(JSON.parse(txt))
          : req.url === '/api/ajudante/reabrir'
            ? s.reabrir()
            : req.url === '/interno/ola'
              ? s.ola()
              : req.url === '/interno/caiu'
                ? s.caiu()
                : ([200, {}] as Resposta);
      res.writeHead(status).end(JSON.stringify(corpo));
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  let tela: FalhasTela = { itens: [], andamento: null };
  const andamentos: string[] = [];
  const falhas = new Falhas(f => {
    tela = f;
    if (f.andamento) andamentos.push(`${f.andamento.feitos + 1} de ${f.andamento.total}`);
  });
  const ptys = terminais();
  const erros: string[] = [];
  const noLog: string[] = [];
  const abas: string[] = [];
  const rede = { fora: false };
  const servidor: Servidor = new Servidor({
    porta: (srv.address() as AddressInfo).port,
    subir: async () => {
      if (rede.fora) throw new Error('nucleo: porta ocupada');
    },
    ptys: ptys as unknown as Ptys,
    falhas,
    aba: id => {
      abas.push(id);
      void servidor.abrirPty(id, 80, 24);
    },
    aviso: () => {},
    estado: () => {},
    erro: (m, log = m) => (erros.push(m), noLog.push(log)),
    pausaMs: 5,
    firmeMs: 20,
    juntarMs: 1,
  });
  ptys.saiu = (id, codigo) => void servidor.saiu(id, codigo);
  t.after(async () => {
    await servidor.encerrar(200);
    srv.closeAllConnections();
    srv.close();
  });
  const itens = () => tela.itens.map(i => `${i.chave} ${i.acao}${i.tentando ? ' tentando' : ''}`);
  return {
    s,
    servidor,
    falhas,
    ptys,
    erros,
    noLog,
    abas,
    pedidos,
    rede,
    itens,
    tela: () => tela,
    motivo: () => tela.itens[0]?.motivo ?? '',
    andamentos,
    andamento: () => tela.andamento,
    evento: (e: object) => sse!.write(`data: ${JSON.stringify(e)}\n\n`),
    cair: () => sse!.destroy(),
    sumiu: () => ate(() => !tela.itens.length, `a caixinha vazia: ${itens().join()}`),
    comando,
  };
}

test('partida: conta servidor e orquestrador, e some quando os dois abrem', async t => {
  const m = await montar(t);
  await m.servidor.partir('C:/proj', '', false);
  await ate(() => !m.andamento(), 'fim do andamento');
  assert.deepEqual([...new Set(m.andamentos)], ['1 de 2', '2 de 2']);
  assert.deepEqual([m.itens(), m.ptys.abertos], [[], ['ab-1']]);
});

test('servidor fora do ar na partida: a janela fica, e o botão continua de onde parou, uma vez só', async t => {
  const m = await montar(t);
  m.rede.fora = true;
  await m.servidor.partir('C:/proj', '', false);
  assert.deepEqual([m.itens(), m.andamento()], [['servidor tentar'], null]);
  await m.falhas.tentar('servidor');
  assert.deepEqual(m.itens(), ['servidor tentar']);
  m.rede.fora = false;
  await Promise.all([m.falhas.tentar('servidor'), m.falhas.tentar('servidor')]);
  await m.sumiu();
  await ate(() => m.pedidos.includes('/interno/ola'), 'olá');
  assert.deepEqual(m.ptys.abertos, ['ab-1']);
});

test('servidor que cai com o app aberto: um item só, que some quando ele volta sozinho', async t => {
  const m = await montar(t);
  await m.servidor.partir('C:/proj', '', false);
  m.rede.fora = true;
  m.cair();
  await ate(() => m.itens().length > 0, 'a queda aparecer');
  assert.deepEqual(m.itens(), ['servidor tentar']);
  m.rede.fora = false;
  await m.sumiu();
  assert.deepEqual(m.ptys.abertos, ['ab-1']);
});

test('programa que não abre: o botão usa o mesmo comando, sem pedir outro ao servidor que ainda espera', async t => {
  const m = await montar(t);
  m.ptys.falta = 'error code: 5';
  await m.servidor.partir('C:/proj', '', false);
  await ate(() => m.itens().length > 0, 'a falha');
  assert.deepEqual([m.itens(), m.andamento()], [['ab-1 tentar'], null]);
  await m.falhas.tentar('ab-1');
  await ate(() => m.itens()[0] === 'ab-1 tentar', 'falhar de novo');
  m.ptys.falta = '';
  await Promise.all([m.falhas.tentar('ab-1'), m.falhas.tentar('ab-1')]);
  await m.sumiu();
  assert.deepEqual(m.ptys.abertos, ['ab-1']);
  assert.equal(m.pedidos.filter(p => p === '/api/orquestrador').length, 1);
});

test('orquestrador de que o servidor já desistiu reabre por inteiro', async t => {
  const m = await montar(t);
  m.ptys.falta = 'error code: 5';
  await m.servidor.partir('C:/proj', '', false);
  await ate(() => m.itens().length > 0, 'a falha');
  m.s.agentes = [{ id: 1, codigo: 'O1', papel: 'orquestrador', estado: 'falhou' }];
  const antes = m.pedidos.length;
  m.evento({ tipo: 'falhou', ws: 'ab', agente: 1 });
  m.evento({ tipo: 'abrir', ws: 'ab', agente: 7, sessao_nome: 'marco', comando: m.comando }); // chega depois do de cima
  await ate(() => m.itens().length === 2, 'o evento de trás');
  assert.equal(m.pedidos.length, antes);
  m.ptys.falta = '';
  await m.falhas.tentar('ab-1');
  await ate(() => !m.falhas.tem('ab-1'), 'abrir');
  assert.equal(m.pedidos.filter(p => p === '/api/orquestrador').length, 2);
});

test('processo que sai na hora vira falha; o que o app ou o dono fecham, não', async t => {
  const m = await montar(t);
  await m.servidor.partir('C:/proj', '', false);
  await ate(() => m.pedidos.includes('/interno/ola'), 'olá');
  m.ptys.sair('ab-1', 1);
  await ate(() => m.itens().length > 0, 'a falha'); // antes, pergunta ao servidor se ele abre de novo
  assert.deepEqual(m.itens(), ['ab-1 tentar']);
  assert.match(m.motivo(), /fechou logo em seguida/);
  await ate(() => !m.andamento(), 'olá respondido');
  await m.falhas.tentar('ab-1');
  await m.sumiu();
  assert.deepEqual(m.ptys.abertos, ['ab-1', 'ab-1']);

  m.evento({ tipo: 'abrir', ws: 'ab', agente: 2, sessao_nome: 'aj', comando: m.comando });
  await ate(() => m.ptys.vivos().includes('ab-2'), 'o ajudante');
  await m.servidor.fechar('ab-2');
  m.ptys.sair('ab-2', 1);
  assert.deepEqual(m.itens(), []);
});

test('olá recusado fecha o terminal e diz por quê, sem trocar o motivo pelo da saída que ele causou', async t => {
  const m = await montar(t);
  m.s.ola = () => [410, { erro: 'duplicado' }];
  await m.servidor.partir('C:/proj', '', false);
  await ate(() => m.itens().length > 0, 'a falha');
  assert.match(m.motivo(), /não aceitou este terminal/);
  assert.deepEqual(m.ptys.vivos(), []);
});

test('conversa do orquestrador perdida: nada começa do zero sem o botão; a recusa comum é só recado', async t => {
  const m = await montar(t);
  const abrir = m.s.orquestrador;
  const zero: unknown[] = [];
  m.s.orquestrador = c => {
    zero.push(c.do_zero);
    return c.do_zero ? abrir(c) : [409, { erro: 'a conversa do O1 não existe mais: não achei x' }];
  };
  await m.servidor.partir('C:/proj', '', false);
  assert.deepEqual([m.itens(), m.ptys.abertos], [['missao: do-zero'], []]);
  m.falhas.fechar('missao:');
  await m.servidor.abrirMissao('M1');
  assert.deepEqual(m.itens(), ['missao:M1 do-zero']);
  await m.falhas.tentar('missao:M1');
  await m.sumiu();
  assert.deepEqual([zero, m.ptys.abertos], [[undefined, undefined, true], ['ab-1']]);

  m.s.orquestrador = () => [409, { erro: 'a M1 já tem O1 vivo' }];
  await m.servidor.abrirMissao('M1');
  assert.deepEqual([m.itens(), m.erros], [[], ['a M1 já tem O1 vivo']]);

  // a da conta: a tela lê o nome, e o app.log, o id
  const da = (conta: string) => `a conversa do O1 é da conta ${conta}, que foi tirada`;
  m.s.orquestrador = () => [409, { erro: da('Pessoal'), erro_log: da('claude-2-7f3a') }];
  await m.servidor.abrirMissao('M1');
  assert.deepEqual([m.erros.at(-1), m.noLog.at(-1)], [da('Pessoal'), da('claude-2-7f3a')]);
});

test('já abriu por outro caminho quando o dono tenta de novo: o item some, sem recado', async t => {
  const m = await montar(t);
  await m.servidor.partir('C:/proj', '', false);
  const abrir = m.s.orquestrador;
  m.s.orquestrador = () => [400, { erro: 'disco cheio' }];
  await m.servidor.abrirMissao('M2');
  assert.deepEqual(m.itens(), ['missao:M2 tentar']);
  m.s.orquestrador = () => [409, { erro: 'a M2 já tem O1 vivo' }];
  await m.falhas.tentar('missao:M2');
  assert.deepEqual([m.itens(), m.erros], [[], []]);
  m.s.orquestrador = abrir;
});

test('ajudante: conversa perdida manda ao orquestrador e fica mesmo fechado; o que o servidor não abriu aparece', async t => {
  const m = await montar(t);
  const aj = { id: 3, codigo: 'A1', papel: 'ajudante', task: '001-x', estado: 'encerrado', fechamento_pedido: true };
  m.s.agentes = [aj];
  await m.servidor.partir('C:/proj', '', false);
  m.s.reabrir = () => [409, { erro: 'A1 não tem conversa gravada para continuar' }];
  await m.servidor.reabrir('ab-3');
  assert.deepEqual(m.itens(), ['ab-3 orquestrador']);

  // na fila, o servidor não conseguiu abrir: o app só sabe pelo evento e pela árvore
  m.s.agentes = [
    aj,
    { ...aj, id: 4, codigo: 'A2', estado: 'falhou', fechamento_pedido: false },
    { ...aj, id: 5, codigo: 'A3', estado: 'falhou', fechamento_pedido: false, nao_abriu: 'dono' },
  ];
  m.evento({ tipo: 'falhou', ws: 'ab', agente: 5 });
  m.evento({ tipo: 'falhou', ws: 'ab', agente: 4 });
  await ate(() => m.falhas.tem('ab-4'), 'o A2');
  assert.deepEqual(m.itens(), ['ab-3 orquestrador', 'ab-4 tentar']);
  // fechado por c-close: ninguém mais espera por ele
  m.s.agentes = [aj, { ...aj, id: 4, codigo: 'A2', estado: 'falhou' }];
  m.evento({ tipo: 'encerrado', ws: 'ab', agente: 4 });
  await ate(() => !m.falhas.tem('ab-4'), 'o A2 sair');
  assert.deepEqual(m.itens(), ['ab-3 orquestrador']);
});

test('quem o servidor não abriu: o sino diz o motivo dele; só com o código, ou sem motivo, a frase do prazo', async t => {
  const m = await montar(t);
  await m.servidor.partir('C:/proj', '', false);
  const frase = 'o compasso não conseguiu ler o que precisava para abrir o terminal dele';
  const casos: [motivo: string | undefined, sino: string][] = [
    [
      `A2 não abriu: ${frase}. Delegue de novo se ainda precisar`,
      'O compasso não conseguiu ler o que precisava para abrir o terminal dele. Tente de novo.',
    ],
    [undefined, 'Não ficou pronto a tempo. Tente de novo.'], // servidor antigo
    ['A4 não abriu (prazo)', 'Não ficou pronto a tempo. Tente de novo.'], // só o código interno não vai à tela
    ['A1 não abriu: era de quem ele substituiu', 'Não ficou pronto a tempo. Tente de novo.'],
  ];
  const aj = { papel: 'ajudante', estado: 'falhou', fechamento_pedido: false };
  m.s.agentes = casos.map((_, i) => ({ ...aj, id: i + 2, codigo: `A${i + 2}`, task: `00${i}-x` }));
  m.s.tasks = casos.map(([motivo], i) => ({ codigo: `00${i}-x`, estado: 'sem_entrega', ...(motivo && { motivo }) }));
  for (const [i] of casos.entries()) m.evento({ tipo: 'falhou', ws: 'ab', agente: i + 2 });
  await ate(() => m.itens().length === casos.length, 'os itens');
  assert.deepEqual(
    m.tela().itens.map(i => [i.motivo, i.acao]),
    casos.map(([, sino]) => [sino, 'tentar']),
  );
  assert.equal(m.tela().itens[0].detalhe, `A2 não abriu: ${frase}.`);
});

test('a falha que chega com uma árvore velha no ar aparece na árvore seguinte', async t => {
  const m = await montar(t);
  await m.servidor.partir('C:/proj', '', false);
  const aj = { id: 2, papel: 'ajudante', codigo: 'A2', fechamento_pedido: false };
  m.s.agentes = [{ ...aj, estado: 'abrindo' }];
  m.s.prender = true;
  m.evento({ tipo: 'sessao', ws: 'ab', agente: 2 });
  await ate(() => !!m.s.soltar, 'a árvore no ar');
  m.s.agentes = [{ ...aj, estado: 'falhou' }];
  const lidas = () => m.pedidos.filter(p => p === '/api/config').length;
  const antes = lidas();
  m.evento({ tipo: 'falhou', ws: 'ab', agente: 2 });
  m.evento({ tipo: 'config' }); // o SSE chega em ordem: lido este, o "falhou" já foi tratado
  await ate(() => lidas() > antes, 'o app tratar o evento');
  m.s.soltar!();
  await ate(() => m.itens().join() === 'ab-2 tentar', 'o item da A2');
});

test('avulso: sem o programa, um item por IA; instalado, o botão abre um; o que sai na hora é trocado pelo novo', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso é '));
  t.after(() => apagarPasta(dir));
  let tela: FalhasTela = { itens: [], andamento: null };
  let vivos: string[] = [];
  const falhas = new Falhas(f => (tela = f));
  const ptys = terminais();
  const avulsos = new Avulsos({
    pasta: dir,
    ptys: ptys as unknown as Ptys,
    falhas,
    estado: e => (vivos = e.avulsos!.map(a => `${a.id} ${a.vivo}`)),
    aba: () => {},
    dados: () => {},
    saiu: () => {},
    tirar: () => {},
    erro: () => {},
    modo: async p => soPadrao(p),
    env: { PATH: dir, USERPROFILE: dir, LOCALAPPDATA: dir, SystemRoot: process.env.SystemRoot },
    firmeMs: 5,
  });
  ptys.saiu = (id, codigo) => avulsos.saiu(id, codigo);
  const p: PedidoAvulso = { tipo: 'antigravity', modelo: '', effort: '', missao: '' };
  await avulsos.abrir(p);
  await avulsos.abrir(p);
  assert.deepEqual(
    tela.itens.map(i => [i.chave, i.nome, i.vez]),
    [['avulso:antigravity', 'Antigravity', 2]],
  );
  fs.writeFileSync(path.join(dir, 'agy.exe'), '');
  await Promise.all([falhas.tentar('avulso:antigravity'), falhas.tentar('avulso:antigravity')]);
  await ate(() => !tela.itens.length, 'abrir');
  assert.deepEqual(vivos, ['v1 true']);

  ptys.sair('v1', 3);
  assert.deepEqual([tela.itens.map(i => i.chave), vivos], [['avulso:antigravity'], ['v1 false']]);
  await falhas.tentar('avulso:antigravity');
  await ate(() => !tela.itens.length, 'abrir de novo');
  assert.deepEqual([vivos, ptys.abertos], [['v2 true'], ['v1', 'v2']]);

  ptys.sair('v2', 3);
  avulsos.fechar('v2'); // o × do painel também resolve
  assert.deepEqual([tela.itens, vivos], [[], []]);
});

test('caiu ao abrir e o servidor abre de novo: sem falha até a segunda queda, e segue orquestrador', async t => {
  const m = await montar(t);
  m.s.caiu = () => [200, { de_novo: true }];
  await m.servidor.partir('c', '', true);
  await ate(() => m.pedidos.includes('/interno/ola'), 'o olá');
  m.ptys.sair('ab-1', 1);
  await ate(() => m.pedidos.includes('/interno/caiu'), 'o relato da queda');
  m.evento({ tipo: 'encerrado', ws: 'ab', agente: 1 });
  m.evento({ tipo: 'abrir', ws: 'ab', agente: 1, sessao_nome: 'x-M1-O1', missao: 1, comando: m.comando });
  await ate(() => m.ptys.abertos.length === 2, 'a segunda abertura');
  assert.deepEqual(m.itens(), []);

  m.s.caiu = () => [200, { de_novo: false }];
  m.ptys.sair('ab-1', 1);
  await ate(() => m.itens().length === 1, 'a falha');
  const pedidos = () => m.pedidos.filter(p => p === '/api/orquestrador').length;
  const antes = pedidos();
  await ate(() => m.pedidos.filter(p => p === '/interno/ola').length === 2, 'o segundo olá');
  await m.falhas.tentar('ab-1');
  assert.equal(pedidos(), antes + 1, 'o botão reabre o orquestrador, e não um ajudante');
});

test('fechado logo ao abrir por c-close, pelo × ou saindo do app: não vira "Não abriu"', async t => {
  const m = await montar(t);
  const ajudante = { id: 2, codigo: 'A1', papel: 'ajudante', estado: 'vivo', fechamento_pedido: false };
  const abrir = async (id: number) => {
    const ola = m.pedidos.filter(p => p === '/interno/ola').length;
    m.evento({ tipo: 'abrir', ws: 'ab', agente: id, sessao_nome: `x-M1-A${id}`, missao: 1, comando: m.comando });
    await ate(() => m.pedidos.filter(p => p === '/interno/ola').length > ola, `o olá do ${id}`);
  };
  await m.servidor.partir('c', '', true);
  await ate(() => m.pedidos.includes('/interno/ola'), 'o olá do orquestrador');

  await abrir(2);
  m.s.agentes = [{ ...ajudante, estado: 'encerrado', fechamento_pedido: true }]; // c-close: o servidor mata o processo
  assert.equal(await m.servidor.saiu('ab-2', 1), false);
  assert.deepEqual(m.itens(), [], 'c-close');

  // fechado antes de o app abrir o terminal: a árvore é o primeiro que se ouve dele
  m.s.agentes = [{ ...ajudante, id: 3, estado: 'falhou', fechamento_pedido: true }];
  m.evento({ tipo: 'falhou', ws: 'ab', agente: 3 });
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(m.itens(), [], 'c-close ainda abrindo');

  // o c-close chegou entre abrir o terminal e o olá: o servidor recusa o olá como repetido
  m.s.ola = () => [409, { erro: 'duplicado' }];
  m.s.agentes = [{ ...ajudante, id: 4, estado: 'falhou', fechamento_pedido: true }];
  m.falhas.comecar([['ab-4', 'A4']]); // na partida, o "Abrindo…" dele também acaba
  await abrir(4);
  await ate(() => !m.ptys.vivos().includes('ab-4'), 'o terminal recusado fechar');
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual([m.itens(), m.andamento()], [[], null], 'c-close antes do olá');
  m.s.ola = () => [200, {}];

  m.s.agentes = [];
  await abrir(5);
  await m.servidor.fechar('ab-5'); // o × do painel
  assert.equal(m.servidor.saiu('ab-5', 1), undefined);

  await abrir(6); // e sem ninguém pedir, segue sendo falha
  assert.equal(await m.servidor.saiu('ab-6', 1), false);
  assert.deepEqual(m.itens(), ['ab-6 tentar']);

  await abrir(7);
  m.servidor.parar(); // sair do app
  assert.equal(m.servidor.saiu('ab-7', 1), undefined);
  assert.deepEqual(m.itens(), ['ab-6 tentar']);
});
