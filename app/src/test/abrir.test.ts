import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from './carregar';

// abrir.js é script comum: avaliado dentro de uma função, sem ponte e com window de mentira.
const Abr = carregar(['abrir'], 'Abrir', ['window'])({}) as typeof Abrir;

type Ia = import('../comum/ipc').IaTela;
type Item = ReturnType<typeof Abr.itens>[number];
type Modelos = import('../comum/ia-claude').ModelosClaude;
type Entrada = Extract<Item, { texto: string }>;

const ia = (chave: Ia['chave'], instalada = true): Ia => ({ chave, nome: chave, instalada, versao: '', caminho: '' });
const TRES = [ia('claude'), ia('codex'), ia('antigravity')];

function montar(ias: Ia[] | undefined, modelos?: Parameters<typeof Abr.itens>[4]) {
  const feito: unknown[] = [];
  const itens = Abr.itens(
    ias,
    () => feito.push('nova'),
    e => feito.push(e),
    e => feito.push({ semMissao: e }),
    modelos,
  );
  return { itens, feito };
}
const textos = (l: Item[]) => l.map(i => (i === 'divisa' ? i : 'titulo' in i ? i.titulo : i.texto));
const achar = (l: Item[], texto: string) => l.find(i => textos([i])[0] === texto) as Entrada;
const filhos = (i: Entrada) => i.filhos as Item[];
const pedido = (tipo: string, modelo = '', effort = '') => ({ tipo, modelo, effort });

const FIM = ['Mais opções', 'divisa', 'Abrir', 'Terminal de comandos'];
const INICIO = ['Nova missão', 'divisa', 'Abrir um terminal'];

test('menu com 0, 1 e 3 IAs: só as instaladas', () => {
  assert.deepEqual(textos(montar([]).itens), [...INICIO, ...FIM]);
  assert.deepEqual(textos(montar([ia('claude', false), ia('codex')]).itens), [...INICIO, 'Codex', ...FIM]);
  assert.deepEqual(textos(montar(TRES).itens), [...INICIO, 'Claude', 'Codex', 'Antigravity', ...FIM]);
});

test('antes de a resposta chegar, o menu diz que procura as IAs', () => {
  assert.deepEqual(textos(montar(undefined).itens), [...INICIO, 'Procurando as IAs…', ...FIM]);
});

const LISTA: Modelos = {
  lista: [
    { id: 'fable', nome: 'Fable', efforts: ['low', 'high', 'novo'] },
    { id: 'claude-opus-4-6', nome: 'Opus 4.6', fixo: true },
    { id: 'sonnet', nome: 'Sonnet', fora: true },
  ],
  padrao: '',
  lida_em: '',
  versao: '',
};

test('o menu do Claude segue a lista do dono: ordem, quem saiu, esforços e o nome do padrão', () => {
  const modelos = filhos(achar(montar(TRES, { claude: LISTA }).itens, 'Claude'));
  assert.deepEqual(textos(modelos), ['Padrão', 'Fable', 'Opus 4.6']);
  assert.equal(achar(modelos, 'Padrão').nota, 'o do seu Claude');
  assert.deepEqual(textos(filhos(achar(modelos, 'Fable'))), ['Esforço', 'padrão', 'baixo', 'alto']);
  assert.equal(filhos(achar(modelos, 'Opus 4.6')).length, 7);
  const comPadrao = filhos(achar(montar(TRES, { claude: { ...LISTA, padrao: 'fable' } }).itens, 'Claude'));
  assert.equal(achar(comPadrao, 'Padrão').nota, 'Fable');
  assert.equal(filhos(achar(comPadrao, 'Padrão')).length, 4); // os esforços do padrão
});

