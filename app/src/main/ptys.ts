// Sessoes ConPTY (node-pty). Sem Electron aqui: o ciclo de vida e testado em node puro (test/ptys.test.ts).
import * as pty from 'node-pty';
import { linhaDeComando } from './claude';

export interface Eventos {
  dados(id: string, d: string): void;
  saiu(id: string, codigo: number): void;
  /** Tamanho com que a sessao abriu ou para o qual mudou. */
  tamanho?(id: string, cols: number, rows: number): void;
}

// a COMPASSO_APP_CLAUDE não é papel: é onde a pessoa diz que está o Claude, e o servidor também o procura por ela
const PAPEL = /^(CLAUDE|COMPASSO(?!_APP_CLAUDE$)|AI_AGENT|HARNESS_HOME|ELECTRON_)/i;
/** O que troca a assinatura por cobrança. A mesma expressão de nucleo\cobranca.go. */
export const COBRANCA =
  /^(ANTHROPIC_([A-Z]+_)*(API_KEY|AUTH_TOKEN|BASE_URL)|ANTHROPIC_(CONFIG_DIR|CUSTOM_HEADERS|PROFILE|FEDERATION_RULE_ID|IDENTITY_TOKEN(_FILE)?)|AWS_BEARER_TOKEN_BEDROCK|OPENAI_(API_KEY|BASE_URL|FEDERATION_RULE_ID|IDENTITY_TOKEN_FILE)|CODEX_(API_KEY|ACCESS_TOKEN)|GEMINI_API_KEY|GOOGLE_(API_KEY|GEMINI_BASE_URL|VERTEX_BASE_URL|GENAI_USE_(VERTEXAI|ENTERPRISE))|AGY_(ADC_AUTH|LLM_GATEWAY_(API_KEY|URL)))$/i;

// Os filhos nao herdam o papel de quem abriu o app (senao o claude embutido se acha worker/filho) nem o que cobraria
// por uso. comChaves: só o terminal do dono, que fica com as chaves dele.
export function envLimpo(base: NodeJS.ProcessEnv = process.env, comChaves = false): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(base))
    if (v !== undefined && !PAPEL.test(k) && (comChaves || !COBRANCA.test(k))) e[k] = v;
  e.TERM = 'xterm-256color';
  e.COLORTERM = 'truecolor';
  return e;
}

/** env com mais por cima. O Windows não separa maiúsculas: com Codex_Home e CODEX_HOME juntas, valeria a primeira. */
export function comMais(env: Record<string, string>, mais: Record<string, string> = {}): Record<string, string> {
  const trocadas = new Set(Object.keys(mais).map(k => k.toUpperCase()));
  return { ...Object.fromEntries(Object.entries(env).filter(([k]) => !trocadas.has(k.toUpperCase()))), ...mais };
}

export class Ptys {
  private m = new Map<string, pty.IPty>();
  /** Último tamanho pedido a cada uma; o `cols` do node-pty só muda depois, quando o ConPTY está pronto. */
  private tamanhos = new WeakMap<pty.IPty, string>();
  /** Uma por sessao que ainda nao saiu (viva ou fechando); fim resolve no onExit. */
  private pendentes = new Set<{ id: string; fim: Promise<void> }>();
  /** A pasta em que cada um abriu; fica depois de ele sair, que o texto continua na tela. */
  private pastas = new Map<string, string>();
  readonly pasta = (id: string): string | undefined => this.pastas.get(id);
  constructor(
    private ev: Eventos,
    private loteMs = 8,
  ) {}

  abrir(id: string, cmd: string, args: string[], cwd: string, cols: number, rows: number, env = envLimpo()): number {
    if (this.m.has(id)) throw new Error(`sessao ${id} ja aberta`);
    const c = linhaDeComando(cmd, args, env);
    const p = pty.spawn(c.exe, c.args, { name: 'xterm-256color', cols, rows, cwd, env });
    this.m.set(id, p);
    this.pastas.set(id, cwd);
    this.tamanhos.set(p, `${cols}x${rows}`);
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
    // no mesmo tamanho o ConPTY repintaria a tela inteira, e a repintura entraria na saída do terminal
    if (!p || this.tamanhos.get(p) === `${cols}x${rows}`) return;
    try {
      p.resize(cols, rows);
      this.tamanhos.set(p, `${cols}x${rows}`);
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
