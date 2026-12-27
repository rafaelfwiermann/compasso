// O navegador do dono: o que a tela pede e o que o lado principal mostra dele. A página do site é outra view, que só o lado
// principal toca; a tela diz onde ela fica. Nada daqui chega ao site.

/** Onde a página do site fica, em pixels da janela. */
export interface LugarNavegador {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PedidoNavegador =
  | { acao: 'ler' }
  /** null: escondida (painel fechado, ou algo do compasso na frente). */
  | { acao: 'lugar'; lugar: LugarNavegador | null }
  | { acao: 'ir'; texto: string }
  | {
      acao:
        | 'voltar'
        | 'avancar'
        | 'recarregar'
        | 'parar'
        /** Leva o teclado à página do site. */
        | 'entrar'
        /** Abre o endereço no navegador do Windows. */
        | 'externo'
        /** Apaga cookies e dados do site; quem confirma é a tela. */
        | 'limpar'
        /** O painel fechou: os processos das abas acabam, os endereços ficam. */
        | 'fechar'
        | 'aba-nova';
    }
  | { acao: 'zoom'; passo: -1 | 0 | 1 }
  /** O botão apertado na pergunta à vista. */
  | { acao: 'responder'; id: number; sim: boolean }
  | { acao: 'aba-ir' | 'aba-fechar'; id: number };

export interface AbaNavegador {
  id: number;
  titulo: string;
  /** '': aba nova, sem endereço. */
  url: string;
  carregando: boolean;
}

/** O que o site quer saber do dono, no lugar da janela do Windows, que travaria o app inteiro. */
export interface PerguntaNavegador {
  id: number;
  texto: string;
  sim: string;
  /** Sem ele, só há um botão. */
  nao?: string;
}

export interface EstadoNavegador {
  abas: AbaNavegador[];
  /** 0: nenhuma. O resto é desta aba. */
  ativa: number;
  voltar: boolean;
  avancar: boolean;
  /** Em %. */
  zoom: number;
  /** Por que a página não abriu; '' se abriu. */
  erro: string;
  falha: '' | 'caiu' | 'travou' | 'parou';
  /** O que foi negado ou bloqueado, e o que o dono precisa saber do endereço. */
  avisos: string[];
  /** Um por download, o mais novo por último. */
  baixando: string[];
  /** Da aba à vista, que espera a resposta. */
  pergunta?: PerguntaNavegador;
  /** Só nesta mensagem: o que foi digitado não serve. */
  recusa?: string;
  /** Só nesta mensagem: o teclado saiu da página do site. */
  sair?: 'endereco' | 'missao';
}

export interface ParaMainNavegador {
  navegador: [pedido: PedidoNavegador];
}
export interface ParaRendererNavegador {
  'navegador-estado': [estado: EstadoNavegador];
}
export interface PonteNavegador {
  // opcionais: a tela pode recarregar com o preload antigo
  navegador?(...a: ParaMainNavegador['navegador']): void;
  aoNavegador?(f: (...a: ParaRendererNavegador['navegador-estado']) => void): void;
}

export const MAX_ENDERECO = 8192;

const SEM_CAMPOS = [
  'ler',
  'voltar',
  'avancar',
  'recarregar',
  'parar',
  'entrar',
  'externo',
  'limpar',
  'fechar',
  'aba-nova',
];

function inteiro(v: unknown, min: number, max: number): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max)
    throw new Error(`navegador: número inválido (${String(v)})`);
  return v as number;
}

export function pedidoNavegador(v: unknown): PedidoNavegador {
  if (typeof v !== 'object' || !v || Array.isArray(v)) throw new Error('navegador: esperava um pedido');
  const p = v as Record<string, unknown>;
  const acao = String(p.acao);
  if (SEM_CAMPOS.includes(acao)) return { acao } as PedidoNavegador;
  if (acao === 'ir') {
    if (typeof p.texto !== 'string' || p.texto.length > MAX_ENDERECO)
      throw new Error('navegador: endereço inválido (texto de até 8192 letras)');
    return { acao, texto: p.texto };
  }
  if (acao === 'zoom') return { acao, passo: inteiro(p.passo, -1, 1) as -1 | 0 | 1 };
  if (acao === 'aba-ir' || acao === 'aba-fechar') return { acao, id: inteiro(p.id, 1, Number.MAX_SAFE_INTEGER) };
  if (acao === 'responder') {
    if (typeof p.sim !== 'boolean') throw new Error('navegador: resposta inválida (esperava sim ou não)');
    return { acao, id: inteiro(p.id, 1, Number.MAX_SAFE_INTEGER), sim: p.sim };
  }
  if (acao === 'lugar') {
    if (p.lugar === null) return { acao, lugar: null };
    const l = (p.lugar ?? {}) as Record<string, unknown>;
    const lado = (n: unknown) => inteiro(n, 0, 100000);
    return { acao, lugar: { x: lado(l.x), y: lado(l.y), width: lado(l.width), height: lado(l.height) } };
  }
  throw new Error(`navegador: pedido desconhecido (${acao})`);
}

export const validadoresNavegador: { [C in keyof ParaMainNavegador]: (a: unknown[]) => ParaMainNavegador[C] } = {
  navegador: a => {
    if (a.length !== 1) throw new Error(`navegador: esperava 1 argumento, veio ${a.length}`);
    return [pedidoNavegador(a[0])];
  },
};
