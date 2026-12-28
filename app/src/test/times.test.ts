// A página Times: as contas, a conferência do que chega, o lado principal e a tela com um DOM e um servidor de mentira.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { beforeEach } from 'node:test';
import { validar, type MissaoTela } from '../comum/ipc';
import { pedidoTimes, timesRecebidos, type PedidoTimes, type RespostaTimes, type TimeTela } from '../comum/times';
import { ErroHttp } from '../main/pedido';
import { times } from '../main/times';
import { documento, El, focar, guardado } from './dom-falso';
import { carregar } from './carregar';

const SCRIPTS = [
  ...['agentes', 'marcas', 'pecas-menu', 'pecas', 'pedidos-numerados', 'workflows-pedidos', 'times-pedidos'],
  ...['workflow-regras', 'pergunta-ok', 'abrir', 'tabela-regras', 'config-tabela-linha', 'workflow-editor-partes'],
  ...['times-regras', 'time-editor-membro', 'time-editor', 'config-times'],
];
const montar = carregar(
  SCRIPTS,
  '{ ConfigTimes, PedidosTimes, TimesRegras }',
  ['window', 'document', 'ponte', 'novoMenu', 'setTimeout', 'clearTimeout'],
  { campos: true, depois: `Pecas.menu = (ancora, itens) => novoMenu(itens);` },
);
type Scripts = {
  ConfigTimes: typeof ConfigTimes;
  PedidosTimes: typeof PedidosTimes;
  TimesRegras: typeof TimesRegras;
};

const sessao = new Map<string, string>();
const local = new Map<string, string>();
beforeEach(() => {
  sessao.clear();
  local.clear();
  documento.body.replaceChildren();
  focar(null);
});
const passar = () => new Promise(r => setImmediate(r));

const membro = (nome: string, mais: object = {}) => ({
  ...{ nome, faz: 'Escrever.', cli: 'claude', modelo: 'sonnet', effort: 'high', depois: false },
  ...{ muda: [] as string[], skills: [] as string[], agente: '', mcps: [] as string[] },
  ...mais,
});
const site = (mais: Partial<TimeTela> = {}): TimeTela => ({
  ...{ nome: 'Site', serve: 'Um site.', projeto: '', orquestrador: { modelo: 'opus', effort: 'high' } },
  membros: [membro('Textos', { muda: ['site\\textos'] }), membro('Visual', { agente: 'revisor' })],
  ...mais,
});
const lista = (itens: [string, string, TimeTela][] = [], mais: object = {}) => ({
  lista: {
    ...{ propostas: [], exemplo: site({ nome: 'Criar um site' }), projeto: 'C:\\Projetos\\horta', tokens: 33000 },
    ...{ skills: ['pintar'], mcps: ['notas'], desligadas: {}, comeca: true, espera: '', falha: '' },
    itens: itens.map(([chave, versao, time]) => ({ chave, versao, time, erro: '', aqui: !time.projeto })),
    ...mais,
  },
});

/** servidor: a resposta a cada pedido; o que a tela manda passa pela validação de verdade. */
async function abrir(servidor: (p: PedidoTimes) => RespostaTimes) {
  const pedidos: PedidoTimes[] = [];
  const menus: { texto: string; fazer: () => void }[][] = [];
  const sumiu: boolean[] = [];
  const usados: string[] = [];
  let responder: (n: number, r: RespostaTimes) => void = () => {};
  let aoEstado: (e: { missoes: MissaoTela[]; caminho: string }) => void = () => {};
  const ponte = {
    aoEstado: (f: typeof aoEstado) => void (aoEstado = f),
    times: (n: number, p: PedidoTimes) => {
      const [, valido] = validar('times', [n, JSON.parse(JSON.stringify(p))]);
      pedidos.push(valido);
      responder(n, servidor(valido));
    },
    aoTimes: (f: typeof responder) => void (responder = f),
    criarMissaoTime() {},
  };
  const janela = { sessionStorage: guardado(sessao), localStorage: guardado(local) };
  const relogio = (f: () => void, ms = 0) => !ms && setImmediate(f);
  const s = montar(
    janela,
    documento,
    ponte,
    (i: (typeof menus)[0]) => menus.push(i),
    relogio,
    () => {},
  ) as Scripts;
  const pagina = s.ConfigTimes.criar(
    { pedir: s.PedidosTimes.criar(ponte as never), usar: i => usados.push(i.chave) },
    x => sumiu.push(x),
    () => {},
    () => true,
  );
  const raiz = pagina.pagina[0] as unknown as El;
  documento.body.append(raiz);
  aoEstado({ missoes: [], caminho: 'C:\\Projetos\\horta' });
  pagina.ler();
  await passar();
  const achar = (k: string) => raiz.todos().find(e => e.getAttribute('data-k') === k);
  return {
    ...{ pagina, s, raiz, pedidos, menus, sumiu, usados, achar, categoria: s.ConfigTimes.categoria },
    foco: () => documento.activeElement?.getAttribute('data-k'),
    async clicar(k: string) {
      const b = achar(k);
      assert.ok(b, `sem o ${k}: ${raiz.textContent}`);
      (b.onclick as (e: object) => void)({ detail: 1 });
      await passar();
      await passar();
    },
    digitar(k: string, value: string) {
      const el = achar(k)!;
      el.value = value;
      (el.oninput as (e: object) => void)({ target: el });
    },
  };
}

