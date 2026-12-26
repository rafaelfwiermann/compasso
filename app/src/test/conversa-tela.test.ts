// A tela da conversa de ponta a ponta, com um DOM de mentira (só o que ela usa) e uma ponte de mentira. Aqui cada linha
// da lista tem 50 px de altura, e a parte que rola, 400.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { MAX_MENSAGEM, validar, type ItemConversa, type PaginaConversa, type ParteEnvio } from '../comum/ipc';

const LINHA = 50;
const TOPO = 48;
const criados = new Set<string>();
let ativo: El | null = null;
const focar = (e: El) => void (ativo = e);

class El {
  attrs: Record<string, string> = {};
  childNodes: (El | string)[] = [];
  parentElement: El | null = null;
  value = '';
  desenho = ''; // innerHTML só pode receber os ícones
  rolado = 0;
  selectionStart = 0;
  selectionEnd = 0;
  ouvintes: Record<string, (() => void)[]> = {};
  [k: string]: unknown;
  constructor(public tag: string) {
    criados.add(tag);
  }
  dataset = new Proxy({} as Record<string, string | undefined>, {
    get: (_, k) => this.attrs[`data-${String(k)}`],
    set: (_, k, v) => ((this.attrs[`data-${String(k)}`] = String(v)), true),
  });
  classList = { add: (...c: string[]) => void (this.className = [this.className, ...c].join(' ').trim()) };
  get className() {
    return this.attrs.class ?? '';
  }
  set className(v: string) {
    this.attrs.class = v;
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  toggleAttribute(k: string, sim: boolean) {
    if (sim) this.attrs[k] = '';
    else delete this.attrs[k];
  }
  get children() {
    return this.childNodes.filter((n): n is El => n instanceof El);
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get nextElementSibling() {
    const irmaos = this.parentElement!.children;
    return irmaos[irmaos.indexOf(this) + 1] ?? null;
  }
  insertBefore(n: El | string, antes: El | null) {
    if (n instanceof El) {
      n.remove();
      n.parentElement = this;
    }
    this.childNodes.splice(antes ? this.childNodes.indexOf(antes) : this.childNodes.length, 0, n);
  }
  append(...ns: (El | string)[]) {
    for (const n of ns) this.insertBefore(n, null);
  }
  replaceChildren(...ns: (El | string)[]) {
    for (const c of this.children) c.parentElement = null;
    this.childNodes = [];
    this.append(...ns.filter(n => n !== ''));
  }
  remove() {
    const p = this.parentElement;
    if (p) p.childNodes = p.childNodes.filter(n => n !== this);
    this.parentElement = null;
  }
  get textContent(): string {
    return this.childNodes.map(n => (n instanceof El ? n.textContent : n)).join('');
  }
  set textContent(t: string) {
    this.replaceChildren(t);
  }
  set innerHTML(v: string) {
    assert.match(v, /^<svg [^>]*>(?:<(?:path|circle|rect) [^>]*>)+<\/svg>$/, 'só ícone entra como HTML');
    this.desenho = v;
  }
  todos(): El[] {
    return [this, ...this.children.flatMap(c => c.todos())];
  }
  querySelectorAll(seletor: string) {
    assert.equal(seletor, '[data-k]');
    return this.todos().filter(e => e.dataset.k !== undefined);
  }
  contains(e: El | null) {
    return !!e && this.todos().includes(e);
  }
  focus() {
    focar(this);
  }
  addEventListener(tipo: string, f: () => void) {
    (this.ouvintes[tipo] ??= []).push(f);
  }
  dispatchEvent(e: Event) {
    (this[`on${e.type}`] as (() => void) | undefined)?.();
  }
  // medidas: só a lista tem altura
  get offsetHeight() {
    return LINHA;
  }
  get offsetTop() {
    return TOPO + LINHA * this.parentElement!.children.indexOf(this);
  }
  clientHeight = 0;
  get scrollHeight() {
    return Math.max(
      this.clientHeight,
      TOPO + LINHA * this.todos().find(e => e.className === 'conversa-lista')!.children.length,
    );
  }
  get scrollTop() {
    return this.rolado;
  }
  set scrollTop(v: number) {
    this.rolado = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight));
  }
}
for (const k of ['hidden', 'open', 'disabled'])
  Object.defineProperty(El.prototype, k, {
    get(this: El) {
      return k in this.attrs;
    },
    set(this: El, v: boolean) {
      this.toggleAttribute(k, v);
    },
  });

const guardado = new Map<string, string>();
let cheio = false;
const janela = {
  sessionStorage: {
    getItem: (k: string) => guardado.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (cheio) throw new Error('sem espaço');
      guardado.set(k, v);
    },
    removeItem: (k: string) => void guardado.delete(k),
  },
};
const documento = {
  createElement: (t: string) => new El(t),
  execCommand: () => false,
  get activeElement() {
    return ativo;
  },
};
const copiados: string[] = [];
let recusaCalada = false; // o Windows com a área ocupada: o writeText resolve e nada muda nela
const scripts = [
  'agentes',
  'marcas',
  'copiar',
  'pecas-menu',
  'pecas',
  'marcacao',
  'conversa-caixa',
  'conversa-linhas',
  'conversa-lista',
  'conversa',
];
const fonte = scripts.map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8')).join('\n');
const app = runInThisContext(
  `(function (window, document, navigator, ResizeObserver) {${fonte}\nreturn { Conversa, CaixaDaConversa, LinhasDaConversa }; })`,
)(
  janela,
  documento,
  {
    clipboard: {
      writeText: async (t: string) => void copiados.push(t),
      readText: async () => (recusaCalada ? '' : copiados.at(-1)),
    },
  },
  class {
    observe() {}
  },
) as {
  Conversa: {
    criar(...a: unknown[]): {
      mostrar(m: unknown): void;
      ocultar(): void;
      focar(): void;
      mandar(codigo: string, id: string, texto: string, fim: (s: string, m: string) => void): void;
      deixar(codigo: string, texto: string, motivo: string): void;
    };
  };
  CaixaDaConversa: typeof CaixaDaConversa;
  LinhasDaConversa: typeof LinhasDaConversa;
};

