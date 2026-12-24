// As configurações do servidor, do lado do app: ler e mudar a pedido da tela, e o que elas dizem do Claude avulso.
// Sem Electron aqui.
import * as path from 'path';
import type { Config, PedidoAvulso } from '../comum/ipc';
import { ModoAvulso, soPadrao } from './avulsos';
import { ErroHttp, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

interface Opcoes {
  pedir: Servidor['pedir'];
  /** A pasta do projeto aberto. */
  projeto(): string;
  /** null: o servidor não tem configurações. */
  chegou(c: Config | null): void;
  erro(e: Error): void;
}

/** A resposta de POST /api/ia/claude/abrir. */
interface Aberto {
  modelo: string;
  effort: string;
  permissao: string;
  arquivo_manda: boolean;
  settings: Record<string, unknown>;
  padrao_mudou?: boolean;
  nao_guardei?: string;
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

  /**
   * Como abrir um Claude avulso. doMenu: escolhido pelo dono, e o modelo pode virar o padrão. Sem resposta: a permissão do
   * Claude da pessoa e só pela assinatura. Lança erro se o servidor recusou (o Claude está desligado).
   */
  async modoAvulso(p: Pick<PedidoAvulso, 'modelo' | 'effort'>, doMenu: boolean): Promise<ModoAvulso> {
    const { modelo, effort } = p;
    try {
      const corpo = { projeto: path.resolve(this.o.projeto()), modelo, effort, do_menu: doMenu };
      const r = await this.o.pedir<Aberto>('/api/ia/claude/abrir', corpo, 5000);
      if (r.padrao_mudou) void this.pedir(); // a tela mostra o padrão novo
      if (r.nao_guardei) this.o.erro(new Error(r.nao_guardei));
      const { permissao, arquivo_manda: arquivoManda, settings } = r;
      return { permissao, arquivoManda, settings, modelo: r.modelo, effort: r.effort };
    } catch (e) {
      if (servidorAntigo(e)) return this.modoAntigo(p);
      if (e instanceof ErroHttp && e.status === 409) throw e;
      console.error(`[servidor] abrir o Claude: ${(e as Error).message}`);
      return soPadrao(p);
    }
  }

  /** O servidor antigo não tem a permissão do avulso: vale a do orquestrador. */
  private async modoAntigo(p: Pick<PedidoAvulso, 'modelo' | 'effort'>): Promise<ModoAvulso> {
    try {
      const c = await this.o.pedir<Config>('/api/config', undefined, 5000);
      const pasta = chavePasta(this.o.projeto());
      return {
        ...soPadrao(p),
        permissao: c.bypass_orquestrador === true ? 'bypassPermissions' : '',
        arquivoManda: c.arquivo_manda?.[pasta] === true,
      };
    } catch (e) {
      console.error(`[servidor] config: ${(e as Error).message}`);
      return soPadrao(p);
    }
  }
}
