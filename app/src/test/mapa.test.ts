import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { El, guardado } from './dom-falso';

// scripts comuns, como no agentes.test.ts
const fonte = ['agentes', 'mapa'].map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8')).join('\n');
const t = runInThisContext(`(function (window) {${fonte}\nreturn { gruposMapa, arrumarMapa, vizinhoMapa }; })`)({}) as {
  gruposMapa: typeof gruposMapa;
  arrumarMapa: typeof arrumarMapa;
  vizinhoMapa: typeof vizinhoMapa;
};

const agente = (id: string, extra: Partial<AgenteTela> = {}): AgenteTela => ({
  id,
  pai: null,
  codigo: id.toUpperCase(),
  papel: 'ajudante',
  situacao: 'trabalhando',
  fechado: false,
  task: null,
  modelo: '',
  effort: '',
  anterior: false,
  reaberto: false,
  precisa: false,
  pergunta: '',
  desde: '',
  resumo: '',
  prova: null,
  ...extra,
});
const missao = (n: number, ajudantes: number, encerrados = 0): MissaoTela => ({
  codigo: `M${n}`,
  nome: `missão ${n}`,
  atual: false,
  aberta: true,
  agentes: [
    agente(`o${n}`, { papel: 'orquestrador' }),
    ...Array.from({ length: ajudantes }, (_, i) =>
      agente(`a${n}-${i}`, i < encerrados ? { situacao: 'encerrado' } : {}),
    ),
  ],
  frentes: [],
  perguntas: [],
});
const avulso = (id: string, m: string, vivo = true) => ({ id, tipo: 'claude' as const, titulo: id, missao: m, vivo });
const estado = (missoes: MissaoTela[], avulsos = [] as ReturnType<typeof avulso>[]) => ({
  projeto: 'p',
  caminho: 'c',
  missoes,
  avulsos,
});
const vivo = () => true;
const arrumar = (e: ReturnType<typeof estado>, esconder = false) =>
  t.arrumarMapa(t.gruposMapa(e, esconder, vivo).grupos);

function semSobrepor(d: ReturnType<typeof arrumarMapa>) {
  for (const [i, a] of d.nos.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + 224 <= d.largura && a.y + 72 <= d.altura, `${a.id} fora do mapa`);
    for (const b of d.nos.slice(i + 1))
      assert.ok(Math.abs(a.x - b.x) >= 224 || Math.abs(a.y - b.y) >= 72, `${a.id} em cima de ${b.id}`);
  }
}

test('mapa: nenhum nó em cima de outro', () => {
  for (const n of [0, 1, 2, 4, 5, 15, 24, 25, 90]) {
    const d = arrumar(estado([missao(1, n)]));
    assert.equal(d.nos.length, n + 2);
    semSobrepor(d);
  }
  const cinco = estado(
    [1, 2, 3, 4, 5].map((n, i) => missao(n, [0, 1, 15, 90, 3][i])),
    [avulso('v1', 'M1'), avulso('v2', 'M1'), avulso('v3', 'M4'), avulso('v4', ''), avulso('v5', 'M9')],
  );
  const d = arrumar(cinco);
  assert.equal(d.nos.length, 5 * 2 + 109 + 5 + 1);
  semSobrepor(d);
  semSobrepor(arrumar(estado([], [avulso('v1', '')])));
  semSobrepor(arrumar(estado([{ ...missao(1, 3), agentes: [agente('a1'), agente('a2')] }], [avulso('v1', 'M1')])));
  assert.equal(arrumar(estado([])).largura, 0);
});

test('mapa: a ordem é a do estado e quem chega não move os outros', () => {
  const antes = missao(1, 9);
  const a = arrumar(estado([antes]));
  // situação muda e chega mais um
  const depois = {
    ...antes,
    agentes: [...antes.agentes.map((x, i) => (i === 5 ? { ...x, precisa: true } : x)), agente('novo')],
  };
  const b = arrumar(estado([depois]));
  assert.deepEqual(b.nos.slice(0, a.nos.length), a.nos);
  assert.equal(b.nos.at(-1)!.id, 'novo');
});

