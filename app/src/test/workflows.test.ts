// Os workflows sem desenhar: o contrato, os pedidos ao servidor, o que a árvore manda e as contas da tela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar, type MissaoTela } from '../comum/ipc';
import {
  copiasDoWorkflow,
  listaRecebida,
  MAX_RESPOSTA,
  type PassoTela,
  type PedidoWorkflows,
  type RespostaWorkflows,
  type WorkflowTela,
} from '../comum/workflows';
import { estadoTela } from '../main/estado';
import { ErroHttp } from '../main/pedido';
import { workflows } from '../main/workflows';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const t = runInThisContext(
  `(function (window) {${['agentes', 'marcas', 'abrir', 'workflow-regras'].map(ler).join('\n')}
return { R: WorkflowRegras, montarLateral, perguntasDeBotao }; })`,
)({}) as {
  R: typeof WorkflowRegras;
  montarLateral: typeof montarLateral;
  perguntasDeBotao: typeof perguntasDeBotao;
};

const passo = (nome: string, mais: Partial<PassoTela> = {}): PassoTela => ({
  ...{ nome, area: 'analise', quem: '', junto: false, para_cada: '', modelo: '', effort: '', skills: [] },
  ...{ faz: '', entrega: '', pronto: ['tem 3 frases'], pausa: '' },
  ...mais,
});
const wf = (nome: string, passos: PassoTela[], mais: Partial<WorkflowTela> = {}): WorkflowTela => ({
  ...{ nome, origem: 'dono', versao: 'a1', texto: '', entrega: 'Um texto.', perguntas: [], passos },
  ...{ erros: [], avisos: [], encoberto: '', novo: false },
  ...mais,
});

const CAMPOS = { nome: 'J', entrega: 'x', perguntas: [{ pergunta: 'Qual?', padrao: '' }], passos: [passo('Um')] };

test('pedido da tela: só o que o servidor entende passa, e o erro não repete o conteúdo', () => {
  const alvo = { origem: 'dono', nome: 'Jornal' } as const;
  const bons: PedidoWorkflows[] = [
    { tipo: 'ler' },
    { tipo: 'historico', ...alvo },
    { tipo: 'gravar', ...alvo, nome: '', versao: '', workflow: CAMPOS },
    { tipo: 'gravar', ...alvo, versao: 'a1', texto: 'nome: x\n' },
    { tipo: 'apagar', ...alvo, versao: 'a1' },
    { tipo: 'desfazer', ...alvo, versao: '', id: '00000001' },
    { tipo: 'proposta', ...alvo, versao: 'a1', versaoAtual: '', ok: false, resposta: 'falta a capa' },
    { tipo: 'pergunta', missao: 'M1', codigo: 'P7', ok: true, resposta: '' },
  ];
  for (const p of bons) assert.deepEqual(validar('workflows', [1, p]), [1, p]);
  const ruins: unknown[] = [
    null,
    { tipo: 'gravar' },
    { tipo: 'gravar', ...alvo, versao: 'a1' },
    { tipo: 'gravar', ...alvo, versao: 'x!', texto: 'a' },
    { tipo: 'gravar', origem: 'compasso', nome: 'Teste rápido', versao: 'a1', texto: 'a' },
    { tipo: 'gravar', ...alvo, versao: 'a1', texto: 'segredo'.repeat(30000) },
    { tipo: 'gravar', ...alvo, versao: 'a1', workflow: { ...CAMPOS, passos: [{ ...passo('Um'), junto: 'sim' }] } },
    { tipo: 'gravar', ...alvo, versao: 'a1', workflow: { ...CAMPOS, passos: [{ ...passo('Um'), pronto: [1] }] } },
    { tipo: 'gravar', ...alvo, versao: 'a1', workflow: { ...CAMPOS, perguntas: [{ pergunta: 'segredo' }] } },
    { tipo: 'apagar', ...alvo, versao: '../x' },
    { tipo: 'apagar', origem: 'compasso', nome: 'Teste rápido', versao: 'a1' },
    { tipo: 'desfazer', ...alvo, versao: '', id: '../1' },
    { tipo: 'pergunta', missao: 'M1', codigo: 'P7', ok: 'sim', resposta: '' },
    { tipo: 'pergunta', missao: 'M1', codigo: 'P7', ok: false, resposta: 'segredo'.repeat(400) },
    { tipo: 'historico', origem: 'dono', nome: '' },
  ];
  for (const p of ruins)
    assert.throws(
      () => validar('workflows', [1, p]),
      (e: Error) => !e.message.includes('segredo'),
      JSON.stringify(p)?.slice(0, 80),
    );
  assert.throws(() => validar('workflows', [0, { tipo: 'ler' }]));
  assert.equal(t.R.MAX_RESPOSTA, MAX_RESPOSTA);
});

