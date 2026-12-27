// Arquivar missão, no lado principal: saber se o servidor tem a rota e pedir a ele. A árvore nova chega pelo evento
// "missao" que o servidor manda. A mesma sonda diz se ele sabe pausar. Sem Electron aqui.
import { SEM_RESPOSTA } from './falhas';
import { semResposta } from './pedido';
import type { Servidor } from './servidor';

const ROTA = '/api/missao/arquivar';

/** Numa rota só de POST, ao GET o servidor que a tem responde 405, e o antigo, 404. Sem resposta: não tem. */
const temRota = (servidor: Pick<Servidor, 'pedir'>, rota: string) =>
  servidor.pedir(rota, undefined, 5000).then(
    () => false,
    e => (e as { status?: number }).status === 405,
  );
export const temArquivar = (servidor: Pick<Servidor, 'pedir'>) => temRota(servidor, ROTA);
export const temPausa = (servidor: Pick<Servidor, 'pedir'>) => temRota(servidor, '/api/agente/continuar');

/** arquivar false traz de volta. A recusa vai ao dono com a frase do servidor. */
export const arquivador =
  (servidor: Pick<Servidor, 'pedir' | 'ws'>, erro: (mensagem: string) => void) =>
  async (missao: string, arquivar: boolean) => {
    try {
      await servidor.pedir(ROTA, { ws: servidor.ws(), missao, arquivar }, 15000);
    } catch (e) {
      erro(semResposta(e as Error) ? SEM_RESPOSTA : (e as Error).message);
    }
  };
