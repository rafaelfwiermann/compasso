// A chave do Groq, do lado do app: lê, grava, apaga e testa no servidor. A chave só passa por aqui: não é guardada, não vai
// para o log, e sai da mensagem de erro, se vier nela. Sem Electron aqui.
import { chaveRecebida, type PedidoVoz, type RespostaVoz } from '../comum/voz';
import { semAChave, semSegredo } from './falhas';
import { servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

export const PAGINA_DITADO_CLAUDE = 'https://code.claude.com/docs/en/voice-dictation';

/** responder(null): o servidor não tem a rota (antigo). abrir: o navegador do computador. */
export function voz(
  servidor: Pick<Servidor, 'pedir'>,
  responder: (r: RespostaVoz | null) => void,
  abrir: (endereco: string) => void,
) {
  // em fila: testar logo depois de gravar testa a chave nova
  let fila: Promise<void> = Promise.resolve();

  async function atender(p: Exclude<PedidoVoz, { tipo: 'ajuda' }>): Promise<RespostaVoz | null> {
    const de = { pedido: p.tipo };
    try {
      if (p.tipo === 'testar') {
        // o servidor espera o Groq por até 30 s
        const r = await servidor.pedir<{ ok?: unknown; motivo?: unknown }>('/api/voz/chave/testar', {}, 45000);
        return { ...de, teste: { ok: r?.ok === true, motivo: semSegredo(String(r?.motivo ?? '')) } };
      }
      const r =
        p.tipo === 'ler'
          ? await servidor.pedir('/api/voz', undefined, 5000)
          : p.tipo === 'gravar'
            ? await servidor.pedir('/api/voz/chave', { chave: p.chave }, 10000)
            : await servidor.pedir('/api/voz/chave/apagar', {}, 10000);
      return { ...de, ok: chaveRecebida(r) };
    } catch (e) {
      if (servidorAntigo(e)) return null;
      return { ...de, erro: semAChave(e as Error, p.tipo === 'gravar' ? p.chave : '') };
    }
  }
  return (p: PedidoVoz) => {
    if (p.tipo === 'ajuda') {
      abrir(PAGINA_DITADO_CLAUDE); // fora da fila: não espera o teste da chave
      return Promise.resolve();
    }
    return (fila = fila.then(async () => responder(await atender(p))));
  };
}
