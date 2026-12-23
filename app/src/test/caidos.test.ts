// "Interrompido" e a faixa dos que fecharam: os casos que os separam (app fechado no meio, erro próprio, fechado de
// propósito, já entregou, servidor antigo) e o "Reabrir" de todos, um por vez, com um DOM de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { AgenteTela, EstadoTela } from '../comum/ipc';
import { validar } from '../comum/ipc';
import { Arvore, estadoTela } from '../main/estado';
import { ErroHttp } from '../main/pedido';
import { reabrirNaVez } from '../main/reabrir';

type Ag = Arvore['missoes'][number]['agentes'][number];

const ajudante = (extra: Partial<Ag> = {}): Ag => ({
  id: 2,
  codigo: 'A1',
  papel: 'ajudante',
  pai: 1,
  task: 't',
  estado: 'encerrado',
  fim_em: 'f1',
  ...extra,
});
const orq = (extra: Partial<Ag> = {}): Ag => ({
  id: 1,
  codigo: 'O1',
  papel: 'orquestrador',
  estado: 'encerrado',
  fim_em: 'f0',
  ...extra,
});
const converter = (agentes: Ag[], task = 'sem_entrega') =>
  estadoTela(
    {
      ws: 'ab',
      nome: 'p',
      caminho: 'c',
      missoes: [{ codigo: 'M1', nome: 'm', agentes, tasks: [{ codigo: 't', estado: task }] }],
    },
    1,
  ).missoes[0].agentes;

test('interrompido é só quem parou sem entregar porque o app ou o computador fechou', () => {
  const de = (extra: Partial<Ag>, task?: string) => {
    const [a] = converter([ajudante(extra)], task);
    return [a.situacao, a.caiu];
  };
  assert.deepEqual(de({ motivo: 'app' }), ['interrompido', 'f1'], 'o app fechou no meio');
  assert.deepEqual(de({ motivo: 'sumiu' }), ['interrompido', 'f1'], 'o computador ou o servidor parou');
  assert.deepEqual(de({ motivo: 'saiu' }), ['falhou', undefined], 'saiu sozinho');
  assert.deepEqual(de({ estado: 'falhou', motivo: 'nao_abriu' }), ['falhou', undefined]);
  assert.deepEqual(de({ motivo: 'c-close', fechamento_pedido: true }), ['encerrado', undefined], 'de propósito');
  assert.deepEqual(de({ motivo: 'app', fechamento_pedido: true }), ['encerrado', undefined], 'tirado depois');
  assert.deepEqual(de({ motivo: 'saiu', fechamento_pedido: true }), ['falhou', undefined], 'o erro segue erro');
  assert.deepEqual(de({ motivo: 'app' }, 'done'), ['entregou', undefined]);
  assert.deepEqual(de({ motivo: 'app' }, 'blocked'), ['travou', undefined]);
  assert.deepEqual(de({ motivo: 'app' }, 'failed'), ['falhou', undefined]);
  assert.deepEqual(de({}), ['falhou', undefined], 'servidor antigo, sem o motivo: na dúvida, não diz interrompido');
  const [velho] = converter(
    [ajudante({ motivo: 'app' }), ajudante({ id: 3, codigo: 'A2', estado: 'vivo' })],
    'delegada',
  );
  assert.deepEqual([velho.situacao, velho.caiu], ['encerrado', undefined], 'outro assumiu a task');
});

test('o orquestrador que o app fechou volta pela faixa, sem virar interrompido', () => {
  const de = (extra: Partial<Ag>) => {
    const [a] = converter([orq(extra)]);
    return [a.situacao, a.caiu];
  };
  assert.deepEqual(de({ motivo: 'app' }), ['encerrado', 'f0']);
  assert.deepEqual(de({ motivo: 'saiu' }), ['encerrado', undefined]);
  assert.deepEqual(de({ motivo: 'app', anterior: true }), ['encerrado', undefined]);
  assert.deepEqual(de({ estado: 'vivo' }), ['trabalhando', undefined]);
});

// ---------- a tela ----------

