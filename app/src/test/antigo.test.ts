// A tela recarrega antes do lado principal: estado sem os campos novos e ponte sem os métodos novos não podem quebrar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { EstadoTela } from '../comum/ipc';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const carregar = (nomes: string[], devolve: string, ponte?: object): unknown =>
  runInThisContext(`(function (window, ponte) {${nomes.map(ler).join('\n')}\nreturn ${devolve}; })`)({}, ponte);

test('estado sem avulsos nem versão: contagem e mapa usam o padrão', () => {
  const { contagem, grupos } = carregar(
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

test('falha antes do estado, ou sem ele: vale o nome que o lado principal mandou', () => {
  const nome = carregar(['agentes', 'falhas'], 'nomeFalha') as typeof nomeFalha;
  assert.equal(nome({ chave: 'ab-1', nome: 'orq' }), 'orq');
  assert.equal(nome({ chave: 'missao:M1', nome: 'Orquestrador', missao: 'M1' }), 'Orquestrador');
});

test('ponte sem os métodos novos: a janela de abrir carrega', () => {
  assert.doesNotThrow(() => carregar(['abrir'], 'Abrir', {}));
});
