// A regra das teclas (main/rascunho.ts): quais deixam texto na caixa do terminal. O que cada uma faz foi medido no
// Claude Code 2.1.356 de verdade; aqui fica a tabela, para uma mudança na regra não passar sem ser vista.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import type { ItemConversa } from '../comum/ipc';
import { apertou, confirmou, respondida, sujo, teclas, vazio } from '../main/rascunho';

const ESC = '\x1b';
const APAGAR = '\x7f';
const CIMA = `${ESC}[A`;
const BAIXO = `${ESC}[B`;
const colar = (s: string) => `${ESC}[200~${s}${ESC}[201~`;
const vezes = (t: string, n: number) => Array<string>(n).fill(t);

/** As escritas, na ordem; um número é uma espera em ms. O que o Esc interrompe já tinha resposta. */
function depois(escritas: (string | number)[], o: { perguntando?: boolean; vim?: boolean; devolvida?: boolean } = {}) {
  const r = vazio();
  let agora = 1_000_000;
  for (const e of escritas) {
    if (typeof e === 'number') agora += e;
    else
      for (const t of teclas(e)) {
        agora += 200;
        apertou(r, t, { agora, perguntando: !!o.perguntando, vim: !!o.vim });
      }
  }
  if (!o.devolvida) r.devolvida = false;
  return r;
}
const deixa = (...a: Parameters<typeof depois>) => sujo(depois(...a));

const LIMPAS: Record<string, string> = {
  Enter: '\r', // antes da seta para baixo: com a seleção no rodapé ele abre outra tela
  Esc: ESC,
  'seta para baixo': BAIXO,
  'seta para baixo, na outra forma': `${ESC}OB`,
  'Shift+seta para cima': `${ESC}[1;2A`,
  'Shift+seta para baixo': `${ESC}[1;2B`,
  'Shift+Tab': `${ESC}[Z`,
  'Page Up': `${ESC}[5~`,
  'Page Down': `${ESC}[6~`,
  Home: `${ESC}[H`,
  End: `${ESC}[F`,
  'Ctrl+Home': `${ESC}[1;5H`,
  'Ctrl+End': `${ESC}[1;5F`,
  Delete: `${ESC}[3~`,
  Apagar: APAGAR,
  'Ctrl+Backspace': '\b',
  'Ctrl+A': '\x01',
  'Ctrl+C': '\x03',
  'Ctrl+E': '\x05',
  'Ctrl+K': '\x0b',
  'Ctrl+L': '\x0c',
  'Ctrl+T': '\x14',
  'Ctrl+U': '\x15',
  'Ctrl+W': '\x17',
};
const SUJAS: Record<string, string> = {
  'seta para cima': CIMA, // traz a mensagem anterior; sem histórico não traz, e daqui não se sabe
  'seta para a direita': `${ESC}[C`, // aceita a sugestão cinza
  'Ctrl+seta para a direita': `${ESC}[1;5C`,
  Tab: '\t', // idem
  'seta para a esquerda': `${ESC}[D`, // abre a tela de agentes: a mensagem criaria outra sessão
  'Ctrl+O': '\x0f', // abre a transcrição, que engole a mensagem
  'Ctrl+P': '\x10',
  'Ctrl+R': '\x12',
  'Ctrl+S': '\x13',
  'Ctrl+J': '\n',
  'Ctrl+Y': '\x19',
  'Ctrl+_': '\x1f',
  'Ctrl+X': '\x18',
  'Alt+P': `${ESC}p`, // abre a troca de modelo, e o Enter trocaria
  'Alt+Enter': `${ESC}\r`,
  'tecla que não está na lista': `${ESC}[15~`,
  letra: 'a',
};

test('com a caixa vazia: a tecla que não deixa texto e a que deixa', () => {
  for (const [nome, t] of Object.entries(LIMPAS)) assert.equal(deixa([t]), false, nome);
  for (const [nome, t] of Object.entries(SUJAS)) assert.equal(deixa([t]), true, nome);
  assert.equal(deixa(Object.values(LIMPAS).flatMap(t => [t, 3000])), false, 'todas em seguida');
});

test('digitado e apagado até o fim solta; até quase o fim, não', () => {
  for (const [t, n] of [
    ['a', 1],
    ['abc', 3],
    ['👍🏽', 1],
    ['👨‍👩‍👧‍👦', 1],
    ['❤️', 1],
    ['ção', 3],
    ['!ab', 3],
    [colar('texto'), 5],
    [colar('l1\rl2\r\nl3'), 8],
    [`x${colar('👍🏽y')}`, 3],
  ] as const) {
    assert.equal(deixa([t, ...vezes(APAGAR, n)]), false, t);
    assert.equal(deixa([t, ...vezes(APAGAR, n - 1)]), true, `${t}, uma a menos`);
    assert.equal(deixa([t, ...vezes(APAGAR, n + 5)]), false, `${t}, segurando o apagar`);
  }
  assert.equal(deixa(['a', '\\', '\r', 'b', ...vezes(APAGAR, 4)]), false, 'várias linhas com "\\" e Enter');
  assert.equal(deixa(['a', '\\', '\r', APAGAR]), true);
  assert.equal(deixa(['a', '\n', 'b', `${ESC}\r`, 'c', ...vezes(APAGAR, 5)]), false, 'Ctrl+J e Alt+Enter');
  assert.equal(deixa([colar('x'.repeat(1024 * 1024)), ...vezes(APAGAR, 50)]), true, 'colado enorme, sem travar');
});

