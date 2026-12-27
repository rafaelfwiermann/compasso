// O navegador dos agentes sem Electron: os pedidos que chegam do servidor, o que se lê e se faz numa página de mentira, as
// senhas que não saem e a faixa do painel. O Chromium de verdade não roda aqui.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { runInThisContext } from 'node:vm';
import type { EstadoNavegadorAgentes, PedidoNavegadorAgentes } from '../comum/navegador-agentes';
import { validar } from '../comum/ipc';
import { agir, lerTecla, type Mesa, type Passo } from '../main/navegador-agir';
import { doApp } from '../main/navegador-assumido';
import { caber, type Cdp, comCorte, escrever, MAX_ESCRITO, olhar, type Pagina } from '../main/navegador-ler';
import { Freio, NO_CONTROLE, PedidosNavegador, Recusa, type RespostaAgente } from '../main/navegador-pedidos';
import { enderecoDoAgente, portasDoCompasso } from '../main/navegador-regras';
import { Ritmo, TETO_DO_DONO } from '../main/navegador-ritmo';
import { type Instantaneo, Segredos } from '../main/navegador-segredos';
import { documento, El } from './dom-falso';

const assentar = async () => {
  for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r));
};

// ---------- os pedidos ----------

function comPedidos(t: TestContext) {
  const log: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => void log.push(a.join(' ')));
  const freio = new Freio();
  const respostas: Record<string, unknown>[] = [];
  const andando: {
    agente: number;
    acao: string;
    sinal: AbortSignal;
    ok(r: RespostaAgente): void;
    nao(e: Error): void;
  }[] = [];
  const p = new PedidosNavegador({
    freio,
    fazer: ({ agente }, acao, _args, sinal) =>
      new Promise((ok, nao) => {
        sinal.addEventListener('abort', () => nao(sinal.reason as Error));
        andando.push({ agente, acao, sinal, ok, nao });
      }),
  });
  p.ligar(async r => void respostas.push(r as Record<string, unknown>));
  let n = 0;
  const chega = (agente: number, acao = 'ler', args: unknown = {}) => {
    p.evento({ tipo: 'navegador', agente, pedido: { n: ++n, acao, codigo: `A${agente}`, missao: 1, args } });
    return n;
  };
  return { p, freio, respostas, andando, chega, log };
}

test('um pedido por vez em cada agente; agentes diferentes andam juntos', async t => {
  const m = comPedidos(t);
  assert.equal(m.p.evento({ tipo: 'vivo', agente: 3 }), false, 'não é daqui');
  const [a, b, c] = [m.chega(3, 'abrir'), m.chega(3), m.chega(5)];
  await assentar();
  assert.deepEqual(
    m.andando.map(x => [x.agente, x.acao]),
    [
      [3, 'abrir'],
      [5, 'ler'],
    ],
  );
  m.andando[1].ok({ texto: 'cinco' });
  m.andando[0].ok({ texto: 'três' });
  await assentar();
  m.andando[2].ok({ pagina: 'depois' });
  await assentar();
  assert.deepEqual(m.respostas, [
    { n: c, texto: 'cinco' },
    { n: a, texto: 'três' },
    { n: b, pagina: 'depois' },
  ]);
});

test('"Parar agentes" corta o que anda e o que espera, recusa novos, e "Liberar" volta', async t => {
  const m = comPedidos(t);
  [m.chega(3), m.chega(3), m.chega(5)].forEach(Boolean);
  await assentar();
  m.freio.mudar(true);
  m.chega(5);
  await assentar();
  assert.equal(m.respostas.length, 4);
  for (const r of m.respostas) assert.match(String(r.erro), /O dono parou os agentes/);
  assert.equal(m.andando.length, 2, 'o que esperava a vez nem começou');
  m.freio.mudar(false);
  m.chega(5);
  await assentar();
  m.andando[2].ok({ texto: 'voltou' });
  await assentar();
  assert.equal(m.respostas[4].texto, 'voltou');
  m.p.parar();
  m.freio.mudar(true); // o projeto fechou: o freio não o acha mais
});

test('cancelado, religado ou com o agente acabado, ninguém recebe resposta, e o seguinte anda', async t => {
  const m = comPedidos(t);
  const n = m.chega(3);
  await assentar();
  m.p.evento({ tipo: 'navegador', agente: 3, pedido: { n, acao: 'cancelar' } });
  m.chega(3);
  await assentar();
  m.p.acabou(3);
  m.chega(5);
  await assentar();
  m.p.religou();
  await assentar();
  assert.deepEqual([m.respostas, m.andando.length, m.andando.every(x => x.sinal.aborted)], [[], 3, true]);
});

test('o erro diz o que fazer; o que a página ou o agente escreveu não vai para o log', async t => {
  const m = comPedidos(t);
  m.chega(3, 'agir', { passos: [{ faz: 'digitar', texto: 'SEGREDO' }] });
  await assentar();
  m.andando[0].nao(new TypeError('falhou com SEGREDO'));
  m.chega(3, 'voar');
  m.chega(5);
  await assentar();
  m.andando[1].nao(new Recusa('Não há página aberta.'));
  await assentar();
  assert.match(String(m.respostas[0].erro), /Leia a página antes de repetir/);
  assert.match(String(m.respostas[1].erro), /fechar e abrir o compasso/);
  assert.equal(m.respostas[2].erro, 'Não há página aberta.');
  assert.deepEqual(m.log, ['[navegador] agentes, agir: TypeError']);
  // pedido torto não derruba nada
  for (const e of [null, {}, { tipo: 'navegador' }, { tipo: 'navegador', agente: 1, pedido: { n: 'x' } }])
    m.p.evento(e);
});

test('o dono assume: o que o agente fazia e esperava é cortado com o motivo, e o outro segue', async t => {
  const m = comPedidos(t);
  [m.chega(3), m.chega(3), m.chega(5)].forEach(Boolean);
  await assentar();
  m.p.cortar(NO_CONTROLE, 3);
  await assentar();
  assert.deepEqual(
    m.respostas.map(r => r.erro),
    [NO_CONTROLE, NO_CONTROLE],
  );
  assert.deepEqual(
    m.andando.map(x => [x.agente, x.sinal.aborted]),
    [
      [3, true],
      [5, false],
    ],
  );
  assert.match(NO_CONTROLE, /Não insista: espere/);
});