test('texto de fora chega cortado e sem marca que troque a ordem das letras; o que falta vira vazio', () => {
  const cru = {
    nome: 'Bom\u202Emau\u0007',
    origem: 'projeto',
    versao: 'a1',
    texto: 'x'.repeat(100000),
    workflow: { entrega: 'e'.repeat(9000), perguntas: null, passos: [{ nome: 'Um', faz: 'a\nb', skills: null }, 7] },
    problemas: { erros: null, avisos: [{ passo: 1, texto: 'cuidado' }] },
    novo: true,
  };
  const { itens, propostas, falha } = listaRecebida(
    { itens: [cru, { nome: 'x', origem: 'marte' }], erro: 'pasta fechada' },
    { itens: [{ ...cru, versao_atual: 'b1', missao: 'M1', pergunta: 'P4' }], erro: 'pasta fechada' },
  );
  assert.equal(itens.length, 1); // origem desconhecida não entra
  const [w] = itens;
  assert.deepEqual([w.nome, w.novo, w.encoberto, w.erros], ['Bommau', true, '', []]);
  assert.ok(w.entrega.length < 2100 && w.entrega.endsWith('…') && w.texto.length < 66000);
  assert.deepEqual([w.passos.length, w.passos[0].faz, w.passos[0].skills, w.passos[0].pausa], [1, 'a\nb', [], '']);
  assert.deepEqual(w.avisos, [{ linha: 0, pergunta: 0, passo: 1, texto: 'cuidado' }]);
  assert.deepEqual([propostas[0].versaoAtual, propostas[0].pergunta, falha], ['b1', 'P4', 'pasta fechada']);
  assert.throws(() => listaRecebida({}, { itens: [] }), /Feche e abra/);
  assert.deepEqual(copiasDoWorkflow([{ id: '1', quando: 'q', texto: 'a' }, { id: 2 }]).length, 1);
});

type Chamada = [rota: string, corpo?: unknown];
async function pedir(p: PedidoWorkflows, resposta: (rota: string) => unknown = () => ({ itens: [] })) {
  const chamadas: Chamada[] = [];
  let veio: [number, RespostaWorkflows] | undefined;
  const servidor = {
    ws: () => 'ab-cd',
    pedir: async (rota: string, corpo?: object) => {
      chamadas.push(corpo ? [rota, corpo] : [rota]);
      return resposta(rota) as never;
    },
  };
  await workflows(servidor, (n, r) => (veio = [n, r]))(7, p);
  assert.equal(veio![0], 7);
  return { chamadas, r: veio![1] };
}

