// O navegador de um projeto: as abas, cada uma numa WebContentsView própria, sem preload e no perfil do projeto. O motor
// cria, acha e fecha aba por um id, sem depender da tela; o resto atende o painel da página do projeto (renderer/navegador.ts).
import { app, session, shell, WebContentsView } from 'electron';
import type { BrowserWindow, DownloadItem, Session, WebContents } from 'electron';
import * as fs from 'fs';
import type { EstadoNavegador, LugarNavegador, PedidoNavegador } from '../comum/navegador';
import { Baixados } from './navegador-baixar';
import { Nomes } from './navegador-nomes';
import { largarPergunta, ligarPerguntas, type Perguntas } from './navegador-perguntas';
import { PESO_DO_PEDIDO, Ritmo, TETO_DO_DONO, vigiar } from './navegador-ritmo';
import {
  abasDoArquivo,
  agente,
  daWeb,
  endereco,
  enderecoLimpo,
  erroDeCarga,
  navegavel,
  nomeDe,
  particaoDe,
  portasDoCompasso,
  proximoZoom,
} from './navegador-regras';
import { limitarPagina, preferenciasDoSite, proteger } from './navegador-sessao';
import { ligarTeclado } from './navegador-teclado';
import { deixarLevar, partiu, type Volta } from './navegador-volta';
import type { Pagina } from './pagina';

const MAX_ABAS = 20;
const MAX_AVISOS = 3;
const MAX_LETRAS = 300; // de um título ou aviso: o texto vem do site
/** Um site muda o título ou o endereço centenas de vezes por segundo, e cada estado e cada gravação param o processo principal. */
const ESTADO_MS = 50;
const GUARDAR_MS = 1000;
const LARGAR_MS = 1000;

interface Aba extends Perguntas, Volta {
  id: number;
  /** O que se guarda e se carrega de novo; '': aba nova, ou página sem endereço da web. O que a barra mostra é `naBarra`. */
  url: string;
  /** O que o dono pediu e ainda não abriu: a página de antes continua ali. */
  indo?: string;
  titulo: string;
  /** Sem ela, a aba ainda não foi olhada (ou o painel fechou): não há processo. */
  vista?: WebContentsView;
  erro: string;
  /** parou: o compasso a tirou, por não parar de trabalhar; fica o endereço, sem view. */
  falha: EstadoNavegador['falha'];
  ritmo?: Ritmo;
  avisos: string[];
  /** A aba que a abriu: volta a ela quando o site a fecha (popup de login). */
  pai?: number;
  /** O dono clicou ou teclou na página depois da última aba que ela abriu. */
  podeAbrir?: boolean;
  /** Idem, do último download; a aba nova começa podendo. */
  podeBaixar: boolean;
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
  /** Põe o teclado onde ele estava: a página à vista na janela, deste projeto ou não (e ela consulta o `focar`). */
  devolverTeclado(): void;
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
  private guardando?: NodeJS.Timeout;
  private guardado = '';
  private baixados = new Baixados(() => this.mudou());
  private certificados = new Set<string>();
  private readonly particao: string;
  private readonly sessao: Session;
  private readonly nomes = new Nomes(async h => (await this.sessao.resolveHost(h)).endpoints.map(e => e.address));
  private readonly soltar: () => void;

  constructor(private o: Opcoes) {
    this.particao = particaoDe(o.ws);
    this.sessao = session.fromPartition(this.particao);
    this.soltar = proteger(this.sessao, {
      portas: portasDoCompasso(o.porta),
      nomes: this.nomes,
      levar: async (wc, url) => {
        const aba = this.daPagina(wc);
        return aba
          ? deixarLevar(aba, url, { parar: () => aba.vista?.webContents?.stop(), mudou: () => this.mudou() })
          : null;
      },
      agente: agente(app.userAgentFallback),
      avisar: (wc, aviso) => {
        const aba = this.daPagina(wc) ?? this.achar(this.ativa);
        if (aba) this.avisar(aba, aviso);
      },
      certificadoAceito: host => this.certificados.add(nomeDe(host)),
      baixou: (item, wc) => this.baixou(item, wc),
    });
    // todo pedido da página conta no ritmo dela, também o negado
    const pediu = (d: { webContentsId?: number }) => this.contar(d.webContentsId, PESO_DO_PEDIDO);
    this.sessao.webRequest.onCompleted(pediu);
    this.sessao.webRequest.onErrorOccurred(pediu);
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
    const aba = this.nova(url);
    this.abas.push(aba);
    if (adotar) this.montar(aba, adotar);
    if (ativar) this.ativa = aba.id;
    this.acomodar();
    this.mudou();
    return aba.id;
  }