test('apagar palavra conta só o que apaga com certeza', () => {
  for (const t of ['\b', '\x17']) {
    assert.equal(deixa(['ab cd', t]), true);
    assert.equal(deixa(['ab cd', t, t]), false);
    assert.equal(deixa(['foo-bar', t]), true, 'um deles para no hífen');
    assert.equal(deixa(['!', t]), true, 'o modo "!" só sai com o apagar');
  }
  assert.equal(deixa(['ab cd', '\x15']), true, 'Ctrl+U apaga só a linha da tela');
});

test('sequências que tentam passar com texto na caixa', () => {
  const tres = vezes(APAGAR, 3);
  for (const [nome, s] of Object.entries({
    'cursor no meio, com a seta': ['abc', `${ESC}[D`, ...tres],
    'cursor no meio, com Home': ['abc', `${ESC}[H`, ...tres],
    'cursor no meio, com Ctrl+A': ['abc', '\x01', ...tres],
    'histórico e apagar': [CIMA, ...tres],
    'histórico, ida e volta': [CIMA, BAIXO],
    'apagado que volta com Ctrl+Y': ['abc', '\x17', '\x19'],
    'apagado que volta com Ctrl+_': ['abc', ...tres, '\x1f'],
    'arquivo completado pelo Enter': ['@arq', '\r', 'x', APAGAR],
    'comando completado pelo Tab': ['/mo', '\t', ...tres],
    'texto e Ctrl+C, que não limpa com ele trabalhando': ['abc', '\x03'],
    'texto e Esc duas vezes': ['abc', ESC, ESC],
    'modo "!"': ['!dir', ...tres],
    'digitado com a transcrição aberta': ['\x0f', 'abc', ESC],
    'letra colada no Esc, que vira Alt+letra': [`${ESC}p`, APAGAR],
    'Enter no rodapé': [BAIXO, '\r', ESC],
  }))
    assert.equal(deixa(s), true, nome);
});

test('no modo vim, digitar e apagar não solta', () => {
  assert.equal(deixa(['k', APAGAR], { vim: true }), true);
  assert.equal(deixa([ESC], { vim: true }), false);
});

test('tela aberta por cima da caixa: segura até fechar', () => {
  assert.equal(deixa(['\x0f', `${ESC}[5~`]), true);
  assert.equal(deixa(['\x0f', `${ESC}[5~`, '\x0f']), false);
  assert.equal(deixa(['\x0f', ESC]), false);
  // dois Esc seguidos abrem o menu de voltar a um ponto anterior
  assert.equal(deixa([ESC, ESC]), true);
  assert.equal(deixa([ESC, ESC, `${ESC}[H`]), true);
  assert.equal(deixa([ESC, ESC, 3000, ESC]), false);
  assert.equal(deixa([ESC, 3000, ESC]), false);
  assert.equal(deixa(['abc', ESC, ESC, ...vezes(APAGAR, 3), 3000, ESC]), false);
});

test('Esc e Ctrl+C só soltam quando se sabe que a mensagem não voltou para a caixa', () => {
  for (const t of [ESC, '\x03']) assert.equal(deixa([t], { devolvida: true }), true);
  const conversa = (...tipos: ItemConversa['tipo'][]) => tipos.map((tipo, i) => ({ id: `${i}`, tipo, em: '' }));
  assert.equal(respondida([]), true);
  assert.equal(respondida(conversa('dono')), false);
  assert.equal(respondida(conversa('dono', 'resposta', 'dono')), false);
  assert.equal(respondida(conversa('dono', 'resposta', 'aviso')), false);
  assert.equal(respondida(conversa('dono', 'comando')), false);
  assert.equal(respondida(conversa('dono', 'interrompida')), true);
  assert.equal(respondida(conversa('dono', 'uso')), true);
  assert.equal(respondida(conversa('dono', 'resposta', 'comando')), true);
});

test('com pergunta aberta: a resposta a leva; o texto de "outra resposta" passa para a caixa com o Esc', () => {
  const p = { perguntando: true };
  assert.equal(deixa(['2'], p), false);
  assert.equal(deixa([BAIXO, BAIXO, '\r'], p), false);
  assert.equal(deixa([BAIXO, ESC], p), false);
  assert.equal(deixa(['o', 'i', '\r'], p), false);
  assert.equal(deixa(['o', 'i'], p), true);
  assert.equal(deixa(['o', 'i', ESC], p), true);
});

test('o Enter espera a confirmação; o que se digitou e apagou depois dele não prende', () => {
  const r = depois(['a', '\r', 'b', APAGAR]);
  assert.equal(sujo(r), true);
  confirmou(r);
  assert.equal(sujo(r), false);
  const comTexto = depois(['a', '\r', 'b']);
  confirmou(comTexto);
  assert.equal(sujo(comTexto), true);
  // o texto guardado com Ctrl+S volta para a caixa depois do envio
  const guardado = depois(['abc', '\x13', 'x', '\r']);
  confirmou(guardado);
  assert.equal(sujo(guardado), true);
  apertou(guardado, '\r', { agora: 2_000_000, perguntando: false, vim: false });
  confirmou(guardado);
  assert.equal(sujo(guardado), false);
});
