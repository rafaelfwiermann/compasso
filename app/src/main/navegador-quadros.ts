// Os quadros de outro site dentro de uma página. O Chromium os roda em processos à parte, e o depurador dá uma sessão a cada
// um, com números de nó e medidas próprios. Aqui os comandos vão à sessão certa e voltam como se tudo fosse uma página só: o
// número do nó leva junto o do quadro, e as medidas são as da página inteira. Sem Electron.
import type { Cdp } from './navegador-ler';
import type { Instantaneo } from './navegador-segredos';

/** Um comando a uma sessão do depurador; sem ela, a página. */
export type Manda = <T = unknown>(metodo: string, params?: object, sessao?: string) => Promise<T>;

const LADO = 2 ** 32; // o número de um nó cabe em 32 bits
const QUADRO_MS = 2500; // o que não responde não segura a página

/** O código que o agente vê: e12, ou f2e12 num quadro de outro site. */
export const codigoDe = (no: number) => `${no >= LADO ? `f${Math.floor(no / LADO)}` : ''}e${no % LADO}`;
/** O nó do código; NaN se não é um. */
export function noDe(ref: unknown): number {
  const [, f = 0, e] = /^(?:f(\d+))?e(\d+)$/.exec(String(ref)) ?? [];
  return Number(f) * LADO + Number(e);
}

/** O número do quadro em que o nó está; 0: a página. */
export const quadroDe = (no: number) => Math.floor(no / LADO);
export const mesmoQuadro = (a: number, b: number) => quadroDe(a) === quadroDe(b);

export interface Quadro {
  n: number;
  sessao: string;
  /** A sessão da página, ou do quadro, em que ele está. */
  pai?: string;
  frameId: string;
  url: string;
}

interface Params {
  sessionId?: string;
  targetInfo?: { targetId: string; type: string; url: string };
}
type Bruto = Record<string, unknown> & { backendNodeId?: number; objectId?: string; x?: number; y?: number };

export class Quadros {
  private porSessao = new Map<string, Quadro>();
  private ultimo = 0;

  /** entrou: o que ligar em cada sessão nova. */
  constructor(
    private manda: Manda,
    private entrou: (sessao: string) => Promise<unknown>,
  ) {}

  /** Um evento do depurador. */
  mensagem(metodo: string, p: Params, sessao?: string): void {
    if (metodo === 'Target.attachedToTarget' && p.targetInfo?.type === 'iframe') {
      const { targetId: frameId, url } = p.targetInfo;
      this.porSessao.set(p.sessionId!, { n: ++this.ultimo, sessao: p.sessionId!, pai: sessao, frameId, url });
      const pronto = this.ligar(p.sessionId!).catch(() => {}); // saiu da página no meio
      void pronto.then(() => this.soltar(p.sessionId!));
    } else if (metodo === 'Target.attachedToTarget')
      this.soltar(p.sessionId!); // um worker
    else if (metodo === 'Target.detachedFromTarget') this.porSessao.delete(p.sessionId!);
    else if (metodo === 'Target.targetInfoChanged')
      for (const q of this.porSessao.values()) if (q.frameId === p.targetInfo!.targetId) q.url = p.targetInfo!.url;
  }

  /** O que chega espera parado até o que se liga nele estar de pé: senão os scripts do quadro rodariam antes dos nossos. */
  private soltar(sessao: string): void {
    this.manda('Runtime.runIfWaitingForDebugger', {}, sessao).catch(() => {});
  }

  /** Os quadros de dentro da sessão passam a avisar que chegaram. */
  async ligar(sessao?: string): Promise<void> {
    await this.manda('DOM.enable', {}, sessao);
    const o = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
    await this.manda('Target.setAutoAttach', o, sessao);
    await this.entrou(sessao ?? '');
  }

  lista(): Quadro[] {
    return [...this.porSessao.values()];
  }

  private achar(n: number): Quadro | undefined {
    if (!n) return undefined;
    const q = [...this.porSessao.values()].find(q => q.n === n);
    if (!q) throw new Error('o quadro saiu da página');
    return q;
  }

  /** O nó do iframe, na página ou no quadro em que ele está. */
  async dono(q: Quadro, manda: Manda = this.manda): Promise<number> {
    const pai = q.pai ? (this.porSessao.get(q.pai)?.n ?? 0) : 0;
    const r = await manda<{ backendNodeId: number }>('DOM.getFrameOwner', { frameId: q.frameId }, q.pai);
    return pai * LADO + r.backendNodeId;
  }

