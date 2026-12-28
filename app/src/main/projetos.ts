// Os projetos abertos no app e o que a Home e a barra pedem: a lista viva, abrir, achar a pasta que mudou, fechar um só e
// tirar da lista. Quem decide o que é um projeto é o servidor (nucleo/projetos.go). Sem Electron aqui: a janela, o seletor de
// pasta e a página de cada projeto vêm de fora (test/projetos-principal.test.ts).
import * as path from 'path';
import { setTimeout as dormir } from 'timers/promises';
import {
  pastaConferida,
  projetoAberto,
  projetosDoServidor,
  type AbaProjeto,
  type ComoFechar,
  type ProjetoServidor,
  type ProjetoTela,
} from '../comum/projetos';
import type { Abas } from './abas';
import type { Arvore } from './estado';
import { motivoForaDoAr, SEM_RESPOSTA, semSegredo } from './falhas';
import type { Mandar, Pagina } from './pagina';
import { ErroHttp, noLog, semResposta, servidorAntigo } from './pedido';
import type { Partida, Projeto } from './projeto';
import { avisoFechar } from './saida';
import type { Servidor } from './servidor';

type PaginaProjetos = Pick<Pagina, 'enviar' | 'receber'>;
/** O projeto que veio na linha de comando, deste app ou de um segundo que se abriu. */
export interface Direto {
  pasta: string;
  missao: string;
  doZero?: boolean;
  /** O --retomar. */
  conversa?: boolean;
}

interface Opcoes {
  /** O da Home: está sempre de pé e não abre agente. */
  servidor: Pick<Servidor, 'pedir' | 'conectar' | 'encerrar' | 'parar'>;
  home: PaginaProjetos;
  abas: Abas;
  /** O seletor do Windows; '' = cancelou. */
  escolherPasta(titulo: string, inicio?: string): Promise<string>;
  /** O conjunto do projeto, com a página ainda por carregar. */
  criar(p: { ws: string; nome: string; caminho: string }): Projeto;
  /** Traz a página à frente; undefined: a Home. */
  mostrar(p?: Projeto): void;
  /** Os processos do projeto já acabaram: a página pode ir. */
  destruir(p: Projeto): void;
  /** De quanto em quanto a lista é refeita, no máximo; e entre as tentativas de ligar no servidor. */
  pausaMs?: number;
}

const ABRIR = '/api/projeto/abrir';
const NAO_DEU = 'O compasso não conseguiu fazer isso agora. Tente de novo; se repetir, feche e abra o compasso.';

export class Projetos {
  private abertos = new Map<string, Projeto>(); // com aba, mantidos trabalhando e os que estão fechando
  /** undefined: ainda não veio. null: servidor sem as rotas. */
  private itens?: ProjetoServidor[] | null;
  private leituras: Promise<void> = Promise.resolve();
  private vigiando = false;
  private mudou = false;
  private mandado = new Map<string, string>(); // o último de cada canal, em JSON
  private vez = 0; // a última navegação pedida: a resposta atrasada de outra não troca a tela
  private escolhendo = false;
  private nova?: { n: number; caminho: string; gravando?: boolean };
  private n = 0;
  private fechando?: { p: Projeto; de: PaginaProjetos; mostrado: string };
  private encerrando = new Set<Projeto>();
  private guardados = ''; // os do último abas.json desta sessão; '' também antes do primeiro, para o da anterior ficar
  private fim = false;
  private saida?: Promise<void>;

  constructor(private o: Opcoes) {
    this.ouvir(o.home);
  }

  /** Os pedidos da barra e da Home, que toda página tem. */
  private ouvir(p: PaginaProjetos): void {
    p.receber('projetos-ler', () => {
      p.enviar('abas', this.abas());
      if (this.itens === undefined) return; // o servidor ainda não respondeu: a primeira lista vai a todas
      p.enviar('projetos', this.paraTela());
      this.mexeu();
    });
    p.receber('projeto-ir', (ws, terminal) => {
      void this.ir(ws, p).then(() => terminal && this.abertos.get(ws)?.pagina.enviar('terminal-ver', terminal));
    });
    p.receber('projeto-escolher', () => void this.escolher(p));
    p.receber('projeto-gravar', n => void this.gravar(n, p));
    p.receber('projeto-procurar', ws => void this.procurar(ws, p));
    p.receber('projeto-fechar', (ws, como) => void this.fechar(ws, como, p));
    p.receber('projeto-esquecer', ws => void this.esquecer(ws, p));
  }