test('cortado no meio de um clique, o clique não sai: nada vai à página depois do corte', async () => {
  const m = mesa();
  const corte = new AbortController();
  // o corte chega enquanto se confere o que está no ponto, um comando cujo erro o clique engole
  const manda = m.pronta.cdp;
  m.pronta.cdp = comCorte(
    (async (metodo: string, a?: object) => {
      if (metodo !== 'DOM.getNodeForLocation') return manda(metodo, a);
      corte.abort(new Recusa(NO_CONTROLE));
      throw corte.signal.reason as Error;
    }) as Cdp,
    corte.signal,
  );
  const r = await agir(m.pronta, [{ faz: 'clicar', ref: 'e1' }], nunca);
  assert.equal(r.texto, `Parei no passo 1: ${NO_CONTROLE}.`);
  assert.ok(!m.comandos.some(c => c[0].startsWith('Input.')), 'o mouse do agente não chegou à página');
});

// ---------- aonde vai ----------

test('o endereço que o agente escreve vira URL, e a recusa não repete o que ele escreveu', () => {
  const ips = ['192.168.0.10', 'fe80::1'];
  const portas = portasDoCompasso(52000);
  for (const [digitado, vira] of [
    ['localhost:4200/tela?x=1', 'http://localhost:4200/tela?x=1'],
    ['https://localhost:4200', 'https://localhost:4200/'],
    ['app.localhost:3000', 'http://app.localhost:3000/'],
    ['192.168.0.10:8080', 'http://192.168.0.10:8080/'],
    ['http://[::1]:8080/', 'http://[::1]:8080/'],
    ['exemplo.com.br', 'https://exemplo.com.br/'],
    ['http://exemplo.com.br/a', 'http://exemplo.com.br/a'],
  ])
    assert.deepEqual(enderecoDoAgente(digitado, ips, portas), { url: vira });
  for (const [digitado, motivo] of [
    ['localhost:7778/SEGREDO', /do próprio compasso/],
    ['http://exemplo.com:7777/SEGREDO', /do próprio compasso/],
    ['127.0.0.1:52002', /do próprio compasso/],
    ['file:///C:/SEGREDO', /não é um endereço/],
    ['javascript:SEGREDO', /não é um endereço/],
    ['https://exemplo.com.br@hostil.com/SEGREDO', /não é um endereço/],
  ] as const) {
    const r = enderecoDoAgente(digitado, ips, portas);
    assert.ok('recusa' in r && motivo.test(r.recusa) && !r.recusa.includes('SEGREDO'), digitado);
  }
});

// ---------- as senhas ----------

/** Um instantâneo do Chromium com estes nós. */
function foto(
  ...nos: { no: number; tag?: string; texto?: string; valor?: string; atributos?: Record<string, string> }[]
) {
  const strings: string[] = [''];
  const s = (x: string) => (strings.includes(x) || strings.push(x), strings.indexOf(x));
  const valores = nos.flatMap((x, i) => (x.valor === undefined ? [] : [[i, s(x.valor)]]));
  const nodes = {
    parentIndex: nos.map(() => -1),
    backendNodeId: nos.map(x => x.no),
    nodeName: nos.map(x => s(x.tag ?? 'INPUT')),
    nodeValue: nos.map(x => s(x.texto ?? '')),
    attributes: nos.map(x => Object.entries(x.atributos ?? {}).flatMap(([k, v]) => [s(k), s(v)])),
    inputValue: { index: valores.map(v => v[0]), value: valores.map(v => v[1]) },
  };
  return { strings, documents: [{ frameId: 0, nodes }] } as Instantaneo;
}

test('a senha não sai: nem mostrada, nem repetida na página, nem no endereço', () => {
  const s = new Segredos();
  s.observar(foto({ no: 7, valor: 'mi nha"1', atributos: { TYPE: 'Password' } }));
  const mostrada = foto(
    { no: 7, valor: 'mi nha"1', atributos: { type: 'text' } },
    { no: 8, valor: 'Maria', atributos: { type: 'text' } },
    { no: 9, tag: '#text', texto: 'a senha é mi nha"1.' },
  );
  s.observar(mostrada);
  assert.deepEqual([s.eCampo(7), s.eCampo(8), s.aCobrir(mostrada)], [true, false, [7, 9]]);
  assert.equal(
    s.limpar('é mi nha"1, ?s=mi%20nha%221&t=mi+nha%221 {"s":"mi nha\\"1"}'),
    'é •••, ?s=•••&t=••• {"s":"•••"}',
  );
  // trocada pelo agente, valem as duas; página nova recomeça os números, e não esquece
  s.guardar('outra-senha');
  s.paginaNova();
  assert.deepEqual([s.eCampo(7), s.limpar('mi nha"1 outra-senha Maria')], [false, '••• ••• Maria']);
  // o corte vem depois da limpeza: nem um pedaço da senha fica na borda
  assert.equal(s.curto(`${'x'.repeat(8)}outra-senha`, 11), 'xxxxxxxx•••');
  assert.equal(s.curto('y'.repeat(20), 10), `${'y'.repeat(10)}…`);
  // curta demais para procurar no texto: só o campo é coberto
  const curta = new Segredos();
  const c = foto({ no: 1, valor: 'ab', atributos: { type: 'password' } }, { no: 2, tag: '#text', texto: 'cabo' });
  curta.observar(c);
  assert.deepEqual([curta.limpar('cabo'), curta.aCobrir(c)], ['cabo', [1]]);
});

test('a senha que o dono digita sai coberta, também a apagada, e o meio da digitação não cobre a página', () => {
  const s = new Segredos();
  const digita = (campo: string, ...valores: string[]) => valores.forEach(v => s.digitando(campo, v));
  digita('a', '', 's', 'se', 'sen', 'senh', 'senha', 'senha-um');
  assert.equal(s.limpar('senha: senha-um'), 'senha: •••', 'o que está no campo, e não os começos dele');
  // apaga e digita outra: a primeira pode ter sido enviada; as do meio do apagar, não
  digita('a', 'senha-um', 'senha-u', 'senha-', 'senha', '', 'o', 'outra-2');
  digita('b', '9876');
  assert.equal(s.limpar('senha-um senha-u outra-2 9876 senha'), '••• senha-u ••• ••• senha');
  // trocada de uma vez (selecionar tudo e colar)
  digita('b', 'colada-3');
  assert.equal(s.limpar('9876 colada-3'), '••• •••');
  s.paginaNova();
  assert.equal(s.limpar('?s=colada-3'), '?s=•••');
  // entregue e depois continuada, sem apagar
  s.digitando('c', 'chave-1', true);
  digita('c', 'chave-1x', 'chave-1xy');
  assert.equal(s.limpar('chave-1 chave-1xy'), '••• •••');
});

