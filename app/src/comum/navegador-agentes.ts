// As abas dos agentes no painel do navegador: o que a tela pede e o que o lado principal mostra delas. O dono assiste ou
// assume uma; o que o agente faz vem do servidor (main/navegador-pedidos.ts), e nunca daqui.
import type { PerguntaNavegador } from './navegador';

export type PedidoNavegadorAgentes =
  | { acao: 'ler' }
  /** "Parar agentes": corta o que está em andamento e recusa o que vier, em todos os projetos, até "Liberar". */
  | { acao: 'parar' | 'liberar' }
  /** Põe a aba do agente no lugar da página do dono. */
  | { acao: 'ver'; agente: number }
  /** assumir: o mouse e o teclado do dono passam a chegar à página, e o agente espera. entrar: o teclado vai a ela (F6). */
  | { acao: 'assumir' | 'devolver' | 'entrar'; agente: number }
  /** A pergunta da página de uma aba assumida. */
  | { acao: 'responder'; agente: number; id: number; sim: boolean };

export interface AbaDeAgente {
  agente: number;
  /** A3 */
  codigo: string;
  missao: number;
  titulo: string;
  url: string;
  /** O que ele está fazendo agora, no gerúndio; '': nada. Nunca traz o que foi digitado. */
  fazendo: string;
  /** Está com o dono. Sem o campo (lado principal antigo), a tela não oferece "Assumir". */
  assumida?: boolean;
  /** Só na assumida: o que a página pergunta e o que foi negado nela. */
  pergunta?: PerguntaNavegador;
  avisos?: string[];
  /** O que o Chromium diz da conexão: cifrada e com certificado válido, com defeito, comum (http), ou a página nem abriu. */
  conexao?: 'segura' | 'insegura' | 'comum' | 'falhou';
}

export interface EstadoNavegadorAgentes {
  abas: AbaDeAgente[];
  /** O agente cuja aba está à vista; 0: a página do dono. */
  vendo: number;
  parados: boolean;
  /** Aonde o teclado da tela vai, uma vez: o dono entrou na página assumida (entrou) ou saiu dela. */
  sair?: 'entrou' | 'painel' | 'missao';
}

export interface ParaMainNavegadorAgentes {
  'navegador-agentes': [pedido: PedidoNavegadorAgentes];
}
export interface ParaRendererNavegadorAgentes {
  'navegador-agentes-estado': [estado: EstadoNavegadorAgentes];
}
export interface PonteNavegadorAgentes {
  // opcionais: a tela pode recarregar com o preload antigo
  navegadorAgentes?(...a: ParaMainNavegadorAgentes['navegador-agentes']): void;
  aoNavegadorAgentes?(f: (...a: ParaRendererNavegadorAgentes['navegador-agentes-estado']) => void): void;
}

export function pedidoNavegadorAgentes(v: unknown): PedidoNavegadorAgentes {
  const { acao, agente, id, sim } = (typeof v === 'object' && v ? v : {}) as Record<string, unknown>;
  if (acao === 'ler' || acao === 'parar' || acao === 'liberar') return { acao };
  if (Number.isSafeInteger(agente) && (agente as number) > 0) {
    const a = agente as number;
    if (acao === 'ver' || acao === 'assumir' || acao === 'devolver' || acao === 'entrar') return { acao, agente: a };
    if (acao === 'responder' && Number.isSafeInteger(id) && typeof sim === 'boolean')
      return { acao, agente: a, id: id as number, sim };
  }
  throw new Error('navegador-agentes: pedido inválido');
}

export const validadoresNavegadorAgentes: {
  [C in keyof ParaMainNavegadorAgentes]: (a: unknown[]) => ParaMainNavegadorAgentes[C];
} = {
  'navegador-agentes': a => {
    if (a.length !== 1) throw new Error(`navegador-agentes: esperava 1 argumento, veio ${a.length}`);
    return [pedidoNavegadorAgentes(a[0])];
  },
};