  todos = (): Projeto[] => [...this.abertos.values()];
  aVista = (): Projeto | undefined => this.abertos.get(this.o.abas.aqui);

  // ---------- a lista ----------

  /** Liga no servidor, insistindo até ele responder, e abre o que veio na linha de comando. */
  async comecar(direto?: Direto): Promise<void> {
    let avisou = false;
    const ligou = () =>
      this.o.servidor.conectar().then(
        () => true,
        (e: Error) => {
          if (!avisou) this.o.home.enviar('erro', motivoForaDoAr(e).motivo, ''); // uma vez: daqui em diante, insiste calado
          avisou = true;
          return false;
        },
      );
    while (!this.fim && !(await ligou())) await dormir(this.o.pausaMs ?? 1000);
    if (this.fim) return;
    this.mexeu();
    if (direto) await this.direto(direto);
  }

  /** Algo mudou em algum projeto: refaz a lista, uma leitura por vez e com pausa entre elas. */
  mexeu(): void {
    this.mudou = true;
    if (!this.vigiando) void this.vigiar();
  }

  private async vigiar(): Promise<void> {
    this.vigiando = true;
    while (this.mudou && !this.fim) {
      this.mudou = false;
      await this.ler();
      await dormir(this.o.pausaMs ?? 1000);
    }
    this.vigiando = false;
  }

  /** O mantido em que o último acabou fecha sozinho: aberto, ele seguraria a pasta do projeto. */
  private largarAcabados(): void {
    if (this.fim) return;
    for (const p of this.todos()) {
      const contas = this.item(p.ws)?.contas;
      const acabou = contas && !contas.vivos && !contas.trabalham && !p.vivos().length; // trabalham conta a fila
      if (acabou && this.mantido(p)) void this.encerrar(p, this.o.home);
    }
  }

  /** false: o servidor não respondeu, e vale a lista de antes. */
  private async ler(): Promise<boolean> {
    let leu = false;
    this.leituras = this.leituras.then(async () => {
      try {
        this.itens = projetosDoServidor(await this.o.servidor.pedir('/api/projetos', undefined, 10000));
        leu = true;
      } catch (e) {
        if (servidorAntigo(e)) this.itens = null;
        else console.error(`[projetos] lista: ${(e as Error).message}`);
      }
      this.mandar();
    });
    await this.leituras;
    return leu;
  }

  private item = (ws: string) => this.itens?.find(i => i.ws === ws);

  private paraTela(): ProjetoTela[] | null {
    const { abas } = this.o;
    return (
      (this.itens ?? null) &&
      this.itens!.map(i => ({
        ...i,
        aba: abas.tem(i.ws),
        mantido: this.mantido(this.abertos.get(i.ws)),
        daUltimaVez: abas.daUltimaVez.has(i.ws),
      }))
    );
  }

  /** O dono fechou a aba e deixou os terminais trabalhando. */
  private mantido = (p?: Projeto): boolean => !!p && !p.saindo && !this.o.abas.tem(p.ws);

  private abas(): AbaProjeto[] {
    const { abas } = this.o;
    return abas.lista().map(ws => {
      const p = this.abertos.get(ws)!;
      const i = this.item(ws);
      const { precisam = 0, trabalham = 0 } = i?.contas ?? {};
      return { ws, nome: i?.nome ?? p.nome, caminho: p.caminho, aqui: abas.aqui === ws, precisam, trabalham };
    });
  }

