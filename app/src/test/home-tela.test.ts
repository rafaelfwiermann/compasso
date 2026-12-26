// A Home, as abas da barra e a pergunta de fechar projeto: as contas e, num DOM de mentira, o que o dono vê e o que é pedido
// ao lado principal, inclusive ao antigo. Medida, foco e contraste de verdade se conferem na página.
import { mock, test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { AvisoFechar } from '../comum/projetos';
import { documento, El, focar } from './dom-falso';

const ler = (...nomes: string[]) =>
  nomes.map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8')).join('\n');
const recados: string[] = [];
/** O que as telas ouvem na janela; mouse() avisa todas. */
const naJanela: [tipo: string, f: (e: object) => void][] = [];
const janela = { addEventListener: (tipo: string, f: (e: object) => void) => void naJanela.push([tipo, f]) };
const mouse = (tipo: string) => {
  for (const [qual, f] of naJanela) if (qual === tipo) f({ button: 0, target: { closest: () => ({}) } });
};
const { Home: H, Barra: B } = runInThisContext(
  `(function (window, document, avisar, ResizeObserver, addEventListener) {${ler('agentes', 'marcas', 'pecas-menu', 'pecas', 'clique-inteiro', 'barra', 'home')}
return { Home, Barra }; })`,
)(
  janela,
  documento,
  (texto: string) => recados.push(texto),
  class {
    observe() {}
  },
  () => {},
) as { Home: typeof Home; Barra: typeof Barra };
El.prototype.addEventListener = function (this: El, tipo: string, f: unknown) {
  this[`ao ${tipo}`] = f;
};
El.prototype.classList = { add() {}, remove() {} };
El.prototype.offsetWidth = 100;
El.prototype.getBoundingClientRect = () => ({ width: 100 });

const ws = (n: number) => `0f8fad5b-d9cb-469f-a165-${String(n).padStart(12, '0')}`;
const projeto = (n: number, nome: string, extra: Partial<ProjetoTela> = {}): ProjetoTela => ({
  ws: ws(n),
  nome,
  caminho: `C:\\Projetos\\${nome}`,
  usadoEm: '2026-01-10T12:00:00Z',
  pasta: '',
  contas: { vivos: 0, trabalham: 0, precisam: 0 },
  erro: '',
  aba: false,
  daUltimaVez: false,
  ...extra,
});

test('há quanto tempo foi usado, em palavras', () => {
  const agora = Date.parse('2026-06-30T12:00:00Z');
  const ha = (min: number) => H.haQuanto(new Date(agora - min * 60000).toISOString(), agora);
  const DIA = 1440;
  assert.deepEqual(
    [0, 12, 60, 1439, DIA, 3 * DIA, 7 * DIA, 16 * DIA, 30 * DIA, 70 * DIA, 400 * DIA, 800 * DIA].map(ha),
    [
      ...['agora', 'há 12 min', 'há 1 h', 'há 23 h', 'ontem', 'há 3 dias', 'há 1 semana', 'há 2 semanas'],
      ...['há 1 mês', 'há 2 meses', 'há 1 ano', 'há 2 anos'],
    ],
  );
  assert.equal(ha(-5), 'agora', 'relógio do servidor um pouco à frente');
  assert.equal(H.haQuanto(''), '');
});

test('listas: os da última vez em cima e os outros na ordem de uso que veio; a busca junta tudo e ignora acento', () => {
  const todos = [projeto(1, 'loja'), projeto(2, 'relatórios', { daUltimaVez: true }), projeto(3, 'api')];
  const nomes = (l: ReturnType<typeof H.listas>) => l.map(x => [x.titulo, ...x.itens.map(p => p.nome)]);
  assert.deepEqual(nomes(H.listas(todos, '')), [
    ['Abertos da última vez', 'relatórios'],
    ['Outros projetos', 'loja', 'api'],
  ]);
  assert.deepEqual(nomes(H.listas([todos[1]], '')), [['Abertos da última vez', 'relatórios']]);
  assert.deepEqual(nomes(H.listas([todos[0], todos[2]], ' ')), [['', 'loja', 'api']]);
  assert.deepEqual(nomes(H.listas(todos, 'RELATORIO')), [['', 'relatórios']]);
  assert.deepEqual(nomes(H.listas(todos, 'projetos\\a')), [['', 'api']], 'acha pelo caminho');
  assert.deepEqual(H.listas(todos, 'nada'), []);
});

test('a frase do alto soma o que se sabe, e só diz "nada rodando" quando se sabe de todos', () => {
  const com = (vivos: number, trabalham: number, precisam: number) =>
    projeto(1, 'a', { contas: { vivos, trabalham, precisam } });
  const semSaber = projeto(2, 'b', { contas: null });
  assert.equal(H.resumo([com(3, 2, 1), com(1, 1, 1), semSaber]), '2 precisam de você · 3 trabalhando.');
  assert.equal(H.resumo([com(0, 0, 1)]), '1 precisa de você.');
  assert.equal(H.resumo([com(2, 0, 0)]), 'Ninguém trabalhando agora.');
  assert.equal(H.resumo([com(0, 0, 0)]), 'Nada rodando.');
  assert.equal(H.resumo([com(0, 0, 0), semSaber]), 'Clique num projeto para abrir.');
});

test('cada motivo de pasta tem a sua frase, e cada arquivo diz para que serve, mesmo um que a tela não conhece', () => {
  assert.equal(new Set(Object.values(H.MOTIVO).flat()).size, 6);
  assert.deepEqual(H.gravacao({ arquivo: '.mcp.json', como: 'acrescenta' }), {
    como: 'já existe: só acrescenta',
    frase: 'Liga o Claude deste projeto ao compasso.',
  });
  assert.equal(H.gravacao({ arquivo: '.compasso\\', como: 'cria' }).como, 'pasta nova');
  assert.equal(H.gravacao({ arquivo: '.nucleo\\', como: 'move' }).como, 'muda de lugar');
  assert.match(H.gravacao({ arquivo: 'outro.json', como: 'cria' }).frase, /precisa dele/);
});

test('abas: todas se couberem encolhidas; senão as primeiras, com o lugar de "mais", e a atual sempre', () => {
  const vista = (larguras: number[], livre: number, atual: number) =>
    B.repartir(larguras, livre, 80, atual).flatMap((sim, i) => (sim ? [i] : []));
  const doze = Array(12).fill(200);
  assert.deepEqual(vista(doze, 12 * 128, 3).length, 12);
  assert.deepEqual(vista(doze, 12 * 128 - 1, -1).length, 11);
  assert.deepEqual(vista(doze, 80 + 3 * 128, 0), [0, 1, 2]);
  assert.deepEqual(vista(doze, 80 + 3 * 128, 9), [0, 1, 9]);
  assert.deepEqual(vista(doze, 100, 9), [9], 'nem ela cabe: encolhe, mas fica');
  assert.deepEqual(vista(doze, 100, -1), []);
  assert.deepEqual(vista([60, 60, 60], 180, 0), [0, 1, 2], 'nome curto não pede 128');
  assert.deepEqual(vista([200, 200, 60], 80 + 128 + 60, -1), [0], 'não pula a segunda para pôr a terceira');
  assert.deepEqual(vista([], 500, -1), []);
});

// ---------- as telas
type Ouvintes = Record<string, (v: unknown) => void>;
/** Uma ponte que anota o que a tela pede. antiga: o preload sem nada dos projetos. */
function ponteFalsa(antiga = false) {
  const pedidos: unknown[][] = [];
  const chegou: Ouvintes = {};
  const manda = (nome: string) => [nome, (...a: unknown[]) => void pedidos.push([nome, ...a])];
  const ouve = (nome: string) => [nome, (f: Ouvintes[string]) => void (chegou[nome] = f)];
  const metodos = ['lerProjetos', 'irProjeto', 'escolherProjeto', 'gravarProjeto', 'procurarProjeto'];
  const ponte = Object.fromEntries([
    ...[...metodos, 'fecharProjeto', 'esquecerProjeto'].map(manda),
    ...['aoProjetos', 'aoAbas', 'aoAbrindo', 'aoPastaNova', 'aoFechando'].map(ouve),
  ]);
  return { ponte: (antiga ? {} : ponte) as PonteTela, pedidos, chegou };
}
function home(t: TestContext, antiga = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  documento.body = new El('body');
  focar(documento.body);
  recados.length = 0;
  const raiz = new El('section');
  documento.body.append(raiz);
  const p = ponteFalsa(antiga);
  const tela = H.criar(raiz as unknown as HTMLElement, p.ponte);
  const visiveis = () => raiz.todos().filter(e => !e.closest('[hidden]'));
  return {
    ...{ raiz, tela, ...p },
    texto: () =>
      visiveis()
        .filter(e => !e.className.includes('oculto'))
        .flatMap(e => e.childNodes.filter(n => typeof n === 'string' && n)),
    achar: (k: string) => visiveis().find(e => e.attrs['data-k'] === k),
    clicar(k: string) {
      const b = this.achar(k)!;
      b.focus();
      (b.onclick as () => void)();
    },
  };
}

test('sem projeto há um caminho só; servidor ou preload antigo dizem o que fazer', t => {
  const m = home(t);
  assert.deepEqual(m.pedidos, [['lerProjetos']]);
  assert.deepEqual(m.texto(), ['Procurando os projetos…']);
  m.chegou.aoProjetos([]);
  assert.ok(m.texto().includes('Vamos começar'));
  m.clicar('abrir-pasta');
  assert.deepEqual(m.pedidos.at(-1), ['escolherProjeto']);
  m.chegou.aoProjetos(null);
  assert.match(m.texto().join(), /^O compasso que está rodando é antigo/);
  t.mock.timers.reset();
  assert.match(home(t, true).texto().join(), /^O compasso que está rodando é antigo/);
});

test('abrir: um pedido por vez, "abrindo…" até a aba chegar, a recusa ou o prazo', t => {
  const m = home(t);
  m.chegou.aoProjetos([projeto(1, 'loja'), projeto(2, 'api')]);
  const pedidos = () => m.pedidos.filter(p => p[0] === 'irProjeto').map(p => p[1]);
  m.clicar(ws(1));
  m.clicar(ws(1));
  m.clicar(ws(2));
  assert.deepEqual(pedidos(), [ws(1)]);
  assert.ok(m.texto().includes('abrindo…'));
  assert.equal(m.achar(ws(1))!.attrs['aria-disabled'], 'true');
  m.chegou.aoAbas([{ ...projeto(1, 'loja'), aqui: false, precisam: 0, trabalham: 0 }]);
  assert.ok(!m.texto().includes('abrindo…'), 'abriu atrás: o dono foi a outra aba enquanto isso');

  m.clicar(ws(2));
  m.tela.recusar('Não fechei loja.', ws(1));
  assert.ok(m.texto().includes('abrindo…'), 'a recusa de outro projeto não é a deste');
  m.tela.recusar('A pasta de api não abriu.', ws(2));
  assert.ok(m.texto().includes('A pasta de api não abriu.'));
  assert.equal(m.achar(ws(2))!.attrs['aria-disabled'], undefined);
  m.clicar(ws(2));
  assert.ok(!m.texto().includes('A pasta de api não abriu.'), 'o pedido novo tira a recusa velha');
  t.mock.timers.tick(75000);
  assert.ok(m.texto().includes('api não abriu a tempo. Tente de novo.'));
  assert.deepEqual(pedidos(), [ws(1), ws(2), ws(2)]);
});

test('"Abrir pasta" com um projeto da lista: a linha dele também diz "abrindo…", sem outro pedido', t => {
  const m = home(t);
  m.chegou.aoProjetos([projeto(1, 'loja'), projeto(2, 'api')]);
  m.clicar('abrir-pasta');
  const antes = m.pedidos.length;
  m.chegou.aoAbrindo(ws(2));
  assert.ok(m.texto().includes('abrindo…'));
  assert.equal(m.achar(ws(2))!.attrs['aria-disabled'], 'true');
  m.clicar(ws(1));
  assert.equal(m.pedidos.length, antes, 'um por vez');
  m.chegou.aoAbas([{ ...projeto(2, 'api'), aqui: true, precisam: 0, trabalham: 0 }]);
  assert.ok(!m.texto().includes('abrindo…'));
});

test('contas que não se sabe não viram zero, e a frase do servidor aparece', t => {
  const m = home(t);
  m.chegou.aoProjetos([
    projeto(1, 'loja', { contas: { vivos: 3, trabalham: 2, precisam: 1 }, aba: true }),
    projeto(2, 'velho', { contas: null, erro: 'O histórico é de outra versão.' }),
    projeto(3, 'rede', { contas: null, pasta: 'fora_do_ar' }),
  ]);
  const texto = m.texto().join('|');
  assert.match(texto, /1 precisa de você · 2 trabalhando\./);
  assert.match(texto, /O histórico é de outra versão\./);
  assert.match(texto, /fora do ar/);
  assert.doesNotMatch(texto, /\b0\b/);
  assert.equal(m.achar(`procurar ${ws(3)}`), undefined, 'Procurar só ajuda quando a pasta sumiu');
});

test('quem está aberto sem trabalhar aparece, e o projeto mantido fecha pela Home, com um pedido só', t => {
  const m = home(t);
  const contas = { vivos: 2, trabalham: 0, precisam: 0 };
  const site = projeto(2, 'site', { contas: { ...contas, parados: 2 }, mantido: true });
  const loja = projeto(1, 'loja', { contas: { ...contas, vivos: 1, parados: 1 }, aba: true });
  m.chegou.aoProjetos([loja, site, projeto(3, 'antigo', { contas })]);
  assert.deepEqual(
    m.texto().filter(x => /aberto/.test(String(x))),
    ['aberto', '1 aberto', '2 abertos'],
    'a etiqueta da aba e as duas contas; o servidor antigo não diz quantos',
  );
  assert.equal(m.achar(`fechar ${ws(1)}`), undefined, 'com aba, o × é o dela');
  const pedidos = () => m.pedidos.filter(p => p[0] === 'fecharProjeto');
  m.clicar(`fechar ${ws(2)}`);
  m.clicar(`fechar ${ws(2)}`);
  assert.deepEqual(pedidos(), [['fecharProjeto', ws(2), 'perguntar']]);
  assert.ok(m.texto().includes('fechando…'));
  m.chegou.aoFechando({ ws: ws(2), titulo: '', texto: '', acao: '' });
  assert.ok(!m.texto().includes('fechando…'), 'a pergunta já está na tela');

  m.clicar(`fechar ${ws(2)}`);
  m.tela.recusar('Não fechei site.', ws(2));
  assert.ok(m.texto().includes('2 abertos'));
  m.clicar(`fechar ${ws(2)}`);
  m.chegou.aoProjetos([loja, projeto(2, 'site')]);
  assert.ok(!m.texto().some(x => /fechando|2 abertos/.test(String(x))));
});

test('pasta que sumiu: Procurar e Tirar dizem quando deu certo, e o teclado não se perde', t => {
  const m = home(t);
  const [a, b, c] = [projeto(1, 'a', { pasta: 'sumiu' }), projeto(2, 'b', { pasta: 'sumiu' }), projeto(3, 'c')];
  m.chegou.aoProjetos([a, b, c]);
  m.clicar(`procurar ${ws(1)}`);
  assert.deepEqual(m.pedidos.at(-1), ['procurarProjeto', ws(1)]);
  assert.deepEqual(recados, []);
  m.chegou.aoProjetos([{ ...a, pasta: '' }, b, c]);
  assert.match(recados.pop()!, /^a está na lista de novo/);
  assert.equal(documento.activeElement, m.achar(ws(1)));

  m.clicar(`tirar ${ws(2)}`);
  assert.deepEqual(m.pedidos.at(-1), ['esquecerProjeto', ws(2)]);
  m.chegou.aoProjetos([{ ...a, pasta: '' }, c]);
  assert.match(recados.pop()!, /^b saiu da lista\. Nenhum arquivo foi apagado/);
  assert.equal(documento.activeElement, m.achar(ws(3)), 'o que ficou no lugar dele');
});

test('pasta nova: mostra o que grava, grava só a que está na tela e cancelar não pede nada', t => {
  const m = home(t);
  m.chegou.aoProjetos([projeto(1, 'loja')]);
  const nova = { n: 7, nome: 'catálogo', caminho: 'D:\\João e cia\\catálogo', grava: [] as PastaNova['grava'] };
  nova.grava = [{ arquivo: '.mcp.json', como: 'acrescenta' }];
  m.clicar('abrir-pasta');
  m.chegou.aoPastaNova(nova);
  assert.equal(documento.activeElement, m.achar('gravar'));
  assert.ok(m.texto().includes('.mcp.json') && m.texto().includes('D:\\João e cia\\catálogo'));
  assert.equal(m.achar(ws(1)), undefined, 'a lista sai da frente');
  const antes = m.pedidos.length;
  m.clicar('cancelar-nova');
  assert.equal(m.pedidos.length, antes);
  assert.equal(documento.activeElement, m.achar('abrir-pasta'));

  m.chegou.aoPastaNova({ ...nova, n: 8 });
  m.clicar('gravar');
  m.clicar('gravar');
  assert.deepEqual(m.pedidos.slice(antes), [['gravarProjeto', 8]]);
  assert.ok(m.texto().includes('Abrindo…'));
  m.tela.recusar('O .mcp.json está estragado.', '');
  assert.ok(m.texto().includes('Gravar e abrir') && m.texto().includes('O .mcp.json está estragado.'));
  m.chegou.aoPastaNova(null);
  assert.ok(m.achar(ws(1)));
});

test('o que chega com o mouse apertado não troca o botão debaixo dele, nem empurra a lista', t => {
  const m = home(t);
  const conta = (trabalham: number) => [projeto(1, 'loja', { contas: { vivos: 1, trabalham, precisam: 0 } })];
  const segura = (k: string, chega: () => void, depois: RegExp) => {
    const botao = m.achar(k);
    const antes = m.texto().join('|');
    mouse('pointerdown');
    chega();
    assert.ok(botao && m.achar(k) === botao, k);
    assert.equal(m.texto().join('|'), antes);
    mouse('pointerup');
    t.mock.timers.tick(0);
    assert.match(m.texto().join('|'), depois);
  };
  m.chegou.aoProjetos(conta(1));
  segura(ws(1), () => m.chegou.aoProjetos(conta(2)), /2 trabalhando/);
  segura(ws(1), () => m.tela.recusar('Não fechei loja.', ws(1)), /Não fechei loja\./);
  m.chegou.aoPastaNova({ n: 1, nome: 'nova', caminho: 'D:\\nova', grava: [] });
  const botao = m.achar('gravar');
  mouse('pointerdown');
  m.chegou.aoProjetos(conta(3));
  assert.equal(m.achar('gravar'), botao);
  mouse('pointerup');
  t.mock.timers.tick(0);
});

test('dois cliques em "Tirar da lista" são um pedido só; "Procurar" pode ser pedido de novo', t => {
  const m = home(t);
  m.chegou.aoProjetos([projeto(1, 'a', { pasta: 'sumiu' })]);
  m.clicar(`tirar ${ws(1)}`);
  m.clicar(`tirar ${ws(1)}`);
  assert.deepEqual(m.pedidos.slice(1), [['esquecerProjeto', ws(1)]]);
  m.tela.recusar('Feche o projeto antes.', ws(1));
  m.clicar(`tirar ${ws(1)}`);
  assert.equal(m.pedidos.length, 3, 'recusado, dá para tentar de novo');
  m.clicar(`procurar ${ws(1)}`); // cancelar o seletor do Windows não traz resposta
  m.clicar(`procurar ${ws(1)}`);
  assert.equal(m.pedidos.length, 5);
});

const aba = (n: number, nome: string, extra: Partial<AbaProjeto> = {}): AbaProjeto => ({
  ...{ ws: ws(n), nome, caminho: `C:\\Projetos\\${nome}`, aqui: false, precisam: 0, trabalham: 0 },
  ...extra,
});
function barra(antiga = false, naHome = false) {
  documento.body = new El('body');
  focar(documento.body);
  const caixa = new El('header');
  const nav = new El('nav');
  const config = new El('span');
  config.id = 'aba-config';
  config.hidden = true;
  nav.append(config);
  caixa.append(nav);
  documento.body.append(caixa);
  Object.assign(nav, { clientWidth: 5000 });
  let voltas = 0;
  let chegadas = 0;
  const p = ponteFalsa(antiga);
  const b = B.criar(nav as unknown as HTMLElement, p.ponte, {
    home: naHome,
    voltar: () => void voltas++,
    chegou: () => void chegadas++,
  });
  const botoes = () => nav.querySelectorAll('.projeto').filter(e => !e.closest('[hidden]'));
  const achar = (k: string) => nav.todos().find(e => e.attrs['data-k'] === k)!;
  return {
    ...{ b, nav, ...p, achar, voltas: () => voltas, chegadas: () => chegadas },
    abas: () => botoes().map(e => (e.attrs['aria-current'] ? '*' : '') + e.textContent),
    clicar: (k: string) => (achar(k).onclick as () => void)(),
  };
}

test('barra: a Home primeiro, a aba da página marcada, e cada clique vai aonde deve', () => {
  const m = barra();
  m.b.projeto('loja', 'C:\\Projetos\\loja');
  assert.deepEqual(m.abas(), ['Home', '*loja'], 'antes de saber das abas, a do projeto da página');
  m.chegou.aoAbas([aba(1, 'loja', { aqui: true }), aba(2, 'api', { precisam: 2, trabalham: 1 })]);
  assert.deepEqual(m.abas(), ['Home', '*loja', 'api22 precisam de você']);
  assert.match(m.achar(ws(2)).attrs.title, /^api\nC:\\Projetos\\api\n2 precisam de você, 1 trabalhando$/);
  m.clicar(ws(1));
  assert.deepEqual([m.voltas(), m.pedidos], [1, []]);
  m.clicar(ws(2));
  m.clicar('home');
  assert.deepEqual(m.pedidos, [
    ['irProjeto', ws(2)],
    ['irProjeto', ''],
  ]);
  m.b.cobrir(true);
  assert.deepEqual(m.abas()[1], 'loja', 'com as Configurações na frente, a marca é delas');
  m.b.cobrir(false);
  assert.deepEqual(m.abas()[1], '*loja');

  const h = barra(false, true);
  h.chegou.aoAbas([aba(1, 'loja', { aqui: true })]);
  assert.deepEqual(h.abas(), ['*Home', 'loja'], 'na página da Home, quem está à vista é ela');
  h.clicar(ws(1));
  assert.deepEqual([h.voltas(), h.pedidos], [0, [['irProjeto', ws(1)]]]);
});

test('barra apertada: cedem os enfeites, depois a pergunta inteira, depois as abas; a conta nunca', () => {
  const m = barra();
  const caixa = m.nav.pai!;
  const classes = new Set<string>();
  caixa.classList = {
    add: (c: string) => classes.add(c),
    remove: (...cs: string[]) => cs.forEach(c => classes.delete(c)),
  };
  const texto = { scrollWidth: 180, clientWidth: 0 };
  caixa.querySelector = (s: string) => (s === '#chamada > span' ? texto : null) as unknown as El;
  let n = 0;
  /** cabe: o lugar das abas e o do texto, sem nada cedido, com os enfeites e sem a pergunta. */
  const medir = (...cabe: [abas: number, texto: number][]) => {
    const agora = () => cabe[classes.has('sem-pergunta') ? 2 : classes.has('apertada') ? 1 : 0];
    Object.defineProperty(m.nav, 'clientWidth', { configurable: true, get: () => agora()[0] });
    Object.defineProperty(texto, 'clientWidth', { configurable: true, get: () => agora()[1] });
    m.chegou.aoAbas([aba(1, 'loja', { aqui: true, precisam: ++n }), aba(2, 'api'), aba(3, 'site')]); // redesenha
    return [[...classes].join(' '), m.abas().length];
  };
  // no DOM de mentira tudo mede 100: Home e Configurações, 200; as três abas, 300
  assert.deepEqual(medir([600, 180], [600, 180], [600, 0]), ['', 4]);
  assert.deepEqual(medir([600, 100], [600, 180], [600, 0]), ['', 4], 'cortado, mas dá para ler');
  assert.deepEqual(medir([600, 12], [600, 120], [600, 0]), ['apertada', 4]);
  assert.deepEqual(medir([600, 12], [600, 66], [600, 0]), ['apertada sem-pergunta', 4], 'nunca só "O."');
  assert.deepEqual(medir([450, 148], [480, 148], [510, 0]), ['apertada sem-pergunta', 4], 'ela sai antes de uma aba');
  assert.deepEqual(medir([400, 148], [420, 148], [440, 0]), ['apertada', 3], 'com "mais", ela volta se couber');
  texto.scrollWidth = 40;
  assert.deepEqual(medir([600, 40], [600, 40], [600, 0]), ['', 4], 'texto curto inteiro fica');
});

test('quem troca de aba leva o teclado: a página avisa quando o dono chega nela, e só então', () => {
  for (const naHome of [false, true]) {
    const m = barra(false, naHome);
    const [loja, api] = [aba(1, 'loja'), aba(2, 'api')];
    m.b.projeto('loja', loja.caminho);
    const aqui = { aqui: true };
    const fora = [loja, { ...api, ...aqui }];
    const nela = naHome ? [loja, api] : [{ ...loja, ...aqui }, api];
    m.chegou.aoAbas(nela);
    assert.equal(m.chegadas(), 0, 'a página que acabou de abrir cuida do próprio foco');
    assert.ok(m.b.aVista());
    m.chegou.aoAbas(fora);
    m.chegou.aoAbas(fora.map(a => ({ ...a, precisam: 1 })));
    assert.deepEqual([m.chegadas(), m.b.aVista()], [0, false]);
    m.chegou.aoAbas(nela);
    m.chegou.aoAbas(nela.map(a => ({ ...a, precisam: 1 }))); // mudou a conta, com o dono já nela
    assert.equal(m.chegadas(), 1);
  }
});

test('a conta que muda com o mouse apertado não troca a aba nem o × debaixo dele', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = barra();
  m.chegou.aoAbas([aba(1, 'loja', { aqui: true })]);
  const antes = [ws(1), `x ${ws(1)}`].map(m.achar);
  mouse('pointerdown');
  m.chegou.aoAbas([aba(1, 'loja', { aqui: true, precisam: 1 })]);
  assert.ok(antes.every((b, i) => b === [ws(1), `x ${ws(1)}`].map(m.achar)[i]));
  mouse('pointerup');
  t.mock.timers.tick(0);
  assert.match(m.abas()[1], /1 precisa de você/);
});

