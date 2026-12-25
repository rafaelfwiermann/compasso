// Avisa o servidor de que o dono está escrevendo ao orquestrador, para a pergunta com prazo não vencer no meio da frase
// (POST /api/orquestrador/escrevendo). Sem Electron aqui; quem marca o passo é o projeto.ts. O texto nunca é mandado.
import type { Config, EstadoTela } from '../comum/ipc';
import { servidorAntigo } from './pedido';
import { teclas, type PorEnviar } from './rascunho';
import type { Servidor } from './servidor';

const ROTA = '/api/orquestrador/escrevendo';
/** Menos que o menor prazo do servidor (10 s): cada aviso recomeça a contagem. */
const CADA_MS = 3000;
/** Quando não dá para saber se sobrou texto no terminal: por quanto tempo depois da última tecla ainda se avisa. */
export const DUVIDA_MS = 60000;
const PEDIDO_MS = 5000;

interface Opcoes {
  /** O que as teclas do dono deixaram por enviar no terminal. */
  terminal(id: string): PorEnviar;
  servidor: Pick<Servidor, 'pedir' | 'alvo'>;
  agora?(): number;
}

export class Escrevendo {
  private orquestradores = new Map<string, string>(); // missão: o painel do orquestrador vivo dela
  private caixas = new Set<string>(); // missões com texto na caixa da conversa
  private tocados = new Map<string, number>(); // painel: a última tecla do dono
  private avisados = new Map<string, number>();
  private antigo = false;
  private falha = ''; // a última que foi para o log
  private configs: Promise<void> = Promise.resolve();
  private agora: () => number;
  constructor(private o: Opcoes) {
    this.agora = o.agora ?? Date.now;
  }

  /**
   * Entrega a configuração à tela, na ordem em que chegou. O servidor de antes do prazo já devolvia os dois campos dele
   * sem usar: sem a rota, eles saem, e a tela não mostra uma opção que não faz nada.
   */
  config(c: Config | null, entregar: (c: Config | null) => void): Promise<void> {
    return (this.configs = this.configs.then(async () => {
      if (c?.pergunta_prazo_ligado === undefined || (await this.temRota())) return entregar(c);
      entregar({ ...c, pergunta_prazo_ligado: undefined, pergunta_prazo_s: undefined });
    }));
  }

  /** A rota é só de POST: ao GET, o servidor que a tem responde 405, e o antigo, 404. */
  private temRota(): Promise<boolean> {
    return this.o.servidor.pedir(ROTA, undefined, PEDIDO_MS).then(
      () => false,
      e => (e as { status?: number }).status === 405,
    );
  }

  estado(e: EstadoTela): void {
    this.orquestradores = new Map(
      e.missoes.flatMap(m => {
        const a = m.agentes.find(x => x.papel === 'orquestrador' && !x.anterior && x.situacao !== 'encerrado');
        return a ? [[m.codigo, a.id] as const] : [];
      }),
    );
  }

  /** Tudo o que a tela escreve num terminal, depois de o rascunho dele ser acertado. */
  digitou(id: string, dados: string): void {
    if (teclas(dados).length) this.tocou(id); // resposta automática do terminal não é o dono
  }

  /** Há, ou pode haver, texto novo no terminal. */
  tocou(id: string): void {
    this.tocados.set(id, this.agora());
    this.passo();
  }

  /** A caixa da conversa da missão tem texto, ou deixou de ter. */
  caixa(missao: string, tem: boolean): void {
    if (!tem) return void this.caixas.delete(missao);
    this.caixas.add(missao);
    this.passo();
  }

  /** Avisa por quem tem o que enviar e não foi avisado há pouco. */
  passo(): void {
    if (this.antigo) return;
    const agora = this.agora();
    for (const [missao, id] of this.orquestradores) {
      if (!this.caixas.has(missao) && !this.noTerminal(id, agora)) continue;
      if (agora - (this.avisados.get(id) ?? -Infinity) < CADA_MS) continue;
      this.avisados.set(id, agora);
      void this.avisar(id);
    }
  }

  private noTerminal(id: string, agora: number): boolean {
    const tocado = this.tocados.get(id);
    if (tocado === undefined) return false;
    const tem = this.o.terminal(id);
    return tem === 'sim' || (tem === 'talvez' && agora - tocado < DUVIDA_MS);
  }

  private async avisar(id: string): Promise<void> {
    try {
      await this.o.servidor.pedir(ROTA, this.o.servidor.alvo(id), PEDIDO_MS);
      this.falha = '';
    } catch (e) {
      if (servidorAntigo(e)) return void (this.antigo = true); // sem a rota não há prazo a segurar
      const { message } = e as Error;
      if (message !== this.falha) console.error(`[escrevendo] ${message}`);
      this.falha = message;
    }
  }
}
