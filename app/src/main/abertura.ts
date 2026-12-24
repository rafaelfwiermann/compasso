// O que se sabe de cada processo de agente que o app abre: o comando que o servidor mandou, a espera pela aba e o que já
// aconteceu com ele. Só os tipos; quem abre é o servidor.ts.

/** O que abrir: env são só os acréscimos ("NOME=valor"). */
export interface Comando {
  exe: string;
  args: string[] | null;
  env: string[] | null;
  cwd: string;
}

export interface Agente {
  ws: string;
  agente: number;
  comando: Comando;
  missao: number;
  titulo: string;
  orquestrador: boolean;
  /** A aba já foi pedida; antes disso o pty antigo do mesmo id ainda está saindo. */
  pronta: boolean;
  /** Abre em 80x24 se a tela não pedir: com a janela sem desenho, o 'pty-abrir' dela não sai. */
  reserva?: NodeJS.Timeout;
}

/** A abertura mais nova de um id que chegou a pedir o processo. */
export interface Abertura {
  agente: Agente;
  exe: string;
  desde: number;
  nasceu?: boolean; // o processo abriu
  aceita?: boolean; // o servidor aceitou o olá: daí em diante, quem abre de novo é ele
  desistiu?: boolean; // passou do prazo do servidor
  fim?: boolean; // o processo saiu, ou vai sair por ordem do app: a saída não é falha
  firme?: NodeJS.Timeout;
}
