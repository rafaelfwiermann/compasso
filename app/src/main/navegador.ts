// O navegador de um projeto: as abas, cada uma numa WebContentsView própria, sem preload e no perfil do projeto. O motor
// cria, acha e fecha aba por um id, sem depender da tela; o resto atende o painel da página do projeto (renderer/navegador.ts).
import { app, dialog, session, shell, WebContentsView } from 'electron';
import type { BrowserWindow, DownloadItem, Session, WebContents, WebPreferences } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import type { EstadoNavegador, LugarNavegador, PedidoNavegador } from '../comum/navegador';
import {
  abasDoArquivo,
  agente,
  daWeb,
  endereco,
  erroDeCarga,
  navegavel,
  nomeDe,
  portasDoCompasso,
  proximoZoom,
} from './navegador-regras';
import { proteger } from './navegador-sessao';
import type { Pagina } from './pagina';

const MAX_ABAS = 20;
const MAX_AVISOS = 3;

interface Aba {
  id: number;
  /** '': aba nova. */
  url: string;
  titulo: string;
  /** Sem ela, a aba ainda não foi olhada (ou o painel fechou): não há processo. */
  vista?: WebContentsView;
  erro: string;
  falha: '' | 'caiu' | 'travou';
  avisos: string[];
  /** A aba que a abriu: volta a ela quando o site a fecha (popup de login). */
  pai?: number;
}

interface Opcoes {
  janela: BrowserWindow;
  /** A do projeto: dela vêm os pedidos, e só dela. */
  pagina: Pick<Pagina, 'enviar' | 'receber' | 'wc'>;
  ws: string;
  /** A do compasso aberto. */
  porta: number;
  /** O navegador.json, de todos os projetos. */
  arquivo: string;
  /** A opção "voltar às abas ao reabrir". */
  voltarAbas(): boolean;
}

export class Navegador {
  private abas: Aba[] = [];
  private ativa = 0;
  private ultimoId = 0;
  private lugar: LugarNavegador | null = null;
  private avista = false;
  private restaurado = false;
  private comTeclado = false;
  private parado = false;
  private mandando = false;
  private guardado = '';
  private baixados: { nome: string; situacao: string }[] = [];
  private certificados = new Set<string>();
  private readonly particao: string;
  private readonly sessao: Session;
  private readonly soltar: () => void;

  constructor(private o: Opcoes) {
    this.particao = `persist:nav-${o.ws.replace(/[^\w-]/g, '_')}`;
    this.sessao = session.fromPartition(this.particao);
    this.soltar = proteger(this.sessao, {
      portas: portasDoCompasso(o.porta),
      agente: agente(app.userAgentFallback),
      avisar: (wc, aviso) => {
        const aba = this.abas.find(a => a.vista?.webContents?.id === wc) ?? this.achar(this.ativa);
        if (aba) this.avisar(aba, aviso);
      },
      certificadoAceito: host => this.certificados.add(nomeDe(host)),
      baixou: item => this.baixou(item),
    });
    o.pagina.receber('navegador', p => this.pedido(p));
    o.pagina.wc.on('focus', () => (this.comTeclado = false));
    // a tela recarregando (F5) não diz mais onde a view fica: ela some até a tela voltar
    o.pagina.wc.on('did-start-loading', () => this.colocar(null));
    // o que a tela pediu enquanto carregava não chegou a ela (recarga.ts)
    o.pagina.wc.on('did-finish-load', () => this.mudou());
  }

  // ---------- as abas, pelo id (sem tela) ----------

  /** adotar: o webContents que o Electron criou para um window.open. */
  criar(url = '', { ativar = true, adotar }: { ativar?: boolean; adotar?: WebContents } = {}): number {
    const aba: Aba = { id: ++this.ultimoId, url, titulo: '', erro: '', falha: '', avisos: [] };
    this.abas.push(aba);
    if (adotar) this.montar(aba, adotar);
    if (ativar) this.ativa = aba.id;
    this.acomodar();
    this.mudou();
    return aba.id;
  }

