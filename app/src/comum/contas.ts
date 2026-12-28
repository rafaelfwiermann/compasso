// As contas a mais do Claude e do Codex entre a tela, o lado principal e o servidor (nucleo/contas_cadastro.go): o que a tela
// pede e como cada conta está. "Conta" é um texto só, como no servidor: "claude" é a do programa, e "claude-2-7f3a", uma das
// outras.
import type { Config, ContaIa } from './config';
import type { ChaveIa } from './ias';

export type MudancaContas =
  /** levar: a conta nasce com o que há na do programa, sem o login. */
  | { fazer: 'adicionar'; nome: string; levar?: true }
  /** Leva de novo. Sem gravar, só diz o que iria. trocar: os arquivos da conta que o dono mandou trocar. */
  | { fazer: 'levar'; conta: string; gravar: boolean; trocar: string[] }
  /** Serve também à do programa. */
  | { fazer: 'renomear'; conta: string; nome: string }
  | { fazer: 'voltar' | 'padrao'; conta: string }
  /** fechar: o que o dono viu aberto na recusa e mandou fechar junto. */
  | { fazer: 'tirar'; conta: string; fechar?: QualAberto[] }
  /** 0: o da IA. */
  | { fazer: 'tetos'; conta: string; teto_5h_pct: number; teto_semana_pct: number }
  /** projeto: a pasta inteira. conta '': segue a padrão. */
  | { fazer: 'projeto'; projeto: string; conta: string }
  | { fazer: 'ligar'; ligado: boolean };

/** Um terminal de um projeto. id: o do painel. agente: o número dele no servidor; o avulso, que só o app conhece, não tem. */
export interface QualAberto {
  ws: string;
  id: string;
  agente?: number;
}
/** O que está aberto numa conta e impede de tirá-la. */
export interface AbertoNaConta extends QualAberto {
  nome: string;
  /** Ajudante que ainda não entregou a task. */
  semEntrega?: true;
}

/** O que aconteceu, ou aconteceria, com um arquivo ou uma pasta (nucleo/contas_levar.go). Só nomes, nunca valores. */
export interface ItemLevado {
  nome: string;
  tipo: 'arquivo' | 'pasta';
  estado: (typeof ESTADOS_LEVADOS)[number];
  motivo: string;
  /** Os campos e os MCPs que vão. */
  leva: string[];
  fora: { campo: string; motivo: string }[];
  /** Os de "leva" em que a pessoa pode ter escrito uma senha; no env, "env.NOME". */
  pode_ter_senha?: string[];
}
export interface Levado {
  itens: ItemLevado[];
  /** Só ao adicionar: a conta existe, e nada foi levado. */
  erro: string;
  /** O que o servidor diz sobre senha, quando algum item pode ter uma. */
  aviso?: string;
}
const ESTADOS_LEVADOS = ['levaria', 'levado', 'igual', 'diferente', 'nao_da', 'fica'] as const;

const curto = (v: unknown) => (typeof v === 'string' ? v.slice(0, 500) : '');
const ate200 = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 200) : []);
const curtos = (v: unknown) => ate200(v).map(curto).filter(Boolean);
const campos = (v: unknown) => (v ?? {}) as Record<string, unknown>;

/** A resposta do servidor; undefined: não é uma. Item de um estado que a tela não conhece fica de fora. */
export function levadoDoServidor(v: unknown): Levado | undefined {
  const { itens, erro, aviso } = campos(v);
  if (!Array.isArray(itens)) return;
  return {
    erro: curto(erro),
    ...(curto(aviso) !== '' && { aviso: curto(aviso) }),
    itens: ate200(itens).flatMap(x => {
      const { nome, tipo, estado, motivo, leva, fora, pode_ter_senha } = campos(x);
      if (!curto(nome) || !ESTADOS_LEVADOS.includes(estado as ItemLevado['estado'])) return [];
      const senha = curtos(pode_ter_senha);
      return [
        {
          nome: curto(nome),
          tipo: tipo === 'pasta' ? 'pasta' : 'arquivo',
          estado: estado as ItemLevado['estado'],
          motivo: curto(motivo),
          leva: curtos(leva),
          fora: ate200(fora).map(f => ({ campo: curto(campos(f).campo), motivo: curto(campos(f).motivo) })),
          ...(senha.length > 0 && { pode_ter_senha: senha }),
        },
      ];
    }),
  };
}

