// O guarda da rede de um agente: um SOCKS5 só dele, em 127.0.0.1, por onde o Chromium faz toda conexão. O nome é resolvido uma
// vez, o IP é conferido e é nele que se conecta: não sobra instante para o nome mudar entre a conferência e a conexão, nem no
// WebSocket, que o Electron não deixa ver. Sem Electron.
import { createServer, type Socket, connect, isIP } from 'net';

interface Opcoes {
  /** Os IPs do nome; erro ou lista vazia: não existe. */
  ips(host: string): Promise<string[]>;
  /** Destes IPs, em quais pode conectar; nenhum: barrado. */
  podem(host: string, porta: number, ips: string[]): string[];
}
export interface Guarda {
  porta: number;
  /** O erro do Chromium que este host teria tido sem o guarda, que os troca todos por um de SOCKS; undefined: não falhou. */
  falha(host: string): number | undefined;
  fechar(): void;
}

const CONECTAR_MS = 20_000;
const [BARRADO, SEM_NOME, NINGUEM, DEMOROU] = [-20, -105, -102, -118];
const MAX_PEDIDO = 262; // o maior pedido que o SOCKS5 permite

/** O pedido de conexão do SOCKS5. undefined: ainda não chegou inteiro; null: não é um. Pura. */
export function lerPedido(b: Buffer): { host: string; porta: number } | null | undefined {
  if (b.length < 5) return undefined;
  if (b[0] !== 5 || b[1] !== 1) return null;
  const tamanho = { 1: 4, 3: b[4] + 1, 4: 16 }[b[3]];
  if (!tamanho) return null;
  if (b.length < 4 + tamanho + 2) return undefined;
  const e = b.subarray(4, 4 + tamanho);
  const grupos = () => Array.from({ length: 8 }, (_, i) => e.readUInt16BE(i * 2).toString(16));
  const host = b[3] === 1 ? e.join('.') : b[3] === 4 ? grupos().join(':') : e.subarray(1).toString('latin1');
  return { host, porta: b.readUInt16BE(4 + tamanho) };
}

export async function abrirGuarda(o: Opcoes): Promise<Guarda> {
  const abertos = new Set<Socket>();
  const falhas = new Map<string, number>();
  const guardar = (s: Socket) => {
    abertos.add(s);
    s.on('error', () => s.destroy());
    s.on('close', () => abertos.delete(s));
  };

  async function atender(c: Socket, host: string, porta: number): Promise<void> {
    const negar = (codigo: number) => {
      falhas.set(host, codigo);
      c.end(Buffer.from([5, codigo === SEM_NOME ? 4 : 2, 0, 1, 0, 0, 0, 0, 0, 0]));
    };
    const ips = isIP(host) ? [host] : await o.ips(host).catch(() => []);
    if (!ips.length) return negar(SEM_NOME);
    const podem = o.podem(host, porta, ips);
    if (!podem.length) return negar(BARRADO);
    if (c.destroyed) return;
    const s = connect({
      host: podem[0],
      port: porta,
      noDelay: true,
      ...(podem.length > 1 && {
        host, // com o lookup daqui, o nome não é resolvido de novo
        lookup: (_h, _o, ok) =>
          ok(
            null,
            podem.map(address => ({ address, family: isIP(address) })),
          ),
        autoSelectFamily: true,
        autoSelectFamilyAttemptTimeout: 3000,
      }),
    });
    guardar(s);
    const relogio = setTimeout(() => {
      s.destroy();
      negar(DEMOROU);
    }, CONECTAR_MS);
    let ligou = false;
    s.once('connect', () => {
      ligou = true;
      clearTimeout(relogio);
      falhas.delete(host);
      c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      c.pipe(s).pipe(c);
    });
    s.once('error', () => {
      if (!ligou) negar(NINGUEM);
    });
    s.once('close', comErro => {
      clearTimeout(relogio);
      if (ligou && comErro) c.destroy(); // sem erro, o pipe encerra depois de entregar o que falta
    });
    c.once('close', () => s.destroy());
  }

  const servidor = createServer({ noDelay: true }, c => {
    guardar(c);
    let lido = Buffer.alloc(0);
    let ola = false;
    const ler = (d: Buffer) => {
      lido = Buffer.concat([lido, d]);
      if (!ola) {
        if (lido.length < 2 || lido.length < 2 + lido[1]) return;
        if (lido[0] !== 5) return void c.destroy();
        lido = lido.subarray(2 + lido[1]);
        ola = true;
        c.write(Buffer.from([5, 0]));
      }
      const p = lerPedido(lido);
      if (p === null || (!p && lido.length > MAX_PEDIDO)) return void c.destroy();
      if (!p) return;
      c.off('data', ler);
      c.pause();
      void atender(c, p.host, p.porta);
    };
    c.on('data', ler);
  });
  servidor.on('error', e => console.error(`[navegador] guarda dos agentes: ${(e as NodeJS.ErrnoException).code}`));
  await new Promise<void>((ok, erro) => {
    servidor.once('error', erro);
    servidor.listen(0, '127.0.0.1', ok);
  });
  return {
    porta: (servidor.address() as { port: number }).port,
    falha: host => falhas.get(host),
    fechar: () => {
      servidor.close();
      for (const s of [...abertos]) s.destroy();
    },
  };
}
