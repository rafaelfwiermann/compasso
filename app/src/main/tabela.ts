// A tabela "Quem faz cada tarefa", do lado do app: lê, grava e desfaz no servidor, e responde à tela já com o histórico.
// Sem Electron aqui.
import { copiasRecebidas, tabelaRecebida, type PedidoTabela, type RespostaTabela } from '../comum/tabela';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

/** responder(null): o servidor não tem a rota (antigo). */
export function tabela(servidor: Pick<Servidor, 'pedir' | 'ws'>, responder: (r: RespostaTabela | null) => void) {
  // em fila: a resposta velha não passa por cima da nova
  let fila: Promise<void> = Promise.resolve();

  function mandar(p: PedidoTabela): Promise<unknown> {
    // com o projeto, valem também as skills e as CLIs dele
    const ws = servidor.ws();
    const q = ws && `?ws=${encodeURIComponent(ws)}`;
    if (p.tipo === 'ler') return servidor.pedir(`/api/tabela${q}`, undefined, 5000);
    if (p.tipo === 'salvar') return servidor.pedir(`/api/tabela${q}`, p.tabela, 10000);
    return servidor.pedir(`/api/tabela/desfazer${q}`, { versao: p.versao, id: p.id }, 10000);
  }

  async function atender(p: PedidoTabela): Promise<RespostaTabela | null> {
    try {
      const r = await mandar(p);
      const copias = (r as { historico?: unknown } | null)?.historico
        ? await servidor.pedir('/api/tabela/historico', undefined, 5000).then(copiasRecebidas, (e: Error) => {
            console.error(`[tabela] histórico: ${e.message}`);
            return null; // a tabela vale sem ele, e a tela diz que ele não veio
          })
        : [];
      return { pedido: p.tipo, ok: tabelaRecebida(r, copias) };
    } catch (e) {
      if (servidorAntigo(e)) return null;
      const erro = e as Error;
      return {
        pedido: p.tipo,
        erro: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message),
        mudou: erro instanceof ErroHttp && erro.status === 409,
      };
    }
  }
  return (p: PedidoTabela) => (fila = fila.then(async () => responder(await atender(p))));
}
