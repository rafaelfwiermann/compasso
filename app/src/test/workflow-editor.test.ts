// Criar, copiar e editar um workflow: as contas do formulário e a página, com um DOM e um servidor de mentira.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_GRAVAR,
  type PassoTela,
  type PedidoWorkflows,
  type RespostaWorkflows,
  type WorkflowTela,
} from '../comum/workflows';
import { documento, type El } from './dom-falso';
import {
  abrir as abrirPagina,
  avisos,
  janelas,
  limpar,
  lista,
  local,
  menus,
  missao,
  passar,
  passo,
  pergunta,
  proposta,
  sessao,
  TESTE,
  wf,
} from './workflows-falso';

beforeEach(limpar);

const comEditor = (itens: WorkflowTela[], mais = {}) => ({
  lista: { ...lista(itens).lista, editor: true, ...mais },
});
type Gravar = Extract<PedidoWorkflows, { tipo: 'gravar' }>;
/** A página com o editor. gravar: a resposta de cada tentativa; sem ela, grava. */
function abrir(itens: () => WorkflowTela[], gravar?: (p: Gravar) => RespostaWorkflows, mais = {}, caminho?: string) {
  const t = abrirPagina(p => {
    if (p.tipo === 'ler') return comEditor(itens(), mais);
    if (p.tipo !== 'gravar') return { feito: true };
    return gravar?.(p) ?? { gravado: 'workflow' in p ? p.workflow.nome : 'do texto' };
  });
  t.estado(missao(), caminho);
  const achar = (k: string) => t.raiz.todos().find(e => e.dataset.k === k);
  const k = (nome: string) => {
    const el = achar(nome);
    assert.ok(el, `sem ${nome}`);
    return el;
  };
  return {
    ...t,
    achar,
    k,
    gravados: () => t.pedidos.filter((p): p is Gravar => p.tipo === 'gravar'),
    digitar(nome: string, value: string) {
      const el = k(nome);
      el.value = value;
      (el.oninput as (e: object) => void)({ target: el });
    },
    mudar(nome: string, v: string | boolean) {
      (k(nome).onchange as (e: object) => void)({ target: typeof v === 'string' ? { value: v } : { checked: v } });
    },
    async apertar(nome: string) {
      (k(nome).onclick as (e: object) => void)({ detail: 1 });
      await passar();
      await passar();
    },
    /** A ação da última janela. */
    async escolher(texto: string) {
      const a = janelas.at(-1)!.acoes.find(x => x.texto === texto);
      assert.ok(
        a,
        `sem ${texto}: ${janelas
          .at(-1)!
          .acoes.map(x => x.texto)
          .join()}`,
      );
      a.fazer();
      for (let i = 0; i < 4; i++) await passar();
    },
    foco: () => documento.activeElement?.dataset.k,
  };
}
const { EditorRegras: E } = abrirPagina(() => null).s;
const doze = (): PassoTela[] =>
  Array.from({ length: 12 }, (_, i) =>
    passo(`Passo ${i + 1}`, {
      ...{ faz: `Linha um.\n\n${'comprido '.repeat(150)}`, entrega: 'e'.repeat(300), skills: ['a', 'b:c'] },
      ...{ pronto: ['um', 'x'.repeat(300)], junto: i % 3 === 1, para_cada: 'cada um', effort: 'high' },
      pausa: i % 3 === 2 ? 'Posso?' : '',
    }),
  );

