// Um pedido ao servidor núcleo, em JSON, e a recusa dele como erro; e a escuta dos eventos dele. Todos com a chave do
// servidor. Sem estado: quem guarda é o servidor.ts.
import * as fs from 'fs';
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

/** chave: o arquivo onde o servidor deixa a dele (nucleo/chave.go), lido a cada pedido porque ela muda a cada partida. */
export interface Destino {
  porta: number;
  chave?: string;
}

function lerChave(arquivo = ''): string {
  try {
    return fs.readFileSync(arquivo, 'utf8');
  } catch {
    return ''; // servidor antigo, que não pede; se ele pedir, a recusa diz o que fazer
  }
}

/** O servidor pode trocar a chave entre a leitura e o pedido (o de versão anterior só a gravava depois de ouvir a porta):
 *  recusado, tenta mais uma vez se ela mudou. */
export async function comChave<T>(d: Destino, f: (chave: string) => Promise<T>): Promise<T> {
  const chave = lerChave(d.chave);
  try {
    return await f(chave);
  } catch (e) {
    const nova = lerChave(d.chave);
    if (!(e instanceof ErroHttp && e.status === 401) || nova === chave) throw e;
    return f(nova);
  }
}

function lerTexto(res: http.IncomingMessage, erro: (e: Error) => void, fim: (txt: string) => void): void {
  let txt = '';
  res.setEncoding('utf8');
  res.on('data', d => (txt += d));
  res.on('error', erro);
  res.on('end', () => fim(txt));
}

/** A recusa: o "erro" do JSON do servidor, ou o texto puro. */
function recusa(res: http.IncomingMessage, txt: string): ErroHttp {
  let msg = txt.trim();
  let corpo: unknown;
  try {
    corpo = JSON.parse(txt);
    msg = (corpo as { erro?: string }).erro || msg;
  } catch {
    /* texto puro */
  }
  return new ErroHttp(res.statusCode ?? 0, msg, corpo);
}

/** O que um erro deixa no app.log: a recusa de uma conta vem do servidor também com o id no lugar do nome que o dono deu a ela. */
export function noLog(e: Error): string {
  const log = ((e as ErroHttp).corpo as { erro_log?: unknown } | undefined)?.erro_log;
  return typeof log === 'string' ? log : e.message;
}

/** Ninguém respondeu: conexão recusada, prazo, outro programa na porta, ou o servidor saindo (503). */
export const semResposta = (e: Error) =>
  e instanceof ErroHttp ? e.status === 503 : 'code' in e || /^(Timeout|Abort|Syntax)Error$/.test(e.name);

/** O 404 do próprio Go: a rota não existe. O de agente desconhecido traz outra mensagem. */
export const servidorAntigo = (e: unknown) =>
  (e as { status?: number }).status === 404 && /page not found/.test((e as Error).message);

/** Sem corpo é GET; com corpo, POST em JSON. A recusa do servidor vem num erro com status. */
export function pedir<T>(
  destino: Destino,
  rota: string,
  corpo?: object,
  prazoMs = 120000,
  sinal?: AbortSignal,
): Promise<T> {
  const mandar = (chave: string) =>
    new Promise<T>((ok, erro) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: destino.porta,
          path: rota,
          method: corpo ? 'POST' : 'GET',
          headers: { 'X-Compasso-Chave': chave, ...(corpo && { 'Content-Type': 'application/json' }) },
          agent: false,
          signal: AbortSignal.any([AbortSignal.timeout(prazoMs), ...(sinal ? [sinal] : [])]),
        },
        res =>
          lerTexto(res, erro, txt => {
            if (res.statusCode === 204) return ok(undefined as T); // aceito, sem nada a dizer
            if (res.statusCode !== 200) return erro(recusa(res, txt));
            try {
              ok(JSON.parse(txt) as T);
            } catch (e) {
              erro(e as Error);
            }
          }),
      );
      req.on('error', erro);
      req.end(corpo && JSON.stringify(corpo));
    });
  return comChave(destino, mandar);
}

/**
 * Assina o /api/eventos. fechou só vem depois de abriu; antes dele, a falha é erro. navegador: o projeto cujos agentes esta
 * ligação atende no navegador, ou '' se nenhum; é também o que diz ao servidor que esta versão do app sabe atender.
 */
export function escutar(
  porta: number,
  chave: string,
  o: { navegador?: string; abriu(): void; erro(e: Error): void; evento(json: string): void; fechou(): void },
): http.ClientRequest {
  // http.get e não fetch: o fetch do node corta um corpo parado por 5 min
  const headers = { 'X-Compasso-Chave': chave };
  const path = `/api/eventos${o.navegador === undefined ? '' : `?navegador=${encodeURIComponent(o.navegador)}`}`;
  const req = http.get({ host: '127.0.0.1', port: porta, path, headers, agent: false }, res => {
    if (res.statusCode !== 200) return lerTexto(res, o.erro, txt => o.erro(recusa(res, txt)));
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
