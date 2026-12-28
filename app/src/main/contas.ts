// As contas a mais do Claude e do Codex, do lado principal: a pasta de cada uma, como está o login delas e o que a tela manda
// mudar no cadastro, que é do servidor (nucleo/contas_cadastro.go). Quem entra e sai do login é o próprio programa. Sem Electron
// aqui.
import * as fs from 'fs';
import * as path from 'path';
import type { Config } from '../comum/config';
import {
  ehConta,
  ID_DE_CONTA,
  levadoDoServidor,
  nomeDaConta,
  outrasContas,
  type AbertoNaConta,
  type Levado,
  type MudancaContas,
  type SituacaoDaConta,
} from '../comum/contas';
import type { ChaveIa } from '../comum/ias';
import { rodar } from './avulsos';
import { idPainel } from './estado';
import { ErroHttp, semResposta, servidorAntigo } from './pedido';
import { envLimpo } from './ptys';

type Env = NodeJS.ProcessEnv;
/** Em que conta um terminal abre. */
export interface ContaAberta {
  id: string;
  /** '' se a IA só tem uma. */
  nome: string;
  /** O que faz o programa abrir nela; vazio na do programa. */
  env: Record<string, string>;
}

/** Como o programa disse que está. dono: de quem é o login, só para comparar aqui na memória; '' se não se sabe. */
export type ContaComDono = Omit<SituacaoDaConta, 'conta' | 'pasta' | 'repetida'> & { dono: string };
/** O que a IA com mais de uma conta sabe fazer (ia-claude.ts e ia-codex.ts). */
export interface ProgramaComContas {
  /** naConta: o que somar ao ambiente. */
  ler(exe: string, env: Env, naConta: Record<string, string>): Promise<ContaComDono>;
  /** Os argumentos que saem do login. */
  sair: string[];
}

const PRAZO_SAIR = 30000;
const VARIAVEL: Partial<Record<ChaveIa, string>> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' };

/** A pasta das contas fica ao lado do arquivo da chave, na pasta de dados do canal: a pastaDaConta do servidor (contas.go). */
export const pastaDasContas = (chave = '') => chave && path.join(path.dirname(chave), 'contas');

/**
 * Há pasta de outra conta neste computador, ou não deu para ver: a haOutraConta do servidor (contas_cadastro.go). É o que se sabe
 * das contas quando a configuração não veio.
 */
