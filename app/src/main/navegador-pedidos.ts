// Os pedidos dos agentes ao navegador, vindos do servidor (nucleo/navegador.go): um de cada vez por agente, com cancelamento,
// o "Parar agentes" do dono e a resposta de volta. O que se faz na página é de quem cria (navegador-agentes.ts). Sem Electron.
// Nada daqui vai para o log com o que o agente mandou nem com o que a página disse.

export type AcaoAgente = 'abrir' | 'ler' | 'agir' | 'foto' | 'fechar';
const ACOES: readonly string[] = ['abrir', 'ler', 'agir', 'foto', 'fechar'] satisfies AcaoAgente[];

export interface Quem {
  agente: number;
  codigo: string;
  missao: number;
}
/** texto e erro são palavras do compasso; tudo o que veio da página vai em pagina, que o servidor marca como dado. */
export interface RespostaAgente {
  texto?: string;
  pagina?: string;
  /** JPEG em base64. */
  imagem?: string;
}
export type Args = Record<string, unknown>;

/** O motivo, em português, que o agente pode ler: não cita o que ele digitou nem o que a página diz. */
export class Recusa extends Error {}

/** Um pouco menos que o prazo do servidor: o agente recebe até onde se foi, e não só "não respondeu". */
export const PRAZO_MS = 27_000;
const PARADOS =
  'O dono parou os agentes no navegador. Não repita: siga com o que não depende da página, ou entregue blocked dizendo isso.';

/** A aba que o dono assumiu (navegador-agentes.ts): o agente espera. */
export const NO_CONTROLE =
  'O dono assumiu a sua aba e está mexendo nela. Não insista: espere ele devolver, fazendo o que não depende da página, ou diga a ele que está esperando. O que estava em andamento pode ter ficado pela metade: quando ele devolver, leia a página antes de agir.';

/** O "Parar agentes": um só para todos os projetos do app. */
export class Freio {
  parados = false;
  private ouvintes = new Set<() => void>();

  ouvir(f: () => void): () => void {
    this.ouvintes.add(f);
    return () => void this.ouvintes.delete(f);
  }

  mudar(parados: boolean): void {
    this.parados = parados;
    for (const f of [...this.ouvintes]) f();
  }
}

/** O que o projeto (projeto.ts) avisa ao navegador dos agentes. */
export interface NavegadorDoProjeto {
  /** Como a resposta volta ao servidor. */
  ligar(responder: (corpo: object) => Promise<unknown>): void;
  /** Um evento do servidor; true: era daqui. */
  evento(e: unknown): boolean;
  /** A ligação com o servidor voltou: quem esperava resposta já desistiu. */
  religou(): void;
  /** O processo do terminal acabou. */
  acabou(agente: number): void;
}

interface Opcoes {
  freio: Freio;
  fazer(quem: Quem, acao: AcaoAgente, args: Args, sinal: AbortSignal): Promise<RespostaAgente>;
}

interface EmCurso {
  agente: number;
  corte: AbortController;
}

/** Já não há quem leia a resposta. */
const SEM_RESPOSTA = 'cancelado';

export class PedidosNavegador {
  private emCurso = new Map<number, EmCurso>();
  private filas = new Map<number, Promise<void>>();
  private responder: (corpo: object) => Promise<unknown> = async () => {};
  private soltar: () => void;

  constructor(private o: Opcoes) {
    this.soltar = o.freio.ouvir(() => o.freio.parados && this.cortar(PARADOS));
  }

  ligar(responder: (corpo: object) => Promise<unknown>): void {
    this.responder = responder;
  }

  evento(e: unknown): boolean {
    const { tipo, agente, pedido } = (e ?? {}) as { tipo?: string; agente?: number; pedido?: Record<string, unknown> };
    if (tipo !== 'navegador') return false;
    const n = pedido?.n;
    if (typeof n !== 'number' || typeof agente !== 'number') return true;
    if (pedido!.acao === 'cancelar') this.emCurso.get(n)?.corte.abort(new Recusa(SEM_RESPOSTA));
    else {
      const quem = { agente, codigo: String(pedido!.codigo ?? ''), missao: Number(pedido!.missao) || 0 };
      const args = typeof pedido!.args === 'object' && pedido!.args ? (pedido!.args as Args) : {};
      this.receber(n, quem, String(pedido!.acao), args);
    }
    return true;
  }

  private receber(n: number, quem: Quem, acao: string, args: Args): void {
    const corte = new AbortController();
    this.emCurso.set(n, { agente: quem.agente, corte });
    const antes = this.filas.get(quem.agente) ?? Promise.resolve();
    const vez = antes.then(async () => {
      const r = await this.atender(quem, acao, args, corte.signal);
      this.emCurso.delete(n);
      if (r) await this.responder({ n, ...r }).catch(e => this.falhou('responder', e));
    });
    this.filas.set(quem.agente, vez);
    void vez.then(() => this.filas.get(quem.agente) === vez && this.filas.delete(quem.agente));
  }

  /** undefined: ninguém espera a resposta. */
  private async atender(quem: Quem, acao: string, args: Args, corte: AbortSignal) {
    try {
      if (this.o.freio.parados) throw new Recusa(PARADOS);
      if (!ACOES.includes(acao))
        throw new Recusa('Esta versão do app não conhece esse pedido. Peça ao dono para fechar e abrir o compasso.');
      corte.throwIfAborted();
      const r = await this.o.fazer(quem, acao as AcaoAgente, args, corte);
      corte.throwIfAborted(); // o corte no meio de vários passos: vale o motivo dele
      return r;
    } catch (e) {
      const motivo = corte.aborted ? (corte.reason as Error) : (e as Error);
      if (motivo.message === SEM_RESPOSTA) return undefined;
      if (motivo instanceof Recusa) return { erro: motivo.message };
      this.falhou(acao, motivo);
      return {
        erro: 'O navegador falhou por dentro, e não sei se o pedido foi feito. Leia a página antes de repetir.',
      };
    }
  }

  /** Só o tipo do erro: a mensagem pode trazer um pedaço da página ou do que foi digitado. */
  private falhou(oque: string, e: unknown): void {
    console.error(`[navegador] agentes, ${ACOES.includes(oque) ? oque : 'responder'}: ${(e as Error)?.name ?? 'erro'}`);
  }

  /** Corta o que está em andamento e o que espera a vez; sem agente, de todos. */
  cortar(motivo: string, agente?: number): void {
    for (const x of this.emCurso.values())
      if (agente === undefined || x.agente === agente) x.corte.abort(new Recusa(motivo));
  }

  /** Quem pediu já não ouve. */
  religou(): void {
    this.cortar(SEM_RESPOSTA);
  }

  acabou(agente: number): void {
    this.cortar(SEM_RESPOSTA, agente);
  }

  parar(): void {
    this.soltar();
    this.cortar(SEM_RESPOSTA);
  }
}