test('na aba assumida, Esc, F6 e os atalhos do app são do app; o resto é da página', () => {
  const t = (key: string, code: string, mod = '') =>
    doApp({
      ...{ key, code },
      ...{ control: mod.includes('c'), shift: mod.includes('s'), alt: mod.includes('a'), meta: mod.includes('m') },
    });
  assert.deepEqual([t('Escape', 'Escape'), t('F6', 'F6'), t('B', 'KeyB', 'cs')], ['painel', 'painel', 'missao']);
  for (const [key, code] of [
    ['T', 'KeyT'],
    ['N', 'KeyN'],
    ['F', 'KeyF'],
    ['Enter', 'Enter'],
  ])
    assert.equal(t(key, code, 'cs'), 'repetir', key);
  for (const [key, code, mod] of [
    ['a', 'KeyA', ''],
    ['Enter', 'Enter', ''],
    ['Tab', 'Tab', 's'],
    ['c', 'KeyC', 'c'],
    ['v', 'KeyV', 'c'],
    ['F5', 'F5', ''],
    ['Escape', 'Escape', 's'],
    ['F6', 'F6', 'a'],
    ['@', 'KeyQ', 'ca'], // AltGr
  ])
    assert.equal(t(key, code, mod), null, `${mod} ${key}`);
});

// ---------- a leitura ----------

type No = {
  papel: string;
  nome?: string;
  valor?: string;
  no?: number;
  p?: Record<string, unknown>;
  f?: No[];
  fora?: boolean;
};
function arvore(raiz: No) {
  const nos = new Map();
  const por = (n: No): string => {
    const nodeId = String(nos.size + 1);
    const ax = {
      nodeId,
      ignored: n.fora,
      role: { value: n.papel },
      name: { value: n.nome },
      value: { value: n.valor },
    };
    const properties = Object.entries(n.p ?? {}).map(([name, value]) => ({ name, value: { value } }));
    const no = { ...ax, properties, backendDOMNodeId: n.no, childIds: [] as string[] };
    nos.set(nodeId, no);
    no.childIds = (n.f ?? []).map(por);
    return nodeId;
  };
  return { raiz: nos.get(por(raiz)), nos };
}
const txt = (nome: string): No => ({ papel: 'StaticText', nome });

test('a página vira texto curto, com código no que se usa', () => {
  const s = new Segredos();
  s.observar(foto({ no: 3, valor: 'segredo-dela', atributos: { type: 'password' } }));
  const p: Pagina = {
    principal: arvore({
      papel: 'RootWebArea',
      f: [
        { papel: 'heading', nome: 'Cadastro', p: { level: 2 } },
        {
          papel: 'paragraph',
          f: [txt('Olá,'), { papel: 'generic', fora: true, f: [txt('  você ')] }, txt('segredo-dela')],
        },
        {
          papel: 'LabelText',
          f: [txt('Nome'), { papel: 'textbox', nome: 'Nome', valor: 'Ana', no: 2, p: { invalid: 'true' } }],
        },
        { papel: 'LabelText', f: [txt('Senha'), { papel: 'textbox', nome: 'Senha', valor: 'segredo-dela', no: 3 }] },
        { papel: 'checkbox', nome: 'Ativo', no: 4, p: { checked: 'true', disabled: true } },
        {
          papel: 'combobox',
          nome: 'Cor',
          valor: 'Azul',
          no: 5,
          f: [
            {
              papel: 'MenuListPopup',
              f: [
                { papel: 'option', nome: 'Azul', no: 50 },
                { papel: 'option', nome: 'Verde', no: 51 },
              ],
            },
          ],
        },
        {
          papel: 'row',
          f: [
            { papel: 'cell', f: [txt('1')] },
            { papel: 'cell', f: [{ papel: 'link', nome: 'Abrir', no: 6 }] },
          ],
        },
        { papel: 'generic', no: 7, f: [txt('Linha')] },
        { papel: 'generic', no: 8, f: [{ papel: 'button', nome: 'Dentro', no: 9 }] },
        { papel: 'Iframe', nome: 'daqui', no: 10 },
        { papel: 'Iframe', nome: 'de fora', no: 11 },
        { papel: 'Iframe', nome: 'de outro site', no: 13 },
        { papel: 'Iframe', nome: 'robô', no: 14 },
      ],
    }),
    quadros: new Map<number, Pagina['principal']>([
      [10, arvore({ papel: 'RootWebArea', f: [{ papel: 'button', nome: 'No quadro', no: 12 }] })],
      [
        13,
        {
          ...arvore({ papel: 'RootWebArea', f: [{ papel: 'button', nome: 'Pagar', no: 2 * 2 ** 32 + 5 }] }),
          site: 'pagar.com',
        },
      ],
    ]),
    robos: new Set([14]),
    clicaveis: new Set([7, 8]),
  };
  const tudo = escrever(p, s);
  assert.deepEqual(tudo.linhas, [
    '## Cadastro',
    'Olá, você •••',
    '[e2] campo "Nome" = "Ana" (inválido)',
    '[e3] campo de senha "Senha" = •••',
    '[e4] caixa "Ativo" (marcado) (desligado) [e5] lista "Cor" = "Azul" {Azul; Verde}',
    '1 | [e6] link "Abrir"',
    '[e7] clicável "Linha"',
    '[e9] botão "Dentro"',
    'quadro "daqui":',
    '[e12] botão "No quadro"',
    'quadro "de fora" (de outro endereço: não deu para ler)',
    'quadro "de outro site" de pagar.com:',
    '[f2e5] botão "Pagar"',
    'quadro "robô" (pergunta se quem usa é gente: não mexa nele. Se travar o que você quer, chame o dono, que pode assumir a aba)',
  ]);
  assert.deepEqual(tudo.refs, [2, 3, 4, 5, 6, 7, 9, 12, 2 * 2 ** 32 + 5]);
  const acoes = escrever(p, s, { soAcoes: true }).linhas;
  assert.ok(!acoes.join().includes('Olá') && acoes.includes('[e6] link "Abrir"'), acoes.join('\n'));
  assert.deepEqual(escrever(p, s, { no: 12 }).linhas, ['[e12] botão "No quadro"']);
});

