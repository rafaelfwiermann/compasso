// De quem é o login do Codex e o plano dele: "codex app-server", método account/read (JSON-RPC, uma mensagem por linha), a mesma
// conversa de nucleo/limites_codex.go. O "codex login status" não diz nenhum dos dois. Precisa de internet. Conferido no 0.180.0.
import { spawn } from 'child_process';
import * as os from 'os';
import * as readline from 'readline';
import { linhaDeComando } from './claude';

const PRAZO = 15000;
// sem hooks, plugins nem apps: os argsUsoCodex do servidor
const ARGS = ['app-server', '--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps'];
const FALAS = [
  { id: 0, method: 'initialize', params: { clientInfo: { name: 'compasso', title: 'compasso', version: '1' } } },
  { id: 1, method: 'account/read', params: {} },
];

/** Vazios: não respondeu, ou não é a assinatura. O e-mail só serve para comparar: quem chama não o repassa. */
export function perguntarAoCodex(
  exe: string,
  env: NodeJS.ProcessEnv,
  prazoMs = PRAZO,
): Promise<{ email: string; plano: string }> {
  return new Promise(ok => {
    const c = linhaDeComando(exe, ARGS, env);
    const p = spawn(c.exe, ([] as string[]).concat(c.args), {
      ...{ env, cwd: os.tmpdir(), windowsHide: true, windowsVerbatimArguments: typeof c.args === 'string' },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const fim = (email: unknown = '', plano: unknown = '') => {
      clearTimeout(prazo);
      p.kill();
      const texto = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');
      ok({ email: texto(email), plano: texto(plano).slice(0, 40) });
    };
    const prazo = setTimeout(fim, prazoMs);
    const dizer = (fala: object) => p.stdin.write(`${JSON.stringify(fala)}\n`);
    p.on('error', () => fim());
    p.on('close', () => fim());
    p.stdin.on('error', () => {}); // saiu no meio: o close responde
    readline.createInterface({ input: p.stdout }).on('line', linha => {
      let m: { id?: unknown; method?: unknown; result?: { account?: Record<string, unknown> | null } };
      try {
        m = JSON.parse(linha);
      } catch {
        return;
      }
      if (m.method) return; // aviso ou pedido dele: não é resposta
      if (m.id === 0) {
        dizer({ method: 'initialized' });
        dizer(FALAS[1]);
      } else if (m.id === 1) {
        const conta = m.result?.account;
        if (conta?.type === 'chatgpt') fim(conta.email, conta.planType);
        else fim();
      }
    });
    dizer(FALAS[0]);
  });
}
