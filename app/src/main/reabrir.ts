// "Reabrir" de vários, da faixa dos que fecharam (renderer/caidos.ts): o servidor só abre quem a fila deixaria abrir. Ao
// contrário do clique num agente, o que não abre não vira recado nem falha: o motivo volta para a faixa. Sem Electron aqui.
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { semResposta } from './pedido';
import type { Servidor } from './servidor';

/** Por que não abriu; '' se o servidor aceitou. */
export async function reabrirNaVez(servidor: Pick<Servidor, 'pedir' | 'alvo'>, id: string): Promise<string> {
  try {
    await servidor.pedir('/api/ajudante/reabrir', { ...servidor.alvo(id), na_vez: true }, 30000);
    return '';
  } catch (e) {
    const erro = e as Error;
    return semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message);
  }
}
