// O que é um só para todos os projetos: a configuração, os limites das contas e as IAs desta máquina. O que muda vai a
// todas as páginas. A tabela, os workflows, a memória e a página de cada IA também servem na Home, e cada página pergunta pelo
// servidor do projeto dela. Sem Electron aqui.
import type { ConfigNaTela, TerminalComum } from '../comum/config';
import type { Config, IaTela } from '../comum/ipc';
import { type ComandoIa, lerIas } from './avulsos';
import type { Cofre } from './cofre';
import type { AvulsoNaConta, ContaAberta } from './contas';
import { UsoDoCofre } from './cofre-uso';
import { decisor } from './decisor';
import { mensagens } from './mensagens';
import { extras } from './extras';
import { arrumarIas, paginaIas } from './ias';
import { memoria } from './memoria';
import { acharShells } from './shells';
import type { Mandar, Pagina } from './pagina';
import { f5Ligado } from './recarga';
import type { Servidor } from './servidor';
import { tabela } from './tabela';
import { limites } from './uso';
import { transcrever, voz } from './voz';
import { times } from './times';
import { workflows } from './workflows';

interface Opcoes {
  /** O da Home, que está sempre de pé. */
  servidor: Pick<Servidor, 'pedir'>;
  /** A página à vista. */
  vista(): { enviar: Mandar };
  /** O texto de um endereço da internet; erro se não veio. */
  buscar(endereco: string): Promise<string>;
  /** Devolve '' ou por que não abriu. */
  abrirPasta(pasta: string): Promise<string>;
  /** Abre um endereço no navegador; só os fixos deste lado. */
  abrirPagina(endereco: string): void;
  /** Chegou uma configuração do servidor. */
  aoConfigurar?(c: Config): void;
  /** A pasta das contas a mais do Claude e do Codex; sem ela, nada abre numa. */
  dasContas?: string;
  /** Um só para todos os projetos; ausente nos testes. */
  cofre?: Cofre;
}
type PaginaLigada = Pick<Pagina, 'enviar' | 'receber'>;
interface Ligacao {
  servidor: Pick<Servidor, 'pedir' | 'ws' | 'lerConfig' | 'mudarConfig'>;
  /** Põe a configuração na página, e resolve quando ela chegou; sem ela, vai como veio. */
  config?(c: Config | null): Promise<void>;
  /** Abre o terminal da atualização ou do login de uma IA; o erro diz por que não abriu. */
  comandoIa(ia: IaTela['chave'], qual: ComandoIa, acabou: () => void, conta?: ContaAberta): Promise<void>;
  /** Os terminais avulsos de pé nesta conta. */
  naConta?(conta: string): AvulsoNaConta[];
}

export class Gerais {
  /** F5 redesenha a tela: o padrão, até o servidor dizer. */
  f5 = true;
  readonly uso: ReturnType<typeof limites>;
  /** O que os agentes fazem com o cofre, e o que se pergunta ao dono: em todas as páginas, porque ele pode estar em outro projeto. */
  readonly usoDoCofre?: UsoDoCofre;
  private paginas = new Map<PaginaLigada, Ligacao>();
  private configNaTela = new Map<PaginaLigada, Promise<void>>();
  private achadas?: IaTela[];
  private config: Config | null = null;
  private ultimoUso?: Parameters<Parameters<typeof limites>[1]['uso']>[0];

  constructor(private o: Opcoes) {
    this.uso = limites(o.servidor, {
      uso: u => {
        this.ultimoUso = u;
        this.aTodas('uso', u);
      },
      erro: mensagem => o.vista().enviar('erro', mensagem),
    });
    if (!o.cofre) return;
    const uso = (this.usoDoCofre = new UsoDoCofre(o.cofre, {
      perguntas: p => this.aTodas('cofre-perguntas', p),
      mudou: r => this.aTodas('cofre', r),
    }));
    o.cofre.aoMudar = itens => uso.conferir(itens);
  }

  private readonly aTodas: Mandar = (canal, ...a) => {
    for (const p of this.paginas.keys()) p.enviar(canal, ...a);
  };

  /** O programa que o dono escolheu para o terminal comum. */
  get terminalComum(): TerminalComum | undefined {
    return this.config?.terminal_comum;
  }

  /** O que se sabe das contas a mais, na hora. */
  get contas(): { config: Config | null; dasContas: string } {
    return { config: this.config, dasContas: this.o.dasContas ?? '' };
  }

  /** O navegador volta às abas ao reabrir o projeto: o padrão, até o servidor dizer. */
  get voltarAbas(): boolean {
    return this.config?.navegador_abas !== false;
  }

