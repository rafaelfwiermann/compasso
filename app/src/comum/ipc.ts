// Contrato do IPC entre main e renderer. O preload (sandbox) so importa tipos daqui; o main valida tudo que chega.

/** Mensagens renderer -> main (ipcRenderer.send). */
export interface ParaMain {
  'pty-abrir': [id: string, cols: number, rows: number];
  'pty-escrever': [id: string, dados: string];
  'pty-redimensionar': [id: string, cols: number, rows: number];
  /** Abre ou reabre o orquestrador da missão (código: M2). */
  'missao-abrir': [missao: string];
  /** Nome novo cria a missão; nome que já existe abre a missão. */
  'missao-criar': [nome: string, objetivo: string];
  /** Reabre o ajudante encerrado; o id é o do painel. */
  'agente-reabrir': [id: string];
  /** Fecha o ajudante; o id é o do painel, que some quando a árvore o marcar fechado. */
  'agente-fechar': [id: string];
  /** Abre quem está na fila, sem esperar a vez. Tirar da fila é o 'agente-fechar'. */
  'agente-abrir-agora': [id: string];
  /** A resposta vem em 'config'. */
  'config-ler': [];
  /** Só os campos que mudaram; a resposta vem em 'config'. */
  'config-mudar': [mudancas: Partial<Config>];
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
}

const ACOES_PRIMEIRA = [
  'procurar', // o Claude Code, de novo
  'instalar',
  'atualizar',
  'pagina', // a página oficial, no navegador
  'entrar',
  'conferir', // a conta, de novo
  'cancelar', // o que está rodando no terminal
  'escolher',
  'sugerida',
  'abrir',
  'pular', // abrir sem a conta conferida
] as const;
/** Os botões da tela "Vamos começar". O caminho da pasta nunca vem da tela. */
export type AcaoPrimeira = (typeof ACOES_PRIMEIRA)[number];

/** Por que a pasta pede cuidado: não impede, avisa. */
export type CuidadoPasta = 'onedrive' | 'raiz' | 'usuario' | 'windows';
/** A tela "Vamos começar" (main/primeira.ts): o que falta para abrir o primeiro projeto. */
export interface EstadoPrimeira {
  /** false: já há projeto, e só o Claude Code ou a conta trouxeram a pessoa de volta. */
  novo: boolean;
  /** A versão do Claude Code a partir da qual o compasso funciona. */
  minimo: string;
  claude: {
    /** variavel: COMPASSO_APP_CLAUDE aponta para o nada; mudo: está lá e não diz a versão. */
    situacao:
      'procurando' | 'falta' | 'variavel' | 'mudo' | 'antiga' | 'instalando' | 'atualizando' | 'falhou' | 'pronto';
    versao: string; // '' se não se sabe
    /** denovo: a pessoa mandou procurar e nada mudou; rede: o site não respondeu; saida: o motivo está no terminal. */
    motivo: '' | 'denovo' | 'rede' | 'saida';
  };
  /** espera: só se confere com o Claude Code pronto; duvida: ele não respondeu. */
  conta: 'espera' | 'conferindo' | 'fora' | 'entrando' | 'falhou' | 'duvida' | 'pronto';
  pasta: { caminho: string; cuidados: CuidadoPasta[]; erro: string };
  sugerida: { caminho: string; existe: boolean };
  /** A pasta do último projeto, se ela não existe mais. */
  sumida: string;
  /** De quem é o terminal à vista. */
  terminal: '' | 'claude' | 'conta';
  abrir: 'falta' | 'pronto' | 'abrindo';
  /** Por que a pasta escolhida não abriu. */
  erro: string;
}

/** Pedaço da mensagem. colado: texto que o dono colou; o Claude o recebe marcado como colado. */
export interface ParteEnvio {
  texto: string;
  colado?: boolean;
}
/** Soma das letras das partes de uma mensagem. */
export const MAX_MENSAGEM = 1024 * 1024;

