// Uma página de um agente, no perfil dele (navegador-agente-perfil.ts): a da aba, ou a que ela abriu (popup de login, link em
// nova aba), que passa à frente e, ao se fechar, devolve a vez. Fica escondida e funciona mesmo com o painel fechado ou a
// janela minimizada. Quem a comanda é o Chromium DevTools Protocol só desta página, sem porta aberta. O dono pode ver; o mouse
// e o teclado dele só chegam a ela enquanto ele a assume (navegador-assumido.ts).
import { WebContentsView } from 'electron';
import type { WebContents } from 'electron';
import type { LugarNavegador } from '../comum/navegador';
import type { AbaDeAgente } from '../comum/navegador-agentes';
import type { DonoDaAba } from './navegador-agentes';
import { agir, type Mesa, type Passo } from './navegador-agir';
import { ipsDaqui, naoLeva, type PerfilDoAgente } from './navegador-agente-perfil';
import { ate, CARGA_MS, COMANDO_MS, dorme, Esperas } from './navegador-agente-espera';
import { doApp, espiarSenhas, senhaDigitada } from './navegador-assumido';
import { fotografar, TELA } from './navegador-foto';
import { caber, comCorte, escrever, olhar, PADRAO_LETRAS, trazer, type Cdp, type Vista } from './navegador-ler';
import { ligarPerguntas, type Perguntas } from './navegador-perguntas';
import { ConsoleDaPagina } from './navegador-console';
import { porTrava, travar } from './navegador-login';
import { type Args, PRAZO_MS, type Quem, Recusa, type RespostaAgente } from './navegador-pedidos';
import { codigoDe, type Manda, noDe, Quadros } from './navegador-quadros';
import { abriuAssim, enderecoDoAgente, enderecoLimpo, erroDeCarga } from './navegador-regras';
import { Ritmo, vigiar } from './navegador-ritmo';
import { Segredos } from './navegador-segredos';
import { limitarPagina, preferenciasDoSite } from './navegador-sessao';

const MAX_LETRAS = 300; // de uma linha: o texto vem da página
const MAX_AVISO = 1200; // cabe a volta de um login inteira
const MAX_GUARDADAS = 3000; // idem, na memória: o corte de verdade é na saída, depois de tirar as senhas
const MAX_PAGINAS = 4; // a da aba e as que se abriram dela: cada uma é um processo

export class AbaDoAgente implements Perguntas {
  /** O dono está com ela: o mouse e o teclado dele chegam à página, e o agente espera. */
  assumida = false;
  /** O teclado do dono está nesta página. */
  comTeclado = false;
  pergunta?: Perguntas['pergunta'];
  tentou?: () => void;
  podeSair?: boolean;
  private vista: WebContentsView;
  private wc: WebContents;
  private segredos: Segredos;
  private quadros: Quadros;
  private esperas: Esperas;
  private readonly id: number;
  private readonly quantas: number; // páginas, com as que abriram esta
  private refs = new Set<number>();
  private avisos: string[] = [];
  private console: ConsoleDaPagina;
  private ritmo = new Ritmo();
  private doAgente = false; // o evento de mouse é dele
  private reducao = 0; // 0: ainda sem medida
  private lugar: LugarNavegador | null = null;
  private fotografando = false;
  private pronta: Promise<unknown>;
  private fechada = false;
  /** Quem espera algo desta página para de esperar quando ela se fecha. */
  private fim = new AbortController();
  /** O que está nela é deste computador ou da rede interna; undefined: ainda não abriu nada. */
  private daqui?: boolean;
  /** Uma página nova por ação do agente, ou por clique do dono. */
  private podeAbrir = false;
  /** A página não abriu: o que está ali é o erro. */
  private falhou = false;

