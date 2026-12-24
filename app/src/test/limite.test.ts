// O limite da conta na tela: a situação de cada agente, o amarelo de quem não continua sozinho e os avisos do sino, um por
// acontecimento. Com e sem o campo `limite`, que o servidor antigo não manda. O relógio é o dos testes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { estadoTela, type Arvore } from '../main/estado';

const fonte = ['agentes', 'avisos-limite', 'avisos']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const t = runInThisContext(
  `(function (window) {${fonte}\nreturn { visual, situacaoAgente, textoVolta, resumoMissao, avisosDoEstado }; })`,
)({}) as {
  visual: typeof visual;
  situacaoAgente: typeof situacaoAgente;
  textoVolta: typeof textoVolta;
  resumoMissao: typeof resumoMissao;
  avisosDoEstado: typeof avisosDoEstado;
};

// hora local, como a tela mostra
const em = (h: number, min = 0, dia = 22) => new Date(2026, 11, dia, h, min).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const VOLTA = iso(em(23, 30));

type Limite = { situacao: string; volta?: string; sozinho: boolean };
const espera: Limite = { situacao: 'esperando', volta: VOLTA, sozinho: true };
const semHora: Limite = { situacao: 'esperando', sozinho: true };
const cancelada: Limite = { situacao: 'cancelada', volta: VOLTA, sozinho: false };

type Extra = Partial<Arvore['missoes'][number]['agentes'][number]>;
/** A árvore de uma missão: cada item é o código e o que o servidor diz a mais dele. O estado é o que a tela recebe. */
const tela = (...agentes: [string, Extra?][]) =>
  estadoTela(
    {
      ws: 'w',
      nome: 'p',
      caminho: 'c',
      missoes: [
        {
          codigo: 'M1',
          nome: 'm',
          agentes: agentes.map(([codigo, extra], i) => ({
            id: i + 1,
            codigo,
            papel: codigo[0] === 'O' ? 'orquestrador' : 'ajudante',
            estado: 'vivo',
            ...(codigo[0] === 'O' ? {} : { task: `00${i}-uma-task` }),
            ...extra,
          })),
          tasks: [],
        },
      ],
    },
    1,
  ).missoes;
const cinco = (limite?: Limite) => tela(...['O1', 'A1', 'A2', 'A3', 'A4'].map(c => [c, { limite }] as [string, Extra]));
const um = (limite?: Limite, extra?: Extra) => tela(['A1', { limite, ...extra }]);

/** Passa os estados pelo sino, na hora de cada um, e devolve o que há nele sobre o limite, do mais velho ao mais novo. */
function sino(avisar = true) {
  let registro: ReturnType<typeof t.avisosDoEstado> | null = null;
  return {
    ver(missoes: MissaoTela[], agora: number) {
      // o que a tela guarda na sessão: recarregar lê daqui
      registro = t.avisosDoEstado(JSON.parse(JSON.stringify(registro)), missoes, avisar, agora);
      return this.avisos();
    },
    avisos: () =>
      [...registro!.lista].reverse().map(v => `${v.titulo ?? v.codigo}: ${v.texto}${v.lido ? ' (lido)' : ''}`),
    lista: () => registro!.lista,
    ler: () => registro!.lista.forEach(v => (v.lido = true)),
  };
}
const ACABOU = 'O limite acabou: 5 esperando; continuam sozinhos às 23h30.';

test('continua sozinho: situação própria, sem amarelo, com e sem a hora', () => {
  const [a] = um(espera)[0].agentes;
  assert.equal(t.visual(a), 'limite');
  assert.deepEqual([a.precisa, a.pergunta, a.desde, a.limite], [false, '', '', { ...espera, volta: VOLTA }]);
  assert.equal(t.situacaoAgente({ ...a, limite: { ...a.limite!, volta: '' } }), 'esperando o limite');
  assert.equal(t.resumoMissao(um(espera)[0], () => true).selo, '');
  assert.equal(t.textoVolta(VOLTA, em(23)), 'volta às 23h30');
  assert.equal(t.textoVolta(iso(em(10, 0, 27)), em(23)), 'volta em 27/12 às 10h');
  assert.equal(t.textoVolta(VOLTA, em(23, 31)), '');
  assert.equal(t.textoVolta('', em(23)), '');
});

