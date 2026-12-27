// O perfil de um agente no navegador: só na memória, sem os logins do dono, com as páginas dele (a da aba e as que ela abriu).
// Aqui se decide o que cada pedido pode: aonde ele vai (navegador-sites.ts), e que um site de fora nunca chega a este
// computador nem à rede, conferido no pedido e de novo no instante da conexão (navegador-guarda.ts).
import { app, session } from 'electron';
import type { Session } from 'electron';
import { networkInterfaces } from 'os';
import { abrirGuarda, type Guarda } from './navegador-guarda';
import { Nomes } from './navegador-nomes';
import type { Quem } from './navegador-pedidos';
import { enderecoLimpo, ipDeDentro, nomeDe, particaoDe, portasDoCompasso } from './navegador-regras';
import { PESO_DO_PEDIDO } from './navegador-ritmo';
import { proteger } from './navegador-sessao';
import { type Alcance, recusaDe } from './navegador-sites';

const MAX_LINHAS = 50;
const MAX_GUARDADAS = 3000; // o corte de verdade é na saída, depois de tirar as senhas

/** O que o perfil sabe de cada página dele. */
interface PaginaDoPerfil {
  /** O que está nela é deste computador ou da rede interna. */
  dentro: boolean;
  assumida: boolean;
  avisar(aviso: string): void;
  /** Mais um pedido dela. */
  contar(peso: number): void;
}

let daqui = { ate: 0, ips: [] as string[] };
/** Perguntar ao Windows leva uns 8 ms, e é a página que decide quantos quadros abre: a resposta vale por 5 s. */
export function ipsDaqui(): string[] {
  const agora = Date.now();
  if (agora > daqui.ate) {
    const ips = Object.values(networkInterfaces()).flatMap(l =>
      (l ?? []).map(i => i.address.split('%')[0].toLowerCase()),
    );
    daqui = { ate: agora + 5000, ips };
  }
  return daqui.ips;
}

const hostDe = (url: string) => URL.parse(url)?.hostname ?? '';
const ERROS: Record<number, string> = {
  [-20]: 'net::ERR_BLOCKED_BY_CLIENT',
  [-102]: 'net::ERR_CONNECTION_REFUSED',
  [-105]: 'net::ERR_NAME_NOT_RESOLVED',
  [-118]: 'net::ERR_CONNECTION_TIMED_OUT',
};

export class PerfilDoAgente {
  readonly particao: string;
  readonly portas: ReadonlySet<number>;
  /** Por webContents. */
  readonly paginas = new Map<number, PaginaDoPerfil>();
  /** O agente pediu um endereço de dentro, que ainda está abrindo. */
  abrindoDentro = false;
  rede: string[] = [];
  /** Requisição → quando saiu. */
  readonly pedindo = new Map<number, number>();
  /** Antes dela, nenhuma página abre. */
  readonly pronto: Promise<void>;
  private sessao: Session;
  private nomes: Nomes;
  private guarda?: Guarda;
  private soltar: () => void;
  private ruins = new Set<string>(); // hosts daqui com certificado inválido, aceito
  private fechado = false;

  constructor(
    quem: Quem,
    ws: string,
    porta: number,
    private alcance: () => Alcance,
  ) {
    // o nome se repete a cada abertura, e por isso fechar() apaga tudo antes da próxima (navegador-agentes.ts)
    this.particao = `${particaoDe(ws).replace('persist:', '')}-agente-${quem.agente}`; // sem persist: só na memória
    this.portas = portasDoCompasso(porta);
    this.sessao = session.fromPartition(this.particao);
    this.nomes = new Nomes(async h => (await this.sessao.resolveHost(h)).endpoints.map(e => e.address));
    this.soltar = proteger(this.sessao, {
      portas: this.portas,
      nomes: this.nomes,
      agente: app.userAgentFallback, // sem disfarce: o site sabe que é o compasso, e pode recusar
      avisar: (wc, aviso) => this.avisar(wc, aviso),
      certificadoAceito: host => this.ruins.add(nomeDe(host)),
      recusa: async (url, tipo) => {
        const motivo = await this.recusa(url, tipo);
        return motivo && `${hostDe(url)}: ${motivo}`;
      },
      levar: async (wc, url) => {
        this.avisar(wc, naoLeva(url));
        return null;
      },
      baixou: (item, wc) => {
        this.avisar(wc?.id, `A página quis baixar "${item.getFilename()}", e o compasso não deixou.`);
        return false;
      },
    });
    this.ouvirRede();
    this.pronto = this.guardar();
    this.pronto.catch(() => {}); // quem espera por ela é o primeiro pedido
  }

