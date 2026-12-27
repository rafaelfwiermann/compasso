// Os pedidos dos times ao lado principal, cada um com a resposta dele. Script comum (sem import), depois de
// pedidos-numerados.js.
type PedidoTimes = import('../comum/times').PedidoTimes;
type RespostaTimes = import('../comum/times').RespostaTimes;
type PedirTimes = (p: PedidoTimes) => Promise<RespostaTimes>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const PedidosTimes = {
  /** null: não há times. */
  criar: (ponte: Pick<import('../comum/ipc').Ponte, 'times' | 'aoTimes'>, prazoMs = 30000): PedirTimes =>
    PedidosNumerados.criar(ponte.times, ponte.aoTimes, prazoMs),
};
