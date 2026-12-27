// Os limites das contas: a resposta do servidor (e a falta dela), as contas da barra e do quadro, as configurações e o aviso
// do teto, um por janela. O relógio é o dos testes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { validar } from '../comum/ipc';
import { usoTela, type UsoTela } from '../comum/uso';
import { ErroHttp } from '../main/pedido';
import { limites } from '../main/uso';
import { documento, El } from './dom-falso';

const fonte = ['agentes', 'marcas', 'uso', 'avisos-limite', 'avisos', 'config-limite']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const t = runInThisContext(
  `(function (window) {${fonte}\nreturn { tempoAteRenovar, usoNaBarra, usoDaIa, fraseUso, resumoDaBarra, juntarTeto, ConfigLimite }; })`,
)({}) as {
  tempoAteRenovar: typeof tempoAteRenovar;
  usoNaBarra: typeof usoNaBarra;
  usoDaIa: typeof usoDaIa;
  fraseUso: typeof fraseUso;
  resumoDaBarra: typeof resumoDaBarra;
  juntarTeto: typeof juntarTeto;
  ConfigLimite: typeof ConfigLimite;
};

const MIN = 60000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
const AGORA = new Date(2026, 11, 23, 8, 0).getTime();
const daqui = (ms: number) => new Date(AGORA + ms).toISOString();

type Janela = { nome: string; usado: number; volta?: string; grupo?: string };
const cinco = (usado: number, volta = daqui(3 * HORA)): Janela => ({ nome: '5 horas', usado, volta });
const semana = (usado: number, volta = daqui(4 * DIA + 11 * HORA)): Janela => ({ nome: 'semana', usado, volta });
const claude = (...janelas: Janela[]) => ({ ia: 'claude', janelas, quando: daqui(-MIN) });
/** O que a tela recebe quando o servidor diz isto. */
const recebe = (ias: object[], mais = {}): UsoTela =>
  usoTela({ ligado: true, lendo: false, teto5h: 90, tetoSemana: 90, ias, ...mais });
const barra = (ia: object, mais = {}, agora = AGORA) => t.usoNaBarra(recebe([ia], mais), agora)![0];

test('o tempo até renovar: curto na barra, inteiro no quadro', () => {
  const casos: [number, string, string][] = [
    [4 * DIA + 11 * HORA, '4d', '4d 11h'],
    [2 * DIA, '2d', '2d'],
    [36 * HORA + 20 * MIN, '36h', '1d 12h'],
    [HORA + 21 * MIN, '1h', '1h 21min'],
    [HORA, '1h', '1h'],
    [50 * MIN, '50min', '50min'],
    [1000, '1min', '1min'],
    [0, '', ''],
    [-HORA, '', ''],
  ];
  for (const [falta, curto, inteiro] of casos) {
    assert.equal(t.tempoAteRenovar(daqui(falta), AGORA), curto);
    assert.equal(t.tempoAteRenovar(daqui(falta), AGORA, true), inteiro);
  }
  assert.equal(t.tempoAteRenovar('', AGORA), '');
});

test('a barra segue a janela mais perto do teto dela, e não a mais usada', () => {
  assert.equal(barra(claude(cinco(17), semana(50))).apertada!.nome, 'semana');
  assert.equal(barra(claude(cinco(60), semana(50))).apertada!.nome, '5 horas');
  const tetos = { teto5h: 100, tetoSemana: 60 };
  assert.equal(barra(claude(cinco(70), semana(55)), tetos).apertada!.nome, 'semana');
  // a de 5 horas vem em cima, em qualquer ordem que o servidor mande
  assert.deepEqual(
    barra(claude(semana(50), cinco(17))).conta.map(j => j.nome),
    ['5 horas', 'semana'],
  );
});

test('o limite de um modelo só fica no quadro, menos na IA que não tem outro', () => {
  const r = barra(claude(cinco(17), semana(50), { ...semana(99), grupo: 'Fable' }));
  assert.deepEqual([r.nivel, r.conta.length, r.janelas.length], ['livre', 2, 3]);
  const so = barra({
    ...claude({ ...semana(14.1), grupo: 'Gemini' }, { ...semana(85), grupo: 'Outros' }),
    ia: 'antigravity',
  });
  assert.deepEqual([so.nivel, so.conta.map(j => j.grupo), so.janelas.length], ['perto', ['Outros'], 2]);
});

