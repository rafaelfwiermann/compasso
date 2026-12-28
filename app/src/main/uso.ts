// Os limites das contas, do lado do app: busca no servidor quando ele avisa que mudou e pede a leitura do botão de
// atualizar. A tela só recebe. Sem Electron aqui.
import { usoTela, type UsoTela } from '../comum/uso';
import { SEM_RESPOSTA } from './falhas';
import { ErroHttp, noLog, semResposta } from './pedido';
import type { Servidor } from './servidor';

interface Saida {
  /** null: o servidor não tem a rota (antigo). */
  uso(u: UsoTela | null): void;
  erro(mensagem: string): void;
}

export function limites(servidor: Pick<Servidor, 'pedir'>, saida: Saida) {
  let ultimo: UsoTela | null = null;
  // em fila: a resposta velha não passa por cima da nova
  let fila: Promise<void> = Promise.resolve();

  async function buscar(atualizar: boolean): Promise<void> {
    try {
      ultimo = usoTela(await servidor.pedir(atualizar ? '/api/uso/ler' : '/api/uso', atualizar ? {} : undefined, 5000));
    } catch (e) {
      const erro = e as Error;
      if (erro instanceof ErroHttp && erro.status === 404) ultimo = null;
      else {
        console.error(`[uso] ${noLog(erro)}`);
        if (!atualizar) return; // fora do ar, a caixinha do servidor já diz; ao voltar, ele é lido de novo
        saida.erro(semResposta(erro) ? SEM_RESPOSTA : `Não atualizei os limites: ${erro.message}`);
      }
    }
    saida.uso(ultimo); // também depois da falha: solta o botão que espera
  }
  const pedir = (atualizar: boolean) => (fila = fila.then(() => buscar(atualizar)));
  return { ler: () => pedir(false), atualizar: () => pedir(true) };
}