  /** Onde o quadro começa, em pontos da página. shortcut: iframe girado ou com escala no CSS sai do lugar; some quando o CDP medir pela página. */
  private async canto(q: Quadro | undefined, manda: Manda): Promise<[number, number]> {
    if (!q) return [0, 0];
    const no = await this.dono(q, manda);
    const { model } = await manda<{ model: { content: number[] } }>(
      'DOM.getBoxModel',
      { backendNodeId: no % LADO },
      q.pai,
    );
    const [x, y] = await this.canto(q.pai ? this.porSessao.get(q.pai) : undefined, manda);
    return [x + model.content[0], y + model.content[1]];
  }

  /** O comando que a leitura e as ações usam: por nó ou objeto, vai ao quadro dele; sem nenhum, ao que se disser. */
  cdp(manda: Manda): Cdp {
    const objeto = (id: string) => /^(\d+)\|(.*)$/s.exec(id)!;
    return async <T>(metodo: string, params: object = {}, quadro = 0): Promise<T> => {
      const p = { ...params } as Bruto;
      let n = quadro;
      if (p.backendNodeId !== undefined) {
        n = Math.floor(p.backendNodeId / LADO);
        p.backendNodeId %= LADO;
      }
      if (p.objectId) {
        const [, doQuadro, id] = objeto(p.objectId);
        n = Number(doQuadro);
        p.objectId = id;
      }
      if (Array.isArray(p.arguments))
        p.arguments = p.arguments.map((a: { objectId?: string }) =>
          a.objectId ? { objectId: objeto(a.objectId)[2] } : a,
        );
      if (metodo === 'DOM.getNodeForLocation') return { backendNodeId: await this.noPonto(manda, p.x!, p.y!) } as T;
      const q = this.achar(n);
      const r = await manda<Record<string, never>>(metodo, p, q?.sessao);
      return (await this.traduzir(manda, metodo, r, q)) as T;
    };
  }

  private async traduzir(manda: Manda, metodo: string, r: unknown, q: Quadro | undefined): Promise<unknown> {
    const n = q?.n ?? 0;
    if (metodo === 'DOM.resolveNode' || metodo === 'Runtime.callFunctionOn') {
      const { object, result } = r as Record<string, { objectId?: string } | undefined>;
      for (const o of [object, result]) if (o?.objectId) o.objectId = `${n}|${o.objectId}`;
    }
    if (!q) return r;
    if (metodo === 'DOM.describeNode') (r as { node: { backendNodeId: number } }).node.backendNodeId += n * LADO;
    if (metodo === 'DOM.getContentQuads') {
      const [x, y] = await this.canto(q, manda);
      const { quads } = r as { quads: number[][] };
      return { quads: quads.map(c => c.map((v, i) => v + (i % 2 ? y : x))) };
    }
    if (metodo === 'DOMSnapshot.captureSnapshot')
      for (const { nodes } of (r as Instantaneo).documents)
        nodes.backendNodeId = nodes.backendNodeId.map(no => no + n * LADO);
    if (metodo.startsWith('Accessibility.'))
      for (const no of (r as { nodes: { backendDOMNodeId?: number }[] }).nodes)
        if (no.backendDOMNodeId) no.backendDOMNodeId += n * LADO;
    return r;
  }

  /** O que está no ponto da página: se é um quadro de outro site, o que está nele. */
  private async noPonto(manda: Manda, x: number, y: number, q?: Quadro): Promise<number> {
    const ponto = { x: Math.round(x), y: Math.round(y) };
    const r = await manda<{ backendNodeId: number }>('DOM.getNodeForLocation', ponto, q?.sessao);
    const no = (q?.n ?? 0) * LADO + r.backendNodeId;
    for (const f of this.porSessao.values()) {
      if (f.pai !== q?.sessao || (await this.dono(f, manda).catch(() => 0)) !== no) continue;
      const [dx, dy] = await this.canto(f, manda);
      const [ox, oy] = await this.canto(q, manda);
      return this.noPonto(manda, x - (dx - ox), y - (dy - oy), f);
    }
    return no;
  }
}

/** f, ou undefined se o quadro não respondeu a tempo ou saiu da página. O corte do pedido sobe. */
export async function doQuadro<T>(f: Promise<T>, sinal?: AbortSignal): Promise<T | undefined> {
  let relogio: NodeJS.Timeout | undefined;
  const cansou = new Promise<undefined>(ok => (relogio = setTimeout(() => ok(undefined), QUADRO_MS)));
  try {
    return await Promise.race([f, cansou]);
  } catch {
    sinal?.throwIfAborted();
    return undefined;
  } finally {
    clearTimeout(relogio);
  }
}
