// Um site de fora que leva a aba do dono a um endereço deste computador ou da rede, por link ou redirecionamento. É o que faz a
// volta de um login: se a aba partiu de lá, passa. Senão, o pedido espera a resposta do dono no painel, com a página de antes
// no lugar. Sem Electron.
import type { Nomes } from './navegador-nomes';
import { perguntarNaAba, type Perguntas } from './navegador-perguntas';
import { enderecoLimpo, esteComputador, nomeDe } from './navegador-regras';

/** O que se guarda na aba. */
export interface Volta {
  /** O endereço de dentro de que a aba partiu. */
  daqui?: string;
  /** O pedido que espera o dono: '' passa, null não. */
  leva?: { url: string; fim(motivo: '' | null): void };
}

const MAX_LETRAS = 300;

/** Abriu uma página: a de dentro guarda o caminho de volta dela. */
export async function partiu(aba: Volta, url: string, nomes: Pick<Nomes, 'dentro'>): Promise<void> {
  const host = URL.parse(url)?.hostname;
  if (host && (await nomes.dentro(host))) aba.daqui = nomeDe(host);
}

export function deixarLevar(
  aba: Volta & Perguntas,
  url: string,
  o: { parar(): void; mudou(): void },
): Promise<'' | null> {
  const host = nomeDe(new URL(url).hostname);
  if (aba.daqui && (aba.daqui === host || (esteComputador(aba.daqui) && esteComputador(host))))
    return Promise.resolve('');
  const { leva } = aba;
  if (leva?.url === url) {
    // o site insiste: a pergunta na tela continua a mesma, e vale para o pedido novo
    leva.fim(null);
    return new Promise(fim => (leva.fim = fim));
  }
  return new Promise(fim => {
    const acabou = (motivo: '' | null) => {
      const esta = aba.leva;
      aba.leva = undefined;
      esta?.fim(motivo);
    };
    const onde = enderecoLimpo(url).slice(0, MAX_LETRAS);
    const texto = `Um site de fora quer abrir ${onde} nesta aba. É um endereço deste computador ou da sua rede. Abra só se você esperava por isso, como na volta de um login.`;
    const responder = (sim: boolean) => {
      if (!sim) o.parar(); // antes de negar: a página de antes fica
      acabou(sim ? '' : null);
    };
    perguntarNaAba(aba, { texto, sim: 'Abrir', nao: 'Não abrir' }, responder, o.mudou, () => acabou(null));
    aba.leva = { url, fim }; // depois: a pergunta que esta substitui larga o pedido dela
  });
}
