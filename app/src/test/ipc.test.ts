// Validacao do que chega do renderer pelo IPC. Roda com: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { validar } from '../comum/ipc';

test('aceita mensagens bem formadas', () => {
  assert.deepEqual(validar('pty-abrir', ['p1', 80, 24]), ['p1', 80, 24]);
  assert.deepEqual(validar('pty-escrever', ['p1', '\x1bv']), ['p1', '\x1bv']);
  assert.deepEqual(validar('pty-redimensionar', ['p1', 0, 0]), ['p1', 0, 0]);
  assert.deepEqual(validar('missao-abrir', ['M2']), ['M2']);
  assert.deepEqual(validar('missao-criar', [' Tela nova ', 'linha 1\nlinha 2']), ['Tela nova', 'linha 1\nlinha 2']);
  assert.deepEqual(validar('agente-reabrir', ['abcd-3']), ['abcd-3']);
  assert.deepEqual(validar('agente-fechar', ['abcd-3']), ['abcd-3']);
  assert.deepEqual(validar('config-ler', []), []);
  assert.deepEqual(validar('config-mudar', [{ bypass_orquestrador: false }]), [{ bypass_orquestrador: false }]);
  for (const s of [10, 1800, 86400])
    assert.deepEqual(validar('config-mudar', [{ pergunta_prazo_ligado: false, pergunta_prazo_s: s }]), [
      { pergunta_prazo_ligado: false, pergunta_prazo_s: s },
    ]);
  assert.deepEqual(validar('janela-cores', ['#000000', '#A3a3a3']), ['#000000', '#A3a3a3']);
});

test('recusa id, tamanho, dados e quantidade de argumentos invalidos', () => {
  const casos: [Parameters<typeof validar>[0], unknown[], RegExp][] = [
    ['pty-abrir', ['../x', 80, 24], /id de sessao invalido/],
    ['pty-abrir', [42, 80, 24], /id de sessao invalido/],
    ['pty-abrir', ['p1', 0, 24], /cols invalido/],
    ['pty-abrir', ['p1', 80.5, 24], /cols invalido/],
    ['pty-abrir', ['p1', 80, 5000], /rows invalido/],
    ['pty-abrir', ['p1', 80], /esperava 3 argumentos/],
    ['pty-escrever', ['p1', { a: 1 }], /dados para o PTY invalidos/],
    ['pty-escrever', ['p1', 'x'.repeat(8 * 1024 * 1024 + 1)], /dados para o PTY invalidos/],
    ['pty-redimensionar', ['p1', -1, 10], /cols invalido/],
    ['missao-abrir', ['minha missao'], /missao invalida/],
    ['missao-abrir', [], /esperava 1 argumentos/],
    ['missao-criar', ['  ', ''], /nome de missao invalido/],
    ['missao-criar', ['a\nb', ''], /nome de missao invalido/],
    ['missao-criar', ['x'.repeat(201), ''], /nome de missao invalido/],
    ['missao-criar', ['ok', 7], /objetivo invalido/],
    ['agente-reabrir', ['../x'], /id de sessao invalido/],
    ['agente-fechar', ['../x'], /id de sessao invalido/],
    ['agente-fechar', [], /esperava 1 argumentos/],
    ['config-ler', [1], /esperava 0 argumentos/],
    ['config-mudar', [], /esperava 1 argumentos/],
    ['config-mudar', [null], /configuracao invalida/],
    ['config-mudar', [[true]], /configuracao invalida/],
    ['config-mudar', [{ bypass_orquestrador: 'sim' }], /configuracao invalida: bypass_orquestrador/],
    ['config-mudar', [{ outro: true }], /configuracao invalida: outro/],
    ['config-mudar', [{ constructor: true }], /configuracao invalida: constructor/],
    ['config-mudar', [{ pergunta_prazo_ligado: 1 }], /configuracao invalida: pergunta_prazo_ligado/],
    ...[9, 86401, 10.5, '60', null].map((v): [Parameters<typeof validar>[0], unknown[], RegExp] => [
      'config-mudar',
      [{ pergunta_prazo_s: v }],
      /de 10 segundos a 24 horas/,
    ]),
    ['janela-cores', ['#000000'], /esperava 2 argumentos/],
    ['janela-cores', ['#000', '#000000'], /cor invalida/],
    ['janela-cores', ['#000000', 'red'], /cor invalida/],
    ['janela-cores', ['#000000', '#00000080'], /cor invalida/],
    ['janela-cores', [0, '#000000'], /cor invalida/],
  ];
  for (const [canal, args, erro] of casos)
    assert.throws(() => validar(canal, args), erro, `${canal} ${String(args[0])}`);
});

test('avulso: so tipo e effort da lista, modelo sem virar opcao, nada de comando ou caminho', () => {
  const p = { tipo: 'claude', modelo: 'claude-opus-5-6[1m]', effort: 'xhigh', missao: 'M1' };
  assert.deepEqual(validar('avulso-abrir', [p]), [p]);
  const vazio = { tipo: 'terminal', modelo: '', effort: '', missao: '' };
  assert.deepEqual(validar('avulso-abrir', [vazio]), [vazio]);
  assert.deepEqual(validar('avulso-fechar', ['v12']), ['v12']);
  assert.deepEqual(validar('ias-ler', []), []);
  const hostis: [object, RegExp][] = [
    [{ tipo: 'cmd' }, /tipo de avulso invalido/],
    [{ tipo: 'constructor' }, /tipo de avulso invalido/],
    [{ tipo: ['claude'] }, /tipo de avulso invalido/],
    ...['--dangerously-skip-permissions', '-m', 'a b', 'a"&calc', 'a\n', 'x'.repeat(101), 7].map(
      (modelo): [object, RegExp] => [{ modelo }, /modelo invalido/],
    ),
    ...['ultra', '--help', 'HIGH', null].map((effort): [object, RegExp] => [{ effort }, /effort invalido/]),
    [{ missao: 'minha' }, /missao invalida/],
    [{ comando: 'calc.exe' }, /campo comando/],
  ];
  for (const [troca, erro] of hostis) assert.throws(() => validar('avulso-abrir', [{ ...p, ...troca }]), erro);
  assert.throws(() => validar('avulso-abrir', [null]), /pedido de avulso invalido/);
  for (const i of ['p1', 'abcd-3', 'v', '../v1'])
    assert.throws(() => validar('avulso-fechar', [i]), /id de avulso invalido/);
});