class No {
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  filhos: (No | string)[] = [];
  irmaos: No[] = [];
  className = '';
  innerHTML = '';
  hidden = false;
  onclick?: () => void;
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
    if (k.startsWith('data-')) this.dataset[k.slice(5)] = v;
  }
  toggleAttribute(k: string) {
    this.attrs[k] = '';
  }
  append(...n: (No | string)[]) {
    this.filhos.push(...n);
  }
  replaceChildren(...n: (No | string)[]) {
    this.filhos = n;
  }
  after(...n: No[]) {
    this.irmaos.push(...n);
  }
  contains(o: unknown): boolean {
    return o === this || this.filhos.some(f => f instanceof No && f.contains(o));
  }
  querySelectorAll() {
    return [];
  }
  get textContent(): string {
    return this.filhos.map(f => (f instanceof No ? f.textContent : f)).join('');
  }
  set textContent(t: string) {
    this.filhos = [t];
  }
  botao(texto: string): No | undefined {
    if (this.onclick && this.textContent === texto) return this;
    return this.filhos.flatMap(f => (f instanceof No ? (f.botao(texto) ?? []) : []))[0];
  }
}

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = ['agentes', 'marcas', 'pecas', 'lateral', 'fechar', 'caidos'].map(ler).join('\n');
const guardado = new Map<string, string>();
const t = runInThisContext(
  `(function (window, document) {${fonte}
return { visual, dicaAgente, resumoMissao, estaEncerrado, fechaSemPerguntar, decidirClique, Caidos }; })`,
)(
  {
    localStorage: {
      getItem: (k: string) => guardado.get(k) ?? null,
      setItem: (k: string, v: string) => void guardado.set(k, v),
    },
  },
  { createElement: () => new No(), activeElement: null },
) as {
  visual: typeof visual;
  dicaAgente: typeof dicaAgente;
  resumoMissao: typeof resumoMissao;
  estaEncerrado: typeof estaEncerrado;
  fechaSemPerguntar: typeof fechaSemPerguntar;
  decidirClique: typeof decidirClique;
  Caidos: typeof Caidos;
};

test('interrompido tem palavra e dica próprias, fica na lateral, reabre no clique e pergunta antes de fechar', () => {
  const [a] = converter([ajudante({ motivo: 'app' })]);
  assert.equal(t.visual(a), 'interrompido');
  assert.match(t.dicaAgente(a), /Parou no meio quando o compasso fechou\. Ainda não entregou\./);
  assert.equal(t.estaEncerrado(a, false), false);
  assert.equal(t.decidirClique(a, null), 'reabrir');
  assert.equal(t.decidirClique(a, 'saiu'), 'reabrir');
  assert.equal(t.fechaSemPerguntar(a, false), false);
  const r = t.resumoMissao({ codigo: 'M1', nome: 'm', agentes: [a] } as MissaoTela, () => false);
  assert.deepEqual([r.situacao, r.selo, r.frase], ['1 interrompido', '', '1 agente aberto, 1 interrompido']);
});

function cena() {
  guardado.clear();
  const raiz = new No();
  const pedidos: string[] = [];
  let responder: (id: string, motivo: string) => void = () => {};
  let estado: EstadoTela;
  const faixa = t.Caidos.criar(raiz as unknown as HTMLElement, {
    ponte: {
      reabrir: (id, naVez) => void pedidos.push(`${id}${naVez ? ' na vez' : ''}`),
      abrirMissao: m => void pedidos.push(`missao ${m}`),
      aoReabertura: f => void (responder = f),
    },
    estado: () => estado,
    um: (m, id) => void pedidos.push(`um ${m} ${id}`),
    largarFoco: () => {},
  });
  const mostrar = (agentes: AgenteTela[]) => {
    estado = {
      projeto: 'p',
      caminho: 'c',
      missoes: [{ codigo: 'M1', nome: 'm', atual: true, aberta: false, agentes, frentes: [], perguntas: [] }],
    };
    faixa.desenhar('M1');
  };
  const clicar = (texto: string) => {
    const b = raiz.botao(texto);
    assert.ok(b, `não há o botão "${texto}" em: ${raiz.textContent}`);
    b.onclick!();
  };
  return { raiz, pedidos, mostrar, clicar, responder: (id: string, m: string) => responder(id, m) };
}

const caidos = (extra: Partial<Ag>[] = [{}, {}]) =>
  converter([
    orq({ motivo: 'app' }),
    ...extra.map((x, i) => ajudante({ id: 2 + i, codigo: `A${1 + i}`, motivo: 'app', ...x })),
  ]);
// cada um com a sua task, para os dois serem o último dela
const equipe = () => {
  const agentes = converter([orq({ motivo: 'app' }), ajudante({ motivo: 'app' })]);
  const [, outro] = converter([orq(), ajudante({ id: 3, codigo: 'A2', motivo: 'app' })]);
  return [...agentes, outro];
};
const de = (lista: AgenteTela[], id: string, extra: Partial<AgenteTela>) =>
  lista.map(a => (a.id === id ? { ...a, caiu: undefined, ...extra } : a));