test('não continua sozinho: entra no amarelo, com o motivo e o que fazer, em cada situação', () => {
  // o ajudante quem manda seguir é o orquestrador; no orquestrador e no ajudante reaberto, o dono
  const caso: [string, RegExp, RegExp][] = [
    ['esperando', /não continua sozinho.*Veja o terminal/, /não continua sozinho.*Veja o terminal/],
    ['falta-enter', /Aperte Enter no terminal dele/, /Aperte Enter no terminal dele/],
    ['parou', /desistiu.*o orquestrador manda ele continuar/, /desistiu.*peça no terminal dele para continuar/],
    ['cancelada', /cancelada.*o orquestrador manda ele continuar/, /cancelada.*peça lá para continuar/],
    ['nova-no-servidor', /não continua sozinho.*Veja o terminal/, /não continua sozinho.*Veja o terminal/],
  ];
  for (const [situacao, doAjudante, doDono] of caso)
    for (const volta of [VOLTA, undefined]) {
      const limite = { situacao, volta, sozinho: false };
      const [a] = um(limite)[0].agentes;
      assert.equal(t.visual(a), 'precisa', situacao);
      assert.match(a.pergunta, doAjudante, situacao);
      assert.match(um(limite, { reaberto: true })[0].agentes[0].pergunta, doDono, situacao);
      assert.match(tela(['O1', { limite }])[0].agentes[0].pergunta, doDono, situacao);
    }
});

test('sem o campo (servidor antigo), e com pergunta aberta na tela dele: como sempre', () => {
  const [a] = um()[0].agentes;
  assert.deepEqual([t.visual(a), 'limite' in a, a.precisa], ['trabalhando', false, false]);
  const [b] = um(cancelada, { esperando: true, pergunta: 'qual?' })[0].agentes;
  assert.deepEqual([t.visual(b), 'limite' in b, b.pergunta], ['precisa', false, 'qual?']);
  const s = sino();
  s.ver(um(), em(23));
  assert.deepEqual(s.ver(um(), em(23, 31)), []);
});

test('um aviso quando acaba e um quando volta, mesmo com os cinco chegando e voltando um a um', () => {
  const s = sino();
  s.ver(cinco(), em(23));
  s.ver(tela(['O1'], ['A1', { limite: espera }]), em(23, 11));
  assert.deepEqual(s.ver(cinco(espera), em(23, 20)), [ACABOU]);
  s.ler();
  assert.deepEqual(s.ver(cinco(espera), em(23, 25)), [`${ACABOU} (lido)`]); // recarregar não repete
  assert.deepEqual(s.ver(cinco(espera), em(23, 31)), [`${ACABOU} (lido)`]); // a hora passou e eles ainda não voltaram

  const voltaram = (n: number) =>
    tela(
      ...['O1', 'A1', 'A2', 'A3', 'A4'].map((c, i) => [c, { limite: i < n ? undefined : espera }] as [string, Extra]),
    );
  for (const [n, seg] of [
    [1, 0],
    [2, 40],
    [3, 70],
    [4, 100],
  ])
    assert.equal(s.ver(voltaram(n), em(23, 31) + seg * 1000).length, 1, `antes de juntar, ${n}`);
  assert.deepEqual(s.ver(voltaram(5), em(23, 33)), [
    `${ACABOU} (lido)`,
    'O limite voltou: Continuaram: O1, A1, A2, A3, A4.',
  ]);
  s.ler();
  assert.equal(s.ver(voltaram(5), em(23, 40)).length, 2);
});

test('o aviso da volta sai com o passar do tempo, e quem atrasa entra nele', () => {
  const s = sino();
  const dois = (a?: Limite, b?: Limite) => tela(['A1', { limite: a }], ['A2', { limite: b }]);
  s.ver(dois(), em(23));
  s.ver(dois(semHora, semHora), em(23, 1));
  assert.equal(s.ver(dois(undefined, semHora), em(23, 31)).length, 1);
  assert.equal(s.ver(dois(undefined, semHora), em(23, 32)).length, 1);
  assert.equal(s.ver(dois(undefined, semHora), em(23, 33))[1], 'O limite voltou: Continuou: A1.');
  assert.deepEqual(s.ver(dois(), em(23, 36)).slice(1), ['O limite voltou: Continuaram: A1, A2.']);
});

test('o limite que acaba de novo dá aviso novo', () => {
  const s = sino();
  s.ver(um(), em(20));
  s.ver(um(espera), em(21));
  s.ver(um(), em(23, 31));
  s.ver(um(), em(23, 34));
  const depois = { ...espera, volta: iso(em(4, 30, 23)) };
  assert.deepEqual(s.ver(um(depois), em(23, 50)).slice(2), [
    'O limite acabou: 1 esperando; continua sozinho em 23/12 às 04h30.',
  ]);
  // e também quando a volta não chegou a ser vista: só a hora mais tarde conta
  const maisTarde = { ...espera, volta: iso(em(9, 30, 23)) };
  assert.equal(s.ver(um(maisTarde), em(4, 31, 23)).length, 4);
});

