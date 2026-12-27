// O que o perfil do navegador deixa passar: requisições, permissões, certificado e download. Vale para tudo o que o perfil
// faz (abas, quadros, workers), e é posto antes da primeira página. Do Electron, só os tipos.
import type { DownloadItem, Session, WebContents, WebPreferences } from 'electron';
import type { Nomes } from './navegador-nomes';
import { chamaParaDentro, esteComputador, ipDeDentro, navegavel, negado, proibida } from './navegador-regras';

interface Opcoes {
  portas: ReadonlySet<number>;
  /** O que se sabe dos nomes neste perfil. */
  nomes: Nomes;
  /** Como o navegador se apresenta aos sites. */
  agente: string;
  /** Algo foi negado na aba do webContents (undefined: não se sabe de qual veio). */
  avisar(wc: number | undefined, aviso: string): void;
  /** Um certificado inválido deste computador foi aceito. */
  certificadoAceito(host: string): void;
  /** Por que esta página ou quadro não abre, além do que já é proibido a todos; '' se pode. */
  recusa?(url: string, tipo: string): Promise<string>;
  /** Um site de fora leva a aba a um endereço de dentro. '': pode; senão, o motivo; null: não, e o dono já sabe por quê. */
  levar(wc: number | undefined, url: string): Promise<string | null>;
  /** false: não baixa. */
  baixou(item: DownloadItem, wc: WebContents | undefined): boolean;
}

/** O que toda página de site tem: nada do app, e carregar não tira o teclado do terminal. */
export const preferenciasDoSite = (partition: string): WebPreferences => ({
  partition,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webviewTag: false,
  safeDialogs: true,
  focusOnNavigation: false,
});

/** O que nenhuma página faz, de nenhum perfil: sair da web, pegar um certificado digital ou um aparelho. */
export function limitarPagina(wc: WebContents, avisar: (aviso: string) => void): void {
  wc.on('will-frame-navigate', d => {
    if (navegavel(d.url, d.isMainFrame)) return;
    d.preventDefault();
    avisar(`Bloqueado: o site tentou abrir um endereço "${d.url.split(':')[0]}:".`);
  });
  wc.on('select-client-certificate', (e, _url, _lista, responder) => {
    e.preventDefault(); // sem isto, o Electron entrega o primeiro do Windows (o e-CPF do dono) a quem pedir
    (responder as () => void)();
    avisar('O site pediu um certificado digital seu, e o compasso negou. Use "Abrir no navegador do Windows".');
  });
  wc.on('select-bluetooth-device', (e, _lista, responder) => {
    e.preventDefault(); // sem isto, o Electron escolhe o primeiro aparelho
    responder('');
  });
}

/** Devolve como soltar o download; os bloqueios ficam, para o que o perfil ainda estiver fazendo. */
export function proteger(sessao: Session, o: Opcoes): () => void {
  sessao.setUserAgent(o.agente);
  const { nomes } = o;
  const eraDeFora = (host: string) => nomes.eraDeFora(host);
  // o pedido redirecionado volta com o mesmo número e a origem do primeiro: quem mandou para cá só se sabe por aqui
  const veio = new Map<number, string>();
  sessao.webRequest.onBeforeRedirect(d => void veio.set(d.id, d.url));
  sessao.webRequest.onBeforeRequest((d, responder) => {
    const veioDe = veio.get(d.id);
    veio.delete(d.id);
    const negar = (motivo: string | null) => {
      if (motivo) o.avisar(d.webContentsId, `Bloqueado: ${motivo}.`);
      responder({ cancel: true });
    };
    const conferir = async (): Promise<string | null> => {
      const motivo = proibida(d.url, o.portas) || (await o.recusa?.(d.url, d.resourceType));
      if (motivo) return motivo;
      const r = { url: d.url, tipo: d.resourceType, metodo: d.method, origem: d.initiatorOrigin, veioDe };
      const ida = await chamaParaDentro(r, h => nomes.dentro(h), eraDeFora);
      if (ida === 'livre') return '';
      if (ida === 'pagina') return o.levar(d.webContentsId, d.url);
      return `um site de fora tentou chamar ${new URL(d.url).host}, que é deste computador ou da sua rede`;
    };
    conferir().then(
      motivo => (motivo === '' ? responder({}) : negar(motivo)),
      (e: Error) => negar(`não consegui conferir o endereço (${e.message})`),
    );
  });
  // a pré-carga que o site pede (speculationrules) chega sem dizer quem pediu, igual ao endereço que o dono digita, e a barra
  // não a mostra; sem ela a página só abre um pouco depois
  sessao.webRequest.onBeforeSendHeaders((d, responder) => {
    const antes = d.resourceType === 'mainFrame' && /^prefetch/.test(String(d.requestHeaders['Sec-Purpose'] ?? ''));
    responder(antes ? { cancel: true } : { requestHeaders: d.requestHeaders });
  });
  // a conferência do nome é antes da conexão, e o nome pode mudar no meio: aqui se vê onde ela foi parar de verdade
  sessao.webRequest.onHeadersReceived((d, responder) => {
    const { ip } = d as { ip?: string }; // vem do Electron, mas falta no tipo
    const host = new URL(d.url).hostname;
    if (!ip || !ipDeDentro(ip) || !eraDeFora(host)) {
      if (ip && !ipDeDentro(ip)) nomes.viu(host, [ip]);
      return responder({});
    }
    const negar = () => {
      o.avisar(
        d.webContentsId,
        `Bloqueado: ${host} mudou da internet para este computador ou a sua rede. Se foi uma VPN sua, feche e abra o projeto.`,
      );
      responder({ cancel: true });
    };
    // com proxy, o endereço é o dele, e quem acha o site é ele
    sessao.resolveProxy(d.url).then(p => (p === 'DIRECT' ? negar() : responder({})), negar);
  });
  // sem tratador o Electron aprova tudo
  sessao.setPermissionRequestHandler((wc, permissao, responder) => {
    responder(false);
    o.avisar(wc?.id, negado(permissao));
  });
  sessao.setPermissionCheckHandler(() => false);
  sessao.setDevicePermissionHandler(() => false);
  sessao.setCertificateVerifyProc((pedido, responder) => {
    if (pedido.errorCode !== 0 && esteComputador(pedido.hostname)) {
      o.certificadoAceito(pedido.hostname);
      return responder(0);
    }
    responder(-3); // o que o Chromium concluiu
  });
  const aoBaixar = (e: Electron.Event, item: DownloadItem, wc?: WebContents) => {
    if (!o.baixou(item, wc)) e.preventDefault();
  };
  sessao.on('will-download', aoBaixar);
  return () => void sessao.removeListener('will-download', aoBaixar);
}