const AGORA = Date.parse('2026-12-22T17:10:00Z');
const hora = (s: number) => new Date(AGORA + s * 1000).toISOString();
let serie = 0;
const item = (tipo: ItemConversa['tipo'], extra: Partial<ItemConversa> = {}): ItemConversa => ({
  id: `s:${++serie}`,
  tipo,
  em: hora(0),
  ...extra,
});
const missao = (codigo = 'M1', id = 'o1', extra = {}) => ({
  codigo,
  agentes: [{ id, papel: 'orquestrador', anterior: false, precisa: false, pergunta: '', ...extra }],
});

/** Uma tela nova, com o que ela pediu à ponte em "pedidos". */
function abrir(semVer = false) {
  const raiz = new El('section');
  const pedidos: unknown[][] = [];
  const anotar =
    (nome: string) =>
    (...a: unknown[]) =>
      void pedidos.push([nome, ...a]);
  let aoConversa: (id: string, p: PaginaConversa) => void;
  let aoEnvio: (n: number, s: string, m: string) => void;
  const ponte = {
    ...(semVer ? {} : { verConversa: anotar('ver') }),
    conversaAntes: anotar('antes'),
    fecharConversa: anotar('fechar'),
    interromper: anotar('interromper'),
    rascunho: (m: string, tem: boolean) => {
      validar('conversa-rascunho', [m, tem]);
      pedidos.push(['rascunho', m, tem]);
    },
    enviarConversa: (n: number, id: string, partes: ParteEnvio[]) => {
      validar('conversa-enviar', [n, id, partes]); // o lado principal descartaria em silêncio
      pedidos.push(['enviar', n, id, partes]);
    },
    aoConversa: (f: typeof aoConversa) => void (aoConversa = f),
    aoEnvio: (f: typeof aoEnvio) => void (aoEnvio = f),
  };
  const tela = app.Conversa.criar(raiz, ponte, { terminal: anotar('terminal'), avisar: anotar('avisar') });
  const classe = (c: string) => raiz.todos().filter(e => e.className.split(' ').includes(c));
  const rolagem = classe('conversa-rolagem')[0];
  rolagem.clientHeight = 400;
  const texto = raiz.todos().find(e => e.tag === 'textarea')!;
  const visivel = (e: El | null): boolean => !e || (!e.hidden && visivel(e.parentElement));
  return {
    ...{ raiz, tela, pedidos, classe, rolagem, texto },
    lista: classe('conversa-lista')[0],
    pagina: (parte: PaginaConversa['parte'], itens: ItemConversa[], extra: Partial<PaginaConversa> = {}, id = 'o1') =>
      aoConversa(id, { parte, itens, antes: '', ocupado: false, aviso: '', ...extra }),
    envio: (n: number, s: string, m = '') => aoEnvio(n, s, m),
    botao: (nome: string) =>
      raiz.todos().find(e => e.tag === 'button' && visivel(e) && (e.attrs['aria-label'] ?? e.textContent) === nome),
    clicar(nome: string) {
      (this.botao(nome)!.onclick as () => void)();
    },
    escrever(t: string) {
      texto.value = t;
      (texto.oninput as () => void)();
    },
    tecla(key: string, extra = {}) {
      let parou = false;
      (texto.onkeydown as (e: unknown) => void)({ key, preventDefault: () => (parou = true), ...extra });
      return parou;
    },
    colar(t: string) {
      let parou = false;
      texto.selectionStart = texto.selectionEnd = texto.value.length;
      (texto.onpaste as (e: unknown) => void)({
        clipboardData: { getData: () => t, files: [] },
        preventDefault: () => (parou = true),
      });
      return parou;
    },
    rolar(y: number) {
      rolagem.scrollTop = y;
      rolagem.dispatchEvent(new Event('scroll'));
    },
    enviados: () => pedidos.filter(p => p[0] === 'enviar'),
    ver: (c: string) =>
      classe(c)
        .filter(visivel)
        .map(e => e.textContent),
  };
}
El.prototype.setRangeText = function (this: El, t: string, de: number, ate: number) {
  this.value = this.value.slice(0, de) + t + this.value.slice(ate);
};
function conectada(itens: ItemConversa[] = [], extra: Partial<PaginaConversa> = {}) {
  const t = abrir();
  t.tela.mostrar(missao());
  t.pagina('inicio', itens, extra);
  return t;
}

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: AGORA });
  guardado.clear();
  cheio = false;
  ativo = null;
});

// ---------- o que aparece ----------