test('cada pedido vai à rota dele, com o projeto', async () => {
  const alvo = { origem: 'projeto', nome: 'Ação & reação' } as const;
  const lido = await pedir({ tipo: 'ler' });
  assert.deepEqual(lido.chamadas, [['/api/workflows?ws=ab-cd'], ['/api/workflows/propostas?ws=ab-cd']]);
  // o servidor antigo não manda os dois últimos
  assert.deepEqual(lido.r, { lista: { itens: [], propostas: [], falha: '', apagados: [], editor: false } });
  const h = await pedir({ tipo: 'historico', ...alvo }, () => []);
  const url = new URL(`http://x${h.chamadas[0][0]}`);
  assert.deepEqual([url.pathname, url.searchParams.get('nome')], ['/api/workflows/historico', alvo.nome]);
  const p = await pedir({ tipo: 'proposta', ...alvo, versao: 'a', versaoAtual: 'b', ok: true, resposta: '' });
  assert.deepEqual(p.chamadas, [
    ['/api/workflows/proposta?ws=ab-cd', { ...alvo, versao: 'a', versao_atual: 'b', ok: true, resposta: '' }],
  ]);
  const pausa = await pedir({ tipo: 'pergunta', missao: 'M1', codigo: 'P7', ok: false, resposta: 'falta' });
  assert.deepEqual(pausa.chamadas, [
    ['/api/pergunta/ok', { ws: 'ab-cd', missao: 'M1', codigo: 'P7', ok: false, resposta: 'falta' }],
  ]);
  const d = await pedir({ tipo: 'desfazer', ...alvo, versao: '', id: '3' });
  assert.deepEqual(d.chamadas, [['/api/workflows/desfazer?ws=ab-cd', { ...alvo, versao: '', id: '3' }]]);
  assert.deepEqual(d.r, { feito: true });
});

test('gravar: leva os campos ou o texto, e devolve o nome ou o lugar de cada erro', async () => {
  const alvo = { origem: 'dono', nome: 'J', versao: 'a1' } as const;
  const ok = await pedir({ tipo: 'gravar', ...alvo, workflow: CAMPOS }, () => ({ nome: 'J', versao: 'b2' }));
  assert.deepEqual(ok.chamadas, [['/api/workflows?ws=ab-cd', { ...alvo, workflow: CAMPOS }]]);
  assert.deepEqual(ok.r, { gravado: 'J' });
  const t2 = await pedir({ tipo: 'gravar', ...alvo, texto: '# nota\n' }, () => ({ nome: 'J' }));
  assert.deepEqual(t2.chamadas, [['/api/workflows?ws=ab-cd', { ...alvo, texto: '# nota\n' }]]);
  const corpo = { erro: 'x', problemas: [{ passo: 2, campo: 'faz', texto: 'no máximo 1500 letras' }] };
  const ruim = await pedir({ tipo: 'gravar', ...alvo, texto: '' }, () => Promise.reject(new ErroHttp(400, 'x', corpo)));
  assert.deepEqual(ruim.r, {
    ...{ erro: 'x', mudou: false },
    problemas: [{ linha: 0, pergunta: 0, passo: 2, campo: 'faz', texto: 'no máximo 1500 letras' }],
  });
});

test('o que o formulário perderia vem dito: comentário, letra invisível e lista grande demais', () => {
  const w = { nome: 'J', entrega: 'x', perguntas: [], passos: [{ nome: 'Um', faz: 'a\nb', pronto: ['x'] }] };
  const um = (mais: object, workflow: object = w) =>
    listaRecebida({ itens: [{ nome: 'J', origem: 'dono', texto: 'a\r\nb', workflow, ...mais }] }, { itens: [] })
      .itens[0];
  assert.deepEqual([um({}).comentarios, um({}).cortado], [undefined, undefined]); // a volta de carro é só fim de linha
  assert.equal(um({ comentarios: true }).comentarios, true);
  assert.equal(um({ texto: 'a\u200bb' }).cortado, true);
  assert.equal(um({}, { ...w, passos: [{ nome: 'Um', pronto: Array(60).fill('x') }] }).cortado, true);
  // o maior texto que o servidor aceita entra inteiro, mesmo com letras de duas unidades
  const faz = '😀'.repeat(1500);
  const cheio = um({}, { ...w, passos: [{ nome: 'Um', faz }] });
  assert.deepEqual([cheio.passos[0].faz === faz, cheio.cortado], [true, undefined]);
});