test('antes de mandar: nome, parte, o mesmo lugar e alguém já; a recusa do servidor cai no campo do membro', async () => {
  const { s } = await abrir(() => lista());
  const R = s.TimesRegras;
  const f = R.doTime(site());
  assert.deepEqual([...R.conferir(f, [])], []);
  f.nome = ' ';
  f.membros[0].faz = '';
  f.membros[1].nome = 'TEXTOS';
  f.membros[1].muda = './site/, docs';
  assert.deepEqual([...R.conferir(f, []).keys()], ['nome', 'faz:1', 'nome:2', 'muda:2']);
  f.nome = 'Outro';
  assert.equal(R.conferir(f, ['outro']).get('nome'), 'Já há um time com este nome.');
  f.membros.forEach(m => (m.depois = true));
  assert.equal(R.conferir(f, []).get('depois:1'), 'Alguém tem de entrar já.');
  assert.deepEqual(R.paraEnviar(f).membros[1].muda, ['./site/', 'docs']);
  assert.equal(R.campoDaRecusa(f, 'skills, agente e mcps', 2), 'skills:2');
  assert.equal(R.campoDaRecusa(f, 'orquestrador.effort', 0), 'orq-effort');
  assert.equal(R.campoDaRecusa(f, 'agente', 1), '', 'campo que a tela não mostra: a recusa vai à barra');
});

test('o gasto é o de quem entra já em Claude, e a proposta diz o que muda', async () => {
  const { s } = await abrir(() => lista());
  const R = s.TimesRegras;
  const ms = [
    { cli: 'claude', depois: false },
    { cli: 'claude', depois: false },
    { cli: 'claude', depois: false },
  ];
  const tudo = [...ms, { cli: 'codex', depois: false }, { cli: 'claude', depois: true }];
  assert.equal(R.gasto(tudo, 33000), '4 abrem já, 1 entra depois · cerca de 100 mil tokens para abrir, mais o Codex');
  assert.equal(R.gasto([{ cli: 'codex', depois: false }], 33000), '1 abre já · o gasto do Codex ainda não foi medido');
  const novo = site({ membros: [membro('Visual', { agente: 'revisor', modelo: 'opus' }), membro('Fotos')] });
  assert.deepEqual(R.mudancas(site(), novo), ['Visual: muda o modelo.', 'Entra Fotos.', 'Sai Textos.']);
});

test('os limites da tela são os do servidor', async () => {
  const { s } = await abrir(() => lista());
  const regras = JSON.parse(readFileSync(join(__dirname, '../../../nucleo/testdata/contrato/regras.json'), 'utf8'));
  const M = s.TimesRegras.MAX;
  assert.deepEqual(regras.times, {
    ...{ membros_min: M.membrosMin, membros_max: M.membrosMax, letras_do_membro: M.letrasDoMembro },
    ...{ letras_da_parte: M.letrasDaParte, caminhos: M.caminhos, letras_do_nome: M.letrasDoNome },
    ...{ letras_do_serve: M.letrasDoServe, skills: M.skills },
  });
});

test('o que vem da tela e do servidor é conferido; o servidor antigo responde null, e o 409 diz que mudou', async () => {
  for (const ruim of [
    { tipo: 'apagar', chave: '..', versao: '' },
    { tipo: 'apagar', chave: 'a\\b', versao: '' },
    { tipo: 'gravar', chave: '', versao: '', time: { ...site(), membros: [{ nome: 1 }] } },
    { tipo: 'proposta', chave: 'site', versao: 'ab', versaoAtual: '', ok: 'sim', resposta: '' },
  ])
    assert.throws(() => pedidoTimes(ruim), /pedido de time invalido/);
  const lido = timesRecebidos({ itens: [{ chave: 'a', time: { nome: 'A\u202e', membros: [{ faz: 'x\u0007' }] } }] });
  assert.deepEqual([lido.itens[0].time.nome, lido.itens[0].time.membros[0].faz, lido.tokens], ['A', 'x', 0]);

  const com = (e: Error) =>
    new Promise<RespostaTimes>(
      ok => void times({ pedir: () => Promise.reject(e), ws: () => 'ws' }, (_n, r) => ok(r))(1, { tipo: 'ler' }),
    );
  assert.equal(await com(new ErroHttp(404, '404 page not found')), null);
  assert.deepEqual(await com(new ErroHttp(409, 'mudou')), { erro: 'mudou', mudou: true });
  assert.deepEqual(await com(new ErroHttp(400, 'não dá', { erro: 'não dá', campo: 'faz', membro: 2 })), {
    ...{ erro: 'não dá', mudou: false, campo: 'faz', membro: 2 },
  });
});

