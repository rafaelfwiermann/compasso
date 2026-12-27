import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// paineis.js é script comum, depois de agentes.js, marcas.js, pecas.js, grade.js e arrastar.js: avaliados dentro de uma função, com um window
// de mentira.
const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const fonte = ['agentes', 'marcas', 'pecas-menu', 'pecas', 'grade', 'arrastar', 'arranjo', 'paineis']
  .map(ler)
  .join('\n');
const [arranjar, grade, fora, caber, montarGrade, repor] = runInThisContext(
  `(function (window) {${fonte}\nreturn [arranjarPaineis, gradePaineis, foraDaTela, caberPaineis, montarPaineis, reporArranjo]; })`,
)({}) as [
  typeof arranjarPaineis,
  typeof gradePaineis,
  typeof foraDaTela,
  typeof caberPaineis,
  typeof montarPaineis,
  typeof reporArranjo,
];

type Passo = [Parameters<typeof arranjarPaineis>[1], string | 1 | -1];
const vazio: Arranjo = { ids: [], mortos: [], orq: null, vista: [], ativo: null, foco: [] };
const depois = (a: Arranjo, ...passos: Passo[]) => passos.reduce((r, [acao, alvo]) => arranjar(r, acao, alvo), a);
// seis vagas: o bastante para quem sai e quem espera, sem depender de tamanho de tela
const com = (ajudantes: number) =>
  depois(
    { ...vazio, vagas: 6 },
    ['adicionar', 'o'],
    ...Array.from({ length: ajudantes }, (_, i): Passo => ['adicionar', `a${i + 1}`]),
  );
const ate = (n: number) => Array.from({ length: n }, (_, i) => `a${i + 1}`);
const tela = ({ orq, vista, ativo }: Arranjo) => ({ orq, vista, ativo });

// uma linha por gesto: de onde parte, o que se faz e o que fica
test('o que cada sequência de gestos deixa na tela', () => {
  const avulso = depois(vazio, ['adicionar', 'v1']);
  const focos = ['a1', 'a3', 'a2', 'a4', 'a5', 'a6', 'o'].map((id): Passo => ['mostrar', id]);
  const seis = (...ids: string[]) => ({ orq: 'o', vista: ids, ativo: 'o' });
  type Linha = [nome: string, de: Arranjo, passos: Passo[], fica: Partial<Arranjo>];
  const linhas: Linha[] = [
    ['o primeiro avulso não vira orquestrador', avulso, [], { orq: null, vista: ['v1'], ativo: 'v1' }],
    [
      'nem quando o orquestrador chega depois',
      avulso,
      [
        ['adicionar', 'o'],
        ['orquestrador', 'o'],
      ],
      { orq: 'o', vista: ['v1'], ativo: 'v1' },
    ],
    // até as vagas à vista, sem roubar o foco
    ...[0, 1, 3, 4, 5, 6, 7].map((n): Linha => [`${n} ajudantes`, com(n), [], seis(...ate(Math.min(n, 6)))]),
    ...['o', ...ate(5)].map((id): Linha => [
      `com 5, clicar em ${id} só muda o ativo`,
      com(5),
      [['mostrar', id]],
      { ...seis(...ate(5)), ativo: id },
    ]),
    [
      'o sétimo entra no lugar do focado há mais tempo',
      com(7),
      [...focos, ['mostrar', 'a7']],
      { orq: 'o', vista: ['a7', 'a2', 'a3', 'a4', 'a5', 'a6'], ativo: 'a7' },
    ],
    [
      'nunca focado sai antes dos focados',
      com(7),
      [
        ['mostrar', 'a1'],
        ['mostrar', 'a7'],
      ],
      { vista: ['a1', 'a7', 'a3', 'a4', 'a5', 'a6'] },
    ],
    [
      'o término de um à vista abre lugar ao mais antigo que ainda roda',
      com(8),
      [['saiu', 'a2']],
      seis('a1', 'a7', 'a3', 'a4', 'a5', 'a6'),
    ],
    [
      'quem já saiu não toma lugar',
      com(8),
      [
        ['saiu', 'a7'],
        ['saiu', 'a2'],
      ],
      { vista: ['a1', 'a8', 'a3', 'a4', 'a5', 'a6'] },
    ],
    ['sem ninguém esperando, o lugar só some', com(2), [['saiu', 'a1']], { vista: ['a2'] }],
    [
      'o encerrado volta por mostrar()',
      com(1),
      [
        ['saiu', 'a1'],
        ['mostrar', 'a1'],
      ],
      { vista: ['a1'] },
    ],
    ['o orquestrador nunca sai', com(1), [['saiu', 'o']], { orq: 'o' }],
    [
      'o término do ativo passa o foco ao orquestrador',
      com(7),
      [
        ['mostrar', 'a2'],
        ['saiu', 'a2'],
      ],
      seis('a1', 'a7', 'a3', 'a4', 'a5', 'a6'),
    ],
    ['proximo() percorre só os à vista, para trás', com(7), [['proximo', -1]], { ativo: 'a6' }],
    ['e dá a volta para a frente', com(7), Array<Passo>(7).fill(['proximo', 1]), { ativo: 'o' }],
    [
      'o papel dito por agente() troca o orquestrador',
      com(1),
      [
        ['ajudante', 'o'],
        ['orquestrador', 'a1'],
      ],
      { orq: 'a1', vista: ['o'], ativo: 'o' },
    ],
    [
      'também sem o anterior ter virado ajudante',
      com(1),
      [['orquestrador', 'a1']],
      { orq: 'a1', vista: ['o'], ativo: 'o' },
    ],
  ];
  for (const [nome, de, passos, fica] of linhas) {
    const a = depois(de, ...passos);
    assert.deepEqual(Object.fromEntries(Object.keys(fica).map(k => [k, a[k as keyof Arranjo]])), fica, nome);
  }
  const a = com(1);
  assert.equal(depois(a, ['mostrar', 'x'], ['saiu', 'x']), a, 'id sem painel é ignorado');
});

