// O app sem o servidor: um painel com o Claude Code numa pasta, os avulsos, e a resposta de que o resto não há. É o "npm
// start" de quem mexe na tela, e o autoteste. Sem Electron aqui.
import * as path from 'path';
import type { EstadoTela } from '../comum/ipc';
import { ligarArquivos, type Windows } from './arquivos';
import { Avulsos, lerIas, soAssinatura, soPadrao } from './avulsos';
import { Falhas } from './falhas';
import { arrumarIas } from './ias';
import type { Pagina } from './pagina';
import { Terminais } from './terminais';

const SO_COM_NUCLEO = 'Isto só funciona com o compasso aberto pelo "nucleo app".';

interface Opcoes {
  pagina: Pagina;
  pasta: string;
  /** O executável do Claude Code. */
  claude: string;
  versao: string;
  mudou(): void;
  windows?: Windows;
}

export function semNucleo({ pagina, pasta, claude, versao, mudou, windows }: Opcoes) {
  const { enviar, receber } = pagina;
  let estado: EstadoTela | undefined;
  const falhas = new Falhas(f => enviar('falhas', f));
  receber('falha-tentar', chave => void falhas.tentar(chave));
  receber('falha-fechar', chave => falhas.fechar(chave));
  const terminais: Terminais = new Terminais(pagina, { saiu: (id, c) => void avulsos.saiu(id, c), mudou });
  const { ptys } = terminais;
  const arquivos = ligarArquivos({ receber, enviar, bases: id => [ptys.pasta(id), pasta], raiz: pasta, windows });
  const avulsos: Avulsos = new Avulsos({
    pasta,
    ptys,
    falhas,
    estado: e => {
      estado = e;
      enviar('estado', { ...e, versao });
      mudou();
    },
    aba: (id, titulo, missao) => enviar('aba-abrir', id, titulo, missao),
    dados: (id, d) => enviar('pty-dados', id, d),
    saiu: (id, c) => enviar('pty-saiu', id, c),
    tirar: id => pagina.tela.tirar(id),
    erro: mensagem => enviar('erro', mensagem),
    modo: async p => soPadrao(p),
  });
  receber('avulso-abrir', pedido => void avulsos.abrir(pedido));
  receber('avulso-fechar', id => avulsos.fechar(id));
  receber('ias-ler', () => void lerIas().then(ias => enviar('ias', arrumarIas(ias, null))));
  receber('config-ler', () => enviar('config', null)); // sem núcleo não há onde guardar
  receber('memoria', () => enviar('memoria', null));
  receber('cobranca-ler', () => enviar('cobranca', null));
  receber('tabela', () => enviar('tabela', null));
  receber('decisor', () => enviar('decisor', null));
  receber('mensagens-ler', () => enviar('mensagens', null));
  receber('extras', () => enviar('extras', null));
  receber('voz', () => enviar('voz', null));
  receber('workflows', n => enviar('workflows', n, null));
  receber('times', n => enviar('times', n, null));
  receber('missao-criar-time', n => enviar('missao-time', n, null));
  receber('membro-chamar', n => enviar('membro-chamado', n, { erro: SO_COM_NUCLEO }));
  receber('ia-claude', n => enviar('ia-claude', n, null));
  receber('sessao-recomecar', () => enviar('erro', SO_COM_NUCLEO));
  receber('conversa-copiar', id => enviar('conversa-copiada', id, SO_COM_NUCLEO));
  terminais.abrirPty = (id, cols, rows) => {
    if (Avulsos.dono(id)) return;
    try {
      ptys.abrir(id, claude, ['--settings', soAssinatura()], pasta, cols, rows);
    } catch (e) {
      enviar('pty-dados', id, `\r\n[falha ao abrir ${claude}: ${(e as Error).message}]\r\n`);
      enviar('pty-saiu', id, -1);
    }
  };
  return {
    ptys,
    estado: () => estado,
    /** Depois de a página carregar. */
    abrir(): void {
      enviar('aba-abrir', 'p1', 'claude', 0);
      avulsos.estado({ projeto: path.basename(pasta), caminho: pasta, missoes: [] });
    },
    parar: () => {
      arquivos.parar();
      avulsos.encerrar();
    },
  };
}