test('IA desligada sai do menu e da última escolha; o modelo que saiu da lista volta ao padrão', () => {
  const desligado = [{ ...ia('claude'), desligada: true }, ia('codex')];
  assert.deepEqual(textos(montar(desligado).itens), [...INICIO, 'Codex', ...FIM]);
  assert.deepEqual(Abr.ultima(JSON.stringify(pedido('claude', 'opus')), desligado), pedido('codex'));
  const ultima = (modelo: string, effort: string) =>
    Abr.ultima(JSON.stringify(pedido('claude', modelo, effort)), TRES, { claude: LISTA });
  assert.deepEqual(ultima('sonnet', 'high'), pedido('claude', '', 'high'));
  assert.deepEqual(ultima('fable', 'max'), pedido('claude', 'fable'));
  assert.deepEqual(ultima('claude-opus-4-6', 'max'), pedido('claude', 'claude-opus-4-6', 'max'));
});

test('Codex e Antigravity: a lista de cada um, só com os esforços do modelo; lista vazia abre no padrão', () => {
  const codex: Modelos = {
    ...LISTA,
    lista: [
      { id: 'gpt-a', nome: 'GPT-A', efforts: ['low', 'ultra', 'persistent'] },
      { id: 'gpt-b', nome: 'GPT-B' },
      { id: 'gpt-c', nome: 'GPT-C', efforts: ['low'], fora: true },
    ],
  };
  const antigravity: Modelos = { ...LISTA, lista: [] };
  const { itens, feito } = montar(TRES, { claude: LISTA, codex, antigravity });
  const modelos = filhos(achar(itens, 'Codex'));
  assert.deepEqual(textos(modelos), ['Padrão', 'GPT-A', 'GPT-B']);
  assert.equal(achar(modelos, 'Padrão').nota, 'o do seu Codex');
  assert.deepEqual(textos(filhos(achar(modelos, 'GPT-A'))), ['Esforço', 'padrão', 'baixo', 'ultra', 'persistente']);
  // sem saber o modelo, um esforço errado impediria de abrir
  for (const semEsforco of ['Padrão', 'GPT-B']) assert.equal(achar(modelos, semEsforco).filhos, undefined, semEsforco);
  achar(filhos(achar(modelos, 'GPT-A')), 'ultra').fazer!();
  assert.equal(achar(itens, 'Antigravity').filhos, undefined);
  achar(itens, 'Antigravity').fazer!();
  assert.deepEqual(feito, [pedido('codex', 'gpt-a', 'ultra'), pedido('antigravity')]);
  // a escolha antiga com "nenhum", que o menu já ofereceu, volta ao padrão
  assert.deepEqual(
    Abr.ultima(JSON.stringify(pedido('antigravity', '', 'none')), TRES, { antigravity }),
    pedido('antigravity'),
  );
});

test('Arquivos, Terminal de comandos e Navegador ficam juntos, fora das IAs; sem o navegador, o item não há', () => {
  const com = (lugares: Parameters<typeof Abr.itens>[5]) => {
    const itens = Abr.itens(
      TRES,
      () => {},
      () => {},
      undefined,
      {},
      lugares,
    );
    return textos(itens.slice(textos(itens).lastIndexOf('divisa') + 1));
  };
  const [arquivos, navegador] = [{ texto: 'Arquivos' }, { texto: 'Navegador' }];
  assert.deepEqual(com({ arquivos, navegador }), ['Abrir', 'Arquivos', 'Terminal de comandos', 'Navegador']);
  assert.deepEqual(com({ arquivos }), ['Abrir', 'Arquivos', 'Terminal de comandos']);
});

test('cada IA do menu leva a marca dela', () => {
  const { itens } = montar(TRES);
  const icones = ['Claude', 'Codex', 'Antigravity', 'Terminal de comandos'].map(t => achar(itens, t).icone);
  assert.deepEqual(icones, ['claude', 'codex', 'antigravity', 'terminal']);
});

