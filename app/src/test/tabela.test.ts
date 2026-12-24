// A tabela "Quem faz cada tarefa" fora do desenho: o que passa entre a tela, o lado principal e o servidor, e as contas da
// página (tabela-regras.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import type { LinhaTabela, PedidoTabela, RespostaTabela, Tabela } from '../comum/tabela';
import { ErroHttp } from '../main/pedido';
import { tabela } from '../main/tabela';

const fonte = readFileSync(join(__dirname, '../renderer/tabela-regras.js'), 'utf8');
const R = runInThisContext(`(function () {${fonte}\nreturn TabelaRegras; })`)() as typeof TabelaRegras;

const linha = (id: string, titulo: string, mais: Partial<LinhaTabela> = {}): LinhaTabela => ({
  id,
  titulo,
  descricao: '',
  nao_e: '',
  exemplos: [],
  modelo: 'sonnet',
  effort: 'medium',
  skills: [],
  ...mais,
});
const com = (versao: number, ...linhas: LinhaTabela[]): Tabela => ({
  versao,
  padrao: { cli: 'claude', modelo: 'sonnet', effort: 'medium', skills: [] },
  linhas,
});
const titulos = (t: Tabela) => t.linhas.map(l => l.titulo);

// ---------- IPC e lado principal

test('ipc da tabela: só ler, salvar e desfazer, sem repetir o conteúdo no erro', () => {
  const t = com(3, linha('a', 'A', { conta: 'segunda', novidade: { x: 1 } }));
  assert.deepEqual(validar('tabela', [{ tipo: 'ler' }]), [{ tipo: 'ler' }]);
  assert.deepEqual(validar('tabela', [{ tipo: 'salvar', tabela: t }]), [{ tipo: 'salvar', tabela: t }]);
  const desfazer = { tipo: 'desfazer', versao: 3, id: '00000002' };
  assert.deepEqual(validar('tabela', [desfazer]), [desfazer]);
  const ruim = (mais: object) => ({ tipo: 'salvar', tabela: com(3, { ...linha('a', 'segredo'), ...mais }) });
  for (const a of [
    [],
    ['ler'],
    [{ tipo: 'apagar' }],
    [{ ...desfazer, id: '../segredo' }],
    [{ ...desfazer, versao: '3' }],
    [{ tipo: 'salvar' }],
    [{ tipo: 'salvar', tabela: { ...t, versao: -1 } }],
    [{ tipo: 'salvar', tabela: { ...t, linhas: 'segredo' } }],
    [ruim({ titulo: 7 })],
    [ruim({ skills: 'segredo' })],
    [ruim({ exemplos: [1] })],
    [ruim({ modelo: null })],
    [ruim({ descricao: 'segredo'.repeat(200000) })],
  ])
    assert.throws(
      () => validar('tabela', a),
      (e: Error) => !e.message.includes('segredo'),
    );
});

/** O lado principal com um servidor de mentira; responder é o que ele diz a cada pedido. */
function bancada(responder: (rota: string, corpo?: object) => unknown, ws = 'a b') {
  const rotas: string[] = [];
  const respostas: (RespostaTabela | null)[] = [];
  const pedir = tabela(
    {
      ws: () => ws,
      pedir: async <T>(rota: string, corpo?: object) => {
        rotas.push(`${corpo ? 'POST' : 'GET'} ${rota}`);
        return (await responder(rota, corpo)) as T;
      },
    },
    r => respostas.push(r),
  );
  return { pedir, rotas, respostas };
}
const doServidor = { ...com(2, linha('a', 'A')), avisos: { a: ['x'] }, historico: true };
const copia = { id: '00000001', quando: '2026-12-23T10:00:00Z', versao: 1, linhas: 0 };

test('ler, salvar e desfazer: as rotas, o projeto e o histórico junto', async () => {
  const b = bancada(rota => (rota === '/api/tabela/historico' ? [copia, 'lixo'] : doServidor));
  await b.pedir({ tipo: 'ler' });
  await b.pedir({ tipo: 'salvar', tabela: com(2) });
  await b.pedir({ tipo: 'desfazer', versao: 2, id: '00000001' });
  assert.deepEqual(b.rotas, [
    'GET /api/tabela?ws=a%20b',
    'GET /api/tabela/historico',
    'POST /api/tabela?ws=a%20b',
    'GET /api/tabela/historico',
    'POST /api/tabela/desfazer?ws=a%20b',
    'GET /api/tabela/historico',
  ]);
  const ok = {
    tabela: com(2, linha('a', 'A')),
    avisos: { a: ['x'] },
    copias: [{ id: '00000001', quando: '2026-12-23T10:00:00Z', linhas: 0 }],
    estragada: '',
  };
  assert.deepEqual(
    b.respostas,
    ['ler', 'salvar', 'desfazer'].map(pedido => ({ pedido, ok })),
  );
  const sem = bancada(() => ({ ...com(0), avisos: {}, historico: false }), '');
  await sem.pedir({ tipo: 'ler' });
  assert.deepEqual(sem.rotas, ['GET /api/tabela']); // antes de saber o projeto, e sem histórico para buscar
});

