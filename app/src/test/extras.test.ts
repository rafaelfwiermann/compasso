// A página "Skills e MCPs": os grupos, o pedido ao servidor, e as chaves, que não podem perder clique nem ficar mostrando o
// que não valeu. Com um DOM e uma ponte de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { ItemExtra, PedidoExtras, RespostaExtras } from '../comum/extras';
import { validar } from '../comum/ipc';
import { extras } from '../main/extras';
import { ErroHttp } from '../main/pedido';
import { documento, El, focar } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const montar = runInThisContext(`(function (window, document, ponte, setTimeout, clearTimeout) {
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-ajudantes', 'extras-regras', 'config-extras'].map(ler).join('\n')}
  return { ConfigExtras, ExtrasRegras }; })`) as (...a: unknown[]) => {
  ConfigExtras: typeof ConfigExtras;
  ExtrasRegras: typeof ExtrasRegras;
};

const item = (tipo: ItemExtra['tipo'], nome: string, mais: Partial<ItemExtra> = {}): ItemExtra => ({
  tipo,
  nome,
  origem: 'pessoa',
  ligado: true,
  ...mais,
});

function abrir() {
  const pedidos: PedidoExtras[] = [];
  const prazos: (() => void)[] = [];
  const sumiu: boolean[] = [];
  let receber: (r: RespostaExtras | null) => void = () => {};
  let tabela: (r: object) => void = () => {};
  const ponte = {
    extras: (p: PedidoExtras) => pedidos.push(validar('extras', [p])[0]),
    aoExtras: (f: typeof receber) => (receber = f),
    aoTabela: (f: typeof tabela) => (tabela = f),
  };
  focar(null);
  const m = montar(
    {},
    documento,
    ponte,
    (f: () => void) => prazos.push(f),
    () => {},
  );
  m.ConfigExtras.categoria.oculta = false;
  const pagina = m.ConfigExtras.criar(s => sumiu.push(s), { ajudantes: () => {}, tabela: () => {} });
  const raiz = pagina.pagina[0] as unknown as El;
  const chave = (k: string) => raiz.querySelector(`[data-k="${k}"]`) as El | null;
  const texto = () => raiz.textContent;
  return {
    ...m,
    pagina,
    raiz,
    pedidos,
    prazos,
    sumiu,
    chave,
    texto,
    receber: (r: RespostaExtras | null) => receber(r),
    tabela: (r: object) => tabela(r),
    lista(itens: ItemExtra[], pedido: PedidoExtras = { tipo: 'ler', atualizar: false }, erros = {}) {
      receber({ pedido, ok: { itens, erros, lido_em: new Date().toISOString() } });
    },
    clicar(k: string, checked: boolean) {
      const e = chave(k);
      assert.ok(e, `há a chave ${k}`);
      (e.onchange as (ev: object) => void)({ target: { checked } });
    },
    ligada: (k: string) => 'checked' in chave(k)!.attrs,
    botao: (t: string) => raiz.todos().find(e => e.tag === 'button' && e.textContent === t)!,
  };
}

test('grupos por origem, o que não carregou primeiro, e o nome sem a loja nem o prefixo', () => {
  const { ExtrasRegras: R } = abrir();
  const itens = [
    item('plugin', 'a@loja', { origem: 'claude' }),
    item('plugin', 'b@loja', { origem: 'projeto' }),
    item('plugin', 'c@loja'),
    item('plugin', 'd@loja', { erro: 'não abriu' }),
  ];
  assert.deepEqual(
    R.grupos(itens, R.aba('plugin'), 'C:\\Projetos\\loja').map(g => [g.titulo, g.itens.map(R.nomeDe)]),
    [
      ['Não carregaram', ['d']],
      ['Seus', ['c']],
      ['Do projeto loja', ['b']],
      ['Vêm com o Claude', ['a']],
    ],
  );
  assert.equal(R.nomeDe(item('mcp', 'plugin:ajuda:notas')), 'notas');
  assert.equal(R.nomeDe(item('skill', 'ajuda:resumir')), 'ajuda:resumir');
  assert.deepEqual(
    [R.tamanho(0), R.tamanho(24), R.tamanho(2040)],
    ['', '≈\u00a024\u00a0tokens', '≈\u00a02,0\u00a0mil\u00a0tokens'],
  );
});

test('lendo, depois a lista com o motivo da chave presa à vista, e o erro de uma parte sem esconder as outras', () => {
  const t = abrir();
  t.pagina.ler();
  assert.match(t.texto(), /Lendo o que o Claude tem…/);
  assert.deepEqual(t.pedidos, [{ tipo: 'ler', atualizar: false }]);
  t.lista(
    [
      item('skill', 'resumir'),
      item('skill', 'compasso:planejar', { origem: 'compasso', preso: 'O compasso precisa.' }),
    ],
    undefined,
    { plugins: 'demorou' },
  );
  assert.match(t.texto(), /resumir[\s\S]*O compasso precisa\./);
  assert.ok(t.chave('ligado:skill:compasso:planejar')!.disabled);
  assert.doesNotMatch(t.texto(), /demorou/);
  (t.raiz.querySelector('#extras-aba-plugin')!.onclick as () => void)();
  assert.match(t.texto(), /Não deu para ler os plugins: demorou\. O resto está certo\./);
});

