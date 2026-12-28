// As configurações do dono: os campos e a validação do que a tela manda mudar. Quem guarda é o servidor (nucleo/config.go).

import { IAS, type ChaveIa } from './ias';
import type { ModelosClaude } from './ia-claude';

/** Os programas em que o terminal comum abre; o primeiro é o padrão. */
export const TERMINAIS = ['novo', 'windows', 'gitbash', 'cmd'] as const;
export type TerminalComum = (typeof TERMINAIS)[number];
/** O que a tela recebe: a config com o que o lado principal achou nesta máquina. */
export interface ConfigNaTela extends Config {
  terminal_instalados?: TerminalComum[];
}

/** Uma conta além da do programa. */
export interface ContaIa {
  /** "claude-2-7f3a": não muda nem se repete. */
  id: string;
  nome: string;
  /** De 50 a 100; sem eles, valem os da IA. */
  teto_5h_pct?: number;
  teto_semana_pct?: number;
  tirada?: boolean;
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
  /** O orquestrador pausado volta sozinho quando chega um aviso; desligada, o aviso espera. Opcional como os de cima. */
  orquestrador_pausado_volta?: boolean;
  /**
   * Com as 5 horas do Claude no teto, o ajudante novo espera na fila até o limite voltar, mesmo com a fila do computador
   * desligada. Opcional como os de cima.
   */
  fila_limite_5h?: boolean;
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
  /** Imagem colada no terminal: guardar e escrever o caminho, ou o programa lê a área de transferência. Opcional como os de cima. */
  colar_imagem?: 'arquivo' | 'area';
  /** Com que programa abre o terminal comum; novo: o PowerShell mais novo. Opcional como os de cima. */
  terminal_comum?: TerminalComum;
  /** Ler e mostrar quanto já se usou do limite em cada IA. Opcional como os de cima, e os três seguintes. */
  uso_ligado?: boolean;
  /** De quantos em quantos minutos ler, com agente aberto; de 5 a 60. */
  uso_a_cada_min?: number;
  /** % usado do Claude a partir do qual a tela avisa, de 50 a 100; o das 5 horas também segura ajudante novo (fila_limite_5h). */
  uso_teto_5h_pct?: number;
  uso_teto_semana_pct?: number;
  /** Ajudante que pede permissão para um comando: recusar e mandar refazer, ou esperar o dono. Opcional como os de cima. */
  ajudante_permissao?: 'recusar' | 'esperar';
  /**
   * O ajudante abre só com o compasso, a memória, os MCPs do projeto e os que o orquestrador pedir; desligada, com todos.
   * Vale nos próximos ajudantes. Opcional como os de cima.
   */
  ajudante_mcps_enxutos?: boolean;
  /** O ajudante do Claude abre sem as skills, a memória e os conectores que não usa. Vale nos próximos. Opcional como os de cima. */
  ajudante_enxuto?: boolean;
  /** Minutos parado sem entregar até o orquestrador ser avisado, de 1 a 30. Opcional como os de cima. */
  parado_aviso_min?: number;
  /** O orquestrador pode abrir ajudante no Codex; desligada, o servidor recusa. Vale no próximo. Opcional como os de cima. */
  ajudante_codex?: boolean;
  /** Com o Claude no teto, o ajudante de linha marcada (no_teto) abre no Codex; precisa da de cima. Opcional como os de cima. */
  ajudante_codex_no_teto?: boolean;
  /** No Codex, só abre a task cujo gasto esperado cabe até o teto dele; desligada, só o teto segura. Opcional como os de cima. */
  codex_so_se_couber?: boolean;
  /** F5 redesenha a tela sem parar os terminais; desligada, a tecla vai ao programa de dentro. Opcional como os de cima. */
  f5_reorganiza?: boolean;
  /** O navegador embutido: o botão da barra e o painel. Desligado, não abre página nenhuma. Opcional como os de cima. */
  navegador_ligado?: boolean;
  /** Ao reabrir o projeto, as abas do navegador voltam, sem carregar até serem olhadas. Opcional como os de cima. */
  navegador_abas?: boolean;
  /** Orquestrador e ajudantes usam páginas, cada um na sua aba; precisa do navegador_ligado. Opcional como os de cima. */
  navegador_agentes?: boolean;
  /** Aonde eles vão além deste computador. Opcional como os de cima, e os dois seguintes; sem ele, só este computador. */
  navegador_sites?: 'todos' | 'lista' | 'nenhum';
  /** Os nomes que valem com 'lista', e os subdomínios deles: minúsculas, acento em xn--, sem protocolo, porta nem caminho. */
  navegador_sites_lista?: string[];
  /** Também os endereços da rede interna, que a lista não abre. */
  navegador_rede?: boolean;
  /**
   * Projetos em que o Claude usa a chave, o endereço ou o comando dos arquivos de configuração; nos outros, só a assinatura.
   * Vale na próxima abertura. Mande só o projeto que mudou, com o caminho completo; ele volta em minúsculas. Opcional como os de cima.
   */
  arquivo_manda?: Record<string, boolean>;
  /**
   * Skills, agents, plugins e MCPs desligados nas sessões do compasso, por '' (todos os projetos) ou pela pasta do projeto,
   * com "tipo:nome". Só para ler: muda por POST /api/extras. Opcional como os de cima.
   */
  claude_extras?: Record<string, Record<string, boolean>>;
  /** As contas além da do programa, por IA. Só para ler: não muda por POST /api/config. Opcional como os de cima. */
  contas?: Record<string, ContaIa[]>;
  /** O resto do cadastro, por IA. Só para ler, como o de cima: muda pelas rotas /api/contas. Aqui, o nome da conta do programa. */
  contas_do_programa?: Record<string, string>;
  /** A do projeto que não escolheu: "claude" é a do programa, e "claude-2-7f3a", uma das outras. Sem ela, a do programa. */
  conta_padrao?: Record<string, string>;
  /** A que o dono escolheu para cada projeto, pelo caminho em minúsculas e pela IA. */
  conta_do_projeto?: Record<string, Record<string, string>>;
  /** false: o que é novo abre na padrão. Sem dizer, está ligada. O servidor que tem contas sempre manda, mesmo vazio. */
  varias_contas?: Record<string, boolean>;
  /** Desligado, nada novo abre com o Claude; os abertos continuam. Opcional como os de cima, e todos os seguintes. */
  claude_ligado?: boolean;
  /** A ordem das IAs no menu de abrir e na barra dos limites. */
  ias_ordem?: ChaveIa[];
  /** Só dos terminais que o dono abre; o orquestrador e os ajudantes têm a deles. Vale no próximo terminal. */
  claude_permissao?: 'bypass' | 'edicoes' | 'perguntar';
  /** Saída detalhada. Esta e as três seguintes valem para todo Claude que o compasso abrir depois. */
  claude_verbose?: boolean;
  /** padrao: como está no Claude da pessoa. */
  claude_idioma?: 'padrao' | 'pt' | 'en' | 'es';
  /** Em que tamanho o contexto é compactado, em tokens; automatico: como está no Claude da pessoa. */
  claude_compactar?: 'automatico' | '400k' | '200k' | '100k';
  /** Co-Authored-By nos commits e a linha do Claude nos pull requests; ligado: como está no Claude da pessoa. */
  claude_assinar?: boolean;
  /** Quais limites do Claude aparecem na barra. Esconder não desliga o aviso do teto. */
  claude_barra_5h?: boolean;
  claude_barra_semana?: boolean;
  claude_barra_fable?: boolean;
  /** O modelo que o dono abre pelo menu vira o padrão. */
  claude_ultimo_padrao?: boolean;
  /** A página do Codex. Vale no próximo terminal que o dono abrir; padrao e automatico: como está no Codex da pessoa. */
  codex_ligado?: boolean;
  codex_permissao?: 'padrao' | 'bypass' | 'perguntar';
  codex_verbose?: boolean;
  codex_idioma?: 'padrao' | 'pt' | 'en' | 'es';
  codex_compactar?: 'automatico' | '200k' | '100k';
  /** Resposta rápida: gasta mais do limite. */
  codex_rapido?: boolean;
  codex_barra_5h?: boolean;
  codex_barra_semana?: boolean;
  codex_ultimo_padrao?: boolean;
  /** Os tetos dela, de 50 a 100. Sem escolha do dono, vêm iguais aos do Claude, que já foram os das três. */
  codex_teto_5h_pct?: number;
  codex_teto_semana_pct?: number;
  /** Só para ler: muda por 'ia-claude'. Vazia até a primeira atualização. */
  codex_modelos?: ModelosClaude;
  /** A página do Antigravity, como a do Codex. */
  antigravity_ligado?: boolean;
  antigravity_permissao?: 'padrao' | 'bypass' | 'edicoes' | 'perguntar';
  antigravity_verbose?: boolean;
  antigravity_barra_5h?: boolean;
  antigravity_barra_semana?: boolean;
  antigravity_ultimo_padrao?: boolean;
  antigravity_teto_5h_pct?: number;
  antigravity_teto_semana_pct?: number;
  antigravity_modelos?: ModelosClaude;
  /** Abrir um projeto retoma o orquestrador da missão mais recente; desligada, só a mostra. Vale na próxima abertura. */
  projeto_retomar?: boolean;
  /**
   * Ao delegar, um modelo de fora escolhe a linha de "Quem faz cada tarefa". Só roda com a chave de um serviço (GET
   * /api/decisor) e com linhas na tabela; vale na próxima delegação. Opcional como os de cima, e o seguinte.
   */
  decisor_ligado?: boolean;
  /** O serviço perguntado primeiro; o outro, se tiver chave, fica para quando ele falhar. */
  decisor_servico?: 'typesafe' | 'openrouter';
  /**
   * Falar em vez de digitar. groq: o app grava e o servidor transcreve (/api/voz), com a tecla, o modo e o vocabulário
   * daqui; claude: o /voice do Claude Code nos Claudes abertos depois, sempre segurando e com a tecla dele. Opcional como
   * os de cima, e os quatro seguintes.
   */
  voz_servico?: 'desligada' | 'groq' | 'claude';
  voz_tecla?: 'F2' | 'F4' | 'F7' | 'F8' | 'F9';
  voz_modo?: 'segurar' | 'alternar';
  /** Palavras que ajudam a transcrição a acertar a grafia; até 600 letras. */
  voz_vocabulario?: string;
  /** O Whisper do Groq: o turbo é mais barato e rápido. */
  voz_modelo?: 'whisper-large-v3' | 'whisper-large-v3-turbo';
  /** Só para ler: muda por 'ia-claude'. */
  claude_modelos?: ModelosClaude;
  /**
   * Pedir a situação ao orquestrador ao abrir uma missão; desligado, ele abre parado. Opcional como os de cima, e os textos
   * do dono no fim das mensagens automáticas (até 2000 letras; vazio: não há).
   */
  pedir_situacao?: boolean;
  texto_instrucoes?: string;
  texto_entrega?: string;
  texto_modelo_task?: string;
  texto_protocolo?: string;
  /** Só para ler: o arquivo que o servidor não conseguiu ler, ou o campo errado nele. Ausente: está certo, ou o servidor é antigo. */
  estragado?: string;
}

