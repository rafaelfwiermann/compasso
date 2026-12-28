// A página de cada IA em "Suas IAs" entre a tela e o lado principal: a conta, a lista de modelos, a versão, a atualização e o
// diagnóstico. As escolhas simples (idioma, permissão...) vão por 'config-mudar'. A lista de modelos chega pela 'config'
// (<ia>_modelos) e só muda por aqui: a tela manda a mudança, e não a lista (nucleo/ia_modelos.go). Os nomes ficaram os do
// Claude, que veio primeiro; valem para as três.
import {
  ehConta,
  mudancaContas,
  type AbertoNaConta,
  type Levado,
  type MudancaContas,
  type SituacaoDaConta,
} from './contas';
import { IAS } from './ias';
import type { IaTela } from './ipc';

export interface ModeloClaude {
  id: string; // o que vai no pedido de avulso
  nome: string;
  /** Só no Claude: a versão para a qual o apelido aponta, "Opus 5.6". Só depois de atualizar a lista. */
  hoje?: string;
  /** A do compasso ou, em modelo novo, a do programa, em inglês. O Antigravity não tem. */
  frase?: string;
  /** Os efforts que ele aceita. Ausente: no Claude, não se sabe, e valem todos; nas outras, nenhum. */
  efforts?: string[];
  /** Ausente ou '': o do próprio programa. */
  effort?: string;
  fora?: boolean;
  /** Só no Claude: o dono adicionou pelo ID. */
  fixo?: boolean;
}
export interface ModelosClaude {
  lista: ModeloClaude[];
  /** '': o dono não escolheu, e abre com o modelo do programa dele. */
  padrao: string;
  lida_em: string; // ISO; '': nunca foi atualizada
  versao: string; // do programa que respondeu; '' no Antigravity, que não diz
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

/** ia ausente: o Claude. conta: só em 'entrar', 'pasta' e 'diagnostico'; ausente, a do programa. */
export type PedidoIaClaude = { ia?: IaTela['chave']; conta?: string } & (
  | { tipo: 'modelos'; mudanca: MudancaModelos }
  | { tipo: 'atualizar-modelos' }
  /** Só no Claude. */
  | { tipo: 'adicionar-modelo'; id: string }
  /** checar: também pergunta na internet qual é a mais nova. */
  | { tipo: 'versao'; checar: boolean }
  /** Abre um terminal à vista com o comando de atualizar dela. */
  | { tipo: 'atualizar' }
  /** Se já entrou na conta; o e-mail não sai do lado principal. */
  | { tipo: 'conta' }
  /** Abre um terminal à vista com o comando de entrar na conta dela. */
  | { tipo: 'entrar' }
  /** Abre no Explorador a pasta de configuração dela. */
  | { tipo: 'pasta' }
  /** Não há no Antigravity. */
  | { tipo: 'diagnostico' }
  /** As contas a mais; também não há no Antigravity. */
  | { tipo: 'contas'; mudanca: MudancaContas }
);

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
  plano: string; // "max", "pro"...; '': não se sabe (o Antigravity nunca diz)
  pasta: string; // onde o programa guarda a configuração
  /** Só com mais de uma conta: como estão as outras. O lado principal antigo não manda. */
  outras?: SituacaoDaConta[];
  /** O mesmo de SituacaoDaConta, para a conta do programa. */
  mesmo?: string[];
  /** O servidor sabe levar o configurado para uma conta; ausente: não sabe, ou o lado principal é antigo. */
  leva?: true;
}
export interface ItemDiagnostico {
  nivel: 'ok' | 'aviso' | 'erro';
  texto: string;
  detalhe: string; // do programa, em inglês; '' se não há. No Codex, o texto também é dele
}

export type RespostaIaClaude =
  | { pedido: 'modelos'; ok: true }
  | { pedido: 'atualizar-modelos'; ok: { novos: string[]; conferida: boolean; aviso: string } }
  | { pedido: 'adicionar-modelo'; ok: { nome: string } }
  | { pedido: 'versao'; ok: VersaoClaude }
  | { pedido: 'atualizar' | 'entrar' | 'pasta'; ok: true }
  | { pedido: 'conta'; ok: ContaClaude }
  | { pedido: 'diagnostico'; ok: { itens: ItemDiagnostico[]; saida: string } }
  /** conta: a que mudou, ou a que nasceu; '' se não é de uma. aviso: o que não deu certo depois de a mudança valer.
   *  levado: ao levar, ou ao adicionar levando. */
  | { pedido: 'contas'; ok: { conta: string; aviso: string; levado?: Levado } }
  /** campo: o da mudança que está errado; '' se não é de um campo. abertos: o que impede de tirar a conta. */
  | { pedido: PedidoIaClaude['tipo']; erro: string; campo: string; abertos?: AbertoNaConta[] };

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

/** O que nem toda IA tem. */
const SO_DE: { [T in PedidoIaClaude['tipo']]?: IaTela['chave'][] } = {
  'adicionar-modelo': ['claude'],
  diagnostico: ['claude', 'codex'],
  contas: ['claude', 'codex'],
};
const DE_UMA_CONTA: readonly unknown[] = ['entrar', 'pasta', 'diagnostico'];

/** O pedido da tela. Se o id existe e o effort serve, quem diz é o servidor. */
export function pedidoIaClaude(v: unknown): PedidoIaClaude {
  if (objeto(v) && (v.ia === undefined || (IAS as readonly unknown[]).includes(v.ia))) {
    const { tipo, mudanca } = v;
    const ia = v.ia as IaTela['chave'] | undefined;
    if (v.conta !== undefined && !(DE_UMA_CONTA.includes(tipo) && ehConta(ia ?? 'claude', v.conta)))
      throw new Error('conta invalida no pedido da pagina de uma IA');
    const de = { ...(ia && { ia }), ...(v.conta !== undefined && { conta: v.conta as string }) };
    if (SO_DE[tipo as PedidoIaClaude['tipo']]?.includes(ia ?? 'claude') === false)
      throw new Error(`${String(tipo)}: não há no ${ia}`);
    if (SEM_MAIS_NADA.includes(tipo as SemMaisNada)) return { ...de, tipo: tipo as SemMaisNada };
    if (tipo === 'versao' && typeof v.checar === 'boolean') return { ...de, tipo, checar: v.checar };
    if (tipo === 'contas') return { ...de, tipo, mudanca: mudancaContas(ia ?? 'claude', mudanca) };
    if (tipo === 'adicionar-modelo' && texto(v.id)) return { ...de, tipo, id: v.id };
    if (
      tipo === 'modelos' &&
      objeto(mudanca) &&
      Object.entries(mudanca).every(([k, x]) => Object.hasOwn(campos, k) && campos[k as keyof MudancaModelos](x))
    )
      return { ...de, tipo, mudanca };
  }
  throw new Error('pedido da pagina de uma IA invalido');
}