test('grade: por linha, e a última fila incompleta divide a largura toda', () => {
  const celulas = (n: number, colunas: number) => grade(n, colunas).celulas.map(c => `${c.coluna}:${c.linha}`);
  assert.deepEqual(celulas(1, 4), ['1 / span 1:1']);
  assert.deepEqual(celulas(4, 2), ['1 / span 1:1', '2 / span 1:1', '1 / span 1:2', '2 / span 1:2']);
  assert.deepEqual(celulas(5, 3), ['1 / span 2:1', '3 / span 2:1', '5 / span 2:1', '1 / span 3:2', '4 / span 3:2']);
  assert.deepEqual(celulas(3, 2), ['1 / span 1:1', '2 / span 1:1', '1 / span 2:2']);
  assert.equal(grade(5, 3).colunas, 'repeat(6, minmax(0, 1fr))');
  assert.equal(grade(5, 3).linhas, 'repeat(2, minmax(0, 1fr))');
  assert.equal(grade(5, 3, true).linhas, 'repeat(2, minmax(0, 1fr)) auto');
  assert.equal(grade(0, 1).colunas, 'repeat(1, minmax(0, 1fr))');
});

// área dos painéis em cada tela (sem a lateral e a barra de cima), letra 13
const AREAS = {
  '1920x1030': { largura: 1728, altura: 990, letra: 13 },
  '1280x720': { largura: 1088, altura: 680, letra: 13 },
  '2560x1400': { largura: 2368, altura: 1360, letra: 13 },
  '800x500': { largura: 608, altura: 460, letra: 13 },
};

test('caber: de 1 a 12 painéis nas telas do plano e na mínima (colunas x filas, +fora), com máximos e letra maior', () => {
  const tabela = (tela: keyof typeof AREAS) =>
    Array.from({ length: 12 }, (_, i) => {
      const g = caber(i + 1, AREAS[tela]);
      return `${g.colunas}x${g.filas}${g.aVista <= i ? `+${i + 1 - g.aVista}` : ''}`;
    }).join(' ');
  assert.equal(tabela('1920x1030'), '1x1 2x1 3x1 3x2 3x2 3x2 3x3 3x3 3x3 4x3 4x3 4x3');
  assert.equal(tabela('1280x720'), '1x1 2x1 2x2 2x2 2x3 2x3 2x3+1 2x3+2 2x3+3 2x3+4 2x3+5 2x3+6');
  assert.equal(tabela('2560x1400'), '1x1 2x1 3x1 4x1 4x2 4x2 4x2 4x2 4x3 4x3 4x3 4x3');
  assert.equal(tabela('800x500'), '1x1 1x2 1x2+1 1x2+2 1x2+3 1x2+4 1x2+5 1x2+6 1x2+7 1x2+8 1x2+9 1x2+10');
  // os máximos são parâmetros; letra maior cabe menos; área sem texto ainda mostra um
  const grande = AREAS['2560x1400'];
  assert.equal(caber(12, grande, 2).colunas, 2);
  assert.equal(caber(12, grande, 4, 5).aVista, 5);
  assert.equal(caber(13, grande).aVista, 12);
  assert.ok(caber(12, { ...AREAS['1920x1030'], letra: 18 }).aVista < 12);
  assert.deepEqual(caber(3, { largura: 100, altura: 80, letra: 13 }), { colunas: 1, filas: 1, aVista: 1, cabem: 1 });
});

const livre = (n: number) =>
  depois(vazio, ['adicionar', 'o'], ...Array.from({ length: n }, (_, i): Passo => ['adicionar', `a${i + 1}`]));

test('montar: orquestrador primeiro; encolher tira da tela, crescer devolve', () => {
  const grande = montarGrade(livre(8), AREAS['1920x1030']);
  assert.deepEqual([grande.ids, grande.fora], [['o', ...ate(8)], []]);
  const pequena = montarGrade(grande.arranjo, AREAS['1280x720']);
  assert.deepEqual(
    [pequena.ids, pequena.fora],
    [
      ['o', ...ate(5)],
      ['a6', 'a7', 'a8'],
    ],
  );
  assert.deepEqual(montarGrade(pequena.arranjo, AREAS['1920x1030']).ids, grande.ids);
});

test('montar: ao encolher ficam o ativo e quem precisa do dono; quem entregou sai primeiro', () => {
  const a = depois(livre(8), ['mostrar', 'a8'], ['precisa', 'a7'], ['pronto', 'a1']);
  const m = montarGrade(a, AREAS['1280x720']);
  assert.deepEqual([m.ids, m.arranjo.ativo], [['o', 'a2', 'a3', 'a4', 'a7', 'a8'], 'a8']);
  // todos precisam do dono: nenhum sai, e a grade aperta
  const todos = depois(livre(8), ...ate(8).map((id): Passo => ['precisa', id]));
  assert.deepEqual(montarGrade(todos, AREAS['1280x720']).ids, ['o', ...ate(8)]);
});

test('montar: quem saiu e é chamado de volta não toma o lugar de ninguém se ainda cabe', () => {
  const a = montarGrade(livre(1), AREAS['1920x1030']).arranjo;
  const b = depois(a, ['saiu', 'a1'], ['mostrar', 'a1']);
  assert.deepEqual([b.vista, b.ampliado], [['a1'], undefined]);
});