/** Do servidor (nucleo/conversa.go). uso e uso-fim têm o mesmo id: a chave de um item é tipo + id. */
export interface ItemConversa {
  id: string;
  tipo:
    'dono' | 'fila' | 'resposta' | 'uso' | 'uso-fim' | 'aviso' | 'resumo' | 'interrompida' | 'nova-sessao' | 'comando';
  em: string; // ISO; '' se não se sabe
  texto?: string;
  colado?: string[]; // no texto fica "[Texto colado 1]"
  imagens?: number;
  nome?: string;
  resumo?: string;
  erro?: boolean;
}
export interface PaginaConversa {
  /** inicio: troca tudo; novos: vão no fim; antigos: vão no começo; situacao: sem itens, só ocupado e aviso mudaram. */
  parte: 'inicio' | 'novos' | 'antigos' | 'situacao';
  itens: ItemConversa[];
  /** Só vale em 'inicio' e 'antigos': a posição para 'conversa-antes'; '' = chegou ao começo da conversa. */
  antes: string;
  /** Não vale em 'antigos'. */
  ocupado: boolean;
  /**
   * formato e sem-arquivo vêm do servidor. servidor-antigo: não tem a conversa, e o app parou de pedir. sem-servidor e
   * falhou: o app está tentando de novo.
   */
  aviso: '' | 'formato' | 'sem-arquivo' | 'servidor-antigo' | 'sem-servidor' | 'falhou';
}

/**
 * enviada e na-fila: o Claude confirmou. sem-confirmacao: foi escrita com Enter e ninguém confirmou; nunca é reenviada.
 * no-terminal: ficou escrita no terminal, sem Enter. recusada: não foi enviada.
 */
export type SituacaoEnvio = 'enviada' | 'na-fila' | 'sem-confirmacao' | 'no-terminal' | 'recusada';
export type MotivoEnvio =
  | ''
  | 'vazia'
  | 'comando' // começa com "/"
  | 'comando-windows' // começa com "!"
  | 'imagem' // termina no caminho de uma imagem
  | 'pergunta' // há pergunta ou permissão aberta no terminal
  | 'incerto' // o servidor não sabe se há pergunta aberta
  | 'digitado' // pode haver algo escrito no terminal, ou uma tela aberta nele
  | 'abrindo'
  | 'fechado' // o processo saiu
  | 'servidor' // não respondeu
  | 'servidor-antigo';

export type TipoAvulso = 'claude' | 'codex' | 'antigravity' | 'terminal';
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
}
export interface IaTela {
  chave: 'claude' | 'codex' | 'antigravity';
  nome: string;
  instalada: boolean;
  versao: string; // '' se não respondeu no prazo
  caminho: string;
}

/** Configurações do dono, guardadas pelo servidor (config.json na pasta do usuário do canal). */
export interface Config {
  /** Abrir o orquestrador em bypass permissions; vale na próxima abertura. */
  bypass_orquestrador: boolean;
  /** Pergunta sem resposta segue com a recomendada depois do prazo. Opcional: o servidor antigo não manda. */
  pergunta_prazo_ligado?: boolean;
  /** O prazo em segundos, de 10 a 86400. Opcional como o de cima. */
  pergunta_prazo_s?: number;
  /** Como a missão aparece na primeira vez; ultima: como o dono a deixou. Opcional como os de cima. */
  abrir_missao_em?: 'terminais' | 'conversa' | 'ultima';
  /** Quem parou pelo limite de uso continua sozinho quando ele volta; vale na próxima abertura. Opcional como os de cima. */
  limite_continuar?: boolean;
  /** Avisar no sino quando o limite acaba e quando volta. Opcional como os de cima. */
  limite_avisar?: boolean;
  /** Com o computador apertado, o ajudante novo espera numa fila. Opcional como os de cima, e os três seguintes. */
  fila_ligada?: boolean;
  /** Quanto da memória deve sobrar livre, em %, de 5 a 50. */
  fila_memoria_pct?: number;
  /** Uso do processador a partir do qual se espera, em %, de 50 a 100; 100: não olhar o processador. */
  fila_processador_pct?: number;
  /** Espera, em segundos, a partir da qual o orquestrador é avisado; de 60 a 86400. */
  fila_aviso_s?: number;
  /** Memória entre conversas; vale para os agentes abertos depois. Opcional como os de cima. */
  memoria_ligada?: boolean;
}

