// Checklist do spike (001-03) no app real, com o Claude Code de verdade. Nao envia prompt ao modelo (custo zero).
// As teclas entram por webContents.sendInputEvent: keydown -> xterm.js -> IPC -> node-pty -> Claude Code.
// Saida: out/autoteste/autoteste.json + PNGs. Codigo de saida 0 se tudo passou.
import { app, BrowserWindow, clipboard, ClipboardItem, KeyboardInputEvent } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { Ptys } from './ptys';

interface Teste {
  nome: string;
  resultado: 'passou' | 'falhou' | 'n/a';
  obs: string;
}

export async function rodar({
  win,
  ptys,
  claude,
  pasta,
}: {
  win: BrowserWindow;
  ptys: Ptys;
  claude: string;
  pasta: string;
}) {
  const OUT = process.env.COMPASSO_APP_OUT || path.join(__dirname, '..', '..', 'out', 'autoteste');
  fs.mkdirSync(OUT, { recursive: true });
  const wc = win.webContents;
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  const js = (s: string) => wc.executeJavaScript(s);
  const dump = (): Promise<string> => js('__app.dump(60)');
  const info = (): Promise<{ cols: number; rows: number; saiu: number | null }> => js('__app.info()');
  const shot = async (nome: string) =>
    fs.writeFileSync(path.join(OUT, nome + '.png'), (await wc.capturePage()).toPNG());
  const esperar = async (re: RegExp, ms = 20000) => {
    for (const fim = Date.now() + ms; Date.now() < fim; await sleep(250)) if (re.test(await dump())) return true;
    return false;
  };
  const esperarSem = async (re: RegExp, ms = 5000) => {
    for (const fim = Date.now() + ms; Date.now() < fim; await sleep(250)) if (!re.test(await dump())) return true;
    return false;
  };
  const tk = async (keyCode: string, modifiers: NonNullable<KeyboardInputEvent['modifiers']> = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode.length === 1 && !modifiers.some(m => m === 'control' || m === 'alt'))
      wc.sendInputEvent({ type: 'char', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(150); // cadencia de gente
  };
  const digitar = async (s: string) => {
    for (const ch of s) {
      wc.sendInputEvent({ type: 'char', keyCode: ch });
      await sleep(15);
    }
  };
  const escrever = (d: string) => ptys.escrever('p1', d);
  const limpar = async () => {
    await tk('C', ['control']);
    await sleep(4000);
  }; // espera expirar o "again to exit"

  // diagnostico do colar: tipos que o evento paste do renderer recebeu (null = o Ctrl+V nao virou paste)
  const ctrlV = async (): Promise<string> => {
    await js(
      `window.__colou = null; document.addEventListener('paste', e => { window.__colou = [...e.clipboardData.types] }, { capture: true, once: true }); 0`,
    );
    await tk('V', ['control']);
    await sleep(300);
    return `paste=${JSON.stringify(await js('window.__colou'))} clipboardTexto=${(await clipboard.readText()).length}`;
  };
  const r = { claude, pasta, inicio: new Date().toISOString(), fim: '', resumo: '', testes: [] as Teste[] };
  const salvar = () => fs.writeFileSync(path.join(OUT, 'autoteste.json'), JSON.stringify(r, null, 2));
  const reg = (nome: string, ok: boolean | 'n/a', obs = '') => {
    r.testes.push({ nome, resultado: ok === 'n/a' ? 'n/a' : ok ? 'passou' : 'falhou', obs });
    console.log(ok === 'n/a' ? 'N/A   ' : ok ? 'PASSOU' : 'FALHOU', nome, obs);
  };
  const passo = async (nome: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e) {
      reg(nome, false, 'erro: ' + (e as Error).message);
    }
    salvar();
  };
  const PROMPT = /shift\+tab to cycle|for shortcuts/i;
  // Com a sessao do Windows bloqueada o OpenClipboard e negado a todos os processos: o colar nao e testavel.
  const SEM_CLIPBOARD = 'clipboard do Windows inacessivel (sessao bloqueada?): rodar de novo com a sessao desbloqueada';

  if (wc.isLoading()) await new Promise(res => wc.once('did-finish-load', () => res(null)));
  wc.focus(); // foco so dentro do Chromium; a janela do SO nao e ativada
  await sleep(+(process.env.COMPASSO_APP_ESPERA || 15000));

  await passo('Esc fecha dialogo de abertura (teclado)', async () => {
    await js('__app.focar()');
    if (!/New MCP server/i.test(await dump()))
      return reg('Esc fecha dialogo de abertura (teclado)', 'n/a', 'dialogo ja respondido antes');
    await tk('Escape');
    reg('Esc fecha dialogo de abertura (teclado)', await esperarSem(/New MCP server/, 8000));
  });
  await passo('Enter injetado no PTY chega ao prompt', async () => {
    // pode haver dialogo de confianca na pasta: confirma com Enter injetado
    for (let k = 0; k < 4 && !PROMPT.test(await dump()); k++) {
      escrever('\r');
      await esperar(PROMPT, 6000);
    }
    reg('Enter injetado no PTY chega ao prompt', PROMPT.test(await dump()));
  });
  await shot('01-prompt');

  await passo('Digitar Unicode (acentos, CJK, simbolo)', async () => {
    await js('__app.focar()');
    await digitar('olá ação ñ 日本語 ✓');
    reg('Digitar Unicode (acentos, CJK, simbolo)', await esperar(/olá ação ñ 日本語 ✓/, 4000));
  });
  await passo('Emoji (colado) chega ao Claude e aparece', async () => {
    await js(`__app.colar(' 🙂 fim')`);
    reg(
      'Emoji (colado) chega ao Claude e aparece',
      await esperar(/🙂 fim/, 3000),
      'emoji pelo Win+. (IME) nao e simulavel: conferir a mao',
    );
  });
  await passo('Ctrl+C limpa a linha digitada', async () => {
    await tk('C', ['control']);
    const ok = await esperarSem(/日本語/, 4000);
    await sleep(4000);
    reg('Ctrl+C limpa a linha digitada', ok);
  });
  await passo('Ctrl+C com linha vazia avisa e nao mata', async () => {
    await tk('C', ['control']);
    const aviso = await esperar(/again to exit/i, 3000);
    await esperarSem(/again to exit/i, 6000);
    await sleep(1500);
    const vivo = (await info()).saiu === null;
    reg('Ctrl+C com linha vazia avisa e nao mata', aviso && vivo, `aviso=${aviso} vivo=${vivo}`);
  });
  await passo('Barra abre menu e Esc fecha', async () => {
    const MENU = /^\s*\/[a-z][\w-]+\s{2,}\S/m;
    await digitar('/');
    const abriu = await esperar(MENU, 4000);
    await tk('Escape');
    const fechou = await esperarSem(MENU, 4000);
    await tk('Backspace');
    await sleep(300);
    reg('Barra abre menu e Esc fecha', abriu && fechou, `abriu=${abriu} fechou=${fechou}`);
  });
  await passo('Shift+Tab alterna modo', async () => {
    const modo = async () => ((await dump()).split('\n').find(l => PROMPT.test(l)) || '').trim();
    const m0 = await modo();
    const vistos = [m0];
    for (let k = 0; k < 5; k++) {
      await tk('Tab', ['shift']);
      await sleep(700);
      const m = await modo();
      vistos.push(m);
      if (k > 0 && m === m0) break;
    }
    reg('Shift+Tab alterna modo', vistos[1] !== m0, vistos.join(' -> ').slice(0, 300));
  });
  await passo('Ctrl+R chega ao TUI e nao recarrega a pagina', async () => {
    const antes = await dump();
    await tk('R', ['control']);
    await sleep(800);
    const ok = (await dump()) !== antes;
    await tk('Escape');
    await sleep(500);
    const pagina = await js('typeof __app === "object" && __app.info().saiu === null');
    reg('Ctrl+R chega ao TUI e nao recarrega a pagina', ok && pagina, `paginaViva=${pagina}`);
  });
  await passo('Setas e Backspace', async () => {
    await digitar('abcX');
    await tk('Left');
    await tk('Backspace');
    await digitar('Y');
    const ok = await esperar(/abYX/, 3000);
    await limpar();
    reg('Setas e Backspace', ok);
  });
  await passo('Colar texto longo (Ctrl+V, 400 linhas)', async () => {
    await clipboard.writeText(Array.from({ length: 400 }, (_, i) => `linha ${i} ação ${'x'.repeat(80)}`).join('\n'));
    if (!(await clipboard.readText())) return reg('Colar texto longo (Ctrl+V, 400 linhas)', 'n/a', SEM_CLIPBOARD);
    const diag = await ctrlV();
    const ok = await esperar(/Pasted text|\+\d+ lines/i, 6000);
    await limpar();
    reg('Colar texto longo (Ctrl+V, 400 linhas)', ok, diag);
  });
  await passo('Colar imagem (Ctrl+V vira Alt+V)', async () => {
    const png = new Blob([fs.readFileSync(path.join(OUT, '01-prompt.png'))], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': png })]); // so imagem, sem texto: o renderer manda Alt+V
    if (!(await clipboard.has('image/png'))) return reg('Colar imagem (Ctrl+V vira Alt+V)', 'n/a', SEM_CLIPBOARD);
    const diag = await ctrlV();
    const ok = await esperar(/\[Image/i, 5000);
    await shot('02-imagem');
    await limpar();
    reg('Colar imagem (Ctrl+V vira Alt+V)', ok, diag);
  });
  await passo('Cores (truecolor/paleta)', async () => {
    const k: { rgb: number; paleta: number } = await js('__app.cores()');
    reg('Cores (truecolor/paleta)', k.rgb + k.paleta > 0, JSON.stringify(k));
  });
  await passo('Redimensionar janela reflete no PTY e no TUI', async () => {
    const antes = await info();
    win.setSize(800, 500);
    await sleep(1500);
    const depois = await info();
    const ok = depois.cols < antes.cols && /❯/.test(await dump()) && depois.saiu === null;
    await shot('03-redimensionado');
    win.setSize(1100, 750);
    await sleep(1500);
    reg(
      'Redimensionar janela reflete no PTY e no TUI',
      ok,
      `${antes.cols}x${antes.rows} -> ${depois.cols}x${depois.rows}`,
    );
  });
  await passo('Injetar /exit (pausa 400 ms + Enter) encerra a sessao', async () => {
    escrever('/exit');
    await sleep(400);
    escrever('\r');
    let ok = false;
    for (let k = 0; k < 40 && !ok; k++) {
      await sleep(250);
      ok = (await info()).saiu !== null;
    }
    reg('Injetar /exit (pausa 400 ms + Enter) encerra a sessao', ok);
  });
  await passo('Fechar o app mata o claude.exe (sem orfao)', async () => {
    const pid = ptys.abrir('p2', claude, [], pasta, 80, 24);
    await sleep(5000);
    await ptys.fecharTodos(); // o mesmo caminho do before-quit
    let vivo = true;
    try {
      process.kill(pid, 0);
    } catch {
      vivo = false;
    }
    reg('Fechar o app mata o claude.exe (sem orfao)', !vivo, `pid=${pid}`);
  });

  r.fim = new Date().toISOString();
  const falhas = r.testes.filter(t => t.resultado === 'falhou').length;
  const na = r.testes.filter(t => t.resultado === 'n/a').length;
  r.resumo = `${r.testes.length - falhas - na} passaram, ${falhas} falharam, ${na} n/a`;
  salvar();
  console.log(r.resumo);
  await ptys.fecharTodos(); // sem esperar as sessoes sairem, o processo do Electron nao termina
  // Fecha a janela antes do app.exit, como no uso normal: app.exit com a janela aberta prende o processo quando
  // uma sessao saiu sozinha com a janela em foco (Electron 45 + ConPTY do sistema).
  await new Promise<void>(fim => {
    win.once('closed', () => fim());
    win.close();
  });
  app.exit(falhas ? 1 : 0);
}
