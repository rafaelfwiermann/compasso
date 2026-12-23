// Um pedido ao servidor núcleo, em JSON, e a recusa dele como erro; e a escuta dos eventos dele. Sem estado: quem guarda é
// o servidor.ts.
import * as http from 'http';

export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    msg: string,
    readonly corpo?: unknown, // o JSON inteiro da recusa, se veio um
  ) {
    super(msg);
  }
}

/** Ninguém respondeu: conexão recusada, prazo, outro programa na porta, ou o servidor saindo (503). */
export const semResposta = (e: Error) =>
  e instanceof ErroHttp ? e.status === 503 : 'code' in e || /^(Timeout|Abort|Syntax)Error$/.test(e.name);

/** O 404 do próprio Go: a rota não existe. O de agente desconhecido traz outra mensagem. */
export const servidorAntigo = (e: unknown) =>
  (e as { status?: number }).status === 404 && /page not found/.test((e as Error).message);

/** Sem corpo é GET; com corpo, POST em JSON. A recusa do servidor vem num erro com status. */
export function pedir<T>(
  porta: number,
  rota: string,
  corpo?: object,
  prazoMs = 120000,
  sinal?: AbortSignal,
): Promise<T> {
  return new Promise((ok, erro) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: porta,
        path: rota,
        method: corpo ? 'POST' : 'GET',
        headers: corpo ? { 'Content-Type': 'application/json' } : {},
        agent: false,
        signal: AbortSignal.any([AbortSignal.timeout(prazoMs), ...(sinal ? [sinal] : [])]),
      },
      res => {
        let txt = '';
        res.setEncoding('utf8');
        res.on('data', d => (txt += d));
        res.on('error', erro);
        res.on('end', () => {
          try {
            if (res.statusCode === 200) return ok(JSON.parse(txt) as T);
            let msg = txt.trim();
            let recusa: unknown;
            try {
              recusa = JSON.parse(txt);
              msg = (recusa as { erro?: string }).erro || msg;
            } catch {
              /* texto puro */
            }
            erro(new ErroHttp(res.statusCode ?? 0, msg, recusa));
          } catch (e) {
            erro(e as Error);
          }
        });
      },
    );
    req.on('error', erro);
    req.end(corpo && JSON.stringify(corpo));
  });
}

/** Assina o /api/eventos. fechou só vem depois de abriu; antes dele, a falha é erro. */
export function escutar(
  porta: number,
  o: { abriu(): void; erro(e: Error): void; evento(json: string): void; fechou(): void },
): http.ClientRequest {
  // http.get e não fetch: o fetch do node corta um corpo parado por 5 min
  const req = http.get({ host: '127.0.0.1', port: porta, path: '/api/eventos', agent: false }, res => {
    if (res.statusCode !== 200) {
      res.resume();
      return o.erro(new Error(`/api/eventos: HTTP ${res.statusCode}`));
    }
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (d: string) => {
      buf += d;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const bloco = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (bloco.startsWith('data: ')) o.evento(bloco.slice(6));
      }
    });
    res.on('error', () => {});
    res.on('close', o.fechou);
    o.abriu();
  });
  req.on('error', o.erro);
  return req;
}
