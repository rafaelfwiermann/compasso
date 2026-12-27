// Os campos de número das Configurações, com um DOM de mentira: a resposta de um não apaga o que se digita no outro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { Config } from '../comum/ipc';
import { documento, El, focar } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const { ConfigAjudantes, ConfigLimite, PrazoPergunta } = runInThisContext(`(function (window, document) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-prazo', 'config-ajudantes', 'config-limite'].map(ler).join('\n')}
  return { ConfigAjudantes, ConfigLimite, PrazoPergunta }; })`)({}, documento);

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

test('passar para o Codex no teto: só com os ajudantes em Codex ligados; grava e diz quando não vale', () => {
  const gravado: Partial<Config>[] = [];
  const { pagina, pintar } = ConfigAjudantes.criar((m: Partial<Config>) => gravado.push(m), '') as {
    pagina: El[];
    pintar(c: Config | null, aviso: string): void;
  };
  const chave = pagina.at(-2)!.querySelectorAll('input')[1];
  const linha = chave.pai!;
  const efeito = () => linha.pai!.children[linha.pai!.children.indexOf(linha) + 1].textContent;
  for (const c of [CONFIG, { ...CONFIG, ajudante_codex: true }, { ...CONFIG, ajudante_codex_no_teto: true }]) {
    pintar(c, '');
    assert.deepEqual([linha.hidden, chave.disabled], [true, true]);
  }
  const ligado = { ...CONFIG, ajudante_codex: true, uso_ligado: true };
  pintar({ ...ligado, ajudante_codex_no_teto: false }, '');
  assert.deepEqual([linha.hidden, chave.disabled, chave.checked], [false, false, false]);
  assert.match(efeito(), /^Desligada: nenhum ajudante troca de IA/);
  chave.checked = true;
  (chave.onchange as (ev: { target: El }) => void)({ target: chave });
  assert.deepEqual(gravado, [{ ajudante_codex_no_teto: true }]);
  pintar({ ...ligado, ajudante_codex_no_teto: true }, '');
  assert.match(efeito(), /^Ligada: se a task não couber no Codex/);
  pintar({ ...ligado, ajudante_codex_no_teto: true, uso_ligado: false }, '');
  assert.match(efeito(), /^Não vale agora: “Mostrar os limites na barra de cima” está desligada/);
});

test('só a task que cabe no Codex: só com os ajudantes em Codex; servidor antigo não mostra; grava e diz o que muda', () => {
  const gravado: Partial<Config>[] = [];
  const { pagina, pintar } = ConfigAjudantes.criar((m: Partial<Config>) => gravado.push(m), '') as {
    pagina: El[];
    pintar(c: Config | null, aviso: string): void;
  };
  const chave = pagina.at(-2)!.querySelectorAll('input')[2];
  const linha = chave.pai!;
  const efeito = () => linha.pai!.children.at(-1)!;
  for (const c of [CONFIG, { ...CONFIG, ajudante_codex: true }, { ...CONFIG, codex_so_se_couber: true }]) {
    pintar(c, '');
    assert.deepEqual([linha.hidden, efeito().hidden, chave.disabled], [true, true, true]);
  }
  const ligado = { ...CONFIG, ajudante_codex: true, uso_ligado: true, codex_so_se_couber: true };
  pintar(ligado, '');
  assert.deepEqual([linha.hidden, chave.disabled, chave.checked, efeito().textContent], [false, false, true, '']);
  assert.match(linha.textContent, /baixo 5%, médio 15%, alto 25%, muito alto 45%.*Padrão: ligada/);
  chave.checked = false;
  (chave.onchange as (ev: { target: El }) => void)({ target: chave });
  assert.deepEqual(gravado, [{ codex_so_se_couber: false }]);
  pintar({ ...ligado, codex_so_se_couber: false }, '');
  assert.match(efeito().textContent, /^Desligada: abre no Codex enquanto ele não chegar ao teto/);
  pintar({ ...ligado, uso_ligado: false }, '');
  assert.match(efeito().textContent, /^Não vale agora: “Mostrar os limites na barra de cima” está desligada/);
});

test('ajudante novo espera no teto: servidor antigo não mostra; ligada de fábrica, grava e diz o que muda', () => {
  const gravado: Partial<Config>[] = [];
  const { pagina, pintar } = ConfigLimite.criar(
    (m: Partial<Config>) => gravado.push(m),
    '',
    () => {},
  ) as { pagina: El[]; pintar(c: Config | null, aviso: string): void };
  const cartao = pagina.at(-2)!;
  const chave = cartao.querySelectorAll('input')[0];
  pintar(CONFIG, '');
  assert.deepEqual([cartao.hidden, chave.disabled], [true, true]);
  const ligada = { ...CONFIG, fila_limite_5h: true, uso_ligado: true, uso_teto_5h_pct: 80 };
  pintar(ligada, '');
  assert.deepEqual([cartao.hidden, chave.disabled, chave.checked], [false, false, true]);
  assert.match(cartao.textContent, /Padrão: ligada\..*Ligada: com 80% das 5 horas do Claude usados/);
  chave.checked = false;
  (chave.onchange as (ev: { target: El }) => void)({ target: chave });
  assert.deepEqual(gravado, [{ fila_limite_5h: false }]);
  pintar({ ...ligada, fila_limite_5h: false }, '');
  assert.match(cartao.textContent, /Desligada: o ajudante novo abre mesmo com o Claude no teto/);
  pintar({ ...ligada, uso_ligado: false }, '');
  assert.match(cartao.textContent, /Não vale agora: com os limites desligados/);
});
