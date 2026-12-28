// O estado da tela: traduz a árvore do servidor (GET /api/arvore) no EstadoTela que a janela mostra. Só funções puras.
import type { MembroNaMissao } from '../comum/estado';
import type { AgenteTela, EstadoTela, EtapaTela, FrenteTela, PerguntaTela, ProvaTela, Situacao } from '../comum/ipc';
import { motivoDoPrazo, motivoDoServidor } from './falhas';

/** O que se usa do GET /api/arvore (nucleo/arvore.go). */
export interface Arvore {
  ws: string;
  nome: string;
  caminho: string;
  missoes: {
    codigo: string;
    nome: string;
    arquivada_em?: string; // só na arquivada; o servidor antigo não tem
    agentes: {
      id: number;
      codigo: string;
      papel: AgenteTela['papel'];
      estado: 'abrindo' | 'vivo' | 'encerrado' | 'falhou';
      pai?: number;
      task?: string;
      fechamento_pedido?: boolean;
      /** Por que o processo acabou (motivo_fim do registro): app, sumiu, saiu, c-close... */
      motivo?: string;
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
      /** Só no orquestrador vivo sem turno em curso. */
      parado_desde?: string;
      /** Só em quem espera para abrir (nucleo/arvore.go). */
      fila?: { posicao: number; motivo: string; desde: string; demorou?: boolean; volta?: string; porque?: string };
      /** Só em quem saiu da fila sem abrir (nucleo/arvore.go). */
      nao_abriu?: string;
      /** Só em quem trabalha fora da pasta do projeto (nucleo/pasta_ajudante.go). */
      pasta?: string;
      /** Quem escolheu a linha da tabela, já em frase (nucleo/escolha.go). O servidor antigo não manda. */
      escolha?: string;
      /** Só em quem está pausado (nucleo/pausar.go); o estado dele é 'encerrado'. O servidor antigo não manda. */
      pausado?: { desde: string; falha?: string; avisos?: number };
      /** A IA dele e, no ajudante de um time, o nome do membro. O servidor antigo não manda. */
      cli?: string;
      membro?: string;
      /** Só em quem está parado pelo limite da conta (nucleo/limite.go). */
      limite?: { situacao: string; volta?: string; sozinho: boolean };
    }[];
    // motivo: por que ficou sem entrega; o sino o lê (servidor.ts)
    tasks: {
      codigo: string;
      estado: string;
      motivo?: string;
      resumo?: string;
      entregue_em?: string;
      prova?: ProvaTela;
    }[];
    /** Alguém entregou pronto (nucleo/arvore.go). O servidor antigo não manda. */
    guardavel?: boolean;
    /** As contas do orquestrador atual, se há mais de uma; '' é a do programa. O servidor antigo não manda. */
    contas?: { claude: string; codex: string };
    /** Só na missão com time (nucleo/times_tela.go). O servidor antigo não manda. */
    time?: {
      nome?: string;
      erro?: string;
      membros: (Omit<MembroNaMissao, 'cli' | 'agente'> & { cli: string; agente?: number })[];
    };
    // o servidor antigo não manda; em Go, lista vazia pode vir null
    frentes?:
      | (Omit<FrenteTela, 'etapas' | 'estado'> & {
          estado?: string;
          etapas?: (Omit<EtapaTela, 'situacao' | 'agente'> & { situacao: string; agente?: number })[] | null;
        })[]
      | null;
    perguntas?:
      | (Pick<PerguntaTela, 'codigo' | 'texto' | 'por' | 'resposta'> & {
          vence_em?: string;
          // o servidor antigo não manda
          so_dono?: boolean;
          nao_vista?: boolean;
          tipo?: string;
          frente?: string;
        })[]
      | null;
  }[];
}

/** O id do painel de um agente: o mesmo em 'aba-abrir', 'pty-*' e no EstadoTela. */
export const idPainel = (ws: string, agente: number) => `${ws.replace(/[^a-z0-9]/gi, '').slice(0, 12)}-${agente}`;

