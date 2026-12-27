// O que o perfil do navegador deixa passar: requisições, permissões, certificado e download. Vale para tudo o que o perfil
// faz (abas, quadros, workers), e é posto antes da primeira página. Do Electron, só os tipos.
import type { DownloadItem, Session } from 'electron';
import { chamaParaDentro, dentroPeloNome, esteComputador, ipDeDentro, negado, proibida } from './navegador-regras';

interface Opcoes {
  portas: ReadonlySet<number>;
  /** Como o navegador se apresenta aos sites. */
  agente: string;
  /** Algo foi negado na aba do webContents (undefined: não se sabe de qual veio). */
  avisar(wc: number | undefined, aviso: string): void;
  /** Um certificado inválido deste computador foi aceito. */
  certificadoAceito(host: string): void;
  baixou(item: DownloadItem): void;
}

/** Devolve como soltar o download; os bloqueios ficam, para o que o perfil ainda estiver fazendo. */
export function proteger(sessao: Session, o: Opcoes): () => void {
  sessao.setUserAgent(o.agente);
  async function dentro(host: string): Promise<boolean> {
    const pelo = dentroPeloNome(host);
    if (pelo !== null) return pelo;
    try {
      const { endpoints } = await sessao.resolveHost(host);
      return endpoints.some(e => ipDeDentro(e.address));
    } catch {
      return false; // sem resolver, a requisição também não sai
    }
  }
  sessao.webRequest.onBeforeRequest((d, responder) => {
    const negar = (motivo: string) => {
      o.avisar(d.webContentsId, `Bloqueado: ${motivo}.`);
      responder({ cancel: true });
    };
    const motivo = proibida(d.url, o.portas);
    if (motivo) return negar(motivo);
    const r = { url: d.url, tipo: d.resourceType, metodo: d.method, origem: d.initiatorOrigin };
    chamaParaDentro(r, dentro).then(
      sim =>
        sim
          ? negar(`um site de fora tentou chamar ${new URL(d.url).host}, que é deste computador ou da sua rede`)
          : responder({}),
      (e: Error) => negar(`não consegui conferir o endereço (${e.message})`),
    );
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
  const aoBaixar = (_e: unknown, item: DownloadItem) => o.baixou(item);
  sessao.on('will-download', aoBaixar);
  return () => void sessao.removeListener('will-download', aoBaixar);
}
