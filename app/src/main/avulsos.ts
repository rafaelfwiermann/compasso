// Painéis avulsos (Claude, Codex, Antigravity ou terminal), sem orquestrador, e quais dessas IAs a máquina tem. São só do
// app: o servidor não os conhece. Sem Electron aqui: testado em node puro (test/avulsos.test.ts).
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AvulsoTela, EstadoTela, IaTela, PedidoAvulso, TipoAvulso } from '../comum/ipc';
import { acharClaude, faltaClaude, linhaDeComando } from './claude';
import { envLimpo, Ptys } from './ptys';

type Env = NodeJS.ProcessEnv;
type Ia = IaTela['chave'];

const PRAZO = 15000; // o "agy --version" leva uns 3 s
const NOMES: Record<TipoAvulso, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  terminal: 'Terminal',
};
// npm: o .exe nativo, relativo à pasta do .cmd (o pty não passa por cmd.exe). fora: instalação fora do PATH.
// O claude não usa nenhum dos dois: a regra dele é a do claude.ts.
const CLIS: Record<Ia, { cmd: string; nome: string; npm?: string; fora?: string }> = {
  claude: { cmd: 'claude', nome: 'Claude Code' },
  codex: {
    cmd: 'codex',
    nome: 'Codex',
    // shortcut: só x64; em Windows ARM, o pacote é codex-win32-arm64
    npm: 'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe',
  },
  antigravity: { cmd: 'agy', nome: 'Antigravity', fora: 'agy/bin/agy.exe' }, // %LOCALAPPDATA%
};

/** Roda sem janela e espera. codigo null: não abriu, ou passou do prazo. */
export function rodar(
  exe: string,
  args: string[],
  env: Env,
  prazoMs: number,
): Promise<{ codigo: number | null; saida: string }> {
  return new Promise(ok => {
    const fim = (codigo: number | null, saida = '') => {
      clearTimeout(t);
      ok({ codigo, saida });
    };
    const t = setTimeout(() => fim(null), prazoMs + 1000); // só se um neto segurar o stdout: antes, o execFile mata
    try {
      const c = linhaDeComando(exe, args, env);
      const linhaPronta = typeof c.args === 'string';
      const opcoes = {
        env,
        timeout: prazoMs,
        windowsHide: true,
        windowsVerbatimArguments: linhaPronta,
        cwd: os.tmpdir(),
      };
      // shortcut: no prazo morre só o cmd.exe de um .cmd preso; o filho dele sai com o job do "nucleo app"
      execFile(c.exe, ([] as string[]).concat(c.args), opcoes, (e, saida) =>
        fim(!e ? 0 : typeof e.code === 'number' && !e.killed ? e.code : null, saida),
      );
    } catch {
      fim(null);
    }
  });
}

/** A versão que o programa diz ter; '' se ele não responde. */
export async function lerVersao(exe: string, env: Env = process.env, prazoMs = PRAZO): Promise<string> {
  const { codigo, saida } = await rodar(exe, ['--version'], envLimpo(env), prazoMs);
  return (codigo === 0 && /\d+(\.\d+)+[\w.-]*/.exec(saida)?.[0]) || '';
}

// "$PATH:" = só o PATH; sem isso o where.exe procura antes na pasta atual.
async function noPath(nome: string, env: Env, prazoMs: number): Promise<string[]> {
  const where = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe');
  const { codigo, saida } = await rodar(where, [`$PATH:${nome}`], env, prazoMs);
  return (codigo === 0 ? saida : '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
}

/** O .exe da IA; '' se não está instalada. */
export async function acharIa(chave: Ia, env: Env = process.env, prazoMs = PRAZO): Promise<string> {
  if (chave === 'claude') return acharClaude(env).caminho;
  const { cmd, npm, fora } = CLIS[chave];
  const achados = await noPath(cmd, env, prazoMs);
  const doNpm = achados.find(f => /\.cmd$/i.test(f));
  return (
    [
      npm && doNpm && path.join(path.dirname(doNpm), npm),
      achados.find(f => /\.exe$/i.test(f)),
      fora && env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, fora),
    ].find((f): f is string => !!f && fs.existsSync(f)) ?? ''
  );
}

export function lerIas(env: Env = process.env, prazoMs = PRAZO): Promise<IaTela[]> {
  return Promise.all(
    (Object.keys(CLIS) as Ia[]).map(async chave => {
      const caminho = await acharIa(chave, env, prazoMs);
      const versao = caminho ? await lerVersao(caminho, env, prazoMs) : '';
      return {
        chave,
        nome: CLIS[chave].nome,
        instalada: !!caminho,
        versao,
        caminho,
      };
    }),
  );
}