export function agenteDoPainel({ missoes }: EstadoTela, id: string) {
  for (const m of missoes) for (const a of m.agentes) if (a.id === id) return { ...a, missao: m.codigo };
  return undefined;
}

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

const DA_FRENTE: readonly string[] = [
  'esperando você',
  'andamento',
  'decidido',
  'pensado',
  'adiado',
  'concluído',
] satisfies NonNullable<FrenteTela['estado']>[];

/** O que dizer a quem precisa agir porque o agente não continua sozinho depois do limite. */
const PARADO_NO_LIMITE = new Map([
  ['falta-enter', 'O limite voltou com o computador dormindo. Aperte Enter no terminal dele.'],
  ['parou', 'Ele desistiu de esperar o limite da conta. Quando o limite voltar, peça no terminal dele para continuar.'],
  ['cancelada', 'A espera do limite foi cancelada no terminal dele. Quando o limite voltar, peça lá para continuar.'],
]);
// no ajudante quem manda seguir é o orquestrador (c-continue); no orquestrador e no reaberto, o dono
const COM_ORQUESTRADOR = new Map([
  ['parou', 'Ele desistiu de esperar o limite da conta. Quando o limite voltar, o orquestrador manda ele continuar.'],
  [
    'cancelada',
    'A espera do limite foi cancelada no terminal dele. Quando o limite voltar, o orquestrador manda ele continuar.',
  ],
]);
// esperando sem continuar sozinho (opção desligada ou mais de 24 h), e a situação que esta tela ainda não conhece
const PARADO_SEM_VOLTA = 'Ele não continua sozinho depois do limite da conta. Veja o terminal dele.';

const MAX_PERGUNTA = 4000; // a pergunta vai inteira à tela (issue #55): o mesmo maxPergunta do servidor
// por ponto de código: não parte um emoji ao meio
const cortar = (s: string, max: number) => {
  const r = Array.from(s);
  return r.length > max ? `${r.slice(0, max - 1).join('')}…` : s;
};

// só as duas que abrem ajudante: outra, que esta tela não conhece, fica com a marca do Claude
const iaDoAgente = (cli: string | undefined) => (cli === 'codex' ? 'codex' : 'claude');