test('do workflow para o formulário e de volta: nada muda, com 12 passos e texto comprido', () => {
  const w = wf('Cheio', { passos: doze(), perguntas: [{ pergunta: 'Qual?', padrao: '' }] });
  const { nome, entrega, perguntas, passos } = w;
  const f = E.doWorkflow(w);
  assert.deepEqual(E.campos(f), { nome, entrega, perguntas, passos });
  assert.equal(new Set([...f.passos, ...f.perguntas].map(x => x.id)).size, 13); // cada um com o seu
  // o que não vale para quem faz ou para o lugar não vai, e continua no rascunho
  Object.assign(f.passos[0], { quem: 'orquestrador', junto: true, parar: false, pausa: 'Posso?' });
  const [p] = E.campos(f).passos;
  assert.deepEqual([p.modelo, p.effort, p.para_cada, p.junto, p.pausa], ['', '', '', false, '']);
  assert.equal(f.passos[0].modelo, 'haiku');
  assert.equal(E.MAX_GRAVAR, MAX_GRAVAR);
});

test('cada erro do servidor no campo dele; o que não é de um campo aparece inteiro', () => {
  const f = E.doWorkflow(wf('J', { perguntas: [{ pergunta: '', padrao: '' }], passos: [passo('Um'), passo('Dois')] }));
  const [q, , dois] = [f.perguntas[0].id, f.passos[0].id, f.passos[1].id];
  const em = (campo: string, texto: string, mais = {}) => ({ linha: 0, pergunta: 0, passo: 0, campo, texto, ...mais });
  const { campos, geral } = E.porCampo(f, [
    em('nome', 'já existe'),
    em('pergunta', 'falta a pergunta', { pergunta: 1 }),
    em('pronto', 'no máximo 300 letras', { passo: 2 }),
    em('pronto', '"ok" não dá para conferir.', { passo: 2 }),
    em('passos', 'são 13 passos'),
    em('novidade', 'de um servidor mais novo', { passo: 2 }),
    { linha: 3, pergunta: 0, passo: 9, texto: 'sem campo' },
  ]);
  assert.deepEqual(
    [...campos],
    [
      ['nome', 'Já existe.'],
      [`pergunta:${q}`, 'Falta a pergunta.'],
      [`pronto:${dois}`, 'No máximo 300 letras. "ok" não dá para conferir.'],
    ],
  );
  assert.equal(geral, 'São 13 passos. Passo 2: de um servidor mais novo. Passo 9: sem campo.');
});

test('rascunho estragado não derruba a página; o nome troca no texto sem levar o comentário', () => {
  for (const s of [null, '{', '7', '{}', '{"form":{"passos":[1]}}', '{"modo":"editar","form":null}'])
    assert.equal(E.lerRascunho(s), null);
  assert.equal(
    E.comNome('formato: 2\nnome: Jornal  # o de sempre\nnomes: x\n', 'Jornal "2"'),
    'formato: 2\nnome: "Jornal \\"2\\""  # o de sempre\nnomes: x\n',
  );
});

test('servidor que não grava pelos campos: nada de criar, editar, duplicar nem apagados', async () => {
  const t = abrirPagina(() => lista([wf('Jornal'), TESTE], [proposta({ quem: undefined })]));
  await t.ler();
  assert.equal(t.botao('Novo workflow'), undefined);
  assert.doesNotMatch(t.raiz.textContent, /Apagados/);
  await t.clicar('Ver Jornal', t.raiz.querySelectorAll('.wf-lista')[1]);
  assert.deepEqual([t.botao('Editar'), t.botao('Duplicar')], [undefined, undefined]);
  t.estado(missao([pergunta('P4', 'workflow')]));
  t.pagina.verPergunta('M1', pergunta('P4', 'workflow'));
  await passar();
  assert.match(t.raiz.textContent, /Um agente da missão "Horta" propôs/);
});