  private nova(url: string, titulo = ''): Aba {
    return { id: ++this.ultimoId, url, titulo, erro: '', falha: '', avisos: [], podeBaixar: true };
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

  private daPagina(wc?: number): Aba | undefined {
    return wc ? this.abas.find(a => a.vista?.webContents?.id === wc) : undefined;
  }

  /** A página que não para prenderia o app: ela sai, e a aba fica, com o endereço, até o dono mandar abrir de novo. */
  private contar(wc: number | undefined, peso?: number): void {
    const aba = this.daPagina(wc);
    if (!aba?.ritmo?.chegou(peso)) return;
    const comTeclado = this.comTeclado && aba.id === this.ativa;
    this.desmontar(aba);
    aba.falha = 'parou';
    if (comTeclado) {
      this.comTeclado = false;
      this.o.devolverTeclado();
    }
    this.mudou();
  }

  // ---------- a view ----------

  private montar(aba: Aba, adotar?: WebContents): WebContentsView {
    const vista = new WebContentsView(
      adotar ? { webContents: adotar } : { webPreferences: preferenciasDoSite(this.particao) },
    );
    aba.vista = vista;
    aba.ritmo = new Ritmo(TETO_DO_DONO);
    vista.setBackgroundColor('#ffffff'); // página sem fundo próprio é branca, como em qualquer navegador
    vista.setVisible(false);
    this.o.janela.contentView.addChildView(vista);
    this.ligar(aba, vista.webContents);
    if (!adotar && aba.url) this.carregar(aba, aba.url);
    return vista;
  }

  private desmontar(aba: Aba): void {
    const vista = aba.vista;
    if (!vista) return;
    aba.vista = undefined;
    aba.falha = '';
    aba.indo = aba.tentou = undefined;
    largarPergunta(aba);
    aba.podeSair = false;
    if (!this.o.janela.isDestroyed()) this.o.janela.contentView.removeChildView(vista);
    if (vista.webContents && !vista.webContents.isDestroyed()) vista.webContents.close();
  }

  private carregar(aba: Aba, url: string): void {
    aba.indo = url;
    aba.daqui = undefined;
    void partiu(aba, url, this.nomes);
    aba.vista?.webContents.loadURL(url).catch(() => {}); // a falha chega pelo did-fail-load
  }

  /**
   * O que a barra diz: a página que está ali, segundo o Chromium. O endereço que a aba pediu não serve: quem a abriu pode
   * escrever nela antes de ele chegar, ou depois de a trocar por about:blank, e a barra diria "banco".
   */
  private naBarra(aba: Aba): string {
    const wc = aba.vista?.webContents;
    if (!wc || aba.erro || aba.falha === 'caiu') return aba.url;
    return aba.indo ?? (enderecoLimpo(wc.getURL()) || 'about:blank');
  }

  /** Só a aba à vista aparece, onde a tela disse; sem página para mostrar, o lugar é da tela. */
  private acomodar(): void {
    for (const aba of this.abas) {
      const aqui =
        aba.id === this.ativa && this.avista && !!this.lugar && !aba.erro && !['caiu', 'parou'].includes(aba.falha);
      if (aqui && (aba.vista || aba.url)) {
        const vista = aba.vista ?? this.montar(aba);
        vista.setBounds(this.lugar!);
        vista.setVisible(true);
      } else aba.vista?.setVisible(false);
    }
  }

  private ligar(aba: Aba, wc: WebContents): void {
    const { id } = wc;
    vigiar(wc, peso => this.contar(id, peso));
    ligarPerguntas(
      aba,
      wc,
      aviso => this.avisar(aba, aviso),
      () => this.mudou(),
    );
    wc.on('did-start-navigation', d => {
      if (!d.isMainFrame || d.isSameDocument || d.url.startsWith('chrome-error:')) return;
      aba.erro = '';
      aba.avisos = [];
    });
    wc.on('will-prevent-unload', () => (aba.indo = undefined)); // a página ficou, e a barra volta a dizer qual é
    wc.on('did-start-loading', () => this.mudou());
    wc.on('did-stop-loading', () => {
      // o pedido que esperava a resposta acabou; o site que insiste em laço para e recomeça, e a pergunta não pode piscar
      const esperava = aba.leva?.fim;
      if (esperava)
        setTimeout(() => {
          if (aba.leva?.fim !== esperava) return; // já é outro pedido
          largarPergunta(aba);
          this.mudou();
        }, LARGAR_MS);
      aba.indo = undefined; // parou, virou download ou o site não tinha página para dar
      this.mudou();
    });
    const foi = (url: string) => {
      aba.url = daWeb(url) ? enderecoLimpo(url) : '';
      void partiu(aba, url, this.nomes);
      aba.indo = undefined;
      aba.falha = '';
      this.acomodar();
      this.mudou();
    };
    wc.on('did-navigate', (_e, url) => foi(url));
    wc.on('did-navigate-in-page', (_e, url, principal) => principal && foi(url));
    wc.on('page-title-updated', (_e, titulo) => {
      aba.titulo = titulo.slice(0, MAX_LETRAS);
      this.mudou();
    });
    wc.on('did-fail-load', (_e, codigo, _descricao, url, principal) => {
      if (!principal || codigo === -3) return; // -3: cancelada (parar, download, outro endereço)
      aba.erro = erroDeCarga(codigo);
      if (daWeb(url)) aba.url = enderecoLimpo(url);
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
    limitarPagina(wc, aviso => this.avisar(aba, aviso));
    ligarTeclado(wc, {
      noSite: () => this.comTeclado,
      mudouNoSite: sim => (this.comTeclado = sim),
      ativa: () => aba.id === this.ativa,
      devolver: () => this.o.devolverTeclado(),
      mexeu: () => (aba.podeAbrir = aba.podeBaixar = true),
      sair: para => {
        this.o.pagina.wc.focus();
        this.mandar({ sair: para });
      },
    });
    this.ligarJanelas(aba, wc);
    wc.on('destroyed', () => {
      // o site se fechou (window.close); quando quem fecha somos nós, a aba já largou a view
      const vista = aba.vista;
      if (!vista || (vista.webContents && vista.webContents !== wc) || this.parado) return;
      this.fechar(aba.id);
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
      if (!aba.podeAbrir)
        return nao(
          'O site tentou abrir outra aba sozinho, e o compasso não deixou. Se era o que você queria, clique de novo.',
        );
      aba.podeAbrir = false; // uma por clique: um site abriria dezenas
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: preferenciasDoSite(this.particao) },
        createWindow: opcoes => {
          const adotar = (opcoes as { webContents?: WebContents }).webContents;
          const ativar = disposition !== 'background-tab';
          const id = this.criar(daWeb(url) ? url : '', { ativar, adotar });
          const nova = this.achar(id)!;
          nova.pai = aba.id;
          nova.daqui = aba.daqui;
          return (nova.vista ?? this.montar(nova)).webContents;
        },
      };
    });
  }

  private avisar(aba: Aba, texto: string): void {
    const aviso = texto.slice(0, MAX_LETRAS);
    if (aba.avisos.includes(aviso)) return;
    aba.avisos = [...aba.avisos, aviso].slice(-MAX_AVISOS);
    this.mudou();
  }

  private baixou(item: DownloadItem, wc?: WebContents): boolean {
    const nome = item.getFilename().slice(0, MAX_LETRAS);
    const aba = this.abas.find(a => a.vista?.webContents === wc);
    // cada um abre uma janela por cima do app: em laço, o dono não chegaria nem ao botão de fechar a aba
    if (!aba?.podeBaixar) {
      const nesta = aba ?? this.achar(this.ativa);
      if (nesta)
        this.avisar(
          nesta,
          `O site tentou baixar "${nome}" sozinho, e o compasso não deixou. Se você quer, clique de novo.`,
        );
      return false;
    }
    aba.podeBaixar = false;
    this.baixados.levar(item, nome);
    return true;
  }

  // ---------- o painel ----------

  private restaurar(): void {
    if (this.restaurado) return;
    this.restaurado = true;
    if (this.o.voltarAbas()) {
      const antes = abasDoArquivo(this.ler())[this.o.ws];
      for (const a of antes?.abas ?? []) this.abas.push(this.nova(a.url, a.titulo));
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
    else if (p.acao === 'responder') {
      if (aba.pergunta?.id === p.id) aba.pergunta.responder(p.sim);
    } else if (p.acao === 'voltar') this.tentar(aba, () => wc?.navigationHistory.goBack());
    else if (p.acao === 'avancar') this.tentar(aba, () => wc?.navigationHistory.goForward());
    else if (p.acao === 'recarregar') this.recarregar(aba);
    else if (p.acao === 'parar') wc?.stop();
    else if (p.acao === 'entrar') {
      this.comTeclado = !!wc; // antes do foco: foi o dono que pediu (navegador-teclado.ts)
      wc?.focus();
    } else if (p.acao === 'externo') {
      if (daWeb(aba.url)) void shell.openExternal(aba.url);
    } else if (p.acao === 'zoom') wc?.setZoomFactor(proximoZoom(wc.getZoomFactor() * 100, p.passo) / 100);
    else if (p.acao === 'limpar') void this.limpar();
    this.mudou();
  }

  private ir(aba: Aba, texto: string): void {
    const r = endereco(texto);
    if ('recusa' in r) return this.mandar({ recusa: r.recusa });
    aba.podeBaixar = true;
    Object.assign(aba, { erro: '', falha: '', avisos: [] });
    if (aba.vista) {
      this.tentar(aba, () => this.carregar(aba, r.url));
    } else Object.assign(aba, { url: r.url, titulo: '' });
    this.acomodar(); // sem view ainda, ela nasce aqui e carrega
    this.mudou();
  }

  /** Se a página perguntar antes de sair, "Sair" faz de novo. */
  private tentar(aba: Aba, fazer: () => void): void {
    aba.tentou = fazer;
    fazer();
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
    // a parada não tem página: o acomodar a cria e carrega
    if (!deNovo) this.tentar(aba, () => wc?.reload());
    else if (wc) this.carregar(aba, aba.url);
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
      await this.sessao.clearCodeCaches({});
      await this.sessao.clearSharedDictionaryCache();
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
    if (this.parado) return;
    this.guardar();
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
        url: this.naBarra(a),
        carregando: !!a.vista?.webContents?.isLoading(),
      })),
      ativa: this.ativa,
      voltar: !!wc?.navigationHistory.canGoBack(),
      avancar: !!wc?.navigationHistory.canGoForward(),
      zoom: Math.round((wc?.getZoomFactor() ?? 1) * 100),
      erro: aba?.erro ?? '',
      falha: aba?.falha ?? '',
      avisos,
      baixando: this.baixados.textos,
      pergunta: aba?.pergunta && {
        id: aba.pergunta.id,
        texto: aba.pergunta.texto,
        sim: aba.pergunta.sim,
        nao: aba.pergunta.nao,
      },
    };
  }

  private mandar(extra: Pick<EstadoNavegador, 'recusa' | 'sair'> = {}): void {
    if (this.parado || !this.restaurado) return;
    this.o.pagina.enviar('navegador-estado', { ...this.estado(), ...extra });
  }

  /** Muitos eventos chegam juntos: um estado só por vez. */
  private mudou(): void {
    if (this.parado || !this.restaurado) return;
    this.guardando ??= setTimeout(() => this.guardar(), GUARDAR_MS);
    if (this.mandando) return;
    this.mandando = true;
    setTimeout(() => {
      this.mandando = false;
      this.mandar();
    }, ESTADO_MS);
  }

  private ler(): string {
    try {
      return fs.readFileSync(this.o.arquivo, 'utf8');
    } catch {
      return ''; // primeira vez
    }
  }

  private guardar(): void {
    clearTimeout(this.guardando);
    this.guardando = undefined;
    if (!this.restaurado) return; // o painel não foi aberto: o que está no arquivo vale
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
