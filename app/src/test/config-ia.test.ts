// A página de uma IA em "Suas IAs" (hoje a do Claude), com um DOM e uma ponte de mentira: o que cada controle manda, o que aparece em cada
// estado e as contas puras dela. O que a tela manda passa pela validação de verdade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { ModeloClaude, ModelosClaude, PedidoIaClaude, RespostaIaClaude } from '../comum/ia-claude';
import { validar, type Config, type IaTela } from '../comum/ipc';
import { usoTela, type UsoTela } from '../comum/uso';
import { documento, El } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const SCRIPTS = [
  'agentes',
  'marcas',
  'pecas',
  'pedidos-numerados',
  'uso',
  'config-ia-campos',
  'config-ia-claude',
].concat([...['config-ia-modelos', 'config-ia-cli', 'config-ia', 'config-ias', 'abrir']]);
type Item = Extract<ItemMenu, { texto: string }>;
const montar = runInThisContext(`(function (window, document, ponte, aoMenu, setTimeout, clearTimeout) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${SCRIPTS.map(ler).join('\n')}
  Pecas.menu = (ancora, itens) => aoMenu(itens);
  return { ConfigIas, ConfigIa, ModelosDaIa, IA_CLAUDE }; })`);

const MODELOS: ModelosClaude = {
  lista: [
    { id: 'fable', nome: 'Fable', hoje: 'Fable 5.2', efforts: ['low', 'high'] },
    { id: 'opus', nome: 'Opus', effort: 'high' },
    { id: 'sonnet', nome: 'Sonnet', fora: true },
    { id: 'haiku', nome: 'Haiku' },
  ],
  padrao: '',
  lida_em: '',
  versao: '',
};
const CONFIG: Config = {
  bypass_orquestrador: true,
  uso_ligado: true,
  uso_teto_5h_pct: 90,
  uso_teto_semana_pct: 85,
  claude_ligado: true,
  ias_ordem: ['claude', 'codex', 'antigravity'],
  claude_permissao: 'bypass',
  claude_verbose: false,
  claude_idioma: 'padrao',
  claude_compactar: 'automatico',
  claude_assinar: true,
  claude_barra_5h: true,
  claude_barra_semana: true,
  claude_barra_fable: false,
  claude_ultimo_padrao: false,
  claude_modelos: MODELOS,
};
const IAS: IaTela[] = [
  { chave: 'claude', nome: 'Claude Code', instalada: true, versao: '2.1.357', caminho: 'C:\\claude.exe' },
  { chave: 'codex', nome: 'Codex', instalada: false, versao: '', caminho: '' },
];
const ASSINATURA: RespostaIaClaude = {
  pedido: 'conta',
  ok: { situacao: 'assinatura', plano: 'max', pasta: 'C:\\x\\.claude' },
};
const uso = (mais: object = {}): UsoTela =>
  usoTela({
    ligado: true,
    teto5h: 90,
    tetoSemana: 85,
    ias: [{ ia: 'claude', janelas: [{ nome: 'semana', usado: 80 }] }],
    ...mais,
  });

