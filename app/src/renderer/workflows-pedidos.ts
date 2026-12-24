// Os pedidos dos workflows ao lado principal, cada um com a resposta dele. Script comum (sem import), depois de
// pedidos-numerados.js.
type PedidoWorkflows = import('../comum/workflows').PedidoWorkflows;
type RespostaWorkflows = import('../comum/workflows').RespostaWorkflows;
type PedirWorkflows = (p: PedidoWorkflows) => Promise<RespostaWorkflows>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const PedidosWorkflows = {
  /** null: não há workflows. */
  criar: (ponte: Pick<import('../comum/ipc').Ponte, 'workflows' | 'aoWorkflows'>, prazoMs = 30000): PedirWorkflows =>
    PedidosNumerados.criar(ponte.workflows, ponte.aoWorkflows, prazoMs),
  recusa: PedidosNumerados.recusa,
};
