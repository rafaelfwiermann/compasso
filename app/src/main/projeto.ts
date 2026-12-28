// O conjunto de um projeto aberto: os terminais, os avulsos, o lado dele no servidor, a conversa e o que a página dele pede.
// Um por projeto, sem nada em comum com o dos outros além do que é de todos (gerais.ts). Sem Electron aqui.
import type { EstadoTela } from '../comum/ipc';
import { arquivador } from './arquivar';
import { ligarArquivos, type Windows } from './arquivos';
import { Avulsos, soPadrao } from './avulsos';
import { cobranca } from './cobranca';
import { ligarCodigo } from './codigo';
import { Conversa } from './conversa';
import { copiador } from './copia';
import { Escrevendo } from './escrevendo';
import { idPainel } from './estado';
import { Falhas } from './falhas';
import type { Gerais } from './gerais';
import { imagens } from './imagens';
import { Janelas, type OpcoesJanelas } from './janelas';
import type { NavegadorDoProjeto } from './navegador-pedidos';
import type { Pagina } from './pagina';
import { Pausa } from './pausa';
import { noLog, servidorAntigo, type Destino } from './pedido';
import { Recomeco } from './recomeco';
import { Servidor } from './servidor';
import { Terminais } from './terminais';
import { chamarMembro, comecarComTime } from './time-comecar';

interface Opcoes extends Destino, OpcoesJanelas {
  ws: string;
  nome: string;
  /** A pasta. */
  caminho: string;
  pagina: Pagina;
  gerais: Gerais;
  versao: string;
  /** Sobe o servidor ("nucleo subir"). */
  subir(): Promise<void>;
  /** Põe na área de transferência; false: o Windows não deixou. */
  copiar(texto: string): Promise<boolean>;
  /** Um processo abriu ou saiu, ou o estado mudou. */
  mudou(): void;
  /** "Mostrar na pasta" e o link de um .md. */
  windows?: Windows;
  /** A janela e a página deste projeto estão à vista; sem isto, sempre. */
  aVista?(): boolean;
  /** As abas dos agentes no navegador embutido. */
  navegador?: NavegadorDoProjeto;
}

/** O que abrir. missao '' com retomar: a última usada. */
export interface Partida {
  missao: string;
  /** Abre o orquestrador da missão; senão, só a mostra. */
  retomar: boolean;
  doZero?: boolean;
  /** O --retomar da linha de comando. */
  conversa?: boolean;
}

export class Projeto {
  readonly ws: string;
  readonly nome: string;
  readonly caminho: string;
  readonly pagina: Pagina;
  /** A página e as janelas próprias dos terminais dela. */
  readonly janelas: Janelas;
  /** O último mandado à tela. */
  estado?: EstadoTela;
  /** Fechando: resolve quando o último processo sair. */
  saindo?: Promise<void>;
  private terminais: Terminais;
  private avulsos: Avulsos;
  private servidor: Servidor;
  private conversa: Conversa;
  private relogio: NodeJS.Timeout;
  private arquivos: ReturnType<typeof ligarArquivos>;