test('cada caminho do menu gera o pedido dele', () => {
  const { itens, feito } = montar(TRES);
  const modelos = filhos(achar(itens, 'Claude'));
  assert.deepEqual(textos(modelos), ['Padrão', 'Fable', 'Opus', 'Sonnet', 'Haiku']);
  const opus = achar(modelos, 'Opus');
  opus.fazer!(); // o nome do modelo abre na hora
  assert.deepEqual(textos(filhos(opus)), ['Esforço', 'padrão', 'baixo', 'médio', 'alto', 'muito alto', 'máximo']);
  achar(filhos(opus), 'muito alto').fazer!();
  achar(itens, 'Codex').fazer!();
  achar(itens, 'Antigravity').fazer!();
  achar(itens, 'Terminal de comandos').fazer!();
  achar(itens, 'Nova missão').fazer!();
  // "Mais opções" é um submenu com o que abre fora da missão à vista, com os mesmos modelos e esforços
  const fora = () => (achar(itens, 'Mais opções').filhos as () => Item[])();
  assert.deepEqual(textos(fora()), ['Sem missão', 'Claude', 'Codex', 'Antigravity', 'Terminal de comandos']);
  achar(filhos(achar(fora(), 'Claude')), 'Haiku').fazer!();
  achar(fora(), 'Terminal de comandos').fazer!();
  assert.deepEqual(feito, [
    pedido('claude', 'opus'),
    pedido('claude', 'opus', 'xhigh'),
    pedido('codex'),
    pedido('antigravity'),
    pedido('terminal'),
    'nova',
    { semMissao: pedido('claude', 'haiku') },
    { semMissao: pedido('terminal') },
  ]);
});

test('sem missão à vista não há "Mais opções"; o menu de uma missão abre nela, sem janela', () => {
  const sem = Abr.itens(
    TRES,
    () => {},
    () => {},
  );
  assert.ok(!textos(sem).includes('Mais opções'));
  const pedidos: unknown[] = [];
  Object.assign(globalThis, { ponte: {} }); // lado principal antigo: não há o que procurar
  const guardado: Record<string, string> = {};
  const janela = { localStorage: { setItem: (k: string, v: string) => (guardado[k] = v), getItem: () => null } };
  const Com = carregar(['abrir'], 'Abrir', ['window'])(janela) as typeof Abrir;
  const itens = Com.naMissao(p => pedidos.push(p), 'M2');
  assert.deepEqual(textos(itens), ['Abrir na missão M2', 'Terminal de comandos']);
  achar(itens, 'Terminal de comandos').fazer!();
  assert.deepEqual(pedidos, [{ ...pedido('terminal'), missao: 'M2' }]);
  assert.equal(textos(Com.naMissao(() => {}, ''))[0], 'Abrir um terminal');
});

test('o uso da conta só vai ao lado das IAs, no nível de cima', () => {
  const { itens } = montar(TRES);
  const comNota = (l: Item[]) => textos(l.filter(i => typeof i !== 'string' && 'nota' in i && !!i.nota));
  assert.deepEqual(comNota(itens), ['Claude', 'Codex', 'Antigravity']); // sem a config, o terminal fica sem nota
  assert.equal(typeof achar(itens, 'Claude').nota, 'function');
  assert.deepEqual(comNota(filhos(achar(itens, 'Claude'))), []);
});

