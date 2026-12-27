// Os times, do lado do app: lê, grava, apaga, desfaz e responde às propostas no servidor. Sem Electron aqui.
import {
  chaveGravada,
  lugarDoErro,
  timeDaMissaoRecebido,
  timesRecebidos,
  type PedidoTimes,
  type RespostaTimes,
} from '../comum/times';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

/** n identifica o pedido na resposta. null: o servidor não tem a rota (antigo). */
export function times(servidor: Pick<Servidor, 'pedir' | 'ws'>, responder: (n: number, r: RespostaTimes) => void) {
  async function mandar(p: PedidoTimes): Promise<RespostaTimes> {
    const ws = servidor.ws();
    const rota = (nome = '') => `/api/times${nome}${ws && `?ws=${encodeURIComponent(ws)}`}`;
    if (p.tipo === 'ler') return { lista: timesRecebidos(await servidor.pedir(rota(), undefined, 10000)) };
    if (p.tipo === 'de-missao') {
      const rota = `/api/times/de-missao?ws=${encodeURIComponent(ws)}&missao=${p.missao}`;
      return { daMissao: timeDaMissaoRecebido(await servidor.pedir(rota, undefined, 15000)) };
    }
    if (p.tipo === 'gravar') {
      const { chave, versao, time } = p;
      return { gravado: chaveGravada(await servidor.pedir(rota(), { chave, versao, time }, 15000)) };
    }
    if (p.tipo === 'proposta') {
      const { chave, versao, versaoAtual, ok, resposta } = p;
      await servidor.pedir(rota('/proposta'), { chave, versao, versao_atual: versaoAtual, ok, resposta }, 15000);
    } else {
      const { tipo, chave, versao } = p;
      await servidor.pedir(rota(`/${tipo}`), { chave, versao }, 15000);
    }
    return { feito: true };
  }

  return async (n: number, p: PedidoTimes) => {
    let r: RespostaTimes;
    try {
      r = await mandar(p);
    } catch (e) {
      const erro = e as Error;
      r = servidorAntigo(e)
        ? null
        : {
            erro: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message),
            mudou: erro instanceof ErroHttp && erro.status === 409,
            ...(erro instanceof ErroHttp && lugarDoErro(erro.corpo)),
          };
    }
    responder(n, r);
  };
}