type AgenteArvore = Arvore['missoes'][number]['agentes'][number];
/** Fechou porque o app, o servidor ou o computador fechou, e ninguém mandou tirar. Sem o motivo, não se sabe: false. */
const fechouSemQuerer = (x: AgenteArvore) =>
  (x.motivo === 'app' || x.motivo === 'sumiu') &&
  !x.fechamento_pedido &&
  (x.estado === 'encerrado' || x.estado === 'falhou');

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
        // saiu da fila sem abrir: a task fica sem entrega, mas não é falha dele
        if (x.nao_abriu) return 'encerrado';
        // shortcut: a árvore não diz quem entregou; ajudante substituído fica só com o estado do processo.
        if (x.papel === 'ajudante' && ultimo.get(x.task) === x.id) {
          const t = task.get(x.task!)?.estado;
          if (t === 'done') return 'entregou';
          if (t === 'blocked') return 'travou';
          if (t === 'sem_entrega' && fechouSemQuerer(x)) return 'interrompido';
          // fechado de propósito (c-close, ou o dono mandou tirar quem o app interrompeu): não é falha dele
          if (t === 'sem_entrega' && (x.motivo === 'c-close' || x.motivo === 'app' || x.motivo === 'sumiu'))
            return 'encerrado';
          if (t === 'failed' || t === 'sem_entrega') return 'falhou';
        }
        // o processo está de pé, mas o Claude ainda carrega ou mostra um aviso de abertura
        return x.estado === 'vivo' && x.trava === 'abrindo' ? 'abrindo' : DO_AGENTE[x.estado];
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
        else if (s === 'trabalhando') desde = x.parado_desde || x.aberto_em || x.criado_em;
        else if (s === 'encerrado') desde = x.fim_em;
        else if (s !== 'abrindo') desde = e?.entregue_em || x.fim_em; // sem_entrega ou processo que falhou: o fim
        if (x.pausado) desde = x.pausado.desde;
        const fila = x.estado === 'abrindo' ? x.fila : undefined;
        if (fila) desde = fila.desde;
        // com uma pergunta aberta na tela dele, é a ela que o dono responde
        const limite = x.esperando ? undefined : x.limite;
        const preso = !!limite && !limite.sozinho;
        if (limite) desde = ''; // o servidor não diz desde quando parou
        const comOrquestrador = x.papel === 'ajudante' && !x.reaberto;
        const doLimite = preso
          ? ((comOrquestrador ? COM_ORQUESTRADOR.get(limite.situacao) : undefined) ??
            PARADO_NO_LIMITE.get(limite.situacao) ??
            PARADO_SEM_VOLTA)
          : '';
        // motivoDoPrazo é também o "não sei": quem abriu e saiu sem entregar não tem motivo de não abrir
        const porque = s === 'falhou' && t ? motivoDoServidor(x.codigo, task.get(x.task!)?.motivo) : motivoDoPrazo;
        return {
          ...(porque !== motivoDoPrazo && { motivo: porque.motivo }),
          ...(fila && {
            fila: {
              ...{ posicao: fila.posicao, motivo: fila.motivo, demorou: !!fila.demorou },
              ...(fila.volta && { volta: fila.volta }),
              ...(fila.porque && { porque: fila.porque }),
            },
          }),
          ...(x.nao_abriu && { naoAbriu: x.nao_abriu }),
          ...(x.pasta && { pasta: x.pasta }),
          ...(x.escolha && { escolha: x.escolha }),
          ...(x.pausado && {
            pausado: {
              desde: x.pausado.desde,
              falha: x.pausado.falha ?? '',
              ...(x.pausado.avisos && { avisos: x.pausado.avisos }),
            },
          }),
          ...(limite && {
            limite: { situacao: limite.situacao, volta: limite.volta ?? '', sozinho: !!limite.sozinho },
          }),
          situacao: s,
          ...(s === 'trabalhando' && x.parado_desde && { parado: true }),
          precisa: !!x.esperando || travado || preso,
          pergunta: cortar((x.esperando ? x.pergunta : travado ? e?.resumo : doLimite) ?? '', MAX_PERGUNTA),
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
        ...(m.arquivada_em && { arquivada: true }),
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
          ...(x.aberto_em && { aberto: x.aberto_em }),
          ...(x.cli && { cli: iaDoAgente(x.cli) }),
          ...(x.membro && { membro: x.membro }),
        })),
        ...(m.guardavel && { guardavel: true }),
        ...(m.contas && { contas: { claude: m.contas.claude || 'claude', codex: m.contas.codex || 'codex' } }),
        ...(m.time && {
          time: {
            nome: m.time.nome ?? '',
            ...(m.time.erro && { erro: m.time.erro }),
            membros: (m.time.membros ?? []).map(({ cli, agente, falha, ...x }) => ({
              ...x,
              cli: iaDoAgente(cli),
              ...(agente && { agente: idPainel(a.ws, agente) }),
              ...(falha && { falha: cortar(falha, 500) }),
            })),
          },
        }),
        frentes: (m.frentes ?? []).map(f => ({
          codigo: f.codigo,
          nome: cortar(f.nome, 500),
          parada: f.parada,
          // o servidor antigo não manda; estado que o app não conhece fica de fora
          ...(DA_FRENTE.includes(f.estado ?? '') && { estado: f.estado as FrenteTela['estado'] }),
          ...(f.espera && { espera: cortar(f.espera, 500) }),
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
          ...(p.so_dono !== undefined && {
            soDono: p.so_dono,
            naoVista: !!p.nao_vista,
            resposta: cortar(p.resposta ?? '', MAX_PERGUNTA),
          }),
          // um tipo que esta versão não conhece se responde na conversa, como a pergunta comum
          ...((p.tipo === 'pausa' || p.tipo === 'workflow' || p.tipo === 'time') && { tipo: p.tipo }),
          ...(/^F\d{1,6}$/.test(p.frente ?? '') && { frente: p.frente }),
        })),
      };
    }),
  };
}