/** Onde cada painel fica, em px, a partir dos valores de estilo da grade (vãos de 1 px). */
function caixas(g: Grade, { largura, altura }: { largura: number; altura: number }) {
  const [, tirar, por, trilhas] = /^(?:calc\(\(100% - (\d+)px\) \/ (\d+)\) )?repeat\((\d+),/.exec(g.colunas)!;
  const fixa = por ? [(largura - Number(tirar)) / Number(por)] : [];
  const sobra = largura - (fixa.length ? fixa[0] + 1 : 0);
  const colunas = [...fixa, ...Array<number>(Number(trilhas)).fill((sobra - Number(trilhas) + 1) / Number(trilhas))];
  const filas = Number(/^repeat\((\d+),/.exec(g.linhas)![1]);
  const util = altura - (g.linhas.endsWith(' auto') ? 28 : 0); // a linha "Fora da tela" e o vão dela
  const linhas = Array<number>(filas).fill((util - filas + 1) / filas);
  if (util < altura) linhas.push(27);
  const trecho = (medidas: number[], valor: string) => {
    const [de, ate] = valor.split(' / ');
    const inicio = Number(de) - 1;
    const fim = !ate ? inicio + 1 : ate === '-1' ? medidas.length : inicio + Number(ate.replace('span ', ''));
    const soma = (l: number[]) => l.reduce((s, x) => s + x + 1, 0);
    return { de: soma(medidas.slice(0, inicio)), ate: soma(medidas.slice(0, fim)) - 1 };
  };
  return g.celulas.map(c => ({ x: trecho(colunas, c.coluna), y: trecho(linhas, c.linha) }));
}

test('fixado: o orquestrador de cima a baixo, ninguém apertado, sobreposto nem fora da área', () => {
  const telas = [AREAS['1920x1030'], AREAS['1280x720'], { largura: 808, altura: 660, letra: 13 }];
  // colunas da grade com todos, que dão a largura do orquestrador, e quantos ajudantes ficam à vista
  const esperado = [
    { 0: [1, 0], 1: [2, 1], 2: [3, 2], 3: [3, 3], 5: [3, 5], 8: [3, 8], 11: [4, 11] },
    { 0: [1, 0], 1: [2, 1], 2: [2, 2], 3: [2, 3], 5: [2, 3], 8: [2, 3], 11: [2, 3] },
    { 0: [1, 0], 1: [2, 1], 2: [2, 2], 3: [2, 3], 5: [2, 3], 8: [2, 3], 11: [2, 3] },
  ];
  telas.forEach((area, t) => {
    for (const [n, [divisoes, aVista]] of Object.entries(esperado[t])) {
      const m = montarGrade(livre(Number(n)), area, true);
      const onde = `${n} ajudantes em ${area.largura}x${area.altura}`;
      assert.deepEqual([m.fixado, m.ids[0], m.ids.length - 1], [true, 'o', aVista], onde);
      assert.equal(m.ids.length + m.fora.length, Number(n) + 1, onde);
      const c = caixas(m.grade, area);
      assert.deepEqual([c[0].x.de, c[0].y.de, Math.round(c[0].y.ate)], [0, 0, area.altura], onde);
      assert.ok(Math.abs(c[0].x.ate - (area.largura - divisoes + 1) / divisoes) < 0.01, onde);
      c.forEach(({ x, y }, i) => {
        assert.ok(x.de >= 0 && y.de >= 0 && x.ate < area.largura + 0.01 && y.ate < area.altura + 0.01, onde);
        const [letras, linhas] = [(x.ate - x.de - 20) / 7.6154, (y.ate - y.de - 30) / 15];
        assert.ok(letras >= 50 && linhas >= 12, `${onde}: ${m.ids[i]} com ${letras}x${linhas}`);
        for (const o of c.slice(i + 1))
          assert.ok(x.ate <= o.x.de || o.x.ate <= x.de || y.ate <= o.y.de || o.y.ate <= y.de, `${onde}: sobreposto`);
      });
    }
  });
});

test('fixado sem espaço volta à grade comum, sem perder o ativo nem quem precisa do dono', () => {
  for (const area of [AREAS['800x500'], { ...AREAS['1280x720'], letra: 18 }]) {
    const m = montarGrade(livre(3), area, true);
    assert.deepEqual(m, montarGrade(livre(3), area));
    assert.equal(m.fixado, false);
  }
  // nenhum pode sair, e na lateral alguém ficaria apertado
  const todos = depois(livre(5), ...ate(5).map((id): Passo => ['precisa', id]));
  assert.equal(montarGrade(todos, AREAS['1280x720'], true).fixado, false);
  const a = montarGrade(depois(livre(8), ['mostrar', 'a8'], ['precisa', 'a7']), AREAS['1280x720'], true);
  assert.deepEqual([a.ids, a.arranjo.ativo], [['o', 'a1', 'a7', 'a8'], 'a8']);
  // sem orquestrador na grade não há quem fixar
  assert.equal(montarGrade(depois(livre(2), ['semOrq', '']), AREAS['1920x1030'], true).fixado, false);
  assert.equal(montarGrade(depois(vazio, ['adicionar', 'v1']), AREAS['1920x1030'], true).fixado, false);
});

test('montar sem orquestrador: só os ajudantes, e a vaga dele é de um deles', () => {
  const m = montarGrade(depois(livre(8), ['semOrq', '']), AREAS['1280x720']);
  assert.deepEqual([m.ids, m.fora], [ate(6), ['a7', 'a8']]);
  assert.equal(m.arranjo.orq, 'o');
  assert.deepEqual(montarGrade(depois(livre(0), ['semOrq', '']), AREAS['1280x720']).ids, []);
});

test('sem orquestrador: ele não é o ativo, nem pelo Ctrl+Tab; a grade inteira volta igual', () => {
  const AO_LADO = { largura: 430, altura: 600, letra: 13 };
  const antes = montarGrade(depois(livre(5), ['mostrar', 'a5']), AREAS['1920x1030']).arranjo;
  const lado = montarGrade(depois(antes, ['semOrq', '']), AO_LADO);
  assert.ok(lado.ids.length < 5 && lado.ids.includes('a5') && !lado.fora.includes('o'));
  const volta = Array.from({ length: 6 }, (_, i) => depois(lado.arranjo, ...Array(i).fill(['proximo', 1])).ativo);
  assert.ok(volta.every(id => id && lado.ids.includes(id)));
  // o que se fez ao lado não muda a grade
  const mexido = depois(lado.arranjo, ['mostrar', 'a2'], ['ampliar', 'a2'], ['comOrq', '']);
  assert.deepEqual([tela(mexido), mexido.ampliado], [tela(antes), undefined]);
  assert.deepEqual(montarGrade(mexido, AREAS['1920x1030']).ids, ['o', ...ate(5)]);
});

test('sem orquestrador: com ele na frente, o ativo é um ajudante, e ele volta a ser o ativo', () => {
  const lado = depois(livre(2), ['semOrq', '']);
  assert.equal(lado.ativo, 'a1');
  assert.equal(depois(livre(0), ['semOrq', '']).ativo, null);
  assert.equal(depois(lado, ['comOrq', '']).ativo, 'o');
  // quem fechou enquanto isso não volta, e quem chegou entra
  const outro = depois(lado, ['remover', 'a1'], ['adicionar', 'a3'], ['comOrq', '']);
  assert.deepEqual(tela(outro), { orq: 'o', vista: ['a2', 'a3'], ativo: 'o' });
});

test('sem orquestrador: pedir ou ampliar o orquestrador vale para quando a grade voltar', () => {
  const lado = depois(livre(2), ['mostrar', 'a2'], ['semOrq', ''], ['mostrar', 'o']);
  assert.deepEqual([lado.vista, lado.ativo], [['a1', 'a2'], 'a2']);
  assert.equal(depois(lado, ['comOrq', '']).ativo, 'o');
  const ampliado = depois(lado, ['ampliar', 'o'], ['comOrq', '']);
  assert.deepEqual([ampliado.ativo, ampliado.ampliado], ['o', true]);
  // recarga: a missão já abre ao lado da conversa, e as abas chegam depois
  const recarga = depois(depois(vazio, ['semOrq', '']), ['adicionar', 'o'], ['adicionar', 'a1'], ['mostrar', 'o']);
  assert.deepEqual([recarga.vista, recarga.ativo], [['a1'], 'a1']);
  assert.deepEqual(tela(depois(recarga, ['comOrq', ''])), { orq: 'o', vista: ['a1'], ativo: 'o' });
});

test('ao trazer outro nunca sai o ativo nem quem precisa do dono; quem já entregou sai primeiro', () => {
  const focos = ['a2', 'a3', 'a4', 'a5', 'a6', 'a1'].map((id): Passo => ['mostrar', id]);
  // a1 é o ativo; a2, o focado há mais tempo, precisa do dono: sai o a3
  const a = depois(com(8), ...focos, ['precisa', 'a2']);
  assert.deepEqual(depois(a, ['mostrar', 'a7']).vista, ['a1', 'a2', 'a7', 'a4', 'a5', 'a6']);
  // a5 já entregou: sai antes do a3
  const b = depois(a, ['pronto', 'a5'], ['mostrar', 'a7']);
  assert.deepEqual(b.vista, ['a1', 'a2', 'a3', 'a4', 'a7', 'a6']);
  assert.deepEqual(fora(b), ['a5', 'a8']);
  assert.deepEqual(fora(depois(b, ['saiu', 'a5'])), ['a8']); // processo acabado não fica na linha
  // respondida: volta a poder sair
  assert.deepEqual(depois(a, ['livre', 'a2'], ['mostrar', 'a7']).vista, ['a1', 'a7', 'a3', 'a4', 'a5', 'a6']);
});

test('se ninguém pode sair, o que se traz aparece ampliado e a grade fica como estava', () => {
  const a = depois(com(7), ...ate(6).map((id): Passo => ['precisa', id]), ['mostrar', 'a7']);
  assert.deepEqual([a.vista, a.ativo, a.ampliado], [ate(6), 'a7', true]);
  const b = depois(a, ['ampliar', 'a7']);
  assert.deepEqual([b.vista, b.ativo, b.ampliado], [ate(6), 'o', false]);
});

test('ampliar e voltar', () => {
  const antes = depois(com(6), ['mostrar', 'a2']);
  const a = depois(antes, ['ampliar', 'a2']);
  assert.deepEqual([a.ativo, a.ampliado, a.vista], ['a2', true, ate(6)]);
  // clicar em outro troca o painel e continua ampliado; quem chega não desfaz
  const b = depois(a, ['mostrar', 'a4'], ['adicionar', 'a7']);
  assert.deepEqual([b.ativo, b.ampliado], ['a4', true]);
  const c = depois(b, ['ampliar', 'a4']);
  assert.deepEqual([c.ativo, c.ampliado, c.vista], ['a4', false, ate(6)]);
  // o ampliado que termina ou é fechado devolve a grade; outro, não
  assert.equal(depois(a, ['saiu', 'a2']).ampliado, false);
  assert.equal(depois(a, ['remover', 'a2']).ampliado, false);
  assert.equal(depois(a, ['saiu', 'a3'], ['remover', 'a3']).ampliado, true);
});

test('remover tira de tudo, traz quem esperava e corrige o ativo', () => {
  const a = depois(com(7), ['mostrar', 'a2'], ['remover', 'a2']);
  assert.deepEqual(tela(a), { orq: 'o', vista: ['a1', 'a3', 'a4', 'a5', 'a6', 'a7'], ativo: 'o' });
  assert.ok(![...a.ids, ...a.mortos, ...a.vista, ...a.foco].includes('a2'));
  const morto = depois(com(1), ['saiu', 'a1'], ['remover', 'a1']);
  assert.deepEqual([morto.ids, morto.mortos, morto.vista], [['o'], [], []]);
  assert.equal(depois(a, ['remover', 'a2'], ['remover', 'x']), a);
});

test('depois da recarga o arranjo de antes vale: lugares, ativo, ampliado, quem saiu e a fila de fora', () => {
  const antes = depois(com(8), ['mostrar', 'a8'], ['saiu', 'a3'], ['mostrar', 'a3'], ['ampliar', 'a3']);
  // na página nova os painéis chegam na ordem em que abriram, sem saber quem saiu nem quem estava onde
  const r = repor(com(8), antes);
  assert.deepEqual([r.ids, r.vista, r.mortos, r.ativo, r.ampliado], [antes.ids, antes.vista, ['a3'], 'a3', true]);
  // o aviso de saída chega de novo, depois da saída reposta: nada muda de lugar, e o ampliado fica
  assert.deepEqual(depois(r, ['saiu', 'a3']), r);
  assert.equal(depois(antes, ['saiu', 'a3']).ampliado, true);
  // quem sumiu na recarga não deixa buraco; quem é novo entra no fim
  const outro = repor(depois(com(2), ['adicionar', 'n']), depois(com(3), ['ampliar', 'a3']));
  assert.deepEqual([outro.ids, outro.vista, outro.ampliado], [['o', 'a1', 'a2', 'n'], ['a1', 'a2'], false]);
  // recarregado ao lado da conversa, a grade inteira guardada também volta
  const lado = depois(com(3), ['ampliar', 'a2'], ['semOrq', '']);
  const grade = depois(repor(com(3), lado), ['comOrq', '']);
  assert.deepEqual([grade.vista, grade.ativo, grade.ampliado], [['a1', 'a2', 'a3'], 'a2', true]);
});

// A tela com várias missões, sobre um DOM de mentira: só o que paineis.js toca.
class Falso {
  filhos: Falso[] = [];
  pai?: Falso;
  hidden = false;
  className = '';
  textContent = '';
  title = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  classes = new Set<string>();
  innerHTML = '';
  classList = {
    add: (c: string) => this.classes.add(c),
    toggle: (c: string, liga: boolean) => (liga ? this.classes.add(c) : this.classes.delete(c)),
  };
  setAttribute() {}
  append() {}
  replaceChildren() {}
  contains() {
    return false;
  }
  addEventListener() {}
  appendChild(f: Falso) {
    f.pai = this;
    this.filhos.push(f);
    return f;
  }
  remove() {
    this.pai!.filhos.splice(this.pai!.filhos.indexOf(this), 1);
  }
}
const telaCom = (window: object) =>
  runInThisContext(`(function (window, document) {${fonte}\nreturn Paineis; })`)(window, {
    createElement: () => new Falso(),
  }) as typeof Paineis;
const Tela = telaCom({});

function montar(tela = Tela) {
  const raiz = new Falso();
  const focos: (string | null)[] = [];
  const p = tela.criar(raiz as unknown as HTMLElement, id => focos.push(id));
  const corpos = new Map<string, unknown>();
  const abrir = (missao: string, ...ids: string[]) => ids.forEach(id => corpos.set(id, p.adicionar(id, id, missao)));
  // ids na ordem dos quadros no DOM
  const ids = () => raiz.filhos.map(q => [...corpos].find(([, c]) => c === q.filhos[1])![0]);
  const aVista = () => ids().filter((_, i) => !raiz.filhos[i].hidden);
  const ativos = () => ids().filter((_, i) => raiz.filhos[i].classes.has('ativo'));
  return { p, raiz, focos, abrir, ids, aVista, ativos };
}

test('trocar de missão e voltar preserva o arranjo e o ativo, sem mover quadro no DOM', () => {
  const t = montar();
  t.abrir('M1', 'o', 'a1', 'a2');
  t.abrir('M2', 'o2');
  t.p.mostrar('a1');
  const estilos = () => t.raiz.filhos.map(q => [q.hidden, q.style.gridColumn, q.style.gridRow]);
  const antes = { estilos: estilos(), ids: t.ids(), colunas: t.raiz.style.gridTemplateColumns };
  t.p.ver('M2');
  assert.deepEqual([t.aVista(), t.ativos(), t.focos.at(-1)], [['o2'], ['o2'], 'o2']);
  t.p.ver('M1');
  assert.deepEqual({ estilos: estilos(), ids: t.ids(), colunas: t.raiz.style.gridTemplateColumns }, antes);
  assert.deepEqual([t.ativos(), t.focos.at(-1)], [['a1'], 'a1']);
  t.p.ver('M3'); // sem painel nenhum: nada à vista, nada a focar
  assert.deepEqual([t.aVista(), t.focos.at(-1)], [[], null]);
});

test('agente aberto em missão fora da vista não muda a tela nem o foco', async () => {
  const t = montar();
  t.abrir('M1', 'o');
  await Promise.resolve();
  const focos = [...t.focos];
  t.abrir('M2', 'o2', 'b1');
  t.p.saiu('b1');
  await Promise.resolve();
  assert.deepEqual([t.p.aVista(), t.aVista(), t.ativos(), t.focos], ['M1', ['o'], ['o'], focos]);
  t.p.ampliar('b1'); // o ativo da outra missão muda sem trocar a tela
  assert.deepEqual([t.p.aVista(), t.aVista(), t.focos], ['M1', ['o'], focos]);
  t.p.ver('M2');
  assert.deepEqual(t.ativos(), ['b1']);
});

test('recarga: os painéis guardam o arranjo e voltam aos lugares, com o foco no mesmo', () => {
  const guardado = new Map<string, string>();
  const sessionStorage = {
    getItem: (k: string) => guardado.get(k) ?? null,
    setItem: (k: string, v: string) => void guardado.set(k, v),
  };
  const abrirPagina = () => montar(telaCom({ sessionStorage }));
  const antes = abrirPagina();
  antes.p.repor(); // primeira abertura: nada guardado, passa a guardar
  antes.abrir('M1', 'o', 'a1', 'a2');
  antes.abrir('M2', 'o2', 'b1');
  antes.p.ampliar('a2');
  antes.p.ampliar('b1'); // na outra missão, sem trocar a tela
  const depoisDela = abrirPagina();
  depoisDela.abrir('M1', 'o', 'a1', 'a2');
  depoisDela.abrir('M2', 'o2', 'b1');
  depoisDela.p.repor();
  assert.deepEqual([depoisDela.aVista(), depoisDela.ativos(), depoisDela.focos.at(-1)], [['a2'], ['a2'], 'a2']);
  depoisDela.p.ver('M2');
  assert.deepEqual([depoisDela.aVista(), depoisDela.ativos()], [['b1'], ['b1']]);
});

test('a escolha de fixar volta ao abrir o app, vale para todas as missões, e solto é o padrão', () => {
  const abrirApp = (guardado: string | null) => {
    const t = montar(telaCom({ localStorage: { getItem: () => guardado } }));
    Object.assign(t.raiz, { clientWidth: 1728, clientHeight: 990 });
    t.abrir('M1', 'o', 'a1', 'a2', 'a3');
    t.abrir('M2', 'o2', 'b1');
    return t;
  };
  const linhaDoOrq = (t: ReturnType<typeof montar>, i: number) => t.raiz.filhos[i].style.gridRow;
  const t = abrirApp('1');
  assert.deepEqual([linhaDoOrq(t, 0), t.raiz.classes.has('fixado')], ['1 / -1', true]);
  t.p.ver('M2');
  assert.equal(linhaDoOrq(t, 4), '1 / -1');
  t.p.ver('M1', true); // ao lado da conversa só há ajudantes
  assert.equal(t.raiz.classes.has('fixado'), false);
  for (const nada of [null, '']) assert.equal(linhaDoOrq(abrirApp(nada), 0), '1');
});

test('a árvore corrige a missão do painel que veio sem ela', () => {
  const t = montar();
  t.abrir('Mundefined', 'o', 'a1');
  for (const [id, papel] of [
    ['o', 'orquestrador'],
    ['a1', 'ajudante'],
  ])
    t.p.agente({ id, papel, codigo: id, situacao: 'trabalhando' } as Parameters<typeof t.p.agente>[0], 'M1');
  t.p.ver('M1');
  assert.deepEqual([t.aVista(), t.ativos()], [['o', 'a1'], ['o']]);
  t.p.ver('Mundefined');
  assert.deepEqual(t.aVista(), []);
});

test('estado que não muda a grade não a refaz; situação, nome e papel novos, sim', () => {
  let gravou = 0;
  const t = montar(telaCom({ sessionStorage: { getItem: () => null, setItem: () => gravou++ } }));
  t.p.repor();
  t.abrir('M1', 'o', 'a1');
  const dizer = (id: string, extra: object = {}) => {
    const de = gravou;
    const papel = id === 'o' ? 'orquestrador' : 'ajudante';
    const a = { id, papel, codigo: id, situacao: 'trabalhando', ...extra };
    t.p.agente(a as Parameters<typeof t.p.agente>[0], 'M1');
    return gravou > de;
  };
  assert.deepEqual([dizer('o'), dizer('a1')], [true, true], 'a primeira vez de cada um');
  assert.deepEqual([dizer('o'), dizer('a1'), dizer('a1', { desde: '2026-12-24T10:00:00Z' })], [false, false, false]);
  assert.equal(dizer('a1', { situacao: 'entregou' }), true);
  assert.equal(dizer('a1', { situacao: 'entregou', task: '001-outra' }), true, 'a linha "Fora da tela" leva o nome');
  assert.equal(dizer('o', { anterior: true }), true, 'deixou de comandar');
});

test('reabrir um id remove o painel antigo', () => {
  const t = montar();
  t.abrir('M1', 'o', 'a1');
  const velho = t.raiz.filhos[1];
  t.abrir('M1', 'a1');
  assert.deepEqual(t.ids(), ['o', 'a1']);
  assert.ok(!t.raiz.filhos.includes(velho));
});

test('recomeçar troca o terminal sem mudar lugar, ativo nem ampliado; quem só reabre vai para o fim', () => {
  const trocar = (t: ReturnType<typeof montar>, id: string) => {
    const repor = t.p.guardarLugar(id);
    t.abrir('M1', id);
    // como na tela: a árvore diz o papel antes de repor
    const papel = id === 'o' ? 'orquestrador' : 'ajudante';
    t.p.agente({ id, papel, codigo: id, situacao: 'trabalhando' } as Parameters<typeof t.p.agente>[0], 'M1');
    repor();
  };
  const montado = () => {
    const t = montar();
    t.abrir('M1', 'o', 'a1', 'a2', 'a3');
    t.p.mostrar('a1');
    return t;
  };
  // na grade, o lugar é o estilo: o elemento novo é sempre o último do DOM
  const lugares = (t: ReturnType<typeof montar>) =>
    Object.fromEntries(t.ids().map((id, i) => [id, [t.raiz.filhos[i].hidden, t.raiz.filhos[i].style.gridColumn]]));
  for (const id of ['a1', 'a2', 'o']) {
    const t = montado();
    const antes = lugares(t);
    trocar(t, id);
    assert.deepEqual([lugares(t), t.ativos()], [antes, ['a1']], id);
  }
  const t = montado();
  t.p.ampliar('a1');
  trocar(t, 'a1');
  assert.deepEqual([t.aVista(), t.ativos(), t.focos.at(-1)], [['a1'], ['a1'], 'a1']);
  t.p.ampliar('a1');
  t.p.saiu('o'); // o processo velho do orquestrador já saiu quando o novo chega
  trocar(t, 'o');
  t.p.saiu('a3');
  assert.deepEqual([t.aVista().sort(), t.ativos()], [['a1', 'a2', 'o'], ['a1']]);
});

test('ampliado, só o ativo aparece; voltar repõe a grade; cada missão tem o seu', () => {
  const t = montar();
  t.abrir('M1', 'o', 'a1', 'a2');
  t.abrir('M2', 'o2');
  const quadros = [...t.raiz.filhos];
  const estilos = () => quadros.map(q => [q.hidden, q.style.gridColumn, q.style.gridRow]);
  const antes = estilos();
  t.p.ampliar('a1');
  assert.deepEqual([t.aVista(), t.focos.at(-1), t.p.ampliados()], [['a1'], 'a1', ['a1']]);
  t.p.ver('M2');
  t.p.ver('M1');
  assert.deepEqual(t.aVista(), ['a1']);
  t.p.ampliar('a1');
  assert.deepEqual([estilos(), t.p.ampliados()], [antes, []]);
  assert.deepEqual(t.raiz.filhos, quadros); // nada mudou de lugar no DOM
  t.p.ampliar(null); // sem ativo
});

test('ao lado da conversa o orquestrador some da tela e a troca não conta como pedido do dono', () => {
  const raiz = new Falso();
  const avisos: [string | null, boolean][] = [];
  const p = Tela.criar(raiz as unknown as HTMLElement, (id, pedido) => avisos.push([id, pedido]));
  for (const id of ['o', 'a1']) p.adicionar(id, id, 'M1');
  p.ampliar('o');
  p.ver('M1', true);
  assert.deepEqual(
    raiz.filhos.map(q => q.hidden),
    [true, false],
  );
  assert.deepEqual([avisos.at(-1), p.ampliados()], [['a1', false], ['o']]); // o ampliado da grade continua guardado
  p.mostrar('a1');
  assert.deepEqual(avisos.at(-1), ['a1', true]);
  p.ver('M1');
  assert.deepEqual(
    raiz.filhos.map(q => q.hidden),
    [false, true],
  );
  assert.deepEqual(avisos.at(-1), ['o', false]);
});

test('Ctrl+Tab fica na missão à vista', () => {
  const t = montar();
  t.abrir('M1', 'o', 'a1');
  t.abrir('M2', 'o2', 'b1');
  const passos = [1, 1, 1].map(() => {
    t.p.proximo(1);
    return t.focos.at(-1);
  });
  assert.deepEqual(passos, ['a1', 'o', 'a1']);
  assert.equal(t.p.aVista(), 'M1');
});

// lateral.js também é script comum; só a decisão do clique e os pedidos pendentes são usados.
const [decidir, fechada, pedidosNovos] = runInThisContext(
  `(function (window) {${ler('lateral')}\nreturn [decidirClique, missaoFechada, criarPedidos]; })`,
)({}) as [typeof decidirClique, typeof missaoFechada, typeof criarPedidos];

test('o que o clique na lateral faz em cada situação', () => {
  const agente = (papel: 'orquestrador' | 'ajudante', situacao: string, anterior = false) =>
    ({ papel, situacao, anterior }) as Parameters<typeof decidirClique>[0];
  assert.equal(decidir(null, null), 'missao'); // a missão vinda do Mapa: só mostra

  // orquestrador: missão aberta (vivo), fechada (encerrado, falhou, caído) e o substituído
  assert.equal(decidir(agente('orquestrador', 'trabalhando'), 'vivo'), 'focar');
  assert.equal(decidir(agente('orquestrador', 'abrindo'), null), 'missao');
  assert.equal(decidir(agente('orquestrador', 'encerrado'), null), 'abrirMissao');
  assert.equal(decidir(agente('orquestrador', 'encerrado'), 'saiu'), 'abrirMissao');
  assert.equal(decidir(agente('orquestrador', 'falhou'), null), 'abrirMissao');
  assert.equal(decidir(agente('orquestrador', 'trabalhando'), 'saiu'), 'abrirMissao'); // árvore atrasada
  assert.equal(decidir(agente('orquestrador', 'encerrado', true), null), 'historico');
  assert.equal(decidir(agente('orquestrador', 'encerrado', true), 'saiu'), 'historico');

  // ajudante: vivo, entregue (com processo vivo e encerrado) e caído
  assert.equal(decidir(agente('ajudante', 'trabalhando'), 'vivo'), 'focar');
  assert.equal(decidir(agente('ajudante', 'entregou'), 'vivo'), 'focar');
  assert.equal(decidir(agente('ajudante', 'falhou'), 'vivo'), 'focar'); // task falhou, processo vivo
  assert.equal(decidir(agente('ajudante', 'entregou'), null), 'reabrir');
  assert.equal(decidir(agente('ajudante', 'entregou'), 'saiu'), 'reabrir');
  assert.equal(decidir(agente('ajudante', 'encerrado'), null), 'reabrir');
  assert.equal(decidir(agente('ajudante', 'encerrado'), 'vivo'), 'reabrir'); // o servidor já o deu por encerrado
  assert.equal(decidir(agente('ajudante', 'travou'), 'saiu'), 'reabrir');
  assert.equal(decidir(agente('ajudante', 'falhou'), 'saiu'), 'reabrir');
  assert.equal(decidir(agente('ajudante', 'interrompido'), null), 'reabrir');
  assert.equal(decidir(agente('ajudante', 'interrompido'), 'saiu'), 'reabrir');
});

test('o clique na linha da missão retoma o orquestrador fechado, e só ele', () => {
  assert.equal(fechada({ aberta: false }), true);
  assert.equal(fechada({ aberta: true }), false); // de pé ou abrindo: só mostra
  assert.equal(fechada(undefined), false); // "Sem missão"
});

test('dois cliques mandam um pedido só, até a árvore mostrar o agente de pé ou vir erro', () => {
  const p = pedidosNovos();
  let mandados = 0;
  const clicar = (chave = 'M1') => p.pedir(chave, () => mandados++);
  const arvore = (aberta: boolean, ajudante: object = {}) => ({
    projeto: 'p',
    caminho: 'c',
    missoes: [
      {
        codigo: 'M1',
        nome: 'm',
        atual: true,
        aberta,
        agentes: [
          { id: 'o', papel: 'orquestrador' },
          { id: 'a1', papel: 'ajudante', situacao: 'entregou', ...ajudante },
        ] as import('../comum/ipc').AgenteTela[],
        frentes: [],
        perguntas: [],
      },
    ],
  });
  const nenhum = () => false;

  clicar();
  clicar();
  assert.equal(mandados, 1);
  // a aba chega antes do estado: o pedido continua
  assert.deepEqual([p.aba('M1'), p.aba('M1')], [true, false]);
  clicar();
  p.estado(arvore(false), nenhum);
  clicar();
  // árvore atrasada diz aberta, mas o painel ainda é o do processo que saiu
  p.estado(arvore(true), id => id === 'o');
  clicar();
  assert.equal(mandados, 1);
  p.estado(arvore(true), nenhum);
  clicar();
  assert.equal(mandados, 2);
  p.soltarTudo(); // erro
  clicar();
  assert.equal(mandados, 3);

  clicar('a1');
  p.estado(arvore(false), nenhum);
  clicar('a1');
  assert.equal(mandados, 4);
  p.estado(arvore(false, { reaberto: true }), nenhum);
  clicar('a1');
  assert.equal(mandados, 5);
  p.soltarTudo(); // e nenhum prazo segura o fim do teste
});

test('o painel que se esconde ou sai com o foco dentro devolve o foco ao ativo', () => {
  const t = montar();
  t.abrir('M1', 'o', 'a1', 'a2');
  for (const [i, acao] of [t.p.saiu, t.p.remover].entries()) {
    t.raiz.filhos[1].contains = () => true;
    const antes = t.focos.length;
    acao(['a1', 'a1'][i]);
    assert.deepEqual(t.focos.slice(antes), ['o']);
  }
});

test('grade: a linha "Fora da tela" conta na altura, e ninguém fica com menos que as 12 linhas de texto', () => {
  // 12 linhas de 15 px e os 30 do cabeçalho; meio px de folga para o vão que caixas() conta a mais
  const minimo = 12 * 15 + 30 - 0.5;
  // as larguras em que errar essa conta muda a grade; nos 880, com dois que precisam do dono e não podem sair
  for (const [largura, precisam] of [
    [1280, 0],
    [1680, 0],
    [880, 2],
  ])
    for (const fixar of [false, true])
      for (let altura = 300; altura <= 1000; altura++)
        for (const ajudantes of [4, 8, 11]) {
          const area = { largura, altura, letra: 13 };
          const chamando = ate(precisam).map((id): Passo => ['precisa', id]);
          const m = montarGrade(depois(livre(ajudantes), ...chamando), area, fixar);
          // quem precisa do dono pode apertar a grade comum; a fixada desiste antes de apertar
          if (!m.fora.length || m.ids.length < 2 || (precisam && !m.fixado)) continue;
          const menor = Math.min(...caixas(m.grade, area).map(c => c.y.ate - c.y.de));
          const onde = `${largura}x${altura}, ${ajudantes} ajudantes, fixado ${m.fixado}: ${menor}px`;
          assert.ok(menor >= minimo, onde);
        }
  // e na grade comum as colunas saem da altura que sobrou: sem a linha na conta, aqui seriam 3
  const solta = montarGrade(livre(12), { largura: 1680, altura: 843, letra: 13 });
  assert.deepEqual([solta.fora.length, solta.grade.linhas], [1, 'repeat(3, minmax(0, 1fr)) auto']);
});
