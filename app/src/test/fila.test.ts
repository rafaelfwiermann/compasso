// A fila de ajudantes na tela: a situação "na fila", as frases, as contagens, o clique e o tirar da fila. Com e sem o
// campo `fila`, que o servidor antigo não manda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from './carregar';
import { documento, focar, type El } from './dom-falso';

const abrirTela = (document: object) =>
  carregar(
    ['agentes', 'marcas', 'lateral', 'fechar'],
    '{ visual, situacaoAgente, motivoSaida, lugarFila, resumoMissao, montarLateral, fechaSemPerguntar, decidirClique, apoioAgente, Fechar }',
    ['window', 'document'],
  )({}, document) as {
    visual: typeof visual;
    situacaoAgente: typeof situacaoAgente;
    motivoSaida: typeof motivoSaida;
    lugarFila: typeof lugarFila;
    resumoMissao: typeof resumoMissao;
    montarLateral: typeof montarLateral;
    fechaSemPerguntar: typeof fechaSemPerguntar;
    decidirClique: typeof decidirClique;
    apoioAgente: typeof apoioAgente;
    Fechar: typeof Fechar;
  };
const t = abrirTela({});

const agente = (codigo: string, extra: Partial<AgenteTela> = {}): AgenteTela => ({
  id: codigo.toLowerCase(),
  pai: null,
  codigo,
  papel: 'ajudante',
  situacao: 'abrindo',
  fechado: false,
  task: `0${codigo.slice(1)}-uma-task`,
  modelo: 'sonnet',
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
const naFila = (posicao: number, motivo = 'memoria') => ({ fila: { posicao, motivo, demorou: false } });
const missao = (...agentes: AgenteTela[]): MissaoTela => ({
  codigo: 'M1',
  nome: 'm',
  atual: true,
  aberta: true,
  agentes,
  frentes: [],
  perguntas: [],
});

test('na fila: situação, frase de cada motivo, motivo que esta tela não conhece e sem o campo', () => {
  assert.equal(t.visual(agente('A1')), 'abrindo'); // servidor antigo
  assert.equal(t.visual(agente('A1', naFila(1))), 'fila');
  assert.equal(t.visual(agente('A1', { ...naFila(1), situacao: 'trabalhando' })), 'trabalhando');
  assert.deepEqual(
    ['memoria', 'processador', 'medindo', 'app', 'desligado', 'limite_codex', 'codex', 'disco', 'constructor'].map(m =>
      t.lugarFila(agente('A1', naFila(2, m))),
    ),
    [
      '2º na fila, esperando memória',
      '2º na fila, esperando o processador',
      '2º na fila, medindo o computador',
      '2º na fila, esperando o app',
      '2º na fila, o Claude está desligado nas Configurações',
      '2º na fila, esperando o limite do Codex',
      '2º na fila, esperando o Codex',
      '2º na fila, esperando a vez',
      '2º na fila, esperando a vez',
    ],
  );
});

test('na fila pelo limite do Claude: diz a hora da volta, e sem ela (servidor antigo) só o motivo', () => {
  const volta = new Date(new Date().getFullYear() + 1, 0, 2, 23, 30).toISOString();
  const com = agente('A1', { fila: { ...naFila(1, 'limite').fila, volta } });
  assert.equal(t.lugarFila(com), '1º na fila, esperando o limite do Claude, volta em 02/01 às 23h30');
  assert.equal(t.lugarFila(agente('A1', naFila(1, 'limite'))), '1º na fila, esperando o limite do Claude');
});

test('na lateral, quem espera um limite mostra o motivo e a hora; nos outros, e com o servidor antigo, o modelo', () => {
  const volta = new Date(new Date().getFullYear() + 1, 0, 2, 22, 10).toISOString();
  const espera = (motivo: string, porque?: string) =>
    t.apoioAgente(agente('A1', { fila: { ...naFila(1, motivo).fila, volta, porque } }));
  assert.equal(espera('limite_codex', 'não cabe'), 'esperando o limite do Codex, volta em 02/01 às 22h10');
  assert.equal(espera('limite', 'as 5 horas'), 'esperando o limite do Claude, volta em 02/01 às 22h10');
  assert.equal(espera('limite'), 'Sonnet');
  assert.equal(t.apoioAgente(agente('A1', naFila(1))), 'Sonnet');
  assert.equal(t.apoioAgente(agente('A1', { situacao: 'trabalhando' })), 'Sonnet');
  assert.equal(t.apoioAgente(agente('A1', { situacao: 'interrompido' })), 'interrompido · retomar');
});

test('na fila não conta como agente aberto, entra na frase e fica na lista da missão', () => {
  const m = missao(agente('A1', { situacao: 'trabalhando' }), agente('A2', naFila(1)), agente('A3', naFila(2)));
  const r = t.resumoMissao(m, () => true);
  assert.deepEqual([r.abertos, r.naFila, r.frase], [1, 2, '1 agente aberto, 2 na fila']);
  assert.deepEqual(
    t.montarLateral([m], 'M1', id => id === 'a1').missoes[0].dentro!.ajudantes.map(a => a.codigo),
    ['A1', 'A2', 'A3'],
  );
  const sem = t.resumoMissao(missao(agente('A1')), () => false);
  assert.deepEqual([sem.abertos, sem.naFila, sem.frase], [1, 0, '1 agente aberto']);
});

test('na fila: o clique mostra a espera e o tirar pergunta, mesmo sem processo', () => {
  assert.equal(t.decidirClique(agente('A2', naFila(1)), null), 'fila');
  assert.equal(t.decidirClique(agente('A2'), null), 'missao'); // sem o campo, como antes
  assert.ok(!t.fechaSemPerguntar(agente('A2', naFila(1)), false));
  assert.ok(t.fechaSemPerguntar(agente('A2'), false));
});

test('não abriu: palavra e motivo próprios, sai da lateral, não conta como falha e o clique não reabre', () => {
  const a = agente('A2', { situacao: 'encerrado', naoAbriu: 'dono' });
  assert.deepEqual([t.visual(a), t.situacaoAgente(a)], ['nao-abriu', 'não abriu']);
  assert.deepEqual(
    ['dono', 'orquestrador', 'app', 'parou', 'outro'].map(naoAbriu => t.motivoSaida(agente('A2', { naoAbriu }))),
    [
      'tirado da fila por você',
      'o orquestrador tirou da fila',
      'o app foi fechado',
      'o compasso parou',
      'saiu da fila',
    ],
  );
  const m = missao(a);
  assert.deepEqual(t.montarLateral([m], 'M1', () => false).missoes[0].dentro!.ajudantes, []);
  const r = t.resumoMissao(m, () => false);
  assert.deepEqual([r.abertos, r.selo, r.frase], [0, '', '0 agentes abertos']);
  assert.equal(t.decidirClique(a, null), 'nao-abriu');
  assert.equal(t.decidirClique(agente('A2', { situacao: 'falhou' }), null), 'reabrir'); // servidor antigo
});

class ResizeObserverMudo {
  disconnect() {}
}

/**
 * fila.js e fechar.js com as peças de verdade sobre o DOM falso. `agora` diz o A1 da árvore; `janelas` conta cada janela
 * por cima que alguém tentar abrir.
 */
function comFila(agora: () => AgenteTela, ponte: object = {}) {
  focar(null);
  documento.body.replaceChildren();
  const janelas: string[] = [];
  const confirmacao = { open: false, showModal: () => janelas.push('fechar-ajudante'), close: () => {} };
  const pagina = Object.assign(Object.create(documento) as typeof documento, {
    getElementById: () => confirmacao,
  });
  const tela = carregar(
    ['agentes', 'marcas', 'pecas-menu', 'pecas', 'terminal', 'fechar', 'fila'],
    '{ Fila, Fechar }',
    ['window', 'document', 'ResizeObserver', 'Lado'],
  )({}, pagina, ResizeObserverMudo, { REABRIR: 'reabra' }) as { Fila: typeof Fila; Fechar: typeof Fechar };

  const abas = new Map<string, Aba>();
  const feito: string[] = [];
  const corpos = new Map<string, El>();
  const paineis = {
    adicionar(id: string) {
      const corpo = documento.createElement('div');
      documento.body.append(corpo);
      corpos.set(id, corpo);
      return corpo as unknown as HTMLElement;
    },
    agente: () => {},
    remover: (id: string) => corpos.get(id)!.remove(),
  };
  const estado = () => ({ projeto: 'p', caminho: 'c', missoes: [missao(agora())] });
  const tudo = {
    fechar: (id: string) => void feito.push(`fechar ${id}`),
    soltar: () => {},
    abrirAgora: (id: string) => void feito.push(`abrir ${id}`),
    ...ponte,
  } as unknown as import('../comum/ipc').Ponte;
  const fechar = tela.Fechar.criar({
    ...{ ponte: tudo, abas, paineis, estado, vivo: () => false, largar: () => {} },
    ehAvulso: () => false,
    avulsoDe: () => undefined,
    avisar: m => feito.push(m),
    naFila: id => fila.perguntar(id),
  });
  const fila = tela.Fila.criar({ ...{ ponte: tudo, abas, paineis, estado, fechar }, avisar: m => feito.push(m) });
  /** O clique em quem espera, como no renderer.js: o lugar, e o teclado vai até ele. */
  const clicarNele = () => {
    fila.lugar('a1');
    abas.get('a1')!.term.focus();
  };
  const visiveis = () =>
    documento
      .querySelectorAll('button')
      .filter(b => !b.closest('[hidden]'))
      .map(b => b.textContent);
  const botao = (texto: string) =>
    documento.querySelectorAll('button').find(b => b.textContent === texto && !b.closest('[hidden]'))!;
  const clicar = (texto: string) => (botao(texto).onclick as () => void)();
  const texto = () =>
    documento
      .querySelectorAll('p')
      .filter(p => !p.closest('[hidden]'))
      .map(p => p.textContent)
      .join(' ');
  const comFoco = () => documento.activeElement?.textContent;
  const semJanela = () => assert.deepEqual([janelas, documento.querySelectorAll('dialog')], [[], []]);
  return { fila, clicarNele, fechar, abas, feito, corpos, visiveis, botao, clicar, texto, comFoco, semJanela };
}

const esperando = (motivo = 'memoria', porque?: string) =>
  agente('A1', { fila: { ...naFila(1, motivo).fila, porque }, task: null });

test('quem espera: o motivo no lugar do terminal, e com o Claude desligado não oferece "Abrir agora"', () => {
  let a = esperando();
  const m = comFila(() => a);
  m.clicarNele();
  assert.match(m.texto(), /^A1 na fila ajudante 1º na fila, esperando memória · .*quando chegar a vez/);
  assert.deepEqual(m.visiveis(), ['Abrir agora', 'Tirar da fila', 'Esconder']);
  assert.equal(m.comFoco(), 'Abrir agora');
  m.clicar('Abrir agora');
  assert.deepEqual(m.feito, ['abrir a1', 'Abrindo A1…']);

  const mudar = (motivo: string, porque?: string) => {
    a = esperando(motivo, porque);
    m.fila.atualizar();
    return m.texto();
  };
  assert.match(mudar('limite'), /quando as 5 horas do Claude voltarem.*abre no Claude e pode parar no meio/);
  assert.doesNotMatch(m.texto(), /Motivo:/); // servidor antigo
  assert.match(
    mudar('limite_codex', 'não cabe no Codex agora: sobram 18% até o teto'),
    /Motivo: não cabe no Codex agora: sobram 18% até o teto\. Ele .* quando couber no limite do Codex/,
  );
  assert.match(mudar('codex'), /abre sozinho quando o Codex puder/);
  // o botão com o teclado some: o teclado fica no lugar, e não solto
  assert.match(mudar('desligado'), /quando você ligar o Claude de novo: Configurações, Suas IAs, Claude Code/);
  assert.deepEqual(m.visiveis(), ['Tirar da fila', 'Esconder']);
  assert.equal(documento.activeElement, m.abas.get('a1')!.term.element);

  m.clicarNele(); // o segundo clique não cria outro lugar
  assert.equal(documento.querySelectorAll('.na-fila').length, 1);
  m.semJanela();
});

test('o × e "Tirar da fila" perguntam no próprio lugar, com o teclado em "Manter na fila"', () => {
  let a = esperando();
  const m = comFila(() => a);
  m.clicarNele();
  m.fechar.pedir('a1'); // o × do cabeçalho do lugar
  assert.equal(m.comFoco(), 'Manter na fila');
  assert.deepEqual(m.visiveis(), ['Manter na fila', 'Tirar da fila']);
  assert.match(m.texto(), /^A1 na fila Tirar A1 da fila\? Ele ainda não começou\.$/);

  const lugar = m.corpos.get('a1')!.children[0];
  const esc = { key: 'Escape', preventDefault: () => {} };
  (lugar.onkeydown as (e: typeof esc) => void)(esc);
  assert.equal(m.comFoco(), 'Tirar da fila');
  assert.deepEqual(m.visiveis(), ['Abrir agora', 'Tirar da fila', 'Esconder']);

  m.clicar('Tirar da fila');
  m.clicar('Manter na fila');
  assert.ok(!m.feito.includes('fechar a1'));
  m.clicar('Tirar da fila');
  m.clicar('Tirar da fila');
  assert.deepEqual(m.feito.slice(-2), ['fechar a1', 'Tirando A1 da fila…']);
  a = agente('A1', { situacao: 'encerrado', fechado: true, naoAbriu: 'dono' });
  m.fechar.remover('a1'); // o renderer, ao ver o fechado
  m.fila.atualizar();
  assert.equal(m.feito.at(-1), 'A1 saiu da fila.');
  assert.deepEqual([m.abas.size, documento.querySelectorAll('.na-fila')], [0, []]);
  m.semJanela();
});

test('saiu da fila: "abrindo" no mesmo lugar até o terminal chegar; quem não vai abrir leva o lugar junto', () => {
  let a = esperando();
  const m = comFila(() => a);
  m.clicarNele();
  m.fechar.pedir('a1');
  a = agente('A1');
  m.fila.atualizar();
  assert.equal(m.feito.at(-1), 'A1 já saiu da fila: nada foi feito.');
  assert.match(m.texto(), /Saiu da fila e está abrindo…/);
  assert.deepEqual(m.visiveis(), ['Esconder']);
  assert.equal(documento.activeElement, m.abas.get('a1')!.term.element); // para o terminal dele receber o teclado
  const terminal = {} as Aba;
  m.abas.set('a1', terminal); // chegada.ts
  a = agente('A1', { situacao: 'entregou' });
  m.fila.atualizar();
  assert.equal(m.abas.get('a1'), terminal);

  a = esperando();
  const n = comFila(() => a);
  n.clicarNele();
  a = agente('A1', { situacao: 'falhou' });
  n.fila.atualizar();
  assert.deepEqual([n.abas.size, n.feito.at(-1)], [0, 'A1 saiu da fila.']);
});

test('"Esconder" larga o lugar sem pedir nada ao servidor, e o clique seguinte o traz de volta', () => {
  const m = comFila(() => esperando());
  m.clicarNele();
  m.clicar('Esconder');
  m.fila.atualizar();
  assert.deepEqual([m.abas.size, m.feito], [0, []]);
  m.clicarNele();
  assert.equal(m.abas.size, 1);
  m.semJanela();
});