test('cada tipo de item aparece do seu jeito', () => {
  const t = conectada([
    item('nova-sessao', { em: '' }),
    item('dono', { texto: 'veja\n[Texto colado 1]', colado: ['a\nb'], imagens: 2 }),
    item('resposta', { texto: 'vou **já**' }),
    item('uso', { id: 'u1', nome: 'Bash', resumo: 'Roda os testes' }),
    item('uso-fim', { id: 'u1', erro: true }),
    item('uso', { id: 'u2', nome: 'mcp__compasso-dev__c-delegate' }),
    item('aviso', { nome: 'task-notification', resumo: 'A3 entregou' }),
    item('aviso', { nome: 'compasso', resumo: 'Tarefa 1 acabou sem entregar: A1 sumiu' }),
    item('comando', { nome: '/model', texto: 'opus' }),
    item('resumo', { texto: 'o que houve' }),
    item('interrompida'),
    item('resposta', { texto: 'API Error', erro: true }),
    item('fila', { texto: 'e os testes' }),
  ]);
  const linhas = t.lista.children.map(e => e.textContent.replace(/\d\d:\d\d/, ''));
  assert.deepEqual(linhas, [
    'Nova sessão',
    'VocêvejaTexto colado (2 linhas)2 imagens',
    'Orquestradorvou já',
    '2 açõesBash, c-delegate1 falhou',
    'Aviso: A3 entregou',
    'Aviso do compasso: Tarefa 1 acabou sem entregar: A1 sumiu',
    'Comando /model opus',
    'Conversa resumida para continuar',
    'Trabalho interrompido',
    'OrquestradorAPI Error',
    'Vocêe os testesNa fila',
  ]);
  assert.deepEqual(t.ver('p-erro'), ['API Error']);
  const [colado, acoes] = t.classe('conversa-abre');
  for (const d of [colado, acoes]) {
    d.open = true;
    (d.ontoggle as () => void)();
  }
  assert.match(colado.textContent, /a\nb$/);
  assert.match(acoes.textContent, /Bash Roda os testes falhouc-delegate/);
});

test('recusa porque ainda não é a hora não é falha, e a ação não passa por feita', () => {
  const t = conectada([item('uso', { id: 'u1', nome: 'mcp__compasso-dev__c-plan' })]);
  t.pagina('novos', [item('uso-fim', { id: 'u1', espera: true })]);
  assert.deepEqual(t.ver('conversa-falha'), []);
  const [acoes] = t.classe('conversa-abre');
  assert.match(acoes.textContent, /1 açãoc-plan1 ainda não feita/);
  acoes.open = true;
  (acoes.ontoggle as () => void)();
  assert.match(acoes.textContent, /c-plan {2}ainda não feita/);
});

test('ações abertas continuam abertas, e com o foco, quando chega mais uma', () => {
  const t = conectada([item('uso', { id: 'u1', nome: 'Read' })]);
  const [d] = t.classe('conversa-abre');
  d.open = true;
  (d.ontoggle as () => void)();
  d.children[0].focus();
  t.pagina('novos', [item('uso', { id: 'u2', nome: 'Edit' })], { ocupado: true });
  const [novo] = t.classe('conversa-abre');
  assert.notEqual(novo, d);
  assert.ok(novo.open);
  assert.match(novo.textContent, /2 ações.*ReadEdit|Read.*Edit/);
  assert.equal(ativo, novo.children[0]);
});

test('texto hostil, em qualquer campo, não cria elemento nem vira HTML', () => {
  const ruim = '<img src=x onerror=alert(1)><script>alert(1)</script>';
  const campos = { texto: ruim, nome: ruim, resumo: ruim, colado: [ruim] };
  criados.clear();
  const tipos: ItemConversa['tipo'][] = [
    'dono',
    'fila',
    'resposta',
    'uso',
    'aviso',
    'resumo',
    'nova-sessao',
    'comando',
  ];
  const t = conectada([...tipos.map(x => item(x, campos)), item('tipo-novo' as 'aviso', campos)]);
  t.tela.mostrar(missao('M1', 'o1', { precisa: true, pergunta: ruim }));
  assert.deepEqual(
    t.ver('conversa-pergunta').map(x => x.includes(ruim)),
    [true],
  );
  for (const tag of ['img', 'script', 'a', 'iframe', 'style']) assert.ok(!criados.has(tag), tag);
  assert.ok(t.raiz.textContent.includes(ruim));
});

test('item repetido é descartado; uso e uso-fim com o mesmo id, não', () => {
  const a = item('resposta', { texto: 'um' });
  const u = item('uso', { id: 'u', nome: 'Bash' });
  const t = conectada([a, u]);
  t.pagina('novos', [a, u, item('uso-fim', { id: 'u', erro: true }), item('resposta', { texto: 'dois' })]);
  assert.deepEqual(
    t.lista.children.map(e => e.textContent.replace(/\d\d:\d\d/, '')),
    ['Orquestradorum', '1 açãoBash1 falhou', 'dois'],
  );
});

test('página de outro agente é ignorada', () => {
  const t = conectada([item('resposta', { texto: 'um' })]);
  t.pagina('novos', [item('resposta', { texto: 'dele' })], {}, 'o9');
  assert.equal(t.lista.children.length, 1);
});

test('hora de outro dia leva a data', () => {
  const { hora: ler } = app.LinhasDaConversa;
  const meioDia = new Date(2026, 11, 22, 12, 5).getTime();
  assert.equal(ler(meioDia, meioDia), '12:05');
  assert.equal(ler(new Date(2026, 11, 21, 9, 0).getTime(), meioDia), '21/12 09:00');
  assert.equal(ler('', meioDia), '');
});

