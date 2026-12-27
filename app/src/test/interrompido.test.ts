// "Interrompido": quem parou sem entregar porque o app ou o computador fechou, e os casos que o separam dos outros (erro
// próprio, fechado de propósito, já entregou, servidor antigo). O que a tela faz com ele: agentes.test.ts e paineis.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
