// As configurações do servidor, do lado do app: ler e mudar a pedido da tela, e o que elas dizem de cada IA avulsa.
// Sem Electron aqui.
import * as path from 'path';
import { nomeDaConta, outrasContas } from '../comum/contas';
import type { Config } from '../comum/ipc';
import { type ModoAvulso, type PedidoIa, soPadrao } from './avulsos';
import { contaDoServidor, haOutraConta } from './contas';
import { SEM_RESPOSTA } from './falhas';
import { ErroHttp, noLog, semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

interface Opcoes {
  pedir: Servidor['pedir'];
  /** A pasta do projeto aberto. */
  projeto(): string;
  /** null: o servidor não tem configurações. */
  chegou(c: Config | null): void;
  erro(e: Error): void;
}

/** A resposta de POST /api/ia/<ia>/abrir. */
interface Aberto {
  modelo: string;
  effort: string;
  padrao_mudou?: boolean;
  nao_guardei?: string;
  /** Uma escolha do dono que não deu para aplicar. */
  aviso?: string;
  /** O que faz o programa abrir na conta do projeto; conferido em contaDoServidor. */
  env?: unknown;
}
interface AbertoClaude extends Aberto {
  permissao: string;
  arquivo_manda: boolean;
  settings: Record<string, unknown>;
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
   * Como abrir uma IA avulsa. doMenu: escolhida pelo dono, e o modelo pode virar o padrão. Lança erro se o servidor recusou
   * (a IA está desligada). Sem resposta, o Claude abre com a permissão da pessoa e só pela assinatura; as outras não abrem,
   * porque só o servidor sabe se o arquivo da pessoa troca a assinatura. contas: a última configuração e a pasta das contas;
   * com alguma no cadastro ou no disco, sem a resposta não abre nada, porque o Claude iria para a do programa.
   */
  async modoAvulso(
    p: PedidoIa,
    doMenu: boolean,
    { config = null, dasContas = '' }: { config?: Config | null; dasContas?: string } = {},
  ): Promise<ModoAvulso> {
    const { modelo, effort } = p;
    const corpo = { projeto: path.resolve(this.o.projeto()), modelo, effort, do_menu: doMenu, contas: true };
    const temContas = !!(config?.contas ?? config?.conta_padrao ?? config?.conta_do_projeto) || haOutraConta(dasContas);
    const login = temContas ? 20000 : 0; // o servidor confere antes o login da conta (prazoLogin)
    const naConta = (env: unknown): Pick<ModoAvulso, 'conta'> => {
      const { id, env: daConta } = contaDoServidor(p.tipo, env, dasContas);
      if (id === p.tipo && !outrasContas(config, p.tipo).length) return {};
      return { conta: { id, nome: nomeDaConta(config, p.tipo, id), env: daConta } };
    };
    const perguntar = async <T extends Aberto>(prazoMs: number) => {
      const r = await this.o.pedir<T>(`/api/ia/${p.tipo}/abrir`, corpo, prazoMs);
      if (r.padrao_mudou) void this.pedir(); // a tela mostra o padrão novo
      for (const aviso of [r.nao_guardei, r.aviso]) if (aviso) this.o.erro(new Error(aviso));
      return r;
    };
    if (p.tipo !== 'claude')
      try {
        // o servidor pode levar 10 s para ler as instruções que a pessoa tem no Codex
        const r = await perguntar<Aberto & { args: string[] }>(15000 + login);
        return { ...soPadrao(r), args: r.args, ...naConta(r.env) };
      } catch (e) {
        if (servidorAntigo(e)) return soPadrao(p);
        throw semResposta(e as Error) ? new Error(SEM_RESPOSTA) : e;
      }
    let r: AbertoClaude;
    try {
      r = await perguntar<AbertoClaude>(5000 + login);
    } catch (e) {
      if (servidorAntigo(e)) return this.modoAntigo(p);
      if (e instanceof ErroHttp && e.status === 409) throw e;
      if (temContas) throw semResposta(e as Error) ? new Error(SEM_RESPOSTA) : e;
      console.error(`[servidor] abrir o Claude: ${noLog(e as Error)}`);
      return soPadrao(p);
    }
    const { permissao, arquivo_manda: arquivoManda, settings } = r;
    return { permissao, arquivoManda, settings, modelo: r.modelo, effort: r.effort, ...naConta(r.env) };
  }

  /** O servidor antigo não tem a permissão do avulso: vale a do orquestrador. */
  private async modoAntigo(p: PedidoIa): Promise<ModoAvulso> {
    try {
      const c = await this.o.pedir<Config>('/api/config', undefined, 5000);
      const pasta = chavePasta(this.o.projeto());
      return {
        ...soPadrao(p),
        permissao: c.bypass_orquestrador === true ? 'bypassPermissions' : '',
        arquivoManda: c.arquivo_manda?.[pasta] === true,
      };
    } catch (e) {
      console.error(`[servidor] config: ${noLog(e as Error)}`);
      return soPadrao(p);
    }
  }
}