test('criar do zero: o erro cai no campo, mesmo o escondido; corrigido, salva e abre', async () => {
  let itens = [TESTE];
  const problemas = [
    { linha: 0, pergunta: 0, passo: 1, campo: 'area', texto: 'falta a área' },
    { linha: 0, pergunta: 0, passo: 1, campo: 'pronto', texto: 'falta dizer o que se olha' },
  ];
  let recusas = 1;
  const t = abrir(
    () => itens,
    p => {
      if (recusas--) return { erro: 'passo 1: campo area: falta a área', mudou: false, problemas };
      itens = [wf('Vendas', { avisos: [{ linha: 0, pergunta: 0, passo: 1, texto: 'grava sem o seu ok' }] }), TESTE];
      return { gravado: (p as { workflow: { nome: string } }).workflow.nome };
    },
  );
  await t.ler();
  await t.clicar('Novo workflow');
  assert.equal(t.foco(), 'nome');
  t.digitar('nome', 'Vendas');
  t.digitar('entrega', 'O total.');
  await t.apertar('nova-pergunta');
  assert.equal(t.foco(), 'pergunta:2');
  t.digitar('pergunta:2', 'Qual mês?');
  t.digitar('nome:1', 'Somar');
  t.digitar('faz:1', 'Ler tudo.\nSomar.');
  await t.apertar('salvar');
  assert.equal(t.achar('area:1')!.closest('.p-campo')!.querySelector('.p-erro')!.textContent, 'Falta a área.');
  assert.match(t.raiz.querySelector('.wf-barra')!.textContent, /Não salvou\. Falta corrigir 2 campos\./);
  assert.equal(t.foco(), 'pronto:1'); // o primeiro na página
  assert.equal(t.k('nome:1').value, 'Somar'); // nada do que se escreveu se perde
  t.digitar('pronto:1', ' o total bate \n\n tem 12 linhas ');
  assert.equal(t.k('pronto:1').closest('.p-campo')!.querySelector('.p-erro'), null);
  t.mudar('area:1', 'banco');
  await t.apertar('salvar');
  assert.deepEqual(t.gravados().at(-1), {
    ...{ tipo: 'gravar', origem: 'dono', nome: '', versao: '' },
    workflow: {
      ...{ nome: 'Vendas', entrega: 'O total.', perguntas: [{ pergunta: 'Qual mês?', padrao: '' }] },
      passos: [
        passo('Somar', {
          ...{ area: 'banco', faz: 'Ler tudo.\nSomar.', pronto: ['o total bate', 'tem 12 linhas'] },
          ...{ modelo: '', effort: '' },
        }),
      ],
    },
  });
  assert.equal(t.raiz.querySelector('h1')!.textContent, 'Vendas');
  assert.match(t.raiz.textContent, /Salvo\. Vale na próxima vez/);
  assert.match(t.raiz.textContent, /Passo 1: grava sem o seu ok/); // o aviso não impediu
  assert.equal(local.size, 0);
});

test('a pausa ligada sem pergunta não some calada: nem chega ao servidor', async () => {
  const t = abrir(() => [wf('Jornal', { passos: [passo('Um')] })]);
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  assert.equal(t.k('salvar').disabled, true); // nada mudou
  await t.apertar('abre:1');
  t.mudar('parar:1', true);
  assert.equal(t.k('pausa:1').value, 'Posso seguir?');
  t.digitar('pausa:1', '  ');
  await t.apertar('salvar');
  assert.equal(t.gravados().length, 0);
  assert.equal(t.foco(), 'pausa:1');
  assert.match(t.raiz.textContent, /Escreva a pergunta que você vai ler, ou desligue/);
  t.mudar('parar:1', false);
  assert.doesNotMatch(t.raiz.textContent, /Falta corrigir/);
});

test('o rascunho volta depois da recarga e de fechar o app, e só vai ao servidor no Salvar', async () => {
  const t = abrir(() => [TESTE]);
  await t.ler();
  await t.clicar('Novo workflow');
  t.digitar('nome', 'Pela metade');
  const recarregada = abrir(() => [TESTE]);
  await recarregada.ler();
  assert.equal(recarregada.k('nome').value, 'Pela metade');
  // fechar o app apaga só o que é da janela
  sessao.clear();
  const outroDia = abrir(() => [TESTE]);
  await outroDia.ler();
  assert.match(outroDia.raiz.textContent, /Rascunho por salvar: "Pela metade"/);
  await outroDia.clicar('Novo workflow');
  assert.equal(janelas.at(-1)!.titulo, 'Há um rascunho por salvar'); // não passa por cima dele
  await outroDia.apertar('continuar');
  assert.equal(outroDia.k('nome').value, 'Pela metade');
  assert.ok([t, recarregada, outroDia].every(x => x.pedidos.every(p => p.tipo === 'ler')));
});