function abrir({
  qual = 'claude',
  ias = IAS as IaTela[] | null,
  config = CONFIG as Config | null,
  mudarTabela = (() => {}) as (t: PaginaIa) => void,
} = {}) {
  const gravou: Partial<Config>[] = [];
  const pedidos: PedidoIaClaude[] = [];
  const idas: string[] = [];
  const terminais: string[] = [];
  const respostas: Partial<Record<PedidoIaClaude['tipo'], RespostaIaClaude | null>> = { conta: ASSINATURA };
  const gancho: { aoPedir?: (p: PedidoIaClaude) => void } = {};
  let menu: Item[] = [];
  let mandarIas: (l: IaTela[]) => void = () => {};
  let mandarUso: (u: UsoTela | null) => void = () => {};
  let lidas = 0;
  const m = montar(
    { localStorage: { getItem: () => null } },
    documento,
    {
      aoIas: (f: typeof mandarIas) => (mandarIas = f),
      aoUso: (f: typeof mandarUso) => (mandarUso = f),
      atualizarUso: () => lidas++,
    },
    (i: ItemMenu[]) => (menu = i.filter((x): x is Item => typeof x === 'object' && 'texto' in x)),
    () => 0,
    () => {},
  ) as {
    ConfigIas: typeof ConfigIas;
    ConfigIa: typeof ConfigIa;
    ModelosDaIa: typeof ModelosDaIa;
    IA_CLAUDE: typeof IA_CLAUDE;
  };
  mudarTabela(m.IA_CLAUDE);
  const pedir = async (p: PedidoIaClaude) => {
    pedidos.push(validar('ia-claude', [1, JSON.parse(JSON.stringify(p))])[1]);
    gancho.aoPedir?.(p);
    return respostas[p.tipo] ?? null;
  };
  const p = m.ConfigIas.criar(
    x => idas.push(x),
    () => qual || undefined,
    x => gravou.push(validar('config-mudar', [JSON.parse(JSON.stringify(x))])[0]),
    { pedir, levar: pedir, abrirTerminal: () => terminais.push('claude') },
  );
  const raiz = p.pagina[0] as unknown as El;
  const visivel = (e: El): boolean => !e.hidden && (!e.pai || visivel(e.pai));
  const k = (chave: string) => raiz.todos().find(e => e.dataset.k === chave && visivel(e));
  p.pintar(config, '');
  if (ias) mandarIas(ias);
  p.desenhar();
  return {
    ...{ gancho, m, p, raiz, k, gravou, pedidos, idas, terminais, respostas },
    lidas: () => lidas,
    ias: (l: IaTela[]) => mandarIas(l),
    uso: (u: UsoTela | null) => mandarUso(u),
    apertar: async (chave: string) => {
      const e = k(chave);
      assert.ok(e && !e.disabled, `${chave} existe e está ligado`);
      (e.onclick as (ev: object) => void)({ currentTarget: e });
      await new Promise(ok => setImmediate(ok));
    },
    escolher: (chave: string, value: string | boolean) => {
      const e = k(chave)!;
      Object.assign(e, typeof value === 'string' ? { value } : { checked: value });
      (e.onchange as (ev: object) => void)({ target: e });
    },
    menu: (texto: string) => menu.find(i => i.texto === texto),
    menus: () => menu.map(i => i.texto),
    texto: () => {
      const de = (e: El): string => (e.hidden ? '' : e.childNodes.map(n => (n instanceof El ? de(n) : n)).join(' '));
      return de(raiz);
    },
  };
}

test('cada escolha simples manda só o campo dela', () => {
  const t = abrir();
  t.escolher('claude_permissao', 'perguntar');
  t.escolher('claude_verbose', true);
  t.escolher('claude_idioma', 'pt');
  t.escolher('claude_compactar', '100k');
  t.escolher('claude_assinar', false);
  t.escolher('claude_barra_5h', false);
  t.escolher('claude_barra_fable', true);
  t.escolher('claude_ultimo_padrao', true);
  t.escolher('uso_teto_5h_pct', '75'); // número, e não texto
  assert.deepEqual(t.gravou, [
    { claude_permissao: 'perguntar' },
    { claude_verbose: true },
    { claude_idioma: 'pt' },
    { claude_compactar: '100k' },
    { claude_assinar: false },
    { claude_barra_5h: false },
    { claude_barra_fable: true },
    { claude_ultimo_padrao: true },
    { uso_teto_5h_pct: 75 },
  ]);
});