test('a barra mostra só os limites do Claude que o dono escolheu; sem a escolha, os da conta', () => {
  const u = recebe([claude(semana(85), cinco(17), { ...semana(99), grupo: 'Fable' })]);
  const inteiro = t.usoNaBarra(u, AGORA)![0];
  const com = (h5: boolean, sem: boolean, fable: boolean) => {
    const r = t.resumoDaBarra(inteiro, { claude_barra_5h: h5, claude_barra_semana: sem, claude_barra_fable: fable });
    return { usos: r.conta.map(j => j.usado), nivel: r.nivel, frase: t.fraseUso(r, AGORA) };
  };
  assert.deepEqual([com(true, true, false).usos, com(true, true, false).nivel], [[17, 85], 'perto']);
  assert.deepEqual([com(true, false, false).usos, com(true, false, false).nivel], [[17], 'livre']); // a cor é do que se vê
  const tudo = com(true, true, true);
  assert.deepEqual([tudo.usos, tudo.nivel], [[17, 85, 99], 'teto']);
  assert.match(tudo.frase, /no teto, usou 17% das 5 horas e 85% da semana e 99% da semana do Fable/);
  assert.equal(com(false, false, false).frase, 'Claude Code: nenhum limite escolhido para a barra');
  assert.deepEqual([inteiro.nivel, inteiro.conta.length], ['perto', 2]); // o quadro e o aviso do teto não mudam
  for (const antiga of [null, {}]) assert.equal(t.resumoDaBarra(inteiro, antiga), inteiro);
  const codex = t.usoNaBarra(recebe([{ ...claude(semana(50)), ia: 'codex' }]), AGORA)![0];
  assert.equal(t.resumoDaBarra(codex, { claude_barra_5h: false, claude_barra_semana: false }), codex);
  // cada IA esconde os dela; no Antigravity, que só tem limite por grupo, vale o grupo mais usado
  const agy = t.usoNaBarra(
    recebe([
      {
        ...claude({ ...cinco(30), grupo: 'A' }, { ...cinco(60), grupo: 'B' }, { ...semana(85), grupo: 'A' }),
        ia: 'antigravity',
      },
    ]),
    AGORA,
  )![0];
  const so5h = t.resumoDaBarra(agy, { antigravity_barra_5h: true, antigravity_barra_semana: false });
  assert.deepEqual([so5h.conta.map(j => j.usado), so5h.nivel], [[60], 'livre']);
  assert.deepEqual(t.resumoDaBarra(codex, { codex_barra_5h: true, codex_barra_semana: false }).conta, []);
});

test('cada IA tem os tetos dela na barra, no quadro e no aviso; sem eles, valem os de todas', () => {
  const ias = [claude(semana(75)), { ...claude(semana(75)), ia: 'codex', tetoSemana: 70 }];
  const u = recebe(ias);
  assert.deepEqual(
    t.usoNaBarra(u, AGORA)!.map(r => r.nivel),
    ['livre', 'teto'],
  );
  const { lista } = t.juntarTeto({}, [], u, { avisar: true, agora: AGORA });
  assert.deepEqual(
    lista.map(v => v.titulo),
    ['Codex no teto da semana'],
  );
  assert.match(lista[0].texto, /com o teto em 70%/);
  // lado principal antigo: um par só
  const antigo = { ...u, tetoSemana: 70, ias: u.ias.map(i => ({ ...i, teto5h: undefined, tetoSemana: undefined })) };
  assert.deepEqual(
    t.usoNaBarra(antigo, AGORA)!.map(r => r.nivel),
    ['teto', 'teto'],
  );
});

