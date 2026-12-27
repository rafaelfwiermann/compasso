// Pausar e continuar um agente pela tela: o que ela pede ao lado principal (main/pausa.ts) e o que ele responde.

export const ACOES_PAUSA = ['ver', 'pausar', 'continuar'] as const;
export type AcaoPausa = (typeof ACOES_PAUSA)[number];

export interface RespostaPausa {
  /** ver: se dá para pausar, ao abrir o menu. */
  acao: AcaoPausa;
  /** Por que não dá, ou não deu, já em frase para o dono; '': deu. */
  motivo: string;
  /** Só no 'ver': o código do servidor (trabalhando, outra-ia...) ou 'texto'; '' se não há. */
  codigo: string;
  /** Bytes de memória física dele e do que abriu; 0: não se sabe. */
  memoria: number;
}

export interface ParaMainPausa {
  /** O id é o do painel; a resposta vem em 'pausa'. */
  'agente-pausa': [id: string, acao: AcaoPausa];
}
export interface ParaRendererPausa {
  pausa: [id: string, resposta: RespostaPausa];
}
export interface PontePausa {
  // opcionais: a tela pode recarregar com o preload antigo
  pausa?(...a: ParaMainPausa['agente-pausa']): void;
  aoPausa?(f: (...a: ParaRendererPausa['pausa']) => void): void;
}

export function acaoPausa(v: unknown): AcaoPausa {
  if (!(ACOES_PAUSA as readonly unknown[]).includes(v)) throw new Error(`acao de pausa invalida: ${String(v)}`);
  return v as AcaoPausa;
}
