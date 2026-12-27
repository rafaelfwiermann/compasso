// Contrato do IPC entre main e renderer. O preload (sandbox) so importa tipos daqui; o main valida tudo que chega.
import { IAS } from './ias';
import type { IaTela, PedidoAvulso, TipoAvulso } from './avulsos';
import type { EstadoTela, FalhasTela } from './estado';
import { validadoresArquivos, type ParaMainArquivos, type ParaRendererArquivos, type PonteArquivos } from './arquivos';
import type { CobrancaTela } from './cobranca';
import { validadoresCofre, type ParaMainCofre, type ParaRendererCofre, type PonteCofre } from './cofre';
import { validadoresCodigo, type ParaMainCodigo, type ParaRendererCodigo, type PonteCodigo } from './codigo';
import { mudancas, type Config } from './config';
import { validadoresDecisor, type ParaMainDecisor, type ParaRendererDecisor, type PonteDecisor } from './decisor';
import { validadoresExtras, type ParaMainExtras, type ParaRendererExtras, type PonteExtras } from './extras';
import {
  validadoresMensagens,
  type ParaMainMensagens,
  type ParaRendererMensagens,
  type PonteMensagens,
} from './mensagens';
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
import {
  validadoresNavegador,
  type ParaMainNavegador,
  type ParaRendererNavegador,
  type PonteNavegador,
} from './navegador';
import {
  validadoresNavegadorAgentes,
  type ParaMainNavegadorAgentes,
  type ParaRendererNavegadorAgentes,
  type PonteNavegadorAgentes,
} from './navegador-agentes';
import { imagensColadas, type ImagemColada } from './imagens';
import { acaoJanela, type ParaMainJanela, type ParaRendererJanela, type PonteJanela } from './janela-terminal';
import { acaoPausa, type ParaMainPausa, type ParaRendererPausa, type PontePausa } from './pausa';
import { ACOES_PRIMEIRA, type AcaoPrimeira, type EstadoPrimeira } from './primeira';
import { validadoresProjetos, type ParaMainProjetos, type ParaRendererProjetos, type PonteProjetos } from './projetos';
import { pedidoTabela, type PedidoTabela, type RespostaTabela } from './tabela';
import {
  pedidoTimes,
  timeDesta,
  type PedidoTimes,
  type RespostaComeco,
  type RespostaTimes,
  type TimeDesta,
} from './times';
import type { UsoTela } from './uso';
import { validadoresVoz, type ParaMainVoz, type ParaRendererVoz, type PonteVoz } from './voz';
import { pedidoWorkflows, type PedidoWorkflows, type RespostaWorkflows } from './workflows';

export type { AvulsoTela, IaTela, PedidoAvulso, TipoAvulso } from './avulsos';
export type { Config } from './config';
export type {
  AgenteTela,
  EstadoTela,
  EtapaTela,
  FalhaTela,
  FalhasTela,
  FilaTela,
  FrenteTela,
  LimiteTela,
  MissaoTela,
  PausadoTela,
  PerguntaTela,
  PodePausar,
  ProvaTela,
  Situacao,
} from './estado';
export { MAX_MENSAGEM } from './conversa';
export type { ItemConversa, MotivoEnvio, PaginaConversa, ParteEnvio, SituacaoEnvio } from './conversa';
export type { AcaoPrimeira, CuidadoPasta, EstadoPrimeira } from './primeira';

