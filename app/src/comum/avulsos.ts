// Os terminais avulsos e as IAs que os abrem: tipos do contrato do IPC (ipc.ts).
import type { ChaveIa } from './ias';

export type TipoAvulso = ChaveIa | 'terminal';
/** '' = padrão da CLI. missao: 'M1' ou '' (nenhuma). */
export interface PedidoAvulso {
  tipo: TipoAvulso;
  modelo: string;
  effort: string;
  missao: string;
}
/** Só do app: o servidor não os conhece. */
export interface AvulsoTela {
  id: string; // v1, v2...: o mesmo de 'aba-abrir' e 'pty-*'
  tipo: TipoAvulso;
  titulo: string;
  missao: string;
  vivo: boolean;
  modelo?: string; // '' = o padrão da CLI
  effort?: string;
  desde?: string; // ISO: quando o processo abriu
  pasta?: string; // onde ele roda, se não é a do projeto
  comando?: boolean; // roda um comando de uma IA (entrar, atualizar), e não o PowerShell
  conta?: string; // em que conta abriu ("claude-2-7f3a"), na IA com mais de uma; o lado principal antigo não manda
}
export interface IaTela {
  chave: ChaveIa;
  nome: string;
  instalada: boolean;
  versao: string; // '' se não respondeu no prazo
  caminho: string;
  desligada?: boolean; // o dono a desligou no compasso: nada novo abre com ela
  /** O lado principal atende a página dela. O antigo não manda, e responderia a um pedido de outra IA como se fosse do Claude. */
  pagina?: boolean;
  /** E sabe das contas a mais. O antigo não manda. */
  contas?: boolean;
}
