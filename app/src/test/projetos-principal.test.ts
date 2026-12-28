// Abrir, fechar, procurar e tirar projetos, com o servidor e o conjunto de cada projeto de mentira.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Abas } from '../main/abas';
import { ErroHttp } from '../main/pedido';
import type { Partida, Projeto } from '../main/projeto';
import { Projetos } from '../main/projetos';
import { paginaFalsa } from './pagina-falsa';
import { apagarPasta } from './apagar-pasta';

const LOJA = '0f8f0000-0000-4000-8000-000000000001';
const SITE = '0f8f0000-0000-4000-8000-000000000002';
const NOVA = '0f8f0000-0000-4000-8000-000000000003';
const nomes: Record<string, string> = { [LOJA]: 'loja', [SITE]: 'site', [NOVA]: 'nova' };
const pasta = (ws: string) => `C:\\Projetos\\${nomes[ws]}`;
const antiga = () => new ErroHttp(404, '404 page not found');
const assentar = async () => {
  for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
};

/** Espera o que se quer ver, e não um número de voltas: com a máquina ocupada, 20 podem não bastar. */
const ate = async (ok: () => boolean) => {
  for (let i = 0; i < 2000 && !ok(); i++) await new Promise(r => setTimeout(r, 5));
};

type Corpo = { ws?: string; caminho?: string; gravar?: boolean };
function montar(t: TestContext) {
  t.mock.method(console, 'error', () => {}); // as recusas também vão para o log
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projetos-'));
  t.after(() => apagarPasta(dir));
  const arquivo = path.join(dir, 'abas.json');
  const home = paginaFalsa();
  const m = {
    home,
    arquivo,
    pedidos: [] as { rota: string; corpo?: Corpo }[],
    contas: {
      [LOJA]: { vivos: 1, trabalham: 0, precisam: 0 },
      [SITE]: { vivos: 1, trabalham: 0, precisam: 0 },
    } as Record<string, object | null>,
    /** Troca a resposta de uma rota; lançar é a recusa. */
    rotas: {} as Record<string, (corpo: Corpo) => unknown>,
    retomar: true,
    escolhas: [] as string[],
    partidas: [] as [string, Partida][],
    missoes: [] as string[],
    paginas: {} as Record<string, ReturnType<typeof paginaFalsa>>,
    vivos: {} as Record<string, string[]>,
    parados: [] as string[],
    encerrados: [] as string[],
    destruidos: [] as string[],
    vista: '' as string,
    /** Quantas vezes o servidor ainda não responde. */
    fora: 0,
    encerrouTudo: 0,
    p: undefined as unknown as Projetos,
    rotasPedidas: () => m.pedidos.map(p => p.rota).filter(r => r !== '/api/projetos'),
    abas: () =>
      home
        .de('abas')
        .at(-1)![0]
        .map(a => a.nome + (a.aqui ? '*' : '')),
    erros: () => home.de('erro').map(([e]) => e),
  };
  const padrao: typeof m.rotas = {
    '/api/projetos': () => ({
      itens: [LOJA, SITE].map(ws => ({ ws, nome: nomes[ws], caminho: pasta(ws), existe: true, contas: m.contas[ws] })),
    }),
    '/api/projeto/abrir': ({ ws, caminho }) => {
      const id = ws ?? Object.keys(nomes).find(k => pasta(k) === caminho)!;
      return { ws: id, nome: nomes[id], caminho: pasta(id), missao: id === NOVA ? '' : 'M3', retomar: m.retomar };
    },
  };
  const abas = new Abas(arquivo);
  m.p = new Projetos({
    servidor: {
      conectar: async () => {
        if (m.fora-- > 0) throw new Error('A porta está ocupada por outro programa: x.exe (PID 1)');
      },
      encerrar: async () => void m.encerrouTudo++,
      parar: () => {},
      pedir: async <T>(rota: string, corpo?: object) => {
        const base = rota.split('?')[0];
        m.pedidos.push({ rota: base, corpo });
        return (await (m.rotas[base] ?? padrao[base] ?? (() => ({})))(corpo ?? {})) as T;
      },
    },
    home: home.pagina,
    abas,
    escolherPasta: async () => m.escolhas.shift() ?? '',
    criar: ({ ws, nome, caminho }) => {
      const pg = (m.paginas[ws] = paginaFalsa());
      m.vivos[ws] = ['ag-1'];
      return {
        ...{ ws, nome, caminho, pagina: pg.pagina },
        partir: async (x: Partida) => void m.partidas.push([nomes[ws], x]),
        abrirMissao: async (x: string) => void m.missoes.push(x),
        vivos: () => m.vivos[ws],
        avulsosVivos: () => m.vivos[ws].filter(id => id.startsWith('v')).length,
        parar: () => void m.parados.push(nomes[ws]),
        encerrar: async () => void (m.encerrados.push(nomes[ws]), (m.vivos[ws] = [])),
      } as unknown as Projeto;
    },
    mostrar: p => (m.vista = p?.nome ?? ''),
    destruir: p => void m.destruidos.push(p.nome),
    pausaMs: 1,
  });
  t.after(() => m.p.sair());
  return m;
}

