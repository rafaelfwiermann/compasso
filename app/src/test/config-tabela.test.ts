// A página "Quem faz cada tarefa" de ponta a ponta, com um DOM de mentira (só o que ela usa) e uma ponte de mentira.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import type { LinhaTabela, PedidoTabela, RespostaTabela, TabelaTela } from '../comum/tabela';

let ativo: El | null = null;
const focar = (e: El) => void (ativo = e);
class El {
  attrs: Record<string, string> = {};
  childNodes: (El | string)[] = [];
  pai: El | null = null;
  value = '';
  innerHTML = '';
  inert = false;
  [k: string]: unknown;
  constructor(public tag: string) {}
  dataset = new Proxy({} as Record<string, string | undefined>, {
    get: (_, k) => this.attrs[`data-${String(k)}`],
    set: (_, k, v) => ((this.attrs[`data-${String(k)}`] = String(v)), true),
  });
  get className() {
    return this.attrs.class ?? '';
  }
  set className(v: string) {
    this.attrs.class = v;
  }
  get id() {
    return this.attrs.id ?? '';
  }
  set id(v: string) {
    this.attrs.id = v;
  }
  get hidden() {
    return 'hidden' in this.attrs;
  }
  set hidden(v: boolean) {
    this.toggleAttribute('hidden', v);
  }
  get disabled() {
    return 'disabled' in this.attrs;
  }
  set disabled(v: boolean) {
    this.toggleAttribute('disabled', v);
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  removeAttribute(k: string) {
    delete this.attrs[k];
  }
  toggleAttribute(k: string, sim: boolean) {
    if (sim) this.attrs[k] = '';
    else delete this.attrs[k];
  }
  hasChildNodes() {
    return this.childNodes.length > 0;
  }
  get children() {
    return this.childNodes.filter((n): n is El => n instanceof El);
  }
  append(...ns: (El | string)[]) {
    for (const n of ns) {
      if (n instanceof El) {
        n.remove();
        n.pai = this;
      }
      this.childNodes.push(n);
    }
  }
  before(n: El) {
    const p = this.pai!;
    n.pai = p;
    p.childNodes.splice(p.childNodes.indexOf(this), 0, n);
  }
  replaceChildren(...ns: (El | string)[]) {
    for (const c of this.children) c.pai = null;
    this.childNodes = [];
    this.append(...ns);
  }
  remove() {
    if (this.pai) this.pai.childNodes = this.pai.childNodes.filter(n => n !== this);
    this.pai = null;
  }
  get textContent(): string {
    return this.childNodes.map(n => (n instanceof El ? n.textContent : n)).join('');
  }
  set textContent(t: string) {
    this.replaceChildren(...(t ? [t] : []));
  }
  todos(): El[] {
    return this.children.flatMap(c => [c, ...c.todos()]);
  }
  /** Só ".classe", "[atributo]" e '[atributo="valor"]', separados por vírgula. */
  matches(seletor: string): boolean {
    return seletor.split(', ').some(s => {
      if (s[0] === '.') return this.className.split(' ').includes(s.slice(1));
      const [, k, v] = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(s)!;
      return k in this.attrs && (v === undefined || this.attrs[k] === v);
    });
  }
  querySelectorAll(seletor: string) {
    return this.todos().filter(e => e.matches(seletor));
  }
  querySelector(seletor: string) {
    return this.querySelectorAll(seletor)[0] ?? null;
  }
  closest(seletor: string): El | null {
    return this.matches(seletor) ? this : (this.pai?.closest(seletor) ?? null);
  }
  contains(e: El | null) {
    return !!e && (e === this || this.todos().includes(e));
  }
  scrollIntoView() {}
  focus() {
    if (!this.disabled && !this.hidden) focar(this);
  }
}

const documento = {
  createElement: (t: string) => new El(t),
  body: new El('body'),
  get activeElement() {
    return ativo;
  },
};
const guardado = (de: Map<string, string>) => ({
  getItem: (k: string) => de.get(k) ?? null,
  setItem: (k: string, v: string) => void de.set(k, v),
  removeItem: (k: string) => void de.delete(k),
});
const local = new Map<string, string>();
const sessao = new Map<string, string>();
const janelas: { titulo: string; acoes: { texto: string; fazer: () => unknown }[]; open?: boolean }[] = [];
let menu: { texto: string; fazer: () => void }[] = [];

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
/** Os scripts de verdade; só a janela e o menu, que são do navegador, viram listas. */
const montar = runInThisContext(`(function (window, document, ponte, janelas, aoMenu, setTimeout, clearTimeout) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas', 'abrir', 'tabela-regras', 'config-tabela-linha', 'config-tabela'].map(ler).join('\n')}
  const abrirJanela = (titulo, acoes) => {
    const j = { titulo, acoes, open: true, close: () => (j.open = false) };
    janelas.push(j);
    return j;
  };
  Pecas.janela = (titulo, corpo, acoes) => abrirJanela(titulo, acoes);
  Pecas.confirmar = (titulo, texto, acao, fazer) => abrirJanela(titulo, [{ texto: acao, fazer }]);
  Pecas.menu = (ancora, itens) => aoMenu(itens);
  return ConfigTabela; })`);

const linha = (id: string, titulo: string, mais: Partial<LinhaTabela> = {}): LinhaTabela => ({
  id,
  titulo,
  descricao: '',
  nao_e: '',
  exemplos: [],
  modelo: 'sonnet',
  effort: 'medium',
  skills: [],
  ...mais,
});
const vista = (versao: number, linhas: LinhaTabela[], mais: Partial<TabelaTela> = {}): TabelaTela => ({
  tabela: { versao, padrao: { cli: 'claude', modelo: 'sonnet', effort: 'medium', skills: [] }, linhas },
  avisos: {},
  copias: [],
  estragada: '',
  ...mais,
});

function abrir({ ponteAntiga = false } = {}) {
  const pedidos: PedidoTabela[] = [];
  const sumiu: boolean[] = [];
  const prazos: (() => void)[] = [];
  let receber: (r: RespostaTabela | null) => void = () => {};
  const ponte = ponteAntiga
    ? {}
    : {
        // o que a tela manda tem de passar na validação de verdade
        tabela: (p: PedidoTabela) => pedidos.push(validar('tabela', [JSON.parse(JSON.stringify(p))])[0]),
        aoTabela: (f: typeof receber) => (receber = f),
      };
  const janela = { localStorage: guardado(local), sessionStorage: guardado(sessao) };
  const Config = montar(
    janela,
    documento,
    ponte,
    janelas,
    (i: typeof menu) => (menu = i),
    (f: () => void) => prazos.push(f),
    () => {},
  ) as typeof ConfigTabela;
  const falhas: string[] = [];
  const p = Config.criar(
    s => sumiu.push(s),
    f => falhas.push(f),
  );
  const raiz = p.pagina[0] as unknown as El;
  const visivel = (e: El): boolean => !e.hidden && (!e.pai || visivel(e.pai));
  const k = (chave: string) => raiz.todos().find(e => e.dataset.k === chave);
  const botao = (texto: string) => raiz.todos().find(e => e.tag === 'button' && visivel(e) && e.textContent === texto);
  const apertar = (e: El | undefined) => {
    assert.ok(e && !e.disabled, 'o botão existe e está ligado');
    e.focus();
    (e.onclick as () => void)();
  };
  return {
    categoria: Config.categoria,
    p,
    pedidos,
    sumiu,
    falhas,
    prazos,
    k,
    botao,
    apertar,
    responder: (r: RespostaTabela | null) => receber(r),
    ok: (pedido: PedidoTabela['tipo'], t: TabelaTela) => receber({ pedido, ok: t }),
    recusar: (erro: string, mudou = false) => receber({ pedido: 'salvar', erro, mudou }),
    digitar: (chave: string, valor: string) => {
      const e = k(chave)!;
      ativo = e;
      e.value = valor;
      (e.oninput as (ev: object) => void)({ target: e });
    },
    texto: (seletor: string) =>
      raiz
        .querySelectorAll(seletor)
        .filter(visivel)
        .map(e => e.textContent)
        .join('|'),
    situacao: () => raiz.querySelector('.tabela-barra')!.querySelector('[role="status"]')!.textContent,
    falhou: () => raiz.querySelector('.tabela-barra')!.querySelector('[role="alert"]')!.textContent,
    nomes: () => raiz.querySelectorAll('.tabela-nome').map(e => e.children[0].textContent),
    menuDe: (id: string, texto: string) => {
      apertar(k(`mais:${id}`));
      menu.find(i => i.texto === texto)!.fazer();
    },
  };
}
type Tela = ReturnType<typeof abrir>;
function comTabela(...linhas: LinhaTabela[]): Tela {
  const t = abrir();
  t.p.ler();
  t.ok('ler', vista(4, linhas));
  return t;
}
beforeEach(() => {
  local.clear();
  sessao.clear();
  janelas.length = 0;
  ativo = null;
});

test('a categoria só aparece quando o servidor tem a tabela', () => {
  const nova = abrir();
  assert.equal(nova.categoria.oculta, true);
  nova.p.ler();
  nova.ok('ler', vista(0, []));
  assert.deepEqual([nova.categoria.oculta, nova.sumiu], [false, [false]]);
  const antiga = abrir();
  antiga.p.ler();
  antiga.responder(null); // servidor sem a rota
  assert.equal(antiga.categoria.oculta, true);
  const muda = abrir(); // lado principal antigo: ninguém responde
  muda.p.ler();
  muda.prazos.forEach(f => f());
  assert.equal(muda.categoria.oculta, true);
  sessao.set('compasso.config.categoria', 'tabela');
  const preload = abrir({ ponteAntiga: true });
  assert.doesNotThrow(() => preload.p.ler());
  assert.equal(preload.categoria.oculta, true);
});

test('depois da recarga na própria página ela espera a resposta, e o servidor antigo a tira', () => {
  sessao.set('compasso.config.categoria', 'tabela');
  const t = abrir();
  assert.equal(t.categoria.oculta, false);
  t.p.ler();
  t.responder(null);
  assert.deepEqual([t.categoria.oculta, t.sumiu], [true, [true]]);
});

test('vazia: diz quem escolhe, e o exemplo só preenche a tela', () => {
  const t = comTabela();
  assert.match(t.texto('.tabela-vazia'), /Hoje o orquestrador escolhe/);
  assert.ok(t.botao('Nova linha'));
  t.apertar(t.botao('Usar um exemplo'));
  assert.deepEqual(t.nomes(), ['Procurar e listar', 'Mudança com caminho pronto', 'Construir ou consertar']);
  assert.equal(t.pedidos.length, 1); // só a leitura
  assert.equal(t.botao('Usar um exemplo'), undefined);
  t.apertar(t.botao('Salvar'));
  const p = t.pedidos[1] as Extract<PedidoTabela, { tipo: 'salvar' }>;
  assert.deepEqual(
    [p.tipo, p.tabela.versao, p.tabela.linhas.map(l => l.id)],
    ['salvar', 4, [undefined, undefined, undefined]],
  );
});

test('digitar mostra o que falta salvar; salvar manda tudo, e o que a tela não mostra vai junto', () => {
  const t = comTabela(linha('a', 'A', { conta: 'segunda', cli: 'claude' }), linha('b', 'B'));
  assert.equal(t.botao('Salvar'), undefined);
  t.apertar(t.k('abre:a'));
  t.digitar('titulo:a', 'Outro');
  t.digitar('descricao:a', 'duas\nlinhas');
  assert.equal(t.situacao(), 'Falta salvar: A (nome, o que é)');
  assert.deepEqual(t.nomes(), ['Outro', 'B']);
  t.apertar(t.botao('Salvar'));
  assert.equal(t.botao('Salvando…')!.getAttribute('aria-disabled'), 'true');
  t.apertar(t.botao('Salvando…')); // o segundo clique não manda de novo
  assert.equal(t.pedidos.length, 2);
  const { tabela } = t.pedidos[1] as Extract<PedidoTabela, { tipo: 'salvar' }>;
  assert.deepEqual(
    tabela.linhas[0],
    linha('a', 'Outro', { descricao: 'duas linhas', conta: 'segunda', cli: 'claude' }),
  );
  t.ok('salvar', vista(5, [linha('a', 'Outro'), linha('b', 'B')]));
  assert.match(t.situacao(), /^Salvo\./);
  assert.equal(t.botao('Salvar'), undefined);
  assert.equal(ativo?.textContent, 'Nova linha'); // o botão sumiu com o foco nele
});

test('modelo e esforço: só os do servidor, mais o que já estava escrito no arquivo', () => {
  const t = comTabela(linha('a', 'A', { modelo: 'claude-opus-4', effort: undefined }));
  t.apertar(t.k('abre:a'));
  const valores = (k: string) => t.k(k)!.children.map(o => `${o.value}=${o.textContent}`);
  assert.deepEqual(valores('modelo:a'), [
    'claude-opus-4=claude-opus-4',
    'fable=Fable',
    'opus=Opus',
    'sonnet=Sonnet',
    'haiku=Haiku',
  ]);
  assert.deepEqual(valores('effort:a').slice(0, 2), ['=Padrão (médio)', 'low=baixo']);
  assert.match(t.texto('.tabela-abre'), /claude-opus-4.*médio/);
});

test('400: a recusa abre a linha, aparece no campo com o foco, e some ao corrigir', () => {
  const t = comTabela(linha('a', 'A'), linha('b', 'B'));
  t.menuDe('b', 'Subir');
  t.apertar(t.botao('Salvar'));
  t.recusar('linha 1 (B): skills: a skill x não está nesta máquina');
  assert.equal(ativo?.dataset.k, 'skills:b');
  assert.equal(ativo!.getAttribute('aria-invalid'), 'true');
  assert.match(t.texto('.p-campo'), /A skill x não está neste computador/);
  assert.match(t.falhou(), /veja a linha marcada/);
  assert.equal(t.situacao(), 'Falta salvar: ordem das linhas');
  const e = t.k('skills:b')!;
  e.value = 'y';
  (e.onchange as () => void)();
  assert.deepEqual([e.getAttribute('aria-invalid'), t.falhou()], [null, '']);
  assert.doesNotMatch(t.texto('.p-campo'), /não está neste computador/);
});

test('409: relê sozinha, não perde o que foi digitado e junta com a da outra janela', () => {
  const t = comTabela(linha('a', 'A'), linha('b', 'B'));
  t.apertar(t.k('abre:a'));
  t.digitar('titulo:a', 'A minha');
  t.apertar(t.botao('Salvar'));
  t.recusar('a tabela mudou desde que você leu', true);
  assert.equal(t.pedidos.at(-1)!.tipo, 'ler');
  t.ok('ler', vista(5, [linha('a', 'A'), linha('b', 'B dela')]));
  assert.match(t.situacao(), /^Outra janela salvou.*A \(nome\)$/);
  assert.equal(t.botao('Salvar'), undefined);
  assert.deepEqual(t.nomes(), ['A minha', 'B']);
  t.apertar(t.botao('Recarregar'));
  assert.deepEqual(t.nomes(), ['A minha', 'B dela']);
  t.apertar(t.botao('Salvar'));
  const { tabela } = t.pedidos.at(-1) as Extract<PedidoTabela, { tipo: 'salvar' }>;
  assert.deepEqual([tabela.versao, tabela.linhas.map(l => l.titulo)], [5, ['A minha', 'B dela']]);
});

test('sair com algo por salvar pergunta: salvar, descartar ou ficar', () => {
  const t = comTabela(linha('a', 'A'));
  let saiu = 0;
  const sair = () => t.p.segurar(() => saiu++);
  assert.equal(sair(), false);
  t.menuDe('a', 'Duplicar');
  assert.equal(sair(), true);
  assert.equal(saiu, 0); // "Continuar aqui" não chama nada
  const acao = (texto: string) =>
    janelas
      .at(-1)!
      .acoes.find(a => a.texto === texto)!
      .fazer();
  acao('Salvar');
  t.recusar('linha 2 (A (cópia)): título: ruim');
  assert.equal(saiu, 0); // recusado: fica na página
  sair();
  acao('Salvar');
  t.ok('salvar', vista(5, [linha('a', 'A'), linha('a-2', 'A (cópia)')]));
  assert.equal(saiu, 1);
  t.menuDe('a', 'Apagar a linha');
  sair();
  acao('Descartar');
  t.prazos.at(-1)!();
  assert.deepEqual([saiu, t.nomes()], [2, ['A', 'A (cópia)']]);
});

test('o rascunho volta depois da recarga; se a tabela mudou nesse meio, avisa', () => {
  const antes = comTabela(linha('a', 'A'));
  antes.menuDe('a', 'Duplicar');
  const igual = comTabela(linha('a', 'A'));
  assert.deepEqual(igual.nomes(), ['A', 'A (cópia)']);
  assert.ok(igual.botao('Salvar'));
  const outra = comTabela(linha('a', 'A dela'));
  assert.match(outra.situacao(), /^Outra janela/);
  assert.deepEqual(outra.nomes(), ['A', 'A (cópia)']);
  outra.apertar(outra.botao('Descartar'));
  janelas.at(-1)!.acoes[0].fazer();
  assert.deepEqual([outra.nomes(), local.size], [['A dela'], 0]);
});

test('histórico e desfazer: voltam pelo id, e ficam parados com algo por salvar', () => {
  const t = abrir();
  t.p.ler();
  const copias = [
    { id: '00000002', quando: '2026-12-23T10:00:00Z', linhas: 2 },
    { id: '00000001', quando: '2026-12-22T10:00:00Z', linhas: 0 },
  ];
  t.ok('ler', vista(2, [linha('a', 'A')], { copias }));
  t.apertar(t.botao('Histórico'));
  assert.match(t.texto('.p-linha'), /2 linhasValeu até .*\|VaziaValeu até /);
  t.menuDe('a', 'Duplicar');
  assert.ok(t.botao('Desfazer a última mudança')!.disabled && t.k('copia:00000001')!.disabled);
  t.menuDe('nova:1', 'Apagar a linha');
  t.apertar(t.k('copia:00000001'));
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'desfazer', versao: 2, id: '00000001' });
  t.ok('desfazer', vista(3, [], { copias: [{ ...copias[0], id: '00000003', linhas: 1 }, ...copias] }));
  t.apertar(t.botao('Desfazer a última mudança')); // desfaz o desfazer
  assert.deepEqual(t.pedidos.at(-1), { tipo: 'desfazer', versao: 3, id: '00000003' });
});