test('campo que o app não conhece volta ao servidor como veio', async () => {
  const guardada = com(5, linha('a', 'A', { cli: 'claude', conta: 'segunda', agente: 'revisor', novidade: [1] }));
  guardada.padrao.agente = 'geral';
  let gravou: object | undefined;
  const b = bancada((_rota, corpo) => {
    gravou = corpo;
    return { ...guardada, avisos: {}, historico: false };
  });
  await b.pedir({ tipo: 'ler' });
  const lida = (b.respostas[0] as { ok: { tabela: Tabela } }).ok.tabela;
  const mudada = { ...lida, linhas: lida.linhas.map(l => ({ ...l, titulo: ' Outro ' })) };
  const [pedido] = validar('tabela', [{ tipo: 'salvar', tabela: R.paraEnviar(mudada) }]);
  await b.pedir(pedido);
  assert.deepEqual(gravou, { ...guardada, linhas: [{ ...guardada.linhas[0], titulo: 'Outro' }] });
});

test('servidor antigo vira null; 400, 409 e fora do ar viram recusa', async () => {
  for (const [erro, esperado] of [
    [new ErroHttp(404, '404 page not found'), null],
    [new ErroHttp(400, 'linha 1 (A): modelo: ruim'), { erro: 'linha 1 (A): modelo: ruim', mudou: false }],
    [new ErroHttp(409, 'a tabela mudou'), { erro: 'a tabela mudou', mudou: true }],
    [new ErroHttp(503, 'saindo'), { erro: 'O servidor do compasso não respondeu. Tente de novo.', mudou: false }],
    [new ErroHttp(404, 'projeto desconhecido'), { erro: 'projeto desconhecido', mudou: false }],
  ] as const) {
    const b = bancada(() => Promise.reject(erro));
    await b.pedir({ tipo: 'salvar', tabela: com(0) });
    assert.deepEqual(b.respostas, [esperado && { pedido: 'salvar', ...esperado }], erro.message);
  }
});

test('arquivo estragado, histórico que falha e resposta sem os campos novos', async () => {
  const b = bancada(rota => {
    if (rota === '/api/tabela/historico') throw new ErroHttp(500, 'disco');
    return { versao: 0, padrao: {}, linhas: [{ id: 'a', titulo: 'A' }], historico: true, erro: 'estragado: x' };
  });
  await b.pedir({ tipo: 'ler' });
  const { ok } = b.respostas[0] as { ok: { copias: unknown; estragada: string; avisos: object; tabela: Tabela } };
  assert.deepEqual([ok.copias, ok.estragada, ok.avisos], [null, 'estragado: x', {}]);
  assert.deepEqual(ok.tabela.linhas, [{ id: 'a', titulo: 'A', descricao: '', nao_e: '', exemplos: [], skills: [] }]);
  const ruim = bancada(() => ({ linhas: 7 }));
  await ruim.pedir({ tipo: 'ler' });
  assert.match((ruim.respostas[0] as { erro: string }).erro, /não entende/);
});

test('os pedidos são atendidos em ordem: a leitura velha não passa por cima do que se salvou', async () => {
  const soltar: ((v: unknown) => void)[] = [];
  const b = bancada(() => new Promise(ok => soltar.push(ok)));
  const pedidos: PedidoTabela[] = [{ tipo: 'ler' }, { tipo: 'salvar', tabela: com(0) }];
  const todos = pedidos.map(p => b.pedir(p));
  await new Promise(setImmediate);
  assert.equal(b.rotas.length, 1);
  soltar[0]({ ...com(0), historico: false });
  await todos[0];
  await new Promise(setImmediate);
  soltar[1]({ ...com(1), historico: false });
  await todos[1];
  assert.deepEqual(
    b.respostas.map(r => r?.pedido),
    ['ler', 'salvar'],
  );
});

// ---------- as contas da página

