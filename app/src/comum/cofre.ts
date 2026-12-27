// O cofre de credenciais (main/cofre.ts) entre a tela e o lado principal: os tipos e a validação do que a tela manda. O pedido
// de gravar leva o segredo: nenhuma recusa daqui repete o que veio, porque ela vai para o log. Para a tela o segredo não volta.

export const TIPOS_CREDENCIAL = ['site', 'api', 'outro'] as const;
export type TipoCredencial = (typeof TIPOS_CREDENCIAL)[number];
/** Se os agentes entram no site com ela: o dono responde uma vez por missão, nunca responde, ou eles nem sabem dela. */
export const USO_DOS_AGENTES = ['perguntar', 'liberada', 'nao'] as const;
export type UsoDosAgentes = (typeof USO_DOS_AGENTES)[number];

/** O que não é segredo. projetos: os ids (ws) em que vale; null: em todos. */
export interface CamposCredencial {
  nome: string;
  tipo: TipoCredencial;
  endereco: string;
  usuario: string;
  observacao: string;
  projetos: string[] | null;
  /** Só em site. Sem os dois (tela ou arquivo de antes deles): fica o que está gravado e, sem nada, o padrão. */
  agentes?: UsoDosAgentes;
  /** Vale também nos subdomínios do endereço. */
  subdominios?: boolean;
}
/** A última vez que um agente preencheu algo com ela. */
export interface UltimoUso {
  /** ISO. */
  quando: string;
  /** A3 */
  agente: string;
  missao: number;
  projeto: string;
  site: string;
}
export interface CredencialTela extends CamposCredencial {
  id: string;
  temDoisFatores: boolean;
  ultimoUso?: UltimoUso;
}
/** segredo e doisFatores vazios, ao editar: fica o que está gravado. */
export interface DadosCredencial extends CamposCredencial {
  segredo: string;
  doisFatores: string;
  tirarDoisFatores: boolean;
}

/** n volta na resposta. id '': credencial nova. conferir: valida o que não é segredo, antes de o segredo sair do campo. */
export type PedidoCofre =
  | { tipo: 'ler' }
  | { tipo: 'conferir'; n: number; id: string; dados: CamposCredencial }
  | { tipo: 'gravar'; n: number; id: string; dados: DadosCredencial }
  | { tipo: 'apagar'; n: number; id: string };

export type CampoCofre = 'nome' | 'endereco' | 'usuario' | 'segredo' | 'doisFatores' | 'projetos' | 'observacao';

/** n 0: a leitura, ou o que mudou por outra página. */
export interface RespostaCofre {
  n: number;
  itens?: CredencialTela[];
  /** Este lado principal guarda o que os agentes podem; sem isto (versão antiga), a tela não oferece a escolha. */
  comAgentes?: true;
  /** O cofre não abre: o motivo e o que fazer. Nada se grava até resolver. */
  parado?: string;
  erro?: string;
  campo?: CampoCofre;
}

/** Um agente quer entrar num site com uma credencial, e espera o dono dizer se pode. Sem valor nenhum dentro. */
export interface PerguntaCofre {
  id: number;
  credencial: string;
  /** Protocolo, nome e porta de onde o campo está. */
  site: string;
  agente: string;
  /** "M2 Vendas" */
  missao: string;
  projeto: string;
}
export const RESPOSTAS_COFRE = ['missao', 'sempre', 'nao'] as const;
export type RespostaPergunta = (typeof RESPOSTAS_COFRE)[number];
export type PedidoPerguntas = { acao: 'ler' } | { acao: 'responder'; id: number; resposta: RespostaPergunta };

/** Mensagens renderer -> main; o resto do contrato está em ipc.ts. */
export interface ParaMainCofre {
  cofre: [pedido: PedidoCofre];
  'cofre-perguntas': [pedido: PedidoPerguntas];
}
export interface ParaRendererCofre {
  cofre: [resposta: RespostaCofre];
  /** Todas as que esperam, de todos os projetos. */
  'cofre-perguntas': [perguntas: PerguntaCofre[]];
}
export interface PonteCofre {
  cofre?(...a: ParaMainCofre['cofre']): void;
  aoCofre?(f: (...a: ParaRendererCofre['cofre']) => void): void;
  perguntasCofre?(...a: ParaMainCofre['cofre-perguntas']): void;
  aoPerguntasCofre?(f: (...a: ParaRendererCofre['cofre-perguntas']) => void): void;
}

const INVALIDO = 'pedido do cofre invalido';
const objeto = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'object' || !v || Array.isArray(v)) throw new Error(INVALIDO);
  return v as Record<string, unknown>;
};
// folgado: quem diz o limite de cada campo, com uma frase para o dono, é o main/cofre.ts
const texto = (v: unknown): string => {
  if (typeof v !== 'string' || v.length > 20000) throw new Error(INVALIDO);
  return v;
};

function campos(v: Record<string, unknown>): CamposCredencial {
  const { tipo, projetos, agentes, subdominios } = v;
  if (!TIPOS_CREDENCIAL.includes(tipo as TipoCredencial)) throw new Error(INVALIDO);
  if (projetos !== null && !(Array.isArray(projetos) && projetos.length <= 1000)) throw new Error(INVALIDO);
  if (agentes !== undefined && !USO_DOS_AGENTES.includes(agentes as UsoDosAgentes)) throw new Error(INVALIDO);
  if (subdominios !== undefined && typeof subdominios !== 'boolean') throw new Error(INVALIDO);
  return {
    nome: texto(v.nome),
    tipo: tipo as TipoCredencial,
    endereco: texto(v.endereco),
    usuario: texto(v.usuario),
    observacao: texto(v.observacao),
    projetos: projetos === null ? null : (projetos as unknown[]).map(texto),
    ...(agentes !== undefined && { agentes: agentes as UsoDosAgentes }),
    ...(subdominios !== undefined && { subdominios }),
  };
}

export function pedidoCofre(v: unknown): PedidoCofre {
  const p = objeto(v);
  if (p.tipo === 'ler') return { tipo: 'ler' };
  const n = p.n as number;
  const id = texto(p.id);
  if (!Number.isSafeInteger(n) || n < 1 || !/^[a-f0-9-]{0,36}$/.test(id)) throw new Error(INVALIDO);
  if (p.tipo === 'apagar') return { tipo: 'apagar', n, id };
  const d = objeto(p.dados);
  if (p.tipo === 'conferir') return { tipo: 'conferir', n, id, dados: campos(d) };
  if (p.tipo !== 'gravar' || typeof d.tirarDoisFatores !== 'boolean') throw new Error(INVALIDO);
  const dados = {
    ...campos(d),
    segredo: texto(d.segredo),
    doisFatores: texto(d.doisFatores),
    tirarDoisFatores: d.tirarDoisFatores,
  };
  return { tipo: 'gravar', n, id, dados };
}

function pedidoPerguntas(v: unknown): PedidoPerguntas {
  const { acao, id, resposta } = objeto(v);
  if (acao === 'ler') return { acao };
  if (acao !== 'responder' || !Number.isSafeInteger(id) || !RESPOSTAS_COFRE.includes(resposta as RespostaPergunta))
    throw new Error(INVALIDO);
  return { acao, id: id as number, resposta: resposta as RespostaPergunta };
}

export const validadoresCofre = {
  cofre: (a: unknown[]): ParaMainCofre['cofre'] => [pedidoCofre(a.length === 1 ? a[0] : null)],
  'cofre-perguntas': (a: unknown[]): ParaMainCofre['cofre-perguntas'] => [
    pedidoPerguntas(a.length === 1 ? a[0] : null),
  ],
};
