// As páginas de "Suas IAs", do lado do app: a conta, a lista de modelos (no servidor), a versão instalada e a mais nova, os
// terminais que atualizam e que entram na conta, e o diagnóstico. O que é só de uma está no arquivo dela (ia-<ia>.ts). Sem
// Electron aqui: quem busca na internet vem de fora (index.ts).
import { nomeDaConta, outrasContas, type SituacaoDaConta } from '../comum/contas';
import type { Config, IaTela } from '../comum/ipc';
import type {
  ContaClaude,
  ItemDiagnostico,
  MudancaModelos,
  PedidoIaClaude,
  RespostaIaClaude,
  VersaoClaude,
} from '../comum/ia-claude';
import { acharIa, type ComandoIa, exigirPrograma, lerVersao } from './avulsos';
import {
  type AvulsoNaConta,
  type ContaAberta,
  envDaConta,
  exigirPasta,
  lerContas,
  mudarContas,
  type ProgramaComContas,
  RecusaDeAbertos,
} from './contas';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { antigravity } from './ia-antigravity';
import { claude, contasDoClaude } from './ia-claude';
import { codex, contasDoCodex } from './ia-codex';
import { ErroHttp, semResposta, servidorAntigo } from './pedido';
import { versaoMenor } from './primeira';
import type { Servidor } from './servidor';

type Ia = IaTela['chave'];
type Env = NodeJS.ProcessEnv;
/** Tirar uma conta espera até 5 s por projeto que não responde (o PrazoDono do servidor), e a fila de quem grava antes. */
const PRAZO_CONTAS = 20000;

/** O que cada programa responde do seu jeito. exe: o dele, já achado. */
export interface ProgramaIa {
  /** Onde ver a versão mais nova: a mesma que o comando de atualizar dele instala. */
  enderecoDaVersao(caminho: string, env: Env): string;
  /** Só a situação e o plano: a saída dos programas traz o e-mail, que não é guardado nem repassado. */
  conta(exe: string, env: Env): Promise<Omit<ContaClaude, 'pasta'>>;
  /** Onde ele guarda a configuração. */
  pasta(env: Env): string;
  /** A rota do servidor que diz o plano; ausente: vem na conta, ou não há. */
  rotaDoPlano?: string;
  /** naConta: o que somar ao ambiente, na conta que não é a do programa. */
  diagnosticar?(
    exe: string,
    env: Env,
    naConta: Record<string, string>,
  ): Promise<{ itens: ItemDiagnostico[]; saida: string }>;
}
const PROGRAMAS: Record<Ia, ProgramaIa> = { claude, codex, antigravity };
const COM_CONTAS: Partial<Record<Ia, ProgramaComContas>> = { claude: contasDoClaude, codex: contasDoCodex };

interface Opcoes {
  servidor: Pick<Servidor, 'pedir' | 'lerConfig'>;
  /** Abre o terminal da atualização ou do login; o erro diz por que não abriu. conta: só com mais de uma. */
  comando(ia: Ia, qual: ComandoIa, conta?: ContaAberta): Promise<void>;
  /** Abre a pasta no Explorador; devolve por que não abriu, ou ''. */
  abrirPasta(pasta: string): Promise<string>;
  /** O texto de um endereço; erro se não veio. */
  buscar(endereco: string): Promise<string>;
  /** null: o servidor não tem a rota (antigo). */
  responder(n: number, r: RespostaIaClaude | null): void;
  /** Só com mais de uma conta: a última configuração, a pasta delas e os terminais avulsos de pé em cada uma. */
  contas?(): { config: Config | null; dasContas: string };
  abertosNaConta?(conta: string): AvulsoNaConta[];
  env?: Env;
}

/** As IAs na ordem do dono, e marcada a que está desligada no compasso. Sem isso na config, como vieram. */
export function arrumarIas(ias: IaTela[], c: Config | null): IaTela[] {
  const ordem = c?.ias_ordem ?? [];
  const lugar = (i: IaTela) => (ordem.includes(i.chave) ? ordem.indexOf(i.chave) : ordem.length);
  return ias
    .map(i => (c?.[`${i.chave}_ligado`] === false ? { ...i, desligada: true } : i))
    .sort((a, b) => lugar(a) - lugar(b));
}

