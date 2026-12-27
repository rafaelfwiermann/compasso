// Rodar o git para ler, e só para ler, um repositório que pode ter sido preparado contra quem o abre: sem travar o índice,
// sem hook, monitor, diff externo, textconv nem filtro dele, sem buscar nada na rede, com prazo e teto de tamanho. Quem
// chama ainda escolhe os comandos certos (codigo.ts). Sem Electron aqui (test/codigo-armado.test.ts).
import { execFile, spawn } from 'child_process';
import * as path from 'path';
import { ehArquivo, noPath } from './noPath';

/** O git do PATH, por caminho completo: pelo nome, o Windows procuraria antes na pasta do projeto. */
export const acharGit = (env: NodeJS.ProcessEnv) => noPath(env, ['git.exe']).find(ehArquivo);

/** filtros: os que o repositório configura, que ficam sem comando. */
export function ambiente(base: NodeJS.ProcessEnv, filtros: string[] = []): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // GIT_DIR, GIT_EXTERNAL_DIFF e companhia mudariam o que se lê ou o que roda
  for (const [k, v] of Object.entries(base)) if (!/^GIT_/i.test(k)) env[k] = v;
  const config: [string, string][] = [
    ['core.fsmonitor', ''],
    ['core.hooksPath', 'NUL'],
    ['core.quotePath', 'false'],
    ['safe.bareRepository', 'explicit'],
    ...filtros.flatMap((f): [string, string][] => [
      [`filter.${f}.clean`, ''],
      [`filter.${f}.smudge`, ''],
      [`filter.${f}.process`, ''],
      [`filter.${f}.required`, 'false'],
    ]),
  ];
  // por variável, e não por "-c": um "=" no nome do filtro partiria o "-c" no lugar errado (git 2.31 em diante)
  env.GIT_CONFIG_COUNT = String(config.length);
  config.forEach(([chave, valor], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = chave;
    env[`GIT_CONFIG_VALUE_${i}`] = valor;
  });
  return {
    ...env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'none', // clone parcial: nada de ir à rede atrás do que falta
    NoDefaultCurrentDirectoryInExePath: '1',
    LC_ALL: 'C', // as mensagens de erro são reconhecidas pelo texto
  };
}

export interface Saida {
  saida: Buffer;
  codigo: number; // -1: não rodou, ou foi parado
  erro: string;
  /** Passou do teto: veio só o começo. */
  cortada: boolean;
  /** Passou do prazo. */
  demorou: boolean;
}

/** A árvore inteira, pelo PID que se abriu: o git do "cmd" é um atalho que abre o de verdade. */
function matar(pid: number, feito: () => void) {
  const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  execFile(taskkill, ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, feito);
}

export function rodar(
  git: string,
  args: string[],
  { cwd, env, prazo, teto }: { cwd: string; env: NodeJS.ProcessEnv; prazo: number; teto: number },
): Promise<Saida> {
  return new Promise(ok => {
    const partes: Buffer[] = [];
    let tamanho = 0;
    let erro = '';
    let feito = false;
    const filho = spawn(git, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const fim = (codigo: number, extra: Partial<Saida> = {}) => {
      if (feito) return;
      feito = true;
      clearTimeout(relogio);
      const r = () => ok({ saida: Buffer.concat(partes), codigo, erro, cortada: false, demorou: false, ...extra });
      // parado no teto ou no prazo, só volta depois de ele ter saído
      if ((extra.cortada || extra.demorou) && filho.pid) matar(filho.pid, r);
      else r();
    };
    const relogio = setTimeout(() => fim(-1, { demorou: true }), prazo);
    filho.stdout.on('data', (d: Buffer) => {
      if (feito) return;
      partes.push(d.subarray(0, teto - tamanho));
      tamanho += d.length;
      if (tamanho > teto) fim(-1, { cortada: true });
    });
    filho.stderr.on('data', (d: Buffer) => (erro = (erro + d.toString()).slice(0, 2000)));
    filho.on('error', e => {
      erro = e.message;
      fim(-1);
    });
    filho.on('close', codigo => fim(codigo ?? -1));
  });
}