// ---------- a fila ----------

test('a mensagem na fila vira mensagem, uma por vez, mesmo com texto igual', () => {
  const colado = ['x\ny'];
  const t = conectada([item('fila', { texto: 'sim' }), item('fila', { texto: 'sim' })], { ocupado: true });
  assert.deepEqual(t.ver('conversa-situacao'), ['Na fila', 'Na fila']);
  t.pagina('novos', [item('dono', { texto: 'sim' })], { ocupado: true });
  assert.deepEqual(t.ver('conversa-situacao'), ['Na fila']);
  assert.equal(t.lista.children.length, 2);
  t.pagina('novos', [item('fila', { texto: '/compact  já' }), item('fila', { texto: '[Texto colado 1]', colado })], {
    ocupado: true,
  });
  t.pagina(
    'novos',
    [item('comando', { nome: '/compact', texto: 'já' }), item('dono', { texto: '[Texto colado 1]', colado })],
    { ocupado: true },
  );
  assert.deepEqual(t.ver('conversa-situacao'), ['Na fila']);
});

test('parado e sem a entrega, a mensagem sai da fila só depois do prazo', () => {
  const t = conectada([item('fila', { texto: 'e isto' })], { ocupado: true });
  t.pagina('situacao', []);
  mock.timers.tick(4000);
  assert.equal(t.lista.children.length, 1);
  t.pagina('situacao', [], { ocupado: true }); // voltou a trabalhar: o prazo não vale mais
  mock.timers.tick(9000);
  assert.equal(t.lista.children.length, 1);
  t.pagina('situacao', []);
  mock.timers.tick(5000);
  assert.equal(t.lista.children.length, 0);
});

// ---------- enviar ----------

test('Enter envia, Shift+Enter e a composição de acento não', () => {
  const t = conectada();
  t.escrever('oi');
  assert.equal(t.tecla('Enter', { shiftKey: true }), false);
  assert.equal(t.tecla('Enter', { isComposing: true }), false);
  assert.equal(t.enviados().length, 0);
  assert.equal(t.tecla('Enter'), true);
  assert.deepEqual(t.enviados()[0].slice(2), ['o1', [{ texto: 'oi' }]]);
  assert.equal(t.texto.value, '');
  t.tecla('Enter'); // caixa vazia
  assert.equal(t.enviados().length, 1);
});

test('envio que confirma: "Enviando…" até a mensagem aparecer, sem repetir', () => {
  const t = conectada();
  t.escrever('roda  os\ntestes');
  t.tecla('Enter');
  const n = t.enviados()[0][1] as number;
  assert.deepEqual(t.ver('conversa-situacao'), ['Enviando…']);
  t.envio(n, 'enviada');
  assert.deepEqual(t.ver('conversa-situacao'), []);
  assert.equal(t.lista.children.length, 1);
  t.pagina('novos', [item('dono', { texto: 'roda os testes', em: hora(1) })]);
  assert.equal(t.lista.children.length, 1);
  assert.equal(guardado.size, 0);
});

test('a mensagem pode aparecer antes da confirmação, ou com o texto escrito de outro jeito', () => {
  const t = conectada();
  t.escrever('um');
  t.tecla('Enter');
  t.pagina('novos', [item('dono', { texto: 'um', em: hora(1) })]);
  t.envio(t.enviados()[0][1] as number, 'enviada');
  assert.equal(t.lista.children.length, 1);
  t.escrever('dois');
  t.tecla('Enter');
  t.envio(t.enviados()[1][1] as number, 'na-fila');
  assert.deepEqual(t.ver('conversa-situacao'), ['Na fila']);
  t.pagina('novos', [item('fila', { texto: 'DOIS', em: hora(2) })], { ocupado: true });
  assert.equal(t.lista.children.length, 2);
});

test('mensagem antiga com o mesmo texto não tira a que acabou de sair', () => {
  const t = conectada();
  t.escrever('sim');
  t.tecla('Enter');
  t.pagina('novos', [item('dono', { texto: 'sim', em: hora(-60) })]);
  assert.equal(t.lista.children.length, 2);
});

test('envio não confirmado fica à vista, com as saídas, e some se a mensagem aparecer', async () => {
  const t = conectada();
  t.escrever('um');
  t.tecla('Enter');
  t.envio(t.enviados()[0][1] as number, 'sem-confirmacao');
  assert.deepEqual(t.ver('conversa-situacao'), ['Não confirmei o envio. Veja no terminal.']);
  t.clicar('Ver no terminal');
  assert.deepEqual(t.pedidos.at(-1), ['terminal', 'o1']);
  t.clicar('Copiar');
  await Promise.resolve();
  assert.deepEqual(copiados, ['um']);
  t.pagina('novos', [item('dono', { texto: 'um', em: hora(8) })]);
  assert.equal(t.lista.children.length, 1);
  t.escrever('/compact');
  t.tecla('Enter');
  t.envio(t.enviados()[1][1] as number, 'no-terminal', 'comando');
  assert.match(t.ver('conversa-situacao')[0], /^O comando está escrito no terminal/);
  t.clicar('Tirar daqui');
  assert.equal(t.lista.children.length, 1);
  assert.equal(t.enviados().length, 2, 'nada foi reenviado');
});

