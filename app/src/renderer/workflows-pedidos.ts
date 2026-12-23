// Os pedidos dos workflows ao lado principal, cada um com a resposta dele. Script comum (sem import).
type PedidoWorkflows = import('../comum/workflows').PedidoWorkflows;
type RespostaWorkflows = import('../comum/workflows').RespostaWorkflows;
type PedirWorkflows = (p: PedidoWorkflows) => Promise<RespostaWorkflows>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const PedidosWorkflows = {
  /** Sem resposta no prazo (lado principal antigo) ou sem o canal (preload antigo), vale null: não há workflows. */
  criar(ponte: Pick<import('../comum/ipc').Ponte, 'workflows' | 'aoWorkflows'>, prazoMs = 30000): PedirWorkflows {
    const esperando = new Map<number, (r: RespostaWorkflows) => void>();
    let ultimo = 0;
    ponte.aoWorkflows?.((n, r) => {
      esperando.get(n)?.(r);
      esperando.delete(n);
    });
    return p =>
      new Promise(ok => {
        if (!ponte.workflows) return ok(null);
        const n = (ultimo = Math.max(Date.now(), ultimo + 1)); // não se repete, nem depois da recarga da tela
        const prazo = setTimeout(() => {
          esperando.delete(n);
          ok(null);
        }, prazoMs);
        esperando.set(n, r => {
          clearTimeout(prazo);
          ok(r);
        });
        ponte.workflows(n, p);
      });
  },
  /** Por que o pedido não foi feito; '' se foi. */
  recusa: (r: RespostaWorkflows) => (!r ? 'Nada respondeu: feche e abra o compasso.' : 'erro' in r ? r.erro : ''),
};
