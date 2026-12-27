// Os pedidos dos times ao lado principal, cada um com a resposta dele. Script comum (sem import), depois de
// pedidos-numerados.js.
type PedidoTimes = import('../comum/times').PedidoTimes;
type RespostaTimes = import('../comum/times').RespostaTimes;
type TimeDesta = import('../comum/times').TimeDesta;
type RespostaComeco = import('../comum/times').RespostaComeco;
type ComecarComTime = (nome: string, objetivo: string, time: TimeDesta) => Promise<RespostaComeco>;
type PedirTimes = (p: PedidoTimes) => Promise<RespostaTimes>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const PedidosTimes = {
  /** null: não há times. */
  criar: (ponte: Pick<import('../comum/ipc').Ponte, 'times' | 'aoTimes'>, prazoMs = 30000): PedirTimes =>
    PedidosNumerados.criar(ponte.times, ponte.aoTimes, prazoMs),
  /** A missão nova com um time. O lado principal desiste em 2 min: conferir o Codex abre o programa dele. */
  comecar: (
    ponte: Pick<import('../comum/ipc').Ponte, 'criarMissaoTime' | 'aoMissaoTime'>,
    prazoMs = 130000,
  ): ComecarComTime => {
    const mandar = ponte.criarMissaoTime;
    type Pedido = Parameters<ComecarComTime>;
    const pedir = PedidosNumerados.criar<Pedido, NonNullable<RespostaComeco>>(
      mandar && ((n, p) => mandar(n, ...p)),
      ponte.aoMissaoTime,
      prazoMs,
    );
    return (...p) => pedir(p);
  },
};