test('envio recusado: o texto e os colados voltam para a caixa, antes do que já se escreveu', () => {
  const t = conectada();
  t.colar('l\n'.repeat(5));
  t.escrever(`${t.texto.value} veja`);
  t.tecla('Enter');
  t.escrever('outra');
  t.envio(t.enviados()[0][1] as number, 'recusada', 'digitado');
  assert.equal(t.texto.value, '[Texto colado 1] veja\noutra');
  assert.deepEqual(t.ver('conversa-recado'), [`${app.CaixaDaConversa.frase('recusada', 'digitado')}Ver no terminal`]);
  assert.equal(t.lista.children.length, 0);
  t.tecla('Enter');
  assert.deepEqual(t.enviados()[1][3], [{ texto: 'l\n'.repeat(5), colado: true }, { texto: ' veja\noutra' }]);
  assert.deepEqual(t.ver('conversa-recado'), ['']);
});

test('todo motivo do contrato tem frase, e o desconhecido fica com a da situação', () => {
  const { frase } = app.CaixaDaConversa;
  const recusas = [
    'vazia',
    'comando-windows',
    'imagem',
    'pergunta',
    'incerto',
    'digitado',
    'abrindo',
    'fechado',
    'servidor',
  ];
  for (const m of [...recusas, 'servidor-antigo']) assert.notEqual(frase('recusada', m), frase('recusada', ''), m);
  for (const m of ['comando', 'pergunta', 'incerto', 'digitado', 'servidor'])
    assert.notEqual(frase('no-terminal', m), frase('no-terminal', ''));
  assert.equal(frase('recusada', 'incerto'), 'Não sei se há uma pergunta aberta. Veja o terminal antes de enviar.');
  assert.equal(frase('recusada', 'novidade'), 'Não enviei a mensagem. Ela continua aqui.');
  assert.equal(frase('novidade', ''), 'Não confirmei o envio. Veja no terminal.');
});

test('números de envio não se repetem, nem no mesmo instante nem depois da recarga', () => {
  const enviar = (t: ReturnType<typeof abrir>) => {
    t.escrever('x');
    t.tecla('Enter');
    return t.enviados().at(-1)![1] as number;
  };
  const t = conectada();
  const ns = [enviar(t), enviar(t), enviar(t)];
  mock.timers.tick(10);
  ns.push(enviar(conectada()));
  assert.equal(new Set(ns).size, 4);
});

test('mensagem acima do limite não sai e diz quanto sobra', () => {
  assert.equal(app.CaixaDaConversa.MAX_LETRAS, MAX_MENSAGEM);
  const t = conectada();
  t.escrever('a'.repeat(MAX_MENSAGEM + 5));
  t.tecla('Enter');
  assert.equal(t.enviados().length, 0);
  assert.match(t.ver('conversa-recado')[0], /passa do limite em 5 letras/);
  t.escrever('a'.repeat(MAX_MENSAGEM));
  t.tecla('Enter');
  assert.equal(t.enviados().length, 1);
});

test('textos colados demais para uma mensagem: avisa em vez de perder', () => {
  const t = conectada();
  t.colar('l\n'.repeat(5));
  t.escrever('[Texto colado 1] '.repeat(51));
  t.tecla('Enter');
  assert.equal(t.enviados().length, 0);
  assert.match(t.ver('conversa-recado')[0], /Mande em duas/);
});

// ---------- colar ----------

test('só texto grande colado vira bloco; ele vai marcado e no lugar certo', () => {
  const t = conectada();
  assert.equal(t.colar('a\nb\nc'), false);
  assert.equal(t.colar('x'.repeat(800)), false);
  t.escrever('antes ');
  assert.equal(t.colar('1\r\n2\r\n3\r\n4'), true);
  assert.equal(t.texto.value, 'antes [Texto colado 1]');
  assert.deepEqual(t.ver('conversa-colados'), ['Texto colado 1 (4 linhas)']);
  t.colar('y'.repeat(801));
  t.escrever(`${t.texto.value} depois`);
  t.clicar('Tirar texto colado 2');
  t.tecla('Enter');
  assert.deepEqual(t.enviados()[0][3], [
    { texto: 'antes ' },
    { texto: '1\n2\n3\n4', colado: true },
    { texto: ' depois' },
  ]);
  assert.deepEqual(t.ver('conversa-colados'), []);
});

test('marca escrita à mão, sem colado, vai como texto', () => {
  assert.deepEqual(app.CaixaDaConversa.emPartes('a [Texto colado 7] b', new Map()), [
    { texto: 'a [Texto colado 7] b' },
  ]);
});

// ---------- o rascunho ----------

test('o rascunho sobrevive a trocar de vista, de missão e a recarregar', () => {
  const t = conectada();
  t.colar('l\n'.repeat(5));
  t.escrever(`${t.texto.value} e isto`);
  t.tela.ocultar();
  assert.deepEqual(t.pedidos.at(-1), ['fechar']);
  t.tela.mostrar(missao('M2', 'o2'));
  assert.equal(t.texto.value, '');
  t.escrever('da M2');
  t.tela.mostrar(missao());
  assert.equal(t.texto.value, '[Texto colado 1] e isto');
  const nova = conectada();
  assert.equal(nova.texto.value, '[Texto colado 1] e isto');
  assert.deepEqual(nova.ver('conversa-colados'), ['Texto colado 1 (5 linhas)']);
  nova.tecla('Enter');
  assert.equal(nova.enviados()[0][3] instanceof Array, true);
  nova.tela.mostrar(missao('M2', 'o2'));
  assert.equal(nova.texto.value, 'da M2');
});

