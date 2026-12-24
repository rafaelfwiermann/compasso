// A memória entre conversas, do lado do app: pergunta o estado ao servidor, pede para tentar de novo e abre a pasta dela.
// A tela não manda caminho nenhum: só se abre a pasta que o servidor acabou de informar. Sem Electron aqui.
import * as fs from 'fs';
import type { ParaMain, ParaRenderer } from '../comum/ipc';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta } from './pedido';
import type { Servidor } from './servidor';

interface Saida {
  estado(e: ParaRenderer['memoria'][0]): void;
  /** Devolve '' ou por que não abriu (shell.openPath). */
  abrir(pasta: string): Promise<string>;
  erro(mensagem: string): void;
}

/** Só pasta que existe, em disco local: o openPath executaria um arquivo, e caminho de rede leva a senha do Windows. */
export function pastaValida(p: unknown): p is string {
  if (typeof p !== 'string' || !/^[a-z]:[\\/]/i.test(p)) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function memoria(servidor: Pick<Servidor, 'pedir' | 'ws'>, saida: Saida) {
  let vez = 0;
  let ocupado: '' | 'ler' | 'tentar' = '';

  /** null: servidor antigo, sem a rota. */
  async function perguntar(tentar: boolean) {
    const ws = servidor.ws();
    const rota = `/api/memoria${tentar ? '/tentar' : ''}${ws && `?ws=${encodeURIComponent(ws)}`}`;
    try {
      // o "tentar" espera até 8 s no servidor
      const r = await servidor.pedir<Record<string, unknown>>(rota, tentar ? {} : undefined, tentar ? 20000 : 5000);
      return {
        modo: String(r.modo ?? ''),
        motivo: String(r.motivo ?? ''),
        aviso: String(r.aviso ?? ''),
        pasta: r.pasta,
      };
    } catch (e) {
      if (e instanceof ErroHttp && e.status === 404) return null;
      const erro = e as Error;
      return { modo: '', motivo: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message), aviso: '', pasta: '' };
    }
  }

  async function abrirPasta(): Promise<void> {
    const r = await perguntar(false);
    if (r?.modo !== 'nossa' && r?.modo !== 'parada')
      return saida.erro(r?.motivo || 'A pasta da memória não está disponível agora.');
    if (!pastaValida(r.pasta))
      return saida.erro('A pasta da memória ainda não existe. Ela é criada quando a memória abre.');
    const falha = await saida.abrir(r.pasta);
    if (falha) saida.erro(`Não abri a pasta da memória: ${falha}`);
  }

  return async (pedido: ParaMain['memoria'][0]): Promise<void> => {
    if (pedido === 'pasta') return abrirPasta();
    // uma leitura por vez; o "tentar" passa na frente, e a leitura velha não vale mais
    if (ocupado === 'tentar' || (pedido === 'ler' && ocupado)) return;
    const minha = ++vez;
    ocupado = pedido;
    const r = await perguntar(pedido === 'tentar');
    if (minha !== vez) return;
    ocupado = '';
    saida.estado(r && { modo: r.modo, motivo: r.motivo, ...(r.aviso && { aviso: r.aviso }) });
  };
}