export function haOutraConta(dasContas: string): boolean {
  if (!dasContas) return false;
  try {
    return fs.readdirSync(dasContas).some(nome => ID_DE_CONTA.test(nome.toLowerCase()));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/** O que faz o programa abrir nesta conta. Na do programa, nada: com a variável escrita, o Claude trocaria o ~\.claude.json. */
export function envDaConta(ia: ChaveIa, conta: string, dasContas: string): Record<string, string> {
  if (conta === ia) return {};
  const variavel = VARIAVEL[ia];
  if (!variavel || !dasContas || !ehConta(ia, conta))
    throw new Error('Não achei a pasta desta conta. Feche e abra o compasso.');
  return { [variavel]: path.join(dasContas, conta) };
}

/** Sem a pasta, o Claude criaria uma vazia, e o Codex daria outro erro. */
function temPasta(env: Record<string, string>): boolean {
  return Object.values(env).every(p => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory());
}
export function exigirPasta(env: Record<string, string>): void {
  if (!temPasta(env))
    throw new Error('A pasta desta conta sumiu. Tire a conta e ponha de volta: a pasta nasce de novo.');
}

/**
 * O "env" que o servidor manda pôr no terminal avulso (nucleo/ia.go): nenhum, ou só a variável desta IA, com a pasta de uma conta
 * dela. Qualquer outra coisa não abre nada.
 */
export function contaDoServidor(ia: ChaveIa, env: unknown, dasContas: string): Pick<ContaAberta, 'id' | 'env'> {
  if (env === undefined || env === null || (Array.isArray(env) && !env.length)) return { id: ia, env: {} };
  const [, nome = '', pasta = ''] =
    (Array.isArray(env) && env.length === 1 && /^(\w+)=(.+)$/.exec(String(env[0]))) || [];
  const id = path.basename(pasta);
  if (pasta && nome === VARIAVEL[ia] && ehConta(ia, id)) {
    const certo = envDaConta(ia, id, dasContas);
    if (path.normalize(pasta).toLowerCase() === certo[nome].toLowerCase()) return { id, env: certo };
  }
  throw new Error('Não abri: o servidor mandou usar uma pasta que não é de uma conta daqui. Feche e abra o compasso.');
}

/** Como estão todas, a do programa primeiro. A repetida, que fica sem uso, é a que vem depois na lista. */
export async function lerContas(
  programa: ProgramaComContas,
  onde: { ia: ChaveIa; exe: string; env: Env; config: Config | null; dasContas: string },
): Promise<SituacaoDaConta[]> {
  const { ia, exe, env, config, dasContas } = onde;
  const ids = [ia, ...outrasContas(config, ia).map(c => c.id)];
  const lidas = await Promise.all(
    ids.map((id): Promise<ContaComDono> => {
      const naConta = envDaConta(ia, id, dasContas);
      return temPasta(naConta)
        ? programa.ler(exe, env, naConta)
        : Promise.resolve({ situacao: 'fora', plano: '', dono: '' });
    }),
  );
  return lidas.map(({ situacao, plano, dono }, i) => {
    const mesmo = dono ? ids.filter((_, j) => j !== i && lidas[j].dono === dono) : [];
    return {
      conta: ids[i],
      situacao,
      plano,
      pasta: Object.values(envDaConta(ia, ids[i], dasContas))[0] ?? '',
      repetida: !!dono && lidas.findIndex(x => x.dono === dono) < i,
      ...(mesmo.length > 0 && { mesmo }),
    };
  });
}

interface Mudar {
  ia: ChaveIa;
  programa: ProgramaComContas;
  /** Grava no servidor (sem corpo, só lê) e devolve a config, que a tela já recebeu. */
  gravar(rota: string, corpo?: object): Promise<Config>;
  /** Os terminais avulsos de pé nesta conta, em todos os projetos. O servidor não os conhece. */
  abertos(conta: string): AvulsoNaConta[];
  exe(): Promise<string>;
  env: Env;
  dasContas: string;
}

/** Um avulso de pé numa conta, com o jeito de fechá-lo. */
export interface AvulsoNaConta extends AbertoNaConta {
  /** Resolve quando o processo saiu. */
  fechar(): Promise<unknown>;
}

/** A recusa de tirar, com tudo o que está aberto na conta, para a tela listar de uma vez. */
export class RecusaDeAbertos extends Error {
  constructor(readonly abertos: AbertoNaConta[]) {
    super(`Ainda há terminal aberto nesta conta. Feche antes: ${abertos.map(a => a.nome).join(', ')}.`);
  }
}

/** Os agentes que o servidor lista ("abertos" de nucleo/contas_cadastro.go). undefined: a resposta não traz a lista. */
export function agentesAbertos(v: unknown): AbertoNaConta[] | undefined {
  const lista = (v as { abertos?: unknown } | undefined)?.abertos;
  if (!Array.isArray(lista)) return;
  return lista.flatMap(x => {
    const { ws, agente, nome, sem_entrega } = (x ?? {}) as Record<string, unknown>;
    if (typeof ws !== 'string' || !Number.isInteger(agente) || typeof nome !== 'string') return [];
    const n = agente as number;
    return [{ ws, id: idPainel(ws, n), agente: n, nome, ...(sem_entrega === true && { semEntrega: true as const }) }];
  });
}

const semFechar = ({ ws, id, nome }: AvulsoNaConta): AbertoNaConta => ({ ws, id, nome });

/**
 * Tira a conta no servidor. Com avulso aberto que o dono não viu, só pergunta o que mais há, e recusa com a lista inteira. Os
 * avulsos que ele mandou fechar fecham depois de o servidor aceitar, e os agentes, lá.
 */
async function tirar(m: Extract<MudancaContas, { fazer: 'tirar' }>, o: Mudar): Promise<Config> {
  const avulsos = o.abertos(m.conta);
  const lista = avulsos.map(semFechar);
  if (avulsos.some(a => !m.fechar?.some(x => x.ws === a.ws && x.id === a.id))) {
    const agentes = await o.gravar('/api/contas/abertos', { conta: m.conta }).then(agentesAbertos, e => {
      if (servidorAntigo(e)) return []; // só os avulsos: o que mais houver, a recusa dele diz depois
      throw e;
    });
    throw new RecusaDeAbertos([...(agentes ?? []), ...lista]);
  }
  const fechar = m.fechar?.flatMap(({ ws, agente }) => (agente === undefined ? [] : [{ ws, agente }])) ?? [];
  let config: Config;
  try {
    config = await o.gravar('/api/contas/tirar', { conta: m.conta, ...(fechar.length > 0 && { fechar }) });
  } catch (e) {
    const agentes = agentesAbertos(e instanceof ErroHttp ? e.corpo : undefined);
    if (agentes) throw new RecusaDeAbertos([...agentes, ...lista]);
    // passado o prazo, o servidor pode ter tirado assim mesmo: quem diz é o cadastro
    if (!semResposta(e as Error)) throw e;
    config = await o.gravar('/api/config').catch(() => {
      throw e;
    });
    if (!config.contas?.[o.ia]?.find(x => x.id === m.conta)?.tirada)
      throw new Error(
        `O servidor do compasso demorou demais, e ${nomeDaConta(config, o.ia, m.conta)} ainda está na lista. Espere um pouco e tire de novo.`,
        { cause: e },
      );
  }
  await Promise.all(avulsos.map(a => a.fechar())); // antes do logout: o programa aberto regravaria o login
  return config;
}

/** Faz a mudança que a tela pediu. Ao tirar, também sai do login, depois de o servidor aceitar. */
export async function mudarContas(
  m: MudancaContas,
  o: Mudar,
): Promise<{ conta: string; aviso: string; levado?: Levado }> {
  const { ia } = o;
  if (m.fazer === 'levar') {
    const corpo = { conta: m.conta, fazer: m.gravar, trocar: m.trocar };
    const levado = levadoDoServidor(await o.gravar('/api/contas/levar', corpo));
    if (!levado) throw new Error('Não entendi a resposta do servidor. Feche e abra o compasso.');
    return { conta: m.conta, aviso: '', levado };
  }
  const { fazer, ...resto } = m;
  const comIa = fazer === 'adicionar' || fazer === 'projeto' || fazer === 'ligar';
  const config =
    m.fazer === 'tirar' ? await tirar(m, o) : await o.gravar(`/api/contas/${fazer}`, comIa ? { ia, ...resto } : resto);
  if (m.fazer === 'adicionar') {
    const levado = levadoDoServidor((config as Config & { levado?: unknown }).levado);
    return { conta: config.contas?.[ia]?.at(-1)?.id ?? '', aviso: '', ...(levado && { levado }) };
  }
  const conta = 'conta' in m ? m.conta : '';
  if (m.fazer !== 'tirar' || (await sairDoLogin(m.conta, o))) return { conta, aviso: '' };
  const nome = nomeDaConta(config, ia, conta);
  return {
    conta,
    aviso:
      `Tirei ${nome}, mas o programa não confirmou que saiu do login dela, que pode continuar neste computador. ` +
      'Para tentar de novo, ponha a conta de volta, em Adicionar conta, e tire outra vez.',
  };
}

/** Só vale o que o programa diz depois: o código de saída do logout não prova. */
async function sairDoLogin(conta: string, { ia, programa, exe, env, dasContas }: Mudar): Promise<boolean> {
  try {
    const naConta = envDaConta(ia, conta, dasContas);
    if (!temPasta(naConta)) return true; // o login foi embora com ela
    const programaIa = await exe();
    await rodar(programaIa, programa.sair, { ...envLimpo(env), ...naConta }, PRAZO_SAIR);
    return (await programa.ler(programaIa, env, naConta)).situacao === 'fora';
  } catch (e) {
    console.error(`[${ia}] sair de ${conta}: ${(e as Error).message}`);
    return false;
  }
}