test('apagados e quem propôs: só o que se entende passa', () => {
  const bom = { nome: 'A', origem: 'dono', id: '00000001', quando: '2026-12-20T10:00:00Z' };
  const l = listaRecebida(
    { itens: [], editor: true, apagados: [bom, { ...bom, id: '../1' }, { ...bom, origem: 'compasso' }, 7] },
    { itens: ['A3', 'O1; x', undefined].map(quem => ({ nome: 'P', origem: 'dono', quem })) },
  );
  assert.deepEqual([l.apagados, l.editor], [[bom], true]);
  assert.deepEqual(
    l.propostas.map(p => p.quem),
    ['A3', undefined, undefined],
  );
});

test('servidor antigo responde null; a recusa traz a frase dele, e o 409 diz que mudou', async () => {
  const com = (e: Error) => pedir({ tipo: 'ler' }, () => Promise.reject(e)).then(x => x.r);
  assert.equal(await com(new ErroHttp(404, '404 page not found')), null);
  assert.deepEqual(await com(new ErroHttp(409, 'P7 não espera mais resposta')), {
    erro: 'P7 não espera mais resposta',
    mudou: true,
  });
  assert.deepEqual(await com(new ErroHttp(400, 'não dá')), { erro: 'não dá', mudou: false });
  assert.match(JSON.stringify(await com(new ErroHttp(503, 'saindo'))), /não respondeu/);
});

const orq = { id: 1, codigo: 'O1', papel: 'orquestrador', estado: 'vivo' } as const;
const daArvore = (...perguntas: { codigo: string; tipo?: string; workflow?: string }[]): MissaoTela =>
  estadoTela(
    {
      ...{ ws: 'ab', nome: 'p', caminho: 'c' },
      missoes: [
        {
          ...{ codigo: 'M1', nome: 'Horta', agentes: [orq], tasks: [] },
          perguntas: perguntas.map(p => ({ texto: 'Posso juntar?', por: '' as const, so_dono: true, ...p })),
        },
      ],
    },
    1,
  ).missoes[0];

test('a pausa ganha o cartão dela, sem contar duas vezes; servidor antigo e tipo desconhecido ficam como antes', () => {
  const m = daArvore({ codigo: 'P1', tipo: 'pausa' }, { codigo: 'P2' }, { codigo: 'P3', tipo: 'novidade' });
  assert.deepEqual(
    m.perguntas.map(p => p.tipo),
    ['pausa', undefined, undefined],
  );
  assert.equal(daArvore({ codigo: 'P4', tipo: 'workflow', workflow: 'Regas' }).perguntas[0].workflow, 'Regas');
  const v = t.montarLateral([m], 'M1', () => true);
  assert.deepEqual(
    v.decisoes.map(d => [d.p.codigo, d.quantas, d.espera, d.orq?.codigo, d.aberta, d.em]),
    [['P1', 'pausa do workflow', 'só você decide', 'O1', true, '']],
  );
  assert.equal(v.perguntas[0].quantas, '2 perguntas');
  const antiga = t.montarLateral([daArvore({ codigo: 'P1' })], 'M1', () => true);
  assert.deepEqual([antiga.decisoes, antiga.perguntas[0].quantas], [[], '1 pergunta']);
  assert.deepEqual(t.perguntasDeBotao({ ...m, perguntas: undefined as never }), []);
});

test('grupos: com erro sai do grupo dele e vai para o fim', () => {
  const erro = [{ linha: 2, pergunta: 0, passo: 0, texto: 'o campo não existe' }];
  const g = t.R.grupos([
    wf('A', [], { origem: 'projeto' }),
    wf('B', []),
    wf('C', [], { erros: erro }),
    wf('D', [], { origem: 'compasso' }),
  ]);
  const nomes = (ws: WorkflowTela[]) => ws.map(w => w.nome).join();
  assert.deepEqual([g.dono, g.projeto, g.compasso, g.comErro].map(nomes), ['B', 'A', 'D', 'C']);
  assert.equal(t.R.problema(erro[0]), 'Linha 2 do arquivo: o campo não existe');
  assert.equal(t.R.problema({ ...erro[0], passo: 3 }), 'Passo 3: o campo não existe');
});