test('a página mostra o que o servidor disse, também o que foi gravado fora das opções; a recusa volta ao que vale', () => {
  const t = abrir({ config: { ...CONFIG, uso_teto_semana_pct: 83, claude_permissao: 'edicoes' } });
  assert.equal(t.k('uso_teto_semana_pct')!.value, '83');
  assert.match(t.texto(), /Edita sozinho e pede antes de rodar comandos\. +Só nos terminais que você abre/);
  t.escolher('claude_idioma', 'es');
  t.p.pintar(CONFIG, 'não deu');
  assert.equal(t.k('claude_idioma')!.value, 'padrao');
  assert.match(t.texto(), /não deu/);
});

test('nada na tela fala em OAuth, nem usa o nome interno de uma opção', async () => {
  const t = abrir();
  t.p.procurar();
  await new Promise(ok => setImmediate(ok));
  assert.match(t.texto(), /Conectado com a sua assinatura/);
  assert.match(t.texto(), /Plano Max/);
  assert.doesNotMatch(t.texto(), /oauth|xhigh|automatico/i);
});

test('mover um modelo conta só quem está na lista, e quem saiu fica no lugar', () => {
  const { mover } = abrir().m.ModelosDaIa;
  const { lista } = MODELOS;
  assert.deepEqual(mover(lista, 'opus', 1), ['fable', 'haiku', 'sonnet', 'opus']);
  assert.deepEqual(mover(lista, 'opus', -1), ['opus', 'fable', 'sonnet', 'haiku']);
  assert.equal(mover(lista, 'fable', -1), null);
  assert.equal(mover(lista, 'haiku', 1), null);
});

test('modelos: ordem, padrão, esforço, tirar e pôr de volta mandam a mudança, e não a lista', async () => {
  const t = abrir();
  t.respostas.modelos = { pedido: 'modelos', ok: true };
  const esperado: PedidoIaClaude[] = [];
  const mandou = (mudanca: object) => {
    esperado.push({ tipo: 'modelos', mudanca });
    assert.deepEqual(t.pedidos, esperado);
  };
  await t.apertar('1:fable');
  mandou({ ordem: ['opus', 'fable', 'sonnet', 'haiku'] });
  await t.apertar('padrao:opus');
  mandou({ padrao: 'opus' });
  t.escolher('effort:fable', 'high');
  await new Promise(ok => setImmediate(ok));
  mandou({ modelo: 'fable', effort: 'high' });
  await t.apertar('mais:haiku');
  t.menu('Tirar da lista')!.fazer!();
  await new Promise(ok => setImmediate(ok));
  mandou({ modelo: 'haiku', fora: true });
  await t.apertar('volta:sonnet');
  mandou({ modelo: 'sonnet', fora: false });
  assert.ok(t.k('-1:fable')!.disabled && t.k('1:haiku')!.disabled); // as pontas
  assert.deepEqual(
    t.k('effort:fable')!.children.map(o => o.textContent),
    ['Esforço: padrão', 'Esforço: baixo', 'Esforço: alto'],
  );
});

test('dois cliques seguidos valem os dois: o segundo parte da lista que o primeiro deixou', async () => {
  const t = abrir();
  const descer = t.k('1:fable')!.onclick as () => void;
  t.gancho.aoPedir = p => {
    const { ordem } = (p as { mudanca: { ordem: string[] } }).mudanca;
    const lista = ordem.map(id => MODELOS.lista.find(m => m.id === id)!);
    t.p.pintar({ ...CONFIG, claude_modelos: { ...MODELOS, lista } }, '');
  };
  t.respostas.modelos = { pedido: 'modelos', ok: true };
  descer();
  descer();
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(
    t.pedidos.map(p => p.tipo === 'modelos' && p.mudanca.ordem),
    [
      ['opus', 'fable', 'sonnet', 'haiku'],
      ['opus', 'haiku', 'sonnet', 'fable'],
    ],
  );
});

