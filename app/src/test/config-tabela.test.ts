// A página "Quem faz cada tarefa" de ponta a ponta, com um DOM de mentira (só o que ela usa) e uma ponte de mentira.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import { documento, El, focar, guardado } from './dom-falso';
import type { LinhaTabela, PedidoTabela, RespostaTabela, TabelaTela } from '../comum/tabela';

const local = new Map<string, string>();
const sessao = new Map<string, string>();
const janelas: { titulo: string; acoes: { texto: string; fazer: () => unknown }[]; open?: boolean }[] = [];
let menu: { texto: string; fazer: () => void }[] = [];

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
/** Os scripts de verdade; só a janela e o menu, que são do navegador, viram listas. */
const montar = runInThisContext(`(function (window, document, ponte, janelas, aoMenu, setTimeout, clearTimeout) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${['agentes', 'marcas', 'pecas-menu', 'pecas', 'abrir', 'tabela-regras', 'config-ajudantes', 'config-tabela-linha', 'config-tabela-teto', 'config-tabela'].map(ler).join('\n')}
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

/** projeto: a pasta da página, '' na Home; null: ainda não se sabe. */
function abrir({ ponteAntiga = false, projeto = 'C:\\exemplo\\horta' as string | null } = {}) {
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
  if (projeto !== null) p.projeto(projeto);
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
      focar(e);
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
  focar(null);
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
  assert.equal(documento.activeElement?.textContent, 'Nova linha'); // o botão sumiu com o foco nele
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
  assert.equal(documento.activeElement?.dataset.k, 'skills:b');
  assert.equal(documento.activeElement!.getAttribute('aria-invalid'), 'true');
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

/** Uma página de projeto que já leu a tabela. Todas dividem o armazenamento, como no app. */
function paginaDe(projeto: string): Tela {
  const t = abrir({ projeto });
  t.p.ler();
  t.ok('ler', vista(4, [linha('a', 'A')]));
  return t;
}
function renomear(t: Tela, nome: string) {
  if (!t.k('titulo:a')) t.apertar(t.k('abre:a'));
  t.digitar('titulo:a', nome);
}

test('dois projetos abertos e a Home: nenhum grava nem apaga o rascunho do outro', () => {
  renomear(paginaDe('C:\\a'), 'Do A');
  const b = paginaDe('C:\\b'); // abrir no outro não apaga o do primeiro
  assert.deepEqual(b.nomes(), ['A']);
  assert.deepEqual(paginaDe('C:\\a').nomes(), ['Do A']);
  renomear(b, 'Do B');
  assert.deepEqual(paginaDe('C:\\a').nomes(), ['Do A']);
  const home = paginaDe('');
  assert.deepEqual(home.nomes(), ['A']);
  renomear(home, 'Da Home');
  b.apertar(b.botao('Descartar'));
  janelas.at(-1)!.acoes[0].fazer();
  assert.deepEqual(
    ['C:\\a', 'C:\\b', ''].map(p => paginaDe(p).nomes()[0]),
    ['Do A', 'A', 'Da Home'],
  );
});

test('o rascunho da chave única, de antes, vai uma vez para a primeira página que ler', () => {
  renomear(paginaDe('C:\\a'), 'De antes');
  const [[chave, guardado]] = [...local];
  local.delete(chave);
  local.set('compasso.tabela', guardado);
  assert.deepEqual(paginaDe('C:\\b').nomes(), ['De antes']);
  assert.deepEqual([...local.keys()], ['compasso.tabela|C:\\b']);
  assert.deepEqual(paginaDe('C:\\a').nomes(), ['A']);
});

test('a tabela lida antes de saber o projeto recebe o rascunho dele quando se sabe', () => {
  renomear(paginaDe('C:\\a'), 'Do A');
  const t = abrir({ projeto: null });
  t.p.ler();
  t.ok('ler', vista(4, [linha('a', 'A')]));
  assert.deepEqual(t.nomes(), ['A']);
  t.p.projeto('C:\\a');
  assert.deepEqual(t.nomes(), ['Do A']);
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

// ---------- a marca do teto do Claude

const CODEX = {
  bypass_orquestrador: true,
  ajudante_codex: true,
  ajudante_codex_no_teto: true,
  codex_modelos: {
    padrao: '',
    lida_em: '',
    versao: '',
    lista: [
      { id: 'gpt-velho', nome: 'GPT Velho', efforts: ['low'], fora: true },
      { id: 'gpt-9', nome: 'GPT 9', efforts: ['low', 'medium', 'high'] },
      { id: 'gpt-mini', nome: 'GPT Mini', efforts: ['low'] },
    ],
  },
};
const mexer = (e: El, m: object) => {
  Object.assign(e, m);
  (e.onchange as (ev: object) => void)({ target: e });
};
const salva = (t: Tela) => {
  t.apertar(t.botao('Salvar'));
  return (t.pedidos.at(-1) as Extract<PedidoTabela, { tipo: 'salvar' }>).tabela;
};

test('marca do teto: só com os ajudantes em Codex ligados, e o que o servidor antigo mandou não muda', () => {
  const t = comTabela(
    linha('a', 'A', { no_teto: { modelo: 'gpt-9', effort: 'low' } }),
    linha('b', 'B', { cli: 'codex' }),
  );
  t.apertar(t.k('abre:a'));
  t.apertar(t.k('abre:b'));
  for (const c of [null, { bypass_orquestrador: true }, { ...CODEX, ajudante_codex: false }]) {
    t.p.pintar(c);
    assert.deepEqual([t.k('no_teto:a'), t.k('no_teto:')], [undefined, undefined]);
  }
  t.digitar('titulo:a', 'Outro');
  assert.deepEqual(salva(t).linhas[0].no_teto, { modelo: 'gpt-9', effort: 'low' }); // escondida, não se perde
  t.p.pintar(CODEX);
  assert.ok(t.k('no_teto:a')!.getAttribute('checked') !== null && t.k('no_teto:'));
  assert.equal(t.k('no_teto:b'), undefined); // já abre no Codex
  assert.match(t.texto('.tabela-nome'), /Codex no teto/);
});

test('marca do teto: liga com um modelo que serve, o esforço acompanha o modelo, e desliga', () => {
  const t = comTabela(linha('a', 'A'), linha('b', 'B', { skills: ['pintar'] }));
  t.p.pintar(CODEX);
  t.apertar(t.k('abre:a'));
  mexer(t.k('no_teto:a')!, { checked: true });
  assert.equal(t.k('teto-modelo:a')!.value, 'gpt-9'); // o tirado do menu não entra
  assert.equal(t.k('teto-effort:a')!.value, 'medium');
  assert.equal(t.situacao(), 'Falta salvar: A (no teto do Claude)');
  mexer(t.k('teto-modelo:a')!, { value: 'gpt-mini' });
  assert.deepEqual(salva(t).linhas[0].no_teto, { modelo: 'gpt-mini', effort: 'low' });
  t.recusar('linha 1 (A): no teto: diga o modelo do Codex');
  assert.match(t.texto('.tabela-teto'), /Diga o modelo do Codex\./);
  mexer(t.k('no_teto:a')!, { checked: false });
  assert.equal(t.situacao(), '');
  t.apertar(t.k('abre:b'));
  mexer(t.k('no_teto:b')!, { checked: true });
  assert.match(t.texto('.tabela-teto'), /Com skills, o ajudante espera mesmo marcado/);
  assert.doesNotMatch(t.texto('.tabela-teto'), /Não vale agora/);
  t.p.pintar({ ...CODEX, ajudante_codex_no_teto: false });
  assert.match(t.texto('.tabela-teto'), /Não vale agora: ligue “Passar para o Codex quando o Claude estiver no teto”/);
});

test('marca do teto: a do ajudante sem linha, e sem a lista de modelos', () => {
  const t = comTabela(linha('a', 'A'));
  t.p.pintar(CODEX);
  mexer(t.k('no_teto:')!, { checked: true });
  assert.equal(t.situacao(), 'Falta salvar: Ajudante sem linha (no teto do Claude)');
  const { padrao } = salva(t);
  assert.deepEqual([padrao.modelo, padrao.no_teto], ['sonnet', { modelo: 'gpt-9', effort: 'medium' }]);
  t.recusar('padrão: no teto: "x y" não é um nome válido');
  assert.equal(t.falhou(), 'Ajudante sem linha, no teto do Claude: "x y" não é um nome válido.');

  local.clear(); // o rascunho da página de cima
  const vazia = comTabela(linha('a', 'A'));
  vazia.p.pintar({ ...CODEX, codex_modelos: { ...CODEX.codex_modelos, lista: [] } });
  assert.equal(vazia.k('no_teto:')!.disabled, true);
  assert.match(vazia.texto('.tabela-teto'), /atualize em Suas IAs, Codex/);
});

test('marca do teto: outra janela salvou, e a minha marca do padrão continua', () => {
  const t = comTabela(linha('a', 'A'));
  t.p.pintar(CODEX);
  mexer(t.k('no_teto:')!, { checked: true });
  t.recusar('a tabela mudou', true);
  t.ok('ler', vista(5, [linha('a', 'Novo nome')]));
  t.apertar(t.botao('Recarregar'));
  assert.deepEqual(t.nomes(), ['Novo nome']);
  assert.deepEqual(salva(t).padrao.no_teto, { modelo: 'gpt-9', effort: 'medium' });
});
