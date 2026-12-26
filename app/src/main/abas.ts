// As abas dos projetos: quais há, em que ordem, qual está à vista, e o abas.json, com os que estavam em uso quando o app
// fechou ou caiu. Nada reabre por ele. Sem Electron aqui.
import * as fs from 'fs';
import { abasGuardadas, guardarAbas } from '../comum/projetos';

function ler(arquivo: string): string {
  try {
    return fs.readFileSync(arquivo, 'utf8');
  } catch {
    return ''; // primeira vez
  }
}

export class Abas {
  /** O id do projeto à vista; '': a Home. */
  aqui = '';
  readonly daUltimaVez: ReadonlySet<string>;
  private ordem: string[] = [];

  constructor(private arquivo: string) {
    this.daUltimaVez = new Set(abasGuardadas(ler(arquivo)));
  }

  lista = (): readonly string[] => this.ordem;
  tem = (ws: string) => this.ordem.includes(ws);

  por(ws: string): void {
    if (!this.tem(ws)) this.ordem.push(ws);
  }

  /** Devolve quem fica à vista: a da esquerda, se era esta; sem nenhuma, a Home. */
  tirar(ws: string): string {
    const i = this.ordem.indexOf(ws);
    if (i >= 0) this.ordem.splice(i, 1);
    return this.aqui === ws ? (this.ordem[Math.max(0, i - 1)] ?? '') : this.aqui;
  }

  guardar(projetos: string[]): void {
    try {
      // flush: sem ele, o Windows que cai logo depois pode deixar o arquivo vazio
      fs.writeFileSync(`${this.arquivo}.tmp`, guardarAbas(projetos), { flush: true });
      fs.renameSync(`${this.arquivo}.tmp`, this.arquivo);
    } catch (e) {
      console.error(`[abas] não guardei: ${(e as Error).message}`); // só vale para o grupo da Home: o app fecha assim mesmo
    }
  }
}
