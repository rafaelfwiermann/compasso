// O que não abriu e espera o dono: a lista da caixinha no pé da lateral, o andamento da partida e os textos de cada motivo.
// Quem abre (servidor.ts, avulsos.ts) registra e resolve; a tela só mostra. Sem Electron aqui: testado em node puro.
import * as fs from 'fs';
import type { FalhasTela, FalhaTela } from '../comum/ipc';
import { FaltaPrograma } from './claude';
import { ErroHttp, semResposta } from './pedido';

/** O servidor do compasso, entre as chaves da lista. */
export const SERVIDOR = 'servidor';

export interface Motivo {
  motivo: string;
  detalhe: string;
}

export interface Falha extends Motivo {
  /** O que não abriu: a mesma chave atualiza o item. É o id do painel, ou o do pedido que nem chegou a ter um. */
  chave: string;
  nome: string;
  missao?: string;
  /** O que o botão faz; o padrão é tentar de novo. */
  acao?: FalhaTela['acao'];
  /** Sem ela, quem age é a tela. */
  tentar?: () => Promise<unknown>;
  /** O app tenta sozinho, em volta: repetir não conta como falha nova, e fechada ela não volta até resolver. */
  repete?: boolean;
}

/** Os itens da caixinha. Um por coisa, na ordem em que falharam. */
export class Falhas {
  private itens = new Map<string, Falha & { tentando: boolean; vez: number; prazo?: NodeJS.Timeout }>();
  private caladas = new Set<string>();
  private passos?: Map<string, { nome: string; pronto: boolean }>;
  constructor(
    private mandar: (f: FalhasTela) => void,
    /** Sem resposta nenhuma, o botão volta. Maior que o minuto que o servidor espera por um agente. */
    private prazoMs = 75000,
  ) {}

  registrar(f: Falha): void {
    const antes = this.itens.get(f.chave);
    if (f.repete && !antes && this.caladas.has(f.chave)) return;
    clearTimeout(antes?.prazo);
    const vez = antes && f.repete && !antes.tentando ? antes.vez : (antes?.vez ?? 0) + 1;
    this.itens.set(f.chave, { ...f, tentando: false, vez });
    this.avisar();
  }

  /** Abriu, por este caminho ou por outro. */
  resolver(chave: string): void {
    this.caladas.delete(chave);
    this.tirar(chave);
  }

  /** O dono fechou o item. */
  fechar(chave: string): void {
    if (this.itens.get(chave)?.repete) this.caladas.add(chave);
    this.tirar(chave);
  }

  tem = (chave: string) => this.itens.has(chave);
  tentando = (chave: string) => !!this.itens.get(chave)?.tentando;
  chaves = () => [...this.itens.keys()];

  /** O botão do item. Repetido enquanto a primeira vez não termina, não faz nada. */
  async tentar(chave: string): Promise<void> {
    const f = this.itens.get(chave);
    if (!f?.tentar || f.tentando) return;
    f.tentando = true;
    f.prazo = setTimeout(() => this.soltar(chave), this.prazoMs);
    this.avisar();
    try {
      await f.tentar();
    } catch (e) {
      this.registrar({ ...f, detalhe: semSegredo((e as Error).message) });
    }
  }

  /** O botão volta, sem falha nova: o pedido foi recusado com um recado próprio, ou ninguém respondeu. */
  soltar(chave: string): void {
    const f = this.itens.get(chave);
    if (!f?.tentando) return;
    clearTimeout(f.prazo);
    f.tentando = false;
    this.avisar();
  }

  /** Começa o "Abrindo 1 de 2" da partida; ele some quando todos os passos acabam, bem ou mal. */
  comecar(passos: [chave: string, nome: string][]): void {
    this.passos = new Map(passos.map(([chave, nome]) => [chave, { nome, pronto: false }]));
    this.avisar();
  }

  /** Mais alguém abrindo durante a partida; fora dela não conta. */
  passo(chave: string, nome: string): void {
    if (!this.passos || this.passos.has(chave)) return;
    this.passos.set(chave, { nome, pronto: false });
    this.avisar();
  }