test('arquivo estragado e skill que sumiu aparecem, com o que fazer', () => {
  const t = abrir();
  t.p.ler();
  t.ok('ler', vista(0, [], { estragada: 'quem-faz.json estragado: fim inesperado' }));
  assert.match(t.texto('.p-erro'), /estragado.*guarda o estragado ao lado.*fim inesperado/);
  const avisos = { a: ['a skill x (linha) não está nesta máquina; o ajudante abre sem ela'] };
  t.p.ler();
  t.ok('ler', vista(1, [linha('a', 'A', { skills: ['x'] })], { avisos }));
  assert.match(t.texto('.tabela-avisos'), /Tire-a da linha ou instale-a de novo/);
  t.apertar(t.k('abre:a'));
  const tirar = t.k('skills:a')!.pai!.todos();
  t.apertar(tirar.find(e => e.getAttribute('aria-label') === 'Tirar x'));
  assert.equal(t.texto('.tabela-avisos'), '');
  assert.equal(t.situacao(), 'Falta salvar: A (skills)');
});

test('servidor fora do ar: diz, e tentar de novo relê', () => {
  const t = abrir();
  t.p.ler();
  t.responder({ pedido: 'ler', erro: 'O servidor do compasso não respondeu. Tente de novo.', mudou: false });
  assert.match(t.falhou(), /não respondeu/);
  t.apertar(t.botao('Tentar de novo'));
  t.ok('ler', vista(1, [linha('a', 'A')]));
  assert.deepEqual([t.falhou(), t.nomes()], ['', ['A']]);
});