  achar(id: number): Aba | undefined {
    return this.abas.find(a => a.id === id);
  }

  fechar(id: number): void {
    const i = this.abas.findIndex(a => a.id === id);
    if (i < 0) return;
    const [aba] = this.abas.splice(i, 1);
    this.desmontar(aba);
    if (this.ativa === id) this.ativa = (this.achar(aba.pai ?? 0) ?? this.abas[i] ?? this.abas[i - 1])?.id ?? 0;
    if (!this.abas.length) this.criar();
    this.acomodar();
    this.mudou();
  }

  /** A página da aba, carregando se ainda não foi olhada; undefined: a aba não existe ou está vazia. */
  conteudo(id: number): WebContents | undefined {
    const aba = this.achar(id);
    if (!aba || (!aba.vista && !aba.url)) return undefined;
    return (aba.vista ?? this.montar(aba)).webContents;
  }

  // ---------- a view ----------

  private preferencias(): WebPreferences {
    return {
      partition: this.particao,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      safeDialogs: true,
      focusOnNavigation: false, // carregar não tira o teclado do terminal
    };
  }

  private montar(aba: Aba, adotar?: WebContents): WebContentsView {
    const vista = new WebContentsView(adotar ? { webContents: adotar } : { webPreferences: this.preferencias() });
    aba.vista = vista;
    vista.setBackgroundColor('#ffffff'); // página sem fundo próprio é branca, como em qualquer navegador
    vista.setVisible(false);
    this.o.janela.contentView.addChildView(vista);
    this.ligar(aba, vista.webContents);
    if (!adotar && aba.url) this.carregar(vista.webContents, aba.url);
    return vista;
  }

  private desmontar(aba: Aba): void {
    const vista = aba.vista;
    if (!vista) return;
    aba.vista = undefined;
    aba.falha = '';
    if (!this.o.janela.isDestroyed()) this.o.janela.contentView.removeChildView(vista);
    if (vista.webContents && !vista.webContents.isDestroyed()) vista.webContents.close();
  }

  private carregar(wc: WebContents, url: string): void {
    wc.loadURL(url).catch(() => {}); // a falha chega pelo did-fail-load
  }

  /** Só a aba à vista aparece, onde a tela disse; sem página para mostrar, o lugar é da tela. */
  private acomodar(): void {
    for (const aba of this.abas) {
      const aqui = aba.id === this.ativa && this.avista && !!this.lugar && !aba.erro && aba.falha !== 'caiu';
      if (aqui && (aba.vista || aba.url)) {
        const vista = aba.vista ?? this.montar(aba);
        vista.setBounds(this.lugar!);
        vista.setVisible(true);
      } else aba.vista?.setVisible(false);
    }
  }