test('a faixa só aparece com quem fechou sem querer, e nada reabre sozinho', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const c = cena();
  c.mostrar(converter([orq({ estado: 'vivo' }), ajudante({ motivo: 'saiu' })]));
  assert.equal(c.raiz.hidden, true);
  c.mostrar(caidos([{}]));
  assert.equal(c.raiz.hidden, false);
  assert.match(c.raiz.textContent, /^2 terminais desta missão fecharam/);
  assert.equal(t.Caidos.frase(1), '1 terminal desta missão fechou');
  assert.deepEqual(c.pedidos, []);
  c.clicar('Ver lista');
  assert.match(c.raiz.textContent, /O1orquestradorReabrirA1/);
  c.clicar('Reabrir'); // o primeiro botão com este texto é o de todos
  assert.deepEqual(c.pedidos, ['missao M1']);
});

test('Reabrir traz um por vez, o orquestrador primeiro, e quem não voltou fica com o motivo', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const c = cena();
  let lista = equipe();
  c.mostrar(lista);
  c.clicar('Reabrir');
  assert.deepEqual(c.pedidos, ['missao M1']);
  c.mostrar((lista = de(lista, 'ab-1', { situacao: 'abrindo' })));
  assert.equal(c.pedidos.length, 1, 'espera o orquestrador subir');
  c.mostrar((lista = de(lista, 'ab-1', { situacao: 'trabalhando' })));
  assert.deepEqual(c.pedidos.slice(1), ['ab-2 na vez']);
  c.mostrar(lista);
  assert.equal(c.pedidos.length, 2, 'sem resposta, não manda o próximo');
  assert.ok(c.raiz.botao('Reabrindo…'));
  c.responder('ab-2', '');
  assert.equal(c.pedidos.length, 2, 'aceito, mas a árvore ainda não mostra');
  c.mostrar(de(lista, 'ab-2', { situacao: 'trabalhando' }));
  assert.deepEqual(c.pedidos.slice(2), ['ab-3 na vez']);
  c.responder('ab-3', 'não abriu para respeitar a fila: memória');
  c.clicar('Ver lista');
  assert.match(c.raiz.textContent, /^1 terminal desta missão fechou.*A2.*respeitar a fila: memória/);
});

test('quem não responde no prazo fica com o motivo, e a vez passa', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const c = cena();
  c.mostrar(equipe());
  c.clicar('Reabrir');
  mock.timers.tick(30000);
  assert.deepEqual(c.pedidos, ['missao M1', 'ab-2 na vez']);
  c.clicar('Ver lista');
  assert.match(c.raiz.textContent, /Não respondeu a tempo/);
});

test('dispensar vale para aqueles; o que fechar depois traz a faixa de volta', () => {
  const c = cena();
  c.mostrar(caidos([{}]));
  c.clicar('Dispensar');
  assert.equal(c.raiz.hidden, true);
  c.mostrar(caidos([{}]));
  assert.equal(c.raiz.hidden, true);
  c.mostrar(caidos([{ fim_em: 'f2' }]));
  assert.match(c.raiz.textContent, /^1 terminal desta missão fechou/);
});

// ---------- o pedido ----------

test('reabrir na vez: pede a fila ao servidor e devolve o motivo da recusa', async () => {
  const pedidos: unknown[] = [];
  let erro: Error | undefined = undefined;
  const servidor = {
    alvo: () => ({ ws: 'ab', agente: 2 }),
    pedir: async <T>(rota: string, corpo?: object) => {
      pedidos.push([rota, corpo]);
      if (erro) throw erro;
      return {} as T;
    },
  };
  assert.equal(await reabrirNaVez(servidor, 'ab-2'), '');
  assert.deepEqual(pedidos, [['/api/ajudante/reabrir', { ws: 'ab', agente: 2, na_vez: true }]]);
  erro = new ErroHttp(409, 'não abriu para respeitar a fila: memória');
  assert.equal(await reabrirNaVez(servidor, 'ab-2'), 'não abriu para respeitar a fila: memória');
  assert.deepEqual(validar('agente-reabrir', ['ab-2', true]), ['ab-2', true]);
  assert.deepEqual(validar('agente-reabrir', ['ab-2', undefined]), ['ab-2']);
  assert.throws(() => validar('agente-reabrir', ['ab-2', 'sim']), /naVez/);
});
