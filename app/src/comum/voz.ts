// A voz (nucleo/voz.go), entre a tela, o lado principal e o servidor: a chave do Groq e a página do ditado do Claude Code. O
// pedido de gravar leva a chave: nenhuma recusa daqui repete o que veio, porque ela vai para o log.

export interface ChaveVoz {
  tem_chave: boolean;
  /** Há uma chave gravada, e ela não abre neste computador ou neste usuário do Windows. */
  erro?: string;
}

/** ajuda: abre no navegador a página do ditado do Claude Code; o endereço é do lado principal, e não da tela. */
export type PedidoVoz =
  { tipo: 'ler' } | { tipo: 'gravar'; chave: string } | { tipo: 'apagar' } | { tipo: 'testar' } | { tipo: 'ajuda' };

export type RespostaVoz = { pedido: Exclude<PedidoVoz['tipo'], 'ajuda'> } & (
  { ok: ChaveVoz } | { teste: { ok: boolean; motivo: string } } | { erro: string }
);

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);

/** Mensagens renderer -> main; o resto do contrato está em ipc.ts. */
export interface ParaMainVoz {
  /** A resposta vem em 'voz'; 'ajuda' não responde. O pedido de gravar leva a chave. */
  voz: [pedido: PedidoVoz];
}
export interface ParaRendererVoz {
  voz: [resposta: RespostaVoz | null]; // null: servidor sem a voz
}
export interface PonteVoz {
  voz?(...a: ParaMainVoz['voz']): void;
  aoVoz?(f: (...a: ParaRendererVoz['voz']) => void): void;
}

/** O que a tela pede. O formato da chave quem julga é o servidor; aqui, só o tamanho que um pedido aceita. */
export function pedidoVoz(v: unknown): PedidoVoz {
  if (objeto(v)) {
    const { tipo, chave } = v;
    if (tipo === 'ler' || tipo === 'apagar' || tipo === 'testar' || tipo === 'ajuda') return { tipo };
    if (tipo === 'gravar' && typeof chave === 'string' && chave.length <= 4096) return { tipo, chave };
  }
  throw new Error('pedido da voz invalido');
}

export const validadoresVoz = {
  voz: (a: unknown[]): ParaMainVoz['voz'] => [pedidoVoz(a.length === 1 ? a[0] : null)],
};

export function chaveRecebida(v: unknown): ChaveVoz {
  if (!objeto(v)) throw new Error('não entendi a resposta do servidor: feche e abra o compasso');
  return { tem_chave: v.tem_chave === true, ...(typeof v.erro === 'string' && v.erro && { erro: v.erro }) };
}