  private ligar(aba: Aba, wc: WebContents): void {
    wc.on('did-start-navigation', d => {
      if (!d.isMainFrame || d.isSameDocument || d.url.startsWith('chrome-error:')) return;
      aba.erro = '';
      aba.avisos = [];
    });
    wc.on('did-start-loading', () => this.mudou());
    wc.on('did-stop-loading', () => this.mudou());
    const foi = (url: string) => {
      if (daWeb(url)) aba.url = url;
      aba.falha = '';
      this.acomodar();
      this.mudou();
    };
    wc.on('did-navigate', (_e, url) => foi(url));
    wc.on('did-navigate-in-page', (_e, url, principal) => principal && foi(url));
    wc.on('page-title-updated', (_e, titulo) => {
      aba.titulo = titulo;
      this.mudou();
    });
    wc.on('did-fail-load', (_e, codigo, _descricao, url, principal) => {
      if (!principal || codigo === -3) return; // -3: cancelada (parar, download, outro endereço)
      aba.erro = erroDeCarga(codigo);
      if (daWeb(url)) aba.url = url;
      this.acomodar();
      this.mudou();
    });
    wc.on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit') return;
      aba.falha = 'caiu';
      this.acomodar();
      this.mudou();
    });
    wc.on('unresponsive', () => {
      aba.falha = 'travou';
      this.mudou();
    });
    wc.on('responsive', () => {
      aba.falha = '';
      this.mudou();
    });
    wc.on('will-frame-navigate', d => {
      if (navegavel(d.url, d.isMainFrame)) return;
      d.preventDefault();
      this.avisar(aba, `Bloqueado: o site tentou abrir um endereço "${d.url.split(':')[0]}:".`);
    });
    wc.on('will-prevent-unload', e => {
      const sair = dialog.showMessageBoxSync(this.o.janela, {
        type: 'question',
        title: 'compasso',
        message: 'Sair desta página?',
        detail: 'O que você escreveu nela pode se perder.',
        buttons: ['Sair', 'Ficar'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (sair === 0) e.preventDefault();
    });
    wc.on('select-bluetooth-device', (e, _lista, responder) => {
      e.preventDefault(); // sem isto, o Electron escolhe o primeiro aparelho
      responder('');
    });
    this.ligarTeclado(wc);
    this.ligarJanelas(aba, wc);
    wc.on('destroyed', () => {
      // o site se fechou (window.close); quando quem fecha somos nós, a aba já largou a view
      const vista = aba.vista;
      if (!vista || (vista.webContents && vista.webContents !== wc) || this.parado) return;
      this.fechar(aba.id);
    });
  }

  private ligarTeclado(wc: WebContents): void {
    wc.on('focus', () => (this.comTeclado = true));
    wc.on('before-input-event', (e, t) => {
      if (t.type !== 'keyDown') return;
      const f6 = t.key === 'F6' && !t.control && !t.alt && !t.shift;
      const atalho = t.control && t.shift && !t.alt && t.code === 'KeyB';
      if (!f6 && !atalho) return;
      e.preventDefault();
      this.o.pagina.wc.focus();
      this.mandar({ sair: f6 ? 'endereco' : 'missao' });
    });
  }

  /** window.open e link de nova janela viram aba, sem perder o "quem me abriu" de que o popup de login precisa. */
  private ligarJanelas(aba: Aba, wc: WebContents): void {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const nao = (motivo: string) => {
        this.avisar(aba, motivo);
        return { action: 'deny' as const };
      };
      if (url && !navegavel(url, true))
        return nao(`Bloqueado: o site tentou abrir um endereço "${url.split(':')[0]}:".`);
      if (this.abas.length >= MAX_ABAS) return nao(`O site tentou abrir outra aba, e já há ${MAX_ABAS}.`);
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: this.preferencias() },
        createWindow: opcoes => {
          const adotar = (opcoes as { webContents?: WebContents }).webContents;
          const ativar = disposition !== 'background-tab';
          const id = this.criar(daWeb(url) ? url : '', { ativar, adotar });
          const nova = this.achar(id)!;
          nova.pai = aba.id;
          return (nova.vista ?? this.montar(nova)).webContents;
        },
      };
    });
  }

  private avisar(aba: Aba, aviso: string): void {
    if (aba.avisos.includes(aviso)) return;
    aba.avisos = [...aba.avisos, aviso].slice(-MAX_AVISOS);
    this.mudou();
  }

  /** Quem pergunta onde guardar é a janela do Windows; o arquivo nunca abre sozinho. */
  private baixou(item: DownloadItem): void {
    const nome = item.getFilename();
    item.setSaveDialogOptions({ title: 'Onde guardar', defaultPath: path.join(app.getPath('downloads'), nome) });
    const linha = { nome, situacao: 'começando' };
    this.baixados = [...this.baixados, linha].slice(-3);
    item.on('updated', (_e, estado) => {
      const [veio, total] = [item.getReceivedBytes(), item.getTotalBytes()];
      linha.situacao =
        estado === 'interrupted' ? 'parou no meio' : total ? `${Math.floor((veio / total) * 100)}%` : 'baixando';
      this.mudou();
    });
    item.once('done', (_e, estado) => {
      linha.nome = path.basename(item.getSavePath()) || nome;
      linha.situacao =
        estado === 'completed' ? 'guardado' : estado === 'cancelled' ? 'cancelado' : 'não terminou de baixar';
      this.mudou();
    });
    this.mudou();
  }

  // ---------- o painel ----------

  private restaurar(): void {
    if (this.restaurado) return;
    this.restaurado = true;
    if (this.o.voltarAbas()) {
      const antes = abasDoArquivo(this.ler())[this.o.ws];
      for (const a of antes?.abas ?? []) this.abas.push({ id: ++this.ultimoId, ...a, erro: '', falha: '', avisos: [] });
      this.ativa = this.abas[antes?.ativa ?? 0]?.id ?? 0;
    }
    if (!this.abas.length) this.criar();
  }

  private pedido(p: PedidoNavegador): void {
    if (p.acao === 'fechar') return this.descartar();
    if (p.acao === 'lugar' && !p.lugar) return this.colocar(null);
    this.restaurar();
    const aba = this.achar(this.ativa)!;
    const wc = aba.vista?.webContents;
    if (p.acao === 'lugar') this.colocar(p.lugar);
    else if (p.acao === 'ir') return this.ir(aba, p.texto);
    else if (p.acao === 'aba-nova') {
      if (this.abas.length < MAX_ABAS) this.criar();
    } else if (p.acao === 'aba-ir') {
      if (this.achar(p.id)) this.ativa = p.id;
      this.acomodar();
    } else if (p.acao === 'aba-fechar') this.fechar(p.id);
    else if (p.acao === 'voltar') wc?.navigationHistory.goBack();
    else if (p.acao === 'avancar') wc?.navigationHistory.goForward();
    else if (p.acao === 'recarregar') this.recarregar(aba);
    else if (p.acao === 'parar') wc?.stop();
    else if (p.acao === 'entrar') wc?.focus();
    else if (p.acao === 'externo') {
      if (daWeb(aba.url)) void shell.openExternal(aba.url);
    } else if (p.acao === 'zoom') wc?.setZoomFactor(proximoZoom(wc.getZoomFactor() * 100, p.passo) / 100);
    else if (p.acao === 'limpar') void this.limpar();
    this.mudou();
  }

  private ir(aba: Aba, texto: string): void {
    const r = endereco(texto);
    if ('recusa' in r) return this.mandar({ recusa: r.recusa });
    Object.assign(aba, { url: r.url, titulo: '', erro: '', falha: '', avisos: [] });
    if (aba.vista) this.carregar(aba.vista.webContents, r.url);
    this.acomodar(); // sem view ainda, ela nasce aqui e carrega
    this.mudou();
  }

  private recarregar(aba: Aba): void {
    const wc = aba.vista?.webContents;
    if (wc && aba.falha === 'travou') {
      // a queda chega depois: recarregar antes dela deixaria a aba caída
      wc.once('render-process-gone', () => setImmediate(() => this.recarregar(aba)));
      wc.forcefullyCrashRenderer();
      return;
    }
    const deNovo = !!aba.erro || aba.falha !== '';
    aba.erro = '';
    aba.falha = '';
    if (wc && deNovo) this.carregar(wc, aba.url);
    else wc?.reload();
    this.acomodar();
    this.mudou();
  }

  private async limpar(): Promise<void> {
    const aba = this.achar(this.ativa)!;
    try {
      for (const a of this.abas) this.desmontar(a);
      await this.sessao.clearStorageData();
      await this.sessao.clearCache();
      await this.sessao.clearAuthCache();
      aba.avisos = ['Cookies e dados deste navegador apagados.'];
    } catch (e) {
      aba.avisos = [`Não consegui apagar os dados: ${(e as Error).message}. Tente de novo.`];
    }
    this.acomodar();
    this.mudou();
  }

  private colocar(lugar: LugarNavegador | null): void {
    this.lugar = lugar;
    this.acomodar();
    // o teclado não fica numa página que sumiu
    if (!lugar && this.comTeclado && !this.o.pagina.wc.isDestroyed()) {
      this.comTeclado = false;
      this.o.pagina.wc.focus();
    }
  }

  /** O projeto passou à frente, ou saiu dela. */
  aVista(sim: boolean): void {
    this.avista = sim;
    this.acomodar();
  }

  /** De volta à janela: o teclado vai à página do site se era lá que estava. */
  focar(): boolean {
    const aba = this.achar(this.ativa);
    if (!this.comTeclado || !this.avista || !this.lugar || !aba?.vista || aba.erro) return false;
    aba.vista.webContents.focus();
    return true;
  }

  /** O painel fechou: os processos acabam, os endereços ficam. */
  private descartar(): void {
    for (const aba of this.abas) this.desmontar(aba);
    this.lugar = null;
    this.comTeclado = false;
  }

  /** O projeto fechou. */
  parar(): void {
    this.parado = true;
    this.descartar();
    this.soltar();
  }

  private estado(): EstadoNavegador {
    const aba = this.achar(this.ativa);
    const wc = aba?.vista?.webContents;
    const host = aba && daWeb(aba.url) ? nomeDe(new URL(aba.url).hostname) : '';
    const avisos = [...(aba?.avisos ?? [])];
    if (aba?.url.startsWith('https:') && this.certificados.has(host))
      avisos.push('Certificado inválido, aceito porque é deste computador.');
    if (host === 'accounts.google.com')
      avisos.push('O Google pode recusar o login aqui. Se recusar, use "Abrir no navegador do Windows".');
    return {
      abas: this.abas.map(a => ({
        id: a.id,
        titulo: a.titulo,
        url: a.url,
        carregando: !!a.vista?.webContents?.isLoading(),
      })),
      ativa: this.ativa,
      voltar: !!wc?.navigationHistory.canGoBack(),
      avancar: !!wc?.navigationHistory.canGoForward(),
      zoom: Math.round((wc?.getZoomFactor() ?? 1) * 100),
      erro: aba?.erro ?? '',
      falha: aba?.falha ?? '',
      avisos,
      baixando: this.baixados.map(b => `${b.nome}: ${b.situacao}`),
    };
  }

  private mandar(extra: Pick<EstadoNavegador, 'recusa' | 'sair'> = {}): void {
    if (this.parado || !this.restaurado) return;
    this.o.pagina.enviar('navegador-estado', { ...this.estado(), ...extra });
  }

  /** Muitos eventos chegam juntos: um estado só por volta. */
  private mudou(): void {
    if (this.mandando || this.parado || !this.restaurado) return;
    this.mandando = true;
    setImmediate(() => {
      this.mandando = false;
      this.mandar();
      this.guardar();
    });
  }

  private ler(): string {
    try {
      return fs.readFileSync(this.o.arquivo, 'utf8');
    } catch {
      return ''; // primeira vez
    }
  }

  private guardar(): void {
    const abas = this.abas.map(a => ({ url: a.url, titulo: a.titulo }));
    const desta = {
      abas,
      ativa: Math.max(
        0,
        this.abas.findIndex(a => a.id === this.ativa),
      ),
    };
    const texto = JSON.stringify(desta);
    if (texto === this.guardado || this.parado) return;
    try {
      const tudo = JSON.stringify({ ...abasDoArquivo(this.ler()), [this.o.ws]: desta });
      fs.writeFileSync(`${this.o.arquivo}.tmp`, tudo, { flush: true });
      fs.renameSync(`${this.o.arquivo}.tmp`, this.o.arquivo);
      this.guardado = texto;
    } catch (e) {
      console.error(`[navegador] não guardei as abas: ${(e as Error).message}`);
    }
  }
}
