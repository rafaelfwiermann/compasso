// A conversa com o orquestrador vista em balões: escreve no terminal dele o que o dono mandou pela caixa, confirma, e
// repassa à tela o que o servidor lê da transcrição (nucleo/conversa.go). Sem Electron aqui: tudo o que vem de fora entra
// pelo construtor (test/conversa.test.ts). O texto do dono nunca vai para log nem para mensagem de erro.
import { setTimeout as dormir } from 'timers/promises';
import type {
  EstadoTela,
  ItemConversa,
  MotivoEnvio,
  PaginaConversa,
  ParaRenderer,
  ParteEnvio,
  SituacaoEnvio,
} from '../comum/ipc';
import type { Ptys } from './ptys';
import type { Arvore } from './estado';
import {
  apertou,
  confirmou,
  ficou,
  porEnviar,
  respondida,
  sujo,
  teclas,
  vazio,
  type PorEnviar,
  type Rascunho,
} from './rascunho';
import { servidorAntigo } from './pedido';
import type { Servidor } from './servidor';

export interface Relogio {
  agora(): number;
  /** Volta antes, sem erro, se o sinal abortar. */
  esperar(ms: number, sinal?: AbortSignal): Promise<void>;
}
const relogioReal: Relogio = {
  agora: Date.now,
  esperar: (ms, sinal) => dormir(ms, undefined, { signal: sinal }).catch(() => {}),
};

interface Opcoes {
  ptys: Pick<Ptys, 'escrever' | 'vivos' | 'saida'>;
  servidor: Pick<Servidor, 'pedir' | 'alvo' | 'ws'>;
  enviar<C extends 'conversa' | 'conversa-envio' | 'erro'>(canal: C, ...a: ParaRenderer[C]): void;
  /** A mensagem ficou, ou pode ter ficado, escrita no terminal. */
  ficouNoTerminal?(id: string): void;
  /** Antes de enviar: traz o pausado de volta. false: não voltou. */
  acordar?(id: string): Promise<boolean>;
  relogio?: Relogio;
}

/** GET /api/conversa. */
export interface PaginaServidor {
  itens: ItemConversa[];
  depois: string; // texto fechado: só se devolve
  antes: string;
  ocupado: boolean;
  /** A última mensagem que o Claude confirmou. n volta a zero com o servidor: vale "mudou", não "aumentou". */
  recebida: { n: number; inicio: string };
  aviso: '' | 'formato' | 'sem-arquivo';
}

const PAUSA_MS = 300; // entre colar e o Enter
const LETRAS_POR_MS = 50; // o Claude levou 0,6 s para engolir 33 mil letras; a pausa cresce com o texto
const PAUSA_MAX_MS = 5000;
const CONFIRMAR_MS = 5000;
const INTERROMPER_MS = 10000;
const TENTAR_MS = 2000; // servidor fora
const RAPIDO_MS = 10000; // prazo do pedido que não espera novidade
const LONGO_MS = 35000; // o servidor segura até 25 s
const INICIO_INTEIRO = 200; // com menos letras que isso, recebida.inicio é a mensagem inteira

const ESC = '\x1b';
const colar = (s: string) => `${ESC}[200~${s.replace(/\n/g, '\r')}${ESC}[201~`;

/** Um ESC no meio do texto encerraria o colar, e o que viesse depois valeria como tecla. */
const limpar = (s: string) =>
  // eslint-disable-next-line no-control-regex
  s.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');

/**
 * O que colar, na ordem. O texto digitado vai em pedaços de até 2 quebras de linha e 700 letras: acima disso o Claude Code
 * o trata como colado de outro lugar. O que o dono colou vai inteiro, para manter essa marca.
 */
export function colagens(partes: ParteEnvio[]): string[] {
  const saida: string[] = [];
  for (const { texto, colado } of partes) {
    if (colado) {
      saida.push(texto);
      continue;
    }
    let pedaco = '';
    let quebras = 0;
    for (const c of texto) {
      if (pedaco.length >= 700 || (c === '\n' && quebras === 2)) {
        saida.push(pedaco);
        pedaco = '';
        quebras = 0;
      }
      pedaco += c;
      if (c === '\n') quebras++;
    }
    saida.push(pedaco);
  }
  return saida.filter(Boolean);
}