test('barra com o lado principal antigo: só a aba do projeto, sem Home e sem ×', () => {
  const m = barra(true);
  assert.deepEqual(m.abas(), []);
  m.b.projeto('loja', 'C:\\Projetos\\loja');
  assert.deepEqual([m.abas(), m.b.aVista()], [['*loja'], true]);
  assert.equal(m.nav.querySelectorAll('.botao-icone').length, 0);
  m.clicar('sozinho');
  assert.equal(m.voltas(), 1);
});

test('o × pede uma vez, diz "Fechando" e volta com a recusa; fechada, o teclado vai à aba da página', () => {
  const m = barra();
  const duas = [aba(1, 'loja', { aqui: true }), aba(2, 'api')];
  const x = () => m.achar(`x ${ws(2)}`).attrs;
  m.chegou.aoAbas(duas);
  m.achar(`x ${ws(2)}`).focus();
  m.clicar(`x ${ws(2)}`);
  m.clicar(`x ${ws(2)}`);
  m.chegou.aoAbas([duas[0], { ...duas[1], trabalham: 1 }]); // mudou a conta, e não a resposta
  assert.deepEqual([m.pedidos, x()['aria-label']], [[['fecharProjeto', ws(2), 'perguntar']], 'Fechando api…']);
  m.clicar(`x ${ws(1)}`);
  assert.deepEqual(m.pedidos.at(-1), ['fecharProjeto', ws(1), 'perguntar'], 'um fechando não prende os outros');
  m.b.soltar();
  assert.deepEqual([x()['aria-label'], x()['aria-disabled']], ['Fechar api', undefined]);
  assert.equal(documento.activeElement, m.achar(`x ${ws(2)}`));
  m.b.respondeu(ws(2), ws(2));
  assert.equal(x()['aria-label'], 'Fechando api…');
  m.chegou.aoAbas([duas[0]]);
  assert.equal(documento.activeElement, m.achar(ws(1)));
});

