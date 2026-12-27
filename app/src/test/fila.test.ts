// A fila de ajudantes na tela: a situação "na fila", as frases, as contagens, o clique e o tirar da fila. Com e sem o
// campo `fila`, que o servidor antigo não manda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = ['agentes', 'marcas', 'lateral', 'fechar'].map(ler).join('\n');
const carregar = (document: object) =>
  runInThisContext(
    `(function (window, document) {${fonte}
     return { visual, situacaoAgente, motivoSaida, lugarFila, resumoMissao, montarLateral, fechaSemPerguntar, decidirClique, apoioAgente, Fechar }; })`,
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
const t = carregar({});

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

/** O fechar.js com um <dialog> de mentira e, na árvore, o agente que `agora` devolver. */
function comFechar(agora: () => AgenteTela) {
  const titulo = { textContent: '' };
  const texto = { textContent: '' };
  const botao = { textContent: '' };
  const dialogo = {
    open: false,
    returnValue: '',
    onclose: () => {},
    querySelector: (s: string) => (s === 'h2' ? titulo : botao),
    showModal: () => (dialogo.open = true),
    close: () => (dialogo.open = false),
  };
  const fechados: string[] = [];
  const avisos: string[] = [];
  const fechar = carregar({
    getElementById: (id: string) => (id === 'fechar-ajudante' ? dialogo : texto),
  }).Fechar.criar({
    ponte: { fechar: (id: string) => fechados.push(id) } as unknown as import('../comum/ipc').Ponte,
    abas: new Map(),
    paineis: { remover: () => {} },
    estado: () => ({ projeto: 'p', caminho: 'c', missoes: [missao(agora())] }),
    ehAvulso: () => false,
    avulsoDe: () => undefined,
    vivo: () => false,
    avisar: m => avisos.push(m),
    largar: () => {},
  });
  const confirmar = () => {
    dialogo.returnValue = 'fechar';
    dialogo.onclose();
  };
  return { fechar, dialogo, titulo, texto, botao, fechados, avisos, confirmar };
}

test('tirar da fila: o texto certo, o pedido sai sem terminal e a confirmação fecha com quem sumiu', () => {
  const m = comFechar(() => agente('A2', naFila(1)));
  m.fechar.pedir('a2');
  assert.deepEqual(
    [m.titulo.textContent, m.texto.textContent, m.botao.textContent],
    ['Tirar A2 da fila?', 'Ele ainda não começou.', 'Tirar da fila'],
  );
  m.confirmar();
  assert.deepEqual(m.fechados, ['a2']);
  m.fechar.remover('a2'); // a árvore o marcou fechado: sem terminal, o prazo de "nada aconteceu" tem de soltar
  m.fechar.pedir('a2');
  assert.ok(m.dialogo.open);
  m.fechar.remover('a2');
  assert.ok(!m.dialogo.open);
});

test('tirar da fila de quem já saiu dela enquanto a pergunta estava na tela: nada é fechado', () => {
  let a = agente('A2', naFila(1));
  const m = comFechar(() => a);
  m.fechar.pedir('a2');
  a = agente('A2');
  m.confirmar();
  assert.deepEqual([m.fechados, m.avisos], [[], ['A2 já saiu da fila: nada foi feito.']]);
});

test('a janela de quem espera: com o Claude desligado não oferece "Abrir agora", que seria recusado', () => {
  const abertas: { acoes: { texto: string }[]; textos: string[] }[] = [];
  const nos: { textContent: string; dataset: object; replaceChildren: () => void }[] = [];
  const FilaDela = runInThisContext(`(function (Pecas) {${ler('agentes')}\n${ler('fila')}\nreturn Fila; })`)({
    h: (_: string, __: object, texto = '') => {
      const no = { textContent: texto, dataset: {}, replaceChildren: () => {} };
      nos.push(no);
      return no;
    },
    janela: (_: string, __: unknown, acoes: { texto: string }[]) => {
      abertas.push({ acoes, textos: nos.splice(0).map(n => n.textContent) });
      return { addEventListener: () => {}, open: true };
    },
  }) as typeof Fila;
  const mostrar = (motivo: string, porque?: string) => {
    const fila = { ...naFila(1, motivo).fila, porque };
    const missoes = [missao(agente('A1', { fila, task: null }))];
    const estado = () => ({ missoes }) as unknown as import('../comum/ipc').EstadoTela;
    FilaDela.criar({ ponte: {}, estado, tirar: () => {}, avisar: () => {} }).mostrar('a1');
    const { acoes, textos } = abertas.at(-1)!;
    return { acoes: acoes.map(a => a.texto), texto: textos.join(' ') };
  };
  assert.deepEqual(mostrar('memoria').acoes, ['Abrir agora', 'Tirar da fila']);
  const limite = mostrar('limite');
  assert.deepEqual(limite.acoes, ['Abrir agora', 'Tirar da fila']);
  assert.match(limite.texto, /quando as 5 horas do Claude voltarem.*abre no Claude e pode parar no meio/);
  const codex = mostrar('limite_codex', 'não cabe no Codex agora: sobram 18% até o teto');
  assert.deepEqual(codex.acoes, ['Abrir agora', 'Tirar da fila']);
  assert.match(
    codex.texto,
    /Motivo: não cabe no Codex agora: sobram 18% até o teto\. Ele .* quando couber no limite do Codex/,
  );
  assert.match(mostrar('codex').texto, /abre sozinho quando o Codex puder/);
  assert.doesNotMatch(limite.texto, /Motivo:/); // servidor antigo
  const desligado = mostrar('desligado');
  assert.deepEqual(desligado.acoes, ['Tirar da fila']);
  assert.match(desligado.texto, /quando você ligar o Claude de novo: Configurações, Suas IAs, Claude Code/);
});
