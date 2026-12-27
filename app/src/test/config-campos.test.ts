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

type Pintar = (c: Config | null, aviso: string) => void;
type Criar = (gravar: (m: Partial<Config>) => number, indisponivel: string, aosTetos: () => void) => unknown;
/** O que se vê de um ajuste: o que some no servidor antigo (o primeiro é o que vale), a chave e a frase que muda. */
type Ajuste = { somem: El[]; chave: El; texto(): string };
type Caso = {
  nome: string;
  criar: unknown;
  achar(pagina: El[]): Ajuste;
  antigo: Config[];
  inicial: [config: Config, marcada: boolean, frase: RegExp];
  grava: Partial<Config>;
  depois: [config: Config, frase: RegExp][];
};
const cartao = (i: number) => (pagina: El[]) => {
  const c = pagina.at(i)!;
  return { somem: [c], chave: c.querySelectorAll('input')[0], texto: () => c.textContent };
};
const comCodex = { ...CONFIG, ajudante_codex: true, uso_ligado: true };
const comEspera = { ...CONFIG, fila_limite_5h: true, uso_ligado: true, uso_teto_5h_pct: 80 };

const CASOS: Caso[] = [
  {
    nome: 'ajudantes em Codex, desligada de fábrica',
    criar: ConfigAjudantes.criar,
    achar: cartao(-2),
    antigo: [CONFIG],
    inicial: [
      { ...CONFIG, ajudante_codex: false },
      false,
      /o orquestrador é avisado, e o ajudante continua sozinho.*Padrão: desligada.*Desligada: nenhum ajudante abre no Codex/,
    ],
    grava: { ajudante_codex: true },
    depois: [
      [{ ...CONFIG, ajudante_codex: true, codex_ligado: false }, /O Codex está desligado em Suas IAs/],
      [{ ...CONFIG, ajudante_codex: true, codex_ligado: true }, /Ligada: .*sem a memória do compasso/],
    ],
  },
  {
    nome: 'MCPs do ajudante',
    criar: ConfigAjudantes.criar,
    achar: cartao(-1),
    antigo: [CONFIG],
    inicial: [{ ...CONFIG, ajudante_mcps_enxutos: true }, true, /^(?![\s\S]*Desligada:)/],
    grava: { ajudante_mcps_enxutos: false },
    depois: [[{ ...CONFIG, ajudante_mcps_enxutos: false }, /Desligada: todo ajudante abre com todos os seus MCPs/]],
  },
  {
    nome: 'passar para o Codex no teto, só com os ajudantes em Codex ligados',
    criar: ConfigAjudantes.criar,
    achar: pagina => {
      const chave = pagina.at(-2)!.querySelectorAll('input')[1];
      const linha = chave.pai!;
      const efeito = () => linha.pai!.children[linha.pai!.children.indexOf(linha) + 1].textContent;
      return { somem: [linha], chave, texto: efeito };
    },
    antigo: [CONFIG, { ...CONFIG, ajudante_codex: true }, { ...CONFIG, ajudante_codex_no_teto: true }],
    inicial: [{ ...comCodex, ajudante_codex_no_teto: false }, false, /^Desligada: nenhum ajudante troca de IA/],
    grava: { ajudante_codex_no_teto: true },
    depois: [
      [{ ...comCodex, ajudante_codex_no_teto: true }, /^Ligada: se a task não couber no Codex/],
      [
        { ...comCodex, ajudante_codex_no_teto: true, uso_ligado: false },
        /^Não vale agora: “Mostrar os limites na barra de cima” está desligada/,
      ],
    ],
  },
  {
    nome: 'só a task que cabe no Codex, só com os ajudantes em Codex',
    criar: ConfigAjudantes.criar,
    achar: pagina => {
      const chave = pagina.at(-2)!.querySelectorAll('input')[2];
      const linha = chave.pai!;
      const efeito = linha.pai!.children.at(-1)!;
      // ligada não há frase embaixo: vale o que a linha diz
      return { somem: [linha, efeito], chave, texto: () => efeito.textContent || `sem frase: ${linha.textContent}` };
    },
    antigo: [CONFIG, { ...CONFIG, ajudante_codex: true }, { ...CONFIG, codex_so_se_couber: true }],
    inicial: [
      { ...comCodex, codex_so_se_couber: true },
      true,
      /^sem frase: .*baixo 5%, médio 15%, alto 25%, muito alto 45%.*Padrão: ligada/,
    ],
    grava: { codex_so_se_couber: false },
    depois: [
      [{ ...comCodex, codex_so_se_couber: false }, /^Desligada: abre no Codex enquanto ele não chegar ao teto/],
      [
        { ...comCodex, codex_so_se_couber: true, uso_ligado: false },
        /^Não vale agora: “Mostrar os limites na barra de cima” está desligada/,
      ],
    ],
  },
  {
    nome: 'ajudante novo espera no teto, ligada de fábrica',
    criar: ConfigLimite.criar,
    achar: cartao(-2),
    antigo: [CONFIG],
    inicial: [comEspera, true, /Padrão: ligada\..*Ligada: com 80% das 5 horas do Claude usados/],
    grava: { fila_limite_5h: false },
    depois: [
      [{ ...comEspera, fila_limite_5h: false }, /Desligada: o ajudante novo abre mesmo com o Claude no teto/],
      [{ ...comEspera, uso_ligado: false }, /Não vale agora: com os limites desligados/],
    ],
  },
];

test('cada ajuste dos ajudantes: o servidor antigo não mostra; com o campo, mostra, grava e diz o que muda', () => {
  for (const { nome, criar, achar, antigo, inicial, grava, depois } of CASOS) {
    const gravado: Partial<Config>[] = [];
    const { pagina, pintar } = (criar as Criar)(
      m => gravado.push(m),
      '',
      () => {},
    ) as { pagina: El[]; pintar: Pintar };
    const { somem, chave, texto } = achar(pagina);
    for (const config of antigo) {
      pintar(config, '');
      assert.deepEqual(
        [...somem.map(e => e.hidden), chave.disabled],
        [...somem.map(() => true), true],
        `${nome}: servidor antigo, ${JSON.stringify(config)}`,
      );
    }
    const [config, marcada, frase] = inicial;
    pintar(config, '');
    assert.deepEqual([somem[0].hidden, chave.disabled, chave.checked], [false, false, marcada], `${nome}: com o campo`);
    assert.match(texto(), frase, nome);
    chave.checked = !marcada;
    (chave.onchange as (ev: { target: El }) => void)({ target: chave });
    assert.deepEqual(gravado, [grava], `${nome}: o que grava`);
    for (const [config, frase] of depois) {
      pintar(config, '');
      assert.match(texto(), frase, `${nome}: ${JSON.stringify(config)}`);
    }
  }
});
