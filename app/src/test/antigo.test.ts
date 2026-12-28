// A tela recarrega antes do lado principal: estado sem os campos novos e ponte sem os métodos novos não podem quebrar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EstadoTela } from '../comum/ipc';
import { carregar } from './carregar';

const abrirTela = (nomes: string[], devolve: string, ponte?: object): unknown =>
  carregar(nomes, devolve, ['window', 'ponte'])({}, ponte);

test('estado sem avulsos nem versão: contagem e mapa usam o padrão', () => {
  const { contagem, grupos } = abrirTela(
    ['agentes', 'inicio', 'mapa'],
    '{ contagem: contagemInicio, grupos: gruposMapa }',
  ) as { contagem: typeof contagemInicio; grupos: typeof gruposMapa };
  const estado: EstadoTela = {
    projeto: 'p',
    caminho: 'c',
    missoes: [{ codigo: 'M1', nome: 'm', atual: true, aberta: true, agentes: [], frentes: [], perguntas: [] }],
  };
  assert.equal(
    contagem(estado.missoes, estado.avulsos ?? [], () => false),
    '1 missão, nenhum painel aberto.',
  );
  assert.deepEqual(
    grupos(estado, true, () => false).grupos.map(g => [g.id, g.avulsos]),
    [['m:M1', []]],
  );
});

test('ponte sem os métodos novos: a janela de abrir carrega', () => {
  assert.doesNotThrow(() => abrirTela(['abrir'], 'Abrir', {}));
});
