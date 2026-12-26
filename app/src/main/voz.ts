// A voz do lado do app: a chave do Groq (lê, grava, apaga e testa no servidor) e a fala que vira texto. A chave, o áudio e o
// texto só passam por aqui: nada é guardado nem vai para o log, e a chave sai da mensagem de erro, se vier nela. Sem Electron
// aqui.
import {
  chaveRecebida,
  textoFalado,
  type Fala,
  type PedidoVoz,
  type RespostaFala,
  type RespostaVoz,
} from '../comum/voz';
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

/** Um pedido por n; fala null cancela o dele, e o servidor cancela a chamada ao Groq. */
export function transcrever(
  servidor: Pick<Servidor, 'pedir'>,
  responder: (n: number, r: RespostaFala) => void,
): (n: number, fala: Fala | null) => Promise<void> {
  const emCurso = new Map<number, AbortController>();
  return async (n, fala) => {
    emCurso.get(n)?.abort();
    if (!fala) return;
    const cancelar = new AbortController();
    emCurso.set(n, cancelar);
    let r: RespostaFala;
    try {
      const corpo = { audio: Buffer.from(fala.audio).toString('base64'), ms: fala.ms };
      // o servidor espera o Groq por até 30 s
      r = textoFalado(await servidor.pedir('/api/voz/transcrever', corpo, 45000, cancelar.signal));
    } catch {
      r = {
        caso: 'servidor',
        motivo: 'O servidor do compasso não respondeu. A gravação está guardada: tente de novo.',
      };
    }
    emCurso.delete(n);
    if (!cancelar.signal.aborted) responder(n, r);
  };
}
