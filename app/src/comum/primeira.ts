// A tela "Vamos começar": o que ela mostra e o que os botões dela pedem. Parte do contrato do IPC (ipc.ts).

export const ACOES_PRIMEIRA = [
  'procurar', // o Claude Code, de novo
  'instalar',
  'atualizar',
  'pagina', // a página oficial, no navegador
  'entrar',
  'conferir', // a conta, de novo
  'cancelar', // o que está rodando no terminal
  'escolher',
  'sugerida',
  'abrir',
  'pular', // abrir sem a conta conferida
] as const;
/** Os botões da tela "Vamos começar". O caminho da pasta nunca vem da tela. */
export type AcaoPrimeira = (typeof ACOES_PRIMEIRA)[number];

/** Por que a pasta pede cuidado: não impede, avisa. */
export type CuidadoPasta = 'onedrive' | 'raiz' | 'usuario' | 'windows';
/** A tela "Vamos começar" (main/primeira.ts): o que falta para abrir o primeiro projeto. */
export interface EstadoPrimeira {
  /** false: já há projeto, e só o Claude Code ou a conta trouxeram a pessoa de volta. */
  novo: boolean;
  /** Quem abre é a Home: só o Claude Code e a conta contam. O lado principal antigo não manda. */
  semPasta?: boolean;
  /** A versão do Claude Code a partir da qual o compasso funciona. */
  minimo: string;
  claude: {
    /** variavel: COMPASSO_APP_CLAUDE aponta para o nada; mudo: está lá e não diz a versão. */
    situacao:
      'procurando' | 'falta' | 'variavel' | 'mudo' | 'antiga' | 'instalando' | 'atualizando' | 'falhou' | 'pronto';
    versao: string; // '' se não se sabe
    /** denovo: a pessoa mandou procurar e nada mudou; rede: o site não respondeu; saida: o motivo está no terminal. */
    motivo: '' | 'denovo' | 'rede' | 'saida';
  };
  /** espera: só se confere com o Claude Code pronto; duvida: ele não respondeu. */
  conta: 'espera' | 'conferindo' | 'fora' | 'entrando' | 'falhou' | 'duvida' | 'pronto';
  pasta: { caminho: string; cuidados: CuidadoPasta[]; erro: string };
  sugerida: { caminho: string; existe: boolean };
  /** A pasta do último projeto, se ela não existe mais. */
  sumida: string;
  /** De quem é o terminal à vista. */
  terminal: '' | 'claude' | 'conta';
  abrir: 'falta' | 'pronto' | 'abrindo';
  /** Por que a pasta escolhida não abriu. */
  erro: string;
}
