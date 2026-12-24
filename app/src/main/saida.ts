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
    titulo: 'Tem certeza que deseja sair do compasso?',
    // sem nenhum: acabaram com o aviso à vista
    texto: n ? `${juntar(partes)}.${parada}` : 'Os processos já encerraram.',
    acao: n ? `Encerrar ${n} ${n > 1 ? 'processos' : 'processo'}` : 'Sair',
  };
}

interface Opcoes {
  vivos(): string[];
  /** null: tira o aviso da tela. mudou: já está à vista, só o texto e o botão. */
  naTela(aviso: AvisoSaida | null, mudou?: boolean): void;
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
  private mostrado = '';
  constructor(private o: Opcoes) {}

  estado(e: EstadoTela): void {
    this.ultimo = e;
    this.atualizar();
  }

  /** Um terminal abriu ou saiu, ou o estado mudou: o aviso à vista acompanha. */
  atualizar(): void {
    if (this.perguntando !== 'tela') return;
    const aviso = this.aviso();
    if (JSON.stringify(aviso) === this.mostrado) return;
    this.mostrado = JSON.stringify(aviso);
    this.o.naTela(aviso, true);
  }

  private aviso(): AvisoSaida {
    return avisoSaida(this.o.vivos(), this.ultimo);
  }

  /** Daqui em diante, fecha sem perguntar. */
  liberar(): void {
    this.livre = true;
  }

  /** Alguém pediu para fechar o app. true: pode fechar já; false: a pergunta está à vista, e quem fecha é o sair(). */
  pedir(): boolean {
    if (!this.o.vivos().length) this.livre = true;
    if (this.livre) return true;
    if (this.perguntando === 'windows') return false;
    this.perguntando = 'tela';
    const aviso = this.aviso();
    this.mostrado = JSON.stringify(aviso);
    // de novo, mesmo com o aviso à vista: a tela pode ter recarregado ou travado depois dele
    this.o.naTela(aviso);
    clearTimeout(this.prazo);
    this.prazo = setTimeout(() => void this.semTela(this.aviso()), this.o.prazoMs ?? 3000);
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