const [A, B] = ['C:\\exemplo\\a', 'C:\\exemplo\\b'];
/** Outra página, com o armazenamento de todas e o que é só da janela vazio. */
async function paginaDe(caminho: string) {
  sessao.clear();
  const t = abrir(() => [TESTE], undefined, {}, caminho);
  await t.ler();
  return t;
}
const rascunhoDe = async (caminho: string) =>
  /Rascunho por salvar: "([^"]*)"/.exec((await paginaDe(caminho)).raiz.textContent)?.[1] ?? '';

test('dois projetos abertos: nenhum grava nem apaga o rascunho do outro', async () => {
  const a = await paginaDe(A);
  await a.clicar('Novo workflow');
  a.digitar('nome', 'Do A');
  const b = await paginaDe(B);
  assert.doesNotMatch(b.raiz.textContent, /Rascunho/);
  await b.clicar('Novo workflow'); // abrir em branco no outro
  assert.equal(janelas.length, 0);
  assert.equal(await rascunhoDe(A), 'Do A');
  b.digitar('nome', 'Do B');
  assert.equal(await rascunhoDe(A), 'Do A');
  await b.apertar('salvar');
  assert.equal(await rascunhoDe(A), 'Do A');
  assert.equal(await rascunhoDe(B), '');
  const b2 = await paginaDe(B);
  await b2.clicar('Novo workflow');
  b2.digitar('nome', 'Outro do B');
  await b2.apertar('descartar');
  await b2.escolher('Descartar');
  b2.pagina.segurar(() => {});
  assert.equal(await rascunhoDe(A), 'Do A');
});

test('o rascunho da chave única, de antes, volta uma vez, e só no projeto em que foi começado', async () => {
  const a = await paginaDe(A);
  await a.clicar('Novo workflow');
  a.digitar('nome', 'De antes');
  const [[chave, guardado]] = [...local];
  local.delete(chave);
  local.set('compasso.workflow.rascunho', guardado);
  assert.equal(await rascunhoDe(B), '');
  assert.equal(await rascunhoDe(A), 'De antes');
  assert.deepEqual([...local.keys()], [`compasso.workflow.rascunho|${A}`]);
});

test('depois da recarga com o editor aberto, o botão do texto volta', async () => {
  const jornal = () => [wf('Jornal', { texto: '# nota\nnome: Jornal\n', comentarios: true })];
  const t = abrir(jornal);
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  t.digitar('entrega', 'Outra.');
  const recarregada = abrir(jornal);
  await recarregada.ler();
  assert.equal(recarregada.k('entrega').value, 'Outra.');
  assert.ok(recarregada.achar('modo'), 'sem o botão "Editar o texto"');
});

test('o editor estava aberto e o rascunho dele não existe mais: volta a lista', async () => {
  sessao.set('compasso.config.workflow', '{"tela":"editor"}');
  const t = abrir(() => [TESTE]);
  await t.ler();
  assert.equal(t.raiz.querySelector('h1')!.textContent, 'Workflows');
});

test('recusado num campo que sai da tela: a barra para de cobrar', async () => {
  const problemas = ['modelo', 'effort', 'para_cada'].map(campo => ({
    ...{ linha: 0, pergunta: 0, passo: 1, campo, texto: 'não serve' },
  }));
  const t = abrir(
    () => [TESTE],
    () => ({ erro: 'x', mudou: false, problemas }),
  );
  await t.ler();
  await t.clicar('Novo workflow');
  await t.apertar('salvar');
  assert.match(t.raiz.querySelector('.wf-barra')!.textContent, /Falta corrigir 3 campos/);
  t.mudar('quem:1', 'orquestrador');
  assert.doesNotMatch(t.raiz.querySelector('.wf-barra')!.textContent, /Falta corrigir/);
});