test('sem padrão escolhido, a tela diz que vale o do Claude dele; com um, dá para voltar', async () => {
  const t = abrir();
  assert.match(t.texto(), /Modelo padrão: +o do seu Claude/);
  assert.equal(t.k('sem-padrao'), undefined);
  t.p.pintar({ ...CONFIG, claude_modelos: { ...MODELOS, padrao: 'opus' } }, '');
  assert.match(t.texto(), /Modelo padrão: +Opus, esforço alto/);
  assert.equal(t.k('padrao:opus'), undefined);
  await t.apertar('mais:opus');
  assert.deepEqual(t.menus(), ['Deixar de ser o padrão']); // o padrão não sai da lista
  t.respostas.modelos = { pedido: 'modelos', ok: true };
  await t.apertar('sem-padrao');
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'modelos', mudanca: { padrao: '' } });
});

test('atualizar a lista: diz os novos, que nada mudou ou por que não se sabe; o erro do modelo fica na linha dele', async () => {
  const t = abrir();
  const { resultado } = t.m.ModelosDaIa;
  assert.equal(resultado({ novos: ['Opus 9'], conferida: true, aviso: '' }), 'Entrou no fim da lista: Opus 9.');
  assert.match(resultado({ novos: [], conferida: true, aviso: '' }), /nenhum modelo novo/);
  assert.equal(resultado({ novos: [], conferida: false, aviso: 'Sem internet.' }), 'Sem internet.');
  t.respostas['atualizar-modelos'] = {
    pedido: 'atualizar-modelos',
    ok: { novos: ['Opus 9'], conferida: true, aviso: '' },
  };
  await t.apertar('atualizar-modelos');
  assert.match(t.texto(), /Entrou no fim da lista: Opus 9/);
  t.respostas.modelos = { pedido: 'modelos', erro: 'o Haiku não aceita esse esforço', campo: 'effort' };
  t.escolher('effort:haiku', 'max');
  await new Promise(ok => setImmediate(ok));
  const linha = t.k('effort:haiku')!.closest('li')!;
  assert.match(linha.textContent, /o Haiku não aceita esse esforço/);
});

test('adicionar pelo ID: o erro fica no campo, com o que foi escrito; certo, o campo esvazia', async () => {
  const t = abrir();
  const id = t.raiz.todos().find(e => e.getAttribute('aria-label') === 'ID do modelo')!;
  id.value = ' claude-opus-9-9 ';
  t.respostas['adicionar-modelo'] = { pedido: 'adicionar-modelo', erro: 'esse modelo não existe', campo: 'id' };
  await t.apertar('adicionar');
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'adicionar-modelo', id: 'claude-opus-9-9' });
  assert.deepEqual([id.value, id.getAttribute('aria-invalid')], [' claude-opus-9-9 ', 'true']);
  assert.match(t.texto(), /esse modelo não existe/);
  t.respostas['adicionar-modelo'] = { pedido: 'adicionar-modelo', ok: { nome: 'Opus 4.6' } };
  await t.apertar('adicionar');
  assert.deepEqual([id.value, id.getAttribute('aria-invalid')], ['', null]);
  assert.match(t.texto(), /Opus 4\.6 entrou no fim da lista/);
});

test('ordem das IAs, desligar com confirmação na página e ligar', async () => {
  const t = abrir();
  const { moverIa } = t.m.ConfigIa;
  assert.deepEqual(moverIa(['codex', 'claude'], 'claude', 1), ['codex', 'antigravity', 'claude']);
  assert.equal(moverIa(undefined, 'claude', -1), null);
  await t.apertar('mais');
  assert.deepEqual(t.menus(), ['Descer na ordem das IAs', 'Desligar o Claude Code']);
  t.menu('Descer na ordem das IAs')!.fazer!();
  t.menu('Desligar o Claude Code')!.fazer!();
  assert.deepEqual(t.gravou, [{ ias_ordem: ['codex', 'claude', 'antigravity'] }]); // perguntou, e ainda não desligou
  await t.apertar('cancelar');
  assert.equal(t.k('desligar'), undefined);
  t.menu('Desligar o Claude Code')!.fazer!();
  await t.apertar('desligar');
  assert.deepEqual(t.gravou[1], { claude_ligado: false });
  t.p.pintar({ ...CONFIG, claude_ligado: false }, '');
  assert.match(t.texto(), /Desligado no compasso/);
  assert.ok(t.k('abrir')!.disabled);
  assert.equal(t.k('claude_idioma'), undefined);
  assert.ok(t.k('uso_teto_5h_pct')); // vale também para as outras IAs
  await t.apertar('ligar');
  assert.deepEqual(t.gravou[2], { claude_ligado: true });
});