  /** Aquele passo acabou, bem ou mal. */
  acabou(chave: string): void {
    const p = this.passos?.get(chave);
    if (!p || p.pronto) return;
    p.pronto = true;
    if ([...this.passos!.values()].every(x => x.pronto)) this.passos = undefined;
    this.avisar();
  }

  private tirar(chave: string): void {
    clearTimeout(this.itens.get(chave)?.prazo);
    if (this.itens.delete(chave)) this.avisar();
  }

  private avisar(): void {
    const passos = [...(this.passos ?? [])];
    const atual = passos.find(([, p]) => !p.pronto);
    this.mandar({
      itens: [...this.itens.values()].map(f => ({
        chave: f.chave,
        nome: f.nome,
        missao: f.missao ?? '',
        motivo: f.motivo,
        detalhe: f.detalhe,
        acao: f.acao ?? 'tentar',
        tentando: f.tentando,
        vez: f.vez,
      })),
      andamento: atual
        ? {
            feitos: passos.filter(([, p]) => p.pronto).length,
            total: passos.length,
            chave: atual[0],
            nome: atual[1].nome,
          }
        : null,
    });
  }
}

/** O nome da sessão é interno ("aj-projeto-M1-A3"): enquanto a árvore não chega, só o código dela serve à tela. */
export const nomeDaSessao = (sessao: string) => /(?:^|-)([AO]\d+)$/.exec(sessao)?.[1] ?? 'Agente';