/** Termina no caminho completo de uma imagem. Só o fim interessa: um colado pode ter 1 MB numa linha. */
const terminaEmImagem = (s: string) => {
  const fim = s.trimEnd().slice(-1000);
  return /\.(?:png|jpe?g|gif|webp|bmp)["']?$/i.test(fim) && /(?:^|[\s"'])(?:[a-z]:)?[\\/][^\n]*$/i.test(fim);
};

const juntar = (s: string) => s.replace(/\s+/g, ' ').trim();
const MARCA_COLADO = /<\/?pasted_content[^>]*>|\[Pasted text[^\]]*\]/g;

/** A mensagem confirmada pelo Claude é a que se mandou? Compara só até o primeiro texto colado, que chega com marcas. */
export function mesmoComeco(partes: ParteEnvio[], inicio: string): boolean {
  const i = partes.findIndex(p => p.colado && p.texto.trim());
  const digitado = juntar((i < 0 ? partes : partes.slice(0, i)).map(p => p.texto).join(''));
  const chegou = juntar(inicio.replace(MARCA_COLADO, ' '));
  if (!digitado) {
    const colado = juntar(partes[i]?.texto ?? '');
    if (inicio.trimStart().startsWith('[Pasted text')) return true;
    return !!chegou && (colado.startsWith(chegou) || chegou.startsWith(colado));
  }
  if (chegou.startsWith(digitado)) return true;
  return Array.from(inicio).length >= INICIO_INTEIRO && !!chegou && digitado.startsWith(chegou);
}

// a recusa por HTTP traz status; a queda, não
const status = (e: unknown) => (e as { status?: number }).status ?? 0;

export class Conversa {
  private vista?: { id: string; fim: AbortController; antes?: string };
  private filas = new Map<string, Promise<void>>();
  private interrompendo = new Set<string>();
  private perguntando = new Set<string>();
  private abrindo = new Set<string>();
  /** Por processo (veja sessao): reaberto, a caixa do terminal começa vazia. */
  private rascunhos = new WeakMap<object, Rascunho>();
  private toques = new WeakMap<object, number>();
  private vim = new WeakSet<object>();
  /** Com um aviso de abertura na tela, ainda sem resposta. */
  private avisos = new WeakSet<object>();
  private relogio: Relogio;
  constructor(private o: Opcoes) {
    this.relogio = o.relogio ?? relogioReal;
  }

  // ---------- o que o dono faz no terminal ----------

  /** Cada estado que vai para a tela: diz se a tecla é resposta a uma pergunta. */
  estado(e: EstadoTela): void {
    const orqs = e.missoes.flatMap(m => m.agentes.filter(a => a.papel === 'orquestrador'));
    this.perguntando = new Set(orqs.filter(a => a.precisa).map(a => a.id));
    this.abrindo = new Set(orqs.filter(a => a.situacao === 'abrindo').map(a => a.id));
  }

