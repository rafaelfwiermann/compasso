// As chaves do Jev, o modelo que escolhe a linha de "Quem faz cada tarefa" (nucleo/decisor_chave.go), entre a tela, o lado
// principal e o servidor. O pedido de gravar leva a chave: nenhuma recusa daqui repete o que veio, porque ela vai para o log.

export interface ServicoDecisor {
  /** O valor de decisor_servico; o servidor novo pode ter outro. */
  id: string;
  nome: string;
  tem_chave: boolean;
  /** Há uma chave gravada, e ela não abre neste computador ou neste usuário do Windows. */
  erro?: string;
}

export type PedidoDecisor =
  | { tipo: 'ler' }
  | { tipo: 'gravar'; servico: string; chave: string }
  | { tipo: 'apagar'; servico: string }
  | { tipo: 'testar'; servico: string };

export type RespostaDecisor = { pedido: PedidoDecisor['tipo']; servico: string } & (
  { ok: ServicoDecisor[] } | { teste: { ok: boolean; motivo: string } } | { erro: string }
);

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);

/** Mensagens renderer -> main; o resto do contrato está em ipc.ts. */
export interface ParaMainDecisor {
  /** Ler, gravar, apagar ou testar; a resposta vem em 'decisor'. O pedido de gravar leva a chave. */
  decisor: [pedido: PedidoDecisor];
}
export interface ParaRendererDecisor {
  decisor: [resposta: RespostaDecisor | null]; // null: servidor sem o Jev
}
export interface PonteDecisor {
  decisor?(...a: ParaMainDecisor['decisor']): void;
  aoDecisor?(f: (...a: ParaRendererDecisor['decisor']) => void): void;
}

/** O que a tela pede. O formato da chave quem julga é o servidor; aqui, só o tamanho que um pedido aceita. */
export function pedidoDecisor(v: unknown): PedidoDecisor {
  if (objeto(v)) {
    const { tipo, servico, chave } = v;
    if (tipo === 'ler') return { tipo };
    if (typeof servico === 'string' && /^[a-z]{1,40}$/.test(servico)) {
      if (tipo === 'apagar' || tipo === 'testar') return { tipo, servico };
      if (tipo === 'gravar' && typeof chave === 'string' && chave.length <= 4096) return { tipo, servico, chave };
    }
  }
  throw new Error('pedido do Jev invalido');
}

export const validadoresDecisor = {
  decisor: (a: unknown[]): ParaMainDecisor['decisor'] => [pedidoDecisor(a.length === 1 ? a[0] : null)],
};

export function servicosRecebidos(v: unknown): ServicoDecisor[] {
  const lista = objeto(v) ? v.servicos : undefined;
  if (!Array.isArray(lista)) throw new Error('não entendi a resposta do servidor: feche e abra o compasso');
  return lista.filter(objeto).map(s => ({
    id: String(s.id ?? ''),
    nome: String(s.nome ?? s.id ?? ''),
    tem_chave: s.tem_chave === true,
    ...(typeof s.erro === 'string' && s.erro && { erro: s.erro }),
  }));
}