test('a pergunta de fechar: três respostas, muda com ela aberta e não responde quando quem tira é o lado principal', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ponte, pedidos, chegou } = ponteFalsa();
  const janelas: { d: El; acoes: { texto: string; fazer: () => unknown }[]; fim: () => void }[] = [];
  const abrirJanela = (titulo: string, corpo: El, acoes: (typeof janelas)[number]['acoes']) => {
    const d = new El('dialog');
    const parte = (tag: string, classe: string, ...filhos: (El | string)[]) => {
      const e = new El(tag);
      e.className = classe;
      e.append(...filhos);
      return e;
    };
    const cancela = parte('button', '', 'Cancelar');
    cancela.setAttribute('data-cancela', '');
    d.append(parte('h2', '', titulo), corpo, cancela, parte('button', 'perigo', acoes[0].texto));
    // o navegador avisa que fechou depois, e não na hora
    d.close = () => {};
    janelas.push({ d, acoes, fim: () => (d['ao close'] as () => void)() });
    return d;
  };
  const h = (tag: string, _: null, texto: string) => {
    const e = new El(tag);
    e.append(texto);
    return e;
  };
  const F = runInThisContext(
    `(function (Pecas, document, window) {${ler('clique-inteiro', 'fechar-projeto')}\nreturn FecharProjeto; })`,
  )({ janela: abrirJanela, h }, documento, janela) as typeof FecharProjeto;
  const respondeu = mock.fn();
  F.ouvir(ponte, { soltar() {}, respondeu });
  const aviso = (acao: string, n = 1): AvisoFechar => ({ ws: ws(n), titulo: 'Fechar loja?', texto: 'Dois.', acao });

  chegou.aoFechando(aviso('Encerrar 3 processos'));
  assert.equal(documento.activeElement!.textContent, 'Cancelar');
  assert.deepEqual(
    janelas[0].acoes.map(a => a.texto),
    ['Encerrar 3 processos', 'Manter trabalhando'],
  );
  mouse('pointerdown');
  chegou.aoFechando(aviso('Encerrar 2 processos'));
  assert.match(janelas[0].d.textContent, /Encerrar 3 processos/, 'com o mouse apertado, o botão não muda de tamanho');
  mouse('pointerup');
  t.mock.timers.tick(0);
  assert.equal(janelas.length, 1);
  assert.match(janelas[0].d.textContent, /Encerrar 2 processos/);
  janelas[0].fim(); // Esc
  chegou.aoFechando(aviso('Encerrar 2 processos'));
  mouse('pointerdown');
  chegou.aoFechando(aviso('Encerrar 9 processos'));
  mouse('pointerup');
  janelas[1].acoes[1].fazer();
  janelas[1].fim();
  t.mock.timers.tick(0);
  assert.equal(janelas.length, 2, 'a conta que esperava o clique não reabre a pergunta respondida');
  chegou.aoFechando(aviso('Encerrar 2 processos'));
  janelas[2].acoes[0].fazer();
  janelas[2].fim();
  const como = ['cancelar', 'manter', 'encerrar'];
  assert.deepEqual(
    pedidos,
    como.map(c => ['fecharProjeto', ws(1), c]),
  );
  assert.deepEqual(
    respondeu.mock.calls.map(c => c.arguments),
    [
      ['', ws(1)],
      [ws(1), ws(1)],
      [ws(1), ws(1)],
    ],
  );

  chegou.aoFechando(aviso('Encerrar 1 processo'));
  chegou.aoFechando(null);
  chegou.aoFechando(aviso('Encerrar 4 processos', 2)); // outra, antes de o navegador avisar que a primeira fechou
  janelas[3].fim();
  assert.equal(pedidos.length, 3, 'a tirada pelo lado principal não responde');
  assert.equal(janelas.length, 5);
  janelas[4].fim();
  assert.deepEqual(pedidos.at(-1), ['fecharProjeto', ws(2), 'cancelar']);
});
