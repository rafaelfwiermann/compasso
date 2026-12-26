// A aba Código, ao lado da conversa: as mensagens entre a tela e o main/codigo.ts, e a conferência do que chega. A página
// escolhe uma pasta pelo número que o lado principal deu a ela; caminho de pasta ela não manda.

export type TipoMudanca = 'novo' | 'mudado' | 'apagado' | 'renomeado' | 'conflito';

export interface ArquivoMudado {
  nome: string; // a partir da raiz do repositório, com "/"; termina em "/" quando é outro repositório
  tipo: TipoMudanca;
  de?: string; // renomeado: o nome de antes
  entrou?: number; // linhas; ausente: não se sabe (binário, grande demais)
  saiu?: number;
  binario?: boolean;
  segredo?: boolean; // cara de senha ou chave: as mudanças só com um clique
  fora?: boolean; // o git ainda não o acompanha
}

export interface PastaCodigo {
  id: number; // 0: a pasta do projeto
  nome: string;
  caminho: string; // só para mostrar
}

export interface PedidoCodigo {
  missao: string;
  pasta: number;
  /** Um arquivo da última lista daquela pasta: pede as mudanças dele. */
  arquivo?: string;
  /** O dono pediu para ver as de um arquivo com cara de segredo. */
  mostrar?: boolean;
}

export type RespostaCodigo =
  | {
      tipo: 'lista';
      pastas: PastaCodigo[];
      pasta: number;
      raiz: string;
      arquivos: ArquivoMudado[];
      cortada?: boolean;
      /** Junção, rebase ou parecido pela metade: o nome dele. */
      juncao?: string;
    }
  | {
      tipo: 'mudancas';
      linhas: string[]; // as do git: "@@", " ", "+", "-"
      binario?: boolean;
      segredo?: boolean; // não vieram: falta o clique
      cortada?: boolean;
      nota?: string;
    }
  | { tipo: 'sem'; pastas: PastaCodigo[]; pasta: number; motivo: string }
  /** A janela não está à vista: nada rodou. */
  | { tipo: 'parado' };

/** Tela -> main. */
export interface ParaMainCodigo {
  codigo: [n: number, pedido: PedidoCodigo];
}
/** Main -> tela. */
export interface ParaRendererCodigo {
  'codigo-resposta': [n: number, resposta: RespostaCodigo];
}
/** Opcional como todo método novo da Ponte: a tela pode recarregar com o preload antigo. */
export interface PonteCodigo {
  codigo?(...a: ParaMainCodigo['codigo']): void;
  aoCodigo?(f: (...a: ParaRendererCodigo['codigo-resposta']) => void): void;
}

export const validadoresCodigo: { [C in keyof ParaMainCodigo]: (a: unknown[]) => ParaMainCodigo[C] } = {
  codigo: a => {
    const [n, p] = a;
    const { missao, pasta, arquivo, mostrar, ...resto } = (p ?? {}) as Partial<PedidoCodigo>;
    const inteiro = (v: unknown, min: number) => Number.isSafeInteger(v) && (v as number) >= min;
    if (
      a.length !== 2 ||
      !inteiro(n, 1) ||
      typeof missao !== 'string' ||
      !/^M\d{1,9}$/.test(missao) ||
      !inteiro(pasta, 0) ||
      (arquivo !== undefined && (typeof arquivo !== 'string' || !arquivo || arquivo.length > 4000)) ||
      (mostrar !== undefined && typeof mostrar !== 'boolean') ||
      Object.keys(resto).length
    )
      throw new Error('pedido de codigo invalido');
    return [n as number, { missao, pasta: pasta!, arquivo, mostrar }];
  },
};
