// A aba de um agente: uma página só dele, num perfil em memória que some com ela, sem os logins do dono. Fica escondida e
// funciona mesmo com o painel fechado ou a janela minimizada. Quem a comanda é o Chromium DevTools Protocol só desta página,
// sem porta aberta. O dono pode ver; o mouse e o teclado dele só chegam a ela enquanto ele a assume (navegador-assumido.ts).
import { app, nativeImage, session, WebContentsView } from 'electron';
import type { BrowserWindow, Input, NativeImage, Session, WebContents } from 'electron';
import { networkInterfaces } from 'os';
import type { LugarNavegador } from '../comum/navegador';
import type { AbaDeAgente } from '../comum/navegador-agentes';
import { agir, type Mesa, type Passo } from './navegador-agir';
import { doApp, espiarSenhas, type ParaOApp } from './navegador-assumido';
import { caber, comCorte, escrever, instantaneo, PADRAO_LETRAS, trazer, type Cdp } from './navegador-ler';
import { ligarPerguntas, type Perguntas } from './navegador-perguntas';
import { type Args, PRAZO_MS, type Quem, Recusa, type RespostaAgente } from './navegador-pedidos';
import { agente, enderecoDoAgente, erroDeCarga, foraDaqui, particaoDe, portasDoCompasso } from './navegador-regras';
import { type Instantaneo, Segredos } from './navegador-segredos';
import { limitarPagina, preferenciasDoSite, proteger } from './navegador-sessao';

/** O tamanho da página para o agente, esteja o dono vendo ou não: à vista, ela só é reduzida. */
const TELA = { width: 1280, height: 800 };
const COMANDO_MS = 8000;
const CARGA_MS = 20_000;
/** Depois de uma ação: quanto esperar pelas respostas que ela pediu. */
const ASSENTAR_MS = 1500;
const MAX_LINHAS = 50; // de console e de rede
const MAX_LETRAS = 300; // de um aviso ou uma linha: o texto vem da página
const MAX_GUARDADAS = 3000; // idem, na memória: o corte de verdade é na saída, depois de tirar as senhas

const ipsDaqui = () =>
  Object.values(networkInterfaces()).flatMap(l => (l ?? []).map(i => i.address.split('%')[0].toLowerCase()));