  /**
   * shortcut: com um proxy no Windows (empresa, VPN), é ele quem acha os sites, e o guarda não entra: fica só a conferência
   * antes do pedido, e o que não se resolve aqui conta como de dentro. Ensinar o guarda a falar com o proxy se alguém usar um.
   */
  private async guardar(): Promise<void> {
    if ((await session.defaultSession.resolveProxy('https://example.com/')) !== 'DIRECT') {
      this.nomes.semResposta = true;
      return;
    }
    const guarda = await abrirGuarda({
      ips: host => this.nomes.ips(host),
      podem: (host, porta, ips) => {
        if (this.portas.has(porta)) return [];
        const daqui = ips.filter(ipDeDentro);
        if (!daqui.length) return ips;
        if (this.nomes.eraDeFora(host))
          this.avisar(undefined, `Bloqueado: ${host} mudou da internet para este computador ou a rede interna.`);
        else if (this.dentroPode()) return daqui;
        return [];
      },
    });
    if (this.fechado) return guarda.fechar();
    this.guarda = guarda;
    // <-loopback>: também o que vai a localhost passa pelo guarda
    const proxyRules = `socks5://127.0.0.1:${guarda.porta}`;
    await this.sessao.setProxy({ proxyRules, proxyBypassRules: '<-loopback>' });
  }

  private dentroPode(): boolean {
    return this.abrindoDentro || [...this.paginas.values()].some(p => p.dentro);
  }

  private avisar(wc: number | undefined, aviso: string): void {
    this.pagina(wc)?.avisar(aviso);
  }

  /** O que um worker faz não diz de que página é: vale a da frente. */
  private pagina(wc: number | undefined): PaginaDoPerfil | undefined {
    return this.paginas.get(wc ?? 0) ?? [...this.paginas.values()].at(-1);
  }

  deDentro(url: string): boolean {
    const host = hostDe(url);
    return !!host && this.nomes.deDentro(host);
  }

  certificadoRuim(url: string): boolean {
    return this.ruins.has(nomeDe(hostDe(url)));
  }

  /** Por que esta página ou quadro não abre; '' se abre. O que uma página carrega (letra, script, imagem) não entra aqui. */
  async recusa(url: string, tipo: string): Promise<string> {
    if (!/^(main|sub)Frame$/.test(tipo) || !/^https?:/.test(url)) return '';
    const host = hostDe(url);
    return recusaDe(host, await this.nomes.dentro(host), this.alcance(), ipsDaqui());
  }

  /** O mesmo, na hora, com o que já se sabe do nome. */
  recusaJa(url: string): string {
    if (!/^https?:/.test(url)) return '';
    return recusaDe(hostDe(url), this.deDentro(url), this.alcance(), ipsDaqui());
  }

  /** Por que uma página nova não abre neste endereço; '' se abre. daqui: a que a pediu é deste computador ou da rede. */
  recusaJanela(url: string, daqui: boolean): string {
    const recusa = this.recusaJa(url);
    if (recusa) return `Bloqueado: ${URL.parse(url)?.host}: ${recusa}.`;
    if (!daqui && this.deDentro(url)) return naoLeva(url);
    return url && !/^(https?:|about:blank)/.test(url)
      ? `Bloqueado: o site tentou abrir um endereço "${url.split(':')[0]}:".`
      : '';
  }

  /** O erro de verdade, por trás do que o guarda negou. */
  erro(codigo: number, url: string): number {
    return codigo === -120 || codigo === -121 ? (this.guarda?.falha(nomeDe(hostDe(url))) ?? codigo) : codigo;
  }

  private ouvirRede(): void {
    const { webRequest } = this.sessao;
    webRequest.onSendHeaders(d => void this.pedindo.set(d.id, Date.now()));
    const acabou = (d: { id: number; method: string; url: string; webContentsId?: number }, fim: string) => {
      const desde = this.pedindo.get(d.id);
      this.pedindo.delete(d.id);
      this.pagina(d.webContentsId)?.contar(PESO_DO_PEDIDO);
      if (this.paginas.get(d.webContentsId ?? 0)?.assumida) return; // o que o dono envia não vai na lista de rede
      const tempo = desde ? `${Date.now() - desde} ms ` : '';
      const linha = `${d.method} ${fim} ${tempo}${d.url.slice(0, MAX_GUARDADAS)}`;
      this.rede = [...this.rede, linha].slice(-MAX_LINHAS);
    };
    webRequest.onCompleted(d => acabou(d, String(d.statusCode)));
    webRequest.onErrorOccurred(d => {
      const codigo = this.erro(/SOCKS/.test(d.error) ? -120 : 0, d.url);
      acabou(d, `falhou (${ERROS[codigo] ?? d.error})`);
    });
  }

  /** A promessa é a dos dados apagados. */
  fechar(): Promise<unknown> {
    this.fechado = true;
    this.soltar();
    this.guarda?.fechar();
    const { sessao } = this;
    return Promise.allSettled([sessao.clearStorageData(), sessao.clearCache(), sessao.clearAuthCache()]);
  }
}

/** Um site de fora quis levar a aba do agente para dentro. O endereço vai inteiro: se é a volta de um login, é ele que se abre. */
export const naoLeva = (url: string) =>
  `Bloqueado: o site quis levar a aba a ${enderecoLimpo(url)}, que é deste computador ou da rede interna, e isso nunca passa. Se é aonde você quer ir, abra você mesmo com c-browser-open.`;
