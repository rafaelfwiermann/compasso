// Os terminais de um projeto que o dono levou para uma janela própria. Para o resto do projeto, isto é a página dele: cada
// mensagem vai para onde o terminal está, e cada terminal só obedece à página em que está. O processo não sabe da troca: o
// que muda de página é a saída guardada, reposta como depois do F5 (recarga.ts). Sem Electron aqui (test/janelas.test.ts).
import type { EstadoTela, ParaMain, ParaRenderer } from '../comum/ipc';
import type { AcaoJanela } from '../comum/janela-terminal';
import type { Mandar, Pagina, Receber } from './pagina';
import type { PaginaTerminais } from './terminais';

/** Uma janela do Windows, já criada, com a página ainda por carregar. */
export interface JanelaAberta {
  pagina: Pagina;
  /** À frente, com o teclado, mesmo minimizada. */
  mostrar(): void;
  /** Sem chamar o `fechou` de quem a abriu. */
  fechar(): void;
}
export interface OpcoesJanelas {
  /** fechou: o dono a fechou, ou a página dela caiu. */
  abrirJanela(fechou: () => void): JanelaAberta;
  /** A janela do compasso à frente, com a página deste projeto. */
  irAoProjeto(): void;
}

const DO_TERMINAL: readonly string[] = [
  'pty-abrir',
  'pty-escrever',
  'pty-redimensionar',
  'imagens-guardar',
  'conversa-copiar',
  'sessao-recomecar',
  'agente-pausa',
] satisfies (keyof ParaMain)[];
const PARA_O_TERMINAL: readonly string[] = [
  'aba-abrir',
  'pty-dados',
  'pty-saiu',
  'imagens-guardadas',
  'conversa-copiada',
  'pausa',
] satisfies (keyof ParaRenderer)[];
/** O cabeçalho, a opção de colar imagem e a recusa de um recomeço. */
const PARA_TODAS: readonly string[] = ['estado', 'config', 'erro'] satisfies (keyof ParaRenderer)[];

/** O painel do agente sai da tela: fechado, ou a missão dele foi arquivada. Pura. */
export const saiuDaTela = (e: Pick<EstadoTela, 'missoes'>, id: string): boolean =>
  e.missoes.some(m => m.agentes.some(a => a.id === id && (a.fechado || !!m.arquivada)));

export class Janelas implements PaginaTerminais {
  private abertas = new Map<string, JanelaAberta>();
  /** O que cada janela nova também pode pedir, só sobre o terminal dela. */
  private ligar: ((id: string, j: JanelaAberta) => void)[] = [];
  private estado?: EstadoTela;
  private config?: ParaRenderer['config'];

  constructor(
    private pagina: Pagina,
    private o: OpcoesJanelas,
  ) {
    pagina.receber('terminal-janela', (id, acao) => this.pedir(id, acao));
  }

  readonly enviar: Mandar = (canal, ...a) => {
    if (canal === 'estado') this.estado = a[0] as EstadoTela;
    if (canal === 'config') this.config = a as ParaRenderer['config'];
    if (PARA_TODAS.includes(canal)) for (const j of this.abertas.values()) j.pagina.enviar(canal, ...a);
    const dona = PARA_O_TERMINAL.includes(canal) ? this.abertas.get(a[0] as string) : undefined;
    dona?.pagina.enviar(canal, ...a);
    // o lugar dele na grade também precisa saber que abriu de novo e que saiu
    if (dona && canal === 'aba-abrir') this.pagina.enviar('aba-fora', ...(a as ParaRenderer['aba-abrir']));
    else if (!dona || canal === 'pty-saiu') this.pagina.enviar(canal, ...a);
    if (canal !== 'estado') return;
    for (const id of [...this.abertas.keys()]) if (saiuDaTela(this.estado!, id)) this.tela.tirar(id);
  };

  readonly receber: Receber = (canal, f) => {
    if (!DO_TERMINAL.includes(canal)) return this.pagina.receber(canal, f);
    this.pagina.receber(canal, (...a) => void (this.abertas.has(a[0] as string) || f(...a)));
    this.ligar.push((id, j) =>
      j.pagina.receber(canal, (...a) => void (a[0] === id && this.abertas.get(id) === j && f(...a))),
    );
  };

  private telaDe = (id: string) => (this.abertas.get(id)?.pagina ?? this.pagina).tela;
  readonly tela = {
    presa: (id: string) => this.telaDe(id).presa(id),
    abrir: (id: string, vivo: boolean) => this.telaDe(id).abrir(id, vivo),
    tamanho: (id: string, cols: number, rows: number) => this.telaDe(id).tamanho(id, cols, rows),
    /** O terminal some de vez: a janela dele vai junto. */
    tirar: (id: string) => {
      const j = this.abertas.get(id);
      this.abertas.delete(id);
      j?.fechar();
      this.pagina.tela.tirar(id);
    },
  };

