// O estado novo que chega com o mouse apertado num botão espera o clique, e nunca fica preso.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

const fonte = readFileSync(join(__dirname, '../renderer/clique-inteiro.js'), 'utf8');
type Ouvinte = (e: object) => void;

function montar() {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const ouvintes: Record<string, Ouvinte> = {};
  const janela = { addEventListener: (tipo: string, f: Ouvinte) => (ouvintes[tipo] = f) };
  const segurar = runInThisContext(`(function (window) {${fonte}\nreturn semCortarClique; })`)(
    janela,
  ) as typeof semCortarClique;
  const feito: string[] = [];
  const receber = segurar((e: string) => feito.push(e));
  const alvo = (botao: boolean) => ({ closest: (s: string) => (botao && s === 'button' ? {} : null) });
  return {
    ...{ feito, receber, janela },
    apertar: (botao = true, button = 0) => ouvintes.pointerdown({ button, target: alvo(botao) }),
    evento: (tipo: string, e: object = {}) => ouvintes[tipo](e),
    passar: () => mock.timers.tick(0),
  };
}

test('com o mouse apertado num botão, só o último estado entra, e depois do clique', () => {
  const t = montar();
  t.receber('a');
  t.apertar();
  t.receber('b');
  t.receber('c');
  t.evento('pointermove', { buttons: 1 });
  t.evento('pointerup');
  t.feito.push('clique');
  t.passar();
  assert.deepEqual(t.feito, ['a', 'clique', 'c']);
  t.receber('d');
  assert.deepEqual(t.feito.slice(3), ['d'], 'depois, volta a passar direto');
});

test('solto fora da janela, cancelado ou sem a janela na frente: o estado não fica preso', () => {
  for (const [tipo, e] of [
    ['pointermove', { buttons: 0 }],
    ['pointercancel', {}],
    ['blur', null], // o da janela
  ] as const) {
    const t = montar();
    t.apertar();
    t.receber('a');
    t.evento('blur', { target: {} }); // só um campo perdeu o teclado
    t.passar();
    assert.deepEqual(t.feito, [], tipo);
    t.evento(tipo, e ?? { target: t.janela });
    t.passar();
    assert.deepEqual(t.feito, ['a'], tipo);
  }
});

test('fora de botão (arrastar um terminal) ou com o botão direito, nada espera', () => {
  const t = montar();
  t.apertar(false);
  t.receber('a');
  t.apertar(true, 2);
  t.receber('b');
  assert.deepEqual(t.feito, ['a', 'b']);
});

test('o estado mais novo não é desfeito pelo guardado, e outro clique logo em seguida também espera', () => {
  const t = montar();
  t.apertar();
  t.receber('velho');
  t.evento('pointerup');
  t.receber('novo');
  t.passar();
  assert.deepEqual(t.feito, ['novo']);
  t.apertar();
  t.receber('x');
  t.evento('pointerup');
  t.apertar();
  t.passar();
  assert.deepEqual(t.feito, ['novo']);
  t.evento('pointerup');
  t.passar();
  assert.deepEqual(t.feito, ['novo', 'x']);
});
