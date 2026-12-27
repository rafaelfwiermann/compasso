// O que cada nome de site já mostrou ser: da internet, ou desta máquina e da rede interna. Quem já respondeu da internet e passa
// a apontar para dentro é troca de DNS, e fica de fora. Sem Electron: quem resolve o nome vem de fora.
import { dentroPeloNome, ipDeDentro, nomeDe } from './navegador-regras';

export class Nomes {
  private fora = new Set<string>();
  private daqui = new Set<string>();
  /** O que dizer do nome que não se resolve. Com proxy, quem o acha é ele, e aqui não dá para saber onde fica. */
  semResposta = false;

  constructor(private resolver: (host: string) => Promise<string[]>) {}

  /** O nome já respondeu da internet. */
  eraDeFora(host: string): boolean {
    return this.fora.has(nomeDe(host));
  }

  /** Na hora, pelo nome e pelo que já se viu dele. */
  deDentro(host: string): boolean {
    const n = nomeDe(host);
    return dentroPeloNome(n) ?? (this.daqui.has(n) && !this.fora.has(n));
  }

  /** Os IPs de agora; anota o que eles dizem do nome. */
  async ips(host: string): Promise<string[]> {
    const ips = await this.resolver(nomeDe(host));
    this.viu(host, ips);
    return ips;
  }

  viu(host: string, ips: string[]): void {
    if (ips.length) (ips.some(ipDeDentro) ? this.daqui : this.fora).add(nomeDe(host));
  }

  /** Responde de dentro agora. */
  async dentro(host: string): Promise<boolean> {
    const pelo = dentroPeloNome(host);
    if (pelo !== null) return pelo;
    try {
      return (await this.ips(host)).some(ipDeDentro);
    } catch {
      return this.semResposta;
    }
  }
}
