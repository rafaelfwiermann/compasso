// A página do Claude em "Suas IAs" entre a tela e o lado principal: a conta, a lista de modelos, a versão, a atualização e o
// diagnóstico. As escolhas simples (idioma, permissão...) vão por 'config-mudar'. A lista de modelos chega pela 'config'
// (claude_modelos) e só muda por aqui: a tela manda a mudança, e não a lista (nucleo/ia_claude_modelos.go).

export interface ModeloClaude {
  id: string; // o que vai no pedido de avulso
  nome: string;
  /** A versão para a qual o apelido aponta: "Opus 5.6". Só depois de atualizar a lista. */
  hoje?: string;
  /** A do compasso ou, em modelo novo, a do Claude Code, em inglês. */
  frase?: string;
  /** Os efforts que ele aceita; ausente: não se sabe, e valem todos. */
  efforts?: string[];
  /** Ausente ou '': o do próprio Claude. */
  effort?: string;
  fora?: boolean;
  /** O dono adicionou pelo ID. */
  fixo?: boolean;
}
export interface ModelosClaude {
  lista: ModeloClaude[];
  /** '': o dono não escolheu, e abre com o modelo do Claude dele. */
  padrao: string;
  lida_em: string; // ISO; '': nunca foi atualizada
  versao: string; // do Claude Code que respondeu
}

/** Só o que veio muda. effort e fora são do modelo. */
export interface MudancaModelos {
  /** Os ids na ordem nova; quem não veio fica no fim. */
  ordem?: string[];
  padrao?: string;
  modelo?: string;
  effort?: string;
  fora?: boolean;
}

export type PedidoIaClaude =
  | { tipo: 'modelos'; mudanca: MudancaModelos }
  | { tipo: 'atualizar-modelos' }
  | { tipo: 'adicionar-modelo'; id: string }
  /** checar: também pergunta na internet qual é a mais nova. */
  | { tipo: 'versao'; checar: boolean }
  /** Abre um terminal à vista com "claude update". */
  | { tipo: 'atualizar' }
  /** Se já entrou na conta; o e-mail não sai do lado principal. */
  | { tipo: 'conta' }
  /** Abre um terminal à vista com "claude auth login". */
  | { tipo: 'entrar' }
  /** Abre no Explorador a pasta de configuração do Claude. */
  | { tipo: 'pasta' }
  | { tipo: 'diagnostico' };

export interface VersaoClaude {
  caminho: string; // '': não está instalado
  instalada: string; // '': está, e não respondeu
  disponivel: string; // '': não foi checada, ou não deu
  emDia: boolean | null; // null: não se sabe
  erro: string; // por que não deu para checar
}
export interface ContaClaude {
  /** outra: entrou, e não com a assinatura (chave de API). fora: não entrou. duvida: o programa não respondeu. */
  situacao: 'assinatura' | 'outra' | 'fora' | 'duvida';
  plano: string; // "max", "pro"...; '': não se sabe
  pasta: string; // onde o Claude guarda a configuração
}
export interface ItemDiagnostico {
  nivel: 'ok' | 'aviso' | 'erro';
  texto: string;
  detalhe: string; // do Claude Code, em inglês; '' se não há
}

export type RespostaIaClaude =
  | { pedido: 'modelos'; ok: true }
  | { pedido: 'atualizar-modelos'; ok: { novos: string[]; conferida: boolean; aviso: string } }
  | { pedido: 'adicionar-modelo'; ok: { nome: string } }
  | { pedido: 'versao'; ok: VersaoClaude }
  | { pedido: 'atualizar' | 'entrar' | 'pasta'; ok: true }
  | { pedido: 'conta'; ok: ContaClaude }
  | { pedido: 'diagnostico'; ok: { itens: ItemDiagnostico[]; saida: string } }
  /** campo: o da mudança que está errado; '' se não é de um campo. */
  | { pedido: PedidoIaClaude['tipo']; erro: string; campo: string };

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v);
const texto = (v: unknown): v is string => typeof v === 'string' && v.length <= 100;
const campos: { [C in keyof MudancaModelos]-?: (v: unknown) => boolean } = {
  ordem: v => Array.isArray(v) && v.length <= 100 && v.every(texto),
  padrao: texto,
  modelo: texto,
  effort: texto,
  fora: v => typeof v === 'boolean',
};

const SEM_MAIS_NADA = ['atualizar-modelos', 'atualizar', 'diagnostico', 'conta', 'entrar', 'pasta'] as const;
type SemMaisNada = (typeof SEM_MAIS_NADA)[number];

/** O pedido da tela. Se o id existe e o effort serve, quem diz é o servidor. */
export function pedidoIaClaude(v: unknown): PedidoIaClaude {
  if (objeto(v)) {
    const { tipo, mudanca } = v;
    if (SEM_MAIS_NADA.includes(tipo as SemMaisNada)) return { tipo: tipo as SemMaisNada };
    if (tipo === 'versao' && typeof v.checar === 'boolean') return { tipo, checar: v.checar };
    if (tipo === 'adicionar-modelo' && texto(v.id)) return { tipo, id: v.id };
    if (
      tipo === 'modelos' &&
      objeto(mudanca) &&
      Object.entries(mudanca).every(([k, x]) => Object.hasOwn(campos, k) && campos[k as keyof MudancaModelos](x))
    )
      return { tipo, mudanca };
  }
  throw new Error('pedido da pagina do Claude invalido');
}
