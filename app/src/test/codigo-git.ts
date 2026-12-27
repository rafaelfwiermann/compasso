// O git de verdade dos testes da aba Código: repositórios temporários e a página ligada a um deles.
import { after } from 'node:test';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { PedidoCodigo, RespostaCodigo } from '../comum/codigo';
import { ligarCodigo, type OpcoesCodigo } from '../main/codigo';

export const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'compasso-codigo-'));
after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
// sem a configuração do computador de quem roda o teste
export const env: NodeJS.ProcessEnv = { ...process.env, HOME: temp, USERPROFILE: temp, XDG_CONFIG_HOME: temp };
for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];

export const git = (pasta: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'core.autocrlf=false',
      '-c',
      'protocol.file.allow=always',
      ...args,
    ],
    { cwd: pasta, env, stdio: ['ignore', 'pipe', 'ignore'] },
  ).toString();
export function escrever(pasta: string, nome: string, texto: string | Buffer) {
  fs.mkdirSync(path.dirname(path.join(pasta, nome)), { recursive: true });
  fs.writeFileSync(path.join(pasta, nome), texto);
}
/** Um repositório com os arquivos já gravados. */
export function repo(nome: string, arquivos: Record<string, string> = {}): string {
  const p = path.join(temp, nome);
  fs.mkdirSync(p);
  git(p, 'init', '-q', '-b', 'main');
  for (const [a, t] of Object.entries(arquivos)) escrever(p, a, t);
  if (Object.keys(arquivos).length) {
    git(p, 'add', '-A');
    git(p, 'commit', '-qm', 'um');
  }
  return p;
}

export function ligado(projeto: string, extra: Partial<OpcoesCodigo> = {}) {
  let ouvir: (n: number, p: PedidoCodigo) => void = () => {};
  const esperando = new Map<number, (r: RespostaCodigo) => void>();
  ligarCodigo({
    projeto,
    env,
    ajudantes: () => [],
    ...extra,
    receber: (_c, f) => void (ouvir = f as typeof ouvir),
    enviar: (_c, ...a) => esperando.get(a[0] as number)!(a[1] as unknown as RespostaCodigo),
  });
  let n = 0;
  const pedir = <T extends RespostaCodigo['tipo'] = 'lista'>(p: Partial<PedidoCodigo> = {}) =>
    new Promise<Extract<RespostaCodigo, { tipo: T }>>(ok => {
      esperando.set(++n, ok as (r: RespostaCodigo) => void);
      ouvir(n, { missao: 'M1', pasta: 0, ...p });
    });
  return pedir;
}
export const resumo = (r: Extract<RespostaCodigo, { tipo: 'lista' }>) =>
  Object.fromEntries(r.arquivos.map(a => [a.nome, `${a.tipo} +${a.entrou ?? '?'} -${a.saiu ?? '?'}`]));