test('o servidor antigo não manda contas, e nada delas aparece na resposta', () => {
  const antigo = recebe([claude(semana(75))]);
  assert.deepEqual(['contas' in antigo, 'conta' in antigo.ias[0]], [false, false]);
  // com elas, a linha da IA é a mesma, e a conta de uma IA que não se conhece fica de fora
  const contas = [claude(semana(75)), { ...claude(semana(10)), conta: 'claude-2' }, { ia: 'outra', conta: 'outra-2' }];
  const novo = recebe([claude(semana(75))], { contas });
  assert.deepEqual(novo.ias, antigo.ias);
  assert.deepEqual(
    novo.contas!.map(c => [c.conta, c.janelas[0].usado, c.tetoSemana]),
    [
      [undefined, 75, 90],
      ['claude-2', 10, 90],
    ],
  );
  assert.equal(recebe([], { contas: 'x' }).contas, undefined);
});

test('livre, perto (10 pontos) e no teto, pelo teto de cada janela', () => {
  const casos: [number, string][] = [
    [0, 'livre'],
    [79.9, 'livre'],
    [80, 'perto'],
    [89.9, 'perto'],
    [90, 'teto'],
    [100, 'teto'],
  ];
  for (const [usado, nivel] of casos) assert.equal(barra(claude(cinco(usado))).nivel, nivel, String(usado));
  assert.equal(barra(claude(semana(85)), { tetoSemana: 80 }).nivel, 'teto');
  // a cor nunca vai sozinha
  assert.equal(
    t.fraseUso(barra(claude(cinco(89.9), semana(50))), AGORA),
    'Claude Code: perto do teto, usou 89% das 5 horas e 50% da semana, renova em 3h',
  );
});

test('número velho, sem leitura e janela que já renovou: apagado, com o motivo e sem alerta', () => {
  const velha = barra({ ...claude(cinco(99)), velha: true, semLeitura: 'Claude Code não está conectado' });
  assert.deepEqual([velha.vale, velha.nivel, velha.palavra], [false, 'livre', 'sem leitura']);
  assert.equal(t.fraseUso(velha, AGORA), 'Claude Code não está conectado');
  const semLogin = barra({
    ...claude(cinco(99)),
    velha: true,
    semLeitura: 'Sem login. Entre na sua conta',
  });
  assert.equal(t.fraseUso(semLogin, AGORA), 'Claude Code: Sem login. Entre na sua conta');
  const nunca = barra({ ia: 'codex', semLeitura: 'Não lida' });
  assert.equal(t.fraseUso(nunca, AGORA), 'Codex: Não lida');
  assert.deepEqual([nunca.vale, nunca.conta, nunca.apertada], [false, [], null]); // nenhum 0% inventado
  const renovou = barra(claude(cinco(99, daqui(HORA)), semana(50)), {}, AGORA + HORA);
  assert.deepEqual([renovou.vale, renovou.nivel, renovou.janelas.length], [false, 'livre', 1]);
  assert.equal(renovou.motivo, 'O limite renovou. Lendo de novo em breve');
});

test('no menu de abrir: a janela mais perto do teto; sem leitura, desligado ou servidor antigo, nada', () => {
  const u = recebe([claude(cinco(84), semana(50))]);
  const d = t.usoDaIa(u, 'claude', AGORA)!;
  assert.deepEqual([d.usado, d.falta, d.resumo.nivel], [84, '3h', 'perto']);
  assert.equal(t.usoDaIa(u, 'codex', AGORA), null);
  assert.equal(t.usoDaIa(recebe([{ ...claude(cinco(99)), velha: true }]), 'claude', AGORA), null);
  assert.equal(t.usoDaIa(recebe([claude(cinco(10))], { ligado: false }), 'claude', AGORA), null);
  assert.equal(t.usoDaIa(null, 'claude', AGORA), null);
});

test('sem IA instalada, desligado ou servidor antigo: nada na barra', () => {
  const fora = { ia: 'codex', ausente: true, semLeitura: 'Codex não está instalado' };
  assert.equal(t.usoNaBarra(recebe([fora]), AGORA), null);
  assert.equal(t.usoNaBarra(recebe([claude(cinco(10))], { ligado: false }), AGORA), null);
  assert.equal(t.usoNaBarra(null, AGORA), null);
  assert.deepEqual(
    t.usoNaBarra(recebe([fora, claude(cinco(10))]), AGORA)!.map(r => r.ia),
    ['claude'],
  );
});

