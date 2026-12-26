// Contrato do IPC entre main e renderer. O preload (sandbox) so importa tipos daqui; o main valida tudo que chega.
import { IAS, type ChaveIa } from './ias';
import { validadoresArquivos, type ParaMainArquivos, type ParaRendererArquivos, type PonteArquivos } from './arquivos';
import type { CobrancaTela } from './cobranca';
import { mudancas, type Config } from './config';
import { validadoresDecisor, type ParaMainDecisor, type ParaRendererDecisor, type PonteDecisor } from './decisor';
import {
  MAX_MENSAGEM,
  partesEnvio,
  posicao,
  type MotivoEnvio,
  type PaginaConversa,
  type ParteEnvio,
  type SituacaoEnvio,
} from './conversa';
import { pedidoIaClaude, type PedidoIaClaude, type RespostaIaClaude } from './ia-claude';
import { imagensColadas, type ImagemColada } from './imagens';
import { acaoJanela, type ParaMainJanela, type ParaRendererJanela, type PonteJanela } from './janela-terminal';
import { ACOES_PRIMEIRA, type AcaoPrimeira, type EstadoPrimeira } from './primeira';
import { validadoresProjetos, type ParaMainProjetos, type ParaRendererProjetos, type PonteProjetos } from './projetos';
import { pedidoTabela, type PedidoTabela, type RespostaTabela } from './tabela';
import type { UsoTela } from './uso';
import { validadoresVoz, type ParaMainVoz, type ParaRendererVoz, type PonteVoz } from './voz';
import { pedidoWorkflows, type PedidoWorkflows, type RespostaWorkflows } from './workflows';

export type { Config } from './config';
export { MAX_MENSAGEM } from './conversa';
export type { ItemConversa, MotivoEnvio, PaginaConversa, ParteEnvio, SituacaoEnvio } from './conversa';
export type { AcaoPrimeira, CuidadoPasta, EstadoPrimeira } from './primeira';

/** Mensagens renderer -> main (ipcRenderer.send). */
export interface ParaMain extends ParaMainProjetos, ParaMainDecisor, ParaMainJanela, ParaMainVoz, ParaMainArquivos {
  'pty-abrir': [id: string, cols: number, rows: number];
  'pty-escrever': [id: string, dados: string];
  'pty-redimensionar': [id: string, cols: number, rows: number];
  /** Imagens coladas ou arrastadas no terminal; a resposta vem em 'imagens-guardadas'. */
  'imagens-guardar': [id: string, imagens: ImagemColada[]];
  /** Abre ou reabre o orquestrador da missão (código: M2). */
  'missao-abrir': [missao: string];
  /** Nome novo cria a missão; nome que já existe abre a missão. */
  'missao-criar': [nome: string, objetivo: string];
  /** false traz de volta. A recusa vem em 'erro'; o que mudou, no estado. */
  'missao-arquivar': [missao: string, arquivar: boolean];
  /** Reabre o ajudante encerrado; o id é o do painel. */
  'agente-reabrir': [id: string];
  /** Fecha o ajudante; o id é o do painel, que some quando a árvore o marcar fechado. */
  'agente-fechar': [id: string];
  /** Abre quem está na fila, sem esperar a vez. Tirar da fila é o 'agente-fechar'. */
  'agente-abrir-agora': [id: string];
  /** Fecha o processo e reabre a mesma conversa no painel, que volta por 'aba-abrir'; a recusa vem em 'erro'. */
  'sessao-recomecar': [id: string];
  /** Põe a conversa na área de transferência; a resposta vem em 'conversa-copiada'. */
  'conversa-copiar': [id: string, ferramentas: boolean];
  /** A resposta vem em 'config'. */
  'config-ler': [];
  /** Só os campos que mudaram; a resposta vem em 'config'. */
  'config-mudar': [mudancas: Partial<Config>];
  /** Recarregar a página sem parar os processos (F5 e o menu da missão). */
  'tela-reorganizar': [];
  /** Cores da paleta para o fundo da janela e os botões dela (#rrggbb). */
  'janela-cores': [fundo: string, simbolos: string];
  /** Painel avulso, sem orquestrador; o terminal chega por 'aba-abrir'. */
  'avulso-abrir': [pedido: PedidoAvulso];
  /** Mata o processo e tira o painel. */
  'avulso-fechar': [id: string];
  /** A resposta vem em 'ias'. */
  'ias-ler': [];
  /** Acompanha a conversa do agente (uma por vez): as páginas chegam em 'conversa' até trocar ou fechar. */
  'conversa-ver': [id: string];
  /** Os itens anteriores à posição ('antes' da página mais antiga). */
  'conversa-antes': [id: string, posicao: string];
  'conversa-fechar': [];
  /** A caixa da conversa da missão tem texto, ou deixou de ter. O texto não vai. */
  'conversa-rascunho': [missao: string, tem: boolean];
  /** n identifica o envio na resposta, que vem em 'conversa-envio'; não se repete, nem depois da recarga da tela. */
  'conversa-enviar': [n: number, id: string, partes: ParteEnvio[]];
  'conversa-interromper': [id: string];
  'missao-renomear': [missao: string, nome: string];
  /** A tela "Vamos começar" carregou; a resposta vem em 'primeira'. */
  'primeira-ler': [];
  'primeira-fazer': [acao: AcaoPrimeira];
  /** O botão de um item de 'falhas'. */
  'falha-tentar': [chave: string];
  /** O dono fechou o item. */
  'falha-fechar': [chave: string];
  /** Ler o estado, tentar de novo ou abrir a pasta que o servidor informar (main/memoria.ts). */
  memoria: [pedido: 'ler' | 'tentar' | 'pasta'];
  /** Ler, salvar ou desfazer a tabela "Quem faz cada tarefa"; a resposta vem em 'tabela'. */
  tabela: [pedido: PedidoTabela];
  /** n identifica o pedido na resposta, que vem em 'workflows'. */
  workflows: [n: number, pedido: PedidoWorkflows];
  /** A página de uma IA em "Suas IAs". n identifica o pedido na resposta, que vem em 'ia-claude'. */
  'ia-claude': [n: number, pedido: PedidoIaClaude];
  /** O que tenta trocar a assinatura no projeto aberto; a resposta vem em 'cobranca'. */
  'cobranca-ler': [];
  /** Ler já os limites das contas; a resposta vem em 'uso'. */
  'uso-ler': [];
  /** O aviso de fechar o app ('saida'): já está na tela, ou o que o dono respondeu. */
  saida: [passo: PassoSaida];
}

