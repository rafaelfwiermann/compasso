// Janela e ciclo de vida: uma aba por sessao do Claude Code. Com --nucleo (quem passa e o "nucleo app") o app hospeda o
// servidor e os agentes; sem ele, um painel so com o Claude Code numa pasta escolhida.
// Instalado e sem --nucleo, e o atalho do dono: so chama o nucleo (atalho.ts).
// Uso: electron . [--pasta <dir>] [--autoteste] | --nucleo <exe> --porta <n> --pasta <dir> [--missao <m>] [--retomar] [--do-zero]
import { execFile } from 'child_process';
import { app, BrowserWindow, dialog, ipcMain, IpcMainEvent, Menu } from 'electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ParaMain, ParaRenderer, validar } from '../comum/ipc';
import { argsNucleo, chamarNucleo } from './atalho';
import { Avulsos, lerIas } from './avulsos';
import { exigirClaude } from './claude';
import { Conversa } from './conversa';
import { aplicarIcone } from './icone';
import { envLimpo, Ptys } from './ptys';
import { aplicar, scriptTrocarCss, Tela, vigiar } from './recarga';
import { Servidor } from './servidor';

const autoteste = process.argv.includes('--autoteste');
let win: BrowserWindow | null = null;
let servidor: Servidor | null = null;
let avulsos: Avulsos | null = null;
let conversa: Conversa | null = null;

const opcao = (nome: string): string | undefined => {
  const i = process.argv.indexOf(nome);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const nucleo = opcao('--nucleo');
const porta = Number(opcao('--porta'));
// Um app por porta: dois assinando os eventos abririam cada ajudante duas vezes.
if (nucleo) {
  app.setPath('userData', path.join(app.getPath('userData'), `porta-${porta}`));
  if (!app.requestSingleInstanceLock()) {
    console.error(`compasso: ja ha um app aberto na porta ${porta}`);
    app.exit(0); // nao e erro: a janela aberta recebe o foco
  }
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore(); // sem a pergunta, o restore tiraria a janela do maximizado
    win?.focus();
  });
}

// Tudo para a pagina passa pela Tela, que guarda o necessario para repor apos a recarga.
const tela = new Tela(
  (canal, ...a) => {
    if (win && !win.isDestroyed()) win.webContents.send(canal, ...a);
  },
  async script => {
    if (win && !win.isDestroyed()) await win.webContents.executeJavaScript(script);
  },
);
const enviar = <C extends keyof ParaRenderer>(canal: C, ...a: ParaRenderer[C]) => tela.enviar(canal, ...a);
let pararRecarga = () => {};
const ALTURA_TITULO = 39; // --barra (tema.css) menos a linha de baixo, que passa por baixo dos botões
// Cores do fundo e dos botões da janela: quem manda é a paleta da tela. Guardadas para a próxima abertura já vir certa.
const arquivoCores = () => path.join(app.getPath('userData'), 'janela-cores.json');
function coresGuardadas(): ParaMain['janela-cores'] {
  try {
    return validar('janela-cores', JSON.parse(fs.readFileSync(arquivoCores(), 'utf8')));
  } catch {
    return ['#131313', '#a3a3a3']; // --moldura e --texto-suave da paleta preta, padrão (tema.css)
  }
}
// Pagina ja atendida pela Tela (sessao viva). Depois de recarga quem ajusta o tamanho e a reposicao: painel oculto pede
// 80x24, e o pty nao pode encolher.
function reatar(id: string, cols: number, rows: number): boolean {
  const reposta = tela.presa(id);
  if (!tela.abrir(id, ptys.vivos().includes(id))) return false;
  if (!reposta) ptys.redimensionar(id, cols, rows);
  return true;
}

// Liga so quando o app roda do codigo-fonte (src ao lado do dist).
function ligarRecarga(janela: BrowserWindow): void {
  const appDir = path.join(__dirname, '..', '..');
  const dirs = ['renderer', 'preload', 'comum'].map(d => path.join(appDir, 'src', d));
  if (!dirs.every(d => fs.existsSync(d))) return;
  const wc = janela.webContents;
  wc.on('did-finish-load', () => tela.repor());
  pararRecarga = vigiar(dirs, arquivos =>
    aplicar(appDir, arquivos, {
      trocarCss: async nomes => {
        if (!janela.isDestroyed()) await wc.executeJavaScript(scriptTrocarCss(nomes));
      },
      recarregar: () =>
        new Promise<void>(ok => {
          if (janela.isDestroyed()) return ok();
          tela.prender();
          wc.once('did-stop-loading', () => ok());
          wc.reload();
        }),
    }),
  );
}
const ptys = new Ptys({
  dados: (id, d) => {
    conversa?.mostrou(id, d);
    enviar('pty-dados', id, d);
  },
  saiu: (id, c) => {
    enviar('pty-saiu', id, c);
    avulsos?.saiu(id);
  },
  tamanho: (id, cols, rows) => tela.tamanho(id, cols, rows),
});

