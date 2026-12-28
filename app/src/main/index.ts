// Janela e ciclo de vida. Com --nucleo (quem passa e o "nucleo app") o app hospeda o servidor e os agentes: a página da
// janela é a Home, e cada projeto aberto tem a sua, por cima (projeto.ts); quem abre e fecha é o projetos.ts. Sem --nucleo,
// um painel só com o Claude Code numa pasta escolhida (sem-nucleo.ts).
// Instalado e sem --nucleo, e o atalho do dono: so chama o nucleo (atalho.ts).
// Com --nucleo, se falta o Claude Code, a conta ou a pasta, a janela mostra antes a tela "Vamos começar" (primeira.ts).
// Uso: electron . [--pasta <dir>] [--autoteste]
//      | --nucleo <exe> --porta <n> [--chave <arquivo>] [--home | --pasta <dir> | --sumida <dir>] [--missao <m>] [--retomar] [--do-zero]
import { execFile } from 'child_process';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  net,
  safeStorage,
  session,
  shell,
  WebContentsView,
} from 'electron';
import * as fs from 'fs';
import { isIP } from 'net';
import * as os from 'os';
import * as path from 'path';
import { Abas } from './abas';
import { argsNucleo, chamarNucleo } from './atalho';
import { exigirClaude } from './claude';
import { Cofre, esperarChave } from './cofre';
import { pastaDasContas } from './contas';
import { Falhas } from './falhas';
import { Gerais } from './gerais';
import { aplicarIcone } from './icone';
import { Navegador } from './navegador';
import { NavegadorAgentes } from './navegador-agentes';
import { Freio, type Quem } from './navegador-pedidos';
import { esteComputador, nomeDe } from './navegador-regras';
import { alcanceDe, SO_DAQUI } from './navegador-sites';
import { abrirJanelaTerminal } from './janela-terminal';
import { coresGuardadas, guardarCores, opcoesDaJanela, pintar } from './moldura';
import { Pagina, PREFERENCIAS } from './pagina';
import { limitarPermissoes } from './permissoes';
import { Primeira } from './primeira';
import { programaDe } from './programas';
import { Projeto } from './projeto';
import { Projetos, type Direto } from './projetos';
import { envLimpo } from './ptys';
import { aplicar, scriptTrocarCss, vigiar } from './recarga';
import { Saida } from './saida';
import { semNucleo } from './sem-nucleo';
import { Servidor } from './servidor';
import { Terminais } from './terminais';

// o print() de um site abre a janela de impressão do Windows, e o processo principal, com todos os terminais, para até ela
// fechar: assim quem espera é um processo à parte
app.commandLine.appendSwitch('enable-features', 'EnableOopPrintDrivers');
// a página de um agente trabalha com a janela coberta por outra: sem isto, o Windows diz ao Chromium para parar de desenhar, e o
// clique se perde calado
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// o Electron escreve no log o endereço inteiro de cada página de site que não abre, e ele pode trazer o código de um login
const avisoDoNode = process.emitWarning.bind(process) as (...a: unknown[]) => void;
process.emitWarning = (...a: unknown[]) => {
  if (!String(a[0]).startsWith('Failed to load URL')) avisoDoNode(...a);
};

const autoteste = process.argv.includes('--autoteste');
let win: BrowserWindow | null = null;
let casa: Pagina; // a da própria janela
let projetos: Projetos | null = null;
let solto: ReturnType<typeof semNucleo> | null = null;
let comecando: Terminais | null = null; // o terminal de "Vamos começar"
const vistas = new Map<Projeto, WebContentsView>();
const navegadores = new Map<Projeto, Navegador>(); // as páginas dos sites, por cima das dos projetos
const dosAgentes = new Map<Projeto, NavegadorAgentes>(); // e as dos agentes
let alcance = SO_DAQUI; // aonde eles vão, até o servidor dizer
const freio = new Freio();

