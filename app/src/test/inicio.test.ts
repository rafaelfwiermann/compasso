import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

// agentes.js e inicio.js são scripts comuns: avaliados dentro de uma função, com um window de mentira.
const fonte = ['agentes', 'inicio'].map(n => readFileSync(join(__dirname, `../renderer/${n}.js`), 'utf8')).join('\n');
const t = runInThisContext(
  `(function (window) {${fonte}\nreturn { nomeDoPedido, limparNome, missaoComNome, ordemMissoes, situacaoMissao, contagemInicio }; })`,
)({}) as {
  nomeDoPedido: typeof nomeDoPedido;
  limparNome: typeof limparNome;
  missaoComNome: typeof missaoComNome;
  ordemMissoes: typeof ordemMissoes;
  situacaoMissao: typeof situacaoMissao;
  contagemInicio: typeof contagemInicio;
};

const m = (codigo: string, nome: string) => ({ codigo, nome });

test('o nome é a primeira frase da primeira linha com texto', () => {
  assert.equal(t.nomeDoPedido('Arrumar o login. Depois o resto.', []), 'Arrumar o login');
  assert.equal(
    t.nomeDoPedido('\n\n  - trocar o   index.html da capa\r\ne o rodapé', []),
    'trocar o index.html da capa',
  );
  assert.equal(t.nomeDoPedido('# \n---\nCriar a página!', []), 'Criar a página');
});

test('pedido vazio ou só de pontuação não dá nome', () => {
  for (const p of ['', '   \n\t ', '...', '- \n#', '\u0000\u0007']) assert.equal(t.nomeDoPedido(p, []), '');
});

test('pedido longo: corta em palavra, sem partir caractere', () => {
  const nome = t.nomeDoPedido('palavra '.repeat(3000), []);
  assert.equal(nome, 'palavra palavra palavra palavra palavra palavra');
  assert.equal(t.nomeDoPedido('a'.repeat(20000), []), 'a'.repeat(48));
  assert.equal(t.nomeDoPedido('😀a'.repeat(40), []), '😀a'.repeat(24));
});

test('caracteres de controle não chegam ao nome', () => {
  assert.equal(t.nomeDoPedido('ver\u0000 o\tbanco\u001b[31m agora\u202e', []), 'ver o banco [31m agora');
  assert.equal(t.limparNome(' a\u007f\u0085b \n c '), 'a b c');
});

test('nome que já existe ganha número; código de missão não vira nome', () => {
  const ms = [m('M1', 'Arrumar o login'), m('M2', 'arrumar o LOGIN 2')];
  assert.equal(t.nomeDoPedido('arrumar o login', ms), 'arrumar o login 3');
  assert.equal(t.nomeDoPedido('m1', ms), 'Pedido m1');
  assert.equal(t.missaoComNome(ms, 'ARRUMAR O LOGIN')?.codigo, 'M1');
  assert.equal(t.missaoComNome(ms, 'm2')?.codigo, 'M2');
  assert.equal(t.missaoComNome(ms, 'outra'), undefined);
});

test('a missão mais recente vem primeiro, pelo número', () => {
  const ms = [m('M2', 'b'), m('M10', 'j'), m('M1', 'a')];
  assert.deepEqual(
    t.ordemMissoes(ms).map(x => x.codigo),
    ['M10', 'M2', 'M1'],
  );
  assert.equal(ms[0].codigo, 'M2', 'não mexe na lista do estado');
});

const agente = (codigo: string, extra: Partial<AgenteTela> = {}) =>
  ({
    id: codigo,
    codigo,
    papel: 'ajudante',
    situacao: 'trabalhando',
    fechado: false,
    task: null,
    ...extra,
  }) as AgenteTela;
const missao = (aberta: boolean, ...agentes: AgenteTela[]) => ({ ...m('M1', 'x'), aberta, agentes }) as MissaoTela;

test('situação da missão: quem precisa do dono ganha; sem ninguém, aberta ou o que o clique faz', () => {
  const vivo = () => true;
  const p = agente('A2', { precisa: true, pergunta: 'qual banco?' });
  assert.deepEqual(t.situacaoMissao(missao(true, agente('A1'), p), vivo), {
    visual: 'precisa',
    texto: 'precisa de você · A2: qual banco?',
  });
  assert.equal(t.situacaoMissao(missao(true, agente('A1', { situacao: 'falhou' })), vivo).visual, 'falhou');
  assert.equal(t.situacaoMissao(missao(true, agente('A1')), vivo).texto, 'aberta · 1 agente aberto');
  assert.equal(t.situacaoMissao(missao(false), vivo).texto, 'clique para continuar');
});

test('contagem: missões e terminais de pé, de agente e avulsos', () => {
  const vivo = (id: string) => id !== 'A2';
  assert.equal(t.contagemInicio([], [], vivo), 'Nenhuma missão ainda, nenhum painel aberto.');
  assert.equal(t.contagemInicio([], [], vivo, 3), 'Nenhuma missão na lista, nenhum painel aberto.');
  const ms = [missao(true, agente('A1'), agente('A2'), agente('A3', { fechado: true }))];
  assert.equal(t.contagemInicio(ms, [], vivo), '1 missão, 1 painel aberto.');
  assert.equal(t.contagemInicio(ms, [{ vivo: true }, { vivo: false }], vivo), '1 missão, 2 painéis abertos.');
});

test('pergunta aberta: o Início diz que ela chama, e a conta é a da Home; 0, 1 e 2', () => {
  const o = agente('O1', { papel: 'orquestrador' });
  const a = agente('A1', { precisa: true, pergunta: 'qual banco?' });
  const p = (n: number) => ({ codigo: `P${n}`, texto: `texto P${n}`, vence: '', por: '' as const });
  const diz = (agentes: AgenteTela[], ...perguntas: MissaoTela['perguntas']) =>
    t.situacaoMissao({ ...missao(true, ...agentes), perguntas }, () => true).texto;
  assert.equal(diz([o]), 'aberta · 1 agente aberto');
  assert.equal(diz([o], p(1)), 'precisa de você · O1: texto P1');
  assert.equal(diz([o], p(1), p(2)), 'precisa de você · O1: 2 perguntas');
  assert.equal(diz([o, a], p(1), p(2)), 'precisa de você · O1: 2 perguntas (e mais 1)');
  assert.equal(diz([a, o], p(1), p(2)), 'precisa de você · A1: qual banco? (e mais 2)');
});