test('a resposta do servidor é conferida: o que falta vira padrão e o que não se entende sai', () => {
  const u = usoTela({
    ligado: true,
    teto5h: 'alto',
    ias: [
      { ia: 'nova', janelas: [cinco(5)] },
      { ia: 'claude', janelas: [{ nome: 'semana', usado: 130, volta: 'amanhã' }, { nome: 'x' }, null], novo: 1 },
    ],
  });
  assert.deepEqual([u.lendo, u.teto5h, u.tetoSemana, u.ias.length], [false, 90, 90, 1]);
  assert.deepEqual([u.ias[0].teto5h, u.ias[0].tetoSemana], [90, 90]);
  assert.deepEqual(u.ias[0].janelas, [{ nome: 'semana', grupo: '', usado: 100, volta: '' }]);
  assert.deepEqual([u.ias[0].velha, u.ias[0].usoPago, u.ias[0].semLeitura], [false, false, '']);
  const tetos = { teto5h: 70, tetoSemana: 80 };
  const ias = [{ ia: 'claude' }, { ia: 'codex', teto5h: 60, tetoSemana: 101 }];
  assert.deepEqual(
    usoTela({ ligado: true, ...tetos, ias }).ias.map(i => [i.teto5h, i.tetoSemana]),
    [
      [70, 80], // servidor antigo: um teto para as três
      [60, 80],
    ],
  );
  for (const ruim of [null, 'x', {}, { ligado: true }]) assert.throws(() => usoTela(ruim));
});

/** O lado principal com um servidor de mentira. */
function bancada(responder: (rota: string) => unknown) {
  const rotas: string[] = [];
  const usos: (UsoTela | null)[] = [];
  const erros: string[] = [];
  const pedir = async <R>(rota: string, corpo?: object) => {
    rotas.push(`${corpo ? 'POST' : 'GET'} ${rota}`);
    return (await responder(rota)) as R;
  };
  return { ...limites({ pedir }, { uso: u => usos.push(u), erro: m => erros.push(m) }), rotas, usos, erros };
}

test('ler e atualizar usam as rotas do servidor; o antigo vira null', async () => {
  const b = bancada(() => ({ ligado: true, lendo: true, ias: [] }));
  await b.ler();
  await b.atualizar();
  assert.deepEqual(b.rotas, ['GET /api/uso', 'POST /api/uso/ler']);
  assert.deepEqual([b.usos.length, b.usos[1]!.lendo], [2, true]);
  const antigo = bancada(() => Promise.reject(new ErroHttp(404, '404 page not found')));
  await antigo.ler();
  assert.deepEqual([antigo.usos, antigo.erros], [[null], []]);
});

test('servidor fora do ar: a leitura cala, o clique diz o que houve e a tela recebe o último número', async () => {
  let cair = false;
  const b = bancada(() => (cair ? Promise.reject(new ErroHttp(503, 'saindo')) : { ligado: true, ias: [] }));
  await b.ler();
  cair = true;
  await b.ler();
  assert.deepEqual([b.usos.length, b.erros], [1, []]);
  await b.atualizar();
  assert.deepEqual(b.erros, ['O servidor do compasso não respondeu. Tente de novo.']);
  assert.deepEqual([b.usos.length, b.usos[1]], [2, b.usos[0]]);
});

test('a tela pede a leitura sem argumento, e os ajustes só passam dentro da faixa', () => {
  assert.deepEqual(validar('uso-ler', []), []);
  assert.throws(() => validar('uso-ler', ['claude']));
  const bom = { uso_ligado: false, uso_a_cada_min: 60, uso_teto_5h_pct: 50, uso_teto_semana_pct: 100 };
  assert.deepEqual(validar('config-mudar', [bom]), [bom]);
  for (const ruim of [{ uso_ligado: 1 }, { uso_a_cada_min: 4 }, { uso_teto_5h_pct: 49 }, { uso_teto_semana_pct: 101 }])
    assert.throws(() => validar('config-mudar', [ruim]), JSON.stringify(ruim));
});

