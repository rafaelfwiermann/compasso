import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { estadoTela, type Arvore } from '../main/estado';

// agentes.js e avisos.js são scripts comuns: avaliados dentro de uma função, com um window de mentira.
const fonte = ['agentes', 'marcas', 'avisos']
  .map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8'))
  .join('\n');
const t = runInThisContext(
  `(function (window) {${fonte}\nreturn { montarLateral, dicaAgente, resumoMissao, proximoQuePrecisa, comPergunta, tempo, nomeAgente, visual, atualizarAvisos, fechaSemPerguntar, montarFrentes, falta, textoProva, destinoDaAba, apoioAvulso }; })`,
)({}) as {
  montarLateral: typeof montarLateral;
  apoioAvulso: typeof apoioAvulso;
  dicaAgente: typeof dicaAgente;
  resumoMissao: typeof resumoMissao;
  proximoQuePrecisa: typeof proximoQuePrecisa;
  comPergunta: typeof comPergunta;
  tempo: typeof tempo;
  nomeAgente: typeof nomeAgente;
  visual: typeof visual;
  atualizarAvisos: typeof atualizarAvisos;
  fechaSemPerguntar: typeof fechaSemPerguntar;
  montarFrentes: typeof montarFrentes;
  falta: typeof falta;
  textoProva: typeof textoProva;
  destinoDaAba: typeof destinoDaAba;
};