const opcao = (nome: string): string | undefined => {
  const i = process.argv.indexOf(nome);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const nucleo = opcao('--nucleo');
const porta = Number(opcao('--porta'));
const naLinha = (): Direto => ({ pasta: opcao('--pasta') ?? '', missao: opcao('--missao') ?? '' });
// Um app por porta: dois assinando os eventos abririam cada ajudante duas vezes.
if (nucleo) {
  app.setPath('userData', path.join(app.getPath('userData'), `porta-${porta}`));
  if (!app.requestSingleInstanceLock({ ...naLinha() })) {
    console.error(`compasso: ja ha um app aberto na porta ${porta}`);
    app.exit(0); // nao e erro: a janela aberta recebe o foco, e o projeto pedido
  }
  app.on('second-instance', (_e, _argv, _pasta, pedido) => {
    trazerJanela();
    const { pasta, missao } = (pedido ?? {}) as Partial<Record<keyof Direto, unknown>>;
    if (typeof pasta === 'string' && path.isAbsolute(pasta))
      void projetos?.direto({ pasta, missao: typeof missao === 'string' ? missao : '' });
  });
}

function trazerJanela(): void {
  if (win?.isMinimized()) win.restore(); // sem a pergunta, o restore tiraria a janela do maximizado
  win?.focus();
}
const aVista = (): Pagina => projetos?.aVista()?.pagina ?? casa;
/** O teclado vai à página à vista, se a janela é a da frente; ou de volta ao site, se era lá que estava. */
const focarPagina = () => {
  if (!win?.isFocused()) return;
  const p = projetos?.aVista();
  if (!p || !(navegadores.get(p)?.focar() || dosAgentes.get(p)?.focar())) aVista().wc.focus();
};

// Fechar o app encerra todos os terminais, de todos os projetos: antes, o dono confirma (saida.ts).
const saida = new Saida({
  vivos: () => [
    ...(comecando?.ptys.vivos() ?? []),
    ...(solto?.ptys.vivos() ?? []),
    ...(projetos?.todos().flatMap(p => p.vivos()) ?? []),
  ],
  estado: () => solto?.estado() ?? { missoes: projetos?.todos().flatMap(p => p.estado?.missoes ?? []) ?? [] },
  naTela: (aviso, mudou) => {
    if (aviso && !mudou) trazerJanela(); // pedido pela barra de tarefas: o aviso ficaria escondido
    aVista().enviar('saida', aviso);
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
/** Um processo abriu ou saiu, ou um estado mudou: os avisos à vista acompanham. */
function mudou(): void {
  saida.atualizar();
  projetos?.atualizar();
}

/** O que os arquivos abertos pedem ao Windows. */
const windows = {
  mostrarNaPasta: (caminho: string) => shell.showItemInFolder(caminho),
  abrirPagina: (endereco: string) => void shell.openExternal(endereco),
  abrir: (caminho: string) => shell.openPath(caminho),
  programaDe,
};

/** O que toda página tem: os botões da janela e o aviso de fechar o app. */
function daJanela(p: Pagina): Pagina {
  p.receber('saida', passo => p === aVista() && saida.passo(passo));
  p.receber('janela-cores', (fundo, simbolos) => {
    pintar(win!, fundo, simbolos);
    for (const v of vistas.values()) v.setBackgroundColor(fundo);
    guardarCores(fundo, simbolos);
  });
  return p;
}

function abrirJanela(): BrowserWindow {
  const janela = new BrowserWindow({
    ...opcoesDaJanela(),
    width: 1400,
    height: 850,
    minWidth: 800,
    minHeight: 500,
    show: !autoteste,
    skipTaskbar: autoteste,
  });
  aplicarIcone(janela);
  janela.on('close', e => {
    if (!saida.pedir()) e.preventDefault();
  });
  janela.on('closed', () => app.quit()); // um terminal numa janela própria não segura o app aberto
  janela.on('session-end', () => saida.liberar()); // o Windows está desligando ou reiniciando: não espera resposta
  janela.on('page-title-updated', e => e.preventDefault());
  janela.on('resize', () => vistas.forEach(cobrir));
  // de volta de minimizada, o Windows dá o foco à janela, mas a página de projeto fica sem ele
  janela.on('focus', focarPagina);
  janela.on('restore', focarPagina);
  return janela;
}

// ---------- a página de cada projeto ----------

/** A página cobre a janela toda, com a barra dela; os botões da janela ficam por cima. */
function cobrir(vista: WebContentsView): void {
  const [width, height] = win!.getContentSize();
  vista.setBounds({ x: 0, y: 0, width, height });
}

function criarProjeto(p: { ws: string; nome: string; caminho: string }, gerais: Gerais): Projeto {
  const vista = new WebContentsView({ webPreferences: PREFERENCIAS });
  vista.setBackgroundColor(coresGuardadas()[0]);
  vista.setVisible(false);
  win!.contentView.addChildView(vista);
  cobrir(vista);
  const pagina = daJanela(new Pagina(vista.webContents));
  pagina.ouvirF5(() => gerais.f5);
  const arquivo = path.join(app.getPath('userData'), 'navegador.json');
  const voltarAbas = () => gerais.voltarAbas;
  const doProjeto = { janela: win!, pagina, ws: p.ws, porta, devolverTeclado: focarPagina };
  const dono = new Navegador({ ...doProjeto, arquivo, voltarAbas });
  const cofre = (quem: Quem) =>
    gerais.usoDoCofre!.para(() => {
      const codigo = `M${quem.missao}`;
      const nome = projeto.estado?.missoes.find(m => m.codigo === codigo)?.nome ?? '';
      return { ...quem, ws: p.ws, projeto: p.nome, nomeDaMissao: `${codigo} ${nome}`.trim() };
    });
  const agentes = new NavegadorAgentes({ ...doProjeto, freio, dono, cofre, alcance: () => alcance });
  const projeto: Projeto = new Projeto({
    ...p,
    navegador: agentes,
    pagina,
    gerais,
    porta,
    chave: opcao('--chave'),
    versao: app.getVersion(),
    subir,
    abrirJanela: fechou => {
      const arquivo = path.join(app.getPath('userData'), 'janela-terminal.json');
      const j = abrirJanelaTerminal(arquivo, opcoesDaJanela(), fechou);
      j.pagina.ouvirF5(() => gerais.f5);
      gerais.ditado(j.pagina);
      return j;
    },
    irAoProjeto: () => {
      trazerJanela();
      projetos?.irA(projeto);
    },
    copiar: async texto => {
      await clipboard.writeText(texto);
      const lido = await clipboard.readText(); // com a área ocupada, o Windows pode não reclamar
      return lido.replace(/\r/g, '') === texto.replace(/\r/g, '');
    },
    mudou,
    windows,
    // backgroundThrottling desligado: a página escondida não sabe que está escondida
    aVista: () => !win!.isMinimized() && vista.getVisible(),
  });
  vistas.set(projeto, vista);
  navegadores.set(projeto, dono);
  dosAgentes.set(projeto, agentes);
  return projeto;
}

function mostrarProjeto(p?: Projeto): void {
  if (p) vistas.get(p)!.setVisible(true); // antes de esconder a outra: a Home não pisca no meio
  for (const [outro, vista] of vistas) if (outro !== p) vista.setVisible(false);
  for (const [outro, agentes] of dosAgentes) agentes.aVista(outro === p); // e as do dono, por ele
  win!.setTitle(p?.titulo ?? 'compasso');
  focarPagina();
  saida.trocouPagina();
  if (velhas.delete(aVista())) void aVista().recarregar();
}

function destruirProjeto(p: Projeto): void {
  const vista = vistas.get(p)!;
  vistas.delete(p);
  dosAgentes.get(p)?.parar();
  dosAgentes.delete(p);
  navegadores.get(p)?.parar();
  navegadores.delete(p);
  if (win!.isDestroyed()) return;
  win!.contentView.removeChildView(vista);
  vista.webContents.close();
}

// ---------- a recarga de quem mexe na tela ----------

let pararRecarga = () => {};
const velhas = new Set<Pagina>(); // escondidas quando a tela mudou: recarregam ao aparecer
// Liga so no codigo-fonte (src ao lado do dist) e com "nucleo app -recarga": sem ela, o nucleo segura o dist.
function ligarRecarga(): void {
  const appDir = path.join(__dirname, '..', '..');
  const dirs = ['renderer', 'preload', 'comum'].map(d => path.join(appDir, 'src', d));
  if (!process.argv.includes('--recarga') || !dirs.every(d => fs.existsSync(d))) return;
  const todas = () => [casa, ...(projetos?.todos().map(p => p.pagina) ?? [])];
  const janelas = () => projetos?.todos().flatMap(p => p.janelas.paginas()) ?? [];
  pararRecarga = vigiar(dirs, arquivos =>
    aplicar(appDir, arquivos, {
      trocarCss: nomes => Promise.all([...todas(), ...janelas()].map(p => p.rodar(scriptTrocarCss(nomes)))),
      recarregar: () => {
        for (const p of todas()) if (p !== aVista()) velhas.add(p);
        return Promise.all([aVista(), ...janelas()].map(p => p.recarregar()));
      },
    }),
  );
}

// ---------- o nucleo ----------

/** Um comando curto do nucleo; o erro é o que ele disse. */
function chamar(...args: string[]): Promise<void> {
  return new Promise((ok, erro) => {
    // o servidor herda este ambiente: sem o papel de quem abriu o app
    const opcoes = { env: envLimpo(), timeout: 20000, windowsHide: true };
    execFile(nucleo!, [...args, '-porta', String(porta)], opcoes, (e, _out, stderr) =>
      e ? erro(new Error(stderr.trim() || e.message)) : ok(),
    );
  });
}
// Todos os projetos dão falta do servidor na mesma hora: sobe-se uma vez só.
let subindo: Promise<void> | undefined;
const subir = () => (subindo ??= chamar('subir').finally(() => (subindo = undefined)));

/** A pasta a abrir; '' = a Home. A tela "Vamos começar" só aparece se falta o Claude Code, a conta ou a pasta pedida. */
async function boasVindas(pasta: string): Promise<string> {
  const terminais = new Terminais(casa, { saiu: id => void falta.saiu(id), mudou });
  comecando = terminais;
  const semPasta = process.argv.includes('--home');
  const falta: Primeira = new Primeira({
    projeto: pasta,
    semPasta,
    sumida: opcao('--sumida') ?? '',
    arquivo: path.join(app.getPath('userData'), 'primeira.json'),
    ptys: terminais.ptys,
    estado: e => casa.enviar('primeira', e),
    aba: id => casa.enviar('aba-abrir', id, '', 0),
    escolherPasta: inicio => escolherPasta('Pasta do projeto', inicio),
    abrirPagina: endereco => void shell.openExternal(endereco),
    preparar: escolhida => chamar('preparar', '-projeto', escolhida),
  });
  if ((pasta || semPasta) && (await falta.conferir())) return pasta;
  casa.receber('primeira-ler', () => falta.mandar());
  casa.receber('primeira-fazer', acao => void falta.fazer(acao));
  terminais.abrirPty = (id, cols, rows) => falta.abrirPty(id, cols, rows);
  void casa.carregar('primeira.html');
  const escolhida = await falta.esperar();
  casa.tela.tirar(Primeira.ID);
  return escolhida;
}

async function escolherPasta(title: string, defaultPath?: string): Promise<string> {
  const r = await dialog.showOpenDialog(win!, { title, defaultPath, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? '' : (r.filePaths[0] ?? '');
}

/**
 * Na pasta de dados desta porta, onde o safeStorage guarda a chave dele: em outro lugar, o outro canal não abriria.
 * shortcut: o shouldReEncrypt do decryptStringAsync é ignorado, porque cada gravação já cifra com a chave atual e, nos testes
 * com o Electron 45 no Windows, ele veio sempre falso. Se uma versão passar a trocar a chave, regravar ao abrir.
 */
function criarCofre(): Cofre {
  const cofre = new Cofre(path.join(app.getPath('userData'), 'cofre', 'cofre.json'), {
    disponivel: () => safeStorage.isAsyncEncryptionAvailable(),
    cifrar: async texto => {
      const cifrado = await safeStorage.encryptStringAsync(texto);
      await esperarChave(path.join(app.getPath('userData'), 'Local State'));
      return cifrado;
    },
    abrir: async cifrado => (await safeStorage.decryptStringAsync(cifrado)).result,
  });
  // o Chromium traz a lista dos endereços de muitos donos (com.br, github.io), e neles o cookie não vale para os subdomínios
  cofre.deMuitos = async host => {
    if (esteComputador(host) || isIP(nomeDe(host))) return false;
    const { cookies } = session.fromPartition('muitos-donos'); // só na memória
    const url = `https://${host}/`;
    await cookies.set({ url, domain: host, name: 'a', value: 'a' });
    return (await cookies.get({ url })).some(c => c.hostOnly);
  };
  return cofre;
}

/** O lado da Home no servidor: ela escuta os eventos e pede as rotas, mas não é projeto e não abre agente. */
function ligarProjetos(): Projetos {
  const falhas = new Falhas(f => casa.enviar('falhas', f));
  casa.receber('falha-tentar', chave => void falhas.tentar(chave));
  casa.receber('falha-fechar', chave => falhas.fechar(chave));
  const nada = () => {};
  const servidor: Servidor = new Servidor({
    ws: '',
    porta,
    chave: opcao('--chave'), // o caminho do arquivo, nunca a chave
    ptys: comecando!.ptys,
    falhas,
    subir,
    ...{ aba: nada, aviso: nada, estado: nada },
    erro: mensagem => casa.enviar('erro', mensagem),
    config: c => gerais.configurou(c),
    uso: () => void gerais.uso.ler(),
    mexeu: () => abertos.mexeu(),
  });
  const gerais: Gerais = new Gerais({
    servidor,
    vista: aVista,
    // o fetch do Electron passa pelo proxy do Windows, que o do Node ignora
    buscar: async endereco => {
      const r = await net.fetch(endereco, { signal: AbortSignal.timeout(15000), credentials: 'omit' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    },
    abrirPasta: pasta => shell.openPath(pasta),
    abrirPagina: endereco => void shell.openExternal(endereco),
    cofre: criarCofre(),
    dasContas: pastaDasContas(opcao('--chave')),
    aoConfigurar: c => {
      if (c.navegador_agentes === false || c.navegador_ligado === false) dosAgentes.forEach(a => a.desligar());
      alcance = alcanceDe(c);
      dosAgentes.forEach(a => a.alcanceMudou());
    },
  });
  gerais.ligar(casa, {
    servidor,
    comandoIa: async () => {
      throw new Error('Abra um projeto primeiro: o terminal abre dentro dele.');
    },
  });
  casa.ouvirF5(() => gerais.f5);
  const abertos: Projetos = new Projetos({
    servidor,
    home: casa,
    abas: new Abas(path.join(app.getPath('userData'), 'abas.json')),
    escolherPasta,
    criar: p => criarProjeto(p, gerais),
    mostrar: mostrarProjeto,
    destruir: destruirProjeto,
  });
  return abertos;
}

async function iniciar(): Promise<void> {
  Menu.setApplicationMenu(null); // sem menu: Ctrl+R/Ctrl+W/F5 não viram atalhos do navegador (o F5 puro é da página)
  limitarPermissoes(session.defaultSession, path.join(__dirname, '..', 'renderer')); // antes da primeira página
  if (!nucleo) return iniciarSemNucleo();
  const pedida = opcao('--pasta') ? await pastaDaLinha() : '';
  if (pedida === undefined) return app.quit();
  win = abrirJanela();
  casa = daJanela(new Pagina(win.webContents));
  const pasta = await boasVindas(pedida);
  if (win.isDestroyed()) return; // fechada durante a conferência: o app já está saindo
  projetos = ligarProjetos();
  await casa.carregar('home.html');
  ligarRecarga();
  const [conversa, doZero] = ['--retomar', '--do-zero'].map(f => process.argv.includes(f));
  await projetos.comecar(pasta ? { ...naLinha(), pasta, conversa, doZero } : undefined);
}

// ---------- sem o nucleo ----------

/** undefined: cancelou, ou não serve. */
async function pastaDaLinha(): Promise<string | undefined> {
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

async function iniciarSemNucleo(): Promise<void> {
  const pasta = await pastaDaLinha();
  if (pasta === undefined) return app.quit();
  let claude: string;
  try {
    claude = exigirClaude();
  } catch (e) {
    dialog.showErrorBox('compasso', (e as Error).message);
    return app.quit();
  }
  win = abrirJanela();
  win.setTitle(`compasso — ${pasta}`);
  casa = daJanela(new Pagina(win.webContents));
  casa.ouvirF5(() => true);
  const sem = (solto = semNucleo({ pagina: casa, pasta, claude, versao: app.getVersion(), mudou, windows }));
  // sem await aqui: o autoteste espera o did-finish-load, que ja teria passado
  void casa.carregar('index.html').then(() => sem.abrir());
  if (!autoteste) return ligarRecarga();
  saida.liberar();
  win.setPosition(-4000, 0); // fora da tela e sem roubar o foco de quem usa a maquina
  win.showInactive();
  const { rodar } = await import('./autoteste');
  await rodar({ win, ptys: sem.ptys, claude, pasta });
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
  solto?.parar();
  for (const n of [...dosAgentes.values(), ...navegadores.values()]) n.parar(); // os do dono guardam as abas
  void Promise.resolve(projetos?.sair())
    .then(() => Promise.all([solto?.ptys.fecharTodos(), comecando?.ptys.fecharTodos()]))
    .finally(() => {
      sessoesFechadas = true;
      app.quit();
    });
});
app.on('window-all-closed', () => app.quit());
