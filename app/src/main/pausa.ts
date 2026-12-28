// Pausar e continuar um agente, no lado principal (o servidor: nucleo/pausar.go e despausar.go): o que o menu pergunta, as
// teclas presas enquanto o pedido não volta, a saída do processo pausado e a mensagem da conversa que traz o orquestrador.
// Os avulsos ficam de fora: o app não sabe se um deles está trabalhando. Sem Electron aqui (test/pausa.test.ts).
import { setTimeout as dormir } from 'timers/promises';
import type { EstadoTela, PodePausar } from '../comum/ipc';
import type { AcaoPausa, RespostaPausa } from '../comum/pausa';
import type { Conversa } from './conversa';
import type { Arvore } from './estado';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { noLog, semResposta, servidorAntigo } from './pedido';
import type { Ptys } from './ptys';
import { escrito, semUltima, teclas } from './rascunho';
import type { Servidor } from './servidor';
import type { Terminais } from './terminais';

interface Opcoes {
  servidor: Pick<Servidor, 'pedir' | 'alvo'>;
  terminais: Pick<Terminais, 'segurar' | 'digitar' | 'caiu'>;
  conversa: Pick<Conversa, 'textoPorEnviar' | 'vez'>;
  ptys: Pick<Ptys, 'vivos'>;
  responder(id: string, r: RespostaPausa): void;
  /** Só a tela fica sabendo que o processo saiu. */
  mostrarSaida(id: string, codigo: number): void;
  /** O intervalo entre duas olhadas em quem está voltando. */
  passo?(): Promise<void>;
}

const OLHADAS = 180; // de meio em meio segundo: 90 s, mais que os 60 que o servidor dá a quem abre
const TEM_TEXTO = 'tem texto escrito e não enviado no terminal: envie ou apague antes, porque ele se perderia';
const PODE_TER = 'pode ter texto não enviado no terminal, e ele se perderia: envie ou apague antes';
const resposta = (acao: AcaoPausa, mais: Partial<RespostaPausa> = {}): RespostaPausa => ({
  ...{ acao, motivo: '', codigo: '', memoria: 0 },
  ...mais,
});

/** O que se digitou nas teclas presas, sem o Enter: nada é enviado sem o dono ver. */
export function soDigitado(presas: string[]): string {
  let texto = '';
  for (const t of teclas(presas.join(''))) texto = t === '\x7f' ? semUltima(texto) : texto + (escrito(t) ?? '');
  return texto.trim() ? texto : '';
}

function frase(e: unknown): string {
  const erro = e as Error;
  if (servidorAntigo(erro)) return 'Feche e abra o compasso para pausar.';
  return semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message);
}

export class Pausa {
  /** Quem está sendo pausado. feito: o servidor já pausou e falta a saída; codigo: ela chegou antes da resposta. */
  private em = new Map<string, { feito: boolean; codigo?: number }>();
  private pausados = new Set<string>(); // e os que ainda estão voltando
  private codigos = new Map<string, string>(); // id do painel: A3
  /** Digitado durante o pedido: vai para a caixa dele quando voltar. visto: a árvore já o mostrou pausado. */
  private guardado = new Map<string, { texto: string; visto: boolean; indo?: boolean }>();
  constructor(private o: Opcoes) {}

  pedir(id: string, acao: AcaoPausa): Promise<unknown> {
    return this[acao](id);
  }

  estado(e: EstadoTela): void {
    for (const a of e.missoes.flatMap(m => m.agentes)) {
      this.codigos.set(a.id, a.codigo);
      const g = this.guardado.get(a.id);
      if (a.fechado) this.guardado.delete(a.id);
      else if (a.pausado) {
        this.pausados.add(a.id);
        if (g) g.visto = true;
      } else if (a.situacao !== 'abrindo') {
        this.pausados.delete(a.id);
        if (g?.visto && !g.indo) void this.entregar(a.id, g);
      }
    }
  }

  /** true: a saída é da pausa, e ninguém mais trata dela. */
  saiu(id: string, codigo: number): boolean {
    const p = this.em.get(id);
    if (!p) return false;
    if (p.feito) {
      this.em.delete(id);
      this.o.mostrarSaida(id, codigo);
    } else p.codigo = codigo;
    return true;
  }

