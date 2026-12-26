// "Interrompido": quem parou sem entregar porque o app ou o computador fechou, e os casos que o separam dos outros (erro
// próprio, fechado de propósito, já entregou, servidor antigo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { Arvore, estadoTela } from '../main/estado';

type Ag = Arvore['missoes'][number]['agentes'][number];

const ajudante = (extra: Partial<Ag> = {}): Ag => ({
  id: 2,
  codigo: 'A1',
  papel: 'ajudante',
  pai: 1,
  task: 't',
  estado: 'encerrado',
  fim_em: 'f1',
  ...extra,
});
const converter = (agentes: Ag[], task = 'sem_entrega') =>
  estadoTela(
    {
      ws: 'ab',
      nome: 'p',
      caminho: 'c',
      missoes: [{ codigo: 'M1', nome: 'm', agentes, tasks: [{ codigo: 't', estado: task }] }],
    },
    1,
  ).missoes[0].agentes;

test('interrompido é só quem parou sem entregar porque o app ou o computador fechou', () => {
  const de = (extra: Partial<Ag>, task?: string) => converter([ajudante(extra)], task)[0].situacao;
  assert.equal(de({ motivo: 'app' }), 'interrompido', 'o app fechou no meio');
  assert.equal(de({ motivo: 'sumiu' }), 'interrompido', 'o computador ou o servidor parou');
  assert.equal(de({ motivo: 'saiu' }), 'falhou', 'saiu sozinho');
  assert.equal(de({ estado: 'falhou', motivo: 'nao_abriu' }), 'falhou');
  assert.equal(de({ motivo: 'c-close', fechamento_pedido: true }), 'encerrado', 'de propósito');
  assert.equal(de({ motivo: 'app', fechamento_pedido: true }), 'encerrado', 'tirado depois');
  assert.equal(de({ motivo: 'saiu', fechamento_pedido: true }), 'falhou', 'o erro segue erro');
  assert.equal(de({ motivo: 'app' }, 'done'), 'entregou');
  assert.equal(de({ motivo: 'app' }, 'blocked'), 'travou');
  assert.equal(de({ motivo: 'app' }, 'failed'), 'falhou');
  assert.equal(de({}), 'falhou', 'servidor antigo, sem o motivo: na dúvida, não diz interrompido');
  const [velho] = converter(
    [ajudante({ motivo: 'app' }), ajudante({ id: 3, codigo: 'A2', estado: 'vivo' })],
    'delegada',
  );
  assert.equal(velho.situacao, 'encerrado', 'outro assumiu a task');
  const [orq] = converter([{ id: 1, codigo: 'O1', papel: 'orquestrador', estado: 'encerrado', motivo: 'app' }]);
  assert.equal(orq.situacao, 'encerrado', 'o orquestrador não entrega');
});

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'lateral', 'fechar'].map(ler).join('\n');
const t = runInThisContext(
  `(function (window) {${fonte}
return { visual, dicaAgente, resumoMissao, estaEncerrado, fechaSemPerguntar, decidirClique }; })`,
)({}) as {
  visual: typeof visual;
  dicaAgente: typeof dicaAgente;
  resumoMissao: typeof resumoMissao;
  estaEncerrado: typeof estaEncerrado;
  fechaSemPerguntar: typeof fechaSemPerguntar;
  decidirClique: typeof decidirClique;
};

test('interrompido tem palavra e dica próprias, fica na lateral, reabre no clique e pergunta antes de fechar', () => {
  const [a] = converter([ajudante({ motivo: 'app' })]);
  assert.equal(t.visual(a), 'interrompido');
  assert.match(t.dicaAgente(a), /Parou no meio quando o compasso fechou\. Ainda não entregou\./);
  assert.equal(t.estaEncerrado(a, false), false);
  assert.equal(t.decidirClique(a, null), 'reabrir');
  assert.equal(t.decidirClique(a, 'saiu'), 'reabrir');
  assert.equal(t.fechaSemPerguntar(a, false), false);
  const r = t.resumoMissao({ codigo: 'M1', nome: 'm', agentes: [a] } as MissaoTela, () => false);
  assert.deepEqual([r.situacao, r.selo, r.frase], ['clique para continuar', '', '1 agente aberto, 1 interrompido']);
});