test('abre na Home sem abrir projeto; o clique abre um, uma vez só, e a volta não retoma ninguém', async t => {
  const m = montar(t);
  await m.p.comecar();
  await assentar();
  assert.deepEqual([m.vista, m.partidas, m.abas()], ['', [], []]);
  assert.equal(m.home.de('projetos').at(-1)![0]!.length, 2);

  m.home.tela('projeto-ir', LOJA);
  m.home.tela('projeto-ir', LOJA); // dois cliques
  await assentar();
  assert.deepEqual(
    m.partidas.map(([n, p]) => [n, p.missao, p.retomar]),
    [['loja', 'M3', true]],
  );
  assert.deepEqual([m.vista, m.abas()], ['loja', ['loja*']]);

  m.paginas[LOJA].tela('projeto-ir', SITE); // a barra é de toda página
  await assentar();
  m.home.tela('projeto-ir', LOJA);
  m.home.tela('projeto-ir', '');
  await assentar();
  assert.deepEqual([m.vista, m.abas(), m.partidas.length], ['', ['loja', 'site'], 2]);

  // "Ir até ele": a aba vem à frente, e a página dela mostra o terminal
  m.home.tela('projeto-ir', LOJA, 'v1');
  await assentar();
  assert.deepEqual([m.vista, m.paginas[LOJA].de('terminal-ver')], ['loja', [['v1']]]);
});

test('servidor fora do ar na abertura: a Home diz uma vez o que fazer, insiste e abre quando ele volta', async t => {
  const m = montar(t);
  m.fora = 3;
  await m.p.comecar({ pasta: pasta(LOJA), missao: '' });
  await assentar();
  assert.equal(m.erros().length, 1);
  assert.match(m.erros()[0], /porta dele está ocupada por outro programa: x\.exe\. Feche/);
  assert.equal(m.vista, 'loja');
});

test('com a opção desligada, abre a missão sem retomar', async t => {
  const m = montar(t);
  m.retomar = false;
  m.home.tela('projeto-ir', LOJA);
  await assentar();
  assert.deepEqual(
    m.partidas.map(([, p]) => [p.missao, p.retomar]),
    [['M3', false]],
  );
});

test('a resposta atrasada de um projeto não tira o dono do que ele abriu depois', async t => {
  const m = montar(t);
  let soltar: (() => void) | undefined;
  m.rotas['/api/projeto/abrir'] = async ({ ws }) => {
    if (ws === LOJA) await new Promise<void>(r => (soltar = r));
    return { ws, nome: nomes[ws!], caminho: pasta(ws!), missao: 'M1', retomar: true };
  };
  m.home.tela('projeto-ir', LOJA);
  m.home.tela('projeto-ir', SITE);
  await ate(() => !!soltar && m.vista === 'site');
  soltar!();
  await ate(() => m.abas().length === 2);
  await assentar(); // e nada muda depois
  assert.deepEqual([m.vista, m.abas()], ['site', ['site*', 'loja']]);
});

