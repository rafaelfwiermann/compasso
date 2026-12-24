// A página do Claude em "Suas IAs", do lado do app: a conta, a lista de modelos (no servidor), a versão instalada e a mais
// nova, os terminais que atualizam e que entram na conta, e o diagnóstico. Sem Electron aqui: quem busca na internet vem de fora (index.ts).
import type { Config, IaTela } from '../comum/ipc';
import type { ContaClaude, MudancaModelos, PedidoIaClaude, RespostaIaClaude, VersaoClaude } from '../comum/ia-claude';
import { lerVersao, pastaDoClaude, rodar, settingsDaPessoa } from './avulsos';
import { acharClaude, exigirClaude } from './claude';
import { lerDiagnostico, semCores } from './diagnostico';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { ErroHttp, semResposta, servidorAntigo } from './pedido';
import { versaoMenor } from './primeira';
import { envLimpo } from './ptys';
import type { Servidor } from './servidor';

const PRAZO_DOCTOR = 60000;
const PRAZO_CONTA = 15000;

interface Opcoes {
  servidor: Pick<Servidor, 'pedir' | 'lerConfig'>;
  /** Abre o terminal da atualização ou do login; o erro diz por que não abriu. */
  comando(qual: 'atualizar' | 'entrar'): Promise<void>;
  /** Abre a pasta no Explorador; devolve por que não abriu, ou ''. */
  abrirPasta(pasta: string): Promise<string>;
  /** O texto de um endereço; erro se não veio. */
  buscar(endereco: string): Promise<string>;
  /** null: o servidor não tem a rota (antigo). */
  responder(n: number, r: RespostaIaClaude | null): void;
  env?: NodeJS.ProcessEnv;
}

/** As IAs na ordem do dono, e o Claude marcado quando está desligado no compasso. Sem isso na config, como vieram. */
export function arrumarIas(ias: IaTela[], c: Config | null): IaTela[] {
  const ordem = c?.ias_ordem ?? [];
  const lugar = (i: IaTela) => (ordem.includes(i.chave) ? ordem.indexOf(i.chave) : ordem.length);
  return ias
    .map(i => (i.chave === 'claude' && c?.claude_ligado === false ? { ...i, desligada: true } : i))
    .sort((a, b) => lugar(a) - lugar(b));
}

/** De onde o "claude update" tira a versão nova: o npm, para quem instalou por ele, ou o site da Anthropic. */
export function enderecoDaVersao(caminho: string, canal: 'latest' | 'stable'): string {
  return /[\\/]node_modules[\\/]/i.test(caminho)
    ? `https://registry.npmjs.org/@anthropic-ai/claude-code/${canal}`
    : `https://downloads.claude.ai/claude-code-releases/${canal}`;
}

async function verVersao(o: Opcoes, checar: boolean): Promise<VersaoClaude> {
  const env = o.env ?? process.env;
  const { caminho } = acharClaude(env);
  const v: VersaoClaude = { caminho, instalada: '', disponivel: '', emDia: null, erro: '' };
  if (!caminho) return v;
  const canal = settingsDaPessoa(env).autoUpdatesChannel === 'stable' ? 'stable' : 'latest';
  const endereco = enderecoDaVersao(caminho, canal);
  const nova = async () => {
    try {
      const texto = (await o.buscar(endereco)).trim();
      const lida = texto.startsWith('{') ? (JSON.parse(texto) as { version?: unknown }).version : texto;
      if (typeof lida === 'string' && /^\d+(\.\d+)+[\w.-]{0,40}$/.test(lida)) v.disponivel = lida;
      else throw new Error('resposta que não é uma versão');
    } catch (e) {
      console.error(`[claude] versão nova: ${(e as Error).message}`);
      v.erro = `Não consegui ver a versão mais nova em ${new URL(endereco).hostname}. Confira a internet e tente de novo.`;
    }
  };
  [v.instalada] = await Promise.all([lerVersao(caminho, env), checar && nova()]);
  if (v.instalada && v.disponivel) v.emDia = !versaoMenor(v.instalada, v.disponivel);
  return v;
}