  /** mae: a página que abriu esta, com o webContents que o Chromium criou para ela. */
  constructor(
    readonly quem: Quem,
    private o: DonoDaAba,
    private perfil: PerfilDoAgente,
    private mae?: AbaDoAgente,
    adotar?: WebContents,
  ) {
    this.vista = new WebContentsView(adotar ? { webContents: adotar } : { webPreferences: this.preferencias() });
    this.wc = this.vista.webContents;
    this.id = this.wc.id;
    this.quantas = 1 + (mae?.quantas ?? 0);
    this.esperas = new Esperas(this.wc, this, perfil.pedindo);
    this.segredos = new Segredos(mae?.segredos);
    this.console = new ConsoleDaPagina(this.segredos);
    this.assumida = !!mae?.assumida;
    this.daqui = mae?.daqui;
    this.wc.setBackgroundThrottling(false);
    this.wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); // o WebRTC também passa pelo guarda
    const { manda } = this;
    const anotar = (...senha: [string, string, boolean]) => this.assumida && this.segredos.digitando(...senha);
    this.quadros = new Quadros(manda, async s => {
      await espiarSenhas((m, p) => manda(m, p, s || undefined));
      await porTrava(manda, s, !this.assumida);
    });
    this.perfil.paginas.set(this.id, this);
    this.vista.setBackgroundColor('#ffffff');
    this.vista.setVisible(false);
    o.janela.contentView.addChildView(this.vista);
    this.vista.setBounds({ x: 0, y: 0, ...TELA });
    this.ligar();
    this.wc.debugger.on('message', (_e, metodo, p, sessao) => {
      if (metodo.startsWith('Target.')) this.quadros.mensagem(metodo, p, sessao || undefined);
      else if (metodo === 'Runtime.bindingCalled') senhaDigitada(p, anotar);
    });
    this.wc.debugger.attach('1.3');
    // o tamanho e o foco só pegam com uma página de pé. Sem eles, a view que nasce escondida tem 0x0, e o clique é aceito sem
    // fazer nada; e a letra digitada se perde
    const dePe = adotar ? Promise.resolve() : this.perfil.pronto.then(() => this.wc.loadURL('about:blank'));
    this.pronta = dePe.then(async () => {
      await manda('Emulation.setFocusEmulationEnabled', { enabled: true });
      await this.medida(1);
      await this.quadros.ligar();
    });
    this.pronta.catch(() => {}); // quem espera por ela é o primeiro pedido
  }

  private manda: Manda = (metodo, params, sessao) => this.wc.debugger.sendCommand(metodo, params, sessao);

  contar(peso?: number): void {
    if (this.fechada || !this.ritmo.chegou(peso)) return;
    // derrubar antes de fechar cala a página na hora: medido, até metade do tempo preso. Só aqui: na aba do dono não ajudou
    this.wc.removeAllListeners('render-process-gone'); // o recado é o daqui, e não o de página que caiu
    this.wc.forcefullyCrashRenderer();
    this.o.caiu(
      'A página não parava de escrever no console, pedir ou recarregar, o que prenderia o compasso, e a sua aba foi fechada. Não abra de novo: diga ao dono.',
    );
  }

  private preferencias = () => ({ ...preferenciasDoSite(this.perfil.particao), backgroundThrottling: false });

  get dentro(): boolean {
    return !!this.daqui;
  }

  /** Não há página, nem a de antes para voltar. */
  get vazia(): boolean {
    return !this.url && !this.mae;
  }

  get titulo(): string {
    return this.segredos.curto(this.wc.isDestroyed() ? '' : this.wc.getTitle(), MAX_LETRAS);
  }

  get url(): string {
    const url = this.wc.isDestroyed() ? '' : this.wc.getURL();
    return url === 'about:blank' ? '' : this.segredos.limpar(enderecoLimpo(url));
  }

  /** O Chromium não abre https com certificado inválido, a não ser o que o perfil aceita neste computador. */
  private get conexao(): AbaDeAgente['conexao'] {
    if (this.falhou) return 'falhou';
    const url = this.wc.isDestroyed() ? '' : this.wc.mainFrame.url;
    if (!/^https?:/.test(url) || url !== this.wc.getURL()) return undefined; // a que está abrindo ainda não chegou
    if (url.startsWith('http:')) return 'comum';
    return this.perfil.certificadoRuim(url) ? 'insegura' : 'segura';
  }

  // ---------- a view ----------

  private ligar(): void {
    const { wc } = this;
    ligarPerguntas(
      this,
      wc,
      aviso => this.avisar(aviso),
      () => {
        if (this.pergunta) this.esperas.perguntou();
        this.o.mudou();
      },
    );
    limitarPagina(wc, aviso => this.avisar(aviso));
    vigiar(wc, peso => this.contar(peso));
    // o perfil já barra; aqui, antes de sair, para um link não trocar a página do agente por uma de erro
    wc.on('will-frame-navigate', d => {
      const motivo = this.perfil.recusaJa(d.url);
      const leva = d.isMainFrame && !this.daqui && this.perfil.deDentro(d.url);
      if (!motivo && !leva) return;
      d.preventDefault();
      this.avisar(motivo ? `Bloqueado: ${URL.parse(d.url)?.host}: ${motivo}.` : naoLeva(d.url));
    });
    this.ligarJanelas();
    wc.on('did-navigate', (_e, url) => {
      const emBranco = url === 'about:blank';
      const daqui = emBranco ? this.mae && this.daqui : this.perfil.deDentro(url);
      // "voltar" e "avançar" não dizem quem pediu: um site de fora voltaria à página daqui que veio antes dele
      if (daqui !== this.daqui) wc.navigationHistory.clear();
      this.daqui = daqui;
      this.falhou = false;
      this.refs.clear();
      this.segredos.paginaNova();
      this.o.mudou();
    });
    // o pedido foi conferido na ida, e o dono pode ter mudado a escolha com a página a caminho
    wc.on('did-frame-navigate', (_e, url, _c, _t, principal) => {
      const conferir = this.perfil.recusa(url, principal ? 'mainFrame' : 'subFrame');
      conferir.then(motivo => motivo && !this.fechada && this.o.foraDoAlcance()).catch(() => {});
    });
    wc.on('did-fail-load', (_e, codigo, _d, _u, principal) => {
      this.falhou ||= principal && codigo !== -3;
      this.o.mudou();
    });
    wc.on('page-title-updated', () => this.o.mudou());
    wc.on('console-message', e => {
      if (this.assumida) return; // o que a página diz enquanto o dono mexe não é guardado para o agente
      this.console.chegou(e.level, e.message);
    });
    // sem assumir, o dono só assiste: o teclado dele nem passa por aqui, e o clique não o traz, que voltaria ao terminal
    wc.on('before-mouse-event', (e, m) => {
      if (this.assumida && m.type === 'mouseDown') this.podeAbrir = true;
      if (!this.doAgente && !this.assumida) e.preventDefault();
    });
    // as teclas do agente não passam por este evento
    wc.on('before-input-event', (e, t) => {
      const para = this.assumida ? doApp(t) : null;
      if (this.assumida && !para) return void (this.podeAbrir = true);
      e.preventDefault();
      if (para && t.type === 'keyDown' && !t.isAutoRepeat) this.o.atalho(para, t);
    });
    wc.on('focus', () => {
      if (!this.assumida || !this.lugar) return void setImmediate(() => this.fechada || this.o.devolverTeclado());
      this.comTeclado = true;
      this.o.entrou();
    });
    wc.on('render-process-gone', () => this.acabou('A página que se abriu travou ou caiu.'));
    wc.on('destroyed', () => this.acabou('')); // ela mesma se fechou (window.close)
  }

  /** window.open e link de nova janela: a página nova passa a ser a da aba, ligada a esta, de que o popup de login precisa. */
  private ligarJanelas(): void {
    this.wc.setWindowOpenHandler(({ url }) => {
      const nao = (motivo: string) => {
        this.avisar(motivo);
        return { action: 'deny' as const };
      };
      const recusa = this.perfil.recusaJanela(url, this.dentro);
      if (recusa) return nao(recusa);
      if (!this.podeAbrir || this.o.atual() !== this)
        return nao(
          `A página quis abrir outra sozinha, e o compasso não deixou: ${url}. Para vê-la, abra esse endereço.`,
        );
      if (this.quantas >= MAX_PAGINAS)
        return nao(`Já há ${MAX_PAGINAS} páginas abertas uma da outra. Use o passo voltar.`);
      this.podeAbrir = false;
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: this.preferencias() },
        createWindow: opcoes => {
          const { webContents } = opcoes as { webContents?: WebContents };
          const nova = new AbaDoAgente(this.quem, this.o, this.perfil, this, webContents);
          this.o.aFrente(nova);
          return nova.wc;
        },
      };
    });
  }

  /** Esta página acabou por conta própria: volta a de antes, se há. */
  private acabou(aviso: string): void {
    if (this.fechada) return;
    const naVez = this.o.atual() === this;
    this.largar();
    let antes = this.mae;
    while (antes?.fechada) antes = antes.mae;
    if (!naVez) return;
    if (!antes) return this.o.caiu();
    if (aviso) antes.avisar(aviso);
    this.o.aFrente(antes);
  }

  avisar(texto: string): void {
    const aviso = texto.slice(0, MAX_GUARDADAS);
    if (!this.avisos.includes(aviso)) this.avisos = [...this.avisos, aviso].slice(-5);
    if (this.assumida) this.o.mudou(); // o que foi negado ao dono aparece na tela dele
  }

  // ---------- o dono no controle ----------

  /** Os avisos do agente, guardados enquanto a vez é do dono. */
  private guardados: string[] = [];

  /**
   * De quem é a vez, nesta e nas que a abriram. Na ida, anota as senhas que já estão na página; na volta, as que ficaram. O que
   * se negou ao dono é dele, e não chega ao agente.
   */
  passar(aoDono: boolean): void {
    this.mae?.passar(aoDono);
    if (aoDono === this.assumida) return;
    this.assumida = aoDono;
    [this.avisos, this.guardados] = aoDono ? [[], this.avisos] : [this.guardados, []];
    if (!this.fechada) void this.observar(AbortSignal.timeout(PRAZO_MS)).catch(() => {});
    const sessoes = ['', ...this.quadros.lista().map(q => q.sessao)];
    if (!this.fechada) void travar(this.manda, sessoes, !aoDono).catch(() => {});
    if (!aoDono) this.largarTeclado();
  }

  /** Leva o teclado do dono à página assumida. */
  entrar(): void {
    if (this.assumida && this.lugar && !this.fechada) this.wc.focus();
  }

  private largarTeclado(): void {
    if (!this.comTeclado) return;
    this.comTeclado = false;
    this.o.devolverTeclado();
  }

  /** O que o painel mostra ao dono de uma aba que está com ele. */
  doDono(): Pick<AbaDeAgente, 'assumida' | 'pergunta' | 'avisos' | 'conexao'> {
    const p = this.pergunta;
    if (!this.assumida) return { assumida: false, conexao: this.conexao };
    return {
      assumida: true,
      conexao: this.conexao,
      pergunta: p && { id: p.id, texto: this.segredos.curto(p.texto, 900), sim: p.sim, nao: p.nao },
      avisos: this.curtas(this.avisos, MAX_AVISO),
    };
  }

  responder(id: number, sim: boolean): void {
    if (this.assumida && this.pergunta?.id === id) this.pergunta.responder(sim);
  }

  /**
   * Mostra a página inteira, reduzida, dentro do lugar; null: escondida, e o agente segue igual. Durante uma foto, só depois
   * dela: a imagem sai na escala em que a página está, e o que cobre a senha cairia fora do lugar.
   */
  colocar(lugar: LugarNavegador | null): void {
    this.lugar = lugar;
    if (!lugar) this.largarTeclado(); // o teclado não fica numa página que sumiu
    if (!this.fotografando) void this.arrumar(lugar).catch(() => {});
  }

  private async arrumar(lugar: LugarNavegador | null): Promise<void> {
    if (this.fechada) return;
    const escala = lugar ? Math.min(1, lugar.width / TELA.width, lugar.height / TELA.height) : 1;
    const [width, height] = [Math.floor(TELA.width * escala), Math.floor(TELA.height * escala)];
    if (lugar) this.o.janela.contentView.addChildView(this.vista); // por cima das outras
    this.vista.setBounds({ x: lugar?.x ?? 0, y: lugar?.y ?? 0, width, height });
    this.vista.setVisible(!!lugar);
    await this.pronta;
    await this.medida(escala);
  }

  /** Sem mexer na escala do monitor (0): em 1, a página enche a view, e a imagem dela é a página inteira. */
  private async medida(escala: number): Promise<void> {
    if (this.fechada || escala === this.reducao) return;
    this.reducao = escala;
    const o = { ...TELA, deviceScaleFactor: 0, mobile: false, scale: escala };
    await this.wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', o);
  }

  /** Solta a view e o processo desta página. */
  private largar(): void {
    if (this.fechada) return;
    this.fechada = true;
    this.pergunta?.responder(false);
    this.perfil.paginas.delete(this.id);
    this.fim.abort(new Recusa('a página se fechou. Leia de novo para ver a que está na sua aba'));
    this.largarTeclado();
    if (!this.o.janela.isDestroyed()) this.o.janela.contentView.removeChildView(this.vista);
    if (!this.wc.isDestroyed()) this.wc.close();
  }

  /** Acaba a aba, com as páginas que abriram esta; a promessa é a dos dados apagados. */
  fechar(): Promise<unknown> {
    this.largar();
    return this.mae ? this.mae.fechar() : this.perfil.fechar();
  }

  /** O dono mudou aonde os agentes vão, e o que está aberto aqui, ou num quadro, já não pode. */
  proibidaAgora(): boolean {
    if (this.mae?.proibidaAgora()) return true;
    const quadros = this.fechada ? [] : this.wc.mainFrame.framesInSubtree;
    return quadros.some(f => !!this.perfil.recusaJa(f.url));
  }

  // ---------- com prazo ----------

  /** O que para tudo: o corte de quem pediu, o prazo e a página que se fecha. */
  private sinal(corte: AbortSignal): AbortSignal {
    return AbortSignal.any([corte, this.fim.signal, AbortSignal.timeout(PRAZO_MS)]);
  }

  private cdp(sinal: AbortSignal): Cdp {
    const manda = <T>(metodo: string, params?: object, sessao?: string) => {
      sinal.throwIfAborted();
      if (!this.wc.debugger.isAttached()) this.wc.debugger.attach('1.3');
      return ate(this.wc.debugger.sendCommand(metodo, params, sessao) as Promise<T>, sinal);
    };
    return comCorte(this.quadros.cdp(manda), sinal);
  }

  // ---------- os pedidos ----------

  async abrir(texto: string, corte: AbortSignal): Promise<RespostaAgente> {
    const r = enderecoDoAgente(texto, ipsDaqui(), this.perfil.portas);
    if ('recusa' in r) throw new Recusa(r.recusa);
    const sinal = this.sinal(corte);
    await ate(this.pronta, sinal, PRAZO_MS);
    const motivo = await ate(this.perfil.recusa(r.url, 'mainFrame'), sinal, PRAZO_MS);
    if (motivo) throw new Recusa(`${motivo[0].toUpperCase()}${motivo.slice(1)}.`);
    let erro = 0;
    let status = 0;
    const falhou = (_e: unknown, codigo: number, _d: string, url: string, principal: boolean) => {
      if (principal && codigo !== -3) erro = this.perfil.erro(codigo, url);
    };
    const abriu = (_e: unknown, _u: string, codigo: number) => (status = codigo);
    this.wc.on('did-fail-load', falhou);
    this.wc.on('did-navigate', abriu);
    const carga = () => {
      this.esperas.usavel = 0;
      return this.wc.loadURL(r.url).catch(() => {}); // a falha chega pelo did-fail-load
    };
    // o agente responde "Sair" antes de o Chromium acabar de desfazer a primeira tentativa, que levaria a segunda junto
    const vez = AbortSignal.timeout(PRAZO_MS);
    const desfez = () => this.esperas.carregou(vez, COMANDO_MS, false).then(() => dorme(100, vez));
    this.tentou = () => void (this.esperas.saindo = desfez().then(carga));
    this.perfil.abrindoDentro = this.perfil.deDentro(r.url);
    try {
      await Promise.race([carga(), dorme(50, sinal)]);
      await this.esperas.carregou(sinal, CARGA_MS);
      if (!this.pergunta && !erro && this.esperas.usavel) await this.esperas.assentar(sinal);
    } finally {
      this.perfil.abrindoDentro = false;
      if (!this.wc.isDestroyed()) {
        this.wc.removeListener('did-fail-load', falhou);
        this.wc.removeListener('did-navigate', abriu);
      }
    }
    if (erro === -20)
      return this.montar('Não abri: a página mandou para um endereço que o navegador não abre (abaixo).');
    if (erro) throw new Recusa(erroDeCarga(erro));
    if (this.pergunta) return this.montar('A página está perguntando algo.');
    if (!this.esperas.usavel)
      return this.montar('O site ainda não respondeu. Espere um pouco e leia, ou abra outro endereço.');
    await this.observar(sinal);
    return this.montar(abriuAssim(status, this.wc.isLoadingMainFrame()));
  }

  private async observar(sinal: AbortSignal): Promise<Vista> {
    const v = await olhar(this.cdp(sinal), this.quadros, sinal);
    this.segredos.observar(v.principal);
    for (const q of v.quadros) if (q.foto) this.segredos.observar(q.foto);
    return v;
  }

  private no(ref: unknown): number | undefined {
    if (ref === undefined || ref === '') return undefined;
    const no = noDe(ref);
    if (!this.refs.has(no)) throw new Recusa('esse código não é da página de agora. Leia de novo');
    return no;
  }

  private aberta(): void {
    if (this.vazia) throw new Recusa('Não há página aberta na sua aba. Abra uma com c-browser-open.');
  }

  private async texto(modo: string, no: number | undefined, max: number, sinal: AbortSignal): Promise<string> {
    if (this.pergunta) return ''; // parada na pergunta, a página não responde
    const v = await this.observar(sinal);
    const { linhas, refs } = escrever(await trazer(this.cdp(sinal), v, no, sinal), this.segredos, {
      soAcoes: modo === 'acoes',
      no,
    });
    for (const r of refs) this.refs.add(r);
    return caber(linhas, max) || '(a página não tem texto)';
  }

  async ler(a: Args, corte: AbortSignal): Promise<RespostaAgente> {
    this.aberta();
    const sinal = this.sinal(corte);
    const max = Number(a.max) || PADRAO_LETRAS;
    if (a.modo === 'console') return this.montar('', caber(this.console.ler(), max) || '(o console está vazio)');
    if (a.modo === 'cofre' && this.o.cofre)
      return this.montar(await this.o.cofre.servem(this.wc.mainFrame.framesInSubtree.map(f => f.origin)));
    if (a.modo === 'rede')
      return this.montar('', caber(this.curtas(this.perfil.rede), max) || '(nenhum pedido de rede)');
    return this.montar('', await this.texto(String(a.modo ?? 'texto'), this.no(a.ref), max, sinal));
  }

  async agir(a: Args, corte: AbortSignal): Promise<RespostaAgente> {
    this.aberta();
    const prazo = AbortSignal.timeout(PRAZO_MS);
    const sinal = this.sinal(corte);
    const mesa: Mesa = {
      cdp: this.cdp(sinal),
      segredos: this.segredos,
      cofre: this.o.cofre,
      no: ref => this.no(ref)!,
      escala: () => this.reducao,
      comMouse: async f => {
        this.doAgente = true;
        try {
          return await f();
        } finally {
          this.doAgente = false;
        }
      },
      pergunta: () => this.pergunta,
      ouPergunta: f => this.esperas.ouPergunta(f),
      observar: async () => {
        this.podeAbrir = true; // a cada passo
        await this.observar(sinal);
      },
      assentar: () => this.esperas.assentar(sinal),
      dorme: ms => dorme(ms, sinal),
      quadros: () => [0, ...this.quadros.lista().map(q => q.n)],
      mostrar: no => {
        this.refs.add(no);
        return codigoDe(no);
      },
      trocou: () => this.o.atual() !== this,
      voltar: () => this.voltar(),
    };
    this.console.errosNovos = 0;
    const r = await agir(mesa, Array.isArray(a.passos) ? (a.passos as Passo[]) : [], () => prazo.aborted);
    this.podeAbrir = false;
    corte.throwIfAborted();
    const topo = this.o.atual();
    if (topo && topo !== this)
      return topo.assumirVez(r, topo.mae === this, String(a.ler ?? ''), AbortSignal.any([corte, prazo]));
    const depois = a.ler && !prazo.aborted ? await this.texto(String(a.ler), undefined, PADRAO_LETRAS, sinal) : '';
    return this.montar(r.texto, ...r.pagina, this.console.erros(), depois);
  }

  /** O fim de uma ação que mudou de página: a resposta é desta, que ficou na aba. nova: a ação a abriu. */
  private async assumirVez(r: Awaited<ReturnType<typeof agir>>, nova: boolean, ler: string, corte: AbortSignal) {
    const sinal = this.sinal(corte);
    if (nova) {
      await ate(this.pronta, sinal, CARGA_MS);
      await this.esperas.assentar(sinal);
      await this.observar(sinal);
    }
    const o = nova
      ? 'Abriu-se outra página, e agora é ela que está na sua aba. O passo voltar a fecha e traz a de antes.'
      : 'A página se fechou, e a sua aba voltou à de antes.';
    return this.montar(
      `${r.texto}\n${o}`,
      ...r.pagina,
      ler ? await this.texto(ler, undefined, PADRAO_LETRAS, sinal) : '',
    );
  }

  private async voltar(): Promise<string> {
    if (this.mae) {
      this.acabou('');
      return 'fechei esta página';
    }
    const { navigationHistory } = this.wc;
    if (!navigationHistory.canGoBack()) throw new Recusa('não há página de antes para voltar. Abra o endereço');
    this.esperas.usavel = 0;
    this.tentou = () => navigationHistory.goBack();
    this.tentou();
    return 'voltei uma página';
  }

  async foto(a: Args, corte: AbortSignal): Promise<RespostaAgente> {
    this.aberta();
    if (this.pergunta) return this.montar('Não fotografei: a página está perguntando algo. Responda antes.');
    const sinal = this.sinal(corte);
    const cdp = this.cdp(sinal);
    const no = this.no(a.ref);
    if (no !== undefined) await cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId: no }).catch(() => {});
    this.fotografando = true;
    try {
      await ate(this.arrumar(null), sinal);
      const imagem = await fotografar({
        cdp,
        no,
        escala: Number(a.escala) || 1,
        capturar: () => ate(this.wc.capturePage(), sinal),
        dorme: ms => dorme(ms, sinal),
        aCobrir: async () => {
          const v = await this.observar(sinal);
          // o quadro que não deu para ler sai coberto inteiro: não se sabe se há senha nele
          const nos = v.quadros.flatMap(q => (q.foto ? this.segredos.aCobrir(q.foto) : q.robo ? [] : [q.dono]));
          return [...this.segredos.aCobrir(v.principal), ...nos];
        },
      });
      return { ...this.montar('Foto da sua aba.'), imagem: imagem.toJPEG(70).toString('base64') };
    } finally {
      this.fotografando = false;
      this.colocar(this.lugar);
    }
  }

  private curtas(linhas: string[], max = MAX_LETRAS): string[] {
    return linhas.map(l => this.segredos.curto(l, max));
  }

  /** O que vai ao agente: as palavras do compasso e, à parte, o que é da página, com o que ela perguntou e o que foi negado. */
  private montar(texto: string, ...partes: string[]): RespostaAgente {
    const onde = [this.titulo, this.url].filter(Boolean).join(' — ');
    const pergunta =
      this.pergunta &&
      `A página pergunta (${this.pergunta.nao ? 'sim ou não' : 'só para ler; responda sim'}): ${this.segredos.curto(this.pergunta.texto, 900)}`; // chega cortada em 1000
    const pagina = [onde, pergunta, ...this.curtas(this.avisos, MAX_AVISO), ...partes].filter(Boolean).join('\n');
    this.avisos = [];
    const responda = this.pergunta ? 'Ela está parada, esperando a resposta: use o passo responder.' : '';
    return { texto: [texto, responda].filter(Boolean).join('\n'), pagina: this.segredos.limpar(pagina) };
  }
}