async function verVersao(o: Opcoes, ia: Ia, checar: boolean): Promise<VersaoClaude> {
  const env = o.env ?? process.env;
  const caminho = await acharIa(ia, env);
  const v: VersaoClaude = { caminho, instalada: '', disponivel: '', emDia: null, erro: '' };
  if (!caminho) return v;
  const endereco = PROGRAMAS[ia].enderecoDaVersao(caminho, env);
  const nova = async () => {
    try {
      const texto = (await o.buscar(endereco)).trim();
      const lida = texto.startsWith('{') ? (JSON.parse(texto) as { version?: unknown }).version : texto;
      if (typeof lida === 'string' && /^\d+(\.\d+)+[\w.-]{0,40}$/.test(lida)) v.disponivel = lida;
      else throw new Error('resposta que não é uma versão');
    } catch (e) {
      console.error(`[${ia}] versão nova: ${(e as Error).message}`);
      v.erro = `Não consegui ver a versão mais nova em ${new URL(endereco).hostname}. Confira a internet e tente de novo.`;
    }
  };
  [v.instalada] = await Promise.all([lerVersao(caminho, env), checar && nova()]);
  if (v.instalada && v.disponivel) v.emDia = !versaoMenor(v.instalada, v.disponivel);
  return v;
}

/** Com mais de uma conta, lê todas de uma vez, que é como se sabe qual é repetida. */
async function verConta(o: Opcoes, ia: Ia): Promise<ContaClaude> {
  const [conta, leva] = await Promise.all([lerConta(o, ia), sabeLevar(o, ia)]);
  return { ...conta, ...(leva && { leva }) };
}

/** Perguntar pela conta do programa não grava nada: o servidor que tem a rota recusa o campo, e o antigo não a acha. */
async function sabeLevar(o: Opcoes, ia: Ia): Promise<true | undefined> {
  if (!COM_CONTAS[ia] || o.contas?.().config?.varias_contas === undefined) return;
  try {
    await o.servidor.pedir('/api/contas/levar', { conta: ia }, 5000);
  } catch (e) {
    if (e instanceof ErroHttp && e.status === 400) return true;
  }
}

async function lerConta(o: Opcoes, ia: Ia): Promise<ContaClaude> {
  const env = o.env ?? process.env;
  const programa = PROGRAMAS[ia];
  const exe = await exigirPrograma(ia, env);
  const { config = null, dasContas = '' } = o.contas?.() ?? {};
  const varias = outrasContas(config, ia).length > 0 && COM_CONTAS[ia];
  if (varias) {
    const [primeira, ...outras] = await lerContas(varias, { ia, exe, env, config, dasContas });
    pedirLimites(o, ia, [primeira, ...outras]);
    const { situacao, plano, mesmo } = primeira;
    return { situacao, plano, pasta: programa.pasta(env), outras, ...(mesmo && { mesmo }) };
  }
  const conta = { ...(await programa.conta(exe, env)), pasta: programa.pasta(env) };
  if (programa.rotaDoPlano && conta.situacao === 'assinatura')
    try {
      conta.plano = (await o.servidor.pedir<{ plano: string }>(programa.rotaDoPlano, undefined, 12000)).plano;
    } catch (e) {
      console.error(`[${ia}] plano: ${(e as Error).message}`); // sem internet: a conta aparece sem ele
    }
  return conta;
}

/** O servidor só lê sozinho os limites das contas em uso; quem está nesta página quer ver os de todas. */
function pedirLimites(o: Opcoes, ia: Ia, contas: SituacaoDaConta[]): void {
  for (const c of contas)
    if (c.situacao === 'assinatura' && !c.repetida)
      o.servidor
        .pedir(`/api/uso/ler?conta=${c.conta}`, {}, 5000)
        .catch((e: Error) => console.error(`[${ia}] limites de ${c.conta}: ${e.message}`));
}

