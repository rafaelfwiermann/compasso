// O que os arquivos do projeto aberto e da pessoa tentam pôr no lugar da assinatura: pergunta ao servidor quando a tela
// pede. Só lê; quem libera um projeto é a configuração arquivo_manda. Sem Electron aqui.
import { arquivosCobranca, type CobrancaTela } from '../comum/cobranca';
import { chavePasta } from './config';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta } from './pedido';
import type { Servidor } from './servidor';

/** chegou: null se o servidor não tem a rota (antigo). */
export function cobranca(
  servidor: Pick<Servidor, 'pedir'>,
  pasta: string,
  chegou: (c: CobrancaTela | null) => void,
): () => Promise<void> {
  let fila: Promise<void> = Promise.resolve();
  let naFila = false; // vários terminais abrindo juntos pedem uma leitura só

  async function ler(): Promise<CobrancaTela | null> {
    const base = { pasta, chave: chavePasta(pasta), arquivos: [], erro: '' };
    try {
      const r = await servidor.pedir(`/api/cobranca?projeto=${encodeURIComponent(pasta)}`, undefined, 15000);
      return { ...base, arquivos: arquivosCobranca(r) };
    } catch (e) {
      const erro = e as Error;
      if (erro instanceof ErroHttp && erro.status === 404) return null;
      return { ...base, erro: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message) };
    }
  }
  return () => {
    if (naFila) return fila;
    naFila = true;
    return (fila = fila.then(async () => {
      naFila = false;
      chegou(await ler());
    }));
  };
}