export type Situacao = 'abrindo' | 'trabalhando' | 'entregou' | 'travou' | 'falhou' | 'encerrado';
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
  etapas: EtapaTela[];
}
export interface PerguntaTela {
  codigo: string; // P7
  texto: string;
  vence: string; // ISO; '': não vence (ou já decidida)
  por: '' | 'dono' | 'prazo'; // quem decidiu; '': aberta
}
export interface MissaoTela {
  codigo: string;
  nome: string;
  atual: boolean; // a última que o app abriu
  aberta: boolean; // o orquestrador dela está abrindo ou vivo
  agentes: AgenteTela[];
  frentes: FrenteTela[]; // vazias com o servidor antigo
  perguntas: PerguntaTela[];
}
export interface EstadoTela {
  projeto: string;
  caminho: string;
  missoes: MissaoTela[];
  avulsos?: AvulsoTela[];
  /** Versão do app. Campo novo do estado é sempre opcional: a tela recarrega antes do lado principal. */
  versao?: string;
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
export interface ParaRenderer {
  /** O mesmo id pode voltar depois de reaberto: é um terminal novo. missao é o número (0: sem missão). */
  'aba-abrir': [id: string, titulo: string, missao: number];
  'pty-dados': [id: string, dados: string];
  'pty-saiu': [id: string, codigo: number];
  estado: [estado: EstadoTela];
  /** Recusa ou falha de um pedido da tela, para mostrar ao dono. */
  erro: [mensagem: string];
  /** null: não há servidor com configurações (antigo, ou app sem núcleo). */
  config: [config: Config | null];
  ias: [ias: IaTela[]];
  conversa: [id: string, pagina: PaginaConversa];
  'conversa-envio': [n: number, situacao: SituacaoEnvio, motivo: MotivoEnvio];
  primeira: [estado: EstadoPrimeira];
  /** A lista inteira, a cada mudança. */
  falhas: [falhas: FalhasTela];
  /** A resposta de /api/memoria. null: servidor sem ela. modo '': não deu para saber, e o motivo diz por quê. */
  memoria: [estado: { modo: string; motivo: string } | null];
}

/** API que o preload expoe ao renderer como `window.ponte`. */
export interface Ponte {
  abrir(...a: ParaMain['pty-abrir']): void;
  escrever(...a: ParaMain['pty-escrever']): void;
  redimensionar(...a: ParaMain['pty-redimensionar']): void;
  abrirMissao(...a: ParaMain['missao-abrir']): void;
  criarMissao(...a: ParaMain['missao-criar']): void;
  reabrir(...a: ParaMain['agente-reabrir']): void;
  fechar(...a: ParaMain['agente-fechar']): void;
  abrirAgora?(...a: ParaMain['agente-abrir-agora']): void;
  lerConfig(): void;
  mudarConfig(...a: ParaMain['config-mudar']): void;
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
  renomearMissao?(...a: ParaMain['missao-renomear']): void;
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
  /** Um ouvinte por chamada: a tela assina uma vez. */
  aoConfig(f: (...a: ParaRenderer['config']) => void): void;
  aoAbrirAba(f: (...a: ParaRenderer['aba-abrir']) => void): void;
  aoErro(f: (mensagem: string) => void): void;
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

const entre = (min: number, max: number) => (v: unknown) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
// um validador por campo: configuração nova entra aqui
const camposConfig: { [C in keyof Config]-?: (v: unknown) => boolean } = {
  bypass_orquestrador: v => typeof v === 'boolean',
  pergunta_prazo_ligado: v => typeof v === 'boolean',
  pergunta_prazo_s: entre(10, 86400),
  abrir_missao_em: v => ['terminais', 'conversa', 'ultima'].includes(v as string),
  limite_continuar: v => typeof v === 'boolean',
  limite_avisar: v => typeof v === 'boolean',
  fila_ligada: v => typeof v === 'boolean',
  fila_memoria_pct: entre(5, 50),
  fila_processador_pct: entre(50, 100),
  fila_aviso_s: entre(60, 86400),
  memoria_ligada: v => typeof v === 'boolean',
};
// o que dizer ao dono quando o valor não serve; sem entrada aqui, vai "nome = valor"
const erroConfig: { [C in keyof Config]?: string } = {
  pergunta_prazo_s: 'o prazo da pergunta vai de 10 segundos a 24 horas, em segundos inteiros',
  fila_memoria_pct: 'a memória que deve sobrar livre vai de 5% a 50%, em número inteiro',
  fila_processador_pct: 'o uso do processador vai de 50% a 100% (de 0% a 50% livre), em número inteiro',
  fila_aviso_s: 'o aviso de espera vai de 1 minuto a 24 horas, em segundos inteiros',
};
function mudancas(v: unknown): Partial<Config> {
  if (typeof v !== 'object' || !v || Array.isArray(v)) throw new Error('configuracao invalida (esperado um objeto)');
  for (const [nome, valor] of Object.entries(v))
    if (!Object.hasOwn(camposConfig, nome) || !camposConfig[nome as keyof Config](valor))
      throw new Error(
        `configuracao invalida: ${(Object.hasOwn(erroConfig, nome) && erroConfig[nome as keyof Config]) || `${nome} = ${String(valor)}`}`,
      );
  return v as Partial<Config>;
}

function cor(v: unknown): string {
  if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`cor invalida: ${String(v)} (#rrggbb)`);
  return v;
}

const TIPOS: readonly string[] = ['claude', 'codex', 'antigravity', 'terminal'] satisfies TipoAvulso[];
const EFFORTS: readonly unknown[] = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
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
  if (!EFFORTS.includes(effort)) throw new Error(`effort invalido: ${String(effort)}`);
  return { tipo: tipo as TipoAvulso, modelo, effort: effort as string, missao: m === '' ? '' : missao(m) };
}
function idAvulso(v: unknown): string {
  if (typeof v !== 'string' || !/^v\d{1,9}$/.test(v)) throw new Error(`id de avulso invalido: ${String(v)}`);
  return v;
}