test('o que falta salvar: nova, mudada, apagada e ordem', () => {
  const base = com(1, linha('a', 'A'), linha('b', 'B'), linha('c', 'C'));
  assert.deepEqual(R.mudancas(base, base), []);
  assert.deepEqual(R.mudancas(base, com(1, linha('b', 'B'), linha('a', 'A'), linha('c', 'C'))), ['ordem das linhas']);
  const atual = com(
    1,
    linha('a', 'Outro nome', { effort: 'high', skills: ['x'] }),
    linha('nova:1', ' '),
    linha('c', 'C'),
  );
  assert.deepEqual(R.mudancas(base, atual), ['A (nome, esforço, skills)', 'sem nome (nova)', 'B (apagada)']);
  // campo ausente no arquivo é igual a vazio
  assert.deepEqual(
    R.mudancas(com(1, linha('a', 'A', { modelo: undefined })), com(1, linha('a', 'A', { modelo: '' }))),
    [],
  );
});

test('juntar com a de outra janela: cada um fica com o que mudou, e nada some calado', () => {
  const base = com(1, linha('a', 'A'), linha('b', 'B'), linha('c', 'C'), linha('d', 'D'), linha('e', 'E'));
  const minha = com(
    1,
    linha('a', 'A minha'), // só eu
    linha('b', 'B'), // só a outra
    linha('c', 'C minha'), // os dois
    linha('e', 'E minha'), // a outra apagou
    linha('nova:1', 'Nova minha'),
  ); // apaguei a D, e a outra mudou
  const outra = com(4, linha('a', 'A'), linha('b', 'B dela'), linha('c', 'C dela'), linha('d', 'D dela'));
  const r = R.juntar(base, minha, { ...outra, linhas: [...outra.linhas, linha('f', 'Nova dela')] });
  assert.equal(r.tabela.versao, 4);
  assert.deepEqual(titulos(r.tabela), ['A minha', 'B dela', 'C minha', 'D dela', 'Nova dela', 'E minha', 'Nova minha']);
  assert.deepEqual(r.choques, ['C minha', 'D dela', 'E minha']);
  // na mesma linha, cada campo de quem o mudou, inclusive o que a tela não mostra
  const umCampo = R.juntar(
    com(1, linha('a', 'A')),
    com(1, linha('a', 'A', { effort: 'max' })),
    com(2, linha('a', 'A', { modelo: 'opus', conta: 'segunda' })),
  );
  assert.deepEqual(umCampo.tabela.linhas, [linha('a', 'A', { modelo: 'opus', effort: 'max', conta: 'segunda' })]);
  // apagadas por um só, sem o outro mexer: somem
  const semA = com(1, ...base.linhas.slice(1));
  assert.deepEqual(titulos(R.juntar(base, semA, base).tabela), ['B', 'C', 'D', 'E']);
  assert.deepEqual(titulos(R.juntar(base, base, semA).tabela), ['B', 'C', 'D', 'E']);
  // a mesma mudança nos dois lados não é choque, e a minha ordem fica
  const igual = com(1, linha('b', 'B'), linha('a', 'A igual'));
  const dois = R.juntar(
    com(1, linha('a', 'A'), linha('b', 'B')),
    igual,
    com(2, linha('a', 'A igual'), linha('b', 'B')),
  );
  assert.deepEqual([titulos(dois.tabela), dois.choques], [['B', 'A igual'], []]);
});

test('ao enviar: sem id provisório, sem exemplo vazio e sem sobra de espaço', () => {
  const [l, m] = R.paraEnviar(
    com(1, linha('nova:1', ' A ', { exemplos: ['', ' um ', ''] }), linha('b', 'B', { conta: 'x' })),
  ).linhas;
  assert.deepEqual(['id' in l, l.titulo, l.exemplos], [false, 'A', ['um']]);
  assert.deepEqual([m.id, m.conta], ['b', 'x']);
});

test('a recusa do servidor vai para a linha e o campo certos', () => {
  const t = com(1, linha('a', 'A'), linha('b', ' Tela (nova): modelo '), linha('nova:1', ''));
  const onde = (e: string) => {
    const { id, campo, texto } = R.lerErro(e, t);
    return [id, campo, texto];
  };
  assert.deepEqual(onde('linha 2 (Tela (nova): modelo): effort: "x" não existe; use low'), [
    'b',
    'effort',
    '"x" não existe; use low.',
  ]);
  for (const [servidor, campo] of [
    ['título', 'titulo'],
    ['descrição', 'descricao'],
    ['não é', 'nao_e'],
    ['exemplos', 'exemplos'],
    ['modelo', 'modelo'],
    ['skills', 'skills'],
  ])
    assert.deepEqual(onde(`linha 1 (A): ${servidor}: ruim`), ['a', campo, 'Ruim.']);
  assert.deepEqual(onde('linha 3: título: não pode ficar vazio'), ['nova:1', 'titulo', 'Não pode ficar vazio.']);
  assert.match(onde('linha 1 (A): skills: a skill x:y não está nesta máquina')[2], /^A skill x:y não está neste comp/);
  // o que a tela não mostra: na linha, ou no geral, dizendo onde se muda
  const cli = onde('linha 1 (A): cli: a CLI outra não está nesta máquina');
  assert.deepEqual(cli.slice(0, 2), ['a', '']);
  assert.match(cli[2], /CLI outra.*quem-faz\.json/);
  assert.match(onde('padrão: skills: a skill x não está nesta máquina')[2], /^Padrão: .*quem-faz\.json/);
  assert.deepEqual(onde('O servidor não respondeu.'), ['', '', 'O servidor não respondeu.']);
});

