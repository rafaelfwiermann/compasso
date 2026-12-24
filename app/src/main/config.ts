// As configurações do servidor, do lado do app: ler e mudar a pedido da tela, e o que elas dizem do Claude avulso.
// Sem Electron aqui.
import * as path from 'path';
import type { Config } from '../comum/ipc';
import { ModoAvulso, SO_PADRAO } from './avulsos';
import { ErroHttp } from './pedido';
import type { Servidor } from './servidor';

interface Opcoes {
  pedir: Servidor['pedir'];
  /** A pasta do projeto aberto. */
  projeto(): string;
  /** null: o servidor não tem configurações. */
  chegou(c: Config | null): void;
  erro(e: Error): void;
}

/** Um projeto em arquivo_manda: a chavePasta do servidor. */
export const chavePasta = (pasta: string) => path.resolve(pasta).toLowerCase();

export class ConfigServidor {
  private fila: Promise<void> = Promise.resolve();
  constructor(private o: Opcoes) {}

  // Em fila: dois cliques seguidos chegam ao servidor na ordem, e a última resposta é a que vale.
  /** Sem mudanças, só lê. */
  pedir(mudancas?: Partial<Config>): Promise<void> {
    this.fila = this.fila.then(async () => {
      try {
        let c: Config | null = null;
        try {
          c = await this.o.pedir<Config>('/api/config', mudancas, 15000);
        } catch (e) {
          if (!(e instanceof ErroHttp && e.status === 404)) throw e; // 404: servidor antigo, sem a rota
        }
        this.o.chegou(c);
      } catch (e) {
        this.o.erro(e as Error);
      }
    });
    return this.fila;
  }

  /** Como abrir o Claude avulso. Sem resposta (ou servidor antigo): sem bypass e só pela assinatura. */
  async modoAvulso(): Promise<ModoAvulso> {
    try {
      const [c, linha] = await Promise.all([this.o.pedir<Config>('/api/config', undefined, 5000), this.linha()]);
      const pasta = chavePasta(this.o.projeto());
      return { bypass: c.bypass_orquestrador === true, arquivoManda: c.arquivo_manda?.[pasta] === true, linha };
    } catch (e) {
      console.error(`[servidor] config: ${(e as Error).message}`);
      return SO_PADRAO;
    }
  }

  /** O comando da linha de status do avulso; undefined: servidor antigo, sem resposta ou computador sem Git Bash. */
  private async linha(): Promise<string | undefined> {
    try {
      const { linha } = await this.o.pedir<{ linha?: unknown }>('/api/uso', undefined, 5000);
      return typeof linha === 'string' && linha ? linha : undefined;
    } catch (e) {
      console.error(`[servidor] linha de status: ${(e as Error).message}`);
      return undefined;
    }
  }
}