test('várias chaves em seguida não se perdem, e a que falha volta e diz por quê', () => {
  const t = abrir();
  const um = item('skill', 'um');
  const dois = item('skill', 'dois');
  t.lista([um, dois]);
  t.clicar('ligado:skill:um', false);
  t.clicar('ligado:skill:dois', false);
  assert.equal(t.pedidos.length, 2);
  // a resposta do primeiro ainda não traz o segundo: ele segue como o dono deixou
  t.lista([{ ...um, ligado: false }, dois], t.pedidos[0]);
  assert.ok(!t.ligada('ligado:skill:um'));
  assert.ok(!t.ligada('ligado:skill:dois'));
  t.receber({ pedido: t.pedidos[1], erro: 'Não gravei.' });
  assert.ok(t.ligada('ligado:skill:dois'));
  assert.match(t.texto(), /Não mudou: Não gravei\./);
});

test('"Ligar todos" religa o plugin e depois o que ele destravou', () => {
  const t = abrir();
  const plugin = item('plugin', 'ajuda@loja', { ligado: false });
  const presa = item('mcp', 'plugin:ajuda:notas', {
    origem: 'plugin',
    plugin: 'ajuda@loja',
    ligado: false,
    preso: 'Sai junto.',
  });
  const noClaude = item('plugin', 'outro@loja', { ligado: false, desligado_no_claude: true });
  t.lista([plugin, presa, noClaude]);
  assert.match(t.texto(), /1 desligado no compasso/);
  (t.botao('Ligar todos').onclick as () => void)();
  assert.equal(t.pedidos.length, 1);
  t.lista([{ ...plugin, ligado: true }, { ...presa, preso: '' }, noClaude], t.pedidos[0]);
  assert.deepEqual(t.pedidos[1], {
    tipo: 'mudar',
    item: 'mcp',
    nome: 'plugin:ajuda:notas',
    campo: 'ligado',
    valor: true,
  });
  t.lista([{ ...plugin, ligado: true }, { ...presa, preso: '', ligado: true }, noClaude], t.pedidos[1]);
  assert.equal(t.pedidos.length, 2); // o desligado no Claude da pessoa não foi desligado aqui
  assert.match(t.texto(), /Tudo ligado de novo\./);
});

test('skill desligada que uma linha da tabela pede: a tela avisa que ali ela abre assim mesmo', () => {
  const t = abrir();
  t.tabela({ ok: { tabela: { padrao: {}, linhas: [{ titulo: 'Revisar', skills: ['resumir'] }] } } });
  t.lista([item('skill', 'resumir', { ligado: false })]);
  assert.match(t.texto(), /Está em Quem faz cada tarefa \(Revisar\): ali ela abre assim mesmo\./);
});

test('a leitura que falha não pede duas vezes para tentar de novo', () => {
  const t = abrir();
  t.pagina.ler();
  t.receber({
    pedido: { tipo: 'ler', atualizar: false },
    erro: 'O servidor do compasso não respondeu. Tente de novo.',
  });
  assert.match(t.texto(), /não respondeu\. Atualizar tenta de novo\./);
  assert.doesNotMatch(t.texto(), /Tente de novo/);
});

test('servidor sem a lista: a categoria some; e sem resposta, a tela diz o que fazer', () => {
  const t = abrir();
  t.pagina.ler();
  t.prazos.at(-1)!();
  assert.match(t.texto(), /Sem resposta: feche e abra o compasso\. Atualizar tenta de novo\./);
  t.receber(null);
  assert.deepEqual(t.sumiu, [true]);
  assert.ok(t.ConfigExtras.categoria.oculta);
});

test('o lado principal pede um por vez, com o projeto, e traduz servidor antigo e recusa', async () => {
  const rotas: [string, object | undefined][] = [];
  const respostas: (RespostaExtras | null)[] = [];
  let erro: Error | undefined;
  const pedir = async <T>(rota: string, corpo?: object) => {
    rotas.push([rota, corpo]);
    if (erro) throw erro;
    return { itens: [] } as T;
  };
  const mandar = extras({ pedir, ws: () => 'w 1' }, r => respostas.push(r));
  await mandar({ tipo: 'ler', atualizar: true });
  await mandar({ tipo: 'mudar', item: 'mcp', nome: 'notas', campo: 'todo_ajudante', valor: true });
  await extras({ pedir, ws: () => '' }, () => {})({ tipo: 'ler', atualizar: false });
  assert.deepEqual(rotas, [
    ['/api/extras?ws=w+1&atualizar=1', undefined],
    ['/api/extras', { ws: 'w 1', tipo: 'mcp', nome: 'notas', todo_ajudante: true }],
    ['/api/extras', undefined],
  ]);
  erro = new ErroHttp(409, 'Vem da política da empresa.');
  await mandar({ tipo: 'ler', atualizar: false });
  assert.equal((respostas.at(-1) as { erro: string }).erro, 'Vem da política da empresa.');
  erro = new ErroHttp(404, '404 page not found');
  await mandar({ tipo: 'ler', atualizar: false });
  assert.equal(respostas.at(-1), null);
});

test('pedido torto da tela é recusado', () => {
  const bom = { tipo: 'mudar', item: 'skill', nome: 'resumir', campo: 'ligado', valor: false };
  for (const ruim of [
    null,
    { ...bom, item: 'hook' },
    { ...bom, nome: '' },
    { ...bom, nome: 'a\nb' },
    { ...bom, campo: 'todo_ajudante' }, // só MCP
    { ...bom, valor: 'sim' },
  ])
    assert.throws(() => validar('extras', [ruim]), /invalido/);
});