interface Opcoes {
  janela: BrowserWindow;
  ws: string;
  porta: number;
  /** Põe o teclado onde o dono o deixou, fora desta página. */
  devolverTeclado(): void;
  /** O dono pôs o teclado nesta página, que ele assumiu. */
  entrou(): void;
  /** Na página assumida, ele teclou o que é do app. */
  atalho(para: ParaOApp, t: Input): void;
  /** Algo que a tela mostra mudou. */
  mudou(): void;
  /** A página caiu: a aba não serve mais. */
  caiu(): void;
}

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
  private sessao: Session;
  private soltar: () => void;
  private segredos = new Segredos();
  private refs = new Set<number>();
  private avisos: string[] = [];
  private console: string[] = [];
  private errosNovos = 0;
  private rede: string[] = [];
  private pedindo = new Map<number, number>(); // requisição → quando saiu
  private aoPerguntar = new Set<() => void>();
  private doAgente = false; // o evento de mouse é dele
  private reducao = 0; // 0: ainda sem medida
  private lugar: LugarNavegador | null = null;
  private fotografando = false;
  private pronta: Promise<unknown>;
  private fechada = false;
  /** O "Sair" que ainda está abrindo a outra página. */
  private saindo: Promise<unknown> = Promise.resolve();

  constructor(
    readonly quem: Quem,
    private o: Opcoes,
  ) {
    // o nome se repete a cada abertura, e por isso fechar() apaga tudo antes da próxima (navegador-agentes.ts)
    const particao = `${particaoDe(o.ws).replace('persist:', '')}-agente-${quem.agente}`; // sem persist: só na memória
    this.sessao = session.fromPartition(particao);
    this.soltar = proteger(this.sessao, {
      portas: portasDoCompasso(o.porta),
      agente: agente(app.userAgentFallback),
      avisar: (_wc, aviso) => this.avisar(aviso),
      certificadoAceito: () => {},
      recusa: (url, tipo) => foraDaqui(url, tipo, ipsDaqui()),
      baixou: item => {
        this.avisar(`A página quis baixar "${item.getFilename()}", e o compasso não deixou.`);
        return false;
      },
    });
    this.vista = new WebContentsView({
      webPreferences: { ...preferenciasDoSite(particao), backgroundThrottling: false },
    });
    this.wc = this.vista.webContents;
    this.vista.setBackgroundColor('#ffffff');
    this.vista.setVisible(false);
    o.janela.contentView.addChildView(this.vista);
    this.vista.setBounds({ x: 0, y: 0, ...TELA });
    this.ligar();
    this.ouvirRede();
    this.wc.debugger.attach('1.3');
    // o tamanho e o foco só pegam com uma página de pé. Sem eles, a view que nasce escondida tem 0x0, e o clique é aceito sem
    // fazer nada; e a letra digitada se perde
    this.pronta = this.wc.loadURL('about:blank').then(async () => {
      await this.wc.debugger.sendCommand('DOM.enable');
      await this.wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      await this.medida(1);
      await espiarSenhas(this.wc, (...senha) => this.assumida && this.segredos.digitando(...senha));
    });
    this.pronta.catch(() => {}); // quem espera por ela é o primeiro pedido
  }

  get titulo(): string {
    return this.segredos.curto(this.wc.isDestroyed() ? '' : this.wc.getTitle(), MAX_LETRAS);
  }

  get url(): string {
    const url = this.wc.isDestroyed() ? '' : this.wc.getURL();
    return url === 'about:blank' ? '' : this.segredos.limpar(url);
  }

  // ---------- a view ----------

  private ligar(): void {
    const { wc } = this;
    ligarPerguntas(
      this,
      wc,
      aviso => this.avisar(aviso),
      () => {
        if (this.pergunta) for (const f of [...this.aoPerguntar]) f();
        this.o.mudou();
      },
    );
    limitarPagina(wc, aviso => this.avisar(aviso));
    // o perfil já barra; aqui, antes de sair, para um link não trocar a página do agente por uma de erro
    wc.on('will-frame-navigate', d => {
      const motivo = foraDaqui(d.url, 'mainFrame', ipsDaqui());
      if (!motivo) return;
      d.preventDefault();
      this.avisar(`Bloqueado: ${motivo}.`);
    });
    wc.setWindowOpenHandler(({ url }) => {
      this.avisar(`A página quis abrir outra janela, e o compasso não deixou: ${url}. Para vê-la, abra esse endereço.`);
      return { action: 'deny' };
    });
    wc.on('did-navigate', () => {
      this.refs.clear();
      this.segredos.paginaNova();
      this.o.mudou();
    });
    wc.on('page-title-updated', () => this.o.mudou());
    wc.on('console-message', e => {
      if (this.assumida) return; // o que a página diz enquanto o dono mexe não é guardado para o agente
      const nivel = { error: 'erro', warning: 'aviso' }[e.level as string] ?? 'log';
      if (nivel === 'erro') this.errosNovos++;
      this.console = [...this.console, `${nivel}: ${e.message.slice(0, MAX_GUARDADAS)}`].slice(-MAX_LINHAS);
    });
    // sem assumir, o dono só assiste: o teclado dele nem passa por aqui, e o clique não o traz, que voltaria ao terminal
    wc.on('before-mouse-event', e => this.doAgente || this.assumida || e.preventDefault());
    // as teclas do agente não passam por este evento
    wc.on('before-input-event', (e, t) => {
      const para = this.assumida ? doApp(t) : null;
      if (this.assumida && !para) return;
      e.preventDefault();
      if (para && t.type === 'keyDown' && !t.isAutoRepeat) this.o.atalho(para, t);
    });
    wc.on('focus', () => {
      if (!this.assumida || !this.lugar) return void setImmediate(() => this.fechada || this.o.devolverTeclado());
      this.comTeclado = true;
      this.o.entrou();
    });
    wc.on('render-process-gone', () => this.fechada || this.o.caiu());
  }

  private ouvirRede(): void {
    const { webRequest } = this.sessao;
    webRequest.onSendHeaders(d => void this.pedindo.set(d.id, Date.now()));
    const acabou = (d: { id: number; method: string; url: string }, fim: string) => {
      const desde = this.pedindo.get(d.id);
      this.pedindo.delete(d.id);
      if (this.assumida) return; // como o console: o que o dono envia não vai na lista de rede
      const tempo = desde ? `${Date.now() - desde} ms ` : '';
      const linha = `${d.method} ${fim} ${tempo}${d.url.slice(0, MAX_GUARDADAS)}`;
      this.rede = [...this.rede, linha].slice(-MAX_LINHAS);
    };
    webRequest.onCompleted(d => acabou(d, String(d.statusCode)));
    webRequest.onErrorOccurred(d => acabou(d, `falhou (${d.error})`));
  }

  private avisar(texto: string): void {
    const aviso = texto.slice(0, MAX_GUARDADAS);
    if (!this.avisos.includes(aviso)) this.avisos = [...this.avisos, aviso].slice(-5);
    if (this.assumida) this.o.mudou(); // o que foi negado ao dono aparece na tela dele
  }

  // ---------- o dono no controle ----------

  /** Os avisos do agente, guardados enquanto a vez é do dono. */
  private guardados: string[] = [];

  /**
   * De quem é a vez. Na ida, anota as senhas que já estão na página; na volta, as que ficaram. O que se negou ao dono é dele, e
   * não chega ao agente.
   */
  passar(aoDono: boolean): void {
    if (aoDono === this.assumida) return;
    this.assumida = aoDono;
    [this.avisos, this.guardados] = aoDono ? [[], this.avisos] : [this.guardados, []];
    void this.observar(AbortSignal.timeout(PRAZO_MS)).catch(() => {});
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
  doDono(): Pick<AbaDeAgente, 'assumida' | 'pergunta' | 'avisos'> {
    const p = this.pergunta;
    if (!this.assumida) return { assumida: false };
    return {
      assumida: true,
      pergunta: p && { id: p.id, texto: this.segredos.curto(p.texto, 900), sim: p.sim, nao: p.nao },
      avisos: this.curtas(this.avisos),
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

  /** Acaba a página; a promessa é a dos dados apagados. */
  fechar(): Promise<unknown> {
    if (this.fechada) return Promise.resolve();
    this.fechada = true;
    this.pergunta?.responder(false);
    this.soltar();
    if (!this.o.janela.isDestroyed()) this.o.janela.contentView.removeChildView(this.vista);
    if (!this.wc.isDestroyed()) this.wc.close();
    const { sessao } = this;
    return Promise.allSettled([sessao.clearStorageData(), sessao.clearCache(), sessao.clearAuthCache()]);
  }

  // ---------- com prazo ----------

  /** f, ou o motivo de parar antes: o corte, o fim do prazo do pedido ou, em ms, uma página que não responde. */
  private ate<T>(f: Promise<T>, sinal: AbortSignal, ms = COMANDO_MS): Promise<T> {
    return new Promise<T>((ok, erro) => {
      const parar = () => fim(() => erro(sinal.reason as Error));
      const relogio = setTimeout(
        () => fim(() => erro(new Recusa('a página não está respondendo. Se ela travou, feche e abra de novo'))),
        ms,
      );
      const fim = (f: () => void) => {
        clearTimeout(relogio);
        sinal.removeEventListener('abort', parar);
        f();
      };
      if (sinal.aborted) return parar();
      sinal.addEventListener('abort', parar);
      f.then(
        v => fim(() => ok(v)),
        e => fim(() => erro(e as Error)),
      );
    });
  }

  private cdp(sinal: AbortSignal): Cdp {
    return comCorte(<T>(metodo: string, params?: object) => {
      if (!this.wc.debugger.isAttached()) this.wc.debugger.attach('1.3');
      return this.ate(this.wc.debugger.sendCommand(metodo, params) as Promise<T>, sinal);
    }, sinal);
  }

  /** Resolve quando a página pergunta algo; soltar evita que o ouvinte fique. */
  private perguntou(): { chegou: Promise<void>; soltar(): void } {
    let soltar = () => {};
    const chegou = new Promise<void>(ok => {
      if (this.pergunta) return ok();
      this.aoPerguntar.add(ok);
      soltar = () => void this.aoPerguntar.delete(ok);
    });
    return { chegou, soltar };
  }

  private async ouPergunta(f: Promise<unknown>): Promise<void> {
    const q = this.perguntou();
    f.catch(() => {}); // com a pergunta aberta, ele acaba depois, sem ninguém olhando
    try {
      await Promise.race([f, q.chegou]);
    } finally {
      q.soltar();
    }
  }

  private dorme(ms: number, sinal: AbortSignal): Promise<void> {
    return this.ate(new Promise<void>(ok => setTimeout(ok, ms)), sinal, ms + COMANDO_MS);
  }

  /** Espera a página que está carregando, até ms, ou uma pergunta. */
  private carregou(sinal: AbortSignal, ms: number, comPergunta = true): Promise<void> {
    if (!this.wc.isLoadingMainFrame()) return Promise.resolve();
    let parou = () => {};
    const fim = new Promise<void>(ok => (parou = ok));
    this.wc.once('did-stop-loading', parou);
    const teto = setTimeout(parou, ms);
    const espera = this.ate(fim, sinal, ms + COMANDO_MS);
    return (comPergunta ? this.ouPergunta(espera) : espera).finally(() => {
      clearTimeout(teto);
      this.wc.removeListener('did-stop-loading', parou);
    });
  }

  private async assentar(sinal: AbortSignal): Promise<void> {
    await this.ouPergunta(this.ate(this.saindo, sinal, CARGA_MS));
    await this.dorme(60, sinal);
    await this.carregou(sinal, CARGA_MS);
    // o que a ação pediu ao servidor da página; a conexão que nunca acaba não segura
    const desde = Date.now();
    const novas = () => [...this.pedindo.values()].some(t => desde - t < ASSENTAR_MS);
    while (novas() && !this.pergunta && Date.now() - desde < ASSENTAR_MS) await this.dorme(50, sinal);
  }

  // ---------- os pedidos ----------

  async abrir(texto: string, corte: AbortSignal): Promise<RespostaAgente> {
    const r = enderecoDoAgente(texto, ipsDaqui(), portasDoCompasso(this.o.porta));
    if ('recusa' in r) throw new Recusa(r.recusa);
    const sinal = AbortSignal.any([corte, AbortSignal.timeout(PRAZO_MS)]);
    await this.ate(this.pronta, sinal);
    let erro = 0;
    let status = 0;
    const falhou = (_e: unknown, codigo: number, _d: string, _u: string, principal: boolean) => {
      if (principal && codigo !== -3) erro = codigo;
    };
    const abriu = (_e: unknown, _u: string, codigo: number) => (status = codigo);
    this.wc.on('did-fail-load', falhou);
    this.wc.on('did-navigate', abriu);
    const carga = () => this.wc.loadURL(r.url).catch(() => {}); // a falha chega pelo did-fail-load
    // o agente responde "Sair" antes de o Chromium acabar de desfazer a primeira tentativa, que levaria a segunda junto
    const vez = AbortSignal.timeout(PRAZO_MS);
    const desfez = () => this.carregou(vez, COMANDO_MS, false).then(() => this.dorme(100, vez));
    this.tentou = () => void (this.saindo = desfez().then(carga));
    try {
      await this.ouPergunta(this.ate(carga(), sinal, CARGA_MS));
      if (!this.pergunta && !erro) await this.assentar(sinal);
    } catch (e) {
      if (corte.aborted || !this.wc.isLoadingMainFrame()) throw e;
      return this.montar('A página começou a abrir, e ainda não acabou de carregar. Leia para ver o que já há.');
    } finally {
      this.wc.removeListener('did-fail-load', falhou);
      this.wc.removeListener('did-navigate', abriu);
    }
    if (erro === -20)
      return this.montar('Não abri: a página mandou para um endereço que o navegador não abre (abaixo).');
    if (erro) throw new Recusa(erroDeCarga(erro));
    if (this.pergunta) return this.montar('A página está perguntando algo.');
    await this.observar(sinal);
    return this.montar(`Abri${status >= 400 ? `, e o servidor respondeu com erro ${status}` : ''}.`);
  }

  private async observar(sinal: AbortSignal): Promise<Instantaneo> {
    const s = await instantaneo(this.cdp(sinal));
    this.segredos.observar(s);
    return s;
  }

  private no(ref: unknown): number | undefined {
    if (ref === undefined || ref === '') return undefined;
    const no = Number(/^e(\d+)$/.exec(String(ref))?.[1]);
    if (!this.refs.has(no)) throw new Recusa('esse código não é da página de agora. Leia de novo');
    return no;
  }

  private aberta(): void {
    if (!this.url) throw new Recusa('Não há página aberta na sua aba. Abra uma com c-browser-open.');
  }

  private async texto(modo: string, no: number | undefined, max: number, sinal: AbortSignal): Promise<string> {
    if (this.pergunta) return ''; // parada na pergunta, a página não responde
    const s = await this.observar(sinal);
    const { linhas, refs } = escrever(await trazer(this.cdp(sinal), s), this.segredos, {
      soAcoes: modo === 'acoes',
      no,
    });
    for (const r of refs) this.refs.add(r);
    return caber(linhas, max) || '(a página não tem texto)';
  }

  async ler(a: Args, corte: AbortSignal): Promise<RespostaAgente> {
    this.aberta();
    const sinal = AbortSignal.any([corte, AbortSignal.timeout(PRAZO_MS)]);
    const max = Number(a.max) || PADRAO_LETRAS;
    if (a.modo === 'console') return this.montar('', caber(this.curtas(this.console), max) || '(o console está vazio)');
    if (a.modo === 'rede') return this.montar('', caber(this.curtas(this.rede), max) || '(nenhum pedido de rede)');
    return this.montar('', await this.texto(String(a.modo ?? 'texto'), this.no(a.ref), max, sinal));
  }

  async agir(a: Args, corte: AbortSignal): Promise<RespostaAgente> {
    this.aberta();
    const prazo = AbortSignal.timeout(PRAZO_MS);
    const sinal = AbortSignal.any([corte, prazo]);
    const mesa: Mesa = {
      cdp: this.cdp(sinal),
      segredos: this.segredos,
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
      ouPergunta: f => this.ouPergunta(f),
      observar: async () => void (await this.observar(sinal)),
      assentar: () => this.assentar(sinal),
      dorme: ms => this.dorme(ms, sinal),
    };
    this.errosNovos = 0;
    const r = await agir(mesa, Array.isArray(a.passos) ? (a.passos as Passo[]) : [], () => prazo.aborted);
    corte.throwIfAborted();
    const erros = this.errosNovos
      ? `Erros novos no console (${this.errosNovos}):\n${this.curtas(this.console)
          .filter(l => l.startsWith('erro: '))
          .slice(-Math.min(3, this.errosNovos))
          .join('\n')}`
      : '';
    const depois = a.ler && !prazo.aborted ? await this.texto(String(a.ler), undefined, PADRAO_LETRAS, sinal) : '';
    return this.montar(r.texto, ...r.pagina, erros, depois);
  }

  async foto(a: Args, corte: AbortSignal): Promise<RespostaAgente> {
    this.aberta();
    if (this.pergunta) return this.montar('Não fotografei: a página está perguntando algo. Responda antes.');
    const sinal = AbortSignal.any([corte, AbortSignal.timeout(PRAZO_MS)]);
    const cdp = this.cdp(sinal);
    const no = this.no(a.ref);
    if (no !== undefined) await cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId: no }).catch(() => {});
    this.fotografando = true;
    try {
      await this.ate(this.arrumar(null), sinal);
      const imagem = await this.fotografar(cdp, sinal, no);
      const escala = Number(a.escala) || 1;
      const { width } = imagem.getSize();
      const pronta = escala < 1 ? imagem.resize({ width: Math.max(1, Math.round(width * escala)) }) : imagem;
      return { ...this.montar('Foto da sua aba.'), imagem: pronta.toJPEG(70).toString('base64') };
    } finally {
      this.fotografando = false;
      this.colocar(this.lugar);
    }
  }

  /** Um pixel por ponto da página, com as senhas cobertas. */
  private async fotografar(cdp: Cdp, sinal: AbortSignal, no?: number): Promise<NativeImage> {
    const caixas = async (nos: number[]) =>
      (
        await Promise.all(
          nos.map(n =>
            cdp<{ quads: number[][] }>('DOM.getContentQuads', { backendNodeId: n }).then(
              r => r.quads,
              () => [], // sem caixa, não aparece
            ),
          ),
        )
      )
        .flat()
        .map(caixaDe);
    const medir = async () => caixas(this.segredos.aCobrir(await this.observar(sinal)));
    // a página pode se mexer entre medir e fotografar: vale a foto em que o que se cobre ficou no lugar
    for (let vez = 0; vez < 4; vez++) {
      // dois quadros: o que se mede e o que se fotografa já são da medida de agora
      const expression = 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))';
      await cdp('Runtime.evaluate', { expression, awaitPromise: true });
      const antes = await medir();
      const imagem = await this.ate(this.wc.capturePage(), sinal);
      const depois = await medir();
      if (JSON.stringify(antes) !== JSON.stringify(depois)) {
        await this.dorme(150, sinal);
        continue;
      }
      // com o Windows a 150%, a imagem tem 1920 de largura
      const { width, height } = imagem.getSize();
      const pixels = imagem.toBitmap();
      const fator = width / TELA.width;
      if (fator < 1 || Math.abs(height / TELA.height - fator) > 0.01 || pixels.length !== width * height * 4)
        throw new Recusa('A foto saiu incompleta. Tente de novo.');
      for (const c of antes) cobrir(pixels, width, height, c, fator);
      const inteira = nativeImage.createFromBitmap(pixels, { width, height }).resize({ ...TELA, quality: 'best' });
      if (no === undefined) return inteira;
      const [c] = await caixas([no]);
      const r = c && recorte(c, 1, TELA.width, TELA.height);
      if (!r) throw new Recusa('Essa parte não está visível na página.');
      return inteira.crop(r);
    }
    throw new Recusa(
      'Não fotografei: a página não para de se mexer, e uma senha poderia aparecer. Leia em vez de fotografar.',
    );
  }

  private curtas(linhas: string[]): string[] {
    return linhas.map(l => this.segredos.curto(l, MAX_LETRAS));
  }

  /** O que vai ao agente: as palavras do compasso e, à parte, o que é da página, com o que ela perguntou e o que foi negado. */
  private montar(texto: string, ...partes: string[]): RespostaAgente {
    const onde = [this.titulo, this.url].filter(Boolean).join(' — ');
    const pergunta =
      this.pergunta &&
      `A página pergunta (${this.pergunta.nao ? 'sim ou não' : 'só para ler; responda sim'}): ${this.segredos.curto(this.pergunta.texto, 900)}`; // chega cortada em 1000
    const pagina = [onde, pergunta, ...this.curtas(this.avisos), ...partes].filter(Boolean).join('\n');
    this.avisos = [];
    const responda = this.pergunta ? 'Ela está parada, esperando a resposta: use o passo responder.' : '';
    return { texto: [texto, responda].filter(Boolean).join('\n'), pagina: this.segredos.limpar(pagina) };
  }
}

