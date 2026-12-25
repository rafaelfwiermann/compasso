// As páginas do Codex e do Antigravity em "Suas IAs": o que cada uma manda e não tem, e quando não pode aparecer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelosClaude } from '../comum/ia-claude';
import type { Config, IaTela } from '../comum/ipc';
import { abrir, CONFIG, IAS } from './pagina-ia-falsa';

const VAZIA: ModelosClaude = { lista: [], padrao: '', lida_em: '', versao: '' };
const TODAS: Config = {
  ...CONFIG,
  codex_ligado: true,
  codex_permissao: 'padrao',
  codex_verbose: false,
  codex_idioma: 'padrao',
  codex_compactar: 'automatico',
  codex_rapido: false,
  codex_barra_5h: true,
  codex_barra_semana: true,
  codex_ultimo_padrao: false,
  codex_teto_5h_pct: 90,
  codex_teto_semana_pct: 85,
  codex_modelos: {
    ...VAZIA,
    lista: [
      { id: 'gpt-a', nome: 'GPT-A', efforts: ['low', 'ultra', 'persistent'] },
      { id: 'gpt-b', nome: 'GPT-B' },
    ],
  },
  antigravity_ligado: true,
  antigravity_permissao: 'padrao',
  antigravity_verbose: false,
  antigravity_barra_5h: true,
  antigravity_barra_semana: true,
  antigravity_ultimo_padrao: false,
  antigravity_teto_5h_pct: 90,
  antigravity_teto_semana_pct: 85,
  antigravity_modelos: VAZIA,
};
const TRES: IaTela[] = [
  { ...IAS[0], pagina: true },
  { chave: 'codex', nome: 'Codex', instalada: true, versao: '0.180.0', caminho: 'C:\\codex.exe', pagina: true },
  { chave: 'antigravity', nome: 'Antigravity', instalada: true, versao: '1.6.3', caminho: 'C:\\agy.exe', pagina: true },
];
const abrirDe = (qual: string, mais = {}) => abrir({ qual, ias: TRES, config: TODAS, ...mais });
const respirar = () => new Promise(ok => setImmediate(ok));

test('Codex e Antigravity: cada escolha manda o campo da IA dela, e a página só tem o que ela faz', () => {
  const codex = abrirDe('codex');
  codex.escolher('codex_permissao', 'perguntar');
  codex.escolher('codex_verbose', true);
  codex.escolher('codex_idioma', 'es');
  codex.escolher('codex_compactar', '100k');
  codex.escolher('codex_rapido', true);
  codex.escolher('codex_barra_5h', false);
  codex.escolher('codex_ultimo_padrao', true);
  codex.escolher('codex_teto_semana_pct', '70');
  assert.deepEqual(codex.gravou, [
    { codex_permissao: 'perguntar' },
    { codex_verbose: true },
    { codex_idioma: 'es' },
    { codex_compactar: '100k' },
    { codex_rapido: true },
    { codex_barra_5h: false },
    { codex_ultimo_padrao: true },
    { codex_teto_semana_pct: 70 },
  ]);
  assert.match(codex.texto(), /Diagnóstico \(codex doctor\)/);
  const agy = abrirDe('antigravity');
  agy.escolher('antigravity_permissao', 'edicoes');
  agy.escolher('antigravity_verbose', true);
  agy.escolher('antigravity_barra_semana', false);
  agy.escolher('antigravity_teto_5h_pct', '60');
  assert.deepEqual(agy.gravou, [
    { antigravity_permissao: 'edicoes' },
    { antigravity_verbose: true },
    { antigravity_barra_semana: false },
    { antigravity_teto_5h_pct: 60 },
  ]);
  assert.doesNotMatch(agy.texto(), /Diagnóstico|Idioma das respostas|Auto-compact/);
  for (const t of [codex, agy]) assert.doesNotMatch(t.texto(), /Adicionar pelo ID|Fable|Assinar commits|undefined/);
});

