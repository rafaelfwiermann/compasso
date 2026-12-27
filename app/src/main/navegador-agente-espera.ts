// As esperas de uma página de agente, todas com prazo: um comando que não volta, a página que não acaba de carregar, a resposta
// do servidor dela e a pergunta que a para no meio. Do Electron, só os tipos.
import type { WebContents } from 'electron';
import type { Perguntas } from './navegador-perguntas';
import { Recusa } from './navegador-pedidos';

export const COMANDO_MS = 8000;
export const CARGA_MS = 20_000;
/** Já dá para usar a página: quanto esperar pelo que ainda carrega. Há site que nunca acaba. */
const RESTO_MS = 4000;
/** Depois de uma ação: quanto esperar pelas respostas que ela pediu. */
const ASSENTAR_MS = 1500;

/** f, ou o motivo de parar antes: o corte, o fim do prazo do pedido ou, em ms, uma página que não responde. */
export function ate<T>(f: Promise<T>, sinal: AbortSignal, ms = COMANDO_MS): Promise<T> {
  return new Promise<T>((ok, erro) => {
    const parar = () => fim(() => erro(sinal.reason as Error));
    const relogio = setTimeout(
      () => fim(() => erro(new Recusa('a página não está respondendo. Se ela travou, feche e abra de novo'))),
      ms,
    );
    const fim = (f: () => void) => {
      clearTimeout(relogio);
      sinal.removeEventListener('abort', parar);
      f();
    };
    if (sinal.aborted) return parar();
    sinal.addEventListener('abort', parar);
    f.then(
      v => fim(() => ok(v)),
      e => fim(() => erro(e as Error)),
    );
  });
}

export const dorme = (ms: number, sinal: AbortSignal): Promise<void> =>
  ate(new Promise<void>(ok => setTimeout(ok, ms)), sinal, ms + COMANDO_MS);

export class Esperas {
  /** O "Sair" que ainda está abrindo a outra página. */
  saindo: Promise<unknown> = Promise.resolve();
  /** Desde quando dá para usar a página que está abrindo; 0: ainda não dá. */
  usavel = 0;
  private aoPerguntar = new Set<() => void>();

  constructor(
    private wc: WebContents,
    private aba: Perguntas,
    /** Requisição → quando saiu. */
    private pedindo: Map<number, number>,
  ) {
    wc.on('did-start-navigation', d => {
      if (d.isMainFrame && !d.isSameDocument) this.usavel = 0;
    });
    wc.on('dom-ready', () => (this.usavel = Date.now()));
  }

  /** A página perguntou algo. */
  perguntou(): void {
    for (const f of [...this.aoPerguntar]) f();
  }

  /** f, ou a página perguntar algo no meio: aí f só acaba depois da resposta. */
  async ouPergunta(f: Promise<unknown>): Promise<void> {
    let soltar = () => {};
    const chegou = new Promise<void>(ok => {
      if (this.aba.pergunta) return ok();
      this.aoPerguntar.add(ok);
      soltar = () => void this.aoPerguntar.delete(ok);
    });
    f.catch(() => {}); // com a pergunta aberta, ele acaba depois, sem ninguém olhando
    try {
      await Promise.race([f, chegou]);
    } finally {
      soltar();
    }
  }

  /**
   * Espera a página que está carregando: até ela acabar, até RESTO_MS depois de já dar para usar, até ms ou, comPergunta, até
   * ela perguntar algo.
   */
  async carregou(sinal: AbortSignal, ms: number, comPergunta = true): Promise<void> {
    const desde = Date.now();
    const espera = () =>
      this.wc.isLoadingMainFrame() &&
      Date.now() - desde < ms &&
      !(this.usavel && Date.now() - this.usavel > RESTO_MS) &&
      !(comPergunta && this.aba.pergunta);
    while (!sinal.aborted && espera()) await dorme(50, sinal);
  }

  async assentar(sinal: AbortSignal): Promise<void> {
    await this.ouPergunta(ate(this.saindo, sinal, CARGA_MS));
    await dorme(60, sinal);
    await this.carregou(sinal, CARGA_MS);
    // o que a ação pediu ao servidor da página; a conexão que nunca acaba não segura
    const desde = Date.now();
    const novas = () => [...this.pedindo.values()].some(t => desde - t < ASSENTAR_MS);
    while (novas() && !this.aba.pergunta && Date.now() - desde < ASSENTAR_MS) await dorme(50, sinal);
  }
}
