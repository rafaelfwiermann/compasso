// O que a página do Codex pergunta ao Codex: a conta, de onde vem a versão nova e o "codex doctor". O plano vem pelo servidor
// (nucleo/ia_codex.go), que já conversa com o app-server dele. Conferido no 0.180.0.
import * as os from 'os';
import * as path from 'path';
import type { ContaClaude, ItemDiagnostico } from '../comum/ia-claude';
import { rodar } from './avulsos';
import { semSegredo } from './falhas';
import type { ContaComDono, ProgramaComContas } from './contas';
import { perguntarAoCodex } from './ia-codex-conta';
import type { ProgramaIa } from './ias';
import { envLimpo } from './ptys';

const PRAZO_DOCTOR = 60000;
const PRAZO_CONTA = 15000;
/** Planos de uma pessoa só: há um por e-mail. Nos de empresa, o mesmo e-mail pode estar em várias, e o Codex não diz qual. */
const PLANOS_PESSOAIS = ['free', 'go', 'plus', 'pro'];

/** O "codex login status" responde sem internet. Frase que não se conhece é dúvida, e não "fora da conta". */
export function lerContaCodex(codigo: number | null, texto: string): Omit<ContaClaude, 'pasta'> {
  const situacao =
    codigo === 0 && /ChatGPT/i.test(texto)
      ? 'assinatura'
      : codigo === 0 && /API key/i.test(texto)
        ? 'outra'
        : codigo === 1 && /not logged in/i.test(texto)
          ? 'fora'
          : 'duvida';
  return { situacao, plano: '' };
}

const NIVEL: Record<string, ItemDiagnostico['nivel']> = { ok: 'ok', warning: 'aviso', fail: 'erro' };

/** O "codex doctor --json": o resumo de cada item e o que ele manda fazer, em inglês. null: não é a resposta que se conhece. */
export function lerDoctorCodex(saida: string): { itens: ItemDiagnostico[]; saida: string } | null {
  try {
    const { checks } = JSON.parse(saida) as { checks: Record<string, Record<string, unknown>> };
    const lidos = Object.entries(checks).map(([id, c]) => ({
      nivel: NIVEL[String(c.status)] ?? 'aviso',
      texto: semSegredo(String(c.summary || id)),
      detalhe: typeof c.remediation === 'string' ? semSegredo(c.remediation) : '',
      linha: `${String(c.status)} ${id}: ${String(c.summary)}`,
    }));
    if (!lidos.length) return null;
    return {
      itens: lidos.map(({ nivel, texto, detalhe }) => ({ nivel, texto, detalhe })),
      saida: semSegredo(lidos.map(l => l.linha).join('\n')), // sem os detalhes, que têm caminhos e nomes da pessoa
    };
  } catch {
    return null;
  }
}

async function ler(exe: string, env: NodeJS.ProcessEnv, naConta: Record<string, string> = {}): Promise<ContaComDono> {
  const doPrograma = { ...envLimpo(env), ...naConta };
  const { codigo, saida, erros } = await rodar(exe, ['login', 'status'], doPrograma, PRAZO_CONTA);
  const { situacao } = lerContaCodex(codigo, saida + erros);
  if (situacao !== 'assinatura') return { situacao, plano: '', dono: '' };
  const { email, plano } = await perguntarAoCodex(exe, doPrograma);
  // o plano separa a conta pessoal da do trabalho, que podem ter o mesmo e-mail
  const dono = email && PLANOS_PESSOAIS.includes(plano) ? JSON.stringify([email.toLowerCase(), plano]) : '';
  return { situacao, plano, dono };
}
export const contasDoCodex: ProgramaComContas = { ler, sair: ['logout'] };

export const codex: ProgramaIa = {
  enderecoDaVersao: () => 'https://registry.npmjs.org/@openai/codex/latest',
  async conta(exe, env) {
    const { codigo, saida, erros } = await rodar(exe, ['login', 'status'], envLimpo(env), PRAZO_CONTA);
    return lerContaCodex(codigo, saida + erros);
  },
  rotaDoPlano: '/api/ia/codex/plano',
  pasta: env => env.CODEX_HOME || path.join(env.USERPROFILE ?? os.homedir(), '.codex'),
  async diagnosticar(exe, env, naConta) {
    // com um item em falta ele sai com 1, e a resposta vale do mesmo jeito
    const { codigo, saida } = await rodar(exe, ['doctor', '--json'], { ...envLimpo(env), ...naConta }, PRAZO_DOCTOR);
    if (codigo === null) throw new Error('O codex doctor não abriu ou demorou mais de um minuto. Tente de novo.');
    const lido = lerDoctorCodex(saida);
    if (!lido)
      throw new Error(
        'O codex doctor respondeu de um jeito que o compasso não entende. Atualize o Codex e tente de novo.',
      );
    return lido;
  },
};
