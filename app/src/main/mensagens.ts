// As mensagens automáticas, do lado do app: lê do servidor a pedido da tela. Sem Electron aqui.
import { mensagensRecebidas, type RespostaMensagens } from '../comum/mensagens';
import { SEM_RESPOSTA } from './falhas';
import { semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

/** responder(null): o servidor não tem a rota (antigo). */
export function mensagens(servidor: Pick<Servidor, 'pedir'>, responder: (r: RespostaMensagens | null) => void) {
  return async () => {
    try {
      responder(mensagensRecebidas(await servidor.pedir('/api/mensagens', undefined, 5000)));
    } catch (e) {
      if (servidorAntigo(e)) return responder(null);
      responder({ erro: semResposta(e as Error) ? SEM_RESPOSTA : (e as Error).message });
    }
  };
}
