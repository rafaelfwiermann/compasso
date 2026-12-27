// O console de uma página de agente: as últimas linhas, guardadas compridas (o corte de verdade é na saída, depois de tirar as
// senhas). Sem Electron.
import type { Segredos } from './navegador-segredos';

const MAX_LINHAS = 50;
const MAX_LETRAS = 300; // de uma linha: o texto vem da página
const MAX_GUARDADAS = 3000;

export class ConsoleDaPagina {
  /** Desde a última ação; quem age zera. */
  errosNovos = 0;
  private linhas: string[] = [];

  constructor(private segredos: Pick<Segredos, 'curto'>) {}

  chegou(nivel: string, mensagem: string): void {
    const nome = { error: 'erro', warning: 'aviso' }[nivel] ?? 'log';
    if (nome === 'erro') this.errosNovos++;
    this.linhas = [...this.linhas, `${nome}: ${mensagem.slice(0, MAX_GUARDADAS)}`].slice(-MAX_LINHAS);
  }

  ler(): string[] {
    return this.linhas.map(l => this.segredos.curto(l, MAX_LETRAS));
  }

  /** O que a ação provocou; '' se nada. */
  erros(): string {
    if (!this.errosNovos) return '';
    const deles = this.ler().filter(l => l.startsWith('erro: '));
    return `Erros novos no console (${this.errosNovos}):\n${deles.slice(-Math.min(3, this.errosNovos)).join('\n')}`;
  }
}