  /** Chegou uma configuração, pelo pedido de qualquer página. */
  configurou(c: Config | null): void {
    this.f5 = f5Ligado(c, this.f5);
    this.config = c;
    if (c) this.o.aoConfigurar?.(c);
    this.mandarIas();
    // a página só oferece o que esta máquina tem
    if (c?.terminal_comum)
      c = { ...c, terminal_instalados: Object.keys(acharShells(process.env)) as TerminalComum[] } as ConfigNaTela;
    for (const [p, l] of this.paginas)
      if (l.config) this.configNaTela.set(p, l.config(c));
      else p.enviar('config', c);
  }

  private mandarIas(): void {
    if (!this.achadas) return;
    const ias = arrumarIas(this.achadas, this.config);
    this.aTodas(
      'ias',
      ias.map(i => ({ ...i, pagina: true, contas: true })),
    );
  }

  private procurarIas = () =>
    void lerIas().then(ias => {
      this.achadas = ias;
      this.mandarIas();
    });

  ligar(p: PaginaLigada, l: Ligacao): void {
    const { servidor } = l;
    this.paginas.set(p, l);
    if (this.ultimoUso !== undefined) p.enviar('uso', this.ultimoUso);
    p.receber('ias-ler', () => {
      this.mandarIas(); // procurar leva segundos: a página que recarregou já mostra as de antes
      this.procurarIas();
    });
    p.receber('uso-ler', () => void this.uso.atualizar());
    p.receber('config-ler', () => void servidor.lerConfig());
    p.receber('config-mudar', mudancas => void servidor.mudarConfig(mudancas));
    const daMemoria = memoria(servidor, {
      estado: e => p.enviar('memoria', e),
      abrir: pasta => this.o.abrirPasta(pasta),
      erro: mensagem => p.enviar('erro', mensagem),
    });
    p.receber('memoria', pedido => void daMemoria(pedido));
    const daTabela = tabela(servidor, r => p.enviar('tabela', r));
    p.receber('tabela', pedido => void daTabela(pedido));
    const doDecisor = decisor(servidor, r => p.enviar('decisor', r));
    p.receber('decisor', pedido => void doDecisor(pedido));
    p.receber(
      'mensagens-ler',
      mensagens(servidor, r => p.enviar('mensagens', r)),
    );
    const dosExtras = extras(servidor, r => p.enviar('extras', r));
    p.receber('extras', pedido => void dosExtras(pedido));
    const daVoz = voz(
      servidor,
      r => p.enviar('voz', r),
      e => this.o.abrirPagina(e),
    );
    p.receber('voz', pedido => void daVoz(pedido));
    this.ditado(p);
    const aosOutros: Mandar = (canal, ...a) => {
      for (const o of this.paginas.keys()) if (o !== p) o.enviar(canal, ...a);
    };
    p.receber('cofre', pedido => {
      void this.o.cofre?.pedir(
        pedido,
        r => p.enviar('cofre', r),
        r => aosOutros('cofre', r),
      );
    });
    p.receber('cofre-perguntas', pedido => {
      const uso = this.usoDoCofre;
      if (pedido.acao === 'ler') return p.enviar('cofre-perguntas', uso?.abertas() ?? []);
      void uso?.responder(pedido.id, pedido.resposta).then(erro => {
        if (!erro) return;
        p.enviar('erro', erro);
        p.enviar('cofre-perguntas', uso.abertas()); // os botões voltam
      });
    });
    const dosWorkflows = workflows(servidor, (n, r) => p.enviar('workflows', n, r));
    p.receber('workflows', (n, pedido) => void dosWorkflows(n, pedido));
    const dosTimes = times(servidor, (n, r) => p.enviar('times', n, r));
    p.receber('times', (n, pedido) => void dosTimes(n, pedido));
    const dasIas = paginaIas({
      servidor,
      contas: () => this.contas,
      // em todos os projetos, também os que ficaram trabalhando sem aba
      abertosNaConta: conta => [...this.paginas.values()].flatMap(x => x.naConta?.(conta) ?? []),
      comando: (ia, qual, conta) => l.comandoIa(ia, qual, this.procurarIas, conta), // acabou: a versão ou a conta pode ser outra
      abrirPasta: pasta => this.o.abrirPasta(pasta),
      buscar: endereco => this.o.buscar(endereco),
      // a tela conta com a config, que traz a lista de modelos, antes da resposta
      responder: (n, r) => void Promise.resolve(this.configNaTela.get(p)).then(() => p.enviar('ia-claude', n, r)),
    });
    p.receber('ia-claude', (n, pedido) => void dasIas(n, pedido));
  }

  /** A fala que vira texto: também na janela própria de um terminal, que não é uma das páginas daqui. */
  ditado(p: PaginaLigada): void {
    const daFala = transcrever(this.o.servidor, (n, r) => p.enviar('voz-fala', n, r));
    p.receber('voz-fala', (n, fala) => void daFala(n, fala));
  }

  /** O projeto fechou. */
  soltar(p: PaginaLigada): void {
    this.paginas.delete(p);
    this.configNaTela.delete(p);
  }
}
