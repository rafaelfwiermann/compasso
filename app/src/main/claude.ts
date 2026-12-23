// Onde está o Claude Code e como abrir o que se achou, para o orquestrador, os ajudantes, os avulsos e a lista de IAs.
// O preparar.ps1 procura na mesma ordem: mudou aqui, mude lá. Testado em node puro (test/claude.test.ts).
import * as fs from 'fs';
import * as path from 'path';

type Env = NodeJS.ProcessEnv;

const DO_NPM = 'node_modules/@anthropic-ai/claude-code/bin/claude.exe'; // relativo à pasta do claude.cmd
const OFICIAL = '.local/bin/claude.exe'; // %USERPROFILE%; o instalador não põe essa pasta no PATH
// %LOCALAPPDATA%. Sem permissão para criar link simbólico, o winget não usa a Links: põe a pasta do pacote no PATH.
const WINGET = [
  'Microsoft/WinGet/Links/claude.exe',
  'Microsoft/WinGet/Packages/Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe/claude.exe',
];

export interface Achado {
  /** '' se nada serve. */
  caminho: string;
  /** Onde se olhou, para a mensagem. */
  procurado: string[];
}

function ehArquivo(f: string): boolean {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
}

// Olha as pastas em vez de usar o where.exe: a saída dele vem na página de código do console e estraga o acento.
function noPath(env: Env): string {
  const chave = Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? '';
  for (const item of (env[chave] ?? '').split(';')) {
    const pasta = item.replace(/"/g, '').trim();
    if (!path.isAbsolute(pasta)) continue; // relativa dependeria da pasta atual, onde pode haver um claude plantado
    const achado = ['exe', 'cmd', 'bat'].map(x => path.join(pasta, `claude.${x}`)).find(ehArquivo);
    if (achado) return achado;
  }
  return '';
}

/** COMPASSO_APP_CLAUDE; o primeiro claude do PATH; o instalador oficial; o winget. */
export function acharClaude(env: Env = process.env): Achado {
  const fixo = env.COMPASSO_APP_CLAUDE;
  if (fixo) {
    // apontada para o nada é erro: cair em outro Claude esconderia o engano de quem a definiu
    if (ehArquivo(fixo)) return { caminho: fixo, procurado: [] };
    return { caminho: '', procurado: [`COMPASSO_APP_CLAUDE=${fixo} (não existe)`] };
  }
  const doPath = noPath(env);
  if (doPath) {
    const exe = path.join(path.dirname(doPath), DO_NPM); // o .exe do npm dispensa o cmd.exe no meio
    return { caminho: /\.(cmd|bat)$/i.test(doPath) && ehArquivo(exe) ? exe : doPath, procurado: [] };
  }
  const fixos = [
    env.USERPROFILE && path.join(env.USERPROFILE, OFICIAL),
    ...WINGET.map(w => env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, w)),
  ].filter((f): f is string => !!f);
  return { caminho: fixos.find(ehArquivo) ?? '', procurado: ['claude no PATH', ...fixos] };
}

/** O que dizer quando acharClaude não achou. */
export function faltaClaude({ procurado }: Achado): string {
  const saida = procurado[0]?.startsWith('COMPASSO_APP_CLAUDE')
    ? 'Corrija ou apague essa variável do Windows e abra o compasso de novo.'
    : 'Instale pelo PowerShell com  irm https://claude.ai/install.ps1 | iex  (também serve  winget install ' +
      'Anthropic.ClaudeCode  ou  npm.cmd install -g @anthropic-ai/claude-code) e tente de novo.';
  return `Não achei o Claude Code.\r\n${saida}\r\nProcurei em: ${procurado.join('; ')}`;
}

export function exigirClaude(env: Env = process.env): string {
  const achado = acharClaude(env);
  if (!achado.caminho) throw new Error(faltaClaude(achado));
  return achado.caminho;
}

/**
 * Um .cmd ou .bat só abre pelo cmd.exe, que lê cada argumento duas vezes (na linha dele e no %* do arquivo): daí o ^
 * em dobro em tudo que ele interpretaria, aspas inclusive. args em texto = linha pronta, que não se cita de novo.
 * Os outros programas passam como vieram.
 */
export function linhaDeComando(exe: string, args: string[], env: Env = process.env) {
  if (!/\.(cmd|bat)$/i.test(exe)) return { exe, args };
  if (args.some(a => /[\r\n]/.test(a))) throw new Error(`${exe}: um .cmd não recebe argumento com quebra de linha`);
  const especiais = /[()\][%!^"`<>&|;, *?]/g;
  const citados = args.map(a => {
    const aspas = `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`; // a citação que o programa lê
    return aspas.replace(especiais, '^$&').replace(especiais, '^$&');
  });
  return {
    exe: path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'),
    args: `/d /v:off /s /c "${[`"${exe}"`, ...citados].join(' ')}"`,
  };
}
