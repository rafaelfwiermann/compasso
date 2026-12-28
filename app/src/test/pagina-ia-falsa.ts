// A bancada dos testes da página de uma IA: as Configurações montadas com um DOM e uma ponte de mentira. O que a tela manda passa
// pela validação de verdade.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import type { ModelosClaude, PedidoIaClaude, RespostaIaClaude } from '../comum/ia-claude';
import { validar, type Config, type IaTela } from '../comum/ipc';
import { usoTela, type UsoTela } from '../comum/uso';
import { documento, El } from './dom-falso';

const ler = (nome: string) => readFileSync(join(__dirname, `../renderer/${nome}.js`), 'utf8');
const SCRIPTS = [
  'agentes',
  'marcas',
  'pecas-menu',
  'pecas',
  'pedidos-numerados',
  'contas-regras',
  'uso',
  'config-ia-campos',
  'config-ia-comum',
  'config-ia-claude',
  'config-ia-codex',
  'config-ia-antigravity',
].concat([
  ...[
    'config-ia-modelos',
    'config-ia-cli',
    'config-ia-contas-projetos',
    'config-ia-contas',
    'config-ia',
    'config-ias',
    'abrir',
  ],
]);
type Item = Extract<ItemMenu, { texto: string }>;
const montar = runInThisContext(`(function (window, document, ponte, aoMenu, setTimeout, clearTimeout) {
  class HTMLInputElement {} class HTMLSelectElement {} class HTMLTextAreaElement {}
  ${SCRIPTS.map(ler).join('\n')}
  Pecas.menu = (ancora, itens) => aoMenu(itens);
  return { ConfigIas, ConfigIa, ModelosDaIa, IA_CLAUDE }; })`);

export const MODELOS: ModelosClaude = {
  lista: [
    { id: 'fable', nome: 'Fable', hoje: 'Fable 5.2', efforts: ['low', 'high'] },
    { id: 'opus', nome: 'Opus', effort: 'high' },
    { id: 'sonnet', nome: 'Sonnet', fora: true },
    { id: 'haiku', nome: 'Haiku' },
  ],
  padrao: '',
  lida_em: '',
  versao: '',
};
export const CONFIG: Config = {
  bypass_orquestrador: true,
  uso_ligado: true,
  uso_teto_5h_pct: 90,
  uso_teto_semana_pct: 85,
  claude_ligado: true,
  ias_ordem: ['claude', 'codex', 'antigravity'],
  claude_permissao: 'bypass',
  claude_verbose: false,
  claude_idioma: 'padrao',
  claude_compactar: 'automatico',
  claude_assinar: true,
  claude_barra_5h: true,
  claude_barra_semana: true,
  claude_barra_fable: false,
  claude_ultimo_padrao: false,
  claude_modelos: MODELOS,
};
export const IAS: IaTela[] = [
  { chave: 'claude', nome: 'Claude Code', instalada: true, versao: '2.1.357', caminho: 'C:\\claude.exe' },
  { chave: 'codex', nome: 'Codex', instalada: false, versao: '', caminho: '' },
];
export const ASSINATURA: RespostaIaClaude = {
  pedido: 'conta',
  ok: { situacao: 'assinatura', plano: 'max', pasta: 'C:\\x\\.claude' },
};
export const uso = (mais: object = {}): UsoTela =>
  usoTela({
    ligado: true,
    teto5h: 90,
    tetoSemana: 85,
    ias: [{ ia: 'claude', janelas: [{ nome: 'semana', usado: 80 }] }],
    ...mais,
  });

export function abrir({
  qual = 'claude',
  ias = IAS as IaTela[] | null,
  config = CONFIG as Config | null,
  mudarTabela = (() => {}) as (t: PaginaIa) => void,
} = {}) {
  const gravou: Partial<Config>[] = [];
  const pedidos: PedidoIaClaude[] = [];
  const idas: string[] = [];
  const terminais: string[] = [];
  const respostas: Partial<Record<PedidoIaClaude['tipo'], RespostaIaClaude | null>> = { conta: ASSINATURA };
  const gancho: { aoPedir?: (p: PedidoIaClaude) => void } = {};
  let menu: Item[] = [];
  let mandarIas: (l: IaTela[]) => void = () => {};
  const ouvemUso: ((u: UsoTela | null) => void)[] = []; // uma por página
  let lidas = 0;
  const pelaPonte: Record<string, ((...a: unknown[]) => void)[]> = { aoEstado: [], aoProjetos: [] };
  const m = montar(
    { localStorage: { getItem: () => null } },
    documento,
    {
      aoIas: (f: typeof mandarIas) => (mandarIas = f),
      aoUso: (f: (typeof ouvemUso)[number]) => ouvemUso.push(f),
      atualizarUso: () => lidas++,
      aoEstado: (f: () => void) => pelaPonte.aoEstado.push(f),
      aoProjetos: (f: () => void) => pelaPonte.aoProjetos.push(f),
    },
    (i: ItemMenu[]) => (menu = i.filter((x): x is Item => typeof x === 'object' && 'texto' in x)),
    () => 0,
    () => {},
  ) as {
    ConfigIas: typeof ConfigIas;
    ConfigIa: typeof ConfigIa;
    ModelosDaIa: typeof ModelosDaIa;
    IA_CLAUDE: typeof IA_CLAUDE;
  };
  mudarTabela(m.IA_CLAUDE);
  const pedir = async (p: PedidoIaClaude) => {
    pedidos.push(validar('ia-claude', [1, JSON.parse(JSON.stringify(p))])[1]);
    gancho.aoPedir?.(p);
    return respostas[p.tipo] ?? null;
  };
  const p = m.ConfigIas.criar(
    x => idas.push(x),
    () => qual || undefined,
    x => gravou.push(validar('config-mudar', [JSON.parse(JSON.stringify(x))])[0]),
    { pedir, levar: pedir, abrirTerminal: ia => terminais.push(ia) },
  );
  const raiz = p.pagina[0] as unknown as El;
  const visivel = (e: El): boolean => !e.hidden && (!e.pai || visivel(e.pai));
  const k = (chave: string) => raiz.todos().find(e => e.dataset.k === chave && visivel(e));
  p.pintar(config, '');
  if (ias) mandarIas(ias);
  p.desenhar();
  return {
    ...{ gancho, m, p, raiz, k, gravou, pedidos, idas, terminais, respostas },
    lidas: () => lidas,
    ias: (l: IaTela[]) => mandarIas(l),
    uso: (u: UsoTela | null) => ouvemUso.forEach(f => f(u)),
    estado: (e: object) => pelaPonte.aoEstado.forEach(f => f(e)),
    projetos: (l: object[]) => pelaPonte.aoProjetos.forEach(f => f(l)),
    apertar: async (chave: string) => {
      const e = k(chave);
      assert.ok(e && !e.disabled, `${chave} existe e está ligado`);
      (e.onclick as (ev: object) => void)({ currentTarget: e });
      await new Promise(ok => setImmediate(ok));
    },
    escolher: (chave: string, value: string | boolean) => {
      const e = k(chave)!;
      Object.assign(e, typeof value === 'string' ? { value } : { checked: value });
      (e.onchange as (ev: object) => void)({ target: e });
    },
    menu: (texto: string) => menu.find(i => i.texto === texto),
    menus: () => menu.map(i => i.texto),
    texto: () => {
      const de = (e: El): string => (e.hidden ? '' : e.childNodes.map(n => (n instanceof El ? de(n) : n)).join(' '));
      return de(raiz);
    },
  };
}
