// Sessoes ConPTY (node-pty). Sem Electron aqui: o ciclo de vida e testado em node puro (test/ptys.test.ts).
import * as pty from 'node-pty';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

export interface Eventos {
  dados(id: string, d: string): void;
  saiu(id: string, codigo: number): void;
  /** Tamanho com que a sessao abriu ou para o qual mudou. */
  tamanho?(id: string, cols: number, rows: number): void;
}

// Os filhos nao herdam o papel de quem abriu o app (senao o claude embutido se acha worker/filho).
export function envLimpo(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(base))
    if (v !== undefined && !/^(CLAUDE|COMPASSO|AI_AGENT|HARNESS_HOME|ELECTRON_)/i.test(k)) e[k] = v;
  e.TERM = 'xterm-256color';
  e.COLORTERM = 'truecolor';
  return e;
}

// claude.exe nativo direto, sem claude.cmd/cmd.exe no meio do Ctrl+C. COMPASSO_APP_CLAUDE troca o executavel.
export function acharClaude(env: NodeJS.ProcessEnv = process.env): string {
  if (env.COMPASSO_APP_CLAUDE) return env.COMPASSO_APP_CLAUDE;
  const cmd = execFileSync('where.exe', ['claude.cmd'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
  const exe = path.join(path.dirname(cmd), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  if (!fs.existsSync(exe)) throw new Error(`claude.exe nao encontrado em ${exe}`);
  return exe;
}

export class Ptys {
  private m = new Map<string, pty.IPty>();
  /** Uma por sessao que ainda nao saiu (viva ou fechando); fim resolve no onExit. */
  private pendentes = new Set<{ id: string; fim: Promise<void> }>();
  constructor(
    private ev: Eventos,
    private loteMs = 8,
  ) {}

  abrir(id: string, cmd: string, args: string[], cwd: string, cols: number, rows: number, env = envLimpo()): number {
    if (this.m.has(id)) throw new Error(`sessao ${id} ja aberta`);
    const p = pty.spawn(cmd, args, { name: 'xterm-256color', cols, rows, cwd, env });
    this.m.set(id, p);
    this.ev.tamanho?.(id, cols, rows);
    let terminou = () => {};
    const fim = new Promise<void>(r => (terminou = r));
    const sessao = { id, fim };
    this.pendentes.add(sessao);
    // saida em lotes de ~8 ms: menos mensagens IPC quando o TUI redesenha muito
    let buf = '';
    let t: NodeJS.Timeout | null = null;
    const despejar = () => {
      if (t) clearTimeout(t);
      t = null;
      if (buf) {
        const d = buf;
        buf = '';
        this.ev.dados(id, d);
      }
    };
    const ouvindo = p.onData(d => {
      buf += d;
      if (!t) t = setTimeout(despejar, this.loteMs);
    });
    p.onExit(({ exitCode }) => {
      despejar();
      ouvindo.dispose(); // nada desta sessao chega depois do "saiu": o id pode ser reaberto
      // a liberacao do ConPTY na saida natural vem do patch em patches/node-pty+1.1.0.patch
      if (this.m.get(id) === p) this.m.delete(id);
      this.pendentes.delete(sessao);
      terminou();
      this.ev.saiu(id, exitCode ?? -1); // reserva: com o trecho 4 do patch o codigo sempre chega
    });
    return p.pid;
  }
  escrever(id: string, d: string): void {
    this.m.get(id)?.write(d);
  }
  redimensionar(id: string, cols: number, rows: number): void {
    if (cols < 2 || rows < 1) return; // painel oculto mede 0x0: nunca encolher o PTY
    const p = this.m.get(id);
    if (!p) return;
    try {
      p.resize(cols, rows);
      this.ev.tamanho?.(id, cols, rows);
    } catch {
      /* sessao saindo */
    }
  }
  // tira do mapa antes do kill: o onExit que vem depois nao repete o kill
  fechar(id: string): void {
    const p = this.m.get(id);
    if (!p) return;
    this.m.delete(id);
    p.kill();
  }
  /**
   * Fecha todas as sessoes e resolve quando todas sairam. Quem encerra o processo (app.exit) precisa esperar:
   * com sessao node-pty viva ou recem-morta o Electron nao termina.
   */
  async fecharTodos(): Promise<void> {
    for (const id of [...this.m.keys()]) this.fechar(id);
    await Promise.all([...this.pendentes].map(s => s.fim));
  }
  /** Resolve quando a sessao do id (viva ou fechando) sair; undefined se nao ha nenhuma. */
  saida(id: string): Promise<void> | undefined {
    for (const s of this.pendentes) if (s.id === id) return s.fim;
    return undefined;
  }
  vivos(): string[] {
    return [...this.m.keys()];
  }
}
