// Janela e ciclo de vida: uma aba por sessao do Claude Code. Com --nucleo (quem passa e o "nucleo app") o app hospeda o
// servidor e os agentes; sem ele, um painel so com o Claude Code numa pasta escolhida.
// Instalado e sem --nucleo, e o atalho do dono: so chama o nucleo (atalho.ts).
// Com --nucleo, se falta o Claude Code, a conta ou a pasta, a mesma janela mostra antes a tela "Vamos começar" (primeira.ts).
// Uso: electron . [--pasta <dir>] [--autoteste]
//      | --nucleo <exe> --porta <n> [--chave <arquivo>] [--pasta <dir> | --sumida <dir>] [--missao <m>] [--retomar] [--do-zero]
import { execFile } from 'child_process';
import { app, BrowserWindow, clipboard, dialog, ipcMain, IpcMainEvent, Menu, net, shell } from 'electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Config, IaTela, ParaMain, ParaRenderer, validar } from '../comum/ipc';
import { arquivador } from './arquivar';
import { argsNucleo, chamarNucleo } from './atalho';
import { Avulsos, lerIas, soAssinatura, soPadrao } from './avulsos';
import { exigirClaude } from './claude';
import { cobranca } from './cobranca';
import { Conversa } from './conversa';
import { copiador } from './copia';
import { Escrevendo } from './escrevendo';
import { Falhas } from './falhas';
import { arrumarIas, iaClaude } from './ia-claude';
import { aplicarIcone } from './icone';
import { imagens } from './imagens';
import { memoria } from './memoria';
import { Primeira } from './primeira';
import { envLimpo, Ptys } from './ptys';
import { aplicar, ehF5, f5Ligado, scriptTrocarCss, Tela, vigiar } from './recarga';
import { Recomeco } from './recomeco';
import { Saida } from './saida';
import { Servidor } from './servidor';
import { tabela } from './tabela';
import { limites } from './uso';
import { workflows } from './workflows';

const autoteste = process.argv.includes('--autoteste');
let win: BrowserWindow | null = null;
let servidor: Servidor | null = null;
let avulsos: Avulsos | null = null;
let conversa: Conversa | null = null;
let escrevendo: Escrevendo | null = null;
let recomeco: Recomeco | null = null;
let primeira: Primeira | null = null;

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
let f5Reorganiza = true; // o padrão, até o servidor dizer (configuração f5_reorganiza)

// Uma recarga por vez: quem pede no meio dela espera a mesma.
let recarregando: Promise<void> | undefined;
function recarregar(): Promise<void> {
  return (recarregando ??= new Promise<void>(ok => {
    if (!win || win.isDestroyed()) return ok();
    tela.prender();
    win.webContents.once('did-stop-loading', () => ok());
    win.webContents.reload();
  }).finally(() => (recarregando = undefined)));
}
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
  pararRecarga = vigiar(dirs, arquivos =>
    aplicar(appDir, arquivos, {
      trocarCss: async nomes => {
        if (!janela.isDestroyed()) await wc.executeJavaScript(scriptTrocarCss(nomes));
      },
      recarregar,
    }),
  );
}
function caiu(id: string, c: number): void {
  enviar('pty-saiu', id, c);
  avulsos?.saiu(id, c);
  servidor?.saiu(id, c);
  void primeira?.saiu(id);
}
const ptys = new Ptys({
  dados: (id, d) => {
    conversa?.mostrou(id, d);
    enviar('pty-dados', id, d);
  },
  saiu: (id, c) => {
    if (!recomeco?.saiu(id, c)) caiu(id, c);
    saida.atualizar();
  },
  // chamado também quando o terminal abre
  tamanho: (id, cols, rows) => {
    tela.tamanho(id, cols, rows);
    saida.atualizar();
  },
});