test('mapa: esconde encerrados, conta e mantém o selecionado e o orquestrador', () => {
  const m = missao(1, 10, 7);
  m.agentes[0] = agente('o1', { papel: 'orquestrador', situacao: 'encerrado' });
  m.agentes.push(agente('o0', { papel: 'orquestrador', anterior: true }));
  const e = estado([m], [avulso('v1', '', false)]);
  const g = t.gruposMapa(e, true, vivo, 'a1-2');
  assert.equal(g.escondidos, 7); // 6 ajudantes e o avulso parado
  assert.deepEqual(
    g.grupos[0].ajudantes.map(x => x.id),
    ['a1-2', 'a1-7', 'a1-8', 'a1-9'],
  );
  assert.equal(g.grupos[0].orquestrador!.id, 'o1');
  assert.equal(g.grupos.length, 1);
  assert.equal(t.gruposMapa(e, false, vivo).grupos.length, 2);
});

test('mapa: setas entre pai, filho e irmão', () => {
  const { nos } = arrumar(estado([missao(1, 6), missao(2, 0)]));
  const ir = (id: string, tecla: string) => t.vizinhoMapa(nos, id, `Arrow${tecla}`);
  assert.equal(ir('m:M1', 'Right'), 'm:M2');
  assert.equal(ir('m:M1', 'Down'), 'o1');
  assert.equal(ir('o1', 'Down'), 'a1-0');
  assert.equal(ir('a1-0', 'Right'), 'a1-1');
  assert.equal(ir('a1-0', 'Down'), 'a1-4');
  assert.equal(ir('a1-4', 'Up'), 'a1-0');
  assert.equal(ir('a1-1', 'Up'), 'o1');
  assert.equal(ir('o1', 'Up'), 'm:M1');
  assert.equal(ir('a1-0', 'Left'), null);
});

test('o traço cinza é só das linhas da árvore: o ícone do cartão fica com a cor da situação', () => {
  const css = readFileSync(join(__dirname, '../renderer/mapa.css'), 'utf8');
  assert.match(css, /\.mapa-mundo > svg \{/);
  assert.doesNotMatch(css, /\.mapa-mundo (svg|path)/); // sem o ">" pega também os ícones
});

/** A tela do Mapa de verdade, sem missão nenhuma, já com a câmera em 100%. */
function telaDoMapa() {
  const criados: El[] = [];
  let roda: (e: object) => void = () => {};
  const createElement = (tag: string) => {
    const el = new El(tag);
    el.addEventListener = (tipo: string, f: typeof roda) => void (tipo === 'wheel' && (roda = f));
    el.getBoundingClientRect = () => ({ left: 0, top: 0 });
    el.classList = { add: () => {}, remove: () => {} };
    criados.push(el);
    return el;
  };
  const sessionStorage = guardado(new Map([['compasso.mapa', JSON.stringify({ camera: { x: 0, y: 0, z: 1 } })]]));
  const fontes = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'mapa'].map(n =>
    readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'),
  );
  const Tela = runInThisContext(`(function (window, document, ResizeObserver) {${fontes.join('\n')}\nreturn Mapa; })`)(
    { sessionStorage },
    { createElement },
    class {
      observe() {}
    },
  ) as typeof Mapa;
  Tela.criar(createElement('div') as unknown as HTMLElement, {} as AcoesMapa);
  const porClasse = (classe: string) => criados.find(e => e.className.split(' ').includes(classe))!;
  const botao = (rotulo: string) => criados.find(e => e.getAttribute('aria-label') === rotulo)!;
  return {
    porcento: () => porClasse('mapa-porcento').textContent,
    clicar: (rotulo: string, vezes: number) => {
      for (let i = 0; i < vezes; i++) (botao(rotulo).onclick as () => void)();
    },
    rodar: (deltaY: number) => roda({ ctrlKey: true, deltaY, clientX: 0, clientY: 0, preventDefault: () => {} }),
  };
}

test('mapa: o zoom para em 10% e em 200%, nos botões e na roda', () => {
  const t = telaDoMapa();
  t.clicar('Aumentar o zoom', 20);
  assert.equal(t.porcento(), '200%');
  t.clicar('Diminuir o zoom', 40);
  assert.equal(t.porcento(), '10%');
  t.rodar(-5000);
  assert.equal(t.porcento(), '200%');
  t.rodar(5000);
  assert.equal(t.porcento(), '10%');
});
