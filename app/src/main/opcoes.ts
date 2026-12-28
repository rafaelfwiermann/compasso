// O que o Servidor (servidor.ts) recebe de quem o cria: onde o nucleo escuta, os terminais e o que avisar à tela.
import type { Config, EstadoTela } from '../comum/ipc';
import type { Falhas } from './falhas';
import type { Destino } from './pedido';
import type { Ptys } from './ptys';

export interface Opcoes extends Destino {
  /** O projeto deste conjunto: os eventos dos outros não são dele. '': nenhum, a Home. Sem ele (servidor antigo), todos. */
  ws?: string;
  /** Sobe o servidor se ninguém escuta na porta ("nucleo subir"). */
  subir(): Promise<void>;
  ptys: Ptys;
  /** Pede a aba; quem mede o tamanho dela chama abrirPty. Sem resposta em reservaMs, o Servidor abre em 80x24. */
  aba(id: string, titulo: string, missao: number): void;
  aviso(id: string, texto: string): void;
  /** Só quando o estado muda. */
  estado(e: EstadoTela): void;
  /** O que não abriu. */
  falhas: Falhas;
  /** Um pedido da tela que o servidor recusou ou que falhou, fora o que é de abrir (falhas). */
  /** doLog: o que vai ao app.log no lugar dela, quando ela leva o nome de uma conta (noLog, em pedido.ts). */
  erro(mensagem: string, doLog?: string): void;
  /** Resposta a lerConfig e mudarConfig; null: o servidor não tem configurações. */
  config?(c: Config | null): void;
  /** Os limites das contas podem ter mudado. */
  uso?(): void;
  /** A assinatura dos eventos ficou de pé: a primeira e cada volta. */
  assinou?(): void;
  /** Um evento do projeto; true: era do navegador dos agentes. Sem ele, esta ligação não atende nenhum (a Home). */
  navegador?(e: unknown): boolean;
  /** Algo mudou em algum projeto, ou a assinatura voltou. */
  mexeu?(): void;
  pausaMs?: number;
  /** Com o olá aceito e de pé por este tempo, o que tinha falhado conta como aberto. */
  firmeMs?: number;
  reservaMs?: number;
  /** Janela em que uma rajada de eventos vira uma busca só. */
  juntarMs?: number;
}
