// Pedidos ao lado principal que levam um número, e cada um com a resposta dele: os workflows e as páginas das IAs. Script
// comum (sem import).

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o workflows-pedidos.js e o renderer.js
const PedidosNumerados = {
  /** Sem resposta no prazo (lado principal antigo) ou sem o canal (preload antigo), vale null. */
  criar<P, R>(
    mandar: ((n: number, p: P) => void) | undefined,
    ouvir: ((f: (n: number, r: R | null) => void) => void) | undefined,
    prazoMs: number,
  ): (p: P) => Promise<R | null> {
    const esperando = new Map<number, (r: R | null) => void>();
    let ultimo = 0;
    ouvir?.((n, r) => {
      esperando.get(n)?.(r);
      esperando.delete(n);
    });
    return p =>
      new Promise(ok => {
        if (!mandar) return ok(null);
        const n = (ultimo = Math.max(Date.now(), ultimo + 1)); // não se repete, nem depois da recarga da tela
        const prazo = setTimeout(() => {
          esperando.delete(n);
          ok(null);
        }, prazoMs);
        esperando.set(n, r => {
          clearTimeout(prazo);
          ok(r);
        });
        mandar(n, p);
      });
  },
  /** Por que o pedido não foi feito; '' se foi. */
  recusa: (r: { erro: string } | object | null) =>
    !r ? 'Nada respondeu: feche e abra o compasso.' : 'erro' in r ? r.erro : '',
};