test('conta: falta entrar segura o "Abrir terminal"; o login acabou, a conta é lida de novo e os limites também', async () => {
  const t = abrir();
  t.respostas.conta = { pedido: 'conta', ok: { situacao: 'fora', plano: '', pasta: 'C:\\x' } };
  t.p.procurar();
  await new Promise(ok => setImmediate(ok));
  assert.match(t.texto(), /Falta entrar na sua conta/);
  assert.ok(t.k('abrir')!.disabled);
  t.respostas.entrar = { pedido: 'entrar', erro: 'O login já está aberto num terminal.', campo: '' };
  await t.apertar('entrar');
  assert.match(t.texto(), /O login já está aberto num terminal/);
  t.respostas.entrar = { pedido: 'entrar', ok: true };
  await t.apertar('entrar');
  t.respostas.conta = ASSINATURA;
  t.ias(IAS); // é assim que o lado principal diz que o terminal acabou
  await new Promise(ok => setImmediate(ok));
  assert.match(t.texto(), /Conectado com a sua assinatura/);
  assert.equal(t.lidas(), 1);
  await t.apertar('abrir');
  assert.deepEqual(t.terminais, ['claude']);
  const antes = t.pedidos.length;
  t.ias(IAS); // o menu de abrir também pede as IAs: não relê a conta à toa
  assert.equal(t.pedidos.length, antes);
});

test('versão e diagnóstico: em dia desliga o Atualizar, sem internet diz por quê, e a versão nova apaga a comparação', async () => {
  const t = abrir();
  const versao = (mais: object): RespostaIaClaude => ({
    pedido: 'versao',
    ok: { caminho: 'C:\\claude.exe', instalada: '2.1.357', disponivel: '', emDia: null, erro: '', ...mais },
  });
  assert.match(t.texto(), /Instalada: 2\.1\.357\./);
  t.respostas.versao = versao({ erro: 'Não consegui ver a versão mais nova.' });
  await t.apertar('versao');
  assert.match(t.texto(), /Não consegui ver a versão mais nova/);
  assert.ok(!t.k('atualizar')!.disabled);
  t.respostas.versao = versao({ disponivel: '2.1.358', emDia: false });
  await t.apertar('versao');
  assert.match(t.texto(), /Disponível: 2\.1\.358/);
  t.ias([{ ...IAS[0], versao: '2.1.358' }]);
  assert.match(t.texto(), /Instalada: 2\.1\.358\./);
  assert.doesNotMatch(t.texto(), /Disponível/);
  t.respostas.versao = versao({ instalada: '2.1.358', disponivel: '2.1.358', emDia: true });
  await t.apertar('versao');
  assert.ok(t.k('atualizar')!.disabled);
  t.respostas.diagnostico = {
    pedido: 'diagnostico',
    ok: { itens: [{ nivel: 'erro', texto: 'Erro num arquivo', detalhe: 'C:\\x: Invalid JSON' }], saida: 'doctor' },
  };
  await t.apertar('diagnostico');
  assert.match(t.texto(), /erro: +Erro num arquivo +C:\\x: Invalid JSON/);
});

