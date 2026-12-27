// Mudar um terminal de lugar: onde cai o que se arrasta, a ordem escolhida e o que fica guardado dela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'grade', 'arrastar', 'arranjo', 'paineis']
  .map(ler)
  .join('\n');
const criar = (window: object, document: object) =>
  runInThisContext(`(function (window, document) {${fonte}
return { arranjarPaineis, reporArranjo, montarPaineis, gradePaineis, naOrdem, moverNaOrdem, semOrdem, ondeCai,
  criarArraste, lerOrdens, guardarOrdem, Paineis }; })`)(window, document) as {
    arranjarPaineis: typeof arranjarPaineis;
    reporArranjo: typeof reporArranjo;
    montarPaineis: typeof montarPaineis;
    gradePaineis: typeof gradePaineis;
    naOrdem: typeof naOrdem;
    moverNaOrdem: typeof moverNaOrdem;
    semOrdem: typeof semOrdem;
    ondeCai: typeof ondeCai;
    criarArraste: typeof criarArraste;
    lerOrdens: typeof lerOrdens;
    guardarOrdem: typeof guardarOrdem;
    Paineis: typeof Paineis;
  };
const t = criar({}, {});

// ---- onde cai

/** As caixas de n painéis em px, como a grade as põe na página. x0: o orquestrador fixado ocupa a esquerda. */
function caixas(n: number, colunas: number, x0 = 0) {
  const g = t.gradePaineis(n, colunas);
  const trilhas = Number(/\d+/.exec(g.colunas)![0]);
  const [passo, alto] = [1200 / trilhas, 300];
  return g.celulas.map(c => {
    const [de, span] = c.coluna.split(' / span ').map(Number);
    return { x: x0 + (de - 1) * passo, y: (Number(c.linha) - 1) * alto, width: span * passo - 1, height: alto - 1 };
  });
}

/** Solta em todos os pontos que importam de todos os painéis e confere que a linha está na borda do lugar em que cai. */
function conferirTudo(n: number, colunas: number, x0 = 0) {
  const cs = caixas(n, colunas, x0);
  for (let de = 0; de < n; de++) {
    const achados = new Set<number>();
    cs.forEach((c, em) => {
      for (const [fx, fy] of [
        [0.1, 0.1],
        [0.9, 0.9],
      ]) {
        const onde = `${n} em ${colunas}: do ${de} sobre o ${em} (${fx})`;
        const q = t.ondeCai(cs, de, c.x + c.width * fx, c.y + c.height * fy);
        if (em === de) {
          assert.equal(q, null, onde);
          continue;
        }
        assert.ok(q && q.para !== de, onde);
        achados.add(q.para);
        const l = cs[q.para];
        const centro = { x: q.linha.x + q.linha.largura / 2, y: q.linha.y + q.linha.altura / 2 };
        assert.ok(centro.x > l.x && centro.x < l.x + l.width, `${onde}: linha fora do lugar`);
        assert.ok(centro.y > l.y && centro.y < l.y + l.height, `${onde}: linha fora do lugar`);
        // quem anda para trás fica antes de quem estava ali; para a frente, depois
        const meio = colunas === 1 ? centro.y - (l.y + l.height / 2) : centro.x - (l.x + l.width / 2);
        assert.equal(meio > 0, q.para > de, onde);
      }
    });
    assert.equal(achados.size, n - 1, `${n} em ${colunas}: do ${de} chega a todos os lugares`);
  }
}

test('onde cai: 2, 4, 5, 8 e 11 painéis em 1 a 4 colunas, com a última fila incompleta e com o orquestrador fixado', () => {
  for (const n of [2, 4, 5, 8, 11])
    for (const colunas of [1, 2, 3, 4]) {
      conferirTudo(n, colunas);
      conferirTudo(n, colunas, 640); // fixado: os outros começam depois dele
    }
});

