// O bloco "Time" da aba Missão: o que cada membro diz em cada situação, o "Chamar" sem pedir em dobro, a recusa no membro, e o que
// o lado principal lê da árvore, com e sem os campos do servidor novo.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import type { MembroNaMissao } from '../comum/estado';
import { estadoTela, type Arvore } from '../main/estado';
import { documento, El } from './dom-falso';

const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'abrir', 'pedidos-numerados', 'lado-time']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const t = runInThisContext(
  `(function (window, document) {${fonte}\nreturn { LadoTime, nomeAgente, iaDoAgente, modeloEsforco }; })`,
)({}, documento) as {
  LadoTime: typeof LadoTime;
  nomeAgente: typeof nomeAgente;
  iaDoAgente: typeof iaDoAgente;
  modeloEsforco: typeof modeloEsforco;
};

const membro = (nome: string, mais: Partial<MembroNaMissao> = {}): MembroNaMissao => ({
  ...{ nome, cli: 'claude', modelo: 'sonnet', effort: 'high' },
  ...mais,
});
const agente = (id: string, mais: Partial<AgenteTela> = {}): AgenteTela => ({
  ...{ id, pai: 'o', codigo: id.toUpperCase(), papel: 'ajudante', situacao: 'trabalhando', fechado: false },
  ...{ task: '001-pesquisa', modelo: 'sonnet', effort: 'high', anterior: false, reaberto: false, precisa: false },
  ...{ pergunta: '', desde: '', resumo: '', prova: null, aberto: '2026-01-02T10:00:00Z' },
  ...mais,
});

test('cada situação de um membro, e quando o dono pode chamar', () => {
  const linha = (m: Partial<MembroNaMissao>, a?: Partial<AgenteTela>, faltam = true) => {
    const l = t.LadoTime.linhaDoMembro(membro('Textos', m), a && agente('a1', a), faltam);
    return [l.palavra, l.apoio, l.botao];
  };
  const com = 'Sonnet, esforço alto';
  assert.deepEqual(linha({ depois: true, chamar: true }), ['entra depois', 'Quando os outros entregarem.', 'Chamar']);
  assert.deepEqual(linha({ depois: true, chamar: true }, undefined, false), ['entra depois', com, 'Chamar']);
  assert.deepEqual(linha({ abrindo: true }), ['abrindo', com, '']);
  assert.deepEqual(linha({ chamar: true }), ['não abriu', 'Não chegou a abrir.', 'Tentar de novo']);
  assert.deepEqual(linha({ falha: 'o Codex está desligado', chamar: true }), [
    ...['não abriu', 'O Codex está desligado.', 'Tentar de novo'],
  ]);
  const fila = { posicao: 2, motivo: 'memoria', demorou: false };
  assert.deepEqual(linha({}, { situacao: 'abrindo', fila }), ['2º na fila', 'Esperando memória.', '']);
  const limite = { situacao: 'esperando', volta: '', sozinho: true };
  assert.deepEqual(linha({}, { limite }), ['esperando o limite', com, '']);
  assert.deepEqual(linha({}, {}), ['trabalhando', com, '']);
  assert.deepEqual(linha({}, { situacao: 'entregou' }), ['entregou', com, '']);
  // o terminal nunca abriu
  assert.deepEqual(linha({ chamar: true }, { situacao: 'falhou', aberto: undefined }), [
    ...['não abriu', 'O terminal não abriu. Os outros seguem.', 'Tentar de novo'],
  ]);
  assert.deepEqual(linha({ chamar: true }, { situacao: 'encerrado', naoAbriu: 'dono' }), [
    ...['não abriu', 'Tirado da fila por você.', 'Tentar de novo'],
  ]);
  // abriu e saiu com erro, sem entregar
  assert.deepEqual(linha({ chamar: true }, { situacao: 'falhou' }), [
    ...['falhou', 'Fechou sem entregar. Os outros seguem.', 'Tentar de novo'],
  ]);
  // fechado pelo dono sem entregar
  assert.deepEqual(linha({ chamar: true }, { situacao: 'encerrado', fechado: true }), [
    ...['encerrado', 'Fechado sem entregar.', 'Chamar de novo'],
  ]);
  // parou quando o compasso fechou: o clique retoma a conversa, e chamar abriria outro
  assert.equal(linha({ chamar: true }, { situacao: 'interrompido' })[2], '');
  assert.deepEqual(linha({}, { situacao: 'encerrado', pausado: { desde: '', falha: '' } }), [
    ...['pausado', 'Pausado para poupar memória.', ''],
  ]);
  assert.deepEqual(linha({ chamar: true }, { situacao: 'travou', precisa: true, pergunta: 'Qual?' }), [
    ...['precisa de você', 'Qual?', ''],
  ]);
});

