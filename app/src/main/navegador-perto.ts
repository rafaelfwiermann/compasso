// Página enorme: o Chromium leva dezenas de segundos para dar a árvore inteira (cresce ao quadrado) e a congela enquanto isso.
// Aqui se escolhe o que está na tela e perto dela, para pedir só esses pedaços. Puro.
import type { Instantaneo } from './navegador-segredos';

/** Com mais nós que isto, lê-se só o que está perto. */
export const MUITOS_NOS = 20_000;
const MAX_RAMO = 300; // nós de um pedaço
const MAX_RAMOS = 400;
const FOLGA = 800; // pontos acima e abaixo da tela
const TELA = 800;

/** Os nós, na ordem da página, cujos ramos cobrem a tela e uma folga em volta. */
export function pertoDaTela({ nodes, layout, scrollOffsetY = 0 }: Instantaneo['documents'][number]): number[] {
  const n = nodes.parentIndex.length;
  const tamanho = new Uint32Array(n).fill(1);
  const topo = new Float64Array(n).fill(Infinity);
  const pe = new Float64Array(n).fill(-Infinity);
  layout?.nodeIndex.forEach((i, k) => {
    const [, y, , altura] = layout.bounds[k];
    topo[i] = Math.min(topo[i], y);
    pe[i] = Math.max(pe[i], y + altura);
  });
  const filhos = new Map<number, number[]>();
  // os filhos vêm sempre depois do pai: de trás para a frente, o ramo já está somado
  for (let i = n - 1; i > 0; i--) {
    const pai = nodes.parentIndex[i];
    if (pai < 0) continue;
    tamanho[pai] += tamanho[i];
    topo[pai] = Math.min(topo[pai], topo[i]);
    pe[pai] = Math.max(pe[pai], pe[i]);
  }
  for (let i = 1; i < n; i++) {
    const pai = nodes.parentIndex[i];
    if (!(tamanho[pai] > MAX_RAMO)) continue;
    const irmaos = filhos.get(pai);
    if (irmaos) irmaos.push(i);
    else filhos.set(pai, [i]);
  }
  const ramos: number[] = [];
  const pilha = [0];
  while (pilha.length && ramos.length < MAX_RAMOS) {
    const i = pilha.pop()!;
    if (pe[i] < scrollOffsetY - FOLGA || topo[i] > scrollOffsetY + TELA + FOLGA) continue;
    if (tamanho[i] <= MAX_RAMO) ramos.push(nodes.backendNodeId[i]);
    else for (const f of (filhos.get(i) ?? []).reverse()) pilha.push(f);
  }
  return ramos;
}