test('com 30 linhas não dá para criar mais, e a tela diz por quê', () => {
  const t = comTabela(...Array.from({ length: 30 }, (_, i) => linha(`l${i}`, `L${i}`)));
  assert.ok(t.botao('Nova linha')!.disabled);
  assert.match(t.texto('.p-ajuda'), /até 30 linhas/);
  t.apertar(t.k('mais:l0'));
  assert.deepEqual(
    menu.map(i => i.texto),
    ['Descer', 'Apagar a linha'],
  );
});

test('sair com o Salvar a caminho não pergunta; recusado, avisa, volta a perguntar e nada se perde', () => {
  const t = comTabela(linha('a', 'A'));
  t.menuDe('a', 'Duplicar');
  t.apertar(t.botao('Salvar'));
  let saiu = 0;
  assert.equal(
    t.p.segurar(() => saiu++),
    false,
  );
  assert.equal(janelas.length, 0);
  t.recusar('o disco está cheio');
  assert.deepEqual(t.falhas, ['A tabela não foi salva: o disco está cheio']);
  assert.deepEqual(t.nomes(), ['A', 'A (cópia)']);
  assert.equal(
    t.p.segurar(() => saiu++),
    true,
  );
  assert.equal(saiu, 0);
});

test('a pergunta que perdeu o sentido se fecha sozinha e segue para onde se ia', () => {
  const t = comTabela(linha('a', 'A'));
  t.menuDe('a', 'Duplicar');
  let saiu = 0;
  t.p.segurar(() => saiu++);
  t.p.ler();
  t.responder(null); // o servidor voltou sem a tabela: não há mais o que salvar
  assert.equal(janelas.at(-1)!.open, false);
  t.prazos.at(-1)!();
  assert.equal(saiu, 1);
});
