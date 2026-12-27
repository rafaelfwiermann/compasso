// A foto da página de um agente, com as senhas cobertas: um pixel por ponto da página. Do Electron, só a imagem.
import { nativeImage } from 'electron';
import type { NativeImage } from 'electron';
import type { Cdp } from './navegador-ler';
import { Recusa } from './navegador-pedidos';

/** O tamanho da página para o agente, esteja o dono vendo ou não: à vista, ela só é reduzida. */
export const TELA = { width: 1280, height: 800 };

const MAX_COBRIR = 2000; // cada um é medido oito vezes, e a página decide quantos são

interface Opcoes {
  cdp: Cdp;
  capturar(): Promise<NativeImage>;
  /** Os nós que mostram senha agora. */
  aCobrir(): Promise<number[]>;
  dorme(ms: number): Promise<void>;
  /** Só esta parte. */
  no?: number;
  /** Abaixo de 1, reduzida. */
  escala: number;
}

export async function fotografar(o: Opcoes): Promise<NativeImage> {
  const imagem = await tirar(o);
  return o.escala < 1 ? imagem.resize({ width: Math.max(1, Math.round(imagem.getSize().width * o.escala)) }) : imagem;
}

async function tirar({ cdp, capturar, aCobrir, dorme, no }: Opcoes): Promise<NativeImage> {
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
  const medir = async () => {
    const nos = await aCobrir();
    if (nos.length > MAX_COBRIR)
      throw new Recusa('Não fotografei: há partes demais a cobrir nesta página. Leia em vez de fotografar.');
    return caixas(nos);
  };
  // a página pode se mexer entre medir e fotografar: vale a foto em que o que se cobre ficou no lugar
  for (let vez = 0; vez < 4; vez++) {
    // dois quadros: o que se mede e o que se fotografa já são da medida de agora
    const expression = 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))';
    await cdp('Runtime.evaluate', { expression, awaitPromise: true });
    const antes = await medir();
    const imagem = await capturar();
    const depois = await medir();
    if (JSON.stringify(antes) !== JSON.stringify(depois)) {
      await dorme(150);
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