test('recarregar durante o envio não some com a mensagem', () => {
  const t = conectada();
  t.escrever('um');
  t.tecla('Enter');
  const nova = abrir();
  nova.tela.mostrar(missao());
  nova.pagina('inicio', []);
  assert.match(nova.ver('conversa-situacao')[0], /^A tela recarregou durante o envio/);
  nova.pagina('inicio', [item('dono', { texto: 'um', em: hora(1) })]);
  assert.equal(nova.lista.children.length, 1);
});

test('resposta de envio que chega com outra missão à vista vale para a missão dela', () => {
  const t = conectada();
  t.escrever('um');
  t.tecla('Enter');
  t.tela.mostrar(missao('M2', 'o2'));
  t.envio(t.enviados()[0][1] as number, 'recusada', 'fechado');
  assert.equal(t.texto.value, '');
  t.tela.mostrar(missao());
  assert.equal(t.texto.value, 'um');
});

test('rascunho guardado estragado não impede a tela de abrir; sem espaço, ela avisa', () => {
  mock.method(console, 'error', () => {});
  guardado.set('compasso.conversa.M1', '{"texto":');
  const t = conectada();
  assert.equal(t.texto.value, '');
  cheio = true;
  t.escrever('x');
  assert.match(t.ver('conversa-recado')[0], /grande demais para guardar/);
  t.tecla('Enter');
  assert.equal(t.enviados().length, 1);
});

// ---------- a rolagem ----------

const muitas = (n: number) => Array.from({ length: n }, (_, i) => item('dono', { texto: `m${i}` }));
/** A que distância do alto da área visível está a linha com este texto. */
const onde = (t: ReturnType<typeof abrir>, texto: string) =>
  t.lista.children.find(e => e.textContent.endsWith(texto))!.offsetTop - t.rolagem.scrollTop;
const noFim = (t: ReturnType<typeof abrir>) =>
  assert.equal(t.rolagem.scrollTop, t.rolagem.scrollHeight - t.rolagem.clientHeight);

test('no fim, acompanha o que chega; lendo acima, nada sai do lugar e o botão leva ao fim', () => {
  const t = conectada(muitas(40));
  noFim(t);
  t.pagina('novos', [item('dono', { texto: 'n1' })]);
  noFim(t);
  assert.equal(t.botao('Voltar ao fim'), undefined);
  t.rolar(1000);
  assert.ok(t.botao('Voltar ao fim'));
  const antes = onde(t, 'm20');
  t.pagina('novos', [item('resposta', { texto: 'n2' })]);
  assert.equal(onde(t, 'm20'), antes);
  t.clicar('Ver mensagem nova');
  noFim(t);
  assert.equal(t.botao('Voltar ao fim'), undefined);
  assert.equal(ativo, t.rolagem, 'o foco não some com o botão');
});

test('as antigas entram sem pular, uma busca por vez, até o começo', () => {
  const t = conectada(muitas(40), { antes: 'p1' });
  const buscas = () => t.pedidos.filter(p => p[0] === 'antes');
  assert.equal(buscas().length, 0);
  t.rolar(100);
  t.rolar(90);
  assert.deepEqual(buscas(), [['antes', 'o1', 'p1']]);
  assert.match(t.raiz.textContent, /Carregando as mensagens antigas…/);
  const antes = onde(t, 'm3');
  t.pagina(
    'antigos',
    [item('uso', { nome: 'Read' }), ...'abcdefghij'.split('').map(x => item('dono', { texto: `antiga ${x}` }))],
    { antes: '' },
  );
  assert.equal(onde(t, 'm3'), antes);
  assert.equal(t.lista.children.length, 51);
  t.rolar(0);
  assert.equal(buscas().length, 1, 'chegou ao começo');
});

test('falha nas antigas: diz, não insiste sozinha e deixa tentar de novo', () => {
  const t = conectada(muitas(40), { antes: 'p1' });
  t.rolar(0);
  t.pagina('antigos', [], { antes: 'p1', aviso: 'falhou' });
  t.rolar(10);
  assert.equal(t.pedidos.filter(p => p[0] === 'antes').length, 1);
  assert.match(t.raiz.textContent, /Não consegui ler as mensagens antigas/);
  t.clicar('Tentar de novo');
  assert.equal(t.pedidos.filter(p => p[0] === 'antes').length, 2);
});

test('a página tem até 300 linhas, e rolar mostra as outras sem pular', () => {
  const t = conectada(muitas(700));
  assert.equal(t.lista.children.length, 300);
  for (let i = 0; i < 4; i++) {
    t.rolar(200);
    assert.ok(t.lista.children.length <= 300);
  }
  assert.ok(t.lista.textContent.includes('m0'));
  const antes = onde(t, 'm5');
  t.pagina('novos', muitas(3));
  assert.equal(onde(t, 'm5'), antes);
  for (let i = 0; i < 7; i++) t.rolar(1e9);
  noFim(t);
  assert.equal(t.lista.children.length, 300);
  assert.ok(!t.botao('Voltar ao fim'));
});

test('o que não mudou não é refeito: a seleção de texto fica', () => {
  const t = conectada(muitas(3));
  const antes = t.lista.children;
  t.pagina('novos', muitas(1));
  assert.deepEqual(
    t.lista.children.slice(0, 3).map((e, i) => e === antes[i]),
    [true, true, true],
  );
});