test('a cópia não troca o nome que a pessoa escreveu', () => {
  const form = { ...E.vazio(), nome: 'Meu nome novo' };
  const r = { modo: 'editar', origem: 'projeto', nome: 'Jornal', versao: 'a1', form } as never;
  assert.equal(E.comoCopia(r, 'Jornal (cópia)').form!.nome, 'Meu nome novo');
});

test('sair com algo por salvar pergunta; sem nada, só sai', async () => {
  const t = abrir(() => [wf('Jornal')]);
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  await t.apertar('voltar');
  assert.deepEqual([janelas.length, t.raiz.querySelector('h1')!.textContent], [0, 'Workflows']);
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  t.digitar('entrega', 'Outra.');
  let saiu = 0;
  assert.equal(
    t.pagina.segurar(() => saiu++),
    true,
  );
  assert.deepEqual([saiu, janelas.at(-1)!.titulo], [0, 'Salvar o workflow?']);
  await t.escolher('Salvar');
  assert.deepEqual([saiu, t.gravados().length, t.pagina.segurar(() => {})], [1, 1, false]);
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  t.digitar('entrega', 'Mais uma.');
  t.pagina.segurar(() => saiu++);
  await t.escolher('Descartar');
  assert.deepEqual([saiu, t.gravados().length, local.size], [2, 1, 0]);
});

/** Muda "Jornal" e aperta Salvar, com a resposta segurada. naFrente: false depois que o dono voltou aos terminais. */
async function salvando(naFrente = (): boolean => true) {
  const t = abrirPagina(p => (p.tipo === 'gravar' ? undefined : comEditor([wf('Jornal')])), { naFrente });
  t.estado(missao());
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.clicar('Editar');
  const campo = t.raiz.todos().find(e => e.dataset.k === 'entrega')!;
  campo.value = 'Outra.';
  (campo.oninput as (e: object) => void)({ target: campo });
  await t.clicar('Salvar');
  return { ...t, titulo: () => t.raiz.querySelector('h1')!.textContent };
}

test('sair com o Salvar a caminho não pergunta, e quem saiu não é levado de volta', async () => {
  const t = await salvando();
  await t.clicar('Workflows');
  assert.deepEqual([janelas.length, t.titulo()], [0, 'Workflows']);
  assert.match(t.raiz.textContent, /Salvando "Jornal"…/);
  await t.clicar('Novo workflow'); // o que está indo ainda é o rascunho
  assert.match(avisos.pop()!, /"Jornal" ainda está sendo salvo/);
  t.responder({ gravado: 'Jornal' });
  await passar();
  assert.deepEqual([t.titulo(), local.size, avisos.length], ['Workflows', 0, 0]);
  assert.doesNotMatch(t.raiz.textContent, /Salvando|Rascunho/);
});

test('recusado depois de sair: vira aviso, e o rascunho fica com o erro no campo', async () => {
  const t = await salvando();
  await t.clicar('Workflows');
  const problemas = [{ linha: 0, pergunta: 0, passo: 0, campo: 'entrega', texto: 'falta a entrega' }];
  t.responder({ erro: 'campo entrega: falta a entrega', mudou: false, problemas });
  await passar();
  assert.match(avisos.at(-1)!, /"Jornal" não foi salvo, e o rascunho está guardado: campo entrega/);
  assert.match(t.raiz.textContent, /Rascunho por salvar: "Jornal"/);
  await t.clicar('Continuar');
  assert.match(t.raiz.textContent, /Falta corrigir 1 campo/);
});

