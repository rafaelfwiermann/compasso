// As abas dos agentes de um projeto: uma por agente, criada no primeiro pedido e apagada quando ele acaba; e o que o painel
// mostra delas. Nenhum pedido diz de que aba fala: vale a de quem o servidor disse que chamou.
import type { BrowserWindow } from 'electron';
import type { LugarNavegador } from '../comum/navegador';
import type { EstadoNavegadorAgentes, PedidoNavegadorAgentes } from '../comum/navegador-agentes';
import { AbaDoAgente } from './navegador-agente';
import {
  type AcaoAgente,
  type Args,
  type Freio,
  type NavegadorDoProjeto,
  PedidosNavegador,
  type Quem,
  Recusa,
  type RespostaAgente,
} from './navegador-pedidos';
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

interface Opcoes {
  janela: BrowserWindow;
  pagina: Pick<Pagina, 'enviar' | 'receber' | 'wc'>;
  ws: string;
  porta: number;
  freio: Freio;
  devolverTeclado(): void;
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

  // ---------- os pedidos dos agentes ----------

  private async fazer(quem: Quem, acao: AcaoAgente, args: Args, sinal: AbortSignal): Promise<RespostaAgente> {
    const { agente } = quem;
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
      if (this.abas.get(agente) === aba && !aba.url) this.fechar(agente); // o endereço foi recusado: não fica aba vazia
      this.mudou();
    }
  }

  private criar(quem: Quem): void {
    const { janela, ws, porta, devolverTeclado } = this.o;
    const aba: AbaDoAgente = new AbaDoAgente(quem, {
      ...{ janela, ws, porta, devolverTeclado },
      mudou: () => this.mudou(),
      caiu: () => {
        if (this.abas.get(quem.agente) !== aba) return;
        this.pedidos.cortar('A página travou ou caiu, e a sua aba foi fechada. Abra de novo.', quem.agente);
        this.fechar(quem.agente);
      },
    });
    this.abas.set(quem.agente, aba);
  }

  private fechar(agente: number): void {
    const aba = this.abas.get(agente);
    if (!aba) return;
    this.abas.delete(agente);
    const apagou = aba.fechar().finally(() => this.apagando.get(agente) === apagou && this.apagando.delete(agente));
    this.apagando.set(agente, apagou);
    if (this.vendo === agente) this.ver(0);
    this.mudou();
  }

  // ---------- o painel ----------

  private pedido(p: PedidoNavegadorAgentes): void {
    if (p.acao === 'ver' && this.abas.has(p.agente)) this.ver(p.agente);
    else if (p.acao === 'parar' || p.acao === 'liberar') this.o.freio.mudar(p.acao === 'parar');
    this.mudou();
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
      })),
      vendo: this.vendo,
      parados: this.o.freio.parados,
    };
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