const ligaDesliga = (v: unknown) => typeof v === 'boolean';
const umDe =
  (...opcoes: string[]) =>
  (v: unknown) =>
    opcoes.includes(v as string);
const entre = (min: number, max: number) => (v: unknown) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const NOME_DE_SITE = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
const nomeDeSite = (v: unknown) => typeof v === 'string' && v.length <= 253 && NOME_DE_SITE.test(v);
const textoDoDono = (v: unknown) => typeof v === 'string' && [...v].length <= 2000;
// um validador por campo: configuração nova entra aqui
const camposConfig: { [C in keyof Config]-?: (v: unknown) => boolean } = {
  bypass_orquestrador: v => typeof v === 'boolean',
  pergunta_prazo_ligado: v => typeof v === 'boolean',
  pergunta_prazo_s: entre(10, 86400),
  abrir_missao_em: v => ['terminais', 'conversa', 'ultima'].includes(v as string),
  limite_continuar: v => typeof v === 'boolean',
  limite_avisar: v => typeof v === 'boolean',
  orquestrador_pausado_volta: ligaDesliga,
  fila_limite_5h: ligaDesliga,
  fila_ligada: v => typeof v === 'boolean',
  fila_memoria_pct: entre(5, 50),
  fila_processador_pct: entre(50, 100),
  fila_aviso_s: entre(60, 86400),
  memoria_ligada: v => typeof v === 'boolean',
  colar_imagem: v => v === 'arquivo' || v === 'area',
  terminal_comum: umDe(...TERMINAIS),
  uso_ligado: v => typeof v === 'boolean',
  uso_a_cada_min: entre(5, 60),
  uso_teto_5h_pct: entre(50, 100),
  uso_teto_semana_pct: entre(50, 100),
  ajudante_permissao: v => v === 'recusar' || v === 'esperar',
  ajudante_mcps_enxutos: v => typeof v === 'boolean',
  ajudante_codex: ligaDesliga,
  ajudante_enxuto: ligaDesliga,
  parado_aviso_min: entre(1, 30),
  ajudante_codex_no_teto: ligaDesliga,
  codex_so_se_couber: ligaDesliga,
  f5_reorganiza: v => typeof v === 'boolean',
  navegador_ligado: ligaDesliga,
  navegador_abas: ligaDesliga,
  navegador_agentes: ligaDesliga,
  navegador_sites: umDe('todos', 'lista', 'nenhum'),
  navegador_sites_lista: v => Array.isArray(v) && v.length <= 200 && v.every(nomeDeSite),
  navegador_rede: ligaDesliga,
  arquivo_manda: v =>
    typeof v === 'object' &&
    !!v &&
    !Array.isArray(v) &&
    Object.entries(v).every(([pasta, liga]) => /^([a-z]:[\\/]|\\\\)/i.test(pasta) && typeof liga === 'boolean'),
  claude_extras: () => false,
  contas: () => false,
  contas_do_programa: () => false,
  conta_padrao: () => false,
  conta_do_projeto: () => false,
  varias_contas: () => false,
  claude_ligado: ligaDesliga,
  ias_ordem: v =>
    Array.isArray(v) &&
    v.length > 0 &&
    new Set(v).size === v.length &&
    v.every(i => (IAS as readonly unknown[]).includes(i)),
  claude_permissao: umDe('bypass', 'edicoes', 'perguntar'),
  claude_verbose: ligaDesliga,
  claude_idioma: umDe('padrao', 'pt', 'en', 'es'),
  claude_compactar: umDe('automatico', '400k', '200k', '100k'),
  claude_assinar: ligaDesliga,
  claude_barra_5h: ligaDesliga,
  claude_barra_semana: ligaDesliga,
  claude_barra_fable: ligaDesliga,
  claude_ultimo_padrao: ligaDesliga,
  projeto_retomar: ligaDesliga,
  decisor_ligado: ligaDesliga,
  decisor_servico: umDe('typesafe', 'openrouter'),
  voz_servico: umDe('desligada', 'groq', 'claude'),
  voz_tecla: umDe('F2', 'F4', 'F7', 'F8', 'F9'),
  voz_modo: umDe('segurar', 'alternar'),
  voz_vocabulario: v => typeof v === 'string' && [...v].length <= 600,
  voz_modelo: umDe('whisper-large-v3', 'whisper-large-v3-turbo'),
  claude_modelos: () => false,
  codex_ligado: ligaDesliga,
  codex_permissao: umDe('padrao', 'bypass', 'perguntar'),
  codex_verbose: ligaDesliga,
  codex_idioma: umDe('padrao', 'pt', 'en', 'es'),
  codex_compactar: umDe('automatico', '200k', '100k'),
  codex_rapido: ligaDesliga,
  codex_barra_5h: ligaDesliga,
  codex_barra_semana: ligaDesliga,
  codex_ultimo_padrao: ligaDesliga,
  codex_teto_5h_pct: entre(50, 100),
  codex_teto_semana_pct: entre(50, 100),
  codex_modelos: () => false,
  antigravity_ligado: ligaDesliga,
  antigravity_permissao: umDe('padrao', 'bypass', 'edicoes', 'perguntar'),
  antigravity_verbose: ligaDesliga,
  antigravity_barra_5h: ligaDesliga,
  antigravity_barra_semana: ligaDesliga,
  antigravity_ultimo_padrao: ligaDesliga,
  antigravity_teto_5h_pct: entre(50, 100),
  antigravity_teto_semana_pct: entre(50, 100),
  antigravity_modelos: () => false,
  pedir_situacao: ligaDesliga,
  texto_instrucoes: textoDoDono,
  texto_entrega: textoDoDono,
  texto_modelo_task: textoDoDono,
  texto_protocolo: textoDoDono,
  estragado: () => false,
};
const TEXTO_DO_DONO = 'o seu texto vai até 2000 letras';
const TETO_5H = 'o teto das 5 horas vai de 50% a 100%, em número inteiro';
const TETO_SEMANA = 'o teto da semana vai de 50% a 100%, em número inteiro';
// o que dizer ao dono quando o valor não serve; sem entrada aqui, vai "nome = valor"
const erroConfig: { [C in keyof Config]?: string } = {
  parado_aviso_min: 'o aviso de ajudante parado vai de 1 a 30 minutos, em número inteiro',
  pergunta_prazo_s: 'o prazo da pergunta vai de 10 segundos a 24 horas, em segundos inteiros',
  fila_memoria_pct: 'a memória que deve sobrar livre vai de 5% a 50%, em número inteiro',
  fila_processador_pct: 'o uso do processador vai de 50% a 100% (de 0% a 50% livre), em número inteiro',
  fila_aviso_s: 'o aviso de espera vai de 1 minuto a 24 horas, em segundos inteiros',
  uso_a_cada_min: 'a leitura dos limites vai de 5 a 60 minutos, em número inteiro',
  uso_teto_5h_pct: TETO_5H,
  uso_teto_semana_pct: TETO_SEMANA,
  codex_teto_5h_pct: TETO_5H,
  codex_teto_semana_pct: TETO_SEMANA,
  antigravity_teto_5h_pct: TETO_5H,
  antigravity_teto_semana_pct: TETO_SEMANA,
  voz_vocabulario: 'o vocabulário da voz tem de ser um texto de até 600 letras',
  navegador_sites_lista: 'a lista de sites vai até 200 nomes, como exemplo.com.br',
  claude_extras: 'as skills e os MCPs mudam pela página deles',
  contas: 'as contas mudam pela página da IA delas',
  contas_do_programa: 'as contas mudam pela página da IA delas',
  conta_padrao: 'as contas mudam pela página da IA delas',
  conta_do_projeto: 'as contas mudam pela página da IA delas',
  varias_contas: 'as contas mudam pela página da IA delas',
  claude_modelos: 'a lista de modelos muda pela página do Claude',
  codex_modelos: 'a lista de modelos muda pela página do Codex',
  antigravity_modelos: 'a lista de modelos muda pela página do Antigravity',
  arquivo_manda: 'a escolha por projeto pede o caminho completo da pasta e ligado ou desligado',
  texto_instrucoes: TEXTO_DO_DONO,
  texto_entrega: TEXTO_DO_DONO,
  texto_modelo_task: TEXTO_DO_DONO,
  texto_protocolo: TEXTO_DO_DONO,
};
/** Só os campos que mudaram; lança Error com a causa. */
export function mudancas(v: unknown): Partial<Config> {
  if (typeof v !== 'object' || !v || Array.isArray(v)) throw new Error('configuracao invalida (esperado um objeto)');
  for (const [nome, valor] of Object.entries(v))
    if (!Object.hasOwn(camposConfig, nome) || !camposConfig[nome as keyof Config](valor))
      throw new Error(
        `configuracao invalida: ${(Object.hasOwn(erroConfig, nome) && erroConfig[nome as keyof Config]) || `${nome} = ${String(valor)}`}`,
      );
  return v as Partial<Config>;
}