// So aceita mensagens da nossa janela, com argumentos validados; mensagem invalida e descartada com log.
function receber<C extends keyof ParaMain>(canal: C, f: (...a: ParaMain[C]) => void): void {
  ipcMain.on(canal, (e: IpcMainEvent, ...args: unknown[]) => {
    if (!win || e.sender !== win.webContents) return;
    try {
      f(...validar(canal, args));
    } catch (err) {
      console.error(`[ipc] ${(err as Error).message}`);
    }
  });
}

async function escolherPasta(): Promise<string | undefined> {
  if (autoteste) {
    const d = path.join(os.tmpdir(), 'compasso-app-autoteste');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  const i = process.argv.indexOf('--pasta');
  if (i > 0) {
    const p = path.resolve(process.argv[i + 1] ?? '');
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return p;
    dialog.showErrorBox(
      'compasso',
      `--pasta: "${p}" nao e uma pasta. Passe uma pasta existente ou abra sem --pasta para escolher.`,
    );
    return undefined;
  }
  const r = await dialog.showOpenDialog({
    title: 'Pasta do projeto para o Claude Code',
    properties: ['openDirectory'],
  });
  return r.canceled ? undefined : r.filePaths[0];
}

async function iniciar(): Promise<void> {
  Menu.setApplicationMenu(null); // sem menu: Ctrl+R/Ctrl+W/F5 vao ao Claude Code, nao viram atalhos do navegador
  const pasta = await escolherPasta();
  if (!pasta) return app.quit();
  let claude = '';
  const meus = new Avulsos({
    pasta,
    ptys,
    estado: e => enviar('estado', { ...e, versao: app.getVersion() }),
    aba: (id, titulo, missao) => enviar('aba-abrir', id, titulo, missao),
    dados: (id, d) => enviar('pty-dados', id, d),
    saiu: (id, c) => enviar('pty-saiu', id, c),
    tirar: id => tela.tirar(id),
    erro: mensagem => enviar('erro', mensagem),
    bypass: async () => (await servidor?.bypass()) ?? false,
  });
  avulsos = meus;
  receber('avulso-abrir', pedido => void meus.abrir(pedido));
  receber('avulso-fechar', id => meus.fechar(id));
  receber('ias-ler', () => void lerIas().then(ias => enviar('ias', ias)));
  if (nucleo) {
    servidor = new Servidor({
      porta,
      ptys,
      subir: () =>
        new Promise((ok, erro) => {
          // o servidor herda este ambiente: sem o papel de quem abriu o app
          execFile(
            nucleo,
            ['subir', '-porta', String(porta)],
            { env: envLimpo(), timeout: 20000, windowsHide: true },
            (e, _out, stderr) => (e ? erro(new Error(stderr || e.message)) : ok()),
          );
        }),
      aba: (id, titulo, missao) => enviar('aba-abrir', id, titulo, missao),
      erro: mensagem => {
        console.error(`[servidor] ${mensagem}`);
        enviar('erro', mensagem);
      },
      aviso: (id, texto) => enviar('pty-dados', id, `\r\n[${texto}]\r\n`),
      estado: e => {
        conversa?.estado(e);
        meus.estado(e);
      },
      config: c => enviar('config', c),
      confirmarDoZero: async orquestrador => {
        const r = await dialog.showMessageBox(win!, {
          type: 'question',
          title: 'compasso',
          message: `A conversa anterior do ${orquestrador} não foi encontrada.`,
          detail:
            'Começar do zero abre o orquestrador com uma conversa nova, sem a memória da anterior. ' +
            'As tasks e entregas continuam guardadas.',
          buttons: ['Começar do zero', 'Cancelar'],
          defaultId: 1, // Enter sem ler não começa do zero
          cancelId: 1,
          noLink: true,
        });
        return r.response === 0;
      },
    });
    const ponte = new Conversa({ ptys, servidor, enviar });
    conversa = ponte;
    receber('conversa-ver', id => ponte.ver(id));
    receber('conversa-antes', (id, posicao) => void ponte.antigos(id, posicao));
    receber('conversa-fechar', () => ponte.fechar());
    receber('conversa-enviar', (n, id, partes) => void ponte.enviar(n, id, partes));
    receber('conversa-interromper', id => void ponte.interromper(id));
    receber('missao-renomear', (missao, nome) => void ponte.renomear(missao, nome));
    receber('pty-abrir', (id, cols, rows) => {
      if (!reatar(id, cols, rows)) void servidor!.abrirPty(id, cols, rows);
    });
    receber('missao-abrir', missao => void servidor!.abrirMissao(missao));
    receber('missao-criar', (nome, objetivo) => void servidor!.criarMissao(nome, objetivo));
    receber('agente-reabrir', id => void servidor!.reabrir(id));
    receber('agente-fechar', id => void servidor!.fechar(id));
    receber('agente-abrir-agora', id => void servidor!.abrirAgora(id));
    receber('config-ler', () => void servidor!.lerConfig());
    receber('config-mudar', mudancas => void servidor!.mudarConfig(mudancas));
  } else {
    try {
      claude = exigirClaude();
    } catch (e) {
      dialog.showErrorBox('compasso', (e as Error).message);
      return app.quit();
    }
    receber('config-ler', () => enviar('config', null)); // sem núcleo não há onde guardar
    receber('pty-abrir', (id, cols, rows) => {
      if (reatar(id, cols, rows) || Avulsos.dono(id)) return;
      try {
        ptys.abrir(id, claude, [], pasta, cols, rows);
      } catch (e) {
        enviar('pty-dados', id, `\r\n[falha ao abrir ${claude}: ${(e as Error).message}]\r\n`);
        enviar('pty-saiu', id, -1);
      }
    });
  }
  receber('pty-escrever', (id, d) => {
    conversa?.digitou(id, d);
    ptys.escrever(id, d);
  });
  receber('pty-redimensionar', (id, cols, rows) => ptys.redimensionar(id, cols, rows));
  receber('janela-cores', (fundo, simbolos) => {
    win!.setBackgroundColor(fundo);
    win!.setTitleBarOverlay({ color: fundo, symbolColor: simbolos, height: ALTURA_TITULO });
    fs.writeFileSync(arquivoCores(), JSON.stringify([fundo, simbolos]));
  });
  const [fundo, simbolos] = coresGuardadas();

  win = new BrowserWindow({
    width: 1400,
    height: 850,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: fundo,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: fundo, symbolColor: simbolos, height: ALTURA_TITULO },
    title: `compasso — ${pasta}`,
    show: !autoteste,
    skipTaskbar: autoteste,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  aplicarIcone(win);
  win.on('page-title-updated', e => e.preventDefault());
  win.webContents.on('will-navigate', e => e.preventDefault()); // a pagina e local e fixa
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('console-message', e => {
    if (e.level === 'error' || e.level === 'warning')
      console.error(`[renderer] ${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
  // sem await aqui: o autoteste espera o did-finish-load, que ja teria passado
  const carregou = win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  if (!autoteste) ligarRecarga(win);
  if (servidor) {
    try {
      await carregou;
      await servidor.conectar();
    } catch (e) {
      dialog.showErrorBox('compasso', (e as Error).message);
      return app.quit();
    }
    try {
      const [retomar, doZero] = ['--retomar', '--do-zero'].map(f => process.argv.includes(f));
      if (await servidor.orquestrador(pasta, opcao('--missao') ?? '', retomar, doZero)) return;
    } catch (e) {
      dialog.showErrorBox('compasso', (e as Error).message);
    }
    // o orquestrador não abriu: a janela só fecha se o servidor não der nem a árvore
    if (!(await servidor.mostrarProjeto())) app.quit();
    return;
  }
  void carregou.then(() => {
    enviar('aba-abrir', 'p1', 'claude', 0);
    meus.estado({ projeto: path.basename(pasta), caminho: pasta, missoes: [] });
  });
  if (autoteste) {
    win.setPosition(-4000, 0); // fora da tela e sem roubar o foco de quem usa a maquina
    win.showInactive();
    const { rodar } = await import('./autoteste');
    await rodar({ win, ptys, claude, pasta });
  }
}

if (app.isPackaged && !nucleo)
  void chamarNucleo(path.join(process.resourcesPath, 'nucleo', 'nucleo.exe'), argsNucleo(process.argv)).then(
    () => app.exit(0),
    (e: Error) => {
      dialog.showErrorBox('compasso', e.message);
      app.exit(1);
    },
  );
else
  app.whenReady().then(iniciar, (e: Error) => {
    console.error(e);
    app.exit(1);
  });
// Sair so depois que as sessoes sairem: com sessao node-pty viva ou recem-morta o processo do Electron nao termina.
let sessoesFechadas = false;
app.on('before-quit', e => {
  if (sessoesFechadas) return;
  e.preventDefault();
  pararRecarga();
  conversa?.fechar();
  avulsos?.encerrar();
  // primeiro o servidor (marca os agentes e copia as transcricoes), depois os terminais
  void Promise.resolve(servidor?.encerrar())
    .then(() => ptys.fecharTodos())
    .finally(() => {
      sessoesFechadas = true;
      app.quit();
    });
});
app.on('window-all-closed', () => app.quit());