/** Mensagens renderer -> main (ipcRenderer.send). */
export interface ParaMain
  extends
    ParaMainProjetos,
    ParaMainDecisor,
    ParaMainMensagens,
    ParaMainJanela,
    ParaMainVoz,
    ParaMainArquivos,
    ParaMainExtras,
    ParaMainCodigo,
    ParaMainNavegador,
    ParaMainNavegadorAgentes,
    ParaMainPausa,
    ParaMainCofre {
  'pty-abrir': [id: string, cols: number, rows: number];
  'pty-escrever': [id: string, dados: string];
  'pty-redimensionar': [id: string, cols: number, rows: number];
  /** Imagens coladas ou arrastadas no terminal; a resposta vem em 'imagens-guardadas'. */
  'imagens-guardar': [id: string, imagens: ImagemColada[]];
  /** Abre ou reabre o orquestrador da missão (código: M2). */
  'missao-abrir': [missao: string];
  /** Nome novo cria a missão; nome que já existe abre a missão. */
  'missao-criar': [nome: string, objetivo: string];
  /** Missão nova que começa com um time. n identifica o pedido na resposta, que vem em 'missao-time'. */
  'missao-criar-time': [n: number, nome: string, objetivo: string, time: TimeDesta];
  /** "Chamar" ou "Tentar de novo" num membro do time. n identifica o pedido na resposta, que vem em 'membro-chamado'. */
  'membro-chamar': [n: number, missao: string, membro: string];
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
  /** n identifica o pedido na resposta, que vem em 'times'. */
  times: [n: number, pedido: PedidoTimes];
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

/** Mensagens main -> renderer (webContents.send). */
export interface ParaRenderer
  extends
    ParaRendererProjetos,
    ParaRendererDecisor,
    ParaRendererMensagens,
    ParaRendererJanela,
    ParaRendererVoz,
    ParaRendererArquivos,
    ParaRendererExtras,
    ParaRendererCodigo,
    ParaRendererNavegador,
    ParaRendererNavegadorAgentes,
    ParaRendererPausa,
    ParaRendererCofre {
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
  times: [n: number, resposta: RespostaTimes];
  'missao-time': [n: number, resposta: RespostaComeco];
  /** erro '': feito. */
  'membro-chamado': [n: number, resposta: { erro: string }];
  'ia-claude': [n: number, resposta: RespostaIaClaude | null]; // null: servidor sem ela
  /** Os limites das contas, a cada mudança. null: servidor sem eles. */
  uso: [uso: UsoTela | null];
  cobranca: [cobranca: CobrancaTela | null]; // null: servidor sem ela
  /** Pedir a confirmação de fechar o app; repetido com ela à vista, só acerta o texto. null: tirar da tela. */
  saida: [aviso: AvisoSaida | null];
}

/** API que o preload expoe ao renderer como `window.ponte`. */
export interface Ponte
  extends
    PonteProjetos,
    PonteDecisor,
    PonteJanela,
    PonteVoz,
    PonteArquivos,
    PonteExtras,
    PonteCodigo,
    PonteNavegador,
    PonteNavegadorAgentes,
    PonteMensagens,
    PontePausa,
    PonteCofre {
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
  times?(...a: ParaMain['times']): void;
  aoTimes?(f: (...a: ParaRenderer['times']) => void): void;
  criarMissaoTime?(...a: ParaMain['missao-criar-time']): void;
  aoMissaoTime?(f: (...a: ParaRenderer['missao-time']) => void): void;
  chamarMembro?(...a: ParaMain['membro-chamar']): void;
  aoMembroChamado?(f: (...a: ParaRenderer['membro-chamado']) => void): void;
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
function nomeMembro(v: unknown): string {
  // eslint-disable-next-line no-control-regex
  if (typeof v !== 'string' || !v.trim() || v.length > 80 || /[\x00-\x1f\x7f]/.test(v))
    throw new Error('nome de membro invalido (1 a 80 caracteres, uma linha)');
  return v;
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
  ...validadoresMensagens,
  ...validadoresExtras,
  ...validadoresArquivos,
  ...validadoresCodigo,
  ...validadoresNavegador,
  ...validadoresNavegadorAgentes,
  ...validadoresCofre,
  ...validadoresVoz,
  'terminal-janela': a => [id(qtd(a, 2, 'terminal-janela')[0]), acaoJanela(a[1])],
  'agente-pausa': a => [id(qtd(a, 2, 'agente-pausa')[0]), acaoPausa(a[1])],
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
  'missao-criar-time': a => {
    const [n, nome, o, t] = qtd(a, 4, 'missao-criar-time');
    return [inteiro(n, 'n', 1, Number.MAX_SAFE_INTEGER), nomeMissao(nome), objetivo(o), timeDesta(t)];
  },
  'membro-chamar': a => {
    const [n, m, quem] = qtd(a, 3, 'membro-chamar');
    return [inteiro(n, 'n', 1, Number.MAX_SAFE_INTEGER), missao(m), nomeMembro(quem)];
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
  times: a => [inteiro(qtd(a, 2, 'times')[0], 'n', 1, Number.MAX_SAFE_INTEGER), pedidoTimes(a[1])],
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
