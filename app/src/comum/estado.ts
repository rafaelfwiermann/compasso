// O estado que a tela mostra (missões, agentes, frentes, perguntas, limites) e o que não abriu: tipos do contrato do IPC
// (ipc.ts).
import type { AvulsoTela } from './avulsos';

export type Situacao = 'abrindo' | 'trabalhando' | 'entregou' | 'travou' | 'falhou' | 'encerrado' | 'interrompido';
export interface AgenteTela {
  id: string; // o mesmo id de 'aba-abrir' e 'pty-*'
  pai: string | null; // id do orquestrador que o abriu; null no orquestrador
  codigo: string; // O1, A3
  papel: 'orquestrador' | 'ajudante';
  situacao: Situacao;
  /** O orquestrador de pé sem turno em curso (situacao 'trabalhando'; desde: quando parou). O servidor antigo não manda. */
  parado?: boolean;
  fechado: boolean; // c-close pedido e processo acabado: o painel sai do app
  task: string | null; // código da task, ex.: 001-tema
  modelo: string; // '' se não informado
  effort: string;
  anterior: boolean; // orquestrador substituído: fica na lista e não abre
  reaberto: boolean;
  precisa: boolean; // espera o dono: diálogo na tela, ou task blocked dele sem resposta
  pergunta: string; // a do diálogo ou, blocked, o resumo da entrega; cortada
  aberto?: string; // ISO: quando o processo abriu. O lado principal antigo não manda
  desde: string; // ISO: desde quando está na situação atual (ou esperando); '' se não se sabe
  resumo: string; // o da última entrega, só no último ajudante da task; cortado
  prova: ProvaTela | null; // da última entrega; null: não há prova
  /** Só em quem espera para abrir (situacao 'abrindo'; desde: quando entrou). O servidor antigo não manda. */
  fila?: FilaTela;
  /** Só em quem está parado pelo limite da conta. O servidor antigo não manda. */
  limite?: LimiteTela;
  /**
   * Só em quem saiu da fila sem abrir (situacao 'encerrado'): dono, orquestrador, app ou parou. O servidor antigo não
   * manda, e ele aparece como 'falhou'.
   */
  naoAbriu?: string;
  /** Só no ajudante que não abriu (situacao 'falhou'): por que, para o sino. O lado principal antigo não manda. */
  motivo?: string;
  /** Só no ajudante que trabalha fora da pasta do projeto (cópia de trabalho). O servidor antigo não manda. */
  pasta?: string;
  /** Quem escolheu a linha da tabela dele, já em frase. O servidor antigo não manda. */
  escolha?: string;
  /** Só em quem o dono pausou para poupar memória (a task segue dele). O servidor antigo não manda. */
  pausado?: PausadoTela;
  /** A IA que roda nele. Ausente (servidor ou lado principal antigo): Claude. */
  cli?: IaDoAgente;
  /** Só no ajudante de um time: o nome do membro. */
  membro?: string;
}
export type IaDoAgente = 'claude' | 'codex';
/** O time de uma missão. A situação de quem já tem agente é a do agente; aqui vai o que só o time sabe. */
export interface TimeNaMissao {
  nome: string;
  erro?: string; // o time.json não se lê
  membros: MembroNaMissao[];
}
export interface MembroNaMissao {
  nome: string;
  cli: IaDoAgente;
  modelo: string;
  effort: string;
  depois?: boolean; // entra depois: nasce quando chamado
  agente?: string; // id do painel de quem está com a parte dele
  abrindo?: boolean; // sem agente ainda, e o servidor está abrindo
  chamar?: boolean; // o dono pode chamar agora
  falha?: string; // por que a última tentativa não abriu
}
export interface PausadoTela {
  desde: string; // ISO
  falha: string; // tentou voltar e não conseguiu: por quê; '': não tentou
  /** No orquestrador que não vai voltar sozinho: quantos avisos esperam por ele. */
  avisos?: number;
}
/** O GET /api/agente/pausar (nucleo/pausar.go): o que o menu do terminal diz antes de pausar. */
export interface PodePausar {
  agente: number;
  pode: boolean; // sem contar o texto não enviado, que só o app conhece
  codigo?: string; // trabalhando, pergunta, segundo-plano...; um novo se mostra pelo motivo
  motivo?: string; // já em frase, com o código do agente
  memoria: number; // bytes, dele e do que ele abriu; 0: nenhum processo, ou não deu para medir
  processos: number;
}
export interface LimiteTela {
  situacao: string; // esperando, falta-enter, parou ou cancelada
  volta: string; // ISO; '': não se sabe
  sozinho: boolean; // continua sem o dono
}
export interface FilaTela {
  posicao: number; // conta todas as missões e projetos do servidor
  motivo: string; // memoria, processador, medindo, app, desligado, limite, limite_codex ou codex; um novo aparece como "esperando a vez"
  demorou: boolean; // passou do tempo do aviso
  volta?: string; // ISO, só em limite e limite_codex: quando ele volta. O servidor antigo não manda
  porque?: string; // só nos três últimos motivos: a frase inteira, sem ponto no fim. O servidor antigo não manda
}
/** A prova da entrega, resumida. */
export interface ProvaTela {
  passaram: number; // conferências que passaram
  falharam: number;
  ressalva: boolean; // ficou algo sem conferir
}
export interface EtapaTela {
  codigo: string; // F3.2
  nome: string;
  situacao: 'a fazer' | 'andando' | 'travou' | 'esperando você' | 'conferir' | 'feita' | 'cancelada';
  agente: string | null; // id do painel de quem está nela
}
export interface FrenteTela {
  codigo: string; // F3
  nome: string;
  parada: boolean; // guardada para depois
  estado?: 'esperando você' | 'andamento' | 'decidido' | 'pensado' | 'adiado' | 'concluído'; // o servidor antigo não manda
  espera?: string; // o que falta do dono (o anotado ou a pergunta aberta); ausente: nada
  etapas: EtapaTela[];
}
export interface PerguntaTela {
  codigo: string; // P7
  texto: string;
  vence: string; // ISO; '': não vence (ou já decidida)
  por: '' | 'dono' | 'prazo'; // quem decidiu; '': aberta
  // os três de baixo, o servidor ou o lado principal antigo não mandam
  soDono?: boolean; // nunca vence
  resposta?: string; // o que valeu, na decidida pelo prazo
  naoVista?: boolean; // decidida pelo prazo, e o dono ainda não falou com o orquestrador
  tipo?: 'pausa' | 'workflow' | 'time'; // responde-se com sim ou ainda não (pergunta-ok.ts); ausente: na conversa
  frente?: string; // F3, a da pausa; o servidor ou o lado principal antigo não mandam
}
export interface MissaoTela {
  codigo: string;
  nome: string;
  atual: boolean; // a última que o app abriu
  aberta: boolean; // o orquestrador dela está abrindo ou vivo
  agentes: AgenteTela[];
  frentes: FrenteTela[]; // vazias com o servidor antigo
  perguntas: PerguntaTela[];
  arquivada?: boolean; // fora da lista até o dono trazer de volta
  time?: TimeNaMissao; // só na missão com time; o servidor ou o lado principal antigo não mandam
  guardavel?: boolean; // alguém entregou pronto: dá para guardar como time; idem
  contas?: Record<IaDoAgente, string>; // em que conta de cada IA ela trabalha, se há mais de uma; idem
}
export interface EstadoTela {
  projeto: string;
  caminho: string;
  missoes: MissaoTela[];
  avulsos?: AvulsoTela[];
  /** Versão do app. Campo novo do estado é sempre opcional: a tela recarrega antes do lado principal. */
  versao?: string;
  arquiva?: boolean; // o servidor sabe arquivar; o antigo, não
  janelas?: boolean; // o lado principal leva terminal para uma janela própria; o antigo, não
  pausa?: boolean; // o servidor e o lado principal sabem pausar; os antigos, não
}

/** Algo que não abriu (main/falhas.ts); fica até abrir ou o dono fechar. */
export interface FalhaTela {
  /** Id do painel; 'servidor'; 'missao:M2' ('missao:' na partida); 'nova:<nome>'; 'avulso:<tipo>'. */
  chave: string;
  nome: string; // o que se sabe sem o estado
  missao: string; // M2; '' se não se sabe
  motivo: string; // o que houve e o que fazer
  detalhe: string; // técnico, sem segredo
  /** do-zero: a conversa sumiu, e o orquestrador só abre com uma nova. orquestrador: só ele resolve, delegando de novo. */
  acao: 'tentar' | 'do-zero' | 'orquestrador';
  tentando: boolean;
  vez: number; // aumenta a cada falha nova da mesma coisa
}
export interface FalhasTela {
  itens: FalhaTela[];
  /** Só na partida do app. nome e chave: o que está abrindo agora. */
  andamento: { feitos: number; total: number; chave: string; nome: string } | null;
}
