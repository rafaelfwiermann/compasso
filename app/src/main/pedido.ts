// Um pedido ao servidor núcleo, em JSON, e a recusa dele como erro. Sem estado: quem guarda é o servidor.ts.
import * as http from 'http';

export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    msg: string,
  ) {
    super(msg);
  }
}

/** Ninguém respondeu: conexão recusada, prazo, outro programa na porta, ou o servidor saindo (503). */
export const semResposta = (e: Error) =>
  e instanceof ErroHttp ? e.status === 503 : 'code' in e || /^(Timeout|Abort|Syntax)Error$/.test(e.name);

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
            try {
              msg = JSON.parse(txt).erro || msg;
            } catch {
              /* texto puro */
            }
            erro(new ErroHttp(res.statusCode ?? 0, msg));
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