for (const [como, falha] of [
  ['sem a rota (servidor antigo)', antiga],
  ['com erro', () => new ErroHttp(500, 'deu ruim')],
  ['fora do ar', () => Object.assign(new Error('recusada'), { code: 'ECONNREFUSED' })],
] as const)
  test(`fechar com o servidor ${como}: recusa, e nunca usa a rota que encerra todos`, async t => {
    const m = montar(t);
    m.home.tela('projeto-ir', LOJA);
    await assentar();
    m.rotas['/api/projeto/fechar'] = () => {
      throw falha();
    };
    m.home.tela('projeto-fechar', LOJA, 'perguntar'); // ninguém trabalha: fecha direto
    await assentar();
    assert.deepEqual(m.rotasPedidas(), ['/api/projeto/abrir', '/api/projeto/fechar']);
    assert.match(m.erros()[0], /^Não fechei loja\. /);
    assert.deepEqual([m.abas(), m.parados, m.encerrados, m.encerrouTudo], [['loja*'], [], [], 0]);
  });

test('fechar com gente: pergunta; Cancelar não mexe, Manter tira só a aba, Encerrar para só o projeto', async t => {
  const m = montar(t);
  for (const ws of [LOJA, SITE]) {
    m.home.tela('projeto-ir', ws);
    await assentar();
  }
  m.contas[SITE] = { vivos: 1, trabalham: 1, precisam: 2 };
  const site = m.paginas[SITE];
  const fechar = async (como: 'perguntar' | 'cancelar' | 'manter' | 'encerrar') => {
    site.tela('projeto-fechar', SITE, como);
    await assentar();
  };
  await fechar('encerrar'); // sem a pergunta à vista, o botão não vale
  await fechar('perguntar');
  const aviso = site.de('projeto-fechando').at(-1)![0]!;
  assert.deepEqual([aviso.titulo, aviso.acao], ['Fechar site?', 'Encerrar 1 processo']);
  assert.match(aviso.texto, / 2 precisam de você\.$/);
  m.vivos[SITE] = ['ag-1', 'v1'];
  m.p.atualizar();
  m.p.atualizar();
  assert.deepEqual(
    site
      .de('projeto-fechando')
      .map(([a]) => a?.acao)
      .slice(-2),
    ['Encerrar 1 processo', 'Encerrar 2 processos'],
  );
  await fechar('cancelar');
  assert.equal(site.de('projeto-fechando').at(-1)![0], null);
  assert.deepEqual([m.vista, m.parados], ['site', []]);

  await fechar('perguntar');
  await fechar('manter');
  assert.deepEqual([m.vista, m.abas(), m.parados, m.destruidos], ['loja', ['loja*'], [], []]);
  m.home.tela('projeto-ir', SITE); // a mesma página volta, e ninguém é retomado de novo
  await assentar();
  assert.deepEqual([m.vista, m.abas(), m.partidas.length], ['site', ['loja', 'site*'], 2]);

  await fechar('perguntar');
  await fechar('encerrar');
  assert.deepEqual([m.parados, m.encerrados, m.destruidos, m.vista], [['site'], ['site'], ['site'], 'loja']);
  assert.deepEqual(
    m.pedidos.filter(p => p.rota === '/api/projeto/fechar').map(p => p.corpo),
    [{ ws: SITE }],
  );
});

test('mantido trabalhando: a Home sabe, e ele fecha sozinho quando o último acaba, sem deixar ninguém para trás', async t => {
  const m = montar(t);
  m.home.tela('projeto-ir', SITE);
  await assentar();
  const mantido = () =>
    m.home
      .de('projetos')
      .at(-1)![0]!
      .find(p => p.ws === SITE)!.mantido;
  const mudou = async (contas: object | null, vivos: string[]) => {
    m.contas[SITE] = contas;
    m.vivos[SITE] = vivos;
    m.p.mexeu();
    await new Promise(r => setTimeout(r, 20)); // a pausa entre as leituras é de 1 ms
    await assentar();
  };
  await mudou({ vivos: 0, trabalham: 0, precisam: 0 }, []);
  assert.deepEqual([mantido(), m.parados], [false, []], 'com aba, fica aberto mesmo sem ninguém');

  await mudou({ vivos: 1, trabalham: 1, precisam: 0 }, ['ag-1']);
  m.home.tela('projeto-fechar', SITE, 'perguntar');
  await assentar();
  m.home.tela('projeto-fechar', SITE, 'manter');
  await assentar();
  assert.equal(mantido(), true);
  await mudou({ vivos: 0, trabalham: 1, precisam: 0 }, []); // um na fila
  await mudou({ vivos: 0, trabalham: 0, precisam: 0 }, ['v1']); // um avulso
  await mudou({ vivos: 1, trabalham: 0, precisam: 0 }, []); // um fora do app
  await mudou(null, []); // não se sabe
  await mudou({ vivos: 0, trabalham: 0, precisam: 0 }, ['ag-1']); // o servidor já sabe do fim, e o terminal ainda sai
  assert.deepEqual([m.parados, m.destruidos], [[], []]);
  m.vivos[SITE] = [];
  m.p.atualizar();
  await assentar();
  assert.deepEqual([m.parados, m.destruidos, mantido()], [['site'], ['site'], false]);
  assert.deepEqual(
    m.pedidos.filter(p => p.rota === '/api/projeto/fechar').map(p => p.corpo),
    [{ ws: SITE }],
  );
});

