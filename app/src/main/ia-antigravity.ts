// O que a página do Antigravity pergunta ao agy: a conta e de onde vem a versão nova. Ele não diz o plano nem tem diagnóstico.
// Conferido no 1.6.3. O login dele mora no cofre do Windows: trocar a pasta do usuário não o isola num teste.
import * as os from 'os';
import * as path from 'path';
import type { ContaClaude } from '../comum/ia-claude';
import { AGY_ASSINATURA, rodar } from './avulsos';
import type { ProgramaIa } from './ias';
import { envLimpo } from './ptys';

const PRAZO_CONTA = 15000;

/** O "agy login --status" confere na internet: sem ela, é dúvida, e não "fora da conta". O texto traz o e-mail. */
export function lerContaAgy(codigo: number | null, texto: string): Omit<ContaClaude, 'pasta'> {
  const situacao =
    codigo === 0
      ? /API key/i.test(texto)
        ? 'outra'
        : 'assinatura'
      : codigo === 1 && /not (signed|logged) in|to sign in/i.test(texto)
        ? 'fora'
        : 'duvida';
  return { situacao, plano: '' };
}

export const antigravity: ProgramaIa = {
  // O que o instalador oficial usa (antigravity.google/cli/install.ps1). Não é documentado, e o releases.json do site atrasa.
  enderecoDaVersao: (_caminho, env) =>
    'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/' +
    `windows_${/ARM64/i.test(env.PROCESSOR_ARCHITEW6432 ?? env.PROCESSOR_ARCHITECTURE ?? '') ? 'arm64' : 'amd64'}.json`,
  async conta(exe, env) {
    const args = [...AGY_ASSINATURA, 'login', '--status'];
    const { codigo, saida, erros } = await rodar(exe, args, envLimpo(env), PRAZO_CONTA);
    return lerContaAgy(codigo, saida + erros);
  },
  pasta: env => path.join(env.USERPROFILE ?? os.homedir(), '.gemini', 'antigravity-cli'),
};