test('onde cai: começo e fim de cada fila, entre dois, na fila esticada e fora', () => {
  const cs = caixas(5, 3); // 3 em cima, 2 embaixo
  const em = (i: number, lado: 'e' | 'd', de: number) => {
    const c = cs[i];
    const q = t.ondeCai(cs, de, lado === 'e' ? c.x + 5 : c.x + c.width - 5, c.y + 100);
    return q && [q.para, q.linha.x, q.linha.y];
  };
  assert.deepEqual(em(0, 'e', 4), [0, 0, 0]); // começo da primeira fila
  assert.deepEqual(em(0, 'd', 4), [1, 400, 0]); // entre o 1º e o 2º
  assert.deepEqual(em(2, 'd', 0), [2, 1195, 0]); // fim da primeira fila
  assert.deepEqual(em(2, 'd', 4), [3, 0, 300]); // vindo de baixo, depois do 3º é o começo da segunda fila
  assert.deepEqual(em(4, 'd', 0), [4, 1195, 300]); // fim da fila esticada
  assert.deepEqual(em(1, 'e', 0), [1, 795, 0]); // a metade que encosta nele troca os dois
  const fixado = caixas(4, 2, 640);
  assert.equal(t.ondeCai(fixado, 0, 300, 100), null, 'sobre o orquestrador fixado');
  for (const [x, y] of [
    [-5, 100],
    [1300, 100],
    [100, 700],
  ])
    assert.equal(t.ondeCai(cs, 0, x, y), null);
});

// ---- a ordem

const vazio: Arranjo = { ids: [], mortos: [], orq: null, vista: [], ativo: null, foco: [] };
type Passo = [Parameters<typeof arranjarPaineis>[1], string | number];
const depois = (a: Arranjo, ...passos: Passo[]) => passos.reduce((r, [x, y]) => t.arranjarPaineis(r, x, y), a);
const com = (n: number, vagas = 6) =>
  depois(
    { ...vazio, vagas },
    ['adicionar', 'o'],
    ...Array.from({ length: n }, (_, i): Passo => ['adicionar', `a${i + 1}`]),
  );
const mover = (a: Arranjo, id: string, antesDe: string | null) =>
  depois(t.moverNaOrdem(a, id, antesDe), ['vagas', a.vagas!]);
const tela = (a: Arranjo) => t.naOrdem(a).join(' ');

test('ordem: qualquer um muda de lugar, inclusive o orquestrador; o novo entra no fim e quem sai libera o lugar', () => {
  const a = mover(mover(com(3), 'a3', 'o'), 'o', null);
  assert.equal(tela(a), 'a3 a1 a2 o');
  assert.equal(a.orq, 'o');
  const b = depois(a, ['adicionar', 'a4']);
  assert.equal(tela(b), 'a3 a1 a2 o a4');
  const c = depois(b, ['saiu', 'a1'], ['remover', 'a1']);
  assert.equal(tela(c), 'a3 a2 o a4');
  assert.equal(tela(depois(c, ['adicionar', 'a1'])), 'a3 a1 a2 o a4', 'reaberto volta ao lugar dele');
  assert.equal(depois(a, ['mostrar', 'a2'], ['proximo', 1]).ativo, 'o', 'Ctrl+Tab segue a tela');
  const padrao = t.semOrdem(b);
  assert.deepEqual([tela(padrao), padrao.ordem], ['o a1 a2 a3 a4', undefined]);
});

test('ordem: quem estava fora da tela continua tomando o lugar de quem sai', () => {
  const a = mover(com(4, 3), 'a3', 'o');
  assert.equal(tela(a), 'a3 o a1 a2');
  assert.equal(tela(depois(a, ['saiu', 'a3'])), 'a4 o a1 a2');
  const b = depois(a, ['mostrar', 'a1'], ['mostrar', 'a2'], ['mostrar', 'a4']);
  assert.equal(tela(b), 'a4 o a1 a2');
  // a janela encolhe e cresce de novo: cada um volta ao seu
  assert.equal(tela(depois(b, ['vagas', 1], ['vagas', 4])), 'a4 a3 o a1 a2');
});