test('sem saber quem trabalha, ou com avulso aberto, fechar pergunta', async t => {
  const m = montar(t);
  m.home.tela('projeto-ir', LOJA);
  await assentar();
  const perguntou = async () => {
    m.home.tela('projeto-fechar', LOJA, 'perguntar');
    await assentar();
    m.home.tela('projeto-fechar', LOJA, 'cancelar');
    await assentar();
    return m.home.de('projeto-fechando').filter(([a]) => a).length;
  };
  m.contas[LOJA] = null;
  assert.equal(await perguntou(), 1);
  m.contas[LOJA] = { vivos: 1, trabalham: 0, precisam: 0 };
  m.rotas['/api/projetos'] = () => {
    throw new ErroHttp(503, 'saindo');
  };
  assert.equal(await perguntou(), 2);
  delete m.rotas['/api/projetos'];
  m.vivos[LOJA] = ['v1'];
  assert.equal(await perguntou(), 3);
  assert.deepEqual(m.parados, []);
});

test('pasta nova só grava com o ok daquela pasta; a conhecida abre direto, pelo caminho', async t => {
  const m = montar(t);
  let ws = '';
  let recusa = '';
  m.rotas['/api/projeto'] = () => ({
    caminho: pasta(NOVA),
    nome: 'nova',
    ws,
    recusa,
    grava: [{ arquivo: '.mcp.json', como: 'cria' }],
  });
  const escolher = async () => {
    m.escolhas.push(pasta(NOVA));
    m.home.tela('projeto-escolher');
    await assentar();
  };
  m.home.tela('projeto-escolher'); // cancelou o seletor
  await assentar();
  await escolher();
  assert.equal(m.home.de('pasta-nova').at(-1)![0]!.n, 1);
  await escolher(); // outra escolha: o ok da primeira não vale mais
  m.home.tela('projeto-gravar', 1);
  await assentar();
  assert.deepEqual(m.rotasPedidas(), ['/api/projeto', '/api/projeto']);
  m.home.tela('projeto-gravar', 2);
  m.home.tela('projeto-gravar', 2);
  await assentar();
  assert.deepEqual(
    m.pedidos.filter(p => p.rota.endsWith('abrir')).map(p => p.corpo),
    [{ caminho: pasta(NOVA), gravar: true }],
  );
  assert.equal(m.home.de('pasta-nova').at(-1)![0], null);
  assert.deepEqual(m.partidas, [['nova', { ...m.partidas[0][1], missao: '', retomar: false }]]);

  ws = NOVA;
  assert.deepEqual(m.home.de('projeto-abrindo'), [], 'a nova espera o ok');
  await escolher();
  assert.deepEqual(m.home.de('projeto-abrindo'), [[NOVA]]);
  assert.deepEqual(
    m.pedidos.at(-1)!.rota === '/api/projetos' ? m.pedidos.filter(p => p.corpo).at(-1)!.corpo : m.pedidos.at(-1)!.corpo,
    { caminho: pasta(NOVA) },
  );
  recusa = 'Essa é a sua pasta de usuário.';
  await escolher();
  assert.deepEqual(m.home.de('erro').at(-1), [recusa, '']);
});