test('o bloco: nome e IA de cada um; dois cliques pedem uma vez; a recusa fica no membro', async () => {
  const pedidos: [number, string, string][] = [];
  let responder: (n: number, r: { erro: string }) => void = () => {};
  let desenhos = 0;
  const idas: string[] = [];
  const bloco = t.LadoTime.criar(
    {
      chamarMembro: (n, missao, quem) => pedidos.push([n, missao, quem]),
      aoMembroChamado: f => (responder = f),
    },
    { escolher: (_, id) => idas.push(id), mudou: () => desenhos++ },
  );
  const m = {
    ...{ codigo: 'M1', agentes: [agente('a1', { codigo: 'A1' })] },
    time: {
      nome: 'Site',
      membros: [
        membro('Textos', { agente: 'a1', cli: 'codex', modelo: 'gpt-6', effort: 'medium' }),
        membro('Fim', { depois: true, chamar: true }),
      ],
    },
  } as unknown as MissaoTela;
  const desenhar = () => bloco.montar(m, 'C:\\p') as unknown as El;
  const botoes = () => desenhar().querySelectorAll('button');
  let el = desenhar();
  assert.match(el.textContent, /Time: Site.*Codex: Textos A1trabalhandoCodex gpt-6, esforço médio/);
  assert.match(el.textContent, /Claude Code: Fim entra depois/);
  const [ir, chamar] = botoes();
  (ir.onclick as () => void)();
  assert.deepEqual(idas, ['a1']);
  assert.equal(chamar.getAttribute('aria-label'), 'Chamar: Fim');

  (chamar.onclick as () => void)();
  (chamar.onclick as () => void)();
  assert.equal(pedidos.length, 1);
  assert.deepEqual(pedidos[0].slice(1), ['M1', 'Fim']);
  assert.equal(botoes()[1].getAttribute('aria-disabled'), 'true');
  assert.equal(botoes()[1].textContent, 'Chamando…');

  responder(pedidos[0][0], { erro: 'Ligue o Claude nas Configurações.' });
  await new Promise(r => setImmediate(r));
  el = desenhar();
  assert.match(el.textContent, /Ligue o Claude nas Configurações\./);
  assert.equal(botoes()[1].textContent, 'Chamar');
  assert.equal(desenhos, 2);
  // chegou quem está com a parte dele: a recusa de antes já não vale
  m.time!.membros[1].agente = 'a1';
  assert.doesNotMatch(desenhar().textContent, /Ligue o Claude/);
});

test('o nome é o do membro, e a marca a da IA dele; sem os campos, como antes', () => {
  assert.equal(t.nomeAgente(agente('a1', { membro: 'Conferência' })), 'Conferência');
  assert.equal(t.nomeAgente(agente('a1')), 'pesquisa');
  assert.equal(t.iaDoAgente(agente('a1', { cli: 'codex' })), 'codex');
  assert.equal(t.iaDoAgente(agente('a1')), 'claude');
  assert.equal(t.modeloEsforco({ modelo: 'gpt-6', effort: 'low' }), 'gpt-6, esforço baixo');
});

test('o que o lado principal lê da árvore, com o servidor novo e com o antigo', () => {
  const x = { id: 7, codigo: 'A1', papel: 'ajudante' as const, estado: 'vivo' as const, task: '001-pesquisa' };
  const arvore = (mais: object, agente: object = {}): Arvore => ({
    ...{ ws: 'ws1', nome: 'p', caminho: 'C:\\p' },
    missoes: [{ codigo: 'M1', nome: 'm', agentes: [{ ...x, ...agente }], tasks: [], ...mais }],
  });
  const [antiga] = estadoTela(arvore({}), 1).missoes;
  assert.ok(!('time' in antiga) && !('cli' in antiga.agentes[0]) && !('membro' in antiga.agentes[0]));

  const time = {
    nome: 'Site',
    membros: [
      { nome: 'Pesquisa', cli: 'codex', modelo: 'gpt-6', effort: 'low', agente: 7 },
      { nome: 'Fim', cli: 'outra', modelo: 'opus', effort: 'high', depois: true, chamar: true },
    ],
  };
  const [nova] = estadoTela(arvore({ time }, { cli: 'codex', membro: 'Pesquisa' }), 1).missoes;
  assert.deepEqual([nova.agentes[0].cli, nova.agentes[0].membro], ['codex', 'Pesquisa']);
  assert.equal(nova.time!.membros[0].agente, nova.agentes[0].id);
  assert.deepEqual(nova.time!.membros[1], { ...time.membros[1], cli: 'claude' });
});