test('ordem: o orquestrador substituto fica no lugar do anterior, e fixado fica na lateral', () => {
  const a = mover(com(2), 'o', null);
  const b = depois(a, ['adicionar', 'o2'], ['ajudante', 'o'], ['orquestrador', 'o2']);
  assert.deepEqual([b.orq, tela(b)], ['o2', 'a1 a2 o2 o']);
  // fixado, o orquestrador vai para a lateral e os outros seguem a ordem
  const area = { largura: 1728, altura: 990, letra: 13 };
  const movido = mover(mover(com(4), 'o', null), 'a4', 'a1');
  const m = t.montarPaineis(movido, area, true);
  assert.deepEqual([m.fixado, m.ids], [true, ['o', 'a4', 'a1', 'a2', 'a3']], 'fixado');
  assert.deepEqual(t.montarPaineis(movido, area).ids, ['a4', 'a1', 'a2', 'a3', 'o'], 'solto');
});

test('ordem: ao lado da conversa vale a mesma, e o que se troca lá volta na grade inteira', () => {
  const a = depois(mover(com(4), 'a4', 'o'), ['semOrq', ''], ['vagas', 2]);
  assert.equal(tela(a), 'a4 a1');
  const b = mover(a, 'a1', 'a4');
  assert.equal(tela(depois(b, ['comOrq', ''])), 'a1 a4 o a2 a3');
  // sem ordem antes: mexer com parte à vista não bagunça o resto
  const c = mover(depois(com(4), ['semOrq', ''], ['vagas', 2]), 'a2', 'a1');
  assert.equal(tela(depois(c, ['comOrq', ''])), 'o a2 a1 a3 a4');
});

test('ordem: a recarga repõe, e o guardado de antes desta versão, sem ordem, continua valendo', () => {
  const a = mover(com(3), 'a3', 'o');
  assert.equal(tela(t.reporArranjo(com(3), JSON.parse(JSON.stringify(a)))), 'a3 o a1 a2');
  assert.equal(tela(t.reporArranjo(com(3), com(3))), 'o a1 a2 a3');
});

test('ordem: não cresce para sempre, e quem está na missão nunca perde o lugar', () => {
  let a = mover(com(2), 'a2', 'o');
  for (let i = 0; i < 200; i++) a = depois(a, ['adicionar', `n${i}`], ['remover', `n${i}`]);
  assert.equal(a.ordem!.length, 40);
  assert.equal(tela(a), 'a2 o a1');
});

test('guardado: por missão e projeto, sem avulsos, só as mexidas por último; o estragado vira a ordem padrão', () => {
  for (const lixo of [null, '', '{', 'null', '7', '[]', '{"p|M1":7,"p|M2":["a",3],"p|M3":{"0":"a"}}'])
    assert.deepEqual(t.lerOrdens(lixo), {}, String(lixo));
  assert.deepEqual(t.lerOrdens('{"p|M1":["a1","a1","a2"],"p|M2":3}'), { 'p|M1': ['orq', 'a1', 'a2'] });
  // o que se grava
  let g = t.guardarOrdem({}, 'p|M1', ['v1', 'orq', 'a1']);
  assert.deepEqual(g, { 'p|M1': ['orq', 'a1'] });
  assert.deepEqual(t.guardarOrdem(g, 'p|M1'), {});
  assert.deepEqual(t.guardarOrdem({}, 'p|M0', ['orq', 'v2', 'v1']), {}, 'só avulsos: nada a lembrar');
  for (let i = 0; i < 80; i++) g = t.guardarOrdem(g, `q|M${i}`, ['a1', 'orq']);
  assert.equal(Object.keys(g).length, 50);
  assert.equal(Object.keys(g).at(-1), 'q|M79');
});

// ---- na tela, com um DOM de mentira: abrir, mudar pelo menu, fechar o app e abrir de novo

