// Começar uma missão com um time, do lado do app: um pedido só ao servidor, que confere tudo antes de criar a missão. A recusa
// volta inteira para o Início, que guardou o pedido e o time escolhido; os membros chegam pelo evento "abrir". Sem Electron aqui.
import { membroDaRecusa, type RespostaComeco, type TimeDesta } from '../comum/times';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta } from './pedido';
import type { Servidor } from './servidor';

/** n identifica o pedido na resposta. */
export const comecarComTime =
  (servidor: Pick<Servidor, 'conectar' | 'abrirOrquestrador'>, responder: (n: number, r: RespostaComeco) => void) =>
  async (n: number, nome: string, objetivo: string, time: TimeDesta) => {
    try {
      await servidor.conectar(); // sem a assinatura de pé, os membros abririam sem ninguém para lhes dar um terminal
      await servidor.abrirOrquestrador({ missao: nome, objetivo, time });
      responder(n, { feito: true });
    } catch (e) {
      const erro = e as Error;
      const http = erro instanceof ErroHttp ? erro : undefined;
      responder(n, {
        erro: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message),
        membro: membroDaRecusa(http?.corpo),
        mudou: http?.status === 409,
      });
    }
  };
