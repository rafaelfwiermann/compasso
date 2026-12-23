// O estado da tela: traduz a árvore do servidor (GET /api/arvore) no EstadoTela que a janela mostra. Só funções puras.
import type { AgenteTela, EstadoTela, EtapaTela, FrenteTela, PerguntaTela, ProvaTela, Situacao } from '../comum/ipc';

/** O que se usa do GET /api/arvore (nucleo/interno.go). */
export interface Arvore {
  ws: string;
  nome: string;
  caminho: string;
  missoes: {
    codigo: string;
    nome: string;
    agentes: {
      id: number;
      codigo: string;
      papel: AgenteTela['papel'];
      estado: 'abrindo' | 'vivo' | 'encerrado' | 'falhou';
      pai?: number;
      task?: string;
      fechamento_pedido?: boolean;
      modelo?: string;
      effort?: string;
      anterior?: boolean;
      reaberto?: boolean;
      criado_em?: string;
      fim_em?: string;
      // daqui para baixo, o servidor antigo não manda
      esperando?: boolean;
      pergunta?: string;
      esperando_desde?: string;
      aberto_em?: string;
      /** abrindo: o Claude ainda não está pronto; incerto: o servidor não sabe se há pergunta aberta. */
      trava?: 'abrindo' | 'incerto';
      /** Só em quem espera para abrir (nucleo/arvore.go). */
      fila?: { posicao: number; motivo: string; desde: string; demorou?: boolean };
    }[];
    tasks: { codigo: string; estado: string; resumo?: string; entregue_em?: string; prova?: ProvaTela }[];
    // o servidor antigo não manda; em Go, lista vazia pode vir null
    frentes?:
      | (Omit<FrenteTela, 'etapas'> & {
          etapas?: (Omit<EtapaTela, 'situacao' | 'agente'> & { situacao: string; agente?: number })[] | null;
        })[]
      | null;
    perguntas?: (Omit<PerguntaTela, 'vence'> & { vence_em?: string })[] | null;
  }[];
}

/** O id do painel de um agente: o mesmo em 'aba-abrir', 'pty-*' e no EstadoTela. */
export const idPainel = (ws: string, agente: number) => `${ws.replace(/[^a-z0-9]/gi, '').slice(0, 12)}-${agente}`;

const DO_AGENTE = { abrindo: 'abrindo', vivo: 'trabalhando', encerrado: 'encerrado', falhou: 'falhou' } as const;

const DA_ETAPA: readonly string[] = [
  'a fazer',
  'andando',
  'travou',
  'esperando você',
  'conferir',
  'feita',
  'cancelada',
] satisfies EtapaTela['situacao'][];

const MAX_PERGUNTA = 4000; // a pergunta vai inteira à tela (issue #55): o mesmo maxPergunta do servidor
// por ponto de código: não parte um emoji ao meio
const cortar = (s: string, max: number) => {
  const r = Array.from(s);
  return r.length > max ? `${r.slice(0, max - 1).join('')}…` : s;
};

/**
 * missaoAtual: o número da missão do último orquestrador que este app abriu.
 * emUso: o agente tem aba pendente ou pty que não saiu, e não pode ser marcado fechado (a árvore pode vir atrasada).
 */