  /** A todas as páginas, só o que mudou. */
  private mandar(): void {
    const mandar: Mandar = (canal, ...a) => {
      const json = JSON.stringify(a);
      if (this.mandado.get(canal) === json) return;
      this.mandado.set(canal, json);
      for (const p of [this.o.home, ...this.todos().map(x => x.pagina)]) p.enviar(canal, ...a);
    };
    if (this.itens !== undefined) mandar('projetos', this.paraTela());
    mandar('abas', this.abas());
    if (!this.fim) this.guardarAbertos(); // o app pode cair sem passar pelo sair()
    this.atualizar();
  }

  private guardarAbertos(sempre = false): void {
    const { abas } = this.o;
    const abertos = this.todos().filter(p => !p.saindo && (abas.tem(p.ws) || p.vivos().length));
    const ids = abertos.map(p => p.ws);
    if (!sempre && ids.join() === this.guardados) return;
    this.guardados = ids.join();
    abas.guardar(ids);
  }

  // ---------- abrir ----------

  /** ws: de que projeto era o pedido; '' se não é um da lista. */
  private recusar(de: PaginaProjetos, ws: string, antes: string, e: unknown): void {
    const erro = e as Error;
    console.error(`[projetos] ${noLog(erro)}`);
    this.mexeu(); // a pasta pode ter mudado sem nada avisar: relida a lista, a linha ganha o "Procurar"
    if (servidorAntigo(e))
      return de.enviar('erro', `${antes}O servidor é de uma versão anterior. Feche e abra o compasso.`, ws);
    // o que o servidor recusa já vem escrito para o dono (paraHome, em nucleo/projetos.go); o resto é do código
    const paraODono = erro instanceof ErroHttp && erro.status < 500 && erro.status !== 404;
    const frase = paraODono ? semSegredo(erro.message) : NAO_DEU;
    de.enviar('erro', antes + (semResposta(erro) ? SEM_RESPOSTA : frase), ws);
  }

  private mostrar(ws: string): void {
    const { abas } = this.o;
    if (abas.aqui !== ws) {
      // as perguntas são da página que sai: nada fica esperando resposta atrás de outra
      (this.aVista()?.pagina ?? this.o.home).enviar('saida', null);
      this.largarPergunta();
    }
    abas.aqui = ws;
    this.o.mostrar(this.abertos.get(ws));
    this.mandar();
  }

  /** Um terminal dele voltou de uma janela própria: a página vem à frente. */
  irA(p: Projeto): void {
    void this.ir(p.ws, p.pagina);
  }

  private async ir(ws: string, de: PaginaProjetos): Promise<void> {
    const p = this.abertos.get(ws);
    if (ws && (!p || p.saindo)) return void (await this.abrir({ ws }, de));
    this.vez++;
    if (p) this.o.abas.por(ws);
    this.mostrar(ws);
  }

  /** false: não abriu, e a página já sabe por quê. */
  private async abrir(
    corpo: { ws?: string; caminho?: string; gravar?: boolean },
    de: PaginaProjetos,
    ws = corpo.ws ?? '',
  ): Promise<boolean> {
    const minha = ++this.vez;
    try {
      // a primeira vez pode atualizar o banco do projeto
      const r = projetoAberto(await this.o.servidor.pedir(ABRIR, corpo, 60000));
      await this.entrar(r, minha, r);
      return true;
    } catch (e) {
      this.recusar(de, ws, '', e);
      return false;
    }
  }

  /** Cria a aba e só então abre o orquestrador; a que já existe só vem à frente. */
  private async entrar(
    r: { ws: string; nome: string; caminho: string },
    minha: number,
    partida: Partida,
  ): Promise<{ novo: boolean; p?: Projeto }> {
    const { abas } = this.o;
    await this.abertos.get(r.ws)?.saindo;
    if (this.fim) return { novo: false };
    const antes = this.abertos.get(r.ws);
    const p = antes ?? this.o.criar(r);
    abas.por(r.ws);
    if (!antes) {
      this.abertos.set(r.ws, p);
      this.ouvir(p.pagina);
      await p.pagina.carregar('index.html');
      if (this.fim || p.saindo) return { novo: true };
    }
    if (minha === this.vez) this.mostrar(r.ws);
    if (!antes) void p.partir(partida);
    this.mexeu();
    return { novo: !antes, p };
  }