export type PassoSaida = 'vista' | 'fechar' | 'cancelar';
/** O aviso antes de fechar o app (main/saida.ts). acao: o botão que encerra; sem ele (lado principal antigo), "Fechar". */
export interface AvisoSaida {
  acao?: string;
  titulo: string;
  texto: string;
}

export type TipoAvulso = ChaveIa | 'terminal';
/** '' = padrão da CLI. missao: 'M1' ou '' (nenhuma). */
export interface PedidoAvulso {
  tipo: TipoAvulso;
  modelo: string;
  effort: string;
  missao: string;
}
/** Só do app: o servidor não os conhece. */
export interface AvulsoTela {
  id: string; // v1, v2...: o mesmo de 'aba-abrir' e 'pty-*'
  tipo: TipoAvulso;
  titulo: string;
  missao: string;
  vivo: boolean;
  modelo?: string; // '' = o padrão da CLI
  effort?: string;
  desde?: string; // ISO: quando o processo abriu
  pasta?: string; // onde ele roda, se não é a do projeto
  comando?: boolean; // roda um comando de uma IA (entrar, atualizar), e não o PowerShell
}
export interface IaTela {
  chave: ChaveIa;
  nome: string;
  instalada: boolean;
  versao: string; // '' se não respondeu no prazo
  caminho: string;
  desligada?: boolean; // o dono a desligou no compasso: nada novo abre com ela
  /** O lado principal atende a página dela. O antigo não manda, e responderia a um pedido de outra IA como se fosse do Claude. */
  pagina?: boolean;
}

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
}
export interface LimiteTela {
  situacao: string; // esperando, falta-enter, parou ou cancelada
  volta: string; // ISO; '': não se sabe
  sozinho: boolean; // continua sem o dono
}
export interface FilaTela {
  posicao: number; // conta todas as missões e projetos do servidor
  motivo: string; // memoria, processador, medindo ou app; um novo aparece como "esperando a vez"
  demorou: boolean; // passou do tempo do aviso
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
  tipo?: 'pausa' | 'workflow'; // responde-se com sim ou ainda não (pergunta-ok.ts); ausente: na conversa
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

/** Mensagens main -> renderer (webContents.send). */
export interface ParaRenderer
  extends ParaRendererProjetos, ParaRendererDecisor, ParaRendererJanela, ParaRendererVoz, ParaRendererArquivos {
  /** O mesmo id pode voltar depois de reaberto: é um terminal novo. missao é o número (0: sem missão). */
  'aba-abrir': [id: string, titulo: string, missao: number];
  'pty-dados': [id: string, dados: string];
  'pty-saiu': [id: string, codigo: number];
  /** textos: o que colar no terminal, cada um numa colagem. erro: o que não entrou e por quê; '' se entrou tudo. */
  'imagens-guardadas': [id: string, textos: string[], erro: string];
  estado: [estado: EstadoTela];
  /** Recusa ou falha de um pedido da tela, para mostrar ao dono. projeto: de qual ela é, nos pedidos da Home e da barra
   *  ('': de nenhum da lista); sem ele, é de outra coisa. */
  erro: [mensagem: string, projeto?: string];
  /** null: não há servidor com configurações (antigo, ou app sem núcleo). */
  config: [config: Config | null];
  /** O dono apertou F5: a tela decide se pede a recarga. */
  f5: [];
  ias: [ias: IaTela[]];
  conversa: [id: string, pagina: PaginaConversa];
  'conversa-envio': [n: number, situacao: SituacaoEnvio, motivo: MotivoEnvio];
  /** erro: por que não copiou; '' se copiou. */
  'conversa-copiada': [id: string, erro: string];
  primeira: [estado: EstadoPrimeira];
  /** A lista inteira, a cada mudança. */
  falhas: [falhas: FalhasTela];
  /**
   * A resposta de /api/memoria. null: servidor sem ela. modo '': não deu para saber, e o motivo diz por quê. aviso: por que a
   * última cópia de segurança falhou; ausente = não falhou, ou lado principal antigo.
   */
  memoria: [estado: { modo: string; motivo: string; aviso?: string } | null];
  tabela: [resposta: RespostaTabela | null]; // null: servidor sem ela
  workflows: [n: number, resposta: RespostaWorkflows];
  'ia-claude': [n: number, resposta: RespostaIaClaude | null]; // null: servidor sem ela
  /** Os limites das contas, a cada mudança. null: servidor sem eles. */
  uso: [uso: UsoTela | null];
  cobranca: [cobranca: CobrancaTela | null]; // null: servidor sem ela
  /** Pedir a confirmação de fechar o app; repetido com ela à vista, só acerta o texto. null: tirar da tela. */
  saida: [aviso: AvisoSaida | null];
}

/** API que o preload expoe ao renderer como `window.ponte`. */
export interface Ponte extends PonteProjetos, PonteDecisor, PonteJanela, PonteVoz, PonteArquivos {
  abrir(...a: ParaMain['pty-abrir']): void;
  escrever(...a: ParaMain['pty-escrever']): void;
  redimensionar(...a: ParaMain['pty-redimensionar']): void;
  abrirMissao(...a: ParaMain['missao-abrir']): void;
  criarMissao(...a: ParaMain['missao-criar']): void;
  reabrir(...a: ParaMain['agente-reabrir']): void;
  fechar(...a: ParaMain['agente-fechar']): void;
  abrirAgora?(...a: ParaMain['agente-abrir-agora']): void;
  recomecar?(...a: ParaMain['sessao-recomecar']): void;
  copiarConversa?(...a: ParaMain['conversa-copiar']): void;
  aoCopiada?(f: (...a: ParaRenderer['conversa-copiada']) => void): void;
  lerConfig(): void;
  mudarConfig(...a: ParaMain['config-mudar']): void;
  reorganizarTela(): void;
  aoF5(f: () => void): void;
  coresJanela(...a: ParaMain['janela-cores']): void;
  // método novo é opcional: a tela pode recarregar com o preload antigo, e o compilador obriga o `?.`
  abrirAvulso?(...a: ParaMain['avulso-abrir']): void;
  fecharAvulso?(...a: ParaMain['avulso-fechar']): void;
  lerIas?(): void;
  aoIas?(f: (...a: ParaRenderer['ias']) => void): void;
  verConversa?(...a: ParaMain['conversa-ver']): void;
  conversaAntes?(...a: ParaMain['conversa-antes']): void;
  fecharConversa?(): void;
  enviarConversa?(...a: ParaMain['conversa-enviar']): void;
  interromper?(...a: ParaMain['conversa-interromper']): void;
  rascunho?(...a: ParaMain['conversa-rascunho']): void;
  renomearMissao?(...a: ParaMain['missao-renomear']): void;
  arquivarMissao?(...a: ParaMain['missao-arquivar']): void;
  lerPrimeira?(): void;
  fazerPrimeira?(...a: ParaMain['primeira-fazer']): void;
  aoPrimeira?(f: (...a: ParaRenderer['primeira']) => void): void;
  tentarFalha?(...a: ParaMain['falha-tentar']): void;
  fecharFalha?(...a: ParaMain['falha-fechar']): void;
  aoFalhas?(f: (...a: ParaRenderer['falhas']) => void): void;
  aoConversa?(f: (...a: ParaRenderer['conversa']) => void): void;
  aoEnvio?(f: (...a: ParaRenderer['conversa-envio']) => void): void;
  memoria?(...a: ParaMain['memoria']): void;
  aoMemoria?(f: (...a: ParaRenderer['memoria']) => void): void;
  tabela?(...a: ParaMain['tabela']): void;
  aoTabela?(f: (...a: ParaRenderer['tabela']) => void): void;
  workflows?(...a: ParaMain['workflows']): void;
  aoWorkflows?(f: (...a: ParaRenderer['workflows']) => void): void;
  iaClaude?(...a: ParaMain['ia-claude']): void;
  aoIaClaude?(f: (...a: ParaRenderer['ia-claude']) => void): void;
  lerCobranca?(): void;
  aoCobranca?(f: (...a: ParaRenderer['cobranca']) => void): void;
  atualizarUso?(): void;
  aoUso?(f: (...a: ParaRenderer['uso']) => void): void;
  saida?(...a: ParaMain['saida']): void;
  aoSaida?(f: (...a: ParaRenderer['saida']) => void): void;
  guardarImagens?(...a: ParaMain['imagens-guardar']): void;
  aoImagens?(f: (...a: ParaRenderer['imagens-guardadas']) => void): void;
  /** Um ouvinte por chamada: a tela assina uma vez. */
  aoConfig(f: (...a: ParaRenderer['config']) => void): void;
  aoAbrirAba(f: (...a: ParaRenderer['aba-abrir']) => void): void;
  aoErro(f: (...a: ParaRenderer['erro']) => void): void;
  aoDados(id: string, f: (dados: string) => void): void;
  aoSair(id: string, f: (codigo: number) => void): void;
  /** Solta os ouvintes de aoDados e aoSair do id. */
  soltar(id: string): void;
  aoEstado(f: (e: EstadoTela) => void): void;
}

const MAX_DADOS = 8 * 1024 * 1024; // um colar enorme ainda cabe; acima disso e erro do renderer

function id(v: unknown): string {
  if (typeof v !== 'string' || !/^[a-z0-9-]{1,32}$/i.test(v)) throw new Error(`id de sessao invalido: ${String(v)}`);
  return v;
}
function inteiro(v: unknown, nome: string, min: number, max: number): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max)
    throw new Error(`${nome} invalido: ${String(v)} (esperado inteiro de ${min} a ${max})`);
  return v as number;
}
function dados(v: unknown): string {
  if (typeof v !== 'string' || v.length > MAX_DADOS) throw new Error('dados para o PTY invalidos (texto de ate 8 MiB)');
  return v;
}

