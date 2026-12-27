// Começar uma missão com um time, do lado do app: um pedido só ao servidor, que confere tudo antes de criar a missão. A recusa
// volta inteira para o Início, que guardou o pedido e o time escolhido; os membros chegam pelo evento "abrir". Sem Electron aqui.
import { membroDaRecusa, type RespostaComeco, type TimeDesta } from '../comum/times';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta, servidorAntigo } from './pedido';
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

/** "Chamar" ou "Tentar de novo" num membro: o que ele fez chega pela árvore; a recusa volta com o texto do servidor. */
export const chamarMembro =
  (servidor: Pick<Servidor, 'conectar' | 'pedir' | 'ws'>, responder: (n: number, r: { erro: string }) => void) =>
  async (n: number, missao: string, membro: string) => {
    try {
      await servidor.conectar(); // como no começo: sem a assinatura, ele abriria sem terminal
      await servidor.pedir('/api/time/chamar', { ws: servidor.ws(), missao, membro }, 30000);
      responder(n, { erro: '' });
    } catch (e) {
      const erro = e as Error;
      responder(n, {
        erro: servidorAntigo(e)
          ? 'Este compasso ainda não sabe fazer isso: feche e abra.'
          : semResposta(erro)
            ? SEM_RESPOSTA
            : semSegredo(erro.message),
      });
    }
  };
