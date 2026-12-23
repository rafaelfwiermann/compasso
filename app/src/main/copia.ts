// "Copiar a conversa": o servidor monta o texto e ele vai daqui direto para a área de transferência. Não passa pela página,
// que travaria com uma conversa grande. Sem Electron aqui: testado em node puro (test/recomeco.test.ts).
import type { ParaRenderer } from '../comum/ipc';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { semResposta, servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

interface Opcoes {
  servidor: Pick<Servidor, 'pedir' | 'alvo' | 'ws'>;
  /** A conversa do Claude avulso ('' se ainda não há); undefined: o terminal é de um agente. */
  avulso(id: string): string | undefined;
  /** false: o Windows não deixou. */
  escrever(texto: string): Promise<boolean>;
  responder(...a: ParaRenderer['conversa-copiada']): void;
}

const VAZIA = 'Ainda não há conversa para copiar.';

export function copiador({ servidor, avulso, escrever, responder }: Opcoes) {
  async function copiar(id: string, ferramentas: boolean): Promise<string> {
    const sessao = avulso(id);
    if (sessao === '') return VAZIA;
    const q = new URLSearchParams({ ws: servidor.ws(), ferramentas: ferramentas ? '1' : '' });
    if (sessao) q.set('sessao', sessao);
    else q.set('agente', String(servidor.alvo(id).agente));
    const { texto } = await servidor.pedir<{ texto: string }>(`/api/conversa/texto?${q}`, undefined, 60000);
    if (!texto) return VAZIA;
    return (await escrever(texto)) ? '' : 'Não copiei: o Windows não liberou a área de transferência. Tente de novo.';
  }
  return async (id: string, ferramentas: boolean): Promise<void> => {
    try {
      responder(id, await copiar(id, ferramentas));
    } catch (e) {
      const erro = e as Error;
      const motivo = semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message);
      responder(
        id,
        servidorAntigo(erro) ? 'Para copiar a conversa, feche e abra o compasso.' : `Não copiei. ${motivo}`,
      );
    }
  };
}