test('a leitura comprida é cortada numa linha inteira, e diz quanto faltou', () => {
  const linhas = Array.from({ length: 100 }, (_, i) => `linha ${i} ${'x'.repeat(20)}`);
  assert.equal(caber(linhas), linhas.join('\n'));
  const r = caber(linhas, 300).split('\n');
  assert.ok(r.join('\n').length < 420 && r.slice(0, -1).every((l, i) => l === linhas[i]));
  const faltam = Number(/faltam (\d+) letras/.exec(r.at(-1)!)![1]);
  assert.equal(faltam, linhas.join('\n').length - r.slice(0, -1).join('\n').length);
  assert.match(caber(['y'.repeat(5000)], 1), /^y{200}\n\[cortado/);
  assert.equal(caber([]), '');
});

// ---------- a página que quer prender o app ----------

test('um clicável dentro do outro, com muito texto no fundo: o texto não é lido de novo para cada um', t => {
  const FUNDOS = 100;
  const nos = new Map<string, object>([['r', { nodeId: 'r', role: { value: 'RootWebArea' }, childIds: ['d0'] }]]);
  for (let i = 0; i < FUNDOS; i++) {
    const d = { nodeId: `d${i}`, role: { value: 'none' }, backendDOMNodeId: i + 1, childIds: [`d${i + 1}`] };
    nos.set(d.nodeId, d);
  }
  const texto = 'palavra '.repeat(2000);
  nos.set(`d${FUNDOS}`, { nodeId: `d${FUNDOS}`, role: { value: 'StaticText' }, name: { value: texto } });
  const clicaveis = new Set(Array.from({ length: FUNDOS }, (_, i) => i + 1));
  const p = { principal: { nos, raiz: nos.get('r') }, quadros: new Map(), clicaveis } as unknown as Pagina;
  let letras = 0;
  const { replace } = String.prototype;
  const conta = t.mock.method(String.prototype, 'replace', function (this: string, ...a: Parameters<typeof replace>) {
    letras += this.length;
    return replace.apply(this, a);
  });
  const { linhas } = escrever(p, new Segredos());
  conta.mock.restore();
  assert.deepEqual(linhas, [texto.trim()]);
  assert.ok(letras < 20 * texto.length, `passou ${letras} letras por ${texto.length}`);
});

test('a página grande demais é recusada pela conta do Chromium, e não pela dela, antes de vir inteira', async () => {
  const comandos: string[] = [];
  const cena = (nos: number[], escrito = 'oi', noQuadro = 5) => {
    comandos.length = 0;
    return (async (metodo: string, _p?: object, quadro = 0) => {
      comandos.push(metodo);
      if (metodo === 'Memory.getDOMCounters') return { nodes: quadro ? noQuadro : (nos.shift() ?? 5) };
      if (metodo === 'Runtime.evaluate') return { result: { value: 3 } }; // o que a página diz de si
      return { strings: [escrito], documents: [] };
    }) as Cdp;
  };
  const semQuadros = { lista: () => [], dono: async () => 1 };
  const quadros = { lista: () => [{ n: 1, sessao: 's', frameId: 'F', url: 'https://x.com/' }], dono: async () => 9 };
  await assert.rejects(olhar(cena([400_000, 400_000]), semQuadros), /grande demais/);
  assert.ok(!comandos.includes('DOMSnapshot.captureSnapshot'), 'nem se pede');
  assert.ok((await olhar(cena([400_000, 9]), semQuadros)).principal, 'os nós da página de antes não contam');
  await assert.rejects(olhar(cena([], 'a'.repeat(MAX_ESCRITO + 1)), semQuadros), /grande demais/);
  assert.ok((await olhar(cena([]), quadros)).quadros[0].foto);
  assert.equal((await olhar(cena([], 'oi', 400_000), quadros)).quadros[0].foto, undefined);
  const comprido = cena([]);
  const soNoQuadro = (async (m: string, p?: object, n = 0) =>
    n && m.startsWith('DOMSnapshot')
      ? { strings: ['a'.repeat(MAX_ESCRITO + 1)], documents: [] }
      : comprido(m, p, n)) as Cdp;
  assert.equal(
    (await olhar(soNoQuadro, quadros)).quadros[0].foto,
    undefined,
    'o quadro não derruba a leitura da página',
  );
});

test('a página que não para passa do teto; a que abre um sistema grande, ou fala sempre um pouco, não', () => {
  const laco = new Ritmo();
  let i = 0;
  while (!laco.chegou(1, i / 20)) assert.ok(++i < 25_000, '20 mil linhas por segundo');
  const abre = new Ritmo();
  for (let k = 0; k < 3000; k++) assert.ok(!abre.chegou(5, 1000 + k), '3 mil arquivos em 3 s');
  const fala = new Ritmo();
  for (let k = 0; k < 60_000; k++) assert.ok(!fala.chegou(1, k * 2), '500 linhas por segundo, por 2 minutos');
  const dono = new Ritmo(TETO_DO_DONO);
  for (let k = 0; k < 9000; k++) assert.ok(!dono.chegou(5, 1000), '3 mil arquivos, três vezes, de uma vez');
  let j = 0;
  while (!dono.chegou(1, 3000 + j / 20)) assert.ok(++j < 60_000, 'o laço passa também do teto do dono');
});

// ---------- as ações ----------

interface Cena {
  /** O que está no ponto do clique. */
  noPonto?: number;
  /** O que a função rodada no elemento devolve, pelo começo dela. */
  devolve?: Record<string, unknown>;
  aoClicar?: () => void;
  some?: boolean;
}
function mesa(c: Cena = {}) {
  const comandos: [string, Record<string, unknown>][] = [];
  const m = { pergunta: undefined as { responder(sim: boolean): void } | undefined, trocou: false };
  const respostas: boolean[] = [];
  const cdp = (async (metodo: string, a: Record<string, unknown> = {}) => {
    comandos.push([metodo, a]);
    if (metodo === 'DOM.resolveNode' && c.some) throw new Error('No node with given id: SEGREDO');
    if (metodo === 'DOM.resolveNode') return { object: { objectId: `o${a.backendNodeId}` } };
    if (metodo === 'DOM.getContentQuads') return { quads: [[10, 10, 30, 10, 30, 20, 10, 20]] };
    if (metodo === 'DOM.getNodeForLocation') return { backendNodeId: c.noPonto ?? 1 };
    if (metodo === 'DOM.describeNode') return { node: { backendNodeId: 77 } };
    if (metodo === 'Input.dispatchMouseEvent' && a.type === 'mouseReleased') c.aoClicar?.();
    if (metodo === 'Runtime.callFunctionOn') {
      const f = String(a.functionDeclaration);
      const achou = Object.entries(c.devolve ?? {}).find(([trecho]) => f.includes(trecho));
      return { result: { objectId: 'o', value: achou?.[1] } };
    }
    if (metodo === 'Runtime.evaluate') return { result: { value: c.devolve?.evaluate } };
    return {};
  }) as Cdp;
  const guardadas: string[] = [];
  const pronta: Mesa = {
    cdp,
    segredos: Object.assign(new Segredos(), {
      eCampo: (no: number) => no === 2,
      guardar: (v: string) => void guardadas.push(v),
      curto: (t: string, max: number) => t.slice(0, max),
    }),
    no: ref => Number(ref.slice(1)),
    escala: () => 0.5,
    comMouse: f => f(),
    pergunta: () => m.pergunta,
    ouPergunta: async f => void (await f),
    observar: async () => void comandos.push(['observar', {}]),
    assentar: async () => {},
    dorme: async () => {},
    quadros: () => [0],
    mostrar: no => `e${no}`,
    trocou: () => m.trocou,
    voltar: async () => 'voltei uma página',
  };
  const perguntar = () =>
    (m.pergunta = {
      responder: sim => {
        respostas.push(sim);
        m.pergunta = undefined;
      },
    });
  return { pronta, comandos, guardadas, perguntar, respostas, trocar: () => (m.trocou = true) };
}
const nunca = () => false;

test('clicar: confere o ponto, na escala da tela, e guarda as senhas antes', async () => {
  const m = mesa();
  const r = await agir(m.pronta, [{ faz: 'clicar', ref: 'e1' }], nunca);
  assert.deepEqual([r.texto, r.parou], ['1. cliquei em e1', false]);
  assert.equal(m.comandos[0][0], 'observar');
  const mouse = m.comandos.filter(c => c[0] === 'Input.dispatchMouseEvent').map(([, a]) => [a.type, a.x, a.y]);
  assert.deepEqual(mouse, [
    ['mouseMoved', 10, 7.5],
    ['mousePressed', 10, 7.5],
    ['mouseReleased', 10, 7.5],
  ]);
  const coberto = mesa({ noPonto: 9, devolve: { 'this.innerText ||': 'Usamos  cookies' } });
  const n = await agir(
    coberto.pronta,
    [
      { faz: 'clicar', ref: 'e1' },
      { faz: 'tecla', texto: 'Enter' },
    ],
    nunca,
  );
  assert.match(n.texto, /^Parei no passo 1: algo na página está na frente dele/);
  assert.match(n.pagina[0], /^Na frente está e77 \(leia com ref e77.*\): Usamos cookies$/, 'e diz o quê, à parte');
  assert.ok(!coberto.comandos.some(c => c[0].startsWith('Input.')));
  const rotulo = mesa({ noPonto: 9, devolve: { 'n.control === this': true } });
  assert.equal((await agir(rotulo.pronta, [{ faz: 'clicar', ref: 'e1' }], nunca)).parou, false);
  const sumiu = await agir(mesa({ some: true }).pronta, [{ faz: 'clicar', ref: 'e1' }], nunca);
  assert.match(sumiu.texto, /não está mais na página/);
});

test('esperar, com o cofre usado: a página nunca recebe o palpite, e acertar um pedaço da senha não muda nada', async () => {
  const visto = async (texto: string) => {
    const m = mesa({ devolve: { evaluate: 'sua senha é S3nh@-invent&ZQ8, guarde' } });
    m.pronta.segredos.doCofre(1, 'S3nh@-invent&ZQ8');
    const r = await agir(m.pronta, [{ faz: 'esperar', texto, ms: 400 }], nunca);
    return { r: r.texto, comandos: JSON.stringify(m.comandos) };
  };
  const [certo, errado] = [await visto('S3nh@'), await visto('XYZWK')];
  assert.deepEqual(certo, errado);
  assert.match(certo.r, /não apareceu/);
  assert.equal((await visto('guarde')).r, '1. esperei');
});

test('digitar: diz se a página mudou o texto, guarda a senha e nunca a repete', async () => {
  const digita = async (ref: string, texto: string, ficou: string, como = 'texto') => {
    const m = mesa({ devolve: { 'const tipo': como, innerText: ficou } });
    return { ...m, r: await agir(m.pronta, [{ faz: 'digitar', ref, texto }], nunca) };
  };
  const igual = await digita('e1', 'Ana', 'Ana');
  assert.deepEqual([igual.r.texto, igual.r.pagina], ['1. digitei em e1', []]);
  // tecla por tecla: há campo que só reage à tecla solta
  assert.deepEqual(
    igual.comandos.filter(c => c[0] === 'Input.dispatchKeyEvent').map(([, a]) => [a.type, a.key, a.text, a.modifiers]),
    [
      ['keyDown', 'A', 'A', 8],
      ['keyUp', 'A', undefined, 8],
      ['keyDown', 'n', 'n', 0],
      ['keyUp', 'n', undefined, 0],
      ['keyDown', 'a', 'a', 0],
      ['keyUp', 'a', undefined, 0],
    ],
  );
  // várias linhas ou muito texto entram de uma vez: um Enter enviaria o formulário
  for (const texto of ['a\nb', 'x'.repeat(300)]) {
    const { comandos } = await digita('e1', texto, texto);
    assert.deepEqual(
      comandos.filter(c => c[0].startsWith('Input.')).map(c => c[1]),
      [{ text: texto }],
    );
  }
  const mascara = await digita('e1', '1199', '(11) 99');
  assert.match(mascara.r.pagina[0], /\(11\) 99$/);
  assert.ok(!mascara.r.texto.includes('99'), 'o que é da página vai à parte');
  const senha = await digita('e2', 'SEGREDO', 'OUTRO');
  assert.deepEqual([senha.guardadas, /SEGREDO|OUTRO/.test(JSON.stringify(senha.r))], [['SEGREDO'], false]);
  for (const [como, motivo] of Object.entries({
    leitura: /só de leitura/,
    desligado: /desligado/,
    arquivo: /arquivo/,
    nao: /não é um campo/,
  }))
    assert.match((await digita('e1', 'x', '', como)).r.texto, motivo);
});

test('a pergunta da página para os passos, e responder segue', async () => {
  const m = mesa({ aoClicar: () => void m.perguntar() });
  const passos: Passo[] = [{ faz: 'clicar', ref: 'e1' }];
  const r = await agir(m.pronta, [...passos, { faz: 'rolar' }], nunca);
  assert.match(r.texto, /^1\. cliquei em e1\nParei antes do passo 2: a página está perguntando algo/);
  assert.match((await agir(m.pronta, [{ faz: 'responder', texto: 'nao' }], nunca)).texto, /1\. respondi/);
  await agir(m.pronta, [...passos, { faz: 'responder', texto: 'sim' }], nunca);
  assert.deepEqual(m.respostas, [false, true]);
  assert.match((await agir(m.pronta, [{ faz: 'responder', texto: 'sim' }], nunca)).texto, /não está perguntando nada/);
});

test('a página da aba mudou no meio: os passos seguintes não vão para a outra', async () => {
  const abriu = mesa({ aoClicar: () => abriu.trocar() });
  const dois: Passo[] = [
    { faz: 'clicar', ref: 'e1' },
    { faz: 'clicar', ref: 'e1' },
  ];
  const r = await agir(abriu.pronta, dois, nunca);
  assert.equal(r.texto, '1. cliquei em e1\nParei antes do passo 2: a página da sua aba mudou.');
  // o popup de login se fecha no clique, e os comandos dele falham
  const fechou = mesa();
  fechou.pronta.ouPergunta = async () => {
    fechou.trocar();
    throw new Recusa('a página se fechou');
  };
  assert.match((await agir(fechou.pronta, dois, nunca)).texto, /^O passo 1 \(clicar\) saiu, e a página se fechou/);
  assert.equal((await agir(mesa().pronta, [{ faz: 'voltar' }], nunca)).texto, '1. voltei uma página');
});

test('para no primeiro erro, conta o que já fez e não esconde falha de dentro', async () => {
  const opcoes = mesa({ devolve: { SELECT: { opcoes: ['Azul', 'Verde'] }, evaluate: false } });
  const r = await agir(opcoes.pronta, [{ faz: 'escolher', ref: 'e1', texto: 'Roxo' }, { faz: 'rolar' }], nunca);
  assert.deepEqual(
    [r.texto, r.pagina],
    ['Parei no passo 1: essa opção não existe (as que há estão abaixo).', ['Opções de e1: Azul; Verde']],
  );
  assert.match(
    (await agir(opcoes.pronta, [{ faz: 'esperar', texto: 'x', ms: 400 }], nunca)).texto,
    /não apareceu em 0 s/,
  );
  assert.match((await agir(opcoes.pronta, [{ faz: 'voar' }], nunca)).texto, /não conhece esse passo/);
  assert.match((await agir(opcoes.pronta, [{ faz: 'tecla', texto: 'Hiper' }], nunca)).texto, /não conheço essa tecla/);
  const quebra = mesa();
  quebra.pronta.observar = () => Promise.reject(new TypeError('de dentro'));
  await assert.rejects(agir(quebra.pronta, [{ faz: 'rolar' }], nunca), /de dentro/);
  assert.match((await agir(quebra.pronta, [{ faz: 'rolar' }], () => true)).texto, /Parei no passo 1: acabou o tempo/);
});

test('teclas: nomes, letras e combinações', () => {
  const t = (s: string) => lerTecla(s) as Record<string, unknown> | null;
  assert.deepEqual(t('Enter'), { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 0, text: '\r' });
  assert.deepEqual(t('ctrl+a'), { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  assert.equal(t('Shift+Tab')!.modifiers, 8);
  assert.deepEqual([t('F5')!.windowsVirtualKeyCode, t('7')!.code, t('Espaço')!.text], [116, 'Digit7', ' ']);
  for (const s of ['', 'Hiper+A', 'abc', 'F13', '+']) assert.equal(t(s), null, s);
});

// ---------- o painel ----------

test('a tela só pede ver, parar, liberar, assumir, devolver, entrar e responder', () => {
  assert.deepEqual(validar('navegador-agentes', [{ acao: 'ver', agente: 3, url: 'x' }]), [{ acao: 'ver', agente: 3 }]);
  for (const acao of ['assumir', 'devolver', 'entrar'] as const)
    assert.deepEqual(validar('navegador-agentes', [{ acao, agente: 3, id: 9 }]), [{ acao, agente: 3 }]);
  const sim = { acao: 'responder' as const, agente: 3, id: 2, sim: false };
  assert.deepEqual(validar('navegador-agentes', [sim]), [sim]);
  for (const p of [
    { acao: 'clicar', agente: 1 },
    { acao: 'ver' },
    { acao: 'ver', agente: 0 },
    { acao: 'assumir', agente: '1' },
    { acao: 'responder', agente: 1, id: 2, sim: 'sim' },
    { acao: 'responder', agente: 1, sim: true },
    null,
    'parar',
  ])
    assert.throws(() => validar('navegador-agentes', [p]), /pedido inválido/);
  assert.throws(() => validar('navegador-agentes', []), /esperava 1/);
});

test('a faixa mostra cada agente, assiste, para e libera; sem agente, some', () => {
  const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
  const Tela = runInThisContext(`(function (window, document) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'navegador-agentes'].map(ler).join('\n')}
    return NavegadorAgentesTela; })`)({}, documento) as typeof NavegadorAgentesTela;
  const pedidos: PedidoNavegadorAgentes[] = [];
  let chega: (e: EstadoNavegadorAgentes) => void = () => {};
  let trocas = 0;
  const ponte = {
    navegadorAgentes: (p: PedidoNavegadorAgentes) => void pedidos.push(p),
    aoNavegadorAgentes: (f: typeof chega) => (chega = f),
  } as unknown as PonteTela;
  const botao = new El('button');
  const tela = Tela.criar(ponte, botao as unknown as HTMLElement, () => trocas++);
  const faixa = tela.faixa as unknown as El;
  const aba = (agente: number, fazendo = '') => ({
    ...{ agente, codigo: `A${agente}`, missao: 1, titulo: `<b>Tela ${agente}</b>`, url: 'http://localhost/', fazendo },
  });
  assert.deepEqual([faixa.hidden, pedidos], [true, [{ acao: 'ler' }]]);
  chega({ abas: [aba(3, 'lendo'), aba(5)], vendo: 0, parados: false });
  const botoes = () => faixa.querySelectorAll('button') as unknown as El[];
  assert.deepEqual([faixa.hidden, trocas, tela.vendo()], [false, 0, false]);
  assert.match(botao.title as string, /em uso por A3, A5$/);
  assert.equal(botoes()[0].textContent, 'A3 <b>Tela 3</b>', 'o título é texto, e não página');
  (botoes()[1].onclick as () => void)();
  chega({ abas: [aba(3, 'lendo'), aba(5)], vendo: 5, parados: false });
  assert.deepEqual([pedidos.at(-1), trocas, tela.vendo()], [{ acao: 'ver', agente: 5 }, 1, true]);
  assert.match(faixa.textContent, /http:\/\/localhost\/A5 não está mexendo agora\. Você só assiste\./);
  (botoes()[2].onclick as () => void)();
  chega({ abas: [], vendo: 0, parados: true });
  assert.deepEqual([pedidos.at(-1), faixa.hidden], [{ acao: 'parar' }, false]);
  assert.match(faixa.textContent, /Liberar agentes.*Agentes parados no navegador, em todos os projetos/);
  (botoes()[0].onclick as () => void)();
  chega({ abas: [], vendo: 0, parados: false });
  assert.deepEqual([pedidos.at(-1), faixa.hidden], [{ acao: 'liberar' }, true]);
  // lado principal antigo, sem o canal: nada quebra
  assert.equal(
    (Tela.criar({} as PonteTela, botao as unknown as HTMLElement, () => {}).faixa as unknown as El).hidden,
    true,
  );
});

test('o endereço do agente leva o cadeado só na conexão segura, e nada quando não se sabe', () => {
  const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
  const Tela = runInThisContext(`(function (window, document) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'navegador-agentes'].map(ler).join('\n')}
    return NavegadorAgentesTela; })`)({}, documento) as typeof NavegadorAgentesTela;
  const el = (url: string, conexao?: 'segura' | 'insegura' | 'comum' | 'falhou') =>
    Tela.endereco({ agente: 1, codigo: 'A1', missao: 1, titulo: '', fazendo: '', url, conexao }) as unknown as El;
  const cadeados = (e: El) => e.children.length - 1; // fora o endereço
  const segura = el('https://exemplo.com/', 'segura');
  assert.deepEqual([segura.textContent, cadeados(segura)], ['https://exemplo.com/ · conexão segura', 1]);
  assert.equal(el('http://exemplo.com/', 'comum').textContent, 'http://exemplo.com/ · conexão sem cifra');
  assert.match(el('https://localhost/', 'insegura').textContent, /certificado inválido/);
  assert.match(el('https://exemplo.com/', 'falhou').textContent, /a página não abriu/);
  for (const e of [
    el('http://exemplo.com/', 'comum'),
    el('https://localhost/', 'insegura'),
    el('https://abrindo.com/'),
  ])
    assert.equal(cadeados(e), 0);
  assert.equal(el('https://abrindo.com/').textContent, 'https://abrindo.com/', 'ou o lado principal é antigo');
});

test('assumir e devolver: de quem é a vez, a pergunta da página, o teclado e o aviso de que fechou', () => {
  const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
  const avisos: string[] = [];
  const Tela = runInThisContext(`(function (window, document, avisar) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'navegador-agentes'].map(ler).join('\n')}
    return NavegadorAgentesTela; })`)({}, documento, (t: string) => void avisos.push(t)) as typeof NavegadorAgentesTela;
  const pedidos: PedidoNavegadorAgentes[] = [];
  let chega: (e: EstadoNavegadorAgentes) => void = () => {};
  const ponte = {
    navegadorAgentes: (p: PedidoNavegadorAgentes) => void pedidos.push(p),
    aoNavegadorAgentes: (f: typeof chega) => (chega = f),
  } as unknown as PonteTela;
  const botao = new El('button');
  let naMissao = 0;
  const tela = Tela.criar(
    ponte,
    botao as unknown as HTMLElement,
    () => {},
    () => naMissao++,
  );
  const faixa = tela.faixa as unknown as El;
  documento.body.replaceChildren(faixa);
  const aba = (agente: number, extra = {}) => ({
    ...{ agente, codigo: `A${agente}`, missao: 1, titulo: 'Tela', url: 'http://localhost/', fazendo: '' },
    ...{ assumida: false, ...extra },
  });
  const achar = (texto: string) =>
    (faixa.querySelectorAll('button') as unknown as El[]).find(b => b.textContent === texto);
  const clicar = (texto: string) => (achar(texto)!.onclick as () => void)();

  chega({ abas: [aba(3), aba(5)], vendo: 3, parados: false });
  assert.deepEqual([tela.comigo(), achar('Devolver')], [false, undefined]);
  clicar('Assumir');
  assert.deepEqual(pedidos.at(-1), { acao: 'assumir', agente: 3 });

  const p = { id: 4, texto: '<i>Sair desta página?</i>', sim: 'Sair', nao: 'Ficar' };
  const assumida = aba(3, { assumida: true, pergunta: p, avisos: ['Bloqueado: x.'] });
  chega({ abas: [assumida, aba(5)], vendo: 3, parados: true });
  assert.deepEqual([tela.comigo(), tela.assumidas(), achar('Assumir')], [true, ['A3'], undefined]);
  assert.match(faixa.textContent, /Você está no controle: A3 espera e vai ver a página como você a deixar/);
  assert.match(faixa.textContent, /<i>Sair desta página\?<\/i>SairFicarBloqueado: x\./, 'texto, e não página');
  assert.match(botao.title as string, /agentes parados/);
  assert.match(Tela.nomeDoBotao({ abas: [assumida, aba(5)], vendo: 0, parados: false }), /por A3, A5; com você: A3$/);
  clicar('Sair');
  assert.deepEqual(pedidos.slice(-2), [
    { acao: 'responder', agente: 3, id: 4, sim: true },
    { acao: 'entrar', agente: 3 },
  ]);
  clicar('Devolver');
  assert.deepEqual(pedidos.at(-1), { acao: 'devolver', agente: 3 });

  // o teclado: na página, a tela o guarda na faixa; Esc e F6 o trazem ao "Devolver"; Ctrl+Shift+B, à missão
  const estado = { abas: [assumida, aba(5)], vendo: 3, parados: false };
  chega({ ...estado, sair: 'entrou' });
  assert.equal(documento.activeElement, faixa);
  chega({ ...estado, sair: 'painel' });
  assert.equal(documento.activeElement?.textContent, 'Devolver');
  assert.equal(naMissao, 0);
  chega({ ...estado, sair: 'missao' });
  assert.equal(naMissao, 1);

  // o agente acabou com a aba na mão do dono; a que não estava fecha calada
  const antes = avisos.length;
  chega({ abas: [aba(3, { assumida: true })], vendo: 3, parados: false, sair: 'entrou' });
  assert.equal(avisos.length, antes);
  chega({ abas: [], vendo: 0, parados: false });
  assert.deepEqual(avisos.slice(antes), ['A aba de A3, que estava com você, fechou.']);
  assert.equal(naMissao, 2, 'o teclado guardado na faixa volta à missão');
  documento.body.replaceChildren();
});

test('Configurações: a chave dos agentes precisa do navegador ligado, e some no servidor que não a tem', () => {
  const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
  const Pagina = runInThisContext(`(function (window, document) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-navegador'].map(ler).join('\n')}
    return ConfigNavegador; })`)({}, documento) as typeof ConfigNavegador;
  const gravadas: unknown[] = [];
  const { pagina, pintar } = Pagina.criar(m => gravadas.push(m), 'sem servidor');
  const linha = (pagina[1] as unknown as El)
    .querySelectorAll('[data-ajuste]')
    .find((l: El) => l.dataset.ajuste === 'Agentes usam o navegador')! as El;
  const chave = linha.querySelector('input')! as El;
  const com = (c: object | null) => {
    pintar(c as Parameters<typeof pintar>[0]);
    return [linha.hidden, chave.disabled, !!chave.checked];
  };
  assert.deepEqual(com({ navegador_ligado: true, navegador_abas: true, navegador_agentes: true }), [
    false,
    false,
    true,
  ]);
  assert.deepEqual(com({ navegador_ligado: false, navegador_agentes: true }), [false, true, true]);
  assert.deepEqual(com({ navegador_ligado: true, navegador_abas: true }), [true, false, false], 'servidor antigo');
  assert.equal(com(null)[1], true);
});

test('Configurações: aonde os agentes vão; a lista só grava nome de site, e o que está errado fica no campo', () => {
  const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
  const Pagina = runInThisContext(`(function (window, document) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'config-navegador'].map(ler).join('\n')}
    return ConfigNavegador; })`)({}, documento) as typeof ConfigNavegador;
  for (const [escrito, vira] of [
    ['Exemplo.com.br', 'exemplo.com.br'],
    ['https://www.exemplo.com.br:8443/conta?x=1', 'exemplo.com.br'],
    ['*.exemplo.com', 'exemplo.com'],
    ['exemplo.com.', 'exemplo.com'],
    ['ação.com.br', 'xn--ao-siap.com.br'],
    ['localhost', ''],
    ['com', ''],
    ['10.0.0.1', ''],
    ['0x7f.1', ''],
    ['[::1]', ''],
    ['não é site', ''],
    ['ana@exemplo.com/', 'exemplo.com'],
  ])
    assert.equal(Pagina.siteDe(escrito), vira, escrito);
  assert.deepEqual(Pagina.lerSites(' a.com, www.a.com;b.com\n\n?? '), { sites: ['a.com', 'b.com'], ruins: ['??'] });

  const gravadas: unknown[] = [];
  const { pagina, pintar } = Pagina.criar(m => gravadas.push(m), 'sem servidor');
  const [, , aonde, rede] = pagina as unknown as El[];
  const caixa = aonde.querySelector('textarea')! as El;
  const lista = caixa.pai!;
  const comum = { navegador_ligado: true, navegador_agentes: true };
  const com = (c: object) => pintar(c as Parameters<typeof pintar>[0]);
  com(comum);
  assert.deepEqual([aonde.hidden, rede.hidden], [true, true], 'servidor antigo');
  com({ ...comum, navegador_sites: 'todos', navegador_sites_lista: [], navegador_rede: false });
  assert.deepEqual([aonde.hidden, lista.hidden, rede.querySelector('input')!.checked], [false, true, false]);
  com({ ...comum, navegador_sites: 'lista', navegador_sites_lista: ['a.com'], navegador_rede: true });
  assert.deepEqual([lista.hidden, caixa.value, rede.querySelector('input')!.checked], [false, 'a.com', true]);
  assert.match(lista.textContent, /Uma página da lista ainda carrega imagens e códigos de outros sites\./);
  const escrever = (texto: string) => {
    caixa.value = texto;
    (caixa.oninput as () => void)();
    (caixa.onchange as () => void)();
  };
  escrever('a.com\n10.0.0.1');
  assert.deepEqual(gravadas, []);
  assert.match(aonde.textContent, /Não gravei: "10\.0\.0\.1" não é nome de site/);
  com({ ...comum, navegador_sites: 'lista', navegador_sites_lista: ['a.com'] });
  assert.equal(caixa.value, 'a.com\n10.0.0.1', 'o que se escreveu não some');
  escrever('a.com\nwww.B.com');
  assert.deepEqual(gravadas, [{ navegador_sites_lista: ['a.com', 'b.com'] }]);
  com({ ...comum, navegador_sites: 'lista', navegador_sites_lista: ['a.com', 'b.com'] });
  assert.equal(String(caixa.value), 'a.com\nb.com');
  assert.ok(!aonde.textContent.includes('Não gravei'));
  com({ ...comum, navegador_agentes: false, navegador_sites: 'lista' });
  assert.ok(aonde.querySelectorAll('input').every((r: El) => r.disabled));
});