test('limites: lendo, desligada, sem leitura, número velho e o teto passado', () => {
  const t = abrir();
  assert.match(t.texto(), /Lendo os limites…/);
  t.uso(uso());
  assert.match(t.texto(), /Semana.*perto do teto.*80%/);
  t.uso(uso({ ias: [{ ia: 'claude', semLeitura: 'Sem resposta. Tento de novo sozinho' }] }));
  assert.match(t.texto(), /Sem resposta\. Tento de novo sozinho/);
  t.uso(uso({ ligado: false }));
  assert.match(t.texto(), /A leitura dos limites está desligada/);
  (t.k('ligar-uso')!.onclick as () => void)();
  assert.deepEqual(t.idas, ['limite']);
  t.uso(null);
  assert.match(t.texto(), /feche e abra o compasso/);
});

test('Claude não instalado: diz como instalar e não oferece o que não funciona', () => {
  const t = abrir({ ias: [{ ...IAS[0], instalada: false, versao: '', caminho: '' }] });
  assert.match(t.texto(), /não instalada/);
  assert.match(t.texto(), /irm https:\/\/claude\.ai\/install\.ps1 \| iex/);
  for (const chave of ['abrir', 'mais', 'entrar', 'atualizar', 'claude_idioma', 'effort:opus'])
    assert.equal(t.k(chave), undefined, chave);
});

test('servidor antigo, lado principal antigo e sem servidor: some o que não funciona, e a página diz o que fazer', async () => {
  const antigo = abrir({ config: { bypass_orquestrador: true } });
  assert.match(antigo.texto(), /feche e abra o compasso/);
  for (const chave of ['mais', 'claude_idioma', 'claude_barra_5h', 'uso_teto_5h_pct', 'atualizar-modelos'])
    assert.equal(antigo.k(chave), undefined, chave);

  const principal = abrir();
  principal.respostas.conta = null;
  principal.p.procurar();
  await new Promise(ok => setImmediate(ok));
  assert.match(principal.texto(), /feche e abra o compasso/);
  for (const chave of ['entrar', 'versao', 'diagnostico', 'atualizar-modelos'])
    assert.equal(principal.k(chave), undefined, chave);
  assert.ok(principal.k('claude_idioma'));

  assert.equal(abrir({ config: null }).k('claude_idioma'), undefined);
});

test('Suas IAs: o cartão do Claude diz a situação e com que abre; os outros seguem como eram', async () => {
  const t = abrir({ qual: '' });
  assert.match(t.texto(), /Claude Code +ligada +2\.1\.357 +abre com o modelo do seu Claude/);
  assert.match(t.texto(), /Codex +não instalada +não encontrada neste computador/);
  t.p.pintar({ ...CONFIG, claude_modelos: { ...MODELOS, padrao: 'opus' } }, '');
  assert.match(t.texto(), /abre com Opus, esforço alto/);
  await t.apertar('claude');
  assert.deepEqual(t.idas, ['ias/claude']);
  t.p.pintar({ ...CONFIG, claude_ligado: false }, '');
  assert.match(t.texto(), /Claude Code +desligada/);
});

test('modelo com esforço que esta tela não conhece continua escolhido', () => {
  const lista: ModeloClaude[] = [{ id: 'opus', nome: 'Opus', effort: 'novo', efforts: ['low'] }];
  const t = abrir({ config: { ...CONFIG, claude_modelos: { ...MODELOS, lista } } });
  assert.equal(t.k('effort:opus')!.value, 'novo');
});

test('o que a tabela da IA não tem não aparece na página', () => {
  const t = abrir({
    mudarTabela: ia => {
      delete ia.porId;
      delete ia.diagnostico;
      delete ia.jeito.claude_assinar;
      delete ia.barra.claude_barra_fable;
    },
  });
  for (const chave of ['adicionar', 'diagnostico', 'claude_assinar', 'claude_barra_fable'])
    assert.equal(t.k(chave), undefined, chave);
  assert.doesNotMatch(t.texto(), /Adicionar pelo ID|Diagnóstico \(|Assinar commits/);
  assert.ok(t.k('claude_idioma') && t.k('versao'));
});
