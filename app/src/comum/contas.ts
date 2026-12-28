// As contas a mais do Claude e do Codex entre a tela, o lado principal e o servidor (nucleo/contas_cadastro.go): o que a tela
// pede e como cada conta está. "Conta" é um texto só, como no servidor: "claude" é a do programa, e "claude-2-7f3a", uma das
// outras.
import type { Config, ContaIa } from './config';
import type { ChaveIa } from './ias';

export type MudancaContas =
  | { fazer: 'adicionar'; nome: string }
  /** Serve também à do programa. */
  | { fazer: 'renomear'; conta: string; nome: string }
  | { fazer: 'tirar' | 'voltar' | 'padrao'; conta: string }
  /** 0: o da IA. */
  | { fazer: 'tetos'; conta: string; teto_5h_pct: number; teto_semana_pct: number }
  /** projeto: a pasta inteira. conta '': segue a padrão. */
  | { fazer: 'projeto'; projeto: string; conta: string }
  | { fazer: 'ligar'; ligado: boolean };

/** Como está o login de uma conta. O e-mail e a organização não saem do lado principal. */
export interface SituacaoDaConta {
  conta: string;
  situacao: 'assinatura' | 'outra' | 'fora' | 'duvida';
  plano: string;
  /** Onde ela guarda o login e as conversas. */
  pasta: string;
  /** Entrou com o mesmo login de outra da lista: fica sem uso. */
  repetida: boolean;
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

/** O pedido da tela. Se a conta existe e o nome serve, quem diz é o servidor. */
export function mudancaContas(ia: ChaveIa, v: unknown): MudancaContas {
  const { fazer, conta, nome, projeto, ligado, ...resto } = (v ?? {}) as Record<string, unknown>;
  const daqui = ehConta(ia, conta);
  const texto = (x: unknown): x is string => typeof x === 'string' && x.length <= 200;
  if (fazer === 'adicionar' && texto(nome)) return { fazer, nome };
  if (fazer === 'renomear' && daqui && texto(nome)) return { fazer, conta, nome };
  if ((fazer === 'tirar' || fazer === 'voltar' || fazer === 'padrao') && daqui) return { fazer, conta };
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
