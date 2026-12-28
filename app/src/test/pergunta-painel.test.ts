// A pergunta no próprio painel (pergunta-painel.ts) antes de fechar (fechar.ts) e de recomeçar (opcoes.ts): sem janela,
// o teclado em ficar e de volta para onde estava, e o que acontece quando a situação muda no meio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AvulsoTela } from '../comum/ipc';
import { carregar } from './carregar';
import { documento, focar, El } from './dom-falso';

const abrirTela = carregar(
  [
    'agentes',
    'marcas',
    'lateral',
    'pecas-menu',
    'pecas',
    'copiar',
    'abrir',
    'busca',
    'opcoes',
    'pergunta-painel',
    'fechar',
  ],
  '{ PerguntasPainel, Fechar, Opcoes }',
  ['window', 'document', 'Lado', 'ponte'],
  { campos: true },
) as (...v: unknown[]) => { PerguntasPainel: typeof PerguntasPainel; Fechar: typeof Fechar; Opcoes: typeof Opcoes };

const trabalhando = () =>
  ({
    ...{ id: 'a1', codigo: 'A1', papel: 'ajudante', situacao: 'trabalhando', fechado: false, task: '001-tela' },
    ...{ anterior: false, reaberto: false, precisa: false, aberto: '2026-12-23T12:00:00Z', desde: '' },
  }) as AgenteTela;

function montar() {
  focar(null);
  documento.body.replaceChildren();
  const tela = abrirTela({}, documento, { REABRIR: 'reabra' }, {});
  const feito: string[] = [];
  const agora = { a: trabalhando(), vivo: true, avulso: undefined as AvulsoTela | undefined };
  const origem = documento.createElement('button'); // onde o dono estava
  const terminal = documento.createElement('textarea');
  const quadro = documento.createElement('section');
  documento.body.append(origem, terminal, quadro);
  const abas = new Map([['a1', { term: { focus: () => terminal.focus() } } as unknown as Aba]]);
  abas.set('v1', abas.get('a1')!);
  const paineis = {
    quadro: () => quadro as unknown as HTMLElement,
    mostrar: () => {},
    remover: () => {},
    guardarLugar: () => () => {},
  };
  const avisar = (m: string) => void feito.push(m);
  const perguntas = tela.PerguntasPainel.criar({
    ...{ abas, paineis, avisar },
    mostrar: id => {
      feito.push(`mostra ${id}`);
      terminal.focus(); // como o paineis.mostrar
    },
  });
  const ponte = {
    fechar: (id: string) => void feito.push(`fechar ${id}`),
    fecharAvulso: (id: string) => void feito.push(`fechar avulso ${id}`),
    recomecar: (id: string) => void feito.push(`recomecar ${id}`),
  } as unknown as import('../comum/ipc').Ponte;
  const estado = () => ({ projeto: 'p', caminho: 'c', missoes: [{ agentes: [agora.a] } as MissaoTela] });
  const daTela = { ponte, abas, paineis, estado, avisar, perguntas, vivo: () => agora.vivo };
  const fechar = tela.Fechar.criar({
    ...daTela,
    ...{ ehAvulso: (id: string) => id[0] === 'v', avulsoDe: () => agora.avulso, naFila() {}, largar() {} },
  });
  const opcoes = tela.Opcoes.criar({ ...daTela, avulsoDe: () => undefined });
  const botao = (texto: string) => quadro.querySelectorAll('button').find(b => b.textContent === texto)!;
  const clicar = (texto: string) => (botao(texto).onclick as () => void)();
  const comFoco = () => documento.activeElement?.textContent;
  const pergunta = () => quadro.querySelector('.pergunta-placa')?.querySelector('p')?.textContent;
  const esc = () => {
    const e = { key: 'Escape', preventDefault() {}, stopPropagation() {} };
    (quadro.querySelector('.pergunta-placa')!.onkeydown as (x: typeof e) => void)(e);
  };
  const recomecar = () => {
    const item = opcoes.itens('a1', []).find(i => typeof i === 'object' && 'texto' in i && /^Recomeçar/.test(i.texto));
    (item as { fazer(): void }).fazer();
  };
  const semJanela = () => assert.deepEqual(documento.querySelectorAll('dialog'), []);
  const pedidos = () => feito.filter(f => /^(fechar|recomecar)/.test(f));
  return {
    fechar,
    perguntas,
    agora,
    origem,
    terminal,
    quadro,
    feito,
    pedidos,
    clicar,
    comFoco,
    pergunta,
    esc,
    recomecar,
    semJanela,
  };
}