// O PowerShell mais novo: o pwsh do PATH, senão o do Windows.
async function acharShell(env: Env): Promise<string> {
  const [pwsh] = await noPath('pwsh.exe', env, PRAZO);
  return pwsh ?? path.join(env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
}

/** Os argumentos de cada CLI (conferidos no --help dela). aviso: o que foi pedido e ela não aceita. */
export function argumentos(p: PedidoAvulso, bypass: boolean): { args: string[]; aviso: string } {
  const par = (nome: string, valor: string) => (valor ? [nome, valor] : []);
  const args = {
    claude: () => [
      ...(bypass ? ['--dangerously-skip-permissions'] : []),
      ...par('--model', p.modelo),
      ...par('--effort', p.effort),
    ],
    // --no-daemon e --no-server: sem eles fica um servidor compartilhado rodando depois que o app fecha
    codex: () => [
      '--no-daemon',
      ...par('-m', p.modelo),
      ...par('-c', p.effort && `model_reasoning_effort=${p.effort}`),
    ],
    antigravity: () => ['--no-server', ...par('--model', p.modelo), ...par('--effort', p.effort)],
    terminal: () => [],
  }[p.tipo]();
  const ignorado = p.tipo === 'terminal' && (p.modelo || p.effort);
  return {
    args,
    aviso: ignorado ? 'O terminal não aceita modelo nem effort: abri sem eles.' : '',
  };
}

interface Opcoes {
  pasta: string;
  ptys: Pick<Ptys, 'abrir' | 'fechar'>;
  estado(e: EstadoTela): void;
  aba(id: string, titulo: string, missao: number): void;
  /** Escreve no painel. */
  dados(id: string, d: string): void;
  saiu(id: string, codigo: number): void;
  /** A tela esquece o painel: não o repõe depois de recarregar. */
  tirar(id: string): void;
  erro(mensagem: string): void;
  /** O modo de permissão do orquestrador. */
  bypass(): Promise<boolean>;
  env?: Env;
}

/** Os avulsos abertos, somados ao estado que vem do servidor. */
export class Avulsos {
  private lista: AvulsoTela[] = [];
  private n = 0;
  private fim = false;
  private base: EstadoTela;
  constructor(private o: Opcoes) {
    this.base = {
      projeto: path.basename(o.pasta),
      caminho: o.pasta,
      missoes: [],
    };
  }

  /** O estado do servidor passa por aqui e sai com os avulsos. */
  estado(e: EstadoTela): void {
    this.base = e;
    this.o.estado({ ...e, avulsos: this.lista.map(a => ({ ...a })) });
  }

  /** O id é de avulso: o 'pty-abrir' dele nunca abre outro processo. */
  static dono(id: string): boolean {
    return /^v\d+$/.test(id);
  }

  async abrir(p: PedidoAvulso): Promise<void> {
    const env = this.o.env ?? process.env;
    const exe = p.tipo === 'terminal' ? await acharShell(env) : await acharIa(p.tipo, env);
    const bypass = p.tipo === 'claude' && (await this.o.bypass());
    if (this.fim) return; // o app fechando: um processo aberto agora sobraria
    if (!exe) {
      const falta = `${NOMES[p.tipo]} não está instalado nesta máquina.`;
      return this.o.erro(p.tipo === 'claude' ? faltaClaude(acharClaude(env)) : falta);
    }
    const { args, aviso } = argumentos(p, bypass);
    if (aviso) this.o.erro(aviso);
    const id = `v${++this.n}`;
    const titulo = `${NOMES[p.tipo]} ${this.n}`;
    const a: AvulsoTela = {
      id,
      tipo: p.tipo,
      titulo,
      missao: p.missao,
      vivo: true,
    };
    this.lista.push(a);
    this.estado(this.base); // antes da aba: a tela já a encontra no estado
    this.o.aba(id, titulo, Number(p.missao.slice(1)));
    // sem esperar o 'pty-abrir' da tela: ele só ajusta o tamanho
    try {
      this.o.ptys.abrir(id, exe, args, this.o.pasta, 80, 24, envLimpo(env));
    } catch (e) {
      this.o.dados(id, `\r\n[falha ao abrir ${exe}: ${(e as Error).message}]\r\n`);
      this.o.saiu(id, -1);
      this.saiu(id);
    }
  }

  fechar(id: string): void {
    const i = this.lista.findIndex(a => a.id === id);
    if (i < 0) return;
    this.lista.splice(i, 1);
    this.o.tirar(id);
    this.o.ptys.fechar(id);
    this.estado(this.base);
  }

  /** O processo do id saiu sozinho; ids que não são de avulso não fazem nada. */
  saiu(id: string): void {
    const a = this.lista.find(x => x.id === id);
    if (!a?.vivo) return;
    a.vivo = false;
    this.estado(this.base);
  }

  /** O app vai fechar: quem estava abrindo desiste. */
  encerrar(): void {
    this.fim = true;
  }
}