  /** O que o terminal mostrou. O modo vim e o aviso de abertura (pasta, bypass, MCP) só se reconhecem pelo rodapé. */
  // shortcut: com o aviso escondido (hideVimModeIndicator), digitar e apagar no vim passa por caixa vazia; trocar quando
  // o Claude Code disser o modo por um hook
  mostrou(id: string, dados: string): void {
    const vim = /-- (?:INSERT|NORMAL|VISUAL)/.test(dados);
    // eslint-disable-next-line no-control-regex -- na primeira pintura, os espaços vêm como avanço do cursor
    const aviso = /enter(?: |\x1b\[1C)to(?: |\x1b\[1C)confirm/i.test(dados);
    const sessao = (vim || aviso) && this.sessao(id);
    if (!sessao) return;
    if (vim) this.vim.add(sessao);
    if (aviso) this.avisos.add(sessao);
  }

  /** Tudo o que a tela escreve no terminal. */
  digitou(id: string, dados: string): void {
    const sessao = this.sessao(id);
    const ts = teclas(dados);
    if (!sessao || !ts.length) return;
    this.toques.set(sessao, this.toque(sessao) + 1);
    for (const t of ts) {
      // só com o aviso à vista: sem ele, a tecla dada enquanto o Claude abre cai na caixa
      const noAviso = this.abrindo.has(id) && this.avisos.has(sessao);
      const perguntando = noAviso || this.perguntando.has(id);
      apertou(this.rascunho(sessao), t, { agora: this.relogio.agora(), perguntando, vim: this.vim.has(sessao) });
      if (/^[\r1-9]$/.test(t)) this.avisos.delete(sessao); // respondido; o próximo aviso se mostra de novo
    }
  }

  /** O que as teclas do dono deixaram por enviar neste terminal. */
  porEnviar(id: string): PorEnviar {
    const sessao = this.sessao(id);
    const r = sessao && this.rascunhos.get(sessao);
    return r ? porEnviar(r) : 'nao';
  }

  /**
   * O mesmo para quem vai fechar o processo: só 'nao' com a caixa vazia com certeza. Um Enter ainda sem confirmação conta,
   * e a transcrição é lida para confirmá-lo (quem não está na conversa nunca seria confirmado).
   */
  async textoPorEnviar(id: string): Promise<PorEnviar> {
    const sessao = this.sessao(id);
    const r = sessao && this.rascunhos.get(sessao);
    if (!r || !sujo(r)) return 'nao';
    if (r.enter || r.devolvida) {
      try {
        const p = await this.pagina(id);
        this.observar(id, p);
        if (p.aviso !== 'formato' && respondida(p.itens)) r.devolvida = false;
      } catch (e) {
        console.error(`[conversa] conferir o texto: ${(e as Error).message}`); // sem ela, segue como não confirmado
      }
    }
    if (!sujo(r)) return 'nao';
    const texto = porEnviar(r);
    return texto === 'nao' ? 'talvez' : texto;
  }

  private rascunho(sessao: object): Rascunho {
    const r = this.rascunhos.get(sessao) ?? vazio();
    this.rascunhos.set(sessao, r);
    return r;
  }

  private toque(sessao: object): number {
    return this.toques.get(sessao) ?? 0;
  }

  /** Uma mensagem ou um comando que chegou depois do Enter: a caixa do terminal esvaziou. */
  private observar(id: string, p: PaginaServidor, outraRecebida = false): void {
    const sessao = this.sessao(id);
    const r = sessao && this.rascunhos.get(sessao);
    if (!r?.enter) return;
    const chegou = p.itens.some(
      i => (i.tipo === 'dono' || i.tipo === 'fila' || i.tipo === 'comando') && Date.parse(i.em) >= r.enter,
    );
    if (chegou || outraRecebida) confirmou(r);
  }

  // ---------- enviar e interromper ----------

  /** Um envio por vez em cada terminal, na ordem dos pedidos. A resposta vai em 'conversa-envio'. */
  enviar(n: number, id: string, partes: ParteEnvio[]): Promise<void> {
    return this.vez(id, async () => {
      let r: [SituacaoEnvio, MotivoEnvio];
      try {
        r = await this.envio(
          id,
          partes.map(p => ({ ...p, texto: limpar(p.texto) })),
        );
      } catch (e) {
        console.error(`[conversa] enviar: ${(e as Error).message}`);
        r = ['recusada', !this.sessao(id) ? 'fechado' : servidorAntigo(e) ? 'servidor-antigo' : 'servidor'];
      }
      this.o.enviar('conversa-envio', n, ...r);
      if (r[0] === 'no-terminal' || r[0] === 'sem-confirmacao') this.o.ficouNoTerminal?.(id);
    });
  }

  private async envio(id: string, partes: ParteEnvio[]): Promise<[SituacaoEnvio, MotivoEnvio]> {
    const texto = partes.map(p => p.texto).join('');
    const pedacos = colagens(partes);
    if (!texto.trim()) return ['recusada', 'vazia'];
    if (/^\s*!/.test(texto)) return ['recusada', 'comando-windows'];
    // colado assim, o Claude lê o arquivo sem esperar: a mensagem sai sem a imagem, que gruda na seguinte
    if (pedacos.some(terminaEmImagem)) return ['recusada', 'imagem'];
    // "@algo" no fim abre a lista de arquivos, e "\" faria do Enter uma quebra de linha
    if (/(?:^|\s)@\S*$|\\$/.test(texto)) pedacos.push(' ');
    if (this.o.acordar && !(await this.o.acordar(id))) return ['recusada', 'pausado'];

    const sessao = this.sessao(id);
    if (!sessao) return ['recusada', 'fechado'];
    const base = await this.pagina(id);
    this.observar(id, base);
    const r = this.rascunho(sessao);
    if (base.aviso !== 'formato' && respondida(base.itens)) r.devolvida = false;
    const antes = await this.impedimento(id, sessao);
    if (antes) return ['recusada', antes];
    const toque = this.toque(sessao);
    this.o.ptys.escrever(id, pedacos.map(colar).join(''));

    if (/^\s*\//.test(texto)) {
      ficou(r);
      return ['no-terminal', 'comando'];
    }
    await this.relogio.esperar(PAUSA_MS + Math.min(texto.length / LETRAS_POR_MS, PAUSA_MAX_MS));
    let depois = await this.impedimento(id, sessao).catch((): MotivoEnvio => 'servidor');
    if (depois === 'fechado') return ['recusada', 'fechado'];
    // agora há texto na caixa: até a tecla que não deixa nada na vazia pode mudar o que o Enter faz
    if (!depois && this.toque(sessao) !== toque) depois = 'digitado';
    if (depois) {
      ficou(r);
      return ['no-terminal', depois];
    }
    const enter = this.relogio.agora();
    this.o.ptys.escrever(id, '\r');

    const confirmou = await this.ate(
      id,
      base.depois,
      p => p.recebida.n !== base.recebida.n && mesmoComeco(partes, p.recebida.inicio),
      CONFIRMAR_MS,
    );
    if (confirmou) return [base.ocupado ? 'na-fila' : 'enviada', ''];
    ficou(r, enter);
    return ['sem-confirmacao', this.sessao(id) === sessao ? '' : 'fechado'];
  }

  /** Manda um Esc se ele está trabalhando. Travado até o servidor dizer que parou. */
  interromper(id: string): Promise<void> {
    if (this.interrompendo.has(id)) return Promise.resolve();
    this.interrompendo.add(id);
    return this.vez(id, async () => {
      let parou = Promise.resolve(true);
      try {
        const sessao = this.sessao(id);
        const base = await this.pagina(id);
        if (!sessao || !base.ocupado) return;
        const motivo = await this.impedimento(id, sessao);
        if (motivo === 'pergunta')
          return this.o.enviar('erro', 'Não interrompi: há uma pergunta aberta. Responda no terminal.');
        if (motivo === 'incerto')
          return this.o.enviar('erro', 'Não interrompi: não sei se há uma pergunta aberta. Veja o terminal.');
        if (motivo === 'fechado' || motivo === 'abrindo') return;
        this.digitou(id, ESC); // o Claude pode devolver a mensagem para a caixa, como no Esc do dono
        this.o.ptys.escrever(id, ESC);
        parou = this.ate(id, base.depois, p => !p.ocupado, INTERROMPER_MS);
        await this.relogio.esperar(PAUSA_MS); // um colar logo atrás do Esc viraria outra tecla
      } catch (e) {
        this.o.enviar('erro', `Não interrompi: ${(e as Error).message}. Use o Esc no terminal.`);
      } finally {
        void parou.then(() => this.interrompendo.delete(id));
      }
    });
  }

  /** Uma coisa de cada vez em cada terminal: enviar, interromper e pausar. */
  vez(id: string, f: () => Promise<void>): Promise<void> {
    const vez = (this.filas.get(id) ?? Promise.resolve()).then(f);
    this.filas.set(id, vez);
    return vez;
  }

  /** Identifica o processo que está no terminal: reaberto com o mesmo id, é outro. */
  private sessao(id: string): object | undefined {
    return this.o.ptys.vivos().includes(id) ? this.o.ptys.saida(id) : undefined;
  }

  /**
   * Por que não escrever agora. Pergunta ao servidor na hora: o estado que vai para a tela chega atrasado, e um Enter com
   * pergunta aberta a responderia.
   */
  private async impedimento(id: string, sessao: object): Promise<MotivoEnvio> {
    const a = await this.agente(id);
    if (this.sessao(id) !== sessao) return 'fechado';
    if (a?.estado === 'abrindo') return 'abrindo';
    if (a?.estado !== 'vivo') return 'fechado';
    if (a.trava === 'abrindo') return 'abrindo';
    if (a.esperando) return 'pergunta';
    if (a.trava) return 'incerto';
    return sujo(this.rascunho(sessao)) ? 'digitado' : '';
  }

  private async agente(id: string) {
    const { ws, agente } = this.o.servidor.alvo(id);
    const rota = `/api/arvore?ws=${encodeURIComponent(ws)}`;
    const arvore = await this.o.servidor.pedir<Arvore>(rota, undefined, RAPIDO_MS);
    return arvore.missoes.flatMap(m => m.agentes).find(a => a.id === agente);
  }

  /** Acompanha a conversa a partir da posição até a condição valer; false se o prazo acabar antes. */
  private async ate(id: string, depois: string, vale: (p: PaginaServidor) => boolean, ms: number): Promise<boolean> {
    const fim = new AbortController();
    void this.relogio.esperar(ms, fim.signal).then(() => fim.abort());
    try {
      while (!fim.signal.aborted) {
        try {
          const p = await this.pagina(id, { depois }, fim.signal);
          if (vale(p)) return true;
          if (p.depois === depois) await this.relogio.esperar(PAUSA_MS, fim.signal);
          depois = p.depois;
        } catch {
          await this.relogio.esperar(PAUSA_MS, fim.signal); // servidor fora: ainda pode voltar dentro do prazo
        }
      }
      return false;
    } finally {
      fim.abort();
    }
  }

  // ---------- mostrar a conversa ----------

  /** Acompanha a conversa do agente até ver outra ou fechar. */
  ver(id: string): void {
    this.fechar();
    const vista = { id, fim: new AbortController() };
    this.vista = vista;
    void this.seguir(id, vista.fim.signal);
  }

  fechar(): void {
    this.vista?.fim.abort();
    this.vista = undefined;
  }

  private async seguir(id: string, sinal: AbortSignal): Promise<void> {
    let ultima: PaginaServidor | undefined;
    let recomecar = true;
    const situacao = (aviso: PaginaConversa['aviso']) =>
      this.o.enviar('conversa', id, { parte: 'situacao', itens: [], antes: '', ocupado: !!ultima?.ocupado, aviso });
    let falha: PaginaConversa['aviso'] = '';
    while (!sinal.aborted) {
      try {
        // de volta da queda, o pedido longo só responderia com novidade: um curto mostra que o servidor voltou
        if (falha === 'sem-servidor') {
          await this.agente(id);
          if (sinal.aborted) return;
          if (!recomecar) situacao(ultima?.aviso ?? '');
          falha = '';
        }
        const p = await this.pagina(id, recomecar ? {} : { depois: ultima!.depois }, sinal);
        if (sinal.aborted) return;
        this.observar(id, p, !recomecar && p.recebida.n !== ultima!.recebida.n);
        if (!recomecar && p.depois === ultima!.depois) {
          await this.relogio.esperar(PAUSA_MS, sinal); // servidor saindo responde na hora, sem novidade
          continue;
        }
        const { itens, antes, ocupado, aviso } = p;
        this.o.enviar('conversa', id, { parte: recomecar ? 'inicio' : 'novos', itens, antes, ocupado, aviso });
        ultima = p;
        recomecar = false;
        falha = '';
      } catch (e) {
        if (sinal.aborted) return;
        if (servidorAntigo(e)) return situacao('servidor-antigo');
        const recusou = status(e) && status(e) !== 503;
        if (recusou) recomecar = true; // a posição pode não valer mais
        const nova = recusou ? 'falhou' : 'sem-servidor';
        if (nova !== falha) {
          console.error(`[conversa] ${(e as Error).message}`);
          situacao(nova);
        }
        falha = nova;
        await this.relogio.esperar(TENTAR_MS, sinal);
      }
    }
  }

  /** Os itens antigos. Na falha, a página volta vazia e com a mesma posição, para a tela poder pedir de novo. */
  async antigos(id: string, posicao: string): Promise<void> {
    const vista = this.vista;
    if (vista?.id !== id || vista.antes === posicao) return;
    vista.antes = posicao;
    let pagina: PaginaConversa = { parte: 'antigos', itens: [], antes: posicao, ocupado: false, aviso: 'falhou' };
    try {
      const { itens, antes } = await this.pagina(id, { antes: posicao }, vista.fim.signal);
      pagina = { ...pagina, itens, antes, aviso: '' };
    } catch (e) {
      if (!vista.fim.signal.aborted) console.error(`[conversa] antigos: ${(e as Error).message}`);
    }
    vista.antes = undefined;
    if (!vista.fim.signal.aborted) this.o.enviar('conversa', id, pagina);
  }

  private async pagina(
    id: string,
    posicao: { depois?: string; antes?: string } = {},
    sinal?: AbortSignal,
  ): Promise<PaginaServidor> {
    const { ws, agente } = this.o.servidor.alvo(id);
    const q = new URLSearchParams({ ws, agente: String(agente), ...posicao });
    const prazo = posicao.depois ? LONGO_MS : RAPIDO_MS;
    return this.o.servidor.pedir<PaginaServidor>(`/api/conversa?${q}`, undefined, prazo, sinal);
  }

  // ---------- missão ----------

  /** O nome novo volta para a tela pelo estado. */
  async renomear(missao: string, nome: string): Promise<void> {
    try {
      await this.o.servidor.pedir('/api/renomear', { ws: this.o.servidor.ws(), alvo: missao, nome }, RAPIDO_MS);
    } catch (e) {
      this.o.enviar('erro', `Não renomeei a missão: ${(e as Error).message}`);
    }
  }
}