test('configurações: ligado, desligado e servidor antigo', () => {
  const base = { bypass_orquestrador: true };
  const cheia = { ...base, uso_ligado: true, uso_a_cada_min: 7 };
  assert.deepEqual([t.ConfigLimite.estado(cheia).uso, t.ConfigLimite.estado(cheia).numeros], [true, [7]]);
  assert.match(t.ConfigLimite.estado({ ...cheia, uso_ligado: false }).fraseUso, /nenhuma IA é lida/);
  for (const c of [null, base]) assert.equal(t.ConfigLimite.estado(c).uso, undefined);
});

/** O sino, com o que fica guardado entre uma leitura e outra. */
function sino(avisar = true) {
  let tetos: ReturnType<typeof juntarTeto>['tetos'] = {};
  let lista: Aviso[] = [];
  return {
    ver(ia: object, agora = AGORA, mais = {}) {
      const r = t.juntarTeto(JSON.parse(JSON.stringify(tetos)), lista, recebe([ia], mais), { avisar, agora });
      ({ tetos, lista } = r);
      return lista.map(v => v.titulo);
    },
    reabrir: () => void (lista = []), // a lista é da sessão; os tetos avisados, do computador
    lista: () => lista,
  };
}
const SEMANA = 'Claude Code no teto da semana';
const CINCO = 'Claude Code no teto das 5 horas';

test('teto das 5 horas do Claude: o aviso diz o que o ajudante novo faz; a semana e o servidor antigo, como antes', () => {
  const texto = (ia: object, opcoes: object) =>
    t.juntarTeto({}, [], recebe([ia]), { avisar: true, agora: AGORA, ...opcoes }).lista[0].texto;
  const fim = (opcoes: object) =>
    texto(claude(cinco(95)), opcoes)
      .split('. ')
      .at(-1);
  assert.equal(fim({ esperam: true }), 'Os ajudantes novos esperam na fila até ele voltar.');
  assert.equal(
    fim({ esperam: true, noCodex: true }),
    'Os ajudantes novos das linhas marcadas vão para o Codex, e os outros esperam na fila até ele voltar.',
  );
  assert.equal(
    fim({ esperam: false, noCodex: true }),
    'Os ajudantes novos das linhas marcadas vão para o Codex, e os outros continuam abrindo no Claude.',
  );
  for (const x of [{}, { esperam: false }]) assert.match(fim(x)!, /^É só um aviso: os ajudantes continuam abrindo/);
  assert.match(texto(claude(semana(95)), { esperam: true, noCodex: true }), /É só um aviso/);
  assert.match(
    texto(claude(semana(95)), { esperam: true, noCodex: true, codexSegura: true }),
    /linhas marcadas vão para o Codex, e os outros continuam abrindo no Claude\.$/,
  );
  assert.match(texto(claude(semana(95)), { esperam: true, codexSegura: true }), /É só um aviso/);
  const codex = { ...claude(cinco(95)), ia: 'codex' };
  assert.match(texto(codex, {}), /É só um aviso: os terminais/);
  assert.match(
    texto(codex, { codexSegura: true }),
    /Os ajudantes novos dele esperam na fila, e os terminais continuam/,
  );
});