  paginas = (): Pagina[] => [...this.abertas.values()].map(j => j.pagina);

  /** O projeto está fechando: as janelas vão com ele, sem devolver nada. */
  fecharTodas(): void {
    const todas = [...this.abertas.values()];
    this.abertas.clear();
    for (const j of todas) j.fechar();
  }

  private pedir(id: string, acao: AcaoJanela): void {
    const j = this.abertas.get(id);
    if (acao !== 'trazer') return j ? j.mostrar() : acao === 'abrir' ? this.abrir(id) : undefined;
    if (!j) return;
    this.devolver(id, j);
    this.o.irAoProjeto();
    this.pagina.enviar('aba-ir', id);
  }

  private abrir(id: string): void {
    const aba = this.pagina.tela.ceder(id);
    if (!aba) return; // fechou com o menu aberto
    const j: JanelaAberta = this.o.abrirJanela(() => this.devolver(id, j));
    const { pagina } = j;
    this.abertas.set(id, j);
    for (const ligar of this.ligar) ligar(id, j);
    pagina.receber('terminal-janela', (qual, acao) => void (qual === id && this.pedir(id, acao)));
    pagina.receber('voz-ajustes', () => {
      this.o.irAoProjeto();
      this.pagina.enviar('voz-ajustes');
    });
    pagina.receber('config-ler', () => void (this.config && pagina.enviar('config', ...this.config)));
    pagina.tela.prender(); // carregar, para ela, é como voltar de uma recarga
    pagina.tela.adotar(id, aba);
    if (this.estado) pagina.enviar('estado', this.estado);
    this.pagina.enviar('aba-fora', id, aba.titulo, aba.missao);
    if (aba.saiu !== undefined) this.pagina.enviar('pty-saiu', id, aba.saiu);
    pagina.carregar('janela-terminal.html').catch((e: Error) => {
      if (this.abertas.get(id) !== j) return; // fechada antes de carregar
      console.error(`[janela] ${id}: ${e.message}`);
      this.devolver(id, j);
      this.pagina.enviar('erro', 'A janela não abriu, e o terminal voltou para a grade. Tente de novo.');
    });
  }

  private devolver(id: string, j: JanelaAberta): void {
    if (this.abertas.get(id) !== j) return;
    this.abertas.delete(id);
    const aba = j.pagina.tela.ceder(id);
    j.fechar();
    if (aba) this.pagina.tela.adotar(id, aba);
  }
}

// ---------- onde a janela abre ----------

interface Retangulo {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Lugar extends Retangulo {
  maximizada: boolean;
}

const TAMANHO = { width: 960, height: 640 };
const FOLGA = 10; // px que o Windows deixa passar da borda numa janela encostada nela
const DEGRAU = 32; // px entre uma janela e a que abriria em cima dela

/**
 * Onde abrir: o lugar guardado, se a barra dela ainda aparece em alguma tela; senão, no meio da principal (a primeira de
 * `telas`, que são as áreas de trabalho). ocupados: as já abertas, para a nova não cobrir nenhuma por inteiro. Pura.
 */
export function lugarDaJanela(guardado: unknown, telas: Retangulo[], ocupados: Retangulo[]): Lugar {
  const g = (typeof guardado === 'object' && guardado ? guardado : {}) as Record<string, unknown>;
  const n = (v: unknown, padrao: number) => (Number.isSafeInteger(v) ? (v as number) : padrao);
  const { x, y, width, height } = { x: n(g.x, NaN), y: n(g.y, NaN), width: n(g.width, 0), height: n(g.height, 0) };
  const meio = x + width / 2;
  const alcanca = telas.some(
    t => meio >= t.x && meio < t.x + t.width && y >= t.y - FOLGA && y < t.y + t.height - 2 * DEGRAU,
  );
  const tamanho = width > 0 && height > 0 ? { width, height } : TAMANHO;
  const [t] = telas;
  const cabe = { width: Math.min(tamanho.width, t.width), height: Math.min(tamanho.height, t.height) };
  const lugar = alcanca
    ? { x, y, ...tamanho }
    : {
        x: Math.round(t.x + (t.width - cabe.width) / 2),
        y: Math.round(t.y + (t.height - cabe.height) / 2),
        ...cabe,
      };
  const perto = (a: number, b: number) => Math.abs(a - b) < DEGRAU / 2;
  while (ocupados.some(o => perto(o.x, lugar.x) && perto(o.y, lugar.y))) {
    lugar.x += DEGRAU;
    lugar.y += DEGRAU;
  }
  return { ...lugar, maximizada: g.maximizada === true };
}