test('o + da barra abre o mesmo menu da seta, preso a ele, e cada item faz o mesmo', () => {
  const abertos: { ancora: unknown; itens: Item[] }[] = [];
  const pedidos: unknown[] = [];
  let novas = 0;
  let seta: { onclick: () => void } | undefined; // o segundo botão que o abrir.js cria
  Object.assign(globalThis, {
    Pecas: {
      h: () => ({}),
      icone: () => 'icone',
      botao: (_: unknown, onclick: () => void) => (seta = { onclick }),
      menu: (ancora: unknown, itens: Item[]) => abertos.push({ ancora, itens }),
    },
    ponte: {},
    document: { addEventListener: () => {}, removeEventListener: () => {} },
  });
  const guardado: Record<string, string> = {};
  const janela = { localStorage: { setItem: (k: string, v: string) => (guardado[k] = v), getItem: () => null } };
  const Com = carregar(['abrir'], 'Abrir', ['window'])(janela) as typeof Abrir;
  const mais = { append: () => {}, onclick: null as null | (() => void) };
  Com.botaoNova(
    () => novas++,
    p => pedidos.push(p),
    () => 'M1',
    mais as unknown as HTMLElement,
  );
  mais.onclick!();
  seta!.onclick();
  assert.equal(abertos.length, 2);
  assert.deepEqual([abertos[0].ancora === mais, abertos[1].ancora === seta], [true, true]);
  assert.deepEqual(textos(abertos[0].itens), textos(abertos[1].itens));
  for (const { itens } of abertos) {
    achar(itens, 'Nova missão').fazer!();
    achar(itens, 'Terminal de comandos').fazer!();
  }
  assert.equal(novas, 2);
  const procura = (i: number) => textos(abertos[i].itens).includes('Procurando as IAs…');
  assert.equal(procura(0), false, 'lado principal antigo, que nunca responde');
  Object.assign(ponte, { lerIas: () => {} });
  mais.onclick!();
  assert.equal(procura(2), true);
  assert.deepEqual(pedidos[0], pedidos[1]);
  assert.deepEqual(pedidos[0], { ...pedido('terminal'), missao: 'M1' });
});

test('última escolha: a guardada volta; estragada ou impossível não quebra', () => {
  const ler = (v: unknown, ias: Ia[] | undefined = TRES) =>
    Abr.ultima(typeof v === 'string' ? v : JSON.stringify(v), ias);
  assert.deepEqual(ler(pedido('claude', 'sonnet', 'high')), pedido('claude', 'sonnet', 'high'));
  for (const ruim of ['', '{', 'null', '7', '"claude"', '[]', '{"tipo":"__proto__"}', '{"tipo":"constructor"}'])
    assert.deepEqual(ler(ruim), pedido('claude'), ruim);
  assert.deepEqual(Abr.ultima(null, TRES), pedido('claude'));
  assert.deepEqual(ler(pedido('codex', 'opus', 'high')), pedido('codex')); // fora do catálogo dele
  assert.deepEqual(ler({ tipo: 'claude', modelo: 3, effort: {} }), pedido('claude'));
  assert.deepEqual(ler(pedido('claude'), []), pedido('terminal')); // a IA guardada sumiu
  assert.deepEqual(ler(pedido('codex'), [ia('antigravity')]), pedido('antigravity'));
  assert.deepEqual(Abr.ultima(JSON.stringify(pedido('codex')), undefined), pedido('codex')); // lista não chegou
});

test('a nota do terminal é o programa escolhido nas Configurações, e muda junto; servidor antigo, sem nota', () => {
  let mudou: (c: object | null) => void = () => {};
  const ponte = { aoConfig: (f: typeof mudou) => (mudou = f) };
  const Com = carregar(['abrir'], 'Abrir', ['window', 'ponte'])({}, ponte) as typeof Abrir;
  const nada = () => {};
  const nota = () => achar(Com.itens(TRES, nada, nada, nada), 'Terminal de comandos').nota;
  const com = (terminal_comum?: string, terminal_instalados?: string[]) => {
    mudou({ terminal_comum, terminal_instalados });
    return nota();
  };
  const todos = ['novo', 'windows', 'gitbash', 'cmd'];
  assert.equal(nota(), undefined);
  assert.equal(com('novo', todos), 'PowerShell');
  assert.equal(com('windows', todos), 'Windows PowerShell');
  assert.equal(com('gitbash', todos), 'Git Bash');
  assert.equal(com('cmd'), 'Prompt de comando'); // lado principal antigo: não diz os instalados
  assert.equal(com('gitbash', ['novo', 'cmd']), 'PowerShell'); // o escolhido sumiu
  assert.equal(com(undefined, todos), undefined);
});
