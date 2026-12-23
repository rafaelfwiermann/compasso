// "Recomeçar a sessão": o processo fecha e a mesma conversa abre de novo no mesmo painel. Enquanto isso, a saída do
// processo velho não é queda: não vira falha, nem tira o painel do lugar. Sem Electron aqui (test/recomeco.test.ts).
import type { EstadoTela } from '../comum/ipc';
import type { Avulsos } from './avulsos';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { semResposta, servidorAntigo } from './pedido';
import type { Ptys } from './ptys';
import type { Servidor } from './servidor';

interface Opcoes {
  servidor: Pick<Servidor, 'pedir' | 'alvo' | 'abrirMissao'>;
  avulsos: Pick<Avulsos, 'de' | 'recomecar'>;
  ptys: Pick<Ptys, 'saida'>;
  /** A saída como a de qualquer processo. */
  caiu(id: string, codigo: number): void;
  /** Só a tela fica sabendo que o processo saiu. */
  mostrarSaida(id: string, codigo: number): void;
  erro(mensagem: string): void;
}

export class Recomeco {
  /** Quem está recomeçando, com o código de saída do processo velho, quando ele sair. */
  private em = new Map<string, number | undefined>();
  private orquestradores = new Map<string, string>(); // id do painel: missão
  constructor(private o: Opcoes) {}

  estado(e: EstadoTela): void {
    this.orquestradores = new Map(
      e.missoes.flatMap(m => m.agentes.filter(a => a.papel === 'orquestrador').map(a => [a.id, m.codigo] as const)),
    );
  }

  /** true: a saída é do recomeço, e ninguém mais trata dela. */
  saiu(id: string, codigo: number): boolean {
    if (!this.em.has(id)) return false;
    this.em.set(id, codigo);
    return true;
  }

  async pedir(id: string): Promise<void> {
    if (this.em.has(id)) return;
    this.em.set(id, undefined);
    try {
      if (this.o.avulsos.de(id)) await this.o.avulsos.recomecar(id);
      else await this.agente(id);
    } catch (e) {
      const codigo = this.em.get(id);
      this.em.delete(id);
      if (codigo !== undefined) this.o.caiu(id, codigo);
      const erro = e as Error;
      if (servidorAntigo(erro)) return this.o.erro('Para recomeçar a sessão, feche e abra o compasso.');
      this.o.erro(`Não recomecei. ${semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message)}`);
    } finally {
      this.em.delete(id);
    }
  }

  private async agente(id: string): Promise<void> {
    const saida = this.o.ptys.saida(id);
    const { estado } = await this.o.servidor.pedir<{ estado: string }>(
      '/api/agente/recomecar',
      this.o.servidor.alvo(id),
      30000,
    );
    await saida;
    if (estado !== 'encerrado') return; // o ajudante: o servidor já mandou abrir
    // o orquestrador quem abre é o app; se não abrir, a caixinha das falhas diz por quê
    this.o.mostrarSaida(id, this.em.get(id) ?? 0);
    this.em.delete(id);
    await this.o.servidor.abrirMissao(this.orquestradores.get(id)!);
  }
}