test('mudou por fora com o dono nos terminais: avisa, sem abrir janela por cima', async () => {
  let naFrente = true;
  const t = await salvando(() => naFrente);
  naFrente = false;
  t.responder({ erro: 'o workflow mudou', mudou: true });
  await passar();
  assert.deepEqual([janelas.length, avisos.length], [0, 1]);
  assert.match(t.raiz.querySelector('.wf-barra')!.textContent, /o workflow mudou/);
});

/** Abre "Jornal", muda a entrega e salva, com o arquivo mudado por fora. */
async function comConflito(agora: WorkflowTela[], origem: 'dono' | 'projeto' = 'dono') {
  let itens = [wf('Jornal', { origem })];
  const t = abrir(
    () => itens,
    p => (p.versao === 'a1' ? { erro: 'o workflow mudou', mudou: true } : { gravado: 'Jornal' }),
  );
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  t.digitar('entrega', 'A minha.');
  itens = agora;
  await t.apertar('salvar');
  await passar();
  return t;
}

test('mudou por fora: mostra a diferença, e grava por cima com a versão que mostrou', async () => {
  const deFora = wf('Jornal', { versao: 'b2', entrega: 'A de fora.', passos: [passo('Um'), passo('De fora')] });
  const t = await comConflito([deFora]);
  const j = janelas.at(-1)!;
  assert.equal(j.titulo, 'Este workflow mudou por fora');
  for (const parte of ['Lá agoraA de fora.', 'O seuA minha.', 'Saiu o passo "De fora"', 'vai para o histórico'])
    assert.ok(j.el.textContent.includes(parte), parte);
  assert.equal(t.k('entrega').value, 'A minha.'); // fechar a janela é continuar editando
  await t.escolher('Gravar por cima');
  const ultimo = t.gravados().at(-1)!;
  assert.deepEqual([ultimo.nome, ultimo.versao], ['Jornal', 'b2']);
  assert.ok('workflow' in ultimo && ultimo.workflow.entrega === 'A minha.');
});

test('mudou por fora: salva como cópia, com outro nome; apagado, salva como novo', async () => {
  const t = await comConflito([wf('Jornal', { versao: 'b2' }), wf('Jornal (cópia)')]);
  await t.escolher('Salvar como cópia');
  const copia = t.gravados().at(-1)!;
  assert.deepEqual([copia.nome, copia.versao, copia.origem], ['', '', 'dono']);
  assert.ok('workflow' in copia && copia.workflow.nome === 'Jornal (cópia 2)');
  limpar();
  const sumiu = await comConflito([TESTE]);
  assert.equal(janelas.at(-1)!.titulo, 'Este workflow não está mais aqui');
  await sumiu.escolher('Salvar como novo');
  assert.deepEqual([sumiu.gravados().at(-1)!.nome, sumiu.gravados().at(-1)!.versao], ['', '']);
  limpar();
  // o do projeto, apagado por fora, também vai para "Seus"
  const doTime = await comConflito([TESTE], 'projeto');
  await doTime.escolher('Salvar como novo');
  assert.equal(doTime.gravados().at(-1)!.origem, 'dono');
});

test('comentários escritos à mão: avisa, oferece o texto, e nada se perde calado', async () => {
  const texto = '# minha nota\nnome: Jornal\n';
  const erro = [{ linha: 2, pergunta: 0, passo: 0, campo: 'entrega', texto: 'falta a entrega' }];
  let recusas = 1;
  const t = abrir(
    () => [wf('Jornal', { texto, comentarios: true })],
    p => ('texto' in p && recusas-- ? { erro: 'x', mudou: false, problemas: erro } : { gravado: 'Jornal' }),
  );
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  assert.match(t.raiz.textContent, /tem comentários escritos à mão, e o formulário não os guarda/);
  t.digitar('entrega', 'Outra.');
  await t.apertar('salvar');
  assert.equal(t.gravados().length, 0);
  assert.equal(janelas.at(-1)!.titulo, 'O arquivo tem comentários escritos à mão');
  await t.escolher('Editar o texto');
  assert.equal(janelas.at(-1)!.titulo, 'Editar o texto do arquivo?'); // o formulário tinha mudança
  await t.escolher('Abrir o texto');
  assert.equal(t.k('texto').value, texto);
  t.digitar('texto', `${texto}entrega: Outra.\n`);
  await t.apertar('salvar');
  assert.match(t.raiz.querySelector('.wf-barra')!.textContent, /Linha 2: falta a entrega/);
  assert.equal(t.k('texto').value, `${texto}entrega: Outra.\n`);
  await t.apertar('salvar');
  const g = t.gravados().at(-1)!;
  assert.ok('texto' in g && g.texto === `${texto}entrega: Outra.\n`);
  // ou, sabendo, salva sem eles
  await t.apertar('editar');
  t.digitar('entrega', 'Outra.');
  await t.apertar('salvar');
  await t.escolher('Salvar sem os comentários');
  assert.ok('workflow' in t.gravados().at(-1)!);
});

