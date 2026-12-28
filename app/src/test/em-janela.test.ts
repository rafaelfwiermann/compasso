// O lugar, na grade, do terminal que está numa janela própria: os itens do menu, os botões e o que a tela faz com ele.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { EstadoTela } from '../comum/ipc';
import { documento, El, focar } from './dom-falso';
import { carregar } from './carregar';

const criar = carregar(['agentes', 'marcas', 'pecas-menu', 'pecas', 'em-janela'], 'EmJanela.criar', [
  'window',
  'document',
  'ResizeObserver',
])({}, documento, class {}) as (typeof EmJanela)['criar'];

function montar(estado?: Partial<EstadoTela>) {
  const pedidos: string[] = [];
  const saidas = new Map<string, (c: number) => void>();
  const sairam: string[] = [];
  const abas = new Map<string, Aba>([['a-1', { saiu: null } as Aba]]);
  const e = criar({
    ponte: {
      terminalJanela: (id, acao) => void pedidos.push(`${id} ${acao}`),
      aoSair: (id, f) => void saidas.set(id, f),
    },
    abas,
    paineis: { saiu: id => void sairam.push(id) },
    estado: () => estado as EstadoTela,
    sincronizar: () => void sairam.push('sincronizou'),
  });
  return { e, abas, pedidos, saidas, sairam };
}
const DA_GRADE: ItemMenu[] = [{ texto: 'Ampliar' }];
const inteiro = (janela: ItemMenu[]): ItemMenu[] => [{ texto: 'Buscar neste terminal' }, ...janela];
const nomes = (itens: ItemMenu[]) =>
  itens.map(i => (typeof i === 'object' && 'texto' in i ? i.texto : '—')).join(' | ');
const escolher = (itens: ItemMenu[], texto: string) =>
  itens.forEach(i => typeof i === 'object' && 'texto' in i && i.texto === texto && i.fazer!());

beforeEach(() => focar(null));

test('na grade, o menu ganha "Abrir em nova janela"; com o lado principal antigo, não', () => {
  const m = montar({ janelas: true });
  const itens = m.e.itens('a-1', DA_GRADE, inteiro);
  assert.equal(nomes(itens), 'Buscar neste terminal | Abrir em nova janela | Ampliar');
  escolher(itens, 'Abrir em nova janela');
  assert.deepEqual([m.pedidos, m.e.mostrar('a-1'), m.e.tem('a-1')], [['a-1 abrir'], false, false]);
  for (const antigo of [{}, undefined])
    assert.equal(nomes(montar(antigo).e.itens('a-1', DA_GRADE, inteiro)), 'Buscar neste terminal | Ampliar');
});

test('fora dela, o lugar mostra e traz; o menu só tem o que é do lugar', () => {
  const m = montar({ janelas: true });
  const el = new El('div');
  m.e.criar('a-1', el as unknown as HTMLElement);
  assert.match(el.textContent, /está em outra janela/);
  const [mostrar, trazer] = el.querySelectorAll('button');
  assert.deepEqual([mostrar.textContent, trazer.textContent], ['Mostrar a janela', 'Trazer de volta']);
  (mostrar.onclick as () => void)();
  (trazer.onclick as () => void)();
  const itens = m.e.itens('a-1', DA_GRADE, inteiro);
  assert.equal(nomes(itens), 'Mostrar a janela | Trazer de volta | — | Ampliar');
  escolher(itens, 'Trazer de volta');
  assert.equal(m.e.mostrar('a-1'), true);
  assert.deepEqual(m.pedidos, ['a-1 mostrar', 'a-1 trazer', 'a-1 trazer', 'a-1 mostrar']);
});

test('a tela trata o lugar como um terminal: teclado, aparência, descarte e a saída do processo', () => {
  const m = montar({ janelas: true });
  const el = new El('div');
  m.e.criar('a-1', el as unknown as HTMLElement);
  const aba = m.abas.get('a-1')!;
  aba.term.focus();
  assert.equal(documento.activeElement?.textContent, 'Mostrar a janela');
  assert.ok(
    aba.term.element!.contains(documento.activeElement as unknown as Node),
    'o F6 reconhece onde o teclado está',
  );
  aba.term.options.fontSize = 14;
  aba.ajustar();
  aba.term.dispose();
  assert.equal(aba.saiu, null, 'segue vivo para a lateral');
  m.saidas.get('a-1')!(3);
  assert.deepEqual([aba.saiu, m.sairam], [3, ['a-1', 'sincronizou']]);
});

test('o lugar de quem espera na fila só tem o que é da grade: nem janela própria, nem texto', () => {
  const m = montar({ janelas: true });
  m.abas.set('a-2', { saiu: 0, semTerminal: true } as Aba);
  assert.equal(nomes(m.e.itens('a-2', DA_GRADE, inteiro)), 'Ampliar');
  m.abas.set('a-3', { saiu: 0, semTerminal: true, pausado: true } as Aba); // o pausado segue como antes
  assert.equal(nomes(m.e.itens('a-3', DA_GRADE, inteiro)), 'Buscar neste terminal | Abrir em nova janela | Ampliar');
});