function missao(v: unknown): string {
  if (typeof v !== 'string' || !/^M\d{1,9}$/.test(v))
    throw new Error(`missao invalida: ${String(v)} (esperado M<numero>)`);
  return v;
}
// o servidor trata nome vazio como "a ultima usada": criar exige um nome
function nomeMissao(v: unknown): string {
  const t = typeof v === 'string' ? v.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!t || t.length > 200 || /[\x00-\x1f\x7f]/.test(t))
    throw new Error('nome de missao invalido (1 a 200 caracteres, uma linha)');
  return t;
}
function objetivo(v: unknown): string {
  if (typeof v !== 'string' || v.length > 20000) throw new Error('objetivo invalido (texto de ate 20000 caracteres)');
  return v;
}

function cor(v: unknown): string {
  if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`cor invalida: ${String(v)} (#rrggbb)`);
  return v;
}

const TIPOS: readonly string[] = [...IAS, 'terminal'] satisfies TipoAvulso[];
const EFFORTS: readonly unknown[] = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
// O "none" o servidor recusa com uma frase, porque nenhum modelo do agy o tem; aqui, o pedido sumiria calado.
const EFFORTS_DE: Record<TipoAvulso, readonly unknown[]> = {
  claude: [],
  codex: ['ultra', 'persistent'],
  antigravity: ['none'],
  terminal: [],
};
// vai como argumento da CLI: nada de espaço nem de começar com "-" (viraria opção)
const MODELO = /^([a-z0-9][a-z0-9._:/@[\]-]{0,99})?$/i;
function pedidoAvulso(v: unknown): PedidoAvulso {
  if (typeof v !== 'object' || !v || Array.isArray(v))
    throw new Error('pedido de avulso invalido (esperado um objeto)');
  const extra = Object.keys(v).filter(k => !['tipo', 'modelo', 'effort', 'missao'].includes(k));
  if (extra.length) throw new Error(`pedido de avulso invalido: campo ${extra.join(', ')}`);
  const { tipo, modelo, effort, missao: m } = v as Record<string, unknown>;
  if (typeof tipo !== 'string' || !TIPOS.includes(tipo)) throw new Error(`tipo de avulso invalido: ${String(tipo)}`);
  if (typeof modelo !== 'string' || !MODELO.test(modelo)) throw new Error(`modelo invalido: ${String(modelo)}`);
  if (!EFFORTS.includes(effort) && !EFFORTS_DE[tipo as TipoAvulso].includes(effort))
    throw new Error(`effort invalido: ${String(effort)}`);
  return { tipo: tipo as TipoAvulso, modelo, effort: effort as string, missao: m === '' ? '' : missao(m) };
}
function idAvulso(v: unknown): string {
  if (typeof v !== 'string' || !/^v\d{1,9}$/.test(v)) throw new Error(`id de avulso invalido: ${String(v)}`);
  return v;
}