/** Como está o login de uma conta. O e-mail e a organização não saem do lado principal. */
export interface SituacaoDaConta {
  conta: string;
  situacao: 'assinatura' | 'outra' | 'fora' | 'duvida';
  plano: string;
  /** Onde ela guarda o login e as conversas. */
  pasta: string;
  /** Entrou com o mesmo login de outra da lista: fica sem uso. */
  repetida: boolean;
  /** Os ids das outras com este mesmo login, em todas elas. O lado principal antigo não manda. */
  mesmo?: string[];
}

/** A reConta do servidor (nucleo/contas_limites.go), letra por letra: o contrato.test.ts compara as duas. */
export const ID_DE_CONTA = /^(claude|codex)-([2-9]|[1-9][0-9]{1,3})-[0-9a-f]{4}$/;

/** O texto é uma conta desta IA? A mesma regra do separarConta do servidor: o id vira nome de pasta. */
export const ehConta = (ia: ChaveIa, v: unknown): v is string =>
  typeof v === 'string' && (v === ia || ID_DE_CONTA.exec(v)?.[1] === ia);

/** As outras desta IA, sem as tiradas. */
export const outrasContas = (c: Config | null, ia: ChaveIa): ContaIa[] =>
  (c?.contas?.[ia] ?? []).filter(x => !x.tirada && x.id !== ia && ehConta(ia, x.id));

/** O nome que o dono deu; '' sem ele. */
export const nomeDaConta = (c: Config | null, ia: ChaveIa, conta: string): string =>
  (conta === ia ? c?.contas_do_programa?.[ia] : c?.contas?.[ia]?.find(x => x.id === conta)?.nome) ?? '';

const teto = (v: unknown) => v === 0 || (Number.isInteger(v) && (v as number) >= 50 && (v as number) <= 100);

function qualAberto(v: unknown): QualAberto | undefined {
  const { ws, id, agente } = campos(v);
  if (!curto(ws) || !curto(id)) return;
  return { ws: curto(ws), id: curto(id), ...(Number.isInteger(agente) && { agente: agente as number }) };
}

/** O pedido da tela. Se a conta existe e o nome serve, quem diz é o servidor. */
export function mudancaContas(ia: ChaveIa, v: unknown): MudancaContas {
  const { fazer, conta, nome, projeto, ligado, ...resto } = (v ?? {}) as Record<string, unknown>;
  const daqui = ehConta(ia, conta);
  const texto = (x: unknown): x is string => typeof x === 'string' && x.length <= 200;
  if (fazer === 'adicionar' && texto(nome)) return { fazer, nome, ...(resto.levar === true && { levar: true }) };
  const { gravar, trocar } = resto;
  if (fazer === 'levar' && daqui && typeof gravar === 'boolean' && Array.isArray(trocar) && trocar.length <= 10)
    if (trocar.every(texto)) return { fazer, conta, gravar, trocar };
  if (fazer === 'renomear' && daqui && texto(nome)) return { fazer, conta, nome };
  if ((fazer === 'voltar' || fazer === 'padrao') && daqui) return { fazer, conta };
  const { fechar } = resto;
  if (fazer === 'tirar' && daqui && fechar === undefined) return { fazer, conta };
  if (fazer === 'tirar' && daqui && Array.isArray(fechar) && fechar.length <= 500) {
    const quais = fechar.map(qualAberto);
    if (quais.every(x => x !== undefined)) return { fazer, conta, fechar: quais };
  }
  if (fazer === 'tetos' && daqui && teto(resto.teto_5h_pct) && teto(resto.teto_semana_pct))
    return {
      ...{ fazer, conta },
      teto_5h_pct: resto.teto_5h_pct as number,
      teto_semana_pct: resto.teto_semana_pct as number,
    };
  const pasta = typeof projeto === 'string' && projeto.length <= 1000 && /^([a-z]:[\\/]|\\\\)/i.test(projeto);
  if (fazer === 'projeto' && pasta && (conta === '' || daqui)) return { fazer, projeto, conta };
  if (fazer === 'ligar' && typeof ligado === 'boolean') return { fazer, ligado };
  throw new Error('mudanca nas contas invalida'); // sem repetir o valor: o nome não vai ao log
}