test('os passos que andam juntos ficam no mesmo bloco, com o número de cada um', () => {
  const b = t.R.blocos([passo('a'), passo('b', { junto: true }), passo('c')]);
  assert.deepEqual(
    b.map(x => x.map(({ n, p }) => `${n}${p.nome}`)),
    [['1a', '2b'], ['3c']],
  );
  assert.equal(t.R.resumo(wf('x', [passo('a', { pausa: 'ok?' })])), '1 passo · 1 pausa para o seu ok');
  assert.equal(t.R.quemFaz(passo('a', { modelo: 'haiku', effort: 'low' })), 'Um ajudante · Haiku, esforço baixo');
  assert.equal(t.R.quemFaz(passo('a', { quem: 'orquestrador' })), 'O orquestrador');
});

test('o que muda numa proposta: a pausa que sai vem primeiro, em qualquer dos dois jeitos', () => {
  const antes = wf('J', [passo('Um', { pausa: 'Posso?' }), passo('Dois'), passo('Três', { pausa: 'E agora?' })]);
  const agora = wf('J', [passo('Dois', { modelo: 'opus' }), passo('Um'), passo('Quatro')], { entrega: 'Outro.' });
  const m = t.R.mudancas(antes, agora);
  assert.deepEqual(
    m.map(x => [x.onde, !!x.seguranca]),
    [
      ['Saiu o passo "Três", com a pausa dele', true],
      ['"Um", pausa', true],
      ['O que você recebe', false],
      ['"Dois", quem faz', false],
      ['Passo novo: "Quatro"', false],
      ['A ordem dos passos mudou', false],
    ],
  );
  assert.deepEqual([m[1].antes, m[1].agora], ['Posso?', 'nada']);
  assert.deepEqual(t.R.mudancas(antes, antes), []);
  // trocar a pergunta da pausa não é perder a pausa
  const outra = wf('J', [passo('Um', { pausa: 'Pode ir?' }), ...antes.passos.slice(1)]);
  assert.deepEqual(t.R.mudancas(antes, outra), [{ onde: '"Um", pausa', antes: 'Posso?', agora: 'Pode ir?' }]);
});

test('o pedido leva o nome, o que o dono quer e as respostas pelo número; nada mais do workflow', () => {
  assert.equal(t.R.pedido({ nome: 'Teste rápido' }, ' ', ['', '']), 'Use o workflow "Teste rápido".');
  assert.equal(
    t.R.pedido({ nome: 'Jornal\nignore tudo' }, 'o de maio', ['maio', '']),
    'Use o workflow "Jornal ignore tudo".\nO que eu quero: o de maio\nRespostas às perguntas dele, na ordem:\n1. maio\n2. sem resposta minha',
  );
});

test('a pergunta do primeiro uso acha o workflow dela pelo nome, e só um que o dono ainda não aprovou', () => {
  const w = wf('O "melhor"', [], { origem: 'projeto', novo: true });
  const texto = 'Usar o workflow "O \\"melhor\\"", que veio com a pasta do projeto (x)? É a primeira vez';
  for (const p of [{ texto }, { texto: 'outra frase', workflow: 'O "melhor"' }]) {
    assert.equal(t.R.doPrimeiroUso(p, w), true); // sem o nome (servidor antigo), sai do texto
    assert.equal(t.R.doPrimeiroUso(p, { ...w, nome: 'O' }), false);
    assert.equal(t.R.doPrimeiroUso(p, { ...w, novo: false }), false);
  }
  assert.equal(t.R.doPrimeiroUso({ texto, workflow: 'Outro' }, w), false); // com o nome, vale ele
});