const noLugar = (m: ReturnType<typeof montar>, x: El) => assert.equal(documento.activeElement, x, m.feito.join('; '));

test('fechar um ajudante: pergunta no painel, teclado em "Manter aberto", e volta para onde estava', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); // o prazo do fechar
  const m = montar();
  m.origem.focus();
  m.fechar.pedir('a1');
  assert.equal(
    m.pergunta(),
    'Fechar A1? Ele ainda não entregou. Ele para onde está. A conversa pode ser reaberta pelo Histórico.',
  );
  assert.deepEqual([m.comFoco(), m.feito], ['Manter aberto', ['mostra a1']]);
  m.semJanela();
  m.clicar('Manter aberto');
  noLugar(m, m.origem);
  assert.deepEqual([m.pergunta(), m.pedidos()], [undefined, []]);

  m.fechar.pedir('a1');
  m.esc();
  noLugar(m, m.origem);

  m.fechar.pedir('a1');
  m.fechar.pedir('a1'); // o × de novo: uma pergunta só
  assert.equal(m.quadro.querySelectorAll('.pergunta-placa').length, 1);
  m.clicar('Fechar');
  assert.deepEqual([m.pergunta(), m.pedidos()], [undefined, ['fechar a1']]);
});

test('fechar: se a situação muda no meio, a pergunta some com aviso, e nada se faz', () => {
  const m = montar();
  m.origem.focus();
  m.fechar.pedir('a1');
  m.perguntas.conferir(); // nada mudou
  assert.ok(m.pergunta());
  m.agora.a = { ...m.agora.a, situacao: 'entregou' };
  m.agora.vivo = false;
  m.perguntas.conferir();
  assert.deepEqual([m.pergunta(), m.feito.at(-1)], [undefined, 'A situação de A1 mudou: nada foi feito.']);
  noLugar(m, m.terminal);
  assert.deepEqual(m.pedidos(), []);

  // mudou e ninguém conferiu ainda: o clique em "Fechar" confere
  const n = montar();
  n.fechar.pedir('a1');
  n.agora.vivo = false;
  n.clicar('Fechar');
  assert.deepEqual([n.pedidos(), n.feito.at(-1)], [[], 'A situação de A1 mudou: nada foi feito.']);

  // o painel saiu da tela (c-close): o aviso, e sem erro
  const p = montar();
  p.fechar.pedir('a1');
  p.quadro.remove();
  p.perguntas.conferir();
  assert.equal(p.feito.at(-1), 'A situação de A1 mudou: nada foi feito.');
});

test('fechar um avulso vivo pergunta no painel; o que já saiu fecha direto', () => {
  const m = montar();
  m.agora.avulso = { id: 'v1', titulo: 'Claude 1', vivo: true } as AvulsoTela;
  m.fechar.pedir('v1');
  assert.equal(m.pergunta(), 'Fechar Claude 1? Ele para onde está. Um terminal avulso não dá para reabrir.');
  assert.equal(m.comFoco(), 'Manter aberto');
  m.semJanela();
  m.agora.avulso = { ...m.agora.avulso, vivo: false };
  m.perguntas.conferir();
  assert.deepEqual([m.pergunta(), m.pedidos()], [undefined, []]);
  m.fechar.pedir('v1');
  assert.deepEqual([m.pergunta(), m.pedidos()], [undefined, ['fechar avulso v1']]);
});

test('recomeçar: pergunta no painel; mudou o que se perde, some com aviso; confirmado, pede uma vez', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = montar();
  m.origem.focus();
  m.recomecar();
  assert.match(m.pergunta()!, /^Recomeçar A1\? Ele está trabalhando: /);
  assert.equal(m.comFoco(), 'Cancelar');
  m.semJanela();
  m.clicar('Cancelar');
  noLugar(m, m.origem);

  m.recomecar();
  m.agora.a = { ...m.agora.a, parado: true };
  m.perguntas.conferir();
  assert.deepEqual([m.pergunta(), m.feito.at(-1)], [undefined, 'A situação de A1 mudou: nada foi feito.']);

  m.recomecar();
  m.clicar('Recomeçar');
  assert.deepEqual(m.pedidos(), ['recomecar a1']);
});
