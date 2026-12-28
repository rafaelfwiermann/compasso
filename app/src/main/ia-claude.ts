// O que a página do Claude pergunta ao Claude Code: a conta, de onde vem a versão nova e o "claude doctor".
import type { ContaClaude } from '../comum/ia-claude';
import { pastaDoClaude, rodar, settingsDaPessoa } from './avulsos';
import { lerDiagnostico, semCores } from './diagnostico';
import { semSegredo } from './falhas';
import type { ContaComDono, ProgramaComContas } from './contas';
import type { ProgramaIa } from './ias';
import { envLimpo } from './ptys';

const PRAZO_DOCTOR = 60000;
const PRAZO_CONTA = 15000;

/** De onde o "claude update" tira a versão nova: o npm, para quem instalou por ele, ou o site da Anthropic. */
export function enderecoDaVersao(caminho: string, canal: 'latest' | 'stable'): string {
  return /[\\/]node_modules[\\/]/i.test(caminho)
    ? `https://registry.npmjs.org/@anthropic-ai/claude-code/${canal}`
    : `https://downloads.claude.ai/claude-code-releases/${canal}`;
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

/**
 * De quem é o login: a organização e o e-mail. A mesma pessoa pode ter duas contas, uma em cada organização: sem uma das duas
 * informações não se sabe, e a tela não acusa repetição.
 */
export function donoDoLogin(saida: string): string {
  try {
    const c = JSON.parse(saida) as Record<string, unknown>;
    const de = [c.orgId ?? c.orgName, c.email].map(v => (typeof v === 'string' ? v.toLowerCase() : ''));
    return c.loggedIn === true && de.every(Boolean) ? JSON.stringify(de) : '';
  } catch {
    return '';
  }
}

async function ler(exe: string, env: NodeJS.ProcessEnv, naConta: Record<string, string> = {}): Promise<ContaComDono> {
  const { codigo, saida } = await rodar(exe, ['auth', 'status'], { ...envLimpo(env), ...naConta }, PRAZO_CONTA);
  return { ...lerConta(codigo, saida), dono: donoDoLogin(saida) };
}
export const contasDoClaude: ProgramaComContas = { ler, sair: ['auth', 'logout'] };

export const claude: ProgramaIa = {
  enderecoDaVersao: (caminho, env) =>
    enderecoDaVersao(caminho, settingsDaPessoa(env).autoUpdatesChannel === 'stable' ? 'stable' : 'latest'),
  async conta(exe, env) {
    const { situacao, plano } = await ler(exe, env);
    return { situacao, plano };
  },
  pasta: pastaDoClaude,
  async diagnosticar(exe, env, naConta) {
    const { codigo, saida } = await rodar(exe, ['doctor'], { ...envLimpo(env), ...naConta }, PRAZO_DOCTOR);
    if (codigo === null) throw new Error('O claude doctor não abriu ou demorou mais de um minuto. Tente de novo.');
    const texto = semCores(saida);
    if (!texto) throw new Error('O claude doctor não respondeu nada. Atualize o Claude Code e tente de novo.');
    return { itens: lerDiagnostico(texto), saida: semSegredo(texto) };
  },
};