test('os pedidos do Codex e do Antigravity dizem de quem são; os do Claude seguem sem ia', async () => {
  for (const ia of ['codex', 'antigravity'] as const) {
    const t = abrirDe(ia);
    t.p.procurar();
    await respirar();
    assert.deepEqual(t.pedidos, [
      { tipo: 'conta' },
      { ia: 'codex', tipo: 'conta' },
      { ia: 'antigravity', tipo: 'conta' },
    ]);
    for (const k of ['versao', 'atualizar', 'entrar', 'pasta', 'atualizar-modelos']) {
      t.respostas[k as 'versao'] = { pedido: 'pasta', erro: 'não', campo: '' };
      await t.apertar(k);
      assert.deepEqual([t.pedidos.at(-1)!.ia, t.pedidos.at(-1)!.tipo], [ia, k]);
    }
    await t.apertar('abrir');
    assert.deepEqual(t.terminais, [ia]);
  }
});

test('página do Codex só com lado principal e servidor que a atendem; sem isso, a versão e nenhum pedido', async () => {
  const semPagina = TRES.map(i => ({ ...i, pagina: undefined }));
  for (const antigo of [{ ias: semPagina }, { config: CONFIG }]) {
    const t = abrirDe('codex', antigo);
    t.p.procurar();
    t.ias(antigo.ias ?? TRES);
    await respirar();
    assert.match(t.texto(), /Neste computador.*0\.180\.0/);
    assert.equal(t.k('codex_permissao'), undefined);
    assert.deepEqual(t.pedidos, [{ tipo: 'conta' }]);
    assert.deepEqual(t.p.tetos(), ['ias/claude', 'Teto das 5 horas']);
  }
  const t = abrirDe('codex', { config: CONFIG });
  t.p.pintar(TODAS, ''); // a config chegou depois
  assert.ok(t.k('codex_permissao'));
});

test('a conta das outras espera saber que estão instaladas, e não é relida a cada procura do menu', async () => {
  const t = abrirDe('codex', { ias: null });
  t.p.procurar();
  assert.deepEqual(t.pedidos, [{ tipo: 'conta' }]);
  const semAgy = TRES.map(i => (i.chave === 'antigravity' ? { ...i, instalada: false } : i));
  t.ias(semAgy);
  t.ias(semAgy);
  await respirar();
  assert.deepEqual(t.pedidos, [{ tipo: 'conta' }, { ia: 'codex', tipo: 'conta' }]);
});

test('modelos sem esforço não oferecem esforço; lista vazia convida a atualizar', () => {
  const codex = abrirDe('codex');
  assert.deepEqual(
    codex.k('effort:gpt-a')!.children.map(o => o.textContent),
    ['Esforço: padrão', 'Esforço: baixo', 'Esforço: ultra', 'Esforço: persistente'],
  );
  assert.equal(codex.k('effort:gpt-b'), undefined);
  const agy = abrirDe('antigravity');
  assert.match(agy.texto(), /A lista ainda está vazia +Atualize para escolher aqui os modelos do Antigravity/);
  assert.doesNotMatch(agy.texto(), /Tornar padrão/);
});

test('conta em dúvida no Antigravity: diz que não deu para saber, e entrar fica sem destaque', async () => {
  const t = abrirDe('antigravity');
  t.respostas.conta = { pedido: 'conta', ok: { situacao: 'duvida', plano: '', pasta: 'C:\\x' } };
  t.p.procurar();
  await respirar();
  assert.match(t.texto(), /Não consegui conferir a sua conta +O Antigravity só responde com internet/);
  assert.match(t.texto(), /Entrar de novo/);
  assert.match(t.k('entrar')!.className, /liso/);
  assert.ok(t.k('conta') && !t.k('abrir')!.disabled);
});

test('Codex desligado ou não instalado: não fala em missão nem na primeira tela, que são do Claude', async () => {
  const t = abrirDe('codex', { config: { ...TODAS, codex_ligado: false } });
  assert.match(t.texto(), /Nada novo abre com o Codex\. As suas escolhas ficam guardadas/);
  const fora = abrirDe('codex', { ias: TRES.map(i => ({ ...i, instalada: i.chave !== 'codex' })) });
  assert.match(fora.texto(), /Rode o comando abaixo no PowerShell.*npm install -g @openai\/codex/);
  assert.doesNotMatch(fora.texto(), /primeira tela|Teto das 5 horas/);
});

test('Ajustar tetos: com uma IA, direto nos tetos dela; com mais de uma, a lista', () => {
  assert.deepEqual(abrirDe('').p.tetos(), ['ias']);
  const so = abrirDe('', { ias: TRES.map(i => ({ ...i, instalada: i.chave === 'codex' })) });
  assert.deepEqual(so.p.tetos(), ['ias/codex', 'Teto das 5 horas']);
});