test('procurar e tirar da lista: a recusa do servidor chega ao dono, e projeto aberto não muda por baixo', async t => {
  const m = montar(t);
  m.rotas['/api/projeto/procurar'] = () => {
    throw new ErroHttp(409, 'Essa pasta é de outro projeto, site. Escolha a de loja.');
  };
  m.escolhas.push('D:\\outra');
  m.home.tela('projeto-procurar', LOJA);
  m.home.tela('projeto-esquecer', SITE);
  await assentar();
  assert.deepEqual(m.erros(), ['Essa pasta é de outro projeto, site. Escolha a de loja.']);
  assert.deepEqual(m.rotasPedidas().sort(), ['/api/projeto/esquecer', '/api/projeto/procurar']);
  m.home.tela('projeto-ir', LOJA);
  await assentar();
  m.home.tela('projeto-esquecer', LOJA);
  m.home.tela('projeto-procurar', LOJA);
  await assentar();
  // cada recusa diz de que projeto é: a Home só solta a linha dele
  assert.deepEqual(m.home.de('erro'), [
    ['Essa pasta é de outro projeto, site. Escolha a de loja.', LOJA],
    ['loja está aberto. Feche o projeto antes.', LOJA],
    ['loja está aberto. Feche o projeto antes.', LOJA],
  ]);
  assert.equal(m.rotasPedidas().length, 3);
});

test('servidor sem as rotas: a lista vem nula, e o projeto da linha de comando abre como antes', async t => {
  const m = montar(t);
  for (const r of ['/api/projetos', '/api/projeto/abrir', '/api/projeto'])
    m.rotas[r] = () => {
      throw antiga();
    };
  m.rotas['/api/arvore'] = () => ({ ws: LOJA, nome: 'loja', caminho: pasta(LOJA), missoes: [] });
  await m.p.comecar({ pasta: pasta(LOJA), missao: '' });
  await assentar();
  assert.equal(m.home.de('projetos').at(-1)![0], null);
  assert.deepEqual(
    m.partidas.map(([n, p]) => [n, p.missao, p.retomar]),
    [['loja', '', true]],
  );
  m.escolhas.push(pasta(NOVA));
  m.home.tela('projeto-escolher');
  await assentar();
  assert.match(m.erros()[0], /Feche e abra o compasso/);
});

test('com a pasta na linha de comando: grava sem perguntar, e o segundo clique no atalho vai à missão', async t => {
  const m = montar(t);
  await m.p.comecar({ pasta: pasta(LOJA), missao: '', conversa: true });
  await m.p.direto({ pasta: pasta(SITE), missao: 'Vitrine' });
  await assentar();
  assert.deepEqual(m.pedidos.find(p => p.corpo)!.corpo, { caminho: pasta(LOJA), gravar: true });
  assert.deepEqual(
    m.partidas.map(([n, p]) => [n, p.missao, p.retomar, !!p.conversa]),
    [
      ['loja', '', true, true],
      ['site', 'Vitrine', true, false],
    ],
  );
  await m.p.direto({ pasta: pasta(LOJA), missao: 'M2' });
  assert.deepEqual([m.vista, m.partidas.length, m.missoes], ['loja', 2, ['M2']]);
});

test('sair: guarda os abertos e os mantidos, avisa o servidor uma vez e fecha os terminais de todos', async t => {
  const m = montar(t);
  for (const ws of [LOJA, SITE]) {
    m.home.tela('projeto-ir', ws);
    await assentar();
  }
  m.contas[SITE] = { vivos: 1, trabalham: 1, precisam: 0 };
  m.home.tela('projeto-fechar', SITE, 'perguntar');
  await assentar();
  m.home.tela('projeto-fechar', SITE, 'manter');
  await assentar();
  await Promise.all([m.p.sair(), m.p.sair()]);
  assert.deepEqual([m.encerrouTudo, m.encerrados], [1, ['loja', 'site']]);
  const depois = new Abas(m.arquivo);
  assert.deepEqual([...depois.daUltimaVez], [LOJA, SITE]);
  assert.deepEqual(depois.lista(), [], 'nada reabre sozinho');
  assert.deepEqual(fs.readdirSync(path.dirname(m.arquivo)), ['abas.json']);
  fs.writeFileSync(m.arquivo, '{estragado');
  assert.equal(new Abas(m.arquivo).daUltimaVez.size, 0);
});