// uma história por linha, lida de cima para baixo: o que o sino mostra depois de cada leitura
test('o sino do teto avisa uma vez por janela, também depois de reabrir o app', () => {
  type Sino = ReturnType<typeof sino>;
  type Passo = [ia: object, fica: string[] | null, agora?: number, mais?: object] | ((s: Sino) => void);
  const reabrir = (s: Sino) => s.reabrir();
  const passou = AGORA + 3 * HORA + 5 * MIN;
  const depois = daqui(8 * HORA);
  const semHora = (usado: number) => claude({ nome: 'semana', usado });
  const historias: [nome: string, avisar: boolean, passos: Passo[]][] = [
    [
      'passar do teto avisa uma vez',
      true,
      [
        [claude(cinco(10), semana(89.9)), []],
        [claude(cinco(10), semana(90)), [SEMANA]],
        s =>
          assert.match(
            s.lista()[0].texto,
            /^90% usado, com o teto em 90%\. O limite volta em 27\/12 às 19h\. É só um aviso/,
          ),
        [claude(cinco(10), semana(97)), [SEMANA]],
        // a hora da volta varia alguns segundos entre leituras
        [claude(cinco(10), semana(98, daqui(4 * DIA + 11 * HORA + 12000))), [SEMANA]],
        [claude(cinco(95), semana(98)), [SEMANA, CINCO]],
        reabrir,
        [claude(cinco(95), semana(98)), []],
      ],
    ],
    [
      'a janela seguinte avisa de novo; o número de antes dela, não',
      true,
      [
        [claude(cinco(95)), null],
        reabrir,
        [claude(cinco(95)), [], passou], // ainda a leitura velha
        [{ ...claude(cinco(95, depois)), velha: true }, [], passou],
        [claude(cinco(3, depois)), [], passou],
        [claude(cinco(92, depois)), [CINCO], passou + HORA],
      ],
    ],
    [
      'renovar antes da hora libera o aviso; subir e baixar o teto, não',
      true,
      [
        [claude(semana(92)), null],
        reabrir,
        [claude(semana(92)), null, AGORA, { tetoSemana: 95 }],
        [claude(semana(92)), []],
        [claude(semana(2, daqui(7 * DIA))), null],
        [claude(semana(91, daqui(7 * DIA))), [SEMANA]],
      ],
    ],
    [
      'sem a hora da volta, avisa uma vez até o uso baixar',
      true,
      [[semHora(95), null], [semHora(96), [SEMANA]], reabrir, [semHora(5), null], [semHora(95), [SEMANA]]],
    ],
    ['com o aviso desligado nada vai ao sino', false, [[claude(semana(95)), []]]],
    ['o limite de um modelo só não avisa', true, [[claude(semana(50), { ...semana(99), grupo: 'Fable' }), []]]],
    ['com a leitura desligada, nada', true, [[claude(semana(95)), [], AGORA, { ligado: false }]]],
  ];
  for (const [nome, avisar, passos] of historias) {
    const s = sino(avisar);
    passos.forEach((passo, i) => {
      if (typeof passo === 'function') return passo(s);
      const [ia, fica, agora, mais] = passo;
      const titulos = s.ver(ia, agora, mais);
      if (fica) assert.deepEqual(titulos, fica, `${nome}, passo ${i + 1}`);
    });
  }
});

test('abrir o quadro pede uma leitura, e reabrir em seguida não vira recado', () => {
  const scripts = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'uso'].map(n =>
    readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'),
  );
  const Uso = runInThisContext(`(function (window, document) {
    class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
    ${scripts.join('\n')}\nreturn Uso; })`)({}, documento) as {
    criar(b: El, q: El, a: { atualizar(): void; ajustar(): void }): { mostrar(u: UsoTela): void };
  };
  let toggle: (e: object) => void = () => {};
  let pedidos = 0;
  const [botao, quadro] = [new El('button'), new El('div')];
  quadro.addEventListener = (nome: string, f: typeof toggle) => void (nome === 'toggle' && (toggle = f));
  quadro.matches = () => false;
  const uso = Uso.criar(botao, quadro, { atualizar: () => pedidos++, ajustar: () => {} });
  const lido = recebe([claude(cinco(17, '2999-01-01T00:00:00Z'))]); // o quadro usa o relógio de verdade
  uso.mostrar(lido);
  const abrir = () => toggle({ newState: 'open' });
  abrir();
  assert.equal(pedidos, 1);
  const numeros = quadro.textContent;
  assert.match(numeros, /17%/);
  // o servidor segurou o pedido: a resposta é a de antes, sem "lendo"
  uso.mostrar(lido);
  toggle({ newState: 'closed' });
  abrir();
  uso.mostrar(lido);
  assert.equal(pedidos, 2);
  assert.doesNotMatch(quadro.textContent, /nada novo/);
  assert.match(quadro.textContent, /17%/);
  // já lendo: não pede de novo
  uso.mostrar({ ...lido, lendo: true });
  abrir();
  assert.equal(pedidos, 2);
});
