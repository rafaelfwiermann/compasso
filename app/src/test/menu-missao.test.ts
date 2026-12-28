// O menu "⋯" da missão (menu-missao.ts): os itens, o F5 e o que cada um pede. Renomear e arquivar, na própria linha da
// lateral, estão em lateral-lugar.test.ts; o bloco de Informações, em lado.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Config, MissaoTela } from '../comum/ipc';
import { carregar } from './carregar';

const abrirTela = carregar(
  ['agentes', 'marcas', 'copiar', 'pecas-menu', 'pecas', 'lateral', 'missoes-lista', 'menu-missao'],
  'MenuMissao',
  ['document', 'Lado', 'window', 'navigator'],
) as (documento: object, lado: object, janela: object, navegador: object) => typeof MenuMissao;

const missao = (codigo: string) => ({ codigo, nome: `Missão ${codigo}` }) as MissaoTela;

function montar(antigo = false, area: object = {}) {
  const passos: string[] = [];
  let janelaAberta = false;
  let f5: (() => void) | undefined;
  let aoConfig: (c: Config | null) => void = () => {};
  const guardado = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => guardado.get(k) ?? null,
    setItem: (k: string, v: string) => void guardado.set(k, v),
  };
  const anotar =
    (nome: string) =>
    (...a: unknown[]) =>
      void passos.push([nome, ...a].join(' '));
  const menu = abrirTela(
    { querySelector: () => (janelaAberta ? {} : null) },
    { REABRIR: 'reabra' },
    { localStorage },
    { clipboard: area },
  ).criar(
    {
      aoConfig: f => (aoConfig = f),
      aoErro: () => {},
      renomearMissao: () => {},
      ...(!antigo && { arquivarMissao: anotar('arquivar') }),
      ...(!antigo && { reorganizarTela: anotar('reorganizar'), aoF5: f => (f5 = f) }),
    },
    {
      vivo: () => true,
      informacoes: anotar('informacoes'),
      lugar: {} as AcoesMenu['lugar'],
      ver: anotar('ver'),
      aVista: () => '',
      mapa: anotar('mapa'),
      abrirTerminal: m => [{ texto: 'Claude', fazer: () => anotar('terminal')(m) }],
      redesenhar: anotar('redesenhar'),
      guardarTime: anotar('time'),
      avisar: (m, _ms, tom) => void passos.push(`${tom}: ${m.slice(0, 16)}`),
    },
  );
  const itens = (m = missao('M2')) => menu.itens(m) as Extract<ItemMenu, { texto: string }>[];
  return {
    passos,
    itens,
    estado: (e: object) => menu.estado({ projeto: 'p', caminho: 'C:\\p', missoes: [], ...e }),
    fazer: (texto: string) => itens().find(i => i.texto === texto)!.fazer!(),
    config: (c: Partial<Config> | null) => aoConfig(c as Config | null),
    f5: (comJanela = false) => {
      janelaAberta = comJanela;
      f5!();
    },
  };
}

test('os itens valem para a missão do menu, não para a que está à vista', () => {
  const m = montar();
  const nomes = () => m.itens().map(i => i.texto);
  const antes = ['Informações', 'Ver no Mapa', 'Abrir terminal nesta missão', 'Renomear', 'Copiar código'];
  assert.deepEqual(nomes(), [...antes, 'Fixar no topo', 'Reorganizar a tela']);
  m.estado({ arquiva: true });
  assert.deepEqual(nomes(), [...antes, 'Fixar no topo', 'Arquivar', 'Reorganizar a tela']);
  m.fazer('Informações');
  m.fazer('Ver no Mapa');
  // um submenu, e não uma janela: o que abre vem de quem sabe as IAs (abrir.ts)
  const dentro = m.itens().find(i => i.texto === 'Abrir terminal nesta missão')!.filhos as () => ItemMenu[];
  (dentro()[0] as Extract<ItemMenu, { texto: string }>).fazer!();
  assert.deepEqual(m.passos, ['informacoes M2', 'mapa M2', 'terminal M2']);
  assert.equal(m.itens()[4].nota, 'M2');
});

test('o item diz F5, menos com ele desligado; sem configuração (servidor antigo) vale ligado', () => {
  const m = montar();
  const nota = () => m.itens().at(-1)!.nota;
  assert.equal(nota(), 'F5');
  m.config({ f5_reorganiza: false });
  assert.equal(nota(), undefined);
  m.config(null);
  assert.equal(nota(), 'F5');
});

test('F5 pede a recarga; com uma janela aberta avisa e não recarrega, para não perder o digitado', () => {
  const m = montar();
  m.f5(true);
  m.f5();
  assert.deepEqual(m.passos, ['erro: Não reorganizei,', 'reorganizar']);
  const antigo = montar(true);
  antigo.fazer('Reorganizar a tela');
  assert.deepEqual(antigo.passos, ['erro: reabra']);
});

test('fixar vira soltar e redesenha; servidor ou lado principal antigo não mostram arquivar', () => {
  const m = montar();
  m.estado({});
  m.fazer('Fixar no topo');
  assert.ok(m.itens().some(i => i.texto === 'Soltar'));
  m.fazer('Soltar');
  assert.ok(m.itens().some(i => i.texto === 'Fixar no topo'));
  assert.deepEqual(m.passos, ['redesenhar', 'redesenhar']);
  assert.ok(!m.itens().some(i => i.texto === 'Arquivar'));
  const antigo = montar(true);
  antigo.estado({ arquiva: true });
  assert.ok(!antigo.itens().some(i => i.texto === 'Arquivar'));
});

test('copiar o código só diz "copiado" relendo a área: o Windows pode recusar calado', async () => {
  let fica = '';
  const recado = async (area: object) => {
    const m = montar(false, area);
    m.fazer('Copiar código');
    await new Promise(setImmediate);
    return m.passos;
  };
  const writeText = async (t: string) => void (fica = t);
  assert.deepEqual(await recado({ writeText, readText: async () => fica }), ['undefined: M2 copiado']);
  assert.deepEqual(await recado({ writeText: async () => {}, readText: async () => '' }), ['erro: Não consegui cop']);
});

test('guardar como time: só com entrega pronta, que o servidor antigo não diz; arquivada também', () => {
  const m = montar();
  const tem = (x: MissaoTela) => m.itens(x).some(i => i.texto === 'Guardar como time');
  assert.equal(tem(missao('M2')), false);
  const pronta = { ...missao('M3'), guardavel: true, arquivada: true } as MissaoTela;
  assert.equal(tem(pronta), true);
  (m.itens(pronta).find(i => i.texto === 'Guardar como time')!.fazer as () => void)();
  assert.deepEqual(m.passos, ['time M3']);
});