// Fechar o app encerra todos os terminais: antes, o dono confirma (saida.ts).
const saida = new Saida({
  vivos: () => ptys.vivos(),
  naTela: (aviso, mudou) => {
    if (aviso && !mudou) {
      if (win?.isMinimized()) win.restore(); // pedido pela barra de tarefas: o aviso ficaria escondido
      win?.focus();
    }
    enviar('saida', aviso);
  },
  doWindows: async ({ titulo, texto, acao = 'Fechar' }) => {
    const botoes = { buttons: [acao, 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true };
    const r = await dialog.showMessageBox(win!, {
      type: 'question',
      title: 'compasso',
      message: titulo,
      detail: texto,
      ...botoes,
    });
    return r.response === 0;
  },
  sair: () => win!.destroy(), // o close() esperaria a tela, que pode ser quem não responde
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

function abrirJanela(): BrowserWindow {
  const [fundo, simbolos] = coresGuardadas();
  const janela = new BrowserWindow({
    width: 1400,
    height: 850,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: fundo,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: fundo, symbolColor: simbolos, height: ALTURA_TITULO },
    title: 'compasso',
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
  aplicarIcone(janela);
  janela.on('close', e => {
    if (!saida.pedir()) e.preventDefault();
  });
  janela.on('session-end', () => saida.liberar()); // o Windows está desligando ou reiniciando: não espera resposta
  janela.on('page-title-updated', e => e.preventDefault());
  janela.webContents.on('will-navigate', e => e.preventDefault()); // a pagina e local e fixa
  janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  janela.webContents.on('did-finish-load', () => tela.repor()); // só depois de recarregar() há o que repor
  janela.webContents.on('console-message', e => {
    if (e.level === 'error' || e.level === 'warning')
      console.error(`[renderer] ${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
  if (!autoteste) ligarRecarga(janela);
  return janela;
}
const pagina = (nome: string) => win!.loadFile(path.join(__dirname, '..', 'renderer', nome));

/** Um comando curto do nucleo; o erro é o que ele disse. */
function chamar(nucleo: string, ...args: string[]): Promise<void> {
  return new Promise((ok, erro) => {
    // o servidor herda este ambiente: sem o papel de quem abriu o app
    const opcoes = { env: envLimpo(), timeout: 20000, windowsHide: true };
    execFile(nucleo, [...args, '-porta', String(porta)], opcoes, (e, _out, stderr) =>
      e ? erro(new Error(stderr.trim() || e.message)) : ok(),
    );
  });
}

/** A pasta a abrir. A tela "Vamos começar" só aparece se falta algo: o Claude Code, a conta ou a própria pasta. */
async function boasVindas(nucleo: string, projeto: string): Promise<string> {
  const falta = new Primeira({
    projeto,
    sumida: opcao('--sumida') ?? '',
    arquivo: path.join(app.getPath('userData'), 'primeira.json'),
    ptys,
    estado: e => enviar('primeira', e),
    aba: id => enviar('aba-abrir', id, '', 0),
    escolherPasta: async inicio => {
      const r = await dialog.showOpenDialog(win!, {
        title: 'Pasta do projeto',
        defaultPath: inicio,
        properties: ['openDirectory', 'createDirectory'],
      });
      return r.filePaths[0] ?? '';
    },
    abrirPagina: endereco => void shell.openExternal(endereco),
    preparar: pasta => chamar(nucleo, 'preparar', '-projeto', pasta),
  });
  primeira = falta;
  if (projeto && (await falta.conferir())) return projeto;
  receber('primeira-ler', () => falta.mandar());
  receber('primeira-fazer', acao => void falta.fazer(acao));
  abrirPty = (id, cols, rows) => falta.abrirPty(id, cols, rows);
  void pagina('primeira.html');
  const pasta = await falta.esperar();
  tela.tirar(Primeira.ID);
  return pasta;
}

// Quem abre o processo do terminal que a tela pediu: muda conforme o que está na frente.
let abrirPty: (...a: ParaMain['pty-abrir']) => void = () => {};

function receberTerminais(): void {
  receber('pty-abrir', (id, cols, rows) => {
    if (!reatar(id, cols, rows)) abrirPty(id, cols, rows);
  });
  receber('pty-escrever', (id, d) => {
    conversa?.digitou(id, d);
    ptys.escrever(id, d);
    escrevendo?.digitou(id, d);
  });
  receber('pty-redimensionar', (id, cols, rows) => ptys.redimensionar(id, cols, rows));
  receber('tela-reorganizar', () => void recarregar());
  receber('saida', passo => saida.passo(passo));
  receber('janela-cores', (fundo, simbolos) => {
    win!.setBackgroundColor(fundo);
    win!.setTitleBarOverlay({ color: fundo, symbolColor: simbolos, height: ALTURA_TITULO });
    fs.writeFileSync(arquivoCores(), JSON.stringify([fundo, simbolos]));
  });
}

async function iniciar(): Promise<void> {
  Menu.setApplicationMenu(null); // sem menu: Ctrl+R/Ctrl+W/F5 não viram atalhos do navegador (o F5 puro, veja abaixo)
  let pasta = nucleo && !opcao('--pasta') ? '' : await escolherPasta();
  if (pasta === undefined) return app.quit();
  receberTerminais();
  if (nucleo) {
    win = abrirJanela();
    pasta = await boasVindas(nucleo, pasta);
    primeira = null;
    if (win.isDestroyed()) return; // fechada durante a conferência: o app já está saindo
  }
  let claude = '';
  const falhas = new Falhas(f => enviar('falhas', f));
  receber('falha-tentar', chave => void falhas.tentar(chave));
  receber('falha-fechar', chave => falhas.fechar(chave));
  const meus = new Avulsos({
    pasta,
    ptys,
    falhas,
    estado: e => {
      saida.estado(e);
      enviar('estado', { ...e, versao: app.getVersion() });
    },
    aba: (id, titulo, missao) => enviar('aba-abrir', id, titulo, missao),
    dados: (id, d) => enviar('pty-dados', id, d),
    saiu: (id, c) => enviar('pty-saiu', id, c),
    tirar: id => tela.tirar(id),
    erro: mensagem => enviar('erro', mensagem),
    modo: async (p, doMenu) => (await servidor?.modoAvulso(p, doMenu)) ?? soPadrao(p),
  });
  avulsos = meus;
  receber('avulso-abrir', pedido => void meus.abrir(pedido));
  receber('avulso-fechar', id => meus.fechar(id));
  let achadas: IaTela[] | undefined;
  let ultimaConfig: Config | null = null;
  let configNaTela = Promise.resolve();
  const mandarIas = () => achadas && enviar('ias', arrumarIas(achadas, ultimaConfig));
  const procurarIas = () =>
    void lerIas()
      .then(ias => (achadas = ias))
      .then(mandarIas);
  receber('ias-ler', () => {
    mandarIas(); // procurar leva segundos: a página que recarregou já mostra as de antes
    procurarIas();
  });
  if (nucleo) {
    servidor = new Servidor({
      porta,
      chave: opcao('--chave'), // o caminho do arquivo, nunca a chave
      ptys,
      falhas,
      subir: () => chamar(nucleo, 'subir'),
      aba: (id, titulo, missao) => enviar('aba-abrir', id, titulo, missao),
      erro: mensagem => {
        console.error(`[servidor] ${mensagem}`);
        enviar('erro', mensagem);
      },
      aviso: (id, texto) => enviar('pty-dados', id, `\r\n[${texto}]\r\n`),
      estado: e => {
        conversa?.estado(e);
        escrevendo?.estado(e);
        recomeco?.estado(e);
        meus.estado(e);
      },
      config: c => {
        f5Reorganiza = f5Ligado(c, f5Reorganiza);
        ultimaConfig = c;
        mandarIas();
        configNaTela = escrevendo!.config(c, x => enviar('config', x));
      },
      uso: () => void dosLimites.ler(),
    });
    const dosLimites = limites(servidor, { uso: u => enviar('uso', u), erro: mensagem => enviar('erro', mensagem) });
    receber('uso-ler', () => void dosLimites.atualizar());
    const daCobranca = cobranca(servidor, pasta, c => enviar('cobranca', c));
    receber('cobranca-ler', () => void daCobranca());
    const ponte = new Conversa({ ptys, servidor, enviar, ficouNoTerminal: id => escrevendo?.tocou(id) });
    conversa = ponte;
    const aviso = new Escrevendo({ terminal: id => ponte.porEnviar(id), servidor });
    escrevendo = aviso;
    setInterval(() => aviso.passo(), 1000);
    receber('conversa-rascunho', (missao, tem) => aviso.caixa(missao, tem));
    receber('conversa-ver', id => ponte.ver(id));
    receber('conversa-antes', (id, posicao) => void ponte.antigos(id, posicao));
    receber('conversa-fechar', () => ponte.fechar());
    receber('conversa-enviar', (n, id, partes) => void ponte.enviar(n, id, partes));
    receber('conversa-interromper', id => void ponte.interromper(id));
    receber('missao-renomear', (missao, nome) => void ponte.renomear(missao, nome));
    const daSessao = new Recomeco({
      servidor,
      avulsos: meus,
      ptys,
      caiu,
      mostrarSaida: (id, c) => enviar('pty-saiu', id, c),
      erro: mensagem => enviar('erro', mensagem),
    });
    recomeco = daSessao;
    receber('sessao-recomecar', id => void daSessao.pedir(id));
    const copiar = copiador({
      servidor,
      avulso: id => meus.conversa(id),
      escrever: async texto => {
        await clipboard.writeText(texto);
        const lido = await clipboard.readText(); // com a área ocupada, o Windows pode não reclamar
        return lido.replace(/\r/g, '') === texto.replace(/\r/g, '');
      },
      responder: (...a) => enviar('conversa-copiada', ...a),
    });
    receber('conversa-copiar', (id, ferramentas) => void copiar(id, ferramentas));
    abrirPty = (id, cols, rows) => void servidor!.abrirPty(id, cols, rows);
    receber('missao-abrir', missao => void servidor!.abrirMissao(missao));
    receber('missao-criar', (nome, objetivo) => void servidor!.criarMissao(nome, objetivo));
    const arquivar = arquivador(servidor, mensagem => enviar('erro', mensagem));
    receber('missao-arquivar', (missao, sim) => void arquivar(missao, sim));
    receber('agente-reabrir', id => void servidor!.reabrir(id));
    receber('agente-fechar', id => void servidor!.fechar(id));
    receber('agente-abrir-agora', id => void servidor!.abrirAgora(id));
    receber('config-ler', () => void servidor!.lerConfig());
    receber('config-mudar', mudancas => void servidor!.mudarConfig(mudancas));
    const guardarImagens = imagens({
      servidor,
      avulso: id => meus.de(id),
      responder: (...a) => enviar('imagens-guardadas', ...a),
    });
    receber('imagens-guardar', (id, lista) => void guardarImagens(id, lista));
    const daMemoria = memoria(servidor, {
      estado: e => enviar('memoria', e),
      abrir: pasta => shell.openPath(pasta),
      erro: mensagem => enviar('erro', mensagem),
    });
    receber('memoria', pedido => void daMemoria(pedido));
    const daTabela = tabela(servidor, r => enviar('tabela', r));
    receber('tabela', pedido => void daTabela(pedido));
    const dosWorkflows = workflows(servidor, (n, r) => enviar('workflows', n, r));
    receber('workflows', (n, pedido) => void dosWorkflows(n, pedido));
    const doClaude = iaClaude({
      servidor,
      comando: qual => meus.comandoClaude(qual, procurarIas), // acabou: a versão ou a conta pode ser outra
      abrirPasta: pasta => shell.openPath(pasta),
      // o fetch do Electron passa pelo proxy do Windows, que o do Node ignora
      buscar: async endereco => {
        const r = await net.fetch(endereco, { signal: AbortSignal.timeout(15000), credentials: 'omit' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      },
      // a tela conta com a config, que traz a lista de modelos, antes da resposta
      responder: (n, r) => void configNaTela.then(() => enviar('ia-claude', n, r)),
    });
    receber('ia-claude', (n, pedido) => void doClaude(n, pedido));
  } else {
    try {
      claude = exigirClaude();
    } catch (e) {
      dialog.showErrorBox('compasso', (e as Error).message);
      return app.quit();
    }
    receber('config-ler', () => enviar('config', null)); // sem núcleo não há onde guardar
    receber('memoria', () => enviar('memoria', null));
    receber('cobranca-ler', () => enviar('cobranca', null));
    receber('tabela', () => enviar('tabela', null));
    receber('workflows', n => enviar('workflows', n, null));
    receber('ia-claude', n => enviar('ia-claude', n, null));
    const SO_COM_NUCLEO = 'Isto só funciona com o compasso aberto pelo "nucleo app".';
    receber('sessao-recomecar', () => enviar('erro', SO_COM_NUCLEO));
    receber('conversa-copiar', id => enviar('conversa-copiada', id, SO_COM_NUCLEO));
    abrirPty = (id, cols, rows) => {
      if (Avulsos.dono(id)) return;
      try {
        ptys.abrir(id, claude, ['--settings', soAssinatura()], pasta, cols, rows);
      } catch (e) {
        enviar('pty-dados', id, `\r\n[falha ao abrir ${claude}: ${(e as Error).message}]\r\n`);
        enviar('pty-saiu', id, -1);
      }
    };
  }
  win ??= abrirJanela();
  win.setTitle(`compasso — ${pasta}`);
  // sem await aqui: o autoteste espera o did-finish-load, que ja teria passado
  const carregou = pagina('index.html');
  // Só nesta página: em "Vamos começar" o F5 é do programa. A tela decide (janela aberta) e pede a recarga.
  win.webContents.on('before-input-event', (e, tecla) => {
    if (!f5Reorganiza || !ehF5(tecla)) return;
    e.preventDefault();
    if (!tecla.isAutoRepeat) enviar('f5');
  });
  if (servidor) {
    await carregou;
    const [retomar, doZero] = ['--retomar', '--do-zero'].map(f => process.argv.includes(f));
    return servidor.partir(pasta, opcao('--missao') ?? '', retomar, doZero); // o que falhar fica na caixinha
  }
  void carregou.then(() => {
    enviar('aba-abrir', 'p1', 'claude', 0);
    meus.estado({ projeto: path.basename(pasta), caminho: pasta, missoes: [] });
  });
  if (autoteste) {
    saida.liberar();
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
  if (win && !win.isDestroyed() && !saida.pedir()) return;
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
