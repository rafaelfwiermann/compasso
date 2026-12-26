// O que o Histórico mostra (historico.ts) e o que a lateral guarda (lateral.ts): só as funções puras. O desenho e o teclado
// são conferidos na tela de verdade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const t = runInThisContext(
  `(function (window, Abrir) {${['agentes', 'lateral', 'historico'].map(ler).join('\n')}
     return { Historico, limitarLargura, lerChaves }; })`,
)({}, { ESFORCO: { high: 'alto' } }) as {
  Historico: typeof Historico;
  limitarLargura: typeof limitarLargura;
  lerChaves: typeof lerChaves;
};

const agente = (codigo: string, extra: Partial<AgenteTela> = {}): AgenteTela => ({
  id: codigo.toLowerCase(),
  pai: null,
  codigo,
  papel: codigo[0] === 'O' ? 'orquestrador' : 'ajudante',
  situacao: 'entregou',
  fechado: true,
  task: codigo[0] === 'O' ? null : `0${codigo.slice(1)}-uma-task`,
  modelo: 'sonnet',
  effort: 'high',
  anterior: false,
  reaberto: false,
  precisa: false,
  pergunta: '',
  desde: '',
  resumo: '',
  prova: null,
  ...extra,
});
const frente = (codigo: string, nome: string, situacao: 'feita' | 'andando', parada = false) => ({
  codigo,
  nome,
  parada,
  etapas: [{ codigo: `${codigo}.1`, nome: 'Conferir os números', situacao, agente: null }],
});
const missao = (codigo: string, nome: string, agentes: AgenteTela[], frentes: FrenteTela[] = []): MissaoTela => ({
  codigo,
  nome,
  atual: false,
  aberta: true,
  agentes,
  frentes,
  perguntas: [],
});
const vivo = (id: string) => id === 'a3';
const ver = (missoes: MissaoTela[], busca = '', vista = 'M1') =>
  t.Historico.montar(missoes, vista, vivo, busca).map(g => [
    g.missao.codigo,
    ...g.frentes.map(f => f.codigo),
    ...g.encerrados.map(a => a.codigo),
  ]);

const missoes = [
  missao(
    'M1',
    'Site da loja',
    [
      agente('O1', { situacao: 'encerrado', anterior: true }),
      agente('O2', { situacao: 'encerrado' }), // o atual, mesmo encerrado, fica na lateral
      agente('A1', { task: '001-pagina-de-precos' }),
      agente('A2', { situacao: 'falhou', modelo: 'opus' }),
      agente('A3', { fechado: false }), // entregou e segue de pé
      agente('A4', { situacao: 'encerrado', naoAbriu: 'dono' }),
      agente('A5', { fechado: false, situacao: 'falhou' }), // pede atenção: segue na lateral
    ],
    [frente('F1', 'Preços', 'feita'), frente('F2', 'Fotos', 'andando'), frente('F3', 'Inglês', 'andando', true)],
  ),
  missao('M2', 'Folheto', [agente('A6')]),
  missao('M3', 'Vazia', [agente('O3')]),
];

test('histórico: a frente feita que ainda espera o dono não vai para lá; no servidor antigo, vai', () => {
  const feita = frente('F1', 'Preços', 'feita');
  const com = (f: FrenteTela) => [missao('M1', 'Loja', [], [f])];
  assert.deepEqual(ver(com({ ...feita, estado: 'esperando você' })), []);
  assert.deepEqual(ver(com({ ...feita, estado: 'concluído' })), [['M1', 'F1']]);
  assert.deepEqual(ver(com(feita)), [['M1', 'F1']]);
});

test('histórico: frentes paradas e feitas e os encerrados, o mais novo primeiro, a missão à vista na frente', () => {
  assert.deepEqual(ver(missoes), [
    ['M1', 'F1', 'F3', 'A4', 'A2', 'A1', 'O1'],
    ['M2', 'A6'],
  ]);
  assert.deepEqual(
    ver(missoes, '', 'M2').map(g => g[0]),
    ['M2', 'M1'],
  );
  assert.deepEqual(ver([]), []);
  const antiga = { ...missoes[1] } as Partial<MissaoTela>;
  delete antiga.frentes; // servidor antigo
  assert.deepEqual(ver([antiga as MissaoTela]), [['M2', 'A6']]);
});

test('histórico: a busca quer todas as palavras, sem acento nem maiúscula', () => {
  assert.deepEqual(ver(missoes, 'PÁGINA preços'), [['M1', 'A1']]);
  assert.deepEqual(ver(missoes, 'ingles'), [['M1', 'F3']]);
  assert.deepEqual(ver(missoes, 'numeros'), [['M1', 'F1', 'F3']]); // nome de etapa
  assert.deepEqual(ver(missoes, 'falhou opus'), [['M1', 'A2']]);
  assert.deepEqual(ver(missoes, 'nao abriu'), [['M1', 'A4']]);
  assert.deepEqual(ver(missoes, 'folheto'), [['M2', 'A6']]);
  assert.deepEqual(ver(missoes, 'a6 esforço alto'), [['M2', 'A6']]);
  assert.deepEqual(ver(missoes, 'nada disso'), []);
});

test('histórico: 300 encerrados entram todos, em ordem', () => {
  const muitos = Array.from({ length: 300 }, (_, i) => agente(`A${i + 1}`));
  const [g] = t.Historico.montar([missao('M1', 'Grande', muitos)], 'M1', () => false);
  assert.deepEqual([g.encerrados.length, g.encerrados[0].codigo, g.encerrados[299].codigo], [300, 'A300', 'A1']);
  assert.deepEqual(ver([missao('M1', 'Grande', muitos)], 'a299'), [['M1', 'A299']]);
});

test('largura da lateral: entre o mínimo e o máximo, sem tomar mais que 40% da janela', () => {
  assert.deepEqual(
    [10, 192.4, 900].map(px => t.limitarLargura(px)),
    [168, 192, 420],
  );
  assert.equal(t.limitarLargura(900, 800), 320);
  assert.equal(t.limitarLargura(200, 300), 168); // janela absurda: vale o mínimo
});

test('missões fechadas: o guardado volta; nada, ou estragado, é tudo aberto', () => {
  assert.deepEqual([...t.lerChaves('["C:\\\\p|M1"]')], ['C:\\p|M1']);
  for (const ruim of [null, '', '{', '{}', 'null', '3']) assert.equal(t.lerChaves(ruim).size, 0, String(ruim));
});