test('antes da hora, o dono que escreve para um deles não é a volta, e ele parar de novo não repete', () => {
  const s = sino();
  s.ver(um(), em(20));
  s.ver(um(espera), em(21));
  assert.equal(s.ver(um(), em(21, 5)).length, 1);
  assert.equal(s.ver(um(), em(21, 30)).length, 1);
  assert.equal(s.ver(um(espera), em(21, 31)).length, 1);
});

test('quem para, segue um instante e para de novo (sem hora) não dá aviso de volta', () => {
  const s = sino();
  s.ver(um(), em(20));
  s.ver(um(semHora), em(21));
  s.ver(um(), em(21, 1));
  assert.equal(s.ver(um(semHora), em(21, 2)).length, 1);
  assert.equal(s.ver(um(semHora), em(21, 30)).length, 1);
});

test('desistiu depois: o mesmo aviso diz quem e o que fazer, e volta a não lido; o aviso é um só', () => {
  const s = sino();
  const dois = (a: Limite) => tela(['A1', { limite: a }], ['A2', { limite: espera }]);
  s.ver(tela(['A1'], ['A2']), em(20));
  s.ver(dois(espera), em(21));
  s.ler();
  const [aviso] = s.ver(dois(cancelada), em(21, 10));
  assert.match(aviso, /1 esperando; continua sozinho às 23h30\. A1 não continua sozinho\. A espera do limite foi/);
  assert.doesNotMatch(aviso, /\(lido\)/);
  assert.equal(s.lista().length, 1); // e nenhum "precisa de você" por agente
  assert.deepEqual([s.lista()[0].pendente, s.lista()[0].id], [true, 'w-1']);
});

test('vários que não continuam sozinhos entram num aviso só', () => {
  const s = sino();
  s.ver(cinco(), em(20));
  assert.deepEqual(s.ver(cinco({ ...cancelada, situacao: 'esperando' }), em(21)), [
    'O limite acabou: 5 não continuam sozinhos: O1, A1, A2, A3, A4. Veja os terminais.',
  ]);
});

test('app que acabou de abrir: quem já esperava não vira aviso, mas a volta dele sim', () => {
  const s = sino();
  assert.deepEqual(s.ver(um(espera), em(21)), []);
  s.ver(um(), em(23, 31));
  assert.deepEqual(s.ver(um(), em(23, 34)), ['O limite voltou: Continuou: A1.']);
  const preso = sino();
  assert.match(preso.ver(um(cancelada), em(21))[0], /\(lido\)$/);
});

test('quem foi fechado parado não conta como quem continuou', () => {
  const s = sino();
  s.ver(um(), em(20));
  s.ver(um(espera), em(21));
  s.ver(um(undefined, { estado: 'encerrado' }), em(23, 31));
  assert.equal(s.ver(um(undefined, { estado: 'encerrado' }), em(23, 40)).length, 1);
  // o acontecimento fechou: parar de novo é outro
  assert.equal(s.ver(tela(['A1', { estado: 'encerrado' }], ['A2', { limite: espera }]), em(22)).length, 2);
});

test('opção desligada: a situação continua nos agentes, e nada vai ao sino', () => {
  const s = sino(false);
  s.ver(um(), em(20));
  assert.deepEqual(s.ver(um(cancelada), em(21)), []);
  s.ver(um(), em(23, 31));
  assert.deepEqual(s.ver(um(), em(23, 40)), []);
  assert.equal(t.visual(um(cancelada)[0].agentes[0]), 'precisa');
});

test('missão arquivada sai do sino, e trazida de volta não repete o que já tinha avisado', () => {
  const agente = {
    id: 'ab-2',
    codigo: 'A1',
    papel: 'ajudante',
    situacao: 'entregou',
    precisa: false,
    task: '001-x',
    desde: iso(em(10)),
    resumo: 'feito',
    prova: null,
  } as AgenteTela;
  const missao = (extra: Partial<MissaoTela> = {}, agentes = [agente]) =>
    ({ codigo: 'M1', nome: 'm', agentes, frentes: [], perguntas: [], ...extra }) as MissaoTela;
  let r = t.avisosDoEstado(null, [missao({}, [])], true, em(9));
  r = t.avisosDoEstado(r, [missao()], true, em(10));
  assert.equal(r.lista.length, 1);
  r = t.avisosDoEstado(r, [missao({ arquivada: true })], true, em(11));
  assert.deepEqual(r.lista, []);
  r = t.avisosDoEstado(r, [missao()], true, em(12));
  assert.deepEqual(r.lista, []);
});