const agente = (codigo: string, extra: Partial<AgenteTela> = {}): AgenteTela => ({
  id: codigo.toLowerCase(),
  pai: null,
  codigo,
  papel: codigo[0] === 'O' ? 'orquestrador' : 'ajudante',
  situacao: 'trabalhando',
  fechado: false,
  task: codigo[0] === 'O' ? null : `0${codigo.slice(1)}-uma-task`,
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
const missao = (codigo: string, ...agentes: AgenteTela[]): MissaoTela => ({
  codigo,
  nome: `nome ${codigo}`,
  atual: false,
  aberta: true,
  agentes,
  frentes: [],
  perguntas: [],
});
const pergunta = (texto = 'qual?', desde = '2026-01-01T10:00:00Z') => ({ precisa: true, pergunta: texto, desde });
const codigos = (l: AgenteTela[]) => l.map(a => a.codigo);
const todosVivos = () => true;
/** Quem aparece dentro da missão, na ordem; null: fechada. */
const dentro = (v: ReturnType<typeof montarLateral>, i = 0) => {
  const d = v.missoes[i].dentro;
  return d && [...(d.orq ? [d.orq.codigo] : []), ...codigos(d.ajudantes), ...d.avulsos.map(a => a.id)];
};
const avulso = (id: string, missao = 'M1', vivo = true): AvulsoTela => ({
  id,
  tipo: 'claude',
  titulo: `Claude ${id}`,
  missao,
  vivo,
});

test('lateral: orquestrador primeiro, depois por urgência; quem precisa sobe, de qualquer missão', () => {
  const m1 = missao(
    'M1',
    agente('O1'),
    agente('A1', { situacao: 'entregou' }),
    agente('A2'),
    agente('A3', { situacao: 'abrindo' }),
    agente('A4', { situacao: 'falhou' }),
    agente('A5', pergunta()),
    agente('A6'),
  );
  const v = t.montarLateral([m1, missao('M2', agente('O2'), agente('A7', pergunta()))], 'M1', todosVivos);
  // quem precisa sobe para o alto e continua no lugar dele, com o sinal
  assert.deepEqual(dentro(v), ['O1', 'A5', 'A4', 'A2', 'A6', 'A3', 'A1']);
  assert.deepEqual(
    v.precisam.map(p => [p.a.codigo, p.missao, p.em]),
    [
      ['A5', 'M1', ''],
      ['A7', 'M2', 'nome M2'],
    ],
  );
});

test('lateral: encerrados e o orquestrador anterior não aparecem nem contam', () => {
  const velhos = Array.from({ length: 35 }, (_, i) => agente(`A${i + 1}`, { situacao: 'entregou', fechado: true }));
  const m = missao(
    'M1',
    agente('O1', { situacao: 'encerrado', anterior: true }),
    ...velhos,
    agente('O2'),
    agente('A36', { situacao: 'entregou' }), // entregou e segue de pé
    agente('A37', { situacao: 'entregou' }), // entregou e o processo acabou
    agente('A38', { situacao: 'falhou' }), // pede atenção mesmo sem processo
    agente('A39', { situacao: 'falhou', fechado: true }),
    agente('A40', { situacao: 'encerrado' }),
  );
  const v = t.montarLateral([m], 'M1', id => ['o2', 'a36'].includes(id));
  assert.deepEqual(dentro(v), ['O2', 'A38', 'A36']);
  assert.equal(v.missoes[0].abertos, 3);
});

test('lateral: missão fechada mostra o orquestrador para continuar, e não o conta como aberto', () => {
  const encerrado = { situacao: 'encerrado' } as const;
  const m = { ...missao('M1', agente('O1', encerrado), agente('A1', encerrado)), aberta: false };
  const v = t.montarLateral([m], 'M1', () => false);
  assert.deepEqual([dentro(v), v.missoes[0].abertos, v.missoes[0].situacao], [['O1'], 0, 'clique para continuar']);
});

test('lateral: 0, 1 e 8 missões, cada uma aberta ou fechada, com os avulsos dela e os sem missão', () => {
  const vazia = t.montarLateral([], '', todosVivos);
  assert.deepEqual([vazia.missoes, vazia.soltos, vazia.precisam], [[], null, []]);

  const avulsos = [avulso('v1'), avulso('v2', 'M1', false), avulso('v3', '')];
  const uma = t.montarLateral([missao('M1', agente('O1'))], 'M1', todosVivos, avulsos);
  assert.deepEqual([dentro(uma), uma.missoes[0].abertos], [['O1', 'v1', 'v2'], 2]); // o que saiu aparece e não conta
  assert.match(uma.missoes[0].frase, /^1 agente aberto, 1 terminal avulso$/);
  assert.deepEqual([uma.soltos!.abertos, uma.soltos!.dentro!.map(a => a.id)], [1, ['v3']]);

  const oito = Array.from({ length: 8 }, (_, i) => missao(`M${i + 1}`, agente(`O${i + 1}`)));
  const v = t.montarLateral(oito, 'M2', todosVivos, avulsos, c => !['M2', 'M5', 'M0'].includes(c));
  assert.deepEqual(
    v.missoes.map(m => m.codigo),
    oito.map(m => m.codigo),
  );
  // a que está à vista também pode ficar fechada; a fechada segue com o número e a situação
  assert.deepEqual(
    v.missoes.flatMap((m, i) => (m.dentro ? [] : [i + 1])),
    [2, 5],
  );
  assert.deepEqual(
    [v.missoes[1].abertos, v.missoes[1].situacao, v.soltos],
    [1, '1 trabalhando', { abertos: 1, dentro: null }],
  );
  // servidor ou lado principal antigos: sem avulsos no estado
  assert.equal(t.montarLateral(oito, 'M1', todosVivos, undefined).soltos, null);
});

test('missão: a situação é uma só, a mais importante', () => {
  const de = (...a: AgenteTela[]) => t.montarLateral([missao('M1', ...a)], 'M1', todosVivos).missoes[0].situacao;
  const parado = agente('O1', { parado: true });
  const naFila = (c: string) => agente(c, { situacao: 'abrindo', fila: { posicao: 1, motivo: 'app', demorou: false } });
  const falhou = agente('A8', { situacao: 'falhou' });
  const limite = agente('A9', { limite: { situacao: 'esperando', volta: '', sozinho: true } });
  assert.equal(de(agente('O1'), agente('A1'), agente('A2')), '3 trabalhando');
  assert.equal(de(parado), 'aberta');
  assert.equal(de(parado, agente('A1', { situacao: 'entregou' })), 'aberta');
  assert.equal(de(parado, agente('A1', { parado: true })), '2 parados');
  assert.equal(de(parado, naFila('A1')), '1 na fila');
  assert.equal(de(parado, limite), '1 esperando o limite');
  assert.equal(de(agente('O1'), naFila('A1'), falhou), '1 falhou');
  assert.equal(de(agente('O1'), falhou, agente('A1', pergunta())), '1 precisa de você');
  assert.equal(de(agente('O1', pergunta()), agente('A1', pergunta())), '2 precisam de você');
  assert.equal(de(), 'abrindo'); // criada agora, ainda sem orquestrador na árvore
  const fechada = (...a: AgenteTela[]) =>
    t.resumoMissao({ ...missao('M1', ...a), aberta: false }, id => id !== 'o1').situacao;
  const interrompido = agente('A1', { situacao: 'interrompido' });
  assert.equal(fechada(), 'clique para continuar');
  assert.equal(fechada(agente('O1', { situacao: 'encerrado' }), interrompido), 'clique para continuar');
  assert.equal(de(parado, interrompido), '1 interrompido');
  assert.equal(fechada(falhou, interrompido), '1 falhou');
  assert.equal(fechada(agente('A1', { parado: true })), '1 parado', 'não é o orquestrador: a missão não está aberta');
});

test('dica: código, task, situação com o tempo, modelo e IA', () => {
  const agora = Date.parse('2026-01-10T12:00:00Z');
  const dica = (c: string, extra: Partial<AgenteTela>) =>
    t.dicaAgente(agente(c, { desde: '2026-01-10T11:13:00Z', ...extra }), agora).split('\n');
  assert.deepEqual(dica('A1', {}), ['A1 01-uma-task', 'trabalhando há 47 min', 'Sonnet, Claude Code']);
  assert.deepEqual(dica('O1', { modelo: '', desde: '' }), ['O1 orquestrador', 'trabalhando', 'Claude Code']);
  assert.deepEqual(dica('A1', { ...pergunta('qual?', ''), modelo: '' }), [
    'A1 01-uma-task',
    'precisa de você',
    'Claude Code',
    'qual?',
  ]);
  assert.equal(dica('A1', { situacao: 'encerrado', naoAbriu: 'dono' })[1], 'não abriu: tirado da fila por você');
});

test('missão: contagem e selo', () => {
  const resumo = (...a: AgenteTela[]) => {
    const { abertos, selo, frase } = t.resumoMissao(missao('M1', ...a), todosVivos);
    return [abertos, selo, frase];
  };
  const falhou = agente('A1', { situacao: 'falhou' });
  assert.deepEqual(resumo(agente('O1')), [1, '', '1 agente aberto']);
  assert.deepEqual(resumo(agente('O1'), falhou), [2, 'falhou', '2 agentes abertos, 1 falhou']);
  assert.deepEqual(resumo(agente('O1', pergunta()), agente('A2', pergunta()), falhou), [
    3,
    'precisa',
    '3 agentes abertos, 2 precisam de você, 1 falhou',
  ]);
  assert.deepEqual(resumo(agente('O1'), agente('A1', { situacao: 'falhou', fechado: true }))[1], '');
});

test('travou só pede atenção com precisa: reaberto conversando é trabalho, dispensado é encerrado', () => {
  assert.equal(t.visual(agente('A1', { situacao: 'travou', precisa: true })), 'precisa');
  assert.equal(t.visual(agente('A1', { situacao: 'travou', reaberto: true })), 'trabalhando');
  assert.equal(t.visual(agente('A1', { situacao: 'travou', fechado: true })), 'encerrado');
  assert.equal(t.visual(agente('O1', { precisa: true })), 'precisa'); // diálogo na tela, ainda 'trabalhando'
});

test('orquestrador parado: só sem nada mais importante a dizer', () => {
  const parado = { parado: true };
  assert.equal(t.visual(agente('O1', parado)), 'parado');
  assert.equal(t.visual(agente('O1', { ...parado, precisa: true })), 'precisa');
  assert.equal(
    t.visual(agente('O1', { ...parado, limite: { situacao: 'esperando', volta: '', sozinho: true } })),
    'limite',
  );
  assert.equal(t.visual(agente('O1')), 'trabalhando'); // o servidor antigo não manda
});

test('próximo que precisa do dono: o seguinte ao ativo, em outra missão, e de volta ao começo', () => {
  const missoes = [
    missao('M1', agente('O1'), agente('A1', pergunta()), agente('A2', pergunta())),
    missao('M2', agente('O2'), agente('A3', pergunta())),
  ];
  const seguinte = (ativo: string) => {
    const p = t.proximoQuePrecisa(missoes, ativo)!;
    return [p.a.codigo, p.missao.codigo, p.total];
  };
  assert.deepEqual(seguinte('o1'), ['A1', 'M1', 3]);
  assert.deepEqual(seguinte('a1'), ['A2', 'M1', 3]);
  assert.deepEqual(seguinte('a2'), ['A3', 'M2', 3]);
  assert.deepEqual(seguinte('a3'), ['A1', 'M1', 3]);
  assert.equal(t.proximoQuePrecisa([missao('M1', agente('O1'))], 'o1'), null);
});

test('quem precisa: a fila vai do que espera há mais tempo ao mais novo, e a agulha fica com o primeiro', () => {
  const missoes = [
    missao('M1', agente('O1'), agente('A1', pergunta('nova', '2026-01-01T12:00:00Z'))),
    // com fuso, como o servidor manda: 08:00-03:00 é 11:00Z
    missao('M2', agente('A2', pergunta('meio', '2026-01-01T08:00:00-03:00')), agente('A3', pergunta())),
  ];
  const volta = ['o1', 'a3', 'a2', 'a1'].map(ativo => t.proximoQuePrecisa(missoes, ativo)!);
  assert.deepEqual(
    volta.map(p => p.a.codigo),
    ['A3', 'A2', 'A1', 'A3'],
  );
  assert.ok(volta.every(p => p.primeiro.codigo === 'A3'));
});

test('pergunta aberta: quem chama é o orquestrador atual, sem a hora em que ele começou a trabalhar', () => {
  const o1 = agente('O1', { desde: '2026-01-01T09:00:00Z' });
  const m = { ...missao('M1', o1, agente('A1')), perguntas: [{ codigo: 'P1', texto: 'qual?', vence: '', por: '' }] };
  const comP = m as MissaoTela;
  const v = t.comPergunta(comP, o1);
  assert.deepEqual([t.visual(v), v.pergunta, v.desde], ['precisa', 'qual?', '']);
  assert.equal(t.comPergunta(comP, m.agentes[1]), m.agentes[1]);
  assert.equal(t.comPergunta({ ...comP, perguntas: [] }, o1), o1);
  const anterior = agente('O0', { anterior: true });
  assert.equal(t.comPergunta({ ...comP, agentes: [anterior] }, anterior), anterior);
  const dialogo = agente('O1', pergunta('posso?')); // o diálogo na tela tem hora e texto próprios
  assert.equal(t.comPergunta({ ...comP, agentes: [dialogo] }, dialogo), dialogo);
});

test('tempo e nome', () => {
  const agora = Date.parse('2026-01-10T12:00:00Z');
  const ha = (min: number) => t.tempo(new Date(agora - min * 60000).toISOString(), agora);
  assert.deepEqual([-5, 0, 1, 59, 60, 1439, 1440, 4400].map(ha), [
    ...['agora', 'agora', '1 min', '59 min'],
    ...['1 h', '23 h', '1 d', '3 d'],
  ]);
  assert.equal(t.tempo('', agora), '');
  assert.equal(t.tempo('2026-01-10T08:56:00-03:00', agora), '4 min'); // o servidor manda com fuso
  assert.equal(t.nomeAgente(agente('A1', { task: '039-aplicar-app-layout' })), 'aplicar app layout');
  assert.equal(t.nomeAgente(agente('O1')), 'orquestrador');
});

test('avisos: ao abrir o app só a pergunta pendente entra, como lida', () => {
  const m = missao(
    'M1',
    agente('A1', { situacao: 'entregou', desde: '2026-01-01T09:00:00Z' }),
    agente('A2', { situacao: 'falhou' }),
    agente('A3', pergunta()),
  );
  const r = t.atualizarAvisos(null, [m]);
  assert.deepEqual(
    r.lista.map(v => [v.codigo, v.lido, v.pendente]),
    [['A3', true, true]],
  );
  assert.deepEqual(t.atualizarAvisos(r, [m]), r); // estado repetido não muda nada
});

test('avisos: o que acontece depois chega como não lido, uma vez só', () => {
  const o1 = agente('O1');
  let r = t.atualizarAvisos(null, [missao('M1', o1, agente('A1'), agente('A2'), agente('A3'))]);
  assert.deepEqual(r.lista, []);
  const a1 = agente('A1', { situacao: 'entregou', resumo: 'feito', desde: '2026-01-01T10:05:00Z' });
  const a2 = agente('A2', { situacao: 'falhou', desde: '2026-01-01T10:06:00Z' });
  const a3 = agente('A3', pergunta('apago?'));
  r = t.atualizarAvisos(r, [missao('M1', o1, a1, a2, a3)]);
  // a pergunta pendente na frente, depois o mais novo
  assert.deepEqual(
    r.lista.map(v => [v.codigo, v.tipo, v.texto, v.lido]),
    [
      ['A3', 'precisa', 'apago?', false],
      ['A2', 'falhou', '', false],
      ['A1', 'entregou', 'feito', false],
    ],
  );
  // lido continua lido; respondida sai da frente e conta como lida; fechar o ajudante não repete o aviso
  r.lista.find(v => v.codigo === 'A1')!.lido = true;
  r = t.atualizarAvisos(r, [missao('M1', o1, { ...a1, fechado: true }, a2, agente('A3'))]);
  assert.deepEqual(
    r.lista.map(v => [v.codigo, v.lido, v.pendente]),
    [
      ['A2', false, false],
      ['A1', true, false],
      ['A3', true, false],
    ],
  );
  // reaberto que entrega de novo é outro aviso
  r = t.atualizarAvisos(r, [missao('M1', o1, { ...a1, desde: '2026-01-01T11:00:00Z' }, a2)]);
  assert.deepEqual(r.lista.map(v => [v.codigo, v.lido]).slice(0, 2), [
    ['A1', false],
    ['A2', false],
  ]);
});

test('o × fecha direto quem acabou e pergunta a quem pode estar trabalhando', () => {
  const direto = (extra: Partial<AgenteTela>, vivo = true) => t.fechaSemPerguntar(agente('A1', extra), vivo);
  const situacoes = ['abrindo', 'trabalhando', 'entregou', 'travou', 'falhou', 'encerrado'] as const;
  assert.deepEqual(
    situacoes.filter(situacao => direto({ situacao })),
    ['entregou', 'encerrado'],
  );
  for (const situacao of situacoes) {
    // quem falhou sem entregar nada ainda deve a task: fechar é desistir dela, com ou sem processo
    assert.equal(direto({ situacao }, false), situacao !== 'falhou', `${situacao} sem processo`);
    assert.ok(!direto({ situacao, reaberto: true }), `${situacao} reaberto`);
    assert.ok(!direto({ situacao, precisa: true }), `${situacao} precisa`);
  }
  assert.ok(direto({ situacao: 'travou', fechado: true })); // aparece como encerrado
  assert.ok(direto({ situacao: 'falhou', resumo: 'não deu' }, false)); // entregou "failed"
  assert.ok(!direto({ situacao: 'interrompido' }, false));
});

type Etapa = MissaoTela['frentes'][number]['etapas'][number];
const frente = (codigo: string, etapas: Etapa['situacao'][], parada = false) => ({
  codigo,
  nome: `frente ${codigo}`,
  parada,
  etapas: etapas.map((situacao, i) => ({ codigo: `${codigo}.${i + 1}`, nome: 'etapa', situacao, agente: null })),
});

test('frentes: contagem sem as canceladas, selo, ordem e o que fica guardado', () => {
  const v = t.montarFrentes([
    frente('F1', ['feita', 'andando', 'cancelada', 'a fazer']),
    frente('F2', ['feita', 'feita', 'cancelada']), // concluída
    frente('F3', ['travou', 'a fazer']),
    frente('F4', ['a fazer'], true), // parada
    frente('F5', ['travou', 'esperando você']),
    frente('F6', []), // sem etapas: ainda não começou
    frente('F7', ['cancelada']),
    frente('F8', ['esperando você'], true), // parada, mas pede o dono: não se esconde
  ]);
  assert.deepEqual(
    v.abertas.map(f => [f.codigo, f.feitas, f.total, f.selo]),
    [
      ['F5', 0, 2, 'precisa'],
      ['F8', 0, 1, 'precisa'],
      ['F3', 0, 2, 'falhou'],
      ['F1', 1, 3, ''],
      ['F6', 0, 0, ''],
    ],
  );
  assert.deepEqual(
    v.guardadas.map(f => f.codigo),
    ['F2', 'F4', 'F7'],
  );
});

test('frentes: com o estado do servidor, "concluída" e "parada" vêm dele; sem ele, das etapas', () => {
  const com = (estado: FrenteTela['estado'], codigo: string, parada = false) => ({
    ...frente(codigo, ['feita'], parada),
    estado,
  });
  const v = t.montarFrentes([
    com('esperando você', 'F1'), // tudo feito, e falta algo do dono
    com('concluído', 'F2', true),
    com('adiado', 'F3', true),
    com('andamento', 'F4'), // o servidor é quem sabe
    frente('F5', ['feita']), // servidor antigo
    frente('F6', ['feita'], true),
  ]);
  const de = (l: (typeof v)['abertas']) => l.map(f => [f.codigo, f.selo, f.parada, f.concluida]);
  assert.deepEqual(de(v.abertas), [
    ['F1', 'precisa', false, false],
    ['F4', '', false, false],
  ]);
  assert.deepEqual(de(v.guardadas), [
    ['F2', '', false, true],
    ['F3', '', true, false],
    ['F5', '', false, true],
    ['F6', '', true, true],
  ]);
});

test('quanto falta para a pergunta vencer', () => {
  const agora = Date.parse('2026-01-10T12:00:00Z');
  const em = (s: number) => t.falta(new Date(agora + s * 1000).toISOString(), agora);
  assert.deepEqual([-60, 0, 1, 26 * 60, 3600, 2 * 86400].map(em), [
    ...['vence agora', 'vence agora', 'vence em 1 min', 'vence em 26 min'],
    ...['vence em 1 h', 'vence em 2 d'],
  ]);
  assert.equal(t.falta('', agora), '');
});

const duvida = (codigo: string, por: '' | 'dono' | 'prazo' = '', vence = '') => ({
  codigo,
  texto: `texto ${codigo}`,
  vence,
  por,
});
const comPerguntas = (m: MissaoTela, ...perguntas: MissaoTela['perguntas']) => ({ ...m, perguntas });

test('perguntas: uma linha do orquestrador, a que vence primeiro, e cada uma conta na barra', () => {
  const m = comPerguntas(
    missao('M1', agente('O1'), agente('A1', pergunta())),
    duvida('P1', 'dono'),
    duvida('P2', '', '2026-01-01T15:00:00-03:00'),
    duvida('P3', '', '2026-01-01T17:00:00Z'), // 14:00-03:00, antes da P2
    duvida('P4'),
  );
  const v = t.montarLateral([m], 'M1', todosVivos);
  assert.deepEqual(
    v.perguntas.map(p => [p.orq?.codigo, p.quantas, p.vence]),
    [['O1', '3 perguntas', '2026-01-01T17:00:00Z']],
  );
  assert.deepEqual(dentro(v), ['O1', 'A1']);
  // a pergunta é do orquestrador: a missão, mesmo fechada, diz que ele chama
  assert.deepEqual([v.missoes[0].situacao, v.missoes[0].selo], ['4 precisam de você', 'precisa']);

  const seguinte = (ativo: string) => {
    const p = t.proximoQuePrecisa([m], ativo)!;
    return [p.a.codigo, p.a.pergunta, p.total];
  };
  assert.deepEqual(seguinte(''), ['O1', '3 perguntas', 4]);
  assert.deepEqual(seguinte('o1'), ['A1', 'qual?', 4]);
  assert.deepEqual(seguinte('a1'), ['O1', '3 perguntas', 4]);

  // com diálogo na tela, o orquestrador é uma linha e uma parada da fila só
  const dialogo = comPerguntas(missao('M1', agente('O1', pergunta('posso?'))), duvida('P1'));
  const w = t.montarLateral([dialogo], 'M1', todosVivos);
  assert.deepEqual([w.perguntas.length, w.precisam[0].perguntas?.quantas], [0, '1 pergunta']);
  assert.deepEqual(
    [t.proximoQuePrecisa([dialogo], 'o1')!.a.pergunta, t.proximoQuePrecisa([dialogo], '')!.total],
    ['posso?', 2],
  );
  assert.equal(t.proximoQuePrecisa([comPerguntas(missao('M1', agente('O1')), duvida('P1', 'prazo'))], ''), null);
});

test('avisos: decidido pelo prazo, uma vez só, também depois da recarga', () => {
  const o1 = agente('O1');
  const aberta = comPerguntas(missao('M1', o1), duvida('P7'));
  const vencida = comPerguntas(missao('M1', o1), duvida('P7', 'prazo'));
  const agora = Date.parse('2026-01-01T12:00:00Z');
  assert.deepEqual(t.atualizarAvisos(null, [vencida], agora).lista, []); // já era assim ao abrir o app
  let r = t.atualizarAvisos(t.atualizarAvisos(null, [aberta]), [vencida], agora);
  assert.deepEqual(
    r.lista.map(v => [v.tipo, v.pergunta, v.codigo, v.id, v.texto, v.lido]),
    [['decidido', 'P7', 'O1', 'o1', 'texto P7', false]],
  );
  // o registro volta do sessionStorage como JSON
  r = t.atualizarAvisos(JSON.parse(JSON.stringify(r)), [vencida], agora + 60000);
  assert.deepEqual([r.lista.length, r.lista[0].desde], [1, '2026-01-01T12:00:00.000Z']);
  const dono = t.atualizarAvisos(t.atualizarAvisos(null, [aberta]), [
    comPerguntas(missao('M1', o1), duvida('P7', 'dono')),
  ]);
  assert.deepEqual(dono.lista, []);
});

test('pergunta que não está contando: diz quem decide, e nada com o servidor antigo', () => {
  const espera = (...p: MissaoTela['perguntas']) =>
    t.montarLateral([comPerguntas(missao('M1', agente('O1')), ...p)], 'M1', todosVivos).perguntas[0].espera;
  const minha = { ...duvida('P1'), soDono: true };
  const parada = { ...duvida('P2'), soDono: false };
  assert.equal(espera(minha), 'só você decide');
  assert.equal(espera(parada), 'esperando você');
  assert.equal(espera(minha, parada), 'esperando você');
  assert.equal(espera(duvida('P3')), '');
});

test('avisos: o decidido diz o que valeu e sai quando o dono fala com o orquestrador', () => {
  const o1 = agente('O1');
  const com = (p: Partial<MissaoTela['perguntas'][number]>) =>
    comPerguntas(missao('M1', o1), { ...duvida('P7', 'prazo'), soDono: false, resposta: 'azul', ...p });
  // ainda não visto, avisa mesmo que já fosse assim ao abrir o app
  let r = t.atualizarAvisos(null, [com({ naoVista: true })]);
  assert.deepEqual(
    r.lista.map(v => [v.pergunta, v.valeu, v.texto, v.lido]),
    [['P7', 'azul', 'texto P7', false]],
  );
  r = t.atualizarAvisos(r, [com({ naoVista: true })]);
  assert.equal(r.lista.length, 1);
  assert.deepEqual(t.atualizarAvisos(r, [com({ naoVista: false })]).lista, []); // falou com ele
  assert.deepEqual(t.atualizarAvisos(r, [missao('M1', o1)]).lista, []); // respondeu outra coisa
  assert.deepEqual(t.atualizarAvisos(null, [com({ naoVista: false })]).lista, []);
  // reaberta e vencida de novo, avisa outra vez
  const reaberta = t.atualizarAvisos(r, [comPerguntas(missao('M1', o1), { ...duvida('P7'), soDono: false })]);
  assert.equal(t.atualizarAvisos(reaberta, [com({ naoVista: true })]).lista.length, 1);
});

test('avisos: a prova da entrega, com destaque só no que não passou', () => {
  const prova = (passaram: number, falharam = 0, ressalva = false) => t.textoProva({ passaram, falharam, ressalva });
  assert.deepEqual(prova(4), { texto: '4 conferências', classe: '' });
  assert.deepEqual(prova(1), { texto: '1 conferência', classe: '' });
  assert.deepEqual(prova(3, 0, true), { texto: 'com ressalva', classe: 'ressalva' });
  assert.deepEqual(prova(3, 1, true), { texto: 'conferência falhou', classe: 'falhou' });
  assert.equal(prova(0), null);
  assert.equal(t.textoProva(null), null);

  const antes = t.atualizarAvisos(null, [missao('M1', agente('A1'))]);
  const a1 = agente('A1', { situacao: 'entregou', prova: { passaram: 2, falharam: 0, ressalva: false } });
  let r = t.atualizarAvisos(antes, [missao('M1', a1)]);
  r = t.atualizarAvisos(r, [missao('M1', { ...a1, prova: null })]); // deixa de vir: o aviso guarda a que tinha
  assert.equal(r.lista[0].prova?.texto, '2 conferências');
});

test('a aba do projeto leva à missão que estava à vista; sem nada o que mostrar, ao Início', () => {
  const fechada = (codigo: string, ...a: AgenteTela[]) => ({ ...missao(codigo, ...a), aberta: false });
  const avulso = { id: 'v1', tipo: 'claude' as const, missao: '', titulo: 'Claude', vivo: true };
  const sem = () => false;
  const de = (ids: string[]) => (id: string) => ids.includes(id);

  // com painéis, ou aberta ainda sem eles
  assert.equal(t.destinoDaAba([missao('M1', agente('O1')), missao('M2')], [], 'M1', de(['o1'])), 'M1');
  assert.equal(t.destinoDaAba([missao('M1'), missao('M2')], [], 'M2', sem), 'M2');
  // fechada: fica nela se tem painel ou há missão aberta
  assert.equal(t.destinoDaAba([fechada('M1', agente('O1'))], [], 'M1', de(['o1'])), 'M1');
  assert.equal(t.destinoDaAba([fechada('M1'), missao('M2')], [], 'M1', sem), 'M1');
  // nada o que mostrar
  assert.equal(t.destinoDaAba([], [], '', sem), null);
  assert.equal(t.destinoDaAba([fechada('M1', agente('O1')), fechada('M2')], [], 'M1', sem), null);
  // só avulsos sem missão: a grade deles
  assert.equal(t.destinoDaAba([], [avulso], 'M0', de(['v1'])), 'M0');
  assert.equal(t.destinoDaAba([fechada('M1')], [avulso], 'M1', de(['v1'])), 'M0');
  // nada à vista: a aberta
  assert.equal(t.destinoDaAba([missao('M1'), { ...missao('M2'), atual: true }], [], '', sem), 'M2');
});

test('pausas de texto igual: o cartão diz a frente; sem ela (lado principal antigo), fica como era', () => {
  const pausa = (codigo: string, frente?: string) => ({
    codigo,
    texto: 'posso?',
    vence: '',
    por: '' as const,
    tipo: 'pausa' as const,
    frente,
  });
  const m = comPerguntas(missao('M1', agente('O1')), pausa('P1', 'F1'), pausa('P2', 'F2'), pausa('P3'));
  assert.deepEqual(
    t.montarLateral([m], 'M1', todosVivos).decisoes.map(d => d.quantas),
    ['pausa do workflow · F1', 'pausa do workflow · F2', 'pausa do workflow'],
  );
});

test('terminal de comando do Claude Code não se apresenta como PowerShell', () => {
  const de = (p: Partial<AvulsoTela>) => t.apoioAvulso({ ...avulso('v1'), ...p });
  assert.equal(de({ tipo: 'terminal', comando: true, titulo: 'Entrar na conta do Claude' }), 'Claude Code');
  assert.equal(de({ tipo: 'terminal' }), 'PowerShell');
  assert.equal(de({ modelo: 'opus' }), 'Opus');
  assert.equal(de({}), 'modelo padrão');
});

test('pergunta aberta: o resumo da missão já conta, sem ninguém aplicar a regra por fora; 0, 1 e 2', () => {
  const com = (...p: MissaoTela['perguntas']) => comPerguntas(missao('M1', agente('O1', { parado: true })), ...p);
  const diz = (m: MissaoTela) => {
    const r = t.resumoMissao(m, todosVivos);
    return [r.situacao, r.selo, r.frase, t.proximoQuePrecisa([m], '')?.total ?? 0]; // o último é o da barra
  };
  assert.deepEqual(diz(com()), ['aberta', '', '1 agente aberto', 0]);
  const uma = ['1 precisa de você', 'precisa', '1 agente aberto, 1 precisa de você', 1];
  assert.deepEqual(diz(com(duvida('P1'))), uma);
  const duas = ['2 precisam de você', 'precisa', '1 agente aberto, 2 precisam de você', 2];
  assert.deepEqual(diz(com(duvida('P1'), duvida('P2'))), duas);
  assert.equal(t.montarLateral([com(duvida('P1'))], 'M1', todosVivos).missoes[0].dentro!.orq!.precisa, true);
});

test('o sino diz por que o ajudante não abriu; quem só saiu sem entregar, e o lado principal antigo, ficam como antes', () => {
  const arvore = (motivo: string): Arvore => ({
    ws: 'ws',
    nome: 'p',
    caminho: 'C:\\p',
    missoes: [
      {
        codigo: 'M1',
        nome: 'm',
        agentes: [{ id: 1, codigo: 'A7', papel: 'ajudante', estado: 'falhou', task: 't' }],
        tasks: [{ codigo: 't', estado: 'sem_entrega', motivo }],
      },
    ],
  });
  const sino = (missoes: MissaoTela[]) => t.atualizarAvisos({ vistos: [], lista: [] }, missoes).lista.map(v => v.texto);
  const frase = 'A7 não abriu: o terminal dele não chegou a abrir. Delegue de novo se ainda precisar';
  assert.deepEqual(sino(estadoTela(arvore(frase), 1).missoes), ['O terminal dele não chegou a abrir. Tente de novo.']);
  assert.deepEqual(sino(estadoTela(arvore('A7 saiu sem c-deliver'), 1).missoes), ['']);
  assert.deepEqual(sino([missao('M1', agente('A7', { situacao: 'falhou' }))]), ['']); // sem o campo
});