// ---------- o aviso de que há texto por enviar ----------

test('conta ao lado principal se a caixa tem o que enviar, sem o texto, e de novo depois de recarregar', () => {
  const rascunhos = (t: ReturnType<typeof abrir>) => t.pedidos.filter(p => p[0] === 'rascunho').map(p => p.slice(1));
  const t = conectada();
  t.escrever('o');
  t.escrever('  ');
  t.escrever('oi');
  t.tecla('Enter');
  assert.deepEqual(rascunhos(t), [
    ['M1', true],
    ['M1', false],
    ['M1', true],
    ['M1', false],
  ]);
  // recusada, a mensagem volta para a caixa
  t.envio(t.enviados()[0][1] as number, 'recusada', 'servidor');
  assert.deepEqual(rascunhos(t).at(-1), ['M1', true]);
  const outra = conectada();
  assert.deepEqual(rascunhos(outra), [['M1', true]]); // a tela nova lê o rascunho guardado
});

// ---------- trabalhando, pergunta e estados ----------

test('trabalhando: conta desde a última mensagem, e Interromper espera ele parar', () => {
  const t = conectada([item('dono', { texto: 'x', em: hora(-5) })], { ocupado: true });
  assert.match(t.ver('conversa-trabalho')[0], /^Trabalhandohá 5 s/);
  mock.timers.tick(7000);
  assert.match(t.ver('conversa-trabalho')[0], /há 12 s/);
  mock.timers.tick(60000);
  assert.match(t.ver('conversa-trabalho')[0], /há 1 min/);
  t.botao('Interromper')!.focus();
  t.clicar('Interromper');
  t.clicar('Interrompendo…');
  assert.equal(t.pedidos.filter(p => p[0] === 'interromper').length, 1);
  mock.timers.tick(10000);
  assert.ok(t.botao('Interromper'), 'sem resposta, dá para tentar de novo');
  t.pagina('novos', [item('interrompida')]);
  assert.deepEqual(t.ver('conversa-trabalho'), []);
  assert.equal(ativo, t.texto, 'o foco não some com o botão');
});

test('pergunta aberta: aparece inteira, leva ao terminal e segura o envio sem perder o texto', () => {
  const t = conectada([], { ocupado: true });
  const longa = 'Qual banco? '.repeat(40).trim();
  t.tela.mostrar(missao('M1', 'o1', { precisa: true, pergunta: longa }));
  assert.ok(t.ver('conversa-pergunta')[0].includes(longa));
  assert.deepEqual(t.ver('conversa-trabalho'), []);
  t.clicar('Responder no terminal');
  assert.deepEqual(t.pedidos.at(-1), ['terminal', 'o1']);
  t.escrever('oi');
  t.tecla('Enter');
  assert.equal(t.enviados().length, 0);
  assert.equal(t.texto.value, 'oi');
  assert.match(t.ver('conversa-recado')[0], /^O orquestrador espera uma resposta sua/);
  t.tela.mostrar(missao());
  assert.deepEqual(t.ver('conversa-pergunta'), []);
  t.tecla('Enter');
  assert.equal(t.enviados().length, 1);
});

test('sem mensagens, a tela diz por quê', () => {
  const t = abrir();
  const diz = () => t.ver('conversa-estado')[0];
  t.tela.mostrar(undefined);
  assert.match(diz(), /^Abra uma missão/);
  assert.ok(t.texto.disabled);
  t.tela.mostrar(missao());
  assert.deepEqual(t.pedidos.at(-1), ['ver', 'o1']);
  assert.equal(diz(), 'Carregando a conversa…');
  t.pagina('situacao', [], { aviso: 'sem-servidor' });
  assert.equal(diz(), 'Sem contato com o servidor. Tentando de novo.');
  t.pagina('inicio', []);
  assert.match(diz(), /^Nenhuma mensagem ainda/);
  t.pagina('situacao', [], { aviso: 'sem-arquivo' });
  assert.match(diz(), /^Ainda não há conversa/);
  t.pagina('situacao', [], { aviso: 'formato' });
  assert.match(diz(), /nesta versão do Claude Code. Use os terminais.Ir para o terminal$/);
  t.pagina('situacao', [], { aviso: 'servidor-antigo' });
  assert.equal(diz(), 'Feche e abra o compasso para usar a conversa.');
  t.escrever('x');
  t.tecla('Enter');
  assert.equal(t.enviados().length, 0);
  assert.equal(t.texto.value, 'x');
});

test('queda no meio da conversa: as mensagens ficam e o aviso aparece perto da caixa', () => {
  const t = conectada([item('resposta', { texto: 'um' })]);
  t.pagina('situacao', [], { aviso: 'sem-servidor' });
  assert.equal(t.lista.children.length, 1);
  assert.deepEqual(t.ver('p-erro'), ['Sem contato com o servidor. Tentando de novo.']);
  t.pagina('situacao', []);
  assert.deepEqual(t.ver('p-erro'), []);
});

test('ponte antiga, ou lado principal que nunca responde: pede para reabrir o compasso', () => {
  const antiga = abrir(true);
  antiga.tela.mostrar(missao());
  assert.match(antiga.ver('conversa-estado')[0], /^Feche e abra o compasso/);
  const muda = abrir();
  muda.tela.mostrar(missao());
  mock.timers.tick(15000);
  assert.match(muda.ver('conversa-estado')[0], /^Feche e abra o compasso/);
});