const SEGREDO =
  /\b(?:sk|pk|gh[a-z]|xox[a-z])[-_][\w-]{8,}|\bBearer\s+\S+|\b[\w-]*(?:key|token|secret|senha|password)\b["']?\s*[=:]\s*\S+/gi;
/** O detalhe vai para a tela e para a área de transferência: chave e senha saem dele. */
export const semSegredo = (texto: string) => texto.replace(SEGREDO, '[oculto]').slice(0, 4000);

export const SEM_RESPOSTA = 'O servidor do compasso não respondeu. Tente de novo.';

/** A recusa de um pedido sobre uma chave de serviço (o Jev e o ditado): sem a que se mandou gravar, se vier na mensagem. */
export function semAChave(e: Error, chave = ''): string {
  const texto = semResposta(e) ? SEM_RESPOSTA : e.message;
  return semSegredo(chave.trim() ? texto.split(chave.trim()).join('[oculto]') : texto);
}

/** Por que o programa nem chegou a abrir. */
export function motivoDoErro(e: Error, pasta: string): Motivo {
  const detalhe = semSegredo(e.message);
  if (e instanceof FaltaPrograma)
    return {
      motivo: e.variavel
        ? `A variável ${e.variavel} do Windows aponta para um programa que não existe. Corrija e abra o compasso de novo.`
        : `Não achei o ${e.programa} neste computador. Instale e tente de novo.`,
      detalhe,
    };
  if (!fs.existsSync(pasta))
    return { motivo: 'A pasta do projeto não existe mais. Devolva ao lugar e tente de novo.', detalhe };
  return { motivo: 'O Windows não abriu o programa. Tente de novo; se repetir, veja os detalhes.', detalhe };
}

/** O servidor é de outra versão, ou outro programa: ele mesmo diz para fechar e abrir o compasso. */
const semChave = (e: Error) => e instanceof ErroHttp && e.status === 401;

/** e: o que o "nucleo subir" disse (nucleo/porta.go diz quem ocupa a porta), ou por que o servidor não deixou ligar. */
export function motivoForaDoAr(e: Error): Motivo {
  if (semChave(e)) return { motivo: e.message, detalhe: '/api/eventos: HTTP 401' };
  const quem = /está ocupada por (.+?) \(PID/.exec(e.message)?.[1];
  return {
    motivo: quem
      ? `Fora do ar: a porta dele está ocupada por ${semSegredo(quem)}. Feche esse programa e tente de novo.`
      : 'Fora do ar. Os terminais abertos continuam, mas nada novo abre. Tente de novo.',
    detalhe: semSegredo(e.message),
  };
}

export const motivoDoPrazo: Motivo = {
  motivo: 'Não ficou pronto a tempo. Tente de novo.',
  detalhe: 'O servidor não recebeu o olá no prazo.',
};

/**
 * O agente que o servidor deu por falho. daTask: o motivo da task dele. Só vale a frase dita deste agente, sem a ordem ao
 * orquestrador que vem depois; só com o código ("(prazo)"), de outro agente ou sem motivo (servidor antigo), o do prazo.
 */
export function motivoDoServidor(codigo: string, daTask = ''): Motivo {
  const inicio = `${codigo} não abriu: `;
  const frase = daTask.startsWith(inicio)
    ? semSegredo(daTask.slice(inicio.length).split('. ')[0].replace(/\.$/, ''))
    : '';
  if (!frase) return motivoDoPrazo;
  return { motivo: `${frase[0].toUpperCase()}${frase.slice(1)}. Tente de novo.`, detalhe: `${inicio}${frase}.` };
}

/** O processo abriu, e o servidor não ficou com ele. */
export const motivoDoOla = (e: Error, status: number): Motivo => ({
  motivo: `O servidor do compasso ${status === 503 ? 'não respondeu' : 'não aceitou este terminal'}, e ele foi fechado. Tente de novo.`,
  detalhe: semSegredo(e.message),
});

const NA_HORA = 15000;
const SEM_ERRO = 3000;
/** Saiu cedo demais para ter sido o dono. codigo 0 pode ser um "exit" dele: só conta o que nem deu tempo de digitar. */
export const saiuNaHora = (ms: number, codigo: number) => ms < (codigo ? NA_HORA : SEM_ERRO);

export function motivoDaSaida(programa: string, ms: number, codigo: number): Motivo {
  return {
    motivo: 'Abriu e fechou logo em seguida. O terminal mostra o que ele escreveu.',
    detalhe: `Programa: ${programa}\nCódigo de saída: ${codigo}\nFechou depois de ${(ms / 1000).toFixed(1).replace('.', ',')} s`,
  };
}

/** A partida num projeto só com missões arquivadas: não é falha, o app abre no Início. */
export const soArquivadas = (e: Error) => /^todas as missões deste projeto estão arquivadas/.test(e.message);

/** Por que não dá para continuar a conversa, pelo começo da recusa (nucleo: sessao.go, delegar.go e contas_escolha.go). */
const SEM_CONVERSA: [recusa: RegExp, motivo: string][] = [
  [/^a conversa do \S+ não existe mais na conta dele/, 'A conversa anterior é de outra conta, e não continua nesta'],
  [/^a conversa do \S+ não existe mais/, 'Não achei a conversa anterior'],
  [/^As contas desta missão não se leem/, 'Não consegui ler em que conta a conversa desta missão abre'],
  [/não tem conversa gravada/, 'Ele nem chegou a começar a conversa'],
];

/**
 * Por que o servidor não abriu. recado: a recusa diz tudo, e tentar de novo não muda nada. orquestrador: foi ele que se
 * pediu, e começa do zero; ajudante sem conversa só volta se a task for delegada de novo.
 */
export function motivoDaRecusa(e: Error, orquestrador: boolean): Motivo & { acao: FalhaTela['acao']; recado: boolean } {
  const detalhe = semSegredo(e.message);
  const como = (motivo: string, acao: FalhaTela['acao'] = 'tentar', recado = false) => ({
    motivo,
    detalhe,
    acao,
    recado,
  });
  if (semResposta(e)) return como(SEM_RESPOSTA);
  if (semChave(e)) return como(e.message);
  if (!(e instanceof ErroHttp) || e.status !== 409)
    return como('O servidor do compasso não conseguiu abrir. Tente de novo; se repetir, veja os detalhes.');
  const semConversa = SEM_CONVERSA.find(([recusa]) => recusa.test(e.message))?.[1];
  if (!semConversa) return como(`O servidor recusou: ${detalhe.replace(/\.$/, '')}.`, 'tentar', true); // a de conta já vem com ponto
  return orquestrador
    ? como(`${semConversa}. Começar do zero abre uma nova. As tasks e entregas continuam.`, 'do-zero')
    : como(`${semConversa}. Peça ao orquestrador para delegar a task de novo.`, 'orquestrador');
}