test('pelo exemplo: a recusa abre o membro com o teclado no campo, o F5 não perde o texto, e salva', async () => {
  let recusar = true;
  const servidor = (p: PedidoTimes): RespostaTimes => {
    if (p.tipo !== 'gravar') return lista();
    return recusar ? { erro: 'a skill x não está', mudou: false, campo: 'skills', membro: 2 } : { gravado: 'criar' };
  };
  let t = await abrir(servidor);
  assert.match(t.raiz.textContent, /Você ainda não tem times/);
  await t.clicar('exemplo');
  await t.clicar('salvar');
  assert.equal(t.foco(), 'skills:2');
  assert.match(t.raiz.textContent, /A skill x não está\./);
  assert.match(t.raiz.textContent, /Falta corrigir 1 campo/);
  t.digitar('serve', 'Outro texto.');

  documento.body.replaceChildren(); // F5: a tela nasce de novo, com o que ficou guardado
  focar(null);
  t = await abrir(servidor);
  assert.equal(t.achar('serve')?.value, 'Outro texto.');
  recusar = false;
  await t.clicar('salvar');
  const g = t.pedidos.find(p => p.tipo === 'gravar')!;
  assert.ok(g.tipo === 'gravar' && g.chave === '' && g.time.serve === 'Outro texto.');
  assert.equal(g.time.membros[1].agente, 'revisor', 'o campo que a tela não mostra não se perde');
  assert.match(t.raiz.textContent, /"Criar um site" salvo/);
  assert.equal(local.size, 0);
});

test('mudou por fora: nada é salvo, e gravar por cima usa a versão de agora', async () => {
  let versao = 'a1';
  const t = await abrir(p => {
    if (p.tipo !== 'gravar') return lista([['site', versao, site()]]);
    if (p.versao !== versao) return { erro: 'o time mudou', mudou: true };
    return { gravado: 'site' };
  });
  await t.clicar('editar:site');
  t.digitar('serve', 'Meu.');
  versao = 'b2';
  await t.clicar('salvar');
  assert.match(t.raiz.textContent, /Este time mudou por fora/);
  assert.equal(t.foco(), 'por-cima');
  await t.clicar('por-cima');
  assert.match(t.raiz.textContent, /"Site" salvo/);
});

test('descartar e apagar têm Desfazer, e nada abre janela', async () => {
  let apagado = false;
  const t = await abrir(p => {
    if (p.tipo === 'ler') return lista(apagado ? [] : [['site', 'a1', site()]]);
    apagado = p.tipo === 'apagar';
    return { feito: true };
  });
  await t.clicar('editar:site');
  t.digitar('serve', 'Meu.');
  await t.clicar('descartar');
  assert.match(t.raiz.textContent, /Descartei o que não estava salvo/);
  await t.clicar('desdescartar');
  assert.equal(t.achar('serve')?.value, 'Meu.');
  await t.clicar('voltar');
  assert.match(t.raiz.textContent, /Rascunho por salvar: "Site"/);

  await t.clicar('mais:site');
  t.menus
    .at(-1)!
    .find(i => i.texto === 'Apagar')!
    .fazer();
  await passar();
  await passar();
  assert.equal(t.foco(), 'desapagar');
  await t.clicar('desapagar');
  assert.deepEqual(
    t.pedidos.filter(p => p.tipo === 'apagar' || p.tipo === 'desfazer'),
    [
      { tipo: 'apagar', chave: 'site', versao: 'a1' },
      { tipo: 'desfazer', chave: 'site', versao: 'a1' },
    ],
  );
});