test('chamar mostrar a cada estado não recomeça; oculta e de volta, sim, na mesma posição', () => {
  const itens = muitas(40);
  const t = conectada(itens);
  t.tela.mostrar(missao());
  assert.equal(t.pedidos.filter(p => p[0] === 'ver').length, 1);
  t.rolar(1000);
  const antes = onde(t, 'm20');
  t.tela.ocultar();
  t.tela.mostrar(missao());
  assert.equal(t.pedidos.filter(p => p[0] === 'ver').length, 2);
  t.pagina('inicio', itens);
  assert.equal(onde(t, 'm20'), antes);
});

test('de volta à conversa, as antigas já lidas e o ponto da leitura ficam, e o que chegou entra no fim', () => {
  const recentes = muitas(40);
  const antigas = Array.from({ length: 40 }, (_, i) => item('dono', { texto: `velha${i}` }));
  const t = conectada(recentes, { antes: 'p2' });
  t.rolar(0);
  t.pagina('antigos', antigas, { antes: 'p1' });
  t.rolar(1000);
  const antes = onde(t, 'velha20');
  t.rolar(0); // pede mais antigas, e sai antes da resposta
  t.rolar(1000);
  t.tela.ocultar();
  t.tela.mostrar(missao());
  t.pagina('inicio', [...recentes.slice(10), item('dono', { texto: 'nova' })], { antes: 'p3' });
  assert.equal(onde(t, 'velha20'), antes);
  assert.equal(t.lista.children.length, 81);
  assert.ok(t.lista.textContent.endsWith('nova'));
  t.rolar(0);
  assert.deepEqual(
    t.pedidos.filter(p => p[0] === 'antes').map(p => p[2]),
    ['p2', 'p1', 'p1'],
    'segue de onde as antigas pararam',
  );
});

test('orquestrador trocado na mesma missão: conversa nova, mesmo rascunho', () => {
  const t = conectada(muitas(2));
  t.escrever('meio');
  t.tela.mostrar(missao('M1', 'o7'));
  assert.equal(t.lista.children.length, 0);
  assert.equal(t.texto.value, 'meio');
  assert.deepEqual(t.pedidos.at(-1), ['ver', 'o7']);
});

test('o leitor de tela ouve a resposta nova, e não as antigas', () => {
  const t = conectada([item('resposta', { texto: 'velha' })], { antes: 'p' });
  const [dito] = t.raiz.todos().filter(e => e.attrs.role === 'status');
  assert.equal(dito.textContent, '');
  t.pagina('novos', [item('resposta', { texto: 'pronto' })]);
  assert.equal(dito.textContent, 'Orquestrador: pronto');
  t.pagina('antigos', [item('resposta', { texto: 'antiga' })]);
  assert.equal(dito.textContent, 'Orquestrador: pronto');
});

test('mensagem pronta para outra missão: vai ao orquestrador dela, e a recusada fica na caixa dela', () => {
  const t = abrir();
  t.tela.mostrar(missao());
  t.escrever('rascunho meu');
  const fins: string[][] = [];
  t.tela.mandar('M2', 'o2', 'Use o workflow "Teste rápido".', (...a) => fins.push(a));
  const [, n, id, partes] = t.enviados()[0];
  assert.deepEqual([id, partes], ['o2', [{ texto: 'Use o workflow "Teste rápido".' }]]);
  assert.equal(t.texto.value, 'rascunho meu'); // a caixa à vista não muda
  t.envio(n as number, 'recusada', 'abrindo');
  t.envio(n as number, 'recusada', 'abrindo'); // repetida não conta
  assert.deepEqual(fins, [['recusada', 'abrindo']]);
  t.tela.mostrar(missao('M2', 'o2'));
  assert.equal(t.texto.value, 'Use o workflow "Teste rápido".');
  // e a que nem chegou a sair entra na caixa à vista, antes do que já se escreveu
  t.tela.mostrar(missao());
  t.tela.deixar('M1', 'pedido', 'fechado');
  assert.equal(t.texto.value, 'pedido\nrascunho meu');
  assert.match(t.ver('conversa-recado').join(), /está fechado/);
});

test('copiar que o Windows recusa calado não diz "copiado"', async () => {
  const t = conectada();
  t.escrever('um');
  t.tecla('Enter');
  t.envio(t.enviados()[0][1] as number, 'sem-confirmacao');
  const recado = async () => {
    t.clicar('Copiar');
    await new Promise(setImmediate);
    return t.pedidos.at(-1);
  };
  assert.deepEqual(await recado(), ['avisar', 'copiado', 1500]);
  recusaCalada = true;
  const nao = 'Não consegui copiar. Selecione o texto e use Ctrl+C.';
  assert.deepEqual(await recado(), ['avisar', nao, 8000, 'erro']);
  recusaCalada = false;
});

test('pergunta aberta da missão: a faixa diz que o orquestrador chama, e a caixa continua enviando', () => {
  const t = conectada();
  const perguntas = [{ codigo: 'P1', texto: 'qual banco?', vence: '', por: '' }];
  t.tela.mostrar({ ...missao('M1', 'o1'), perguntas });
  assert.ok(t.ver('conversa-pergunta')[0].includes('qual banco?'));
  t.escrever('o de sempre');
  t.tecla('Enter');
  assert.equal(t.enviados().length, 1);
  t.tela.mostrar(missao('M1', 'o1'));
  assert.deepEqual(t.ver('conversa-pergunta'), []);
});
