// Com que programa abre o terminal comum, o que o dono pede sem IA: quais desta máquina servem e como abrir o escolhido.
// Sem Electron aqui: testado em node puro (test/shells.test.ts).
import * as path from 'path';
import type { TerminalComum } from '../comum/config';
import { ehArquivo, noPath } from './noPath';

type Env = NodeJS.ProcessEnv;

const doWindows = (env: Env, f: string) => path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', f);
const windowsPowerShell = (env: Env) => doWindows(env, 'WindowsPowerShell/v1.0/powershell.exe');

/** O PowerShell mais novo: o pwsh do PATH, senão o do Windows. */
export function acharShell(env: Env): string {
  return noPath(env, ['pwsh.exe'])[0] ?? windowsPowerShell(env);
}

// Só o bash de uma pasta do Git: o bash.exe do PATH pode ser o do WSL, que é outro sistema.
// shortcut: não lê o registro; Git fora das pastas de sempre e sem o git.exe no PATH não aparece.
function acharGitBash(env: Env): string | undefined {
  const raizes = [
    // o git.exe do PATH fica em <Git>\cmd, <Git>\bin ou <Git>\mingw64\bin
    ...noPath(env, ['git.exe']).flatMap(g => [path.join(g, '../..'), path.join(g, '../../..')]),
    ...[env.ProgramFiles, env['ProgramFiles(x86)']].map(p => p && path.join(p, 'Git')),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs/Git'),
  ];
  const raiz = raizes.find(r => r && ehArquivo(path.join(r, 'cmd/git.exe')) && ehArquivo(path.join(r, 'bin/bash.exe')));
  return raiz ? path.join(raiz, 'bin/bash.exe') : undefined;
}

/** O .exe de cada um que está instalado. O "novo" está sempre. */
export function acharShells(env: Env): Partial<Record<TerminalComum, string>> {
  const talvez = (f: string) => (ehArquivo(f) ? f : undefined);
  const todos = {
    novo: acharShell(env),
    windows: talvez(windowsPowerShell(env)),
    gitbash: acharGitBash(env),
    cmd: talvez(doWindows(env, 'cmd.exe')),
  };
  return Object.fromEntries(Object.entries(todos).filter(([, exe]) => exe));
}

const NOMES: Record<TerminalComum, string> = {
  novo: 'PowerShell mais novo',
  windows: 'Windows PowerShell',
  gitbash: 'Git Bash',
  cmd: 'Prompt de comando',
};

/** escolha: a do dono; ausente (servidor antigo): o padrão. aviso: a escolhida não está mais na máquina. */
export function terminalComum(env: Env, escolha: TerminalComum = 'novo') {
  const achado = acharShells(env)[escolha];
  // login interativo, como o atalho do Git Bash; CHERE_INVOKING o deixa na pasta em que abriu
  const bash = !!achado && escolha === 'gitbash';
  return {
    exe: achado ?? acharShell(env),
    args: bash ? ['--login', '-i'] : [],
    env: (bash ? { CHERE_INVOKING: '1' } : {}) as Record<string, string>,
    aviso: achado ? '' : `${NOMES[escolha]} não está neste computador: abri com o PowerShell mais novo.`,
  };
}