test('o com erro abre no texto; o do compasso só se duplica, com outro nome, em Seus', async () => {
  const ruim = wf('sementes', { erros: [{ linha: 2, pergunta: 0, passo: 0, texto: 'não existe' }], texto: 'pasos: 1' });
  const t = abrir(() => [ruim, { ...TESTE, comentarios: true }]);
  await t.ler();
  await t.clicar('Ver sementes');
  assert.equal(t.botao('Duplicar'), undefined);
  await t.apertar('editar');
  assert.equal(t.k('texto').value, 'pasos: 1');
  assert.equal(t.achar('modo'), undefined); // o formulário não o abriria
  await t.apertar('voltar');
  await t.clicar('Ver Teste rápido');
  assert.equal(t.achar('editar'), undefined);
  await t.apertar('duplicar');
  assert.match(t.raiz.textContent, /Eles não vão para a cópia/);
  await t.apertar('salvar'); // sem perguntar dos comentários: o original não muda
  const g = t.gravados()[0];
  assert.deepEqual([g.origem, g.nome, g.versao], ['dono', '', '']);
  assert.ok('workflow' in g && g.workflow.nome === 'Teste rápido (cópia)');
});

test('os passos: mudar a ordem, duplicar, tirar com a pausa e desfazer; o teclado não se perde', async () => {
  const t = abrir(() => [wf('Cheio', { passos: [passo('A'), passo('B', { pausa: 'Posso?' }), passo('C')] })]);
  await t.ler();
  await t.clicar('Ver Cheio');
  await t.apertar('editar');
  const ordem = () => t.raiz.querySelectorAll('.wf-ed-passo').map(e => e.querySelector('b')!.textContent);
  await t.apertar('baixo:1');
  assert.deepEqual([ordem(), t.foco()], [['B', 'A', 'C'], 'baixo:1']);
  await t.apertar('baixo:1');
  assert.deepEqual([ordem(), t.foco()], [['B', 'C', 'A'], 'cima:1']); // na ponta, o outro botão
  assert.equal(t.k('baixo:1').disabled, true);

  menuDe(t.k('acoes:2'))
    .find(i => i.texto === 'Duplicar o passo')!
    .fazer();
  assert.deepEqual([ordem(), t.foco()], [['B', 'B (cópia)', 'C', 'A'], 'nome:4']);
  menuDe(t.k('acoes:2'))
    .find(i => i.texto === 'Tirar o passo')!
    .fazer();
  assert.match(janelas.at(-1)!.el.textContent, /A pausa dele sai junto.*"Posso\?"/);
  assert.equal(ordem().length, 4); // só depois do sim
  await t.escolher('Tirar o passo e a pausa');
  assert.deepEqual([ordem(), t.foco()], [['B (cópia)', 'C', 'A'], 'abre:4']);
  await t.apertar('destirar');
  assert.deepEqual([ordem(), t.foco()], [['B', 'B (cópia)', 'C', 'A'], 'abre:2']);
  // sem pausa, sai direto
  const antes = janelas.length;
  menuDe(t.k('acoes:3'))
    .find(i => i.texto === 'Tirar o passo')!
    .fazer();
  assert.deepEqual([ordem(), janelas.length], [['B', 'B (cópia)', 'A'], antes]);
});

