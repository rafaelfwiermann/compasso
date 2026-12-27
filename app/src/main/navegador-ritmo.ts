// Um site pode fazer uma página que não para: console, pedidos, título ou quadros em laço. Cada evento desses passa pelo
// processo principal, e milhares por segundo param todos os terminais do app. Aqui se conta, por página, do agente e do dono,
// e se diz quando é demais. Do Electron, só os tipos.
import type { WebContents } from 'electron';

// A conta é em décimos de milissegundo do processo principal, medidos: uma linha do console é 1.
/** Um décimo do tempo dele, sem parar. */
const POR_SEGUNDO = 1000;
/** De uma vez: um sistema em desenvolvimento abre com uns 3 mil arquivos. */
const TETO = 15_000;
/** Na aba do dono, parar um site bom custa mais: cabem três cargas seguidas de um sistema de 3 mil arquivos, sem desconto. */
export const TETO_DO_DONO = 3 * TETO;
const PESO_DO_QUADRO = 50;
export const PESO_DO_PEDIDO = 5;

export class Ritmo {
  private nivel = 0;
  private ultimo = 0;

  constructor(private teto = TETO) {}

  /** true: passou do teto. */
  chegou(peso = 1, agora = Date.now()): boolean {
    this.nivel = Math.max(0, this.nivel - ((agora - this.ultimo) * POR_SEGUNDO) / 1000) + peso;
    this.ultimo = agora;
    return this.nivel > this.teto;
  }
}

/** Conta o que a página manda por conta própria; os pedidos de rede quem conta é o perfil. */
export function vigiar(wc: WebContents, contar: (peso?: number) => void): void {
  wc.on('console-message', e => contar(1 + e.message.length / 5000));
  wc.on('page-title-updated', () => contar());
  wc.on('did-start-navigation', () => contar());
  wc.on('frame-created', () => contar(PESO_DO_QUADRO));
}
