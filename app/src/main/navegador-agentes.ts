// As abas dos agentes de um projeto: uma por agente (com a página que está à frente nela), criada no primeiro pedido e apagada quando ele acaba; e o que o painel
// mostra delas. Nenhum pedido diz de que aba fala: vale a de quem o servidor disse que chamou. Daqui o dono assume uma e a
// devolve: enquanto está com ele, o agente dela é recusado.
import type { BrowserWindow, Input } from 'electron';
import type { LugarNavegador } from '../comum/navegador';
import type { EstadoNavegadorAgentes, PedidoNavegadorAgentes } from '../comum/navegador-agentes';
import type { CofreDoAgente } from './cofre-uso';
import { AbaDoAgente } from './navegador-agente';
import { PerfilDoAgente } from './navegador-agente-perfil';
import type { ParaOApp } from './navegador-assumido';
import {
  type AcaoAgente,
  type Args,
  type Freio,
  type NavegadorDoProjeto,
  NO_CONTROLE,
  PedidosNavegador,
  type Quem,
  Recusa,
  type RespostaAgente,
} from './navegador-pedidos';
import type { Alcance } from './navegador-sites';
import type { Pagina } from './pagina';

const MAX_ABAS = 8; // cada uma é um processo, com uns 100 MB
const ESTADO_MS = 50;
const FAZENDO: Record<AcaoAgente, string> = {
  abrir: 'abrindo',
  ler: 'lendo',
  agir: 'mexendo na página',
  foto: 'fotografando',
  fechar: '',
};

/** O que a aba de um agente (navegador-agente.ts) pede ao conjunto. */
export interface DonoDaAba {
  janela: BrowserWindow;
  /** Esta passa a ser a página da aba do agente. */
  aFrente(aba: AbaDoAgente): void;
  atual(): AbaDoAgente | undefined;
  /** Põe o teclado onde o dono o deixou, fora desta página. */
  devolverTeclado(): void;
  /** O dono pôs o teclado nesta página, que ele assumiu. */
  entrou(): void;
  /** Na página assumida, ele teclou o que é do app. */
  atalho(para: ParaOApp, t: Input): void;
  /** Algo que a tela mostra mudou. */
  mudou(): void;
  /** A página caiu ou se fechou, e não há outra: a aba não serve mais. */
  caiu(motivo?: string): void;
  /** Abriu-se nela o que o dono já não deixa. */
  foraDoAlcance(): void;
  /** As credenciais do dono que este agente pode usar. */
  cofre?: CofreDoAgente;
}

interface Opcoes {
  janela: BrowserWindow;
  pagina: Pick<Pagina, 'enviar' | 'receber' | 'wc'>;
  ws: string;
  porta: number;
  freio: Freio;
  /** Aonde os agentes vão, pela configuração de agora. */
  alcance(): Alcance;
  devolverTeclado(): void;
  /** O cofre, como este agente o usa. */
  cofre?(quem: Quem): CofreDoAgente;
  /** As abas do dono: somem enquanto ele vê a de um agente. */
  dono: { aVista(sim: boolean): void };
}

export class NavegadorAgentes implements NavegadorDoProjeto {
  private abas = new Map<number, AbaDoAgente>();
  private fazendo = new Map<number, string>();
  private apagando = new Map<number, Promise<unknown>>();
  private vendo = 0;
  private lugar: LugarNavegador | null = null;
  private avista = false;
  private mandando = false;
  private parado = false;
  private pedidos: PedidosNavegador;
  private soltarFreio: () => void;

  constructor(private o: Opcoes) {
    this.pedidos = new PedidosNavegador({ freio: o.freio, fazer: (...a) => this.fazer(...a) });
    this.soltarFreio = o.freio.ouvir(() => this.mudou());
    o.pagina.receber('navegador-agentes', p => this.pedido(p));
    // o lugar é o mesmo da página do dono, e escolher uma aba dele tira a do agente da frente
    o.pagina.receber('navegador', p => {
      if (p.acao === 'lugar') this.lugar = p.lugar;
      else if (p.acao === 'fechar') this.lugar = null;
      else if (p.acao === 'aba-ir' || p.acao === 'aba-nova') this.ver(0);
      else return;
      this.acomodar();
    });
    o.pagina.wc.on('did-start-loading', () => {
      this.lugar = null;
      this.acomodar();
    });
    o.pagina.wc.on('did-finish-load', () => this.mudou());
    o.pagina.wc.on('focus', () => {
      for (const aba of this.abas.values()) aba.comTeclado = false;
    });
  }

