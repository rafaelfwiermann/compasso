// A lista "Skills e MCPs", do lado do app: lê e muda no servidor, um pedido por vez, para várias chaves clicadas em
// seguida não se atropelarem. Sem Electron aqui.
import { extrasRecebidos, type PedidoExtras, type RespostaExtras } from '../comum/extras';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

/** O servidor leva até 20 s para perguntar ao Claude o que ele tem. */
const PRAZO = 25000;

/** responder(null): o servidor não tem a rota (antigo). */
export function extras(servidor: Pick<Servidor, 'pedir' | 'ws'>, responder: (r: RespostaExtras | null) => void) {
  let fila: Promise<void> = Promise.resolve();

  function mandar(p: PedidoExtras): Promise<unknown> {
    const ws = servidor.ws(); // '' (a Home): só o que é da pessoa
    if (p.tipo === 'mudar')
      return servidor.pedir('/api/extras', { ws, tipo: p.item, nome: p.nome, [p.campo]: p.valor }, PRAZO);
    const q = new URLSearchParams({ ...(ws && { ws }), ...(p.atualizar && { atualizar: '1' }) }).toString();
    return servidor.pedir(`/api/extras${q && `?${q}`}`, undefined, PRAZO);
  }

  async function atender(p: PedidoExtras): Promise<RespostaExtras | null> {
    try {
      return { pedido: p, ok: extrasRecebidos(await mandar(p)) };
    } catch (e) {
      if (servidorAntigo(e)) return null;
      const erro = e as Error;
      return { pedido: p, erro: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message) };
    }
  }
  return (p: PedidoExtras) => (fila = fila.then(async () => responder(await atender(p))));
}
