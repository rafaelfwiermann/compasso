// Fechar o app: conta os processos que vão encerrar, pede a confirmação na tela e, se ela não responde, no aviso do próprio
// Windows. Sem Electron aqui (test/saida.test.ts); quem encerra é o before-quit de index.ts.
import type { AvisoSaida, EstadoTela, PassoSaida } from '../comum/ipc';
import { Avulsos } from './avulsos';

const conta = (n: number, um: string, varios: string) => (n ? [`${n} ${n > 1 ? varios : um}`] : []);
const juntar = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : (l[0] ?? ''));

/** vivos: os ids dos terminais com processo, os mesmos que o fechar encerra. Pura. */
export function avisoSaida(vivos: string[], estado?: EstadoTela): AvisoSaida {
  const agentes = new Map((estado?.missoes ?? []).flatMap(m => m.agentes.map(a => [a.id, a] as const)));
  const dePapel = (papel: string) => vivos.filter(id => agentes.get(id)?.papel === papel);
  const orquestradores = dePapel('orquestrador').length;
  const ajudantes = dePapel('ajudante');
  const avulsos = vivos.filter(Avulsos.dono).length;
  // o da tela "Vamos começar", ou o que abriu antes de o estado chegar
  const outros = vivos.length - orquestradores - ajudantes.length - avulsos;
  const partes = [
    ...conta(orquestradores, 'orquestrador', 'orquestradores'),
    ...conta(ajudantes.length, 'ajudante', 'ajudantes'),
    ...conta(avulsos, 'avulso', 'avulsos'),
    ...conta(outros, 'terminal', 'terminais'),
  ];
  const noMeio = ajudantes.filter(id => agentes.get(id)!.situacao === 'trabalhando').length;
  const parada = noMeio
    ? ` ${noMeio > 1 ? `${noMeio} ajudantes ainda trabalham e param` : '1 ajudante ainda trabalha e para'} no meio.`
    : '';
  const n = vivos.length;
  return {
    titulo: 'Fechar o compasso?',
    texto: `${n} ${n > 1 ? 'processos vão' : 'processo vai'} encerrar: ${juntar(partes)}.${parada}`,
  };
}

interface Opcoes {
  vivos(): string[];
  /** null: tira o aviso da tela. */
  naTela(aviso: AvisoSaida | null): void;
  /** O aviso do próprio Windows. true: fechar. */
  doWindows(aviso: AvisoSaida): Promise<boolean>;
  sair(): void;
  prazoMs?: number;
}

export class Saida {
  private livre = false;
  private perguntando: '' | 'tela' | 'windows' = '';
  private prazo?: NodeJS.Timeout;
  private ultimo?: EstadoTela;
  constructor(private o: Opcoes) {}

  estado(e: EstadoTela): void {
    this.ultimo = e;
  }

  /** Daqui em diante, fecha sem perguntar. */
  liberar(): void {
    this.livre = true;
  }

  /** Alguém pediu para fechar o app. true: pode fechar já; false: a pergunta está à vista, e quem fecha é o sair(). */
  pedir(): boolean {
    const vivos = this.o.vivos();
    if (!vivos.length) this.livre = true;
    if (this.livre) return true;
    if (this.perguntando === 'windows') return false;
    this.perguntando = 'tela';
    const aviso = avisoSaida(vivos, this.ultimo);
    // de novo, mesmo com o aviso à vista: a tela pode ter recarregado ou travado depois dele
    this.o.naTela(aviso);
    clearTimeout(this.prazo);
    this.prazo = setTimeout(() => void this.semTela(aviso), this.o.prazoMs ?? 3000);
    return false;
  }

  /** O que a tela diz do aviso. */
  passo(passo: PassoSaida): void {
    if (this.perguntando !== 'tela') return; // atrasada: quem pergunta agora é o Windows, ou ninguém
    clearTimeout(this.prazo);
    if (passo === 'vista') return;
    this.perguntando = '';
    if (passo === 'fechar') this.sair();
  }

  private async semTela(aviso: AvisoSaida): Promise<void> {
    this.perguntando = 'windows';
    this.o.naTela(null); // se ela voltar, não mostra uma segunda pergunta
    const fechar = await this.o.doWindows(aviso).catch((e: Error) => {
      console.error(`[saida] ${e.message}`);
      return true; // sem como perguntar, o app não pode ficar preso
    });
    this.perguntando = '';
    if (fechar) this.sair();
  }

  private sair(): void {
    this.livre = true;
    this.o.sair();
  }
}