  /** O projeto da linha de comando: o dono o pediu pelo nome, então a pasta nova é gravada sem perguntar. */
  async direto(d: Direto): Promise<void> {
    const minha = ++this.vez;
    try {
      const r = await this.pedirDireto(d.pasta);
      const retomar = !!d.missao || !!d.doZero || r.retomar || !r.missao;
      const missao = retomar ? d.missao : r.missao;
      const { novo, p } = await this.entrar(r, minha, { missao, retomar, doZero: d.doZero, conversa: d.conversa });
      if (!novo && d.missao) await p?.abrirMissao(d.missao);
    } catch (e) {
      this.recusar(this.aVista()?.pagina ?? this.o.home, '', `Não abri ${d.pasta}. `, e);
    }
  }

  private async pedirDireto(pasta: string) {
    const { servidor } = this.o;
    try {
      return projetoAberto(await servidor.pedir(ABRIR, { caminho: pasta, gravar: true }, 60000));
    } catch (e) {
      if (!servidorAntigo(e)) throw e;
      // servidor sem as rotas: o projeto abre como antes, e o id dele vem da árvore
      const { ws, nome, caminho } = await servidor.pedir<Arvore>(`/api/arvore?projeto=${encodeURIComponent(pasta)}`);
      return projetoAberto({ ws, nome, caminho, missao: '', retomar: false });
    }
  }

  private async escolherPasta(titulo: string, inicio?: string): Promise<string> {
    if (this.escolhendo) return '';
    this.escolhendo = true;
    try {
      return await this.o.escolherPasta(titulo, inicio);
    } finally {
      this.escolhendo = false;
    }
  }

  private async escolher(de: PaginaProjetos): Promise<void> {
    const pasta = await this.escolherPasta('Pasta do projeto');
    if (!pasta) return;
    this.largarNova(de);
    try {
      const rota = `/api/projeto?caminho=${encodeURIComponent(pasta)}`;
      const c = pastaConferida(await this.o.servidor.pedir(rota, undefined, 15000));
      if (c.recusa) return de.enviar('erro', c.recusa, '');
      // pelo caminho, e não pelo id: a pasta conhecida pode ter mudado para esta
      if (c.ws) {
        de.enviar('projeto-abrindo', c.ws);
        return void (await this.abrir({ caminho: c.caminho }, de, c.ws));
      }
      this.nova = { n: ++this.n, caminho: c.caminho };
      de.enviar('pasta-nova', { n: this.n, nome: c.nome, caminho: c.caminho, grava: c.grava });
    } catch (e) {
      this.recusar(de, '', '', e);
    }
  }

  private largarNova(de: PaginaProjetos): void {
    if (this.nova) de.enviar('pasta-nova', null);
    this.nova = undefined;
  }

  private async gravar(n: number, de: PaginaProjetos): Promise<void> {
    const { nova } = this;
    if (nova?.n !== n || nova.gravando) return;
    nova.gravando = true;
    const abriu = await this.abrir({ caminho: nova.caminho, gravar: true }, de);
    nova.gravando = false; // recusada, a pergunta segue na tela, e o ok pode ser dado de novo
    if (abriu && this.nova === nova) this.largarNova(de);
  }

  // ---------- procurar e tirar da lista ----------

  /** Com o conjunto dele de pé, a pasta e a lista não mudam por baixo dos terminais. */
  private aberto(ws: string, de: PaginaProjetos): boolean {
    const p = this.abertos.get(ws);
    if (p) de.enviar('erro', `${p.nome} está aberto. Feche o projeto antes.`, ws);
    return !!p;
  }

  private async procurar(ws: string, de: PaginaProjetos): Promise<void> {
    if (this.aberto(ws, de)) return;
    const i = this.item(ws);
    const caminho = await this.escolherPasta(`Onde está ${i?.nome ?? 'o projeto'}?`, i && path.dirname(i.caminho));
    if (!caminho) return;
    try {
      await this.o.servidor.pedir('/api/projeto/procurar', { ws, caminho }, 60000);
      await this.ler();
    } catch (e) {
      this.recusar(de, ws, '', e);
    }
  }

