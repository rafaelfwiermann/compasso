// Os workflows, do lado do app: lê, grava, apaga, desfaz e responde às propostas e às pausas no servidor. Sem Electron aqui.
import {
  copiasDoWorkflow,
  listaRecebida,
  nomeGravado,
  problemas,
  type PedidoWorkflows,
  type RespostaWorkflows,
} from '../comum/workflows';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

/** n identifica o pedido na resposta. null: o servidor não tem a rota (antigo). */
export function workflows(
  servidor: Pick<Servidor, 'pedir' | 'ws'>,
  responder: (n: number, r: RespostaWorkflows) => void,
) {
  async function mandar(p: PedidoWorkflows): Promise<RespostaWorkflows> {
    const ws = servidor.ws();
    const rota = (nome: string, mais: Record<string, string> = {}) => {
      const q = new URLSearchParams({ ...(ws && { ws }), ...mais }).toString();
      return `/api/workflows${nome}${q && `?${q}`}`;
    };
    if (p.tipo === 'ler') {
      const [itens, propostas] = await Promise.all([
        servidor.pedir(rota(''), undefined, 10000),
        servidor.pedir(rota('/propostas'), undefined, 10000),
      ]);
      return { lista: listaRecebida(itens, propostas) };
    }
    if (p.tipo === 'historico') {
      const { origem, nome } = p;
      return { copias: copiasDoWorkflow(await servidor.pedir(rota('/historico', { origem, nome }), undefined, 10000)) };
    }
    if (p.tipo === 'gravar') {
      const { origem, nome, versao } = p;
      const corpo = { origem, nome, versao, ...('texto' in p ? { texto: p.texto } : { workflow: p.workflow }) };
      return { gravado: nomeGravado(await servidor.pedir(rota(''), corpo, 15000)) };
    }
    if (p.tipo === 'pergunta') {
      const { missao, codigo, ok, resposta } = p;
      await servidor.pedir('/api/pergunta/ok', { ws, missao, codigo, ok, resposta }, 15000);
    } else if (p.tipo === 'proposta') {
      const { origem, nome, versao, versaoAtual, ok, resposta } = p;
      const corpo = { origem, nome, versao, versao_atual: versaoAtual, ok, resposta };
      await servidor.pedir(rota('/proposta'), corpo, 15000);
    } else {
      const { tipo, ...corpo } = p;
      await servidor.pedir(rota(`/${tipo}`), corpo, 15000);
    }
    return { feito: true };
  }

  /** Onde está cada erro do texto que se quis gravar, se o servidor disse. */
  const lugares = (e: unknown) => {
    const ps = e instanceof ErroHttp ? problemas((e.corpo as { problemas?: unknown } | undefined)?.problemas) : [];
    return ps.length > 0 && { problemas: ps };
  };

  return async (n: number, p: PedidoWorkflows) => {
    let r: RespostaWorkflows;
    try {
      r = await mandar(p);
    } catch (e) {
      const erro = e as Error;
      r = servidorAntigo(e)
        ? null
        : {
            erro: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message),
            mudou: erro instanceof ErroHttp && erro.status === 409,
            ...lugares(e),
          };
    }
    responder(n, r);
  };
}
