// Os terminais de uma página: os processos (Ptys) ligados às mensagens dela. Cada página tem os seus, e o id que ela manda
// só vale entre eles: a de um projeto não alcança terminal de outro. Sem Electron aqui.
import type { ParaMain } from '../comum/ipc';
import type { Pagina } from './pagina';
import { Ptys } from './ptys';
import type { Tela } from './recarga';

/** A página dos terminais ou, com algum numa janela própria, todas elas (janelas.ts). */
export type PaginaTerminais = Pick<Pagina, 'enviar' | 'receber'> & { tela: Pick<Tela, 'tamanho' | 'presa' | 'abrir'> };

interface Ganchos {
  /** O dono digitou, antes de a tecla ir ao processo. */
  digitou?(id: string, dados: string): void;
  mostrou?(id: string, dados: string): void;
  /** true: a saída é de quem recomeça, e ninguém mais trata dela. */
  recomeca?(id: string, codigo: number): boolean;
  /** true na promessa: ele abre de novo sozinho, e para a tela segue abrindo. */
  saiu(id: string, codigo: number): Promise<boolean> | undefined;
  /** Um processo abriu ou saiu. */
  mudou(): void;
}

export class Terminais {
  readonly ptys: Ptys;
  /** Quem abre o processo do terminal que a tela pediu: muda conforme o que está na frente. */
  abrirPty: (...a: ParaMain['pty-abrir']) => void = () => {};
  /** O que a tela mandou a quem está preso (main/pausa.ts). */
  private presos = new Map<string, string[]>();

  constructor(
    private pagina: PaginaTerminais,
    private g: Ganchos,
  ) {
    this.ptys = new Ptys({
      dados: (id, d) => {
        g.mostrou?.(id, d);
        pagina.enviar('pty-dados', id, d);
      },
      saiu: (id, c) => {
        if (!g.recomeca?.(id, c)) this.caiu(id, c);
        g.mudou();
      },
      // chamado também quando o terminal abre
      tamanho: (id, cols, rows) => {
        pagina.tela.tamanho(id, cols, rows);
        g.mudou();
      },
    });
    pagina.receber('pty-abrir', (id, cols, rows) => {
      if (!this.reatar(id, cols, rows)) this.abrirPty(id, cols, rows);
    });
    pagina.receber('pty-escrever', (id, d) => {
      const preso = this.presos.get(id);
      if (preso) preso.push(d);
      else this.digitar(id, d);
    });
    pagina.receber('pty-redimensionar', (id, cols, rows) => this.ptys.redimensionar(id, cols, rows));
  }

  /** O que a tela escreve num terminal, como tecla do dono. */
  digitar(id: string, dados: string): void {
    this.g.digitou?.(id, dados);
    this.ptys.escrever(id, dados);
  }

  /** Daqui em diante nada da tela chega ao processo; a função devolvida solta e entrega o que ficou preso. */
  segurar(id: string): () => string[] {
    const preso: string[] = [];
    this.presos.set(id, preso);
    return () => {
      this.presos.delete(id);
      return preso;
    };
  }

  caiu(id: string, codigo: number): void {
    const avisar = () => this.pagina.enviar('pty-saiu', id, codigo);
    const volta = this.g.saiu(id, codigo);
    if (!volta) avisar();
    else void volta.then(sim => sim || avisar());
  }

  // Página já atendida pela Tela (sessão viva). Depois de recarga quem ajusta o tamanho é a reposição: painel oculto pede
  // 80x24, e o pty não pode encolher.
  private reatar(id: string, cols: number, rows: number): boolean {
    const { tela } = this.pagina;
    const reposta = tela.presa(id);
    if (!tela.abrir(id, this.ptys.vivos().includes(id))) return false;
    if (!reposta) this.ptys.redimensionar(id, cols, rows);
    return true;
  }
}