test('o app cai sem sair: os abertos e os mantidos já estão guardados, e abrir a Home não apaga os de antes', async t => {
  const m = montar(t);
  const guardados = () => [...new Abas(m.arquivo).daUltimaVez];
  fs.writeFileSync(m.arquivo, JSON.stringify({ projetos: [NOVA] }));
  await m.p.comecar();
  await assentar();
  assert.deepEqual(guardados(), [NOVA], 'nenhuma aba mudou ainda');
  for (const ws of [LOJA, SITE]) {
    m.home.tela('projeto-ir', ws);
    await assentar();
  }
  assert.deepEqual(guardados(), [LOJA, SITE]);
  m.contas[SITE] = { vivos: 1, trabalham: 1, precisam: 0 };
  for (const como of ['perguntar', 'manter'] as const) {
    m.home.tela('projeto-fechar', SITE, como);
    await assentar();
  }
  assert.deepEqual(guardados(), [LOJA, SITE], 'sem aba, mas trabalhando');
  m.home.tela('projeto-fechar', LOJA, 'perguntar');
  await assentar();
  assert.deepEqual(guardados(), [SITE]);
  assert.deepEqual(fs.readdirSync(path.dirname(m.arquivo)), ['abas.json']);
});

test('erro que não foi escrito para o dono não chega à tela, em nenhum pedido da Home', async t => {
  const m = montar(t);
  const pedidos = {
    '/api/projeto/abrir': () => m.home.tela('projeto-ir', LOJA),
    '/api/projeto/esquecer': () => m.home.tela('projeto-esquecer', LOJA),
    '/api/projeto/procurar': () => (m.escolhas.push('D:\\x'), m.home.tela('projeto-procurar', LOJA)),
    '/api/projeto': () => (m.escolhas.push('D:\\x'), m.home.tela('projeto-escolher')),
  };
  for (const [rota, pedir] of Object.entries(pedidos))
    for (const erro of [
      new ErroHttp(404, 'sql: no rows in result set'),
      new ErroHttp(500, 'panic'),
      new Error('x is y'),
    ]) {
      m.rotas[rota] = () => {
        throw erro;
      };
      const antes = m.erros().length;
      pedir();
      await assentar();
      assert.match(m.erros()[antes], /^O compasso não conseguiu fazer isso agora\./, `${rota}: ${erro.message}`);
    }
});

test('eventos em rajada: uma leitura por vez, e a última não se perde', async t => {
  const m = montar(t);
  let abertas = 0;
  let juntas = 0;
  let leituras = 0;
  let soltar = () => {};
  m.rotas['/api/projetos'] = async () => {
    leituras++;
    juntas = Math.max(juntas, ++abertas);
    await new Promise<void>(r => (soltar = r));
    abertas--;
    return { itens: [] };
  };
  for (let i = 0; i < 50; i++) m.p.mexeu();
  await assentar();
  for (let i = 0; i < 50; i++) m.p.mexeu();
  const segunda = new Promise<void>(r => {
    const antes = m.rotas['/api/projetos'];
    m.rotas['/api/projetos'] = c => (r(), antes(c));
  });
  soltar();
  await segunda;
  await assentar();
  soltar();
  await assentar();
  assert.deepEqual([leituras, juntas], [2, 1]);
});

test('pasta que mudou com o app parado: a recusa de abrir relê a lista, e a Home ganha o Procurar', async t => {
  const m = montar(t);
  let existe = true;
  m.rotas['/api/projetos'] = () => ({
    itens: [{ ws: LOJA, nome: 'loja', caminho: pasta(LOJA), existe, ...(!existe && { motivo: 'sumiu' }) }],
  });
  m.rotas['/api/projeto/abrir'] = () => {
    throw new ErroHttp(409, 'Essa pasta não existe mais.');
  };
  await m.p.comecar();
  const assentou = async () => {
    await new Promise(r => setTimeout(r, 20)); // a pausa entre as leituras é de 1 ms
    await assentar();
  };
  await assentou();
  existe = false; // nada avisa o app: nenhum agente, nenhum evento
  m.home.tela('projeto-ir', LOJA);
  await assentou();
  assert.deepEqual(m.erros(), ['Essa pasta não existe mais.']);
  assert.equal(m.home.de('projetos').at(-1)![0]![0].pasta, 'sumiu');
});