class Falso {
  filhos: Falso[] = [];
  hidden = false;
  textContent = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  ouvintes: Record<string, (e: object) => void> = {};
  classList = { add() {}, remove() {}, toggle() {} };
  clientWidth = 1728;
  clientHeight = 990;
  setAttribute() {}
  append() {}
  before() {}
  focus() {}
  remove() {}
  contains = () => false;
  addEventListener(tipo: string, f: (e: object) => void) {
    this.ouvintes[tipo] = f;
  }
  appendChild(f: Falso) {
    this.filhos.push(f);
    return f;
  }
}

function abrirApp(guardado: Map<string, string>, projeto: string, ids: string[]) {
  const localStorage = {
    getItem: (k: string) => guardado.get(k) ?? null,
    setItem: (k: string, v: string) => void guardado.set(k, v),
  };
  const { Paineis: P } = criar({ localStorage }, { createElement: () => new Falso() });
  let menu: ItemMenu[] = [];
  const raiz = new Falso();
  const p = P.criar(raiz as unknown as HTMLElement, () => {}, 'M1', undefined, undefined, {
    itens: (_id, janela) => {
      menu = janela;
      throw new Error('o menu de verdade não abre aqui');
    },
    voltar: () => {},
  });
  for (const id of ids) p.adicionar(id, id, 'M1');
  p.repor(projeto);
  const quadro = (id: string) => p.quadro(id) as unknown as Falso;
  const itens = (id: string) => {
    const botao = quadro(id).filhos[0].filhos[0].filhos[7];
    assert.throws(() => botao.ouvintes.click({ stopPropagation() {} }), /não abre aqui/);
    return menu.filter(i => typeof i === 'object' && 'texto' in i && /ordem|Mover/.test(i.texto)) as {
      texto: string;
      fazer(): void;
    }[];
  };
  const escolher = (id: string, texto: string) =>
    itens(id)
      .find(i => i.texto === texto)!
      .fazer();
  const lugar = (id: string) => [quadro(id).style.gridRow, parseInt(quadro(id).style.gridColumn)] as const;
  const ordem = () =>
    ids
      .filter(id => !quadro(id).hidden)
      .sort((a, b) => Number(lugar(a)[0]) - Number(lugar(b)[0]) || lugar(a)[1] - lugar(b)[1])
      .join(' ');
  return { p, ordem, escolher, textos: (id: string) => itens(id).map(i => i.texto) };
}

test('pelo menu: só o que dá, e a ordem volta ao abrir o app de novo, só no projeto dela', () => {
  const guardado = new Map<string, string>();
  const ids = ['o', 'a1', 'a2'];
  const app = abrirApp(guardado, 'C:\\um projeto', ids);
  assert.deepEqual(app.textos('o'), ['Mover para depois']);
  assert.deepEqual(app.textos('a1'), ['Mover para antes', 'Mover para depois']);
  assert.deepEqual(app.textos('a2'), ['Mover para antes']);
  app.escolher('a2', 'Mover para antes');
  app.escolher('o', 'Mover para depois');
  assert.equal(app.ordem(), 'a2 o a1');
  assert.deepEqual(app.textos('a1'), ['Mover para antes', 'Voltar à ordem padrão']);
  // ampliado não troca de lugar
  app.p.ampliar('a1');
  assert.deepEqual(app.textos('a1'), []);

  assert.equal(abrirApp(guardado, 'C:\\um projeto', ['a1', 'o', 'a2'].sort().reverse()).ordem(), 'a2 o a1');
  assert.equal(abrirApp(guardado, 'C:\\outro', ids).ordem(), 'o a1 a2');
  const deNovo = abrirApp(guardado, 'C:\\um projeto', ids);
  deNovo.escolher('o', 'Voltar à ordem padrão');
  assert.deepEqual([deNovo.ordem(), deNovo.textos('a1')], ['o a1 a2', ['Mover para antes', 'Mover para depois']]);
  assert.equal(abrirApp(guardado, 'C:\\um projeto', ids).ordem(), 'o a1 a2');
  // um terminal só não tem para onde ir
  assert.deepEqual(abrirApp(guardado, 'C:\\um projeto', ['o']).textos('o'), []);
});

