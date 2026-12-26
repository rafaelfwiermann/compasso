// Os campos de número das Configurações, com um DOM de mentira: a resposta de um não apaga o que se digita no outro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { Config } from '../comum/ipc';
import { documento, El, focar } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const { ConfigAjudantes, PrazoPergunta } = runInThisContext(`(function (window, document) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-prazo', 'config-ajudantes'].map(ler).join('\n')}
  return { ConfigAjudantes, PrazoPergunta }; })`)({}, documento);

const CONFIG: Config = {
  ...{
    bypass_orquestrador: true,
    fila_ligada: true,
    fila_memoria_pct: 10,
    fila_processador_pct: 60,
    fila_aviso_s: 900,
  },
  ...{ pergunta_prazo_ligado: true, pergunta_prazo_s: 1800 },
};
const numeros = (nos: El[]) =>
  nos.flatMap(n => n.querySelectorAll('input')).filter(e => e.getAttribute('type') === 'number');

test('fila: a resposta do primeiro número atualiza os outros e deixa o que tem o teclado', () => {
  const { pagina, pintar } = ConfigAjudantes.criar(() => {}, '') as {
    pagina: El[];
    pintar(c: Config | null, aviso: string): void;
  };
  pintar(CONFIG, '');
  const [memoria, processador] = numeros(pagina);
  assert.deepEqual([memoria.value, processador.value], ['10', '40']);
  focar(processador);
  processador.value = '35';
  pintar({ ...CONFIG, fila_memoria_pct: 20 }, '');
  assert.deepEqual([memoria.value, processador.value], ['20', '35']);
  focar(null);
  pintar(CONFIG, '');
  assert.deepEqual([memoria.value, processador.value], ['10', '40']);
});

test('prazo da pergunta: a resposta de outro ajuste deixa os minutos que se digitam, com o erro deles', () => {
  const { opcao, pintar } = PrazoPergunta.criar(() => {}) as { opcao: El; pintar(c: Config | null): void };
  pintar(CONFIG);
  const [minutos] = numeros([opcao]);
  assert.equal(minutos.value, '30');
  focar(minutos);
  minutos.value = '0';
  (minutos.onchange as () => void)();
  pintar(CONFIG);
  assert.deepEqual([minutos.value, minutos.getAttribute('aria-invalid')], ['0', 'true']);
  focar(null);
  pintar(CONFIG);
  assert.deepEqual([minutos.value, minutos.getAttribute('aria-invalid')], ['30', null]);
});

test('ajudantes em Codex: servidor antigo não mostra; desligada de fábrica, grava e diz o que muda', () => {
  const gravado: Partial<Config>[] = [];
  const { pagina, pintar } = ConfigAjudantes.criar((m: Partial<Config>) => gravado.push(m), '') as {
    pagina: El[];
    pintar(c: Config | null, aviso: string): void;
  };
  const cartao = pagina.at(-2)!;
  const chave = cartao.querySelectorAll('input')[0];
  pintar(CONFIG, '');
  assert.deepEqual([cartao.hidden, chave.disabled], [true, true]);
  pintar({ ...CONFIG, ajudante_codex: false }, '');
  assert.deepEqual([cartao.hidden, chave.disabled, chave.checked], [false, false, false]);
  assert.match(
    cartao.textContent,
    /o orquestrador é avisado, e o ajudante continua sozinho.*Padrão: desligada.*Desligada: nenhum ajudante abre no Codex/,
  );
  chave.checked = true;
  (chave.onchange as (ev: { target: El }) => void)({ target: chave });
  assert.deepEqual(gravado, [{ ajudante_codex: true }]);
  pintar({ ...CONFIG, ajudante_codex: true, codex_ligado: false }, '');
  assert.match(cartao.textContent, /O Codex está desligado em Suas IAs/);
  pintar({ ...CONFIG, ajudante_codex: true, codex_ligado: true }, '');
  assert.match(cartao.textContent, /Ligada: .*sem a memória do compasso/);
});

test('MCPs do ajudante: servidor antigo não mostra a chave; com o campo, ela grava e diz o que muda desligada', () => {
  const gravado: Partial<Config>[] = [];
  const { pagina, pintar } = ConfigAjudantes.criar((m: Partial<Config>) => gravado.push(m), '') as {
    pagina: El[];
    pintar(c: Config | null, aviso: string): void;
  };
  const cartao = pagina.at(-1)!;
  const chave = cartao.querySelectorAll('input')[0];
  pintar(CONFIG, '');
  assert.deepEqual([cartao.hidden, chave.disabled], [true, true]);
  pintar({ ...CONFIG, ajudante_mcps_enxutos: true }, '');
  assert.deepEqual([cartao.hidden, chave.disabled, chave.checked], [false, false, true]);
  assert.doesNotMatch(cartao.textContent, /Desligada:/);
  chave.checked = false;
  (chave.onchange as (ev: { target: El }) => void)({ target: chave });
  assert.deepEqual(gravado, [{ ajudante_mcps_enxutos: false }]);
  pintar({ ...CONFIG, ajudante_mcps_enxutos: false }, '');
  assert.match(cartao.textContent, /Desligada: todo ajudante abre com todos os seus MCPs/);
});