export function estadoTela(a: Arvore, missaoAtual: number, emUso: (id: string) => boolean = () => false): EstadoTela {
  return {
    projeto: a.nome,
    caminho: a.caminho,
    missoes: a.missoes.map(m => {
      const task = new Map(m.tasks.map(t => [t.codigo, t]));
      // O estado da task é o do último ajudante dela (os agentes vêm em ordem de criação).
      const ultimo = new Map(m.agentes.map(x => [x.task, x.id]));
      const situacao = (x: Arvore['missoes'][number]['agentes'][number]): Situacao => {
        // shortcut: a árvore não diz quem entregou; ajudante substituído fica só com o estado do processo.
        if (x.papel === 'ajudante' && ultimo.get(x.task) === x.id) {
          const t = task.get(x.task!)?.estado;
          if (t === 'done') return 'entregou';
          if (t === 'blocked') return 'travou';
          if (t === 'failed' || t === 'sem_entrega') return 'falhou';
        }
        return DO_AGENTE[x.estado];
      };
      const doDono = (x: Arvore['missoes'][number]['agentes'][number]) => {
        const s = situacao(x);
        const t = x.papel === 'ajudante' && ultimo.get(x.task) === x.id ? task.get(x.task!) : undefined;
        // entrega anterior a este ajudante é de quem ele substituiu
        const e = t && !(Date.parse(t.entregue_em!) < Date.parse(x.criado_em!)) ? t : undefined;
        // reaberto depois de travar e de pé: a pergunta já está sendo conversada. "reaberto" não serve: fica
        // verdadeiro depois de uma entrega nova.
        const respondida =
          x.estado === 'abrindo' ||
          (x.estado === 'vivo' && Date.parse(x.aberto_em!) > Date.parse(e?.entregue_em ?? ''));
        // fechado por c-close: a task segue 'travou' como registro, mas ninguém espera o dono
        const dispensado = !!x.fechamento_pedido && (x.estado === 'encerrado' || x.estado === 'falhou');
        const travado = s === 'travou' && !respondida && !dispensado;
        let desde: string | undefined;
        if (x.esperando) desde = x.esperando_desde;
        else if (s === 'trabalhando') desde = x.aberto_em || x.criado_em;
        else if (s === 'encerrado') desde = x.fim_em;
        else if (s !== 'abrindo') desde = e?.entregue_em || x.fim_em; // sem_entrega ou processo que falhou: o fim
        const fila = x.estado === 'abrindo' ? x.fila : undefined;
        if (fila) desde = fila.desde;
        return {
          ...(fila && { fila: { posicao: fila.posicao, motivo: fila.motivo, demorou: !!fila.demorou } }),
          situacao: s,
          precisa: !!x.esperando || travado,
          pergunta: cortar((x.esperando ? x.pergunta : travado ? e?.resumo : '') ?? '', MAX_PERGUNTA),
          desde: desde ?? '',
          resumo: cortar(e?.resumo ?? '', 2000),
          prova: e?.prova ?? null,
        };
      };
      // ajudante de um orquestrador substituído aparece sob o atual
      const orq = m.agentes.find(x => x.papel === 'orquestrador' && !x.anterior);
      const anteriores = new Set(m.agentes.filter(x => x.anterior).map(x => x.id));
      const pai = (p: number) => idPainel(a.ws, orq && anteriores.has(p) ? orq.id : p);
      return {
        codigo: m.codigo,
        nome: m.nome,
        atual: m.codigo === `M${missaoAtual}`,
        aberta: m.agentes.some(x => x.papel === 'orquestrador' && (x.estado === 'abrindo' || x.estado === 'vivo')),
        agentes: m.agentes.map(x => ({
          id: idPainel(a.ws, x.id),
          pai: x.pai ? pai(x.pai) : null,
          codigo: x.codigo,
          papel: x.papel,
          ...doDono(x),
          fechado:
            !!x.fechamento_pedido &&
            (x.estado === 'encerrado' || x.estado === 'falhou') &&
            !emUso(idPainel(a.ws, x.id)),
          task: x.task ?? null,
          modelo: x.modelo ?? '',
          effort: x.effort ?? '',
          anterior: !!x.anterior,
          reaberto: !!x.reaberto,
        })),
        frentes: (m.frentes ?? []).map(f => ({
          codigo: f.codigo,
          nome: cortar(f.nome, 500),
          parada: f.parada,
          etapas: (f.etapas ?? []).map(et => ({
            codigo: et.codigo,
            nome: cortar(et.nome, 500),
            situacao: DA_ETAPA.includes(et.situacao) ? (et.situacao as EtapaTela['situacao']) : 'a fazer',
            agente: m.agentes.some(x => x.id === et.agente) ? idPainel(a.ws, et.agente!) : null,
          })),
        })),
        perguntas: (m.perguntas ?? []).map(p => ({
          codigo: p.codigo,
          texto: cortar(p.texto, MAX_PERGUNTA),
          vence: p.vence_em ?? '',
          por: p.por,
        })),
      };
    }),
  };
}