// ---- o movimento

/** Três painéis lado a lado e o primeiro já sendo arrastado para cima do terceiro. */
function arrastando() {
  const ouvintes = new Map<string, { f: (e: object) => void; capture: boolean }>();
  const window = {
    addEventListener: (tipo: string, f: (e: object) => void, o: { capture?: boolean; signal?: AbortSignal } | true) => {
      const { capture, signal } = o === true ? { capture: true, signal: undefined } : o;
      ouvintes.set(tipo, { f, capture: !!capture });
      signal?.addEventListener('abort', () => ouvintes.delete(tipo));
    },
    removeEventListener: (tipo: string) => void ouvintes.delete(tipo),
  };
  const elemento = (x = 0) => {
    const classes = new Set<string>();
    return {
      hidden: false,
      style: {},
      classes,
      classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
      getBoundingClientRect: () => ({ x, y: 0, width: 99, height: 99 }),
      setPointerCapture: () => {},
      append: () => {},
    };
  };
  let linha!: ReturnType<typeof elemento>;
  const { criarArraste } = criar(window, { createElement: () => (linha = elemento()) });
  const moveis = [0, 100, 200].map((x, i) => ({ id: `a${i}`, el: elemento(x) }));
  const soltou: number[] = [];
  let acabou = 0;
  const raiz = elemento() as unknown as HTMLElement;
  const arraste = criarArraste(
    raiz,
    () => moveis as unknown as { id: string; el: HTMLElement }[],
    (_, para) => void soltou.push(para),
    () => void acabou++,
  );
  const el = moveis[0].el;
  const cabeca = el as unknown as HTMLElement;
  const descer = {
    button: 0,
    isPrimary: true,
    clientX: 10,
    clientY: 10,
    pointerId: 1,
    target: { closest: () => null },
  };
  arraste.segurar('a0', cabeca, cabeca, descer as unknown as PointerEvent);
  const enviar = (tipo: string, e: object = {}) => ouvintes.get(tipo)?.f(e);
  enviar('pointermove', { buttons: 1, clientX: 270, clientY: 50 });
  assert.deepEqual([el.classes.has('arrastando'), linha.hidden], [true, false]);
  return { arraste, moveis, el, linha, soltou, ouvintes, enviar, acabou: () => acabou };
}

test('arraste: soltar muda de lugar; o terminal que some e o Esc encerram sem mudar nada', () => {
  type Caso = [nome: string, agir: (a: ReturnType<typeof arrastando>) => void, soltou: number[]];
  const casos: Caso[] = [
    ['soltar muda de lugar', a => a.enviar('pointerup'), [2]],
    [
      'o terminal some no meio',
      a => {
        a.moveis.shift();
        a.arraste.medir();
      },
      [],
    ],
    [
      'Esc cancela e não chega ao terminal',
      a => {
        assert.equal(a.ouvintes.get('keydown')!.capture, true, 'Esc: antes do terminal');
        const parou: string[] = [];
        const tecla = {
          key: 'Escape',
          preventDefault: () => parou.push('padrão'),
          stopPropagation: () => parou.push('propagação'),
        };
        a.enviar('keydown', tecla);
        assert.deepEqual(parou, ['padrão', 'propagação'], 'Esc: o que ele barra');
      },
      [],
    ],
  ];
  for (const [nome, agir, soltou] of casos) {
    const a = arrastando();
    agir(a);
    assert.deepEqual([a.el.classes.has('arrastando'), a.linha.hidden, a.acabou()], [false, true, 1], nome);
    a.enviar('pointerup'); // soltar o botão depois não muda mais nada
    assert.deepEqual(a.soltou, soltou, nome);
  }
});