/** As opções do menu "⋯" de um passo. */
function menuDe(botao: El) {
  (botao.onclick as () => void)();
  return menus.at(-1)!;
}

test('12 passos: cabem, e o 13º não', async () => {
  const t = abrir(() => [wf('Cheio', { passos: doze() })]);
  await t.ler();
  await t.clicar('Ver Cheio');
  await t.apertar('editar');
  assert.equal(t.raiz.querySelectorAll('.wf-ed-passo').length, 12);
  assert.equal(t.k('novo-passo').disabled, true);
  assert.match(t.raiz.textContent, /Cabem até 12 passos/);
  assert.ok(!menuDe(t.k('acoes:1')).some(i => i.texto === 'Duplicar o passo'));
});

test('uma leitura no meio da edição não mexe no que se digita', async () => {
  const t = abrir(() => [wf('Jornal')]);
  await t.ler();
  await t.clicar('Ver Jornal');
  await t.apertar('editar');
  const campo = t.k('entrega');
  t.digitar('entrega', 'Mei');
  t.estado(missao([pergunta('P9', 'workflow')])); // uma proposta chegou
  await passar();
  assert.equal(t.pedidos.filter(p => p.tipo === 'ler').length, 2);
  assert.ok(t.k('entrega') === campo);
});

test('com o disco cheio ou texto demais, o que se escreveu fica, com o motivo', async () => {
  const t = abrir(
    () => [TESTE],
    () => ({ erro: 'o workflow não foi lido ou gravado: sem espaço', mudou: false }),
  );
  await t.ler();
  await t.clicar('Novo workflow');
  t.digitar('nome', 'Vendas');
  await t.apertar('salvar');
  assert.match(t.raiz.querySelector('.wf-barra')!.textContent, /sem espaço/);
  assert.equal(t.k('nome').value, 'Vendas');
  t.digitar('faz:1', 'x'.repeat(MAX_GRAVAR));
  const antes = t.gravados().length;
  await t.apertar('salvar');
  assert.equal(t.gravados().length, antes); // nem sai daqui
  assert.match(t.raiz.querySelector('.wf-barra')!.textContent, /passa do limite de um workflow, que é 64 KB/);
});

test('texto de fora entra só como valor dos campos, nunca como elemento', async () => {
  const mau = '<img src=x onerror=alert(1)>';
  const passos = [passo(mau, { faz: mau, entrega: mau, pronto: [mau], skills: [mau], pausa: mau, para_cada: mau })];
  const t = abrir(() => [wf(mau, { origem: 'projeto', passos, perguntas: [{ pergunta: mau, padrao: mau }] })]);
  await t.ler();
  await t.clicar(`Ver ${mau}`);
  await t.apertar('editar');
  await t.apertar(t.raiz.querySelector('.wf-ed-abre')!.dataset.k!);
  await t.apertar('mais:2');
  assert.equal(t.k('para_cada:2').value, mau);
  for (const e of t.raiz.todos()) assert.ok(!['img', 'a', 'script'].includes(e.tag), e.tag);
});

test('apagados: aparecem no fim, e voltam pelo id da cópia', async () => {
  const apagados = [{ nome: 'Regas', origem: 'dono', id: '00000003', quando: '2026-12-20T10:00:00Z' }];
  const t = abrir(() => [TESTE], undefined, { apagados });
  await t.ler();
  assert.match(t.raiz.textContent, /Apagados.*Regas.*saiu 20\/12/);
  await t.clicar('Trazer Regas de volta');
  assert.deepEqual(
    t.pedidos.find(p => p.tipo === 'desfazer'),
    { tipo: 'desfazer', origem: 'dono', nome: 'Regas', versao: '', id: '00000003' },
  );
});