export function paginaIas(o: Opcoes) {
  type Modelos = { novos?: string[]; conferida?: boolean; aviso?: string };

  async function atender(p: PedidoIaClaude): Promise<RespostaIaClaude> {
    const { ia = 'claude' } = p;
    const programa = PROGRAMAS[ia];
    const env = o.env ?? process.env;
    const { config = null, dasContas = '' } = o.contas?.() ?? {};
    const naConta = p.conta ? envDaConta(ia, p.conta, dasContas) : {};
    /** A config chega à tela antes da resposta: ela já desenha com a lista nova. */
    const noServidor = async (rota: string, corpo: object, prazoMs: number) => {
      const r = await o.servidor.pedir<Modelos>(`/api/ia/${ia}/${rota}`, corpo, prazoMs);
      await o.servidor.lerConfig();
      return r;
    };
    switch (p.tipo) {
      case 'modelos':
        await noServidor('modelos', p.mudanca satisfies MudancaModelos, 10000);
        return { pedido: p.tipo, ok: true };
      case 'atualizar-modelos': {
        const r = await noServidor('modelos/atualizar', {}, 60000); // o servidor desiste em 45 s
        const ok = { novos: r.novos ?? [], conferida: r.conferida === true, aviso: r.aviso ?? '' };
        return { pedido: p.tipo, ok };
      }
      case 'adicionar-modelo': {
        const r = await noServidor('modelos/adicionar', { id: p.id }, 60000);
        return { pedido: p.tipo, ok: { nome: r.novos?.[0] ?? p.id } };
      }
      case 'versao':
        return { pedido: p.tipo, ok: await verVersao(o, ia, p.checar) };
      case 'atualizar':
        await o.comando(ia, p.tipo);
        return { pedido: p.tipo, ok: true };
      case 'entrar': {
        exigirPasta(naConta);
        const conta = p.conta && { id: p.conta, nome: nomeDaConta(config, ia, p.conta), env: naConta };
        await o.comando(ia, p.tipo, conta || undefined);
        return { pedido: p.tipo, ok: true };
      }
      case 'contas': {
        const ok = await mudarContas(p.mudanca, {
          ...{ ia, env, dasContas, programa: COM_CONTAS[ia]! },
          exe: () => exigirPrograma(ia, env),
          abertos: conta => o.abertosNaConta?.(conta) ?? [],
          gravar: async (rota, corpo) => {
            // fechar os agentes junto leva mais que a conferência
            const nova = await o.servidor.pedir<Config>(rota, corpo, corpo && 'fechar' in corpo ? 60000 : PRAZO_CONTAS);
            await o.servidor.lerConfig();
            return nova;
          },
        });
        return { pedido: p.tipo, ok };
      }
      case 'conta':
        return { pedido: p.tipo, ok: await verConta(o, ia) };
      case 'pasta': {
        exigirPasta(naConta);
        const erro = await o.abrirPasta(Object.values(naConta)[0] ?? programa.pasta(env));
        if (erro) throw new Error(`Não abri a pasta: ${erro}`);
        return { pedido: p.tipo, ok: true };
      }
      case 'diagnostico':
        if (!programa.diagnosticar) throw new Error('Esta IA não tem diagnóstico.');
        exigirPasta(naConta);
        return { pedido: p.tipo, ok: await programa.diagnosticar(await exigirPrograma(ia, env), env, naConta) };
    }
  }

  return async (n: number, p: PedidoIaClaude): Promise<void> => {
    try {
      o.responder(n, await atender(p));
    } catch (e) {
      if (servidorAntigo(e)) return o.responder(n, null);
      const erro = e as Error;
      const campo = erro instanceof ErroHttp ? (erro.corpo as { campo?: unknown } | undefined)?.campo : '';
      o.responder(n, {
        pedido: p.tipo,
        erro: semResposta(erro) ? SEM_RESPOSTA : semSegredo(erro.message),
        campo: typeof campo === 'string' ? campo : '',
        ...(erro instanceof RecusaDeAbertos && { abertos: erro.abertos }),
      });
    }
  };
}
