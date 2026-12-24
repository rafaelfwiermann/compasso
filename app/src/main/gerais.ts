// O que é um só para todos os projetos: a configuração, os limites das contas e as IAs desta máquina. O que muda vai a
// todas as páginas. A tabela, os workflows, a memória e a página do Claude também servem na Home, e cada página pergunta pelo
// servidor do projeto dela. Sem Electron aqui.
import type { Config, IaTela } from '../comum/ipc';
import { lerIas } from './avulsos';
import { arrumarIas, iaClaude } from './ia-claude';
import { memoria } from './memoria';
import type { Mandar, Pagina } from './pagina';
import { f5Ligado } from './recarga';
import type { Servidor } from './servidor';
import { tabela } from './tabela';
import { limites } from './uso';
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
}
type PaginaLigada = Pick<Pagina, 'enviar' | 'receber'>;
interface Ligacao {
  servidor: Pick<Servidor, 'pedir' | 'ws' | 'lerConfig' | 'mudarConfig'>;
  /** Põe a configuração na página, e resolve quando ela chegou; sem ela, vai como veio. */
  config?(c: Config | null): Promise<void>;
  /** Abre o terminal da atualização ou do login do Claude; o erro diz por que não abriu. */
  comandoClaude(qual: 'atualizar' | 'entrar', acabou: () => void): Promise<void>;
}

export class Gerais {
  /** F5 redesenha a tela: o padrão, até o servidor dizer. */
  f5 = true;
  readonly uso: ReturnType<typeof limites>;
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
  }

  private readonly aTodas: Mandar = (canal, ...a) => {
    for (const p of this.paginas.keys()) p.enviar(canal, ...a);
  };

  /** Chegou uma configuração, pelo pedido de qualquer página. */
  configurou(c: Config | null): void {
    this.f5 = f5Ligado(c, this.f5);
    this.config = c;
    this.mandarIas();
    for (const [p, l] of this.paginas)
      if (l.config) this.configNaTela.set(p, l.config(c));
      else p.enviar('config', c);
  }

  private mandarIas(): void {
    if (this.achadas) this.aTodas('ias', arrumarIas(this.achadas, this.config));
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
    const dosWorkflows = workflows(servidor, (n, r) => p.enviar('workflows', n, r));
    p.receber('workflows', (n, pedido) => void dosWorkflows(n, pedido));
    const doClaude = iaClaude({
      servidor,
      comando: qual => l.comandoClaude(qual, this.procurarIas), // acabou: a versão ou a conta pode ser outra
      abrirPasta: pasta => this.o.abrirPasta(pasta),
      buscar: endereco => this.o.buscar(endereco),
      // a tela conta com a config, que traz a lista de modelos, antes da resposta
      responder: (n, r) => void Promise.resolve(this.configNaTela.get(p)).then(() => p.enviar('ia-claude', n, r)),
    });
    p.receber('ia-claude', (n, pedido) => void doClaude(n, pedido));
  }

  /** O projeto fechou. */
  soltar(p: PaginaLigada): void {
    this.paginas.delete(p);
    this.configNaTela.delete(p);
  }
}
