// A abertura de um agente no app: o que se sabe dela e quem cai ao abrir (nucleo/de_novo.go). O servidor decide se abre de
// novo; o app conta a queda e espera o programa que sumiu do lugar porque está sendo trocado (o Claude Code se atualiza
// sozinho). Sem Electron aqui (test/aberturas.test.ts).
import * as fs from 'fs';
import { acharExe } from './claude';
import type { Arvore } from './estado';
import { saiuNaHora } from './falhas';
import { comMais, envLimpo, type Ptys } from './ptys';
import { teclas } from './rascunho';
import type { Servidor } from './servidor';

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
  digitou?: boolean; // o dono escreveu no terminal
  fim?: boolean; // o processo saiu, ou vai sair por ordem do app: a saída não é falha
  firme?: NodeJS.Timeout;
}

/** Abre o processo do agente e devolve o pid. */
export function abrirProcesso(ptys: Ptys, id: string, a: Abertura, cols: number, rows: number): number {
  const { exe, args, env: extras, cwd } = a.agente.comando;
  const mais = Object.fromEntries(
    (extras ?? []).map(kv => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]),
  );
  a.exe = acharExe(exe);
  return ptys.abrir(id, a.exe, args ?? [], cwd, cols, rows, comMais(envLimpo(), mais));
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

/**
 * O c-close e o × do painel matam o processo: quem sai assim não caiu. Nem quem voltava da pausa e ficou pausado de novo: o
 * painel dele diz por quê. Pergunta ao servidor, porque o app pode ainda não ter visto a árvore com o pedido.
 */
export async function fechamentoPedido(servidor: Pick<Servidor, 'pedir'>, { ws, agente }: Agente): Promise<boolean> {
  try {
    const rota = `/api/arvore?ws=${encodeURIComponent(ws)}`;
    const { missoes } = await servidor.pedir<Arvore>(rota, undefined, 5000);
    return missoes.some(m => m.agentes.some(x => x.id === agente && !!(x.fechamento_pedido || x.pausado)));
  } catch (e) {
    console.error(`[servidor] fechamento pedido: ${(e as Error).message}`); // sem saber, é falha: o erro aparece
    return false;
  }
}

/**
 * Enquanto troca de versão, o npm deixa por uns segundos um texto no lugar do claude.exe, e o Windows se recusa a abri-lo: não
 * nasce processo, e o servidor só veria o prazo vencer.
 */
function reserva(arquivo: string): boolean {
  if (!/\.exe$/i.test(arquivo)) return false;
  let f: number | undefined;
  try {
    f = fs.openSync(arquivo, 'r');
    const inicio = Buffer.alloc(2);
    fs.readSync(f, inicio, 0, 2, 0);
    return inicio.toString('latin1') !== 'MZ'; // como todo programa do Windows começa
  } catch {
    return false; // o atalho da Store não se deixa ler, e abre
  } finally {
    if (f !== undefined) fs.closeSync(f);
  }
}

const achados = new Set<string>();
/**
 * O programa está sendo trocado: já foi achado nesta sessão do app e agora não está lá, ou no lugar dele há outra coisa. O
 * que nunca foi achado falta de verdade.
 */
export function sumiu(exe: string, achar: (exe: string) => string = acharExe): boolean {
  try {
    if (reserva(achar(exe))) return true;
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