test('a proposta: ver o time e aprovar com a versão que se leu; o servidor antigo não mostra a página', async () => {
  const proposta = { chave: 'site', versao: 'c3', versaoAtual: 'a1', time: site({ serve: 'Outro.' }), erro: '' };
  const t = await abrir(p =>
    p.tipo === 'ler'
      ? lista([['site', 'a1', site()]], { propostas: [{ ...proposta, missao: 'M1', pergunta: 'P2', quem: 'O1' }] })
      : { feito: true },
  );
  await t.clicar('ver:site');
  assert.match(t.raiz.textContent, /O orquestrador O1 propôs.*uma mudança.*ainda não vale/);
  assert.match(t.raiz.textContent, /Para que serve\./);
  await t.clicar('aprovar');
  assert.deepEqual(
    t.pedidos.find(p => p.tipo === 'proposta'),
    {
      ...{ tipo: 'proposta', chave: 'site', versao: 'c3', versaoAtual: 'a1', ok: true, resposta: '' },
    },
  );

  const antigo = await abrir(() => null);
  assert.equal(antigo.categoria.oculta, true);
});

test('recusar a proposta: o campo abre na barra, sem janela, e a recusa leva o que falta', async () => {
  const proposta = { chave: 'site', versao: 'c3', versaoAtual: 'a1', time: site({ serve: 'Outro.' }), erro: '' };
  const t = await abrir(p =>
    p.tipo === 'ler'
      ? lista([['site', 'a1', site()]], { propostas: [{ ...proposta, missao: 'M1', pergunta: 'P2', quem: 'O1' }] })
      : { feito: true },
  );
  const campo = () => t.raiz.todos().find(e => e.tag === 'textarea');
  const barra = () => t.raiz.querySelector('.wf-barra')!;
  await t.clicar('ver:site');
  await t.clicar('recusar');
  assert.deepEqual([t.achar('aprovar'), documento.activeElement], [undefined, campo()]);
  (barra().querySelector('.decisao-nao')!.onkeydown as (e: object) => void)({
    ...{ key: 'Escape', preventDefault() {}, stopPropagation() {} },
  });
  assert.deepEqual([campo(), t.foco()], [undefined, 'recusar']);
  await t.clicar('recusar');
  campo()!.value = 'falta quem revise';
  const enviar = barra()
    .todos()
    .find(e => e.tag === 'button' && e.textContent === 'Recusar')!;
  (enviar.onclick as (e: object) => void)({ detail: 1 });
  await passar();
  await passar();
  assert.deepEqual(
    t.pedidos.find(p => p.tipo === 'proposta'),
    {
      ...{ tipo: 'proposta', chave: 'site', versao: 'c3', versaoAtual: 'a1', ok: false, resposta: 'falta quem revise' },
    },
  );
});

test('Usar: só os que valem no projeto e não têm erro; servidor de antes não oferece', async () => {
  const itens: [string, string, TimeTela][] = [
    ['site', 'a1', site()],
    ['de-la', 'b2', site({ nome: 'De lá', projeto: 'D:\\outro' })],
  ];
  const t = await abrir(() => lista(itens));
  await t.clicar('usar:site');
  assert.deepEqual([t.usados, !!t.achar('usar:de-la')], [['site'], false]);
  const home = await abrir(() => lista(itens, { projeto: '' }));
  assert.ok(home.achar('usar:de-la'), 'na Home, o projeto se escolhe no clique');
  const antigo = await abrir(() => lista(itens, { comeca: false }));
  assert.equal(antigo.achar('usar:site'), undefined);
});

test('guardar como time: o editor vem preenchido, sem gravar, e o rascunho que havia fica', async () => {
  const veio = {
    daMissao: {
      time: site({ membros: [membro('Textos'), membro('Textos', { skills: ['sumiu'] })] }),
      notas: ['Ficou de fora Layout: falhou.'],
      avisos: [
        { membro: 2, campo: 'skills', msg: 'a skill sumiu não está nesta máquina' },
        { membro: 1, campo: 'agente', msg: 'o agente saiu' },
      ],
    },
  };
  const t = await abrir(p => (p.tipo === 'de-missao' ? veio : lista([['site', 'a1', site()]])));
  await t.pagina.guardar('M3');
  await passar();
  assert.notEqual(t.achar('nome')?.value, 'Site', 'o salvo de mesmo nome não é tomado');
  assert.match(t.raiz.textContent, /Ficou de fora Layout: falhou\./);
  assert.match(t.raiz.textContent, /Já há um membro com este nome\./);
  assert.match(t.raiz.textContent, /A skill sumiu não está nesta máquina\./);
  assert.match(t.raiz.textContent, /Textos: O agente saiu\./);
  assert.match(t.raiz.textContent, /Falta corrigir 2 campos/);
  assert.ok(!t.pedidos.some(p => p.tipo === 'gravar'));
  t.digitar('serve', 'Mexi.');
  await t.pagina.guardar('M4');
  await passar();
  assert.equal(t.achar('serve')?.value, 'Mexi.');
  assert.match(t.raiz.textContent, /Salve ou descarte antes de abrir outro/);
});