// "nova:" mais um nome de missão é a maior
function chaveFalha(v: unknown): string {
  if (typeof v !== 'string' || !v || v.length > 210) throw new Error('chave de falha invalida');
  return v;
}

function qtd(a: unknown[], n: number, canal: string): unknown[] {
  if (a.length !== n) throw new Error(`${canal}: esperava ${n} argumentos, veio ${a.length}`);
  return a;
}

const validadores: { [C in keyof ParaMain]: (a: unknown[]) => ParaMain[C] } = {
  ...validadoresProjetos,
  ...validadoresDecisor,
  ...validadoresArquivos,
  ...validadoresVoz,
  'terminal-janela': a => [id(qtd(a, 2, 'terminal-janela')[0]), acaoJanela(a[1])],
  'pty-abrir': a => {
    const [i, c, r] = qtd(a, 3, 'pty-abrir');
    return [id(i), inteiro(c, 'cols', 1, 1000), inteiro(r, 'rows', 1, 1000)];
  },
  'pty-escrever': a => {
    const [i, d] = qtd(a, 2, 'pty-escrever');
    return [id(i), dados(d)];
  },
  'pty-redimensionar': a => {
    const [i, c, r] = qtd(a, 3, 'pty-redimensionar');
    return [id(i), inteiro(c, 'cols', 0, 1000), inteiro(r, 'rows', 0, 1000)]; // 0x0 = painel oculto; o Ptys ignora
  },
  'imagens-guardar': a => {
    const [i, l] = qtd(a, 2, 'imagens-guardar');
    return [id(i), imagensColadas(l)];
  },
  'missao-abrir': a => {
    const [m] = qtd(a, 1, 'missao-abrir');
    return [missao(m)];
  },
  'missao-criar': a => {
    const [n, o] = qtd(a, 2, 'missao-criar');
    return [nomeMissao(n), objetivo(o)];
  },
  'missao-arquivar': a => {
    const [m, v] = qtd(a, 2, 'missao-arquivar');
    if (typeof v !== 'boolean') throw new Error(`arquivar invalido: ${String(v)}`);
    return [missao(m), v];
  },
  'agente-reabrir': a => {
    const [i] = qtd(a, 1, 'agente-reabrir');
    return [id(i)];
  },
  'agente-fechar': a => {
    const [i] = qtd(a, 1, 'agente-fechar');
    return [id(i)];
  },
  'agente-abrir-agora': a => {
    const [i] = qtd(a, 1, 'agente-abrir-agora');
    return [id(i)];
  },
  'sessao-recomecar': a => [id(qtd(a, 1, 'sessao-recomecar')[0])],
  'conversa-copiar': a => {
    const [i, f] = qtd(a, 2, 'conversa-copiar');
    if (typeof f !== 'boolean') throw new Error(`ferramentas invalido: ${String(f)}`);
    return [id(i), f];
  },
  'config-ler': a => {
    qtd(a, 0, 'config-ler');
    return [];
  },
  'config-mudar': a => {
    const [m] = qtd(a, 1, 'config-mudar');
    return [mudancas(m)];
  },
  'tela-reorganizar': a => {
    qtd(a, 0, 'tela-reorganizar');
    return [];
  },
  'janela-cores': a => {
    const [f, s] = qtd(a, 2, 'janela-cores');
    return [cor(f), cor(s)];
  },
  'avulso-abrir': a => {
    const [p] = qtd(a, 1, 'avulso-abrir');
    return [pedidoAvulso(p)];
  },
  'avulso-fechar': a => {
    const [i] = qtd(a, 1, 'avulso-fechar');
    return [idAvulso(i)];
  },
  'ias-ler': a => {
    qtd(a, 0, 'ias-ler');
    return [];
  },
  'conversa-ver': a => {
    const [i] = qtd(a, 1, 'conversa-ver');
    return [id(i)];
  },
  'conversa-antes': a => {
    const [i, p] = qtd(a, 2, 'conversa-antes');
    return [id(i), posicao(p)];
  },
  'conversa-rascunho': a => {
    const [m, t] = qtd(a, 2, 'conversa-rascunho');
    if (typeof t !== 'boolean') throw new Error('conversa-rascunho: esperava verdadeiro ou falso');
    return [missao(m), t];
  },
  'conversa-fechar': a => {
    qtd(a, 0, 'conversa-fechar');
    return [];
  },
  'conversa-enviar': a => {
    try {
      const [n, i, p] = qtd(a, 3, 'conversa-enviar');
      return [inteiro(n, 'n', 1, Number.MAX_SAFE_INTEGER), id(i), partesEnvio(p)];
    } catch {
      // sem repetir o valor: o erro vai para o log, e o texto do dono não pode ir junto
      throw new Error(`conversa-enviar: esperava n, id e de 1 a 100 partes, com até ${MAX_MENSAGEM} letras somadas`);
    }
  },
  'conversa-interromper': a => {
    const [i] = qtd(a, 1, 'conversa-interromper');
    return [id(i)];
  },
  'missao-renomear': a => {
    const [m, n] = qtd(a, 2, 'missao-renomear');
    return [missao(m), nomeMissao(n)];
  },
  'primeira-ler': a => {
    qtd(a, 0, 'primeira-ler');
    return [];
  },
  'primeira-fazer': a => {
    const [acao] = qtd(a, 1, 'primeira-fazer');
    if (!(ACOES_PRIMEIRA as readonly unknown[]).includes(acao)) throw new Error(`acao invalida: ${String(acao)}`);
    return [acao as AcaoPrimeira];
  },
  'falha-tentar': a => {
    const [c] = qtd(a, 1, 'falha-tentar');
    return [chaveFalha(c)];
  },
  'falha-fechar': a => {
    const [c] = qtd(a, 1, 'falha-fechar');
    return [chaveFalha(c)];
  },
  memoria: a => {
    const [p] = qtd(a, 1, 'memoria');
    if (p !== 'ler' && p !== 'tentar' && p !== 'pasta') throw new Error(`pedido de memoria invalido: ${String(p)}`);
    return [p];
  },
  tabela: a => [pedidoTabela(qtd(a, 1, 'tabela')[0])],
  workflows: a => [inteiro(qtd(a, 2, 'workflows')[0], 'n', 1, Number.MAX_SAFE_INTEGER), pedidoWorkflows(a[1])],
  'ia-claude': a => [inteiro(qtd(a, 2, 'ia-claude')[0], 'n', 1, Number.MAX_SAFE_INTEGER), pedidoIaClaude(a[1])],
  'cobranca-ler': a => qtd(a, 0, 'cobranca-ler') as [],
  'uso-ler': a => {
    qtd(a, 0, 'uso-ler');
    return [];
  },
  saida: a => {
    const [p] = qtd(a, 1, 'saida');
    if (p !== 'vista' && p !== 'fechar' && p !== 'cancelar') throw new Error(`passo da saida invalido: ${String(p)}`);
    return [p];
  },
};

/** Valida os argumentos de uma mensagem renderer -> main; lanca Error com a causa. */
export function validar<C extends keyof ParaMain>(canal: C, args: unknown[]): ParaMain[C] {
  return validadores[canal](args);
}