  // ---------- o que o projeto avisa ----------

  ligar: NavegadorDoProjeto['ligar'] = f => this.pedidos.ligar(f);
  evento: NavegadorDoProjeto['evento'] = e => this.pedidos.evento(e);
  religou: NavegadorDoProjeto['religou'] = () => this.pedidos.religou();
  acabou(agente: number): void {
    this.pedidos.acabou(agente);
    this.fechar(agente);
  }

  /** O dono desligou nas Configurações. */
  desligar(): void {
    this.pedidos.cortar('O dono desligou o navegador dos agentes.');
    for (const agente of [...this.abas.keys()]) this.fechar(agente);
  }

  /** O dono mudou aonde os agentes vão: a aba que está onde já não pode fecha na hora. */
  alcanceMudou(): void {
    for (const [agente, aba] of [...this.abas]) if (aba.proibidaAgora()) this.foraDoAlcance(agente);
  }

  private foraDoAlcance(agente: number): void {
    this.pedidos.cortar('O dono mudou aonde os agentes vão, e a sua aba, que estava fora disso, fechou.', agente);
    this.fechar(agente);
  }

  // ---------- os pedidos dos agentes ----------

  private async fazer(quem: Quem, acao: AcaoAgente, args: Args, sinal: AbortSignal): Promise<RespostaAgente> {
    const { agente } = quem;
    if (this.abas.get(agente)?.assumida) throw new Recusa(NO_CONTROLE); // fechar também: levaria o que o dono fez
    if (acao === 'fechar') {
      const tinha = this.abas.has(agente);
      this.fechar(agente);
      return { texto: tinha ? 'Fechei a sua aba e apaguei os dados dela.' : 'Você não tinha aba aberta.' };
    }
    if (acao === 'abrir' && !this.abas.has(agente)) {
      if (this.abas.size >= MAX_ABAS)
        throw new Recusa(`Já há ${MAX_ABAS} agentes com o navegador aberto. Tente quando um deles fechar o dele.`);
      await this.apagando.get(agente); // a de antes ainda apagava os dados
      sinal.throwIfAborted();
      this.criar(quem);
    }
    const aba = this.abas.get(agente);
    if (!aba) throw new Recusa('Não há página aberta na sua aba. Abra uma com c-browser-open.');
    this.fazendo.set(agente, FAZENDO[acao]);
    this.mudou();
    try {
      return acao === 'abrir' ? await aba.abrir(String(args.url ?? ''), sinal) : await aba[acao](args, sinal);
    } finally {
      this.fazendo.delete(agente);
      if (this.abas.get(agente) === aba && aba.vazia) this.fechar(agente); // o endereço foi recusado: não fica aba vazia
      this.mudou();
    }
  }

  private criar(quem: Quem): void {
    const { janela, ws, porta, devolverTeclado, alcance } = this.o;
    const { agente } = quem;
    const o: DonoDaAba = {
      ...{ janela, devolverTeclado },
      aFrente: (aba: AbaDoAgente) => {
        this.abas.get(agente)?.colocar(null);
        this.abas.set(agente, aba);
        this.acomodar();
        this.mudou();
      },
      atual: () => this.abas.get(agente),
      cofre: this.o.cofre?.(quem),
      mudou: () => this.mudou(),
      entrou: () => this.mandar('entrou'),
      atalho: (para: ParaOApp, t: Input) => this.atalho(para, t),
      caiu: (motivo = 'A página travou ou caiu, e a sua aba foi fechada. Abra de novo.') => {
        this.pedidos.cortar(motivo, agente);
        this.fechar(agente);
      },
      foraDoAlcance: () => this.foraDoAlcance(agente),
    };
    this.abas.set(agente, new AbaDoAgente(quem, o, new PerfilDoAgente(quem, ws, porta, alcance)));
  }

