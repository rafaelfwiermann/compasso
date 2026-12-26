import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// Scripts comuns, avaliados dentro de uma função: a grade de verdade diz onde fica cada terminal.
const fonte = ['agentes', 'grade', 'arrastar', 'arranjo', 'paineis', 'bussola']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const [apontar, grade, criarCom] = runInThisContext(
  `(function (window) {${fonte}\nreturn [apontarAgulha, gradePaineis, (ResizeObserver, ...a) => {
    globalThis.ResizeObserver = ResizeObserver;
    try { return Bussola.criar(...a); } finally { delete globalThis.ResizeObserver; }
  }]; })`,
)({}) as [
  typeof apontarAgulha,
  typeof gradePaineis,
  (o: unknown, ...a: Parameters<typeof Bussola.criar>) => ReturnType<typeof Bussola.criar>,
];

const caixa = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const marca = caixa(8, 6, 28, 28);
const chamada = caixa(1000, 7, 400, 26);
const LATERAL = 192;
const BARRA = 40;

/** A caixa do painel i de n na janela, pela mesma grade da tela. */
function painel(i: number, n: number, colunas: number, largura = 1920, altura = 1030, lateral = LATERAL) {
  const g = grade(n, colunas);
  const [trilhas, filas] = [g.colunas, g.linhas].map(t => Number(/repeat\((\d+)/.exec(t)![1]));
  const [inicio, vao] = g.celulas[i].coluna.split(' / span ').map(Number);
  const [w, h] = [(largura - lateral) / trilhas, (altura - BARRA) / filas];
  return caixa(lateral + (inicio - 1) * w, BARRA + (Number(g.celulas[i].linha) - 1) * h, vao * w, h);
}
/** A reta que sai do meio da marca, no rumo da agulha, passa pelo meio da caixa (1 grau de folga do arredondamento). */
function acerta(graus: number, alvo: ReturnType<typeof caixa>) {
  const [dx, dy] = [alvo.x + alvo.width / 2 - 22, alvo.y + alvo.height / 2 - 20];
  const longe = Math.hypot(dx, dy);
  const r = (graus * Math.PI) / 180;
  return Math.hypot(Math.sin(r) * longe - dx, -Math.cos(r) * longe - dy) <= longe * 0.0175;
}

test('ninguém chama: a agulha fica como no ícone, mesmo com terminal à vista', () => {
  assert.deepEqual(apontar(marca, null, null), { alvo: 'ninguem', graus: 45 });
  assert.deepEqual(apontar(marca, null, painel(0, 1, 1)), { alvo: 'ninguem', graus: 45 });
});

test('zero é para cima e os graus seguem o relógio', () => {
  const rumo = (x: number, y: number) => apontar(caixa(0, 0, 0, 0), chamada, caixa(x - 1, y - 1, 2, 2)).graus;
  assert.deepEqual([rumo(0, -50), rumo(50, 0), rumo(0, 50), rumo(-50, 0)], [0, 90, 180, 270]);
});

test('painéis nos quatro cantos: aponta para o meio de cada um', () => {
  for (const i of [0, 1, 2, 3]) {
    const alvo = painel(i, 4, 2);
    const r = apontar(marca, chamada, alvo);
    assert.equal(r.alvo, 'terminal');
    assert.ok(acerta(r.graus, alvo), `${i}: ${r.graus}`);
  }
});

test('um só terminal, janela mínima e lateral recolhida ou aberta', () => {
  for (const [largura, altura] of [
    [1920, 1030],
    [800, 500],
  ])
    for (const lateral of [LATERAL, 48])
      for (const [i, n] of [
        [0, 1],
        [1, 2],
      ]) {
        const alvo = painel(i, n, 1, largura, altura, lateral);
        const r = apontar(marca, chamada, alvo);
        assert.ok(r.alvo === 'terminal' && acerta(r.graus, alvo), `${largura} ${lateral} ${n}: ${r.graus}`);
      }
});

test('terminal fora da vista: aponta para a chamada da barra', () => {
  // null: outra missão sem terminal, ou Configurações na frente; sem tamanho: escondido (outra missão, ampliado, Mapa)
  for (const terminal of [null, caixa(0, 0, 0, 0)])
    assert.deepEqual(apontar(marca, chamada, terminal), { alvo: 'chamada', graus: 90 });
});

test('acompanha o terminal que muda de lugar, some ou é atendido, e a chamada só fica forte sem ele', () => {
  let mediu = () => {};
  const vigiados = new Set<unknown>();
  class Observador {
    constructor(f: () => void) {
      mediu = f;
    }
    observe = (el: unknown) => vigiados.add(el);
    unobserve = (el: unknown) => vigiados.delete(el);
  }
  const elemento = (r: ReturnType<typeof caixa>) => {
    const classes = new Set<string>();
    return {
      caixa: r,
      classes,
      hidden: false,
      style: { transform: '' },
      getBoundingClientRect() {
        return this.caixa;
      },
      classList: { toggle: (c: string, liga: boolean) => (liga ? classes.add(c) : classes.delete(c)) },
    };
  };
  const [g, desenho, m, b, area, t1, t2] = [
    ...[marca, marca, marca, chamada, caixa(192, 40, 1728, 990)],
    ...[painel(1, 4, 2), painel(2, 4, 2)],
  ].map(elemento);
  Object.assign(desenho, { querySelector: () => g });
  Object.assign(m, { querySelector: () => desenho });
  const el = (e: unknown) => e as HTMLElement;
  const bussola = criarCom(Observador, el(m), el(b), el(area));
  const agora = () => [
    Number(/rotate\((\d+)deg\)/.exec(g.style.transform)![1]),
    m.classes.has('chamando'),
    b.classes.has('forte'),
  ];

  bussola.apontar(el(t1));
  assert.ok(acerta(agora()[0] as number, t1.caixa));
  assert.deepEqual(agora().slice(1), [true, false]);
  t1.caixa = painel(3, 4, 2, 1280, 720);
  mediu(); // a janela mudou de tamanho
  assert.ok(acerta(agora()[0] as number, t1.caixa));
  t1.caixa = caixa(0, 0, 0, 0);
  mediu(); // o Mapa entrou na frente
  assert.deepEqual(agora(), [90, true, true]);
  bussola.apontar(el(t2)); // atendido: o próximo da fila
  assert.ok(acerta(agora()[0] as number, t2.caixa));
  assert.deepEqual([...vigiados], [area, t2]);
  b.hidden = true;
  bussola.apontar(null);
  assert.deepEqual(agora(), [45, false, false]);
  assert.deepEqual([...vigiados], [area]);
});