/** Do "claude auth status" só saem a situação e o plano: o texto traz o e-mail, e ele não é guardado nem repassado. */
export function lerConta(codigo: number | null, saida: string): Omit<ContaClaude, 'pasta'> {
  if (codigo === 1) return { situacao: 'fora', plano: '' };
  try {
    const c = JSON.parse(saida) as Record<string, unknown>;
    if (codigo !== 0 || c.loggedIn !== true) throw new Error('resposta que não entendi');
    // storedClaudeAiLogin: há uma chave em vigor aqui, mas o compasso a deixa de fora, e o login da assinatura vale
    const assinatura = c.authMethod === 'claude.ai' || c.storedClaudeAiLogin === true;
    const plano = typeof c.subscriptionType === 'string' ? c.subscriptionType.slice(0, 40) : '';
    return assinatura ? { situacao: 'assinatura', plano } : { situacao: 'outra', plano: '' };
  } catch {
    return { situacao: 'duvida', plano: '' };
  }
}

async function verConta(env: NodeJS.ProcessEnv): Promise<ContaClaude> {
  const { codigo, saida } = await rodar(exigirClaude(env), ['auth', 'status'], envLimpo(env), PRAZO_CONTA);
  return { ...lerConta(codigo, saida), pasta: pastaDoClaude(env) };
}

async function diagnosticar(env: NodeJS.ProcessEnv) {
  const { codigo, saida } = await rodar(exigirClaude(env), ['doctor'], envLimpo(env), PRAZO_DOCTOR);
  if (codigo === null) throw new Error('O claude doctor não abriu ou demorou mais de um minuto. Tente de novo.');
  const texto = semCores(saida);
  if (!texto) throw new Error('O claude doctor não respondeu nada. Atualize o Claude Code e tente de novo.');
  return { itens: lerDiagnostico(texto), saida: semSegredo(texto) };
}

export function iaClaude(o: Opcoes) {
  /** A config chega à tela antes da resposta: ela já desenha com a lista nova. */
  async function noServidor<T>(rota: string, corpo: object, prazoMs: number): Promise<T> {
    const r = await o.servidor.pedir<T>(`/api/ia/claude/${rota}`, corpo, prazoMs);
    await o.servidor.lerConfig();
    return r;
  }
  type Modelos = { novos?: string[]; conferida?: boolean; aviso?: string };
  const mudar = (m: MudancaModelos) => noServidor<Modelos>('modelos', m, 10000);

  async function atender(p: PedidoIaClaude): Promise<RespostaIaClaude> {
    switch (p.tipo) {
      case 'modelos':
        await mudar(p.mudanca);
        return { pedido: p.tipo, ok: true };
      case 'atualizar-modelos': {
        const r = await noServidor<Modelos>('modelos/atualizar', {}, 60000); // o servidor desiste em 45 s
        const ok = { novos: r.novos ?? [], conferida: r.conferida === true, aviso: r.aviso ?? '' };
        return { pedido: p.tipo, ok };
      }
      case 'adicionar-modelo': {
        const r = await noServidor<Modelos>('modelos/adicionar', { id: p.id }, 60000);
        return { pedido: p.tipo, ok: { nome: r.novos?.[0] ?? p.id } };
      }
      case 'versao':
        return { pedido: p.tipo, ok: await verVersao(o, p.checar) };
      case 'atualizar':
      case 'entrar':
        await o.comando(p.tipo);
        return { pedido: p.tipo, ok: true };
      case 'conta':
        return { pedido: p.tipo, ok: await verConta(o.env ?? process.env) };
      case 'pasta': {
        const erro = await o.abrirPasta(pastaDoClaude(o.env));
        if (erro) throw new Error(`Não abri a pasta: ${erro}`);
        return { pedido: p.tipo, ok: true };
      }
      case 'diagnostico':
        return { pedido: p.tipo, ok: await diagnosticar(o.env ?? process.env) };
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
      });
    }
  };
}