  private async ver(id: string): Promise<void> {
    try {
      const { ws, agente } = this.o.servidor.alvo(id);
      const rota = `/api/agente/pausar?ws=${encodeURIComponent(ws)}&agente=${agente}`;
      const r = await this.o.servidor.pedir<PodePausar>(rota, undefined, 15000);
      let { codigo = '', motivo = '' } = r;
      const texto = r.pode ? await this.o.conversa.textoPorEnviar(id) : 'nao';
      if (texto !== 'nao') {
        codigo = 'texto';
        motivo = `${this.codigos.get(id) ?? 'Ele'} ${texto === 'sim' ? TEM_TEXTO : PODE_TER}`;
      }
      this.o.responder(id, resposta('ver', { codigo, motivo, memoria: r.memoria }));
    } catch (e) {
      this.o.responder(id, resposta('ver', { codigo: 'erro', motivo: frase(e) }));
    }
  }

  private pausar(id: string): Promise<void> {
    if (this.em.has(id)) return Promise.resolve();
    const p: { feito: boolean; codigo?: number } = { feito: false };
    this.em.set(id, p);
    return this.o.conversa.vez(id, async () => {
      const soltar = this.o.terminais.segurar(id); // entre a tecla e o hook dela há uma fresta
      try {
        const texto = await this.o.conversa.textoPorEnviar(id);
        const pedido = { ...this.o.servidor.alvo(id), texto };
        const { memoria } = await this.o.servidor.pedir<{ memoria: number }>('/api/agente/pausar', pedido, 60000);
        const digitado = soDigitado(soltar());
        if (digitado) this.guardado.set(id, { texto: digitado, visto: false });
        this.pausados.add(id);
        this.o.responder(id, resposta('pausar', { memoria }));
        if (p.codigo === undefined) p.feito = true;
        else {
          this.em.delete(id);
          this.o.mostrarSaida(id, p.codigo);
        }
      } catch (e) {
        this.em.delete(id);
        for (const d of soltar()) this.o.terminais.digitar(id, d);
        if (p.codigo !== undefined) this.o.terminais.caiu(id, p.codigo); // saiu por conta própria no meio
        this.o.responder(id, resposta('pausar', { motivo: frase(e) }));
      }
    });
  }

  private async continuar(id: string): Promise<boolean> {
    try {
      await this.o.servidor.pedir('/api/agente/continuar', this.o.servidor.alvo(id), 30000);
      this.o.responder(id, resposta('continuar'));
      return true;
    } catch (e) {
      this.o.responder(id, resposta('continuar', { motivo: frase(e) }));
      return false;
    }
  }

  /** A conversa vai escrever a ele. Pausado, ou ainda voltando: traz de volta e espera poder receber. false: não voltou. */
  async acordar(id: string): Promise<boolean> {
    if (!this.pausados.has(id)) return true;
    const x = await this.agente(id);
    if (x?.pausado && !(await this.continuar(id))) return false;
    return this.pronto(id);
  }

  private async entregar(id: string, g: { texto: string; indo?: boolean }): Promise<void> {
    g.indo = true;
    try {
      if (!(await this.pronto(id))) return;
      this.guardado.delete(id);
      this.o.terminais.digitar(id, `\x1b[200~${g.texto}\x1b[201~`);
    } catch (e) {
      console.error(`[pausa] ${id}: o que foi digitado fica para a próxima: ${noLog(e as Error)}`);
    } finally {
      g.indo = false;
    }
  }

  /** Espera o processo novo estar de pé e o Claude, pronto. */
  private async pronto(id: string): Promise<boolean> {
    for (let i = 0; i < OLHADAS; i++) {
      const x = await this.agente(id);
      if (!x || x.pausado?.falha) return false;
      if (x.estado === 'vivo' && !x.trava && !x.pausado && this.o.ptys.vivos().includes(id)) return true;
      await (this.o.passo?.() ?? dormir(500));
    }
    return false;
  }

  private async agente(id: string) {
    const { ws, agente } = this.o.servidor.alvo(id);
    const rota = `/api/arvore?ws=${encodeURIComponent(ws)}`;
    const arvore = await this.o.servidor.pedir<Arvore>(rota, undefined, 10000);
    return arvore.missoes.flatMap(m => m.agentes).find(a => a.id === agente);
  }
}
