// A página "Skills e MCPs": a lista do que o Claude tem (GET /api/extras, nucleo/extras.go). Ligar e desligar é
// POST /api/extras com { ws, tipo, nome } e ligado ou, num MCP, todo_ajudante; a resposta é a lista de novo.

import type { ParaMainDecisor, ParaRendererDecisor, PonteDecisor } from './decisor';

export interface ItemExtra {
  tipo: 'skill' | 'agent' | 'plugin' | 'mcp';
  /** O que o pedido de ligar leva. O de plugin é nome@loja; o MCP de plugin é plugin:NOME:MCP. */
  nome: string;
  origem: 'pessoa' | 'projeto' | 'plugin' | 'claude' | 'compasso';
  /** O nome do item do plugin de onde veio; ausente ou '': de nenhum. */
  plugin?: string;
  descricao?: string;
  ligado: boolean;
  /** Por que a chave não muda; '': muda. */
  preso?: string;
  erro?: string;
  /** 0: o Claude não disse. */
  tokens?: number;
  /** O ajudante já abre sem ela, ligada ou não. */
  fora_do_ajudante?: boolean;
  /** Desligado no Claude da pessoa: ligar aqui vale só nas sessões do compasso. */
  desligado_no_claude?: boolean;
  /** Só nos MCPs: vai em todo ajudante, e por que essa chave não muda. */
  todo_ajudante?: boolean;
  todo_ajudante_preso?: string;
}

export interface Extras {
  itens: ItemExtra[];
  /** Por parte que falhou ou veio incompleta; 'skills' vale também para os agents. */
  erros: Partial<Record<'skills' | 'plugins' | 'mcps', string>>;
  lido_em: string; // ISO
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);
const texto = (v: unknown) => (typeof v === 'string' ? v : '');

export function extrasRecebidos(v: unknown): Extras {
  const r = objeto(v) ? v : {};
  if (!Array.isArray(r.itens)) throw new Error('não entendi a resposta do servidor: feche e abra o compasso');
  return {
    itens: r.itens.filter(objeto).map(i => ({
      tipo: texto(i.tipo) as ItemExtra['tipo'],
      nome: texto(i.nome),
      origem: texto(i.origem) as ItemExtra['origem'],
      plugin: texto(i.plugin),
      descricao: texto(i.descricao),
      ligado: i.ligado === true,
      preso: texto(i.preso),
      erro: texto(i.erro),
      tokens: Number(i.tokens) || 0,
      fora_do_ajudante: i.fora_do_ajudante === true,
      desligado_no_claude: i.desligado_no_claude === true,
      todo_ajudante: i.todo_ajudante === true,
      todo_ajudante_preso: texto(i.todo_ajudante_preso),
    })),
    erros: Object.fromEntries(Object.entries(objeto(r.erros) ? r.erros : {}).map(([parte, e]) => [parte, texto(e)])),
    lido_em: texto(r.lido_em),
  };
}

export type PedidoExtras =
  | { tipo: 'ler'; atualizar: boolean }
  | { tipo: 'mudar'; item: ItemExtra['tipo']; nome: string; campo: 'ligado' | 'todo_ajudante'; valor: boolean };
/** O pedido volta junto: é por ele que a tela sabe que chave a resposta resolve. */
export type RespostaExtras = { pedido: PedidoExtras } & ({ ok: Extras } | { erro: string });

/** Mensagens renderer -> main. Juntam as do Jev porque ipc.ts está no teto de linhas; o resto do contrato está lá. */
export interface ParaMainPaginas extends ParaMainDecisor {
  /** Ler a lista ou mudar uma chave dela; a resposta vem em 'extras'. */
  extras: [pedido: PedidoExtras];
}
export interface ParaRendererPaginas extends ParaRendererDecisor {
  extras: [resposta: RespostaExtras | null]; // null: servidor sem a lista
}
export interface PontePaginas extends PonteDecisor {
  extras?(...a: ParaMainPaginas['extras']): void;
  aoExtras?(f: (...a: ParaRendererPaginas['extras']) => void): void;
}

const TIPOS: unknown[] = ['skill', 'agent', 'plugin', 'mcp'];

/** O que a tela pede. Se a chave pode mudar, quem julga é o servidor; aqui, só a forma. */
export function pedidoExtras(v: unknown): PedidoExtras {
  if (objeto(v)) {
    const { tipo, item, nome, campo, valor, atualizar } = v;
    if (tipo === 'ler') return { tipo, atualizar: atualizar === true };
    if (
      tipo === 'mudar' &&
      TIPOS.includes(item) &&
      typeof nome === 'string' &&
      /^\P{Cc}{1,400}$/u.test(nome) &&
      (campo === 'ligado' || (campo === 'todo_ajudante' && item === 'mcp')) &&
      typeof valor === 'boolean'
    )
      return { tipo, item: item as ItemExtra['tipo'], nome, campo, valor };
  }
  throw new Error('pedido das skills e MCPs invalido');
}

export const validadoresExtras = {
  extras: (a: unknown[]): ParaMainPaginas['extras'] => [pedidoExtras(a.length === 1 ? a[0] : null)],
};
