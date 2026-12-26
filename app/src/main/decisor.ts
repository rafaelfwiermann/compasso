// As chaves do Jev, do lado do app: lê, grava, apaga e testa no servidor. A chave só passa por aqui: não é guardada, não vai
// para o log, e sai da mensagem de erro, se vier nela. Sem Electron aqui.
import { servicosRecebidos, type PedidoDecisor, type RespostaDecisor } from '../comum/decisor';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

/** responder(null): o servidor não tem a rota (antigo). */
export function decisor(servidor: Pick<Servidor, 'pedir'>, responder: (r: RespostaDecisor | null) => void) {
  // em fila: testar logo depois de gravar testa a chave nova
  let fila: Promise<void> = Promise.resolve();

  async function atender(p: PedidoDecisor): Promise<RespostaDecisor | null> {
    const de = { pedido: p.tipo, servico: p.tipo === 'ler' ? '' : p.servico };
    try {
      if (p.tipo === 'ler')
        return { ...de, ok: servicosRecebidos(await servidor.pedir('/api/decisor', undefined, 5000)) };
      if (p.tipo === 'testar') {
        // o servidor desiste do serviço em 3 s
        const r = await servidor.pedir<{ ok?: unknown; motivo?: unknown }>(
          '/api/decisor/chave/testar',
          { servico: p.servico },
          15000,
        );
        return { ...de, teste: { ok: r?.ok === true, motivo: semSegredo(String(r?.motivo ?? '')) } };
      }
      const r =
        p.tipo === 'gravar'
          ? await servidor.pedir('/api/decisor/chave', { servico: p.servico, chave: p.chave }, 10000)
          : await servidor.pedir('/api/decisor/chave/apagar', { servico: p.servico }, 10000);
      return { ...de, ok: servicosRecebidos(r) };
    } catch (e) {
      if (servidorAntigo(e)) return null;
      const erro = e as Error;
      let texto = semResposta(erro) ? SEM_RESPOSTA : erro.message;
      const chave = p.tipo === 'gravar' ? p.chave.trim() : '';
      if (chave) texto = texto.split(chave).join('[oculto]');
      return { ...de, erro: semSegredo(texto) };
    }
  }
  return (p: PedidoDecisor) => (fila = fila.then(async () => responder(await atender(p))));
}