  constructor(private o: Opcoes) {
    const { pagina, caminho, gerais } = o;
    const janelas = (this.janelas = new Janelas(pagina, o));
    const { enviar, receber } = janelas;
    [this.ws, this.nome, this.caminho, this.pagina] = [o.ws, o.nome, caminho, pagina];
    const erro = (mensagem: string) => enviar('erro', mensagem);
    const falhas = new Falhas(f => enviar('falhas', f));
    receber('falha-tentar', chave => void falhas.tentar(chave));
    receber('falha-fechar', chave => falhas.fechar(chave));

    const terminais: Terminais = (this.terminais = new Terminais(janelas, {
      digitou: (id, d) => {
        conversa.digitou(id, d);
        escrevendo.digitou(id, d);
        servidor.digitou(id, d);
      },
      mostrou: (id, d) => conversa.mostrou(id, d),
      recomeca: (id, c) => {
        const agente = Number(id.slice(id.lastIndexOf('-') + 1));
        if (id === idPainel(o.ws, agente)) o.navegador?.acabou(agente); // o avulso também acaba em número
        return recomeco.saiu(id, c) || pausa.saiu(id, c);
      },
      saiu: (id, c) => {
        avulsos.saiu(id, c);
        return servidor.saiu(id, c);
      },
      mudou: () => o.mudou(),
    }));
    const { ptys } = terminais;
    const bases = (id: string) => [ptys.pasta(id), caminho];
    this.arquivos = ligarArquivos({ receber, enviar, bases, raiz: caminho, windows: o.windows });
    const ajudantes = (missao: string) =>
      (this.estado?.missoes.find(m => m.codigo === missao)?.agentes ?? []).flatMap(a => {
        const pasta = a.papel === 'ajudante' && ptys.vivos().includes(a.id) ? ptys.pasta(a.id) : undefined;
        return pasta ? [{ codigo: a.codigo, pasta }] : [];
      });
    ligarCodigo({ receber, enviar, projeto: caminho, ajudantes, aVista: o.aVista });
    const avulsos: Avulsos = (this.avulsos = new Avulsos({
      pasta: caminho,
      ptys,
      falhas,
      estado: e => {
        this.estado = e;
        enviar('estado', { ...e, versao: o.versao, janelas: true });
        o.mudou();
      },
      aba: (id, titulo, missao) => enviar('aba-abrir', id, titulo, missao),
      dados: (id, d) => enviar('pty-dados', id, d),
      saiu: (id, c) => enviar('pty-saiu', id, c),
      tirar: id => janelas.tela.tirar(id),
      erro,
      modo: async (p, doMenu) => (await servidor.modoAvulso(p, doMenu, gerais.contas)) ?? soPadrao(p),
      abriuCodex: () => void this.contarCodex(),
      shell: () => gerais.terminalComum,
    }));
    const servidor: Servidor = (this.servidor = new Servidor({
      ws: o.ws,
      porta: o.porta,
      chave: o.chave,
      ptys,
      falhas,
      subir: o.subir,
      aba: (id, titulo, missao) => enviar('aba-abrir', id, titulo, missao),
      erro: (mensagem, doLog = mensagem) => {
        console.error(`[servidor] ${doLog}`);
        erro(mensagem);
      },
      aviso: (id, texto) => enviar('pty-dados', id, `\r\n[${texto}]\r\n`),
      estado: e => {
        conversa.estado(e);
        escrevendo.estado(e);
        recomeco.estado(e);
        pausa.estado(e);
        avulsos.estado(e);
      },
      config: c => gerais.configurou(c),
      assinou: () => {
        o.navegador?.religou();
        void this.contarCodex();
      },
      navegador: o.navegador && (e => o.navegador!.evento(e)),
    }));
    o.navegador?.ligar(r => servidor.pedir('/api/navegador/resposta', r, 10000));
    const conversa: Conversa = (this.conversa = new Conversa({
      ptys,
      servidor,
      enviar,
      ficouNoTerminal: id => escrevendo.tocou(id),
      acordar: id => pausa.acordar(id),
    }));
    const pausa: Pausa = new Pausa({
      servidor,
      terminais,
      conversa,
      ptys,
      responder: (...a) => enviar('pausa', ...a),
      mostrarSaida: (id, c) => enviar('pty-saiu', id, c),
    });
    receber('agente-pausa', (id, acao) => void pausa.pedir(id, acao));
    const escrevendo: Escrevendo = new Escrevendo({ terminal: id => conversa.porEnviar(id), servidor });
    const recomeco: Recomeco = new Recomeco({
      servidor,
      avulsos,
      ptys,
      caiu: (id, c) => terminais.caiu(id, c),
      mostrarSaida: (id, c) => enviar('pty-saiu', id, c),
      erro,
    });
    this.relogio = setInterval(() => escrevendo.passo(), 1000);
    gerais.ligar(pagina, {
      servidor,
      config: c => escrevendo.config(c, x => enviar('config', x)),
      comandoIa: (...a) => avulsos.comandoIa(...a),
      naConta: conta =>
        avulsos.naConta(conta).map(({ id, titulo }) => ({
          ...{ ws: o.ws, id, nome: `${titulo} (${o.nome})` },
          fechar: () => avulsos.fechar(id),
        })),
    });
    terminais.abrirPty = (id, cols, rows) => void servidor.abrirPty(id, cols, rows);
    this.receberConversa(escrevendo, recomeco);
    this.receberMissoes();
  }

  /** Diz ao servidor quais Codex estão abertos: é deles que ele lê o limite a cada resposta. */
  private async contarCodex(): Promise<void> {
    const pids = this.avulsos.codexAbertos();
    if (!pids.length) return;
    try {
      await this.servidor.pedir('/api/ia/codex/abertos', { projeto: this.caminho, pids }, 10000);
    } catch (e) {
      // sem ele, vale a leitura de tempos em tempos; fora do ar, a lista vai de novo quando ele voltar
      if (!servidorAntigo(e)) console.error(`[codex] limites: ${noLog(e as Error)}`);
    }
  }

