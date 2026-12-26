// A voz (nucleo/voz.go), entre a tela, o lado principal e o servidor: a chave do Groq, a página do ditado do Claude Code e a
// fala que vira texto. O pedido de gravar leva a chave, e o da fala, o áudio: nenhuma recusa daqui repete o que veio, porque
// ela vai para o log.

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

/** O que o dono falou, em webm/opus. Só na memória. */
export interface Fala {
  audio: Uint8Array;
  ms: number;
}
/** Sem caso, é o texto falado. caso: os do servidor (nucleo/voz.go), ou 'servidor', quando é ele que não respondeu. */
export type RespostaFala = { texto: string } | { caso: string; motivo: string; espera_s?: number };

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);

/** Mensagens renderer -> main; o resto do contrato está em ipc.ts. */
export interface ParaMainVoz {
  /** A resposta vem em 'voz'; 'ajuda' não responde. O pedido de gravar leva a chave. */
  voz: [pedido: PedidoVoz];
  /** Transcrever. A resposta vem em 'voz-fala' com o mesmo n; null: o dono desistiu, e nada volta. */
  'voz-fala': [n: number, fala: Fala | null];
  /** Da janela própria de um terminal: Configurações, Ditado, na página do projeto. */
  'voz-ajustes': [];
}
export interface ParaRendererVoz {
  voz: [resposta: RespostaVoz | null]; // null: servidor sem a voz
  'voz-fala': [n: number, resposta: RespostaFala];
  'voz-ajustes': [];
}
export interface PonteVoz {
  voz?(...a: ParaMainVoz['voz']): void;
  aoVoz?(f: (...a: ParaRendererVoz['voz']) => void): void;
  falar?(...a: ParaMainVoz['voz-fala']): void;
  aoFalar?(f: (...a: ParaRendererVoz['voz-fala']) => void): void;
  abrirAjustesVoz?(): void;
  aoAjustesVoz?(f: () => void): void;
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

const MAX_AUDIO = 2 << 20; // o teto do servidor (nucleo/voz.go)
export function falaRecebida(a: unknown[]): ParaMainVoz['voz-fala'] {
  const [n, fala] = a;
  if (a.length === 2 && Number.isSafeInteger(n)) {
    if (fala === null) return [n as number, null];
    if (objeto(fala) && fala.audio instanceof Uint8Array && fala.audio.length <= MAX_AUDIO)
      if (Number.isSafeInteger(fala.ms) && (fala.ms as number) > 0)
        return [n as number, { audio: fala.audio, ms: fala.ms as number }];
  }
  throw new Error('fala invalida');
}

export const validadoresVoz = {
  voz: (a: unknown[]): ParaMainVoz['voz'] => [pedidoVoz(a.length === 1 ? a[0] : null)],
  'voz-fala': falaRecebida,
  'voz-ajustes': (): ParaMainVoz['voz-ajustes'] => [],
};

/** A resposta do servidor. O texto vai para um terminal, onde quebra de linha envia: ele já vem limpo, e aqui se garante. */
export function textoFalado(v: unknown): RespostaFala {
  const r = objeto(v) ? v : {};
  if (typeof r.texto === 'string' && !r.caso) {
    const texto = r.texto.replace(/[\s\p{Cc}]+/gu, ' ').trim();
    return texto ? { texto } : { caso: 'nada', motivo: 'Não ouvi nada.' };
  }
  if (typeof r.caso !== 'string' || !r.caso)
    return { caso: 'resposta', motivo: 'Não entendi a resposta do servidor. Tente de novo.' };
  const espera = Number.isSafeInteger(r.espera_s) && (r.espera_s as number) > 0 && { espera_s: r.espera_s as number };
  return { caso: r.caso, motivo: String(r.motivo ?? '') || 'Não consegui transcrever.', ...espera };
}

export function chaveRecebida(v: unknown): ChaveVoz {
  if (!objeto(v)) throw new Error('não entendi a resposta do servidor: feche e abra o compasso');
  return { tem_chave: v.tem_chave === true, ...(typeof v.erro === 'string' && v.erro && { erro: v.erro }) };
}