test('o aviso da skill que sumiu diz o que fazer, e some quando ela sai da linha', () => {
  const daLinha = 'a skill x (linha) não está nesta máquina; o ajudante abre sem ela';
  const conta = 'conta (segunda) foi ignorado: o compasso ainda não sabe usar esse campo';
  const l = linha('a', 'A', { skills: ['x'] });
  assert.match(R.avisosDaLinha(l, [daLinha])[0], /^A skill x não está neste computador\..*Tire-a da linha ou instale/);
  assert.match(R.avisosDaLinha(l, [daLinha.replace('linha', 'padrão')])[0], /quem-faz\.json/);
  assert.deepEqual(R.avisosDaLinha({ ...l, skills: [] }, [daLinha, conta]), [
    'Conta (segunda) foi ignorado: o compasso ainda não sabe usar esse campo.',
  ]);
  assert.deepEqual(R.avisosDaLinha(l), []);
});

test('duplicar, mover e linha nova: nome e id que não se repetem', () => {
  const longa = 'x'.repeat(60);
  let l = R.duplicar([linha('a', 'A', { conta: 'z' }), linha('b', longa)], 'a');
  l = R.duplicar(l, 'a');
  l = R.duplicar(l, 'b');
  assert.deepEqual(
    l.map(x => x.titulo),
    ['A', 'A (cópia 2)', 'A (cópia)', longa, `${'x'.repeat(52)} (cópia)`],
  );
  assert.equal(new Set(l.map(x => x.id)).size, 5);
  assert.equal(l[1].conta, 'z');
  const ids = (x: LinhaTabela[]) => x.map(y => y.id).join('');
  const abc = [linha('a', 'A'), linha('b', 'B'), linha('c', 'C')];
  assert.deepEqual(
    [R.mover(abc, 'c', -1), R.mover(abc, 'a', 1), R.mover(abc, 'a', -1), R.mover(abc, 'c', 1)].map(ids),
    ['acb', 'bac', 'abc', 'abc'],
  );
});

test('os exemplos cabem nas regras do servidor', () => {
  const l = R.exemplos([]);
  assert.deepEqual(
    l.map(x => [x.titulo, x.modelo, x.effort]),
    [
      ['Procurar e listar', 'haiku', 'low'],
      ['Mudança com caminho pronto', 'sonnet', 'medium'],
      ['Construir ou consertar', 'sonnet', 'high'],
    ],
  );
  assert.equal(new Set(l.map(x => x.id)).size, 3);
  for (const x of l) {
    assert.ok(x.titulo.length <= R.MAX.titulo && x.exemplos.length <= R.MAX.exemplos);
    for (const t of [x.descricao, x.nao_e, ...x.exemplos]) assert.ok(t && t.length <= R.MAX.texto);
  }
});

test('skills digitadas, datas e rascunho guardado', () => {
  assert.deepEqual(R.somarSkills(['a'], ' /b, a  plugin:c '), ['a', 'b', 'plugin:c']);
  assert.deepEqual(R.somarSkills(['a'], '  '), ['a']);
  const agora = new Date(2026, 11, 23, 15, 0).getTime();
  assert.equal(R.quando(new Date(2026, 11, 23, 9, 5).toISOString(), agora), 'hoje às 9h05');
  assert.equal(R.quando(new Date(2026, 11, 3, 14, 32).toISOString(), agora), '03/12 às 14h32');
  assert.equal(R.quando('x', agora), 'data desconhecida');
  assert.deepEqual([0, 1, 2].map(R.quantasLinhas), ['vazia', '1 linha', '2 linhas']);
  const r = { base: com(1), atual: com(1, linha('nova:1', 'A')) };
  assert.deepEqual(R.lerRascunho(JSON.stringify(r)), r);
  for (const ruim of [null, '', '{', '{}', '7', JSON.stringify({ ...r, atual: { ...com(1), linhas: [{ id: 'a' }] } })])
    assert.equal(R.lerRascunho(ruim), null, String(ruim));
});