  private receberConversa(escrevendo: Escrevendo, recomeco: Recomeco): void {
    const { servidor, avulsos, conversa } = this;
    const { enviar, receber } = this.janelas;
    receber('conversa-rascunho', (missao, tem) => escrevendo.caixa(missao, tem));
    receber('conversa-ver', id => conversa.ver(id));
    receber('conversa-antes', (id, posicao) => void conversa.antigos(id, posicao));
    receber('conversa-fechar', () => conversa.fechar());
    receber('conversa-enviar', (n, id, partes) => void conversa.enviar(n, id, partes));
    receber('conversa-interromper', id => void conversa.interromper(id));
    receber('missao-renomear', (missao, nome) => void conversa.renomear(missao, nome));
    receber('sessao-recomecar', id => void recomeco.pedir(id));
    const copiar = copiador({
      servidor,
      avulso: id => avulsos.conversa(id),
      escrever: texto => this.o.copiar(texto),
      responder: (...a) => enviar('conversa-copiada', ...a),
    });
    receber('conversa-copiar', (id, ferramentas) => void copiar(id, ferramentas));
    const guardarImagens = imagens({
      servidor,
      avulso: id => avulsos.de(id),
      responder: (...a) => enviar('imagens-guardadas', ...a),
    });
    receber('imagens-guardar', (id, lista) => void guardarImagens(id, lista));
  }

  private receberMissoes(): void {
    const { servidor, avulsos } = this;
    const { enviar, receber } = this.janelas;
    receber('missao-abrir', missao => void servidor.abrirMissao(missao));
    receber('missao-criar', (nome, objetivo) => void servidor.criarMissao(nome, objetivo));
    const comTime = comecarComTime(servidor, (n, r) => enviar('missao-time', n, r));
    receber('missao-criar-time', (...a) => void comTime(...a));
    const chamar = chamarMembro(servidor, (n, r) => enviar('membro-chamado', n, r));
    receber('membro-chamar', (...a) => void chamar(...a));
    const arquivar = arquivador(servidor, mensagem => enviar('erro', mensagem));
    receber('missao-arquivar', (missao, sim) => void arquivar(missao, sim));
    receber('agente-reabrir', id => void servidor.reabrir(id));
    receber('agente-fechar', id => void servidor.fechar(id));
    receber('agente-abrir-agora', id => void servidor.abrirAgora(id));
    receber('avulso-abrir', pedido => void avulsos.abrir(pedido));
    receber('avulso-fechar', id => void avulsos.fechar(id));
    const daCobranca = cobranca(servidor, this.caminho, c => enviar('cobranca', c));
    receber('cobranca-ler', () => void daCobranca());
  }

  /** Depois de a página carregar. O que falhar fica na caixinha dela. */
  partir(p: Partida): Promise<void> {
    if (!p.retomar) return this.servidor.mostrar(this.caminho, p.missao);
    return this.servidor.partir(this.caminho, p.missao, !!p.conversa, p.doZero);
  }

  /** Abre ou cria a missão, por código ou nome; a que já está de pé fica como está. */
  async abrirMissao(missao: string): Promise<void> {
    const igual = (a: string) => a.toLowerCase() === missao.toLowerCase();
    if (!this.estado?.missoes.some(m => m.aberta && (igual(m.codigo) || igual(m.nome))))
      await this.servidor.abrirMissao(missao);
  }

  /** Os terminais com processo, com os avulsos. */
  vivos = (): string[] => this.terminais.ptys.vivos();
  avulsosVivos = (): number => this.vivos().filter(Avulsos.dono).length;

  /** Nada mais abre. Quem avisa o servidor é quem chama, antes: ele copia as conversas com os processos de pé. */
  parar(): void {
    clearInterval(this.relogio);
    this.arquivos.parar();
    this.conversa.fechar();
    this.avulsos.encerrar();
    this.servidor.parar();
    this.janelas.fecharTodas();
    this.o.gerais.soltar(this.pagina);
  }

  /** Só os processos deste projeto. */
  encerrar(): Promise<void> {
    return this.terminais.ptys.fecharTodos();
  }

  /** O nome que o Windows mostra na janela. */
  get titulo(): string {
    return `compasso — ${this.caminho}`;
  }
}