type Caixa = [x0: number, y0: number, x1: number, y1: number];
const caixaDe = (q: number[]): Caixa => [
  Math.min(q[0], q[2], q[4], q[6]),
  Math.min(q[1], q[3], q[5], q[7]),
  Math.max(q[0], q[2], q[4], q[6]),
  Math.max(q[1], q[3], q[5], q[7]),
];
const recorte = (c: Caixa, fator: number, width: number, height: number) => {
  const [x, y] = [Math.max(0, Math.floor(c[0] * fator)), Math.max(0, Math.floor(c[1] * fator))];
  const [x1, y1] = [Math.min(width, Math.ceil(c[2] * fator)), Math.min(height, Math.ceil(c[3] * fator))];
  return x1 > x && y1 > y ? { x, y, width: x1 - x, height: y1 - y } : null;
};
/** Pinta de cinza, com uma folga: letra sai um pouco da caixa dela. fator: pixels por ponto da página. */
function cobrir(pixels: Buffer, width: number, height: number, c: Caixa, fator: number): void {
  const r = recorte([c[0] - 2, c[1] - 2, c[2] + 2, c[3] + 2], fator, width, height);
  if (!r) return;
  for (let y = r.y; y < r.y + r.height; y++) pixels.fill(0x80, (y * width + r.x) * 4, (y * width + r.x + r.width) * 4);
}