// texto fechado do servidor, que confere o conteúdo
function posicao(v: unknown): string {
  if (typeof v !== 'string' || !/^[\w:.-]{1,200}$/.test(v)) throw new Error('posicao da conversa invalida');
  return v;
}
function partesEnvio(v: unknown): ParteEnvio[] {
  const boa = (p: unknown) =>
    typeof p === 'object' &&
    !!p &&
    Object.keys(p).every(k => k === 'texto' || k === 'colado') &&
    typeof (p as ParteEnvio).texto === 'string' &&
    ['undefined', 'boolean'].includes(typeof (p as ParteEnvio).colado);
  if (!Array.isArray(v) || !v.length || v.length > 100 || !v.every(boa)) throw new Error('partes invalidas');
  if ((v as ParteEnvio[]).reduce((t, p) => t + p.texto.length, 0) > MAX_MENSAGEM) throw new Error('mensagem longa');
  return v as ParteEnvio[];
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
  'missao-abrir': a => {
    const [m] = qtd(a, 1, 'missao-abrir');
    return [missao(m)];
  },
  'missao-criar': a => {
    const [n, o] = qtd(a, 2, 'missao-criar');
    return [nomeMissao(n), objetivo(o)];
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
  'config-ler': a => {
    qtd(a, 0, 'config-ler');
    return [];
  },
  'config-mudar': a => {
    const [m] = qtd(a, 1, 'config-mudar');
    return [mudancas(m)];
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
};

/** Valida os argumentos de uma mensagem renderer -> main; lanca Error com a causa. */
export function validar<C extends keyof ParaMain>(canal: C, args: unknown[]): ParaMain[C] {
  return validadores[canal](args);
}