  private fechar(agente: number): void {
    const aba = this.abas.get(agente);
    if (!aba) return;
    this.abas.delete(agente);
    const tinhaTeclado = aba.comTeclado;
    const apagou = aba.fechar().finally(() => this.apagando.get(agente) === apagou && this.apagando.delete(agente));
    this.apagando.set(agente, apagou);
    if (this.vendo === agente) this.ver(0);
    if (tinhaTeclado) this.o.devolverTeclado();
    this.mudou();
  }

  // ---------- o painel ----------

  private pedido(p: PedidoNavegadorAgentes): void {
    if (p.acao === 'ver' && this.abas.has(p.agente)) this.ver(p.agente);
    else if (p.acao === 'parar' || p.acao === 'liberar') this.o.freio.mudar(p.acao === 'parar');
    else if ('agente' in p) {
      const aba = this.abas.get(p.agente);
      if (p.acao === 'assumir' && aba?.url) this.assumir(p.agente, aba);
      else if (p.acao === 'devolver') aba?.passar(false);
      else if (p.acao === 'entrar' && p.agente === this.vendo) aba?.entrar();
      else if (p.acao === 'responder') aba?.responder(p.id, p.sim);
    }
    this.mudou();
  }

  /** A vez passa ao dono, e o que o agente dela fazia ou esperava fazer é cortado. Os outros seguem. */
  private assumir(agente: number, aba: AbaDoAgente): void {
    aba.passar(true);
    this.pedidos.cortar(NO_CONTROLE, agente);
    this.ver(agente);
  }

  /** Da página assumida para o app: o que o dono teclou lá e é daqui. */
  private atalho(para: ParaOApp, t: Input): void {
    const { wc } = this.o.pagina;
    wc.focus();
    if (para !== 'repetir') return this.mandar(para);
    wc.sendInputEvent({ type: 'keyDown', keyCode: t.key, modifiers: ['control', 'shift'] });
  }

  /** De volta à janela: o teclado vai à página assumida se era lá que estava. */
  focar(): boolean {
    const aba = this.abas.get(this.vendo);
    if (!aba?.comTeclado || !this.avista || !this.lugar) return false;
    aba.entrar();
    return true;
  }

  private ver(agente: number): void {
    this.vendo = agente;
    this.acomodar();
    this.mudou();
  }

  private acomodar(): void {
    for (const [agente, aba] of this.abas) aba.colocar(agente === this.vendo && this.avista ? this.lugar : null);
    this.o.dono.aVista(this.avista && !this.vendo);
  }

  /** O projeto passou à frente, ou saiu dela. */
  aVista(sim: boolean): void {
    this.avista = sim;
    this.acomodar();
  }

  private estado(): EstadoNavegadorAgentes {
    return {
      abas: [...this.abas].map(([agente, a]) => ({
        agente,
        codigo: a.quem.codigo,
        missao: a.quem.missao,
        titulo: a.titulo,
        url: a.url,
        fazendo: this.fazendo.get(agente) ?? '',
        ...a.doDono(),
      })),
      vendo: this.vendo,
      parados: this.o.freio.parados,
    };
  }

  /** O estado na hora, com o aonde o teclado da tela vai. */
  private mandar(sair: 'entrou' | 'painel' | 'missao'): void {
    if (!this.parado) this.o.pagina.enviar('navegador-agentes-estado', { ...this.estado(), sair });
  }

  /** Muitos eventos chegam juntos: um estado só por vez. */
  private mudou(): void {
    if (this.mandando || this.parado) return;
    this.mandando = true;
    setTimeout(() => {
      this.mandando = false;
      if (!this.parado) this.o.pagina.enviar('navegador-agentes-estado', this.estado());
    }, ESTADO_MS);
  }

  /** O projeto fechou. */
  parar(): void {
    this.parado = true;
    this.soltarFreio();
    this.pedidos.parar();
    for (const agente of [...this.abas.keys()]) this.fechar(agente);
  }
}
