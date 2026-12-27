// As mensagens automáticas (nucleo/mensagens.go): o que o compasso escreve sozinho às IAs, entre a tela, o lado principal e o
// servidor. O texto do dono não passa por aqui: é opção da config (comum/config.ts), lida e gravada como as outras.

/** Um trecho do texto. Com nome, é a parte que muda, e t é um exemplo dela. */
export interface PedacoMensagem {
  t: string;
  nome?: string;
}
export interface TextoMensagem {
  /** Quando usa este texto, se há mais de um. */
  caso?: string;
  pedacos: PedacoMensagem[];
}
export interface MensagemAuto {
  id: string;
  /** 'orquestrador' ou 'ajudante'; o servidor novo pode ter outro. */
  para: string;
  nome: string;
  quando: string;
  /** 'abre', 'acorda', 'junto' ou 'nada'; idem. */
  uso: string;
  /** A opção da config com o texto do dono; sem ela, a mensagem é fixa. */
  campo?: string;
  /** O que o texto do dono custa, quando a mensagem vai em toda abertura. */
  custo?: string;
  /** Por que não aceita texto. */
  fixa?: string;
  textos: TextoMensagem[];
  /** Como as configurações estão, ela não sai. */
  desligada?: boolean;
}
export interface Mensagens {
  itens: MensagemAuto[];
  max_texto: number;
}
export type RespostaMensagens = Mensagens | { erro: string };

/** Mensagens renderer -> main; o resto do contrato está em ipc.ts. */
export interface ParaMainMensagens {
  /** A resposta vem em 'mensagens'. */
  'mensagens-ler': [];
}
export interface ParaRendererMensagens {
  mensagens: [resposta: RespostaMensagens | null]; // null: servidor sem a rota
}
export interface PonteMensagens {
  lerMensagens?(): void;
  aoMensagens?(f: (...a: ParaRendererMensagens['mensagens']) => void): void;
}

export const validadoresMensagens = {
  'mensagens-ler': (a: unknown[]): ParaMainMensagens['mensagens-ler'] => {
    if (a.length) throw new Error('mensagens-ler: não leva argumentos');
    return [];
  },
};

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);
const objetos = (v: unknown) => (Array.isArray(v) ? v.filter(objeto) : []);
const texto = (v: unknown) => (typeof v === 'string' ? v : '');

/** A resposta do servidor, só com o que a tela sabe desenhar. */
export function mensagensRecebidas(v: unknown): Mensagens {
  if (!objeto(v) || !Array.isArray(v.itens) || !Number.isInteger(v.max_texto))
    throw new Error('Não entendi a resposta do servidor. Feche e abra o compasso.');
  return {
    max_texto: v.max_texto as number,
    itens: objetos(v.itens).map(m => ({
      id: texto(m.id),
      para: texto(m.para),
      nome: texto(m.nome),
      quando: texto(m.quando),
      uso: texto(m.uso),
      campo: texto(m.campo),
      custo: texto(m.custo),
      fixa: texto(m.fixa),
      desligada: m.desligada === true,
      textos: objetos(m.textos).map(t => ({
        caso: texto(t.caso),
        pedacos: objetos(t.pedacos).map(p => ({ t: texto(p.t), nome: texto(p.nome) })),
      })),
    })),
  };
}