  private async esquecer(ws: string, de: PaginaProjetos): Promise<void> {
    if (this.aberto(ws, de)) return;
    try {
      await this.o.servidor.pedir('/api/projeto/esquecer', { ws }, 15000);
      await this.ler();
    } catch (e) {
      this.recusar(de, ws, '', e);
    }
  }

  // ---------- fechar ----------

  private async fechar(ws: string, como: ComoFechar, de: PaginaProjetos): Promise<void> {
    const p = this.abertos.get(ws);
    if (!p || p.saindo) return;
    if (como === 'perguntar') return this.perguntar(p, de);
    if (this.fechando?.p !== p) return; // botão de um popup que não vale mais
    this.largarPergunta();
    if (como === 'manter') this.tirarAba(p);
    else if (como === 'encerrar') await this.encerrar(p, de);
  }

  private async perguntar(p: Projeto, de: PaginaProjetos): Promise<void> {
    const contas = (await this.ler()) ? this.item(p.ws)?.contas : null; // null: não se sabe, e então se pergunta
    if (p.saindo) return;
    const alguem = !contas || contas.trabalham > 0 || (contas.precisam > 0 && p.vivos().length > 0);
    if (!alguem && !p.avulsosVivos()) return this.encerrar(p, de);
    this.largarPergunta();
    this.fechando = { p, de, mostrado: '' };
    this.atualizar();
  }

  /** Um processo abriu ou saiu, ou a conta mudou: o popup à vista acompanha. O servidor pode dizer que o agente
   * acabou antes de o terminal dele sair: o que vier por último é que fecha o mantido. */
  atualizar(): void {
    this.largarAcabados();
    const { fechando: f } = this;
    if (!f) return;
    const nome = this.item(f.p.ws)?.nome ?? f.p.nome;
    const precisam = this.item(f.p.ws)?.contas?.precisam;
    const aviso = avisoFechar({ ws: f.p.ws, nome }, f.p.vivos(), f.p.estado, precisam);
    const json = JSON.stringify(aviso);
    if (json === f.mostrado) return;
    f.mostrado = json;
    f.de.enviar('projeto-fechando', aviso);
  }

  private largarPergunta(): void {
    this.fechando?.de.enviar('projeto-fechando', null);
    this.fechando = undefined;
  }

  private tirarAba(p: Projeto): void {
    const vista = this.o.abas.tirar(p.ws);
    if (vista !== this.o.abas.aqui) this.vez++;
    this.mostrar(vista);
  }

  /**
   * Só os agentes deste projeto. Se o servidor não fizer, a aba fica e nada é fechado: a rota de encerrar que ele sempre
   * teve é a de sair do app, e pararia os agentes de todos os projetos.
   */
  private async encerrar(p: Projeto, de: PaginaProjetos): Promise<void> {
    if (this.encerrando.has(p)) return;
    this.encerrando.add(p);
    try {
      await this.o.servidor.pedir('/api/projeto/fechar', { ws: p.ws }, 15000);
    } catch (e) {
      return this.recusar(de, p.ws, `Não fechei ${p.nome}. `, e);
    } finally {
      this.encerrando.delete(p);
    }
    p.parar();
    p.saindo = p.encerrar().then(() => {
      this.abertos.delete(p.ws);
      this.o.destruir(p);
    });
    this.tirarAba(p);
    this.mexeu();
  }

  /** O app está saindo: primeiro o servidor (marca os agentes e copia as conversas), depois os terminais de todos. */
  sair(): Promise<void> {
    return (this.saida ??= this.fecharTodos());
  }

  private async fecharTodos(): Promise<void> {
    this.fim = true;
    const { servidor } = this.o;
    const todos = this.todos();
    this.guardarAbertos(true);
    for (const p of todos) p.parar();
    if (todos.length) await servidor.encerrar();
    else servidor.parar();
    await Promise.all(todos.map(p => p.encerrar()));
  }
}
