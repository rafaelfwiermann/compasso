// Os projetos da Home: o que a tela pode mandar, a resposta do servidor (inteira, incompleta e de outra versão) e o abas.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  abasGuardadas,
  guardarAbas,
  pastaConferida,
  projetoAberto,
  projetosDoServidor,
  validadoresProjetos as valida,
} from '../comum/projetos';

const WS = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PASTA = 'C:\\João e cia\\loja #2';

test('aceita as mensagens bem formadas', () => {
  assert.deepEqual(valida['projetos-ler']([]), []);
  assert.deepEqual(valida['projeto-ir']([WS]), [WS]);
  assert.deepEqual(valida['projeto-ir']([''] /* a Home */), ['']);
  assert.deepEqual(valida['projeto-escolher']([]), []);
  assert.deepEqual(valida['projeto-gravar']([3]), [3]);
  assert.deepEqual(valida['projeto-procurar']([WS]), [WS]);
  assert.deepEqual(valida['projeto-esquecer']([WS]), [WS]);
  for (const como of ['perguntar', 'cancelar', 'manter', 'encerrar'])
    assert.deepEqual(valida['projeto-fechar']([WS, como]), [WS, como]);
});

test('recusa caminho no lugar do projeto, jeito de fechar desconhecido e argumento a mais ou a menos', () => {
  const casos: [keyof typeof valida, unknown[], RegExp][] = [
    ['projetos-ler', [1], /esperava 0 argumentos, veio 1/],
    ['projeto-ir', [PASTA], /projeto invalido/],
    ['projeto-ir', [], /esperava 1 argumentos/],
    ['projeto-escolher', [PASTA], /esperava 0 argumentos/],
    ['projeto-gravar', [0], /n invalido/],
    ['projeto-gravar', ['1'], /n invalido/],
    ['projeto-procurar', [''], /projeto invalido/],
    ['projeto-procurar', [WS, PASTA], /esperava 1 argumentos/],
    ['projeto-esquecer', [{ ws: WS }], /projeto invalido/],
    ['projeto-fechar', [WS], /esperava 2 argumentos/],
    ['projeto-fechar', ['', 'encerrar'], /projeto invalido/], // nunca "todos"
    ['projeto-fechar', [WS, 'matar'], /jeito de fechar invalido/],
  ];
  for (const [canal, args, erro] of casos) assert.throws(() => valida[canal](args), erro, `${canal} ${String(args)}`);
});

test('a lista do servidor', () => {
  const item = { ws: WS, nome: 'loja', caminho: PASTA, usado_em: '2026-12-24T10:00:00-03:00' };
  const contas = { vivos: 3, trabalham: 2, precisam: 1 };
  const sai = { ws: WS, nome: 'loja', caminho: PASTA, usadoEm: item.usado_em, erro: '' };
  assert.deepEqual(
    projetosDoServidor({
      itens: [
        { ...item, existe: true, aberto: true, contas },
        { ...item, existe: false, motivo: 'sumiu', aberto: false, contas: null },
        { ...item, existe: true, aberto: false, contas: null, erro: 'Outra versão.' },
      ],
    }),
    [
      { ...sai, pasta: '', contas },
      { ...sai, pasta: 'sumiu', contas: null },
      { ...sai, pasta: '', contas: null, erro: 'Outra versão.' },
    ],
  );
  const parados = (n: unknown) =>
    projetosDoServidor({ itens: [{ ...item, existe: true, contas: { ...contas, parados: n } }] })[0].contas;
  assert.deepEqual(parados(2), { ...contas, parados: 2 });
  assert.deepEqual(parados(-1), contas, 'o servidor antigo não manda, e o que não é conta não vale');
  // de outra versão: motivo novo, contas pela metade, sem nome; e o que não dá para mostrar
  assert.deepEqual(
    projetosDoServidor({
      itens: [
        { ...item, nome: undefined, existe: false, motivo: 'novo', contas: { vivos: 1 } },
        { ...item, ws: 'x' },
        { ...item, caminho: '' },
        null,
      ],
    }),
    [{ ...sai, nome: PASTA, pasta: 'fora_do_ar', contas: null }],
  );
  assert.deepEqual(projetosDoServidor({ itens: [] }), []);
  for (const ruim of [null, [], {}, { itens: null }, 'x']) assert.throws(() => projetosDoServidor(ruim), /não entendi/);
});

test('a pasta conferida', () => {
  const grava = [{ arquivo: '.mcp.json', como: 'acrescenta' }];
  assert.deepEqual(pastaConferida({ caminho: PASTA, nome: 'loja', ws: '', existe: true, instalado: false, grava }), {
    ...{ caminho: PASTA, nome: 'loja', ws: '', recusa: '', grava },
  });
  assert.equal(pastaConferida({ caminho: PASTA, ws: WS, grava: [] }).ws, WS);
  assert.equal(pastaConferida({ caminho: PASTA, recusa: 'Não dá.', grava: [] }).recusa, 'Não dá.');
  // o que será gravado e não se entende não some da lista que o dono confirma
  for (const g of [{ arquivo: '.mcp.json', como: 'apaga' }, { como: 'cria' }, null])
    assert.throws(() => pastaConferida({ caminho: PASTA, grava: [g] }), /não entendi/);
  for (const ruim of [null, {}, { caminho: PASTA }]) assert.throws(() => pastaConferida(ruim), /não entendi/);
});

test('o projeto aberto só retoma se há missão', () => {
  const v = { ws: WS, nome: 'loja', caminho: PASTA, missao: 'M3', retomar: true };
  assert.deepEqual(projetoAberto(v), v);
  assert.deepEqual(projetoAberto({ ...v, retomar: false }), { ...v, retomar: false });
  assert.deepEqual(projetoAberto({ ...v, missao: '' }), { ...v, missao: '', retomar: false });
  assert.deepEqual(projetoAberto({ ...v, retomar: undefined }), { ...v, retomar: false });
  assert.throws(() => projetoAberto({ ...v, ws: '' }), /não entendi/);
});

test('o abas.json estragado vale vazio', () => {
  assert.deepEqual(abasGuardadas(guardarAbas([WS])), [WS]);
  assert.deepEqual(abasGuardadas(`{"projetos":["${WS}","${WS}","C:\\\\x",1]}`), [WS]);
  for (const ruim of ['', '{', 'null', '[]', '{}', '{"projetos":1}']) assert.deepEqual(abasGuardadas(ruim), []);
});
