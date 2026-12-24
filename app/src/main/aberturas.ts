// A abertura de um agente no app: o que se sabe dela e quem cai ao abrir (nucleo/de_novo.go). O servidor decide se abre de
// novo; o app conta a queda e espera o programa que sumiu do lugar porque está sendo trocado (o Claude Code se atualiza
// sozinho). Sem Electron aqui (test/aberturas.test.ts).
import { acharExe } from './claude';
import { saiuNaHora } from './falhas';
import { teclas } from './rascunho';
import type { Comando, Servidor } from './servidor';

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
  digitou?: boolean; // o dono escreveu no terminal
  fim?: boolean; // o processo saiu, ou vai sair por ordem do app: a saída não é falha
  firme?: NodeJS.Timeout;
}

/** Resposta automática do terminal não é o dono. */
export function digitou(a: Abertura | undefined, dados: string): void {
  if (a && teclas(dados).length) a.digitou = true;
}

/** Conta ao servidor a queda com erro logo ao abrir. true: ele abre de novo, e ainda não há falha. */
export async function voltaSozinho(
  servidor: Pick<Servidor, 'pedir'>,
  { agente: { ws, agente }, digitou = false }: Abertura,
  pid: number,
  ms: number,
  codigo: number,
): Promise<boolean> {
  if (!codigo || !saiuNaHora(ms, codigo)) return false;
  try {
    const queda = { ws, agente, pid, codigo, digitou };
    return (await servidor.pedir<{ de_novo?: boolean }>('/interno/caiu', queda, 5000)).de_novo === true;
  } catch (e) {
    console.error(`[servidor] queda ao abrir: ${(e as Error).message}`); // servidor antigo ou fora do ar: é falha
    return false;
  }
}

const achados = new Set<string>();
/** O programa já foi achado nesta sessão do app e agora não está lá. O que nunca foi achado falta de verdade. */
export function sumiu(exe: string, achar: (exe: string) => string = acharExe): boolean {
  try {
    achar(exe);
    achados.add(exe);
    return false;
  } catch {
    return achados.has(exe);
  }
}

/** Com a espera do servidor (esperaDeNovo), tem de caber nos 60 s que ele dá ao olá. */
const ESPERA_PROGRAMA = 30;
/** Espera o programa voltar ao lugar, por até 30 s ou até desistir(). */
export async function esperarPrograma(
  exe: string,
  desistir: () => boolean,
  pausa: () => Promise<void> = () => new Promise(r => setTimeout(r, 1000)),
  achar?: (exe: string) => string,
): Promise<void> {
  for (let i = 0; i < ESPERA_PROGRAMA && !desistir() && sumiu(exe, achar); i++) await pausa();
}
