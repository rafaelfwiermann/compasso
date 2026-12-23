// Mudar um terminal de lugar na grade: a ordem escolhida pelo dono, onde ela fica guardada, em que lugar cai o que se
// arrasta e o movimento do mouse. Quem aplica na página é paineis.ts. Script comum (sem import), antes de paineis.js.
/* eslint-disable @typescript-eslint/no-unused-vars -- quem usa é a grade.js e a paineis.js */

const ORQ = 'orq'; // o lugar é do orquestrador, seja qual for o id: o substituto herda
const MAX_ORDEM = 40; // terminais lembrados por missão, contando os que já fecharam
const MAX_MISSOES = 50; // missões com ordem guardada, somando os projetos
const LIMIAR = 5; // px: menos que isso é clique
const LINHA = 4; // px: a grossura da linha que mostra onde cai

const chaveNaOrdem = (a: Arranjo, id: string) => (id === a.orq ? ORQ : id);

/** Os que estão à vista, na ordem em que aparecem: a do dono; sem ela, o orquestrador primeiro. Pura. */
function naOrdem(a: Arranjo): string[] {
  const ids = a.orq === null || a.semOrq ? a.vista : [a.orq, ...a.vista];
  const lugar = (id: string) => a.ordem!.indexOf(chaveNaOrdem(a, id));
  return a.ordem ? [...ids].sort((x, y) => lugar(x) - lugar(y)) : ids;
}

/** Quem está à vista e ainda não tinha lugar entra no fim; passando do limite, sai quem já não está na missão. Pura. */
function completarOrdem(ordem: string[], a: Arranjo): string[] {
  const todos = [...new Set([...ordem, ...a.vista])];
  let sobram = todos.length - MAX_ORDEM;
  return todos.filter(id => id === ORQ || a.ids.includes(id) || sobram-- <= 0);
}

/** O terminal vai para antes de outro; null: para o fim. Pura. */
function moverNaOrdem(a: Arranjo, id: string, antesDe: string | null): Arranjo {
  const chave = chaveNaOrdem(a, id);
  // ao lado da conversa só há parte da grade: a outra parte mantém a ordem dela
  const base = a.ordem ?? [...new Set([ORQ, ...(a.grade?.vista ?? []), ...a.vista])];
  const ordem = base.filter(x => x !== chave);
  ordem.splice(antesDe === null ? ordem.length : ordem.indexOf(chaveNaOrdem(a, antesDe)), 0, chave);
  return { ...a, ordem };
}

/** Sem a ordem do dono: o orquestrador primeiro e os outros por ordem de chegada. Pura. */
function semOrdem(a: Arranjo): Arranjo {
  const chegada = (ids: string[]) => a.ids.filter(id => ids.includes(id));
  const grade = a.grade && { ...a.grade, vista: chegada(a.grade.vista) };
  return { ...a, ordem: undefined, vista: chegada(a.vista), grade };
}

/** O guardado de todas as missões; o que não se entende fica de fora. Pura. */
function lerOrdens(texto: string | null): Record<string, string[]> {
  try {
    const lido = Object.entries(JSON.parse(texto ?? '{}') ?? {});
    return Object.fromEntries(
      lido
        .filter((x): x is [string, string[]] => Array.isArray(x[1]) && x[1].every(id => typeof id === 'string'))
        .map(([lugar, ids]) => [
          lugar,
          [...new Set([...(ids.includes(ORQ) ? [] : [ORQ]), ...ids])].slice(0, MAX_ORDEM),
        ]),
    );
  } catch {
    return {}; // estragado: cada missão volta à ordem padrão
  }
}

/** Guarda a ordem de uma missão; undefined: esquece. A mexida por último vai para o fim, e as mais antigas saem. Pura. */
function guardarOrdem(ordens: Record<string, string[]>, lugar: string, ordem?: string[]): Record<string, string[]> {
  const outras = Object.entries(ordens).filter(([l]) => l !== lugar);
  // o número do avulso se repete quando o app reabre: seria o lugar de outro
  const ids = ordem?.filter(id => !/^v\d+$/.test(id)) ?? [];
  return Object.fromEntries((ids.length > 1 ? [...outras, [lugar, ids] as const] : outras).slice(-MAX_MISSOES));
}

/** A ordem de cada missão no localStorage, por projeto: continua depois de fechar o app. */
function ordensGuardadas(onde: Storage | undefined) {
  const CHAVE_ORDEM = 'compasso.ordem';
  const ler = () => lerOrdens(onde?.getItem(CHAVE_ORDEM) ?? null);
  const gravadas = new Map<string, string>();
  let projeto: string | undefined; // antes de saber qual é, nada se lê nem se grava
  const lugar = (missao: string) => `${projeto}|${missao}`;
  return {
    abrir: (caminho: string) => void (projeto = caminho),
    da: (missao: string): string[] | undefined => (projeto === undefined ? undefined : ler()[lugar(missao)]),
    gravar(missao: string, ordem?: string[]) {
      const novo = JSON.stringify(ordem) ?? '';
      if (projeto === undefined || gravadas.get(missao) === novo) return;
      gravadas.set(missao, novo);
      // lê de novo: outra janela do app pode ter guardado a dela
      onde?.setItem(CHAVE_ORDEM, JSON.stringify(guardarOrdem(ler(), lugar(missao), ordem)));
    },
  };
}

interface Queda {
  para: number; // o lugar em que fica, contado sem ele
  linha: { x: number; y: number; largura: number; altura: number };
}

/**
 * Onde cai o terminal do lugar `de`, com o mouse em (x, y); null: fora da grade ou em cima dele mesmo. Metade esquerda de
 * um painel, antes dele; direita, depois (numa coluna só, em cima e embaixo). Os lugares não mudam de tamanho ao mover,
 * e por isso a linha fica na borda do próprio lugar em que ele cai, na fila certa. Pura.
 */
function ondeCai(caixas: CaixaTela[], de: number, x: number, y: number): Queda | null {
  // o vão de 1px é do painel de antes
  const em = caixas.findIndex(c => x >= c.x && x <= c.x + c.width + 1 && y >= c.y && y <= c.y + c.height + 1);
  if (em < 0 || em === de) return null;
  const empilhados = caixas.every(c => c.x === caixas[0].x);
  const { x: cx, y: cy, width, height } = caixas[em];
  const depois = empilhados ? y > cy + height / 2 : x > cx + width / 2;
  const vao = em + (depois ? 1 : 0);
  let para = vao > de ? vao - 1 : vao;
  if (para === de) para = em; // a metade do vizinho que encosta nele: trocar de lugar, e não ficar parado
  const c = caixas[para];
  const noFim = para > de;
  const linha = empilhados
    ? { x: c.x, y: noFim ? c.y + c.height - LINHA : c.y, largura: c.width, altura: LINHA }
    : { x: noFim ? c.x + c.width - LINHA : c.x, y: c.y, largura: LINHA, altura: c.height };
  return { para, linha };
}

/** O movimento. Nada muda de lugar nem de tamanho até soltar; durante ele, só a linha anda. */
function criarArraste(
  raiz: HTMLElement,
  /** Os que podem trocar de lugar agora, na ordem da tela; vazio: não se arrasta. */
  moveis: () => { id: string; el: HTMLElement }[],
  soltar: (id: string, para: number) => void,
  /** Acabou, com ou sem mudança: o teclado volta ao terminal. */
  acabou: () => void,
) {
  const linha = novo('div', 'linha-queda');
  linha.hidden = true;
  raiz.append(linha);
  let atual: { id: string; el: HTMLElement; de: number; caixas: CaixaTela[]; x: number; y: number } | null = null;
  let queda: Queda | null = null;

  function apontar() {
    const nova = atual && ondeCai(atual.caixas, atual.de, atual.x, atual.y);
    if (nova?.para === queda?.para) return;
    queda = nova;
    linha.hidden = !nova;
    if (!nova) return;
    const area = raiz.getBoundingClientRect();
    linha.style.left = `${nova.linha.x - area.x}px`;
    linha.style.top = `${nova.linha.y - area.y}px`;
    linha.style.width = `${nova.linha.largura}px`;
    linha.style.height = `${nova.linha.altura}px`;
  }
  /** para: o lugar em que cai; sem ele, tudo fica como estava. */
  function terminar(para?: number) {
    if (!atual) return;
    const { id, el } = atual;
    atual = queda = null;
    linha.hidden = true;
    el.classList.remove('arrastando');
    if (para !== undefined) soltar(id, para);
    acabou();
  }
  /** A grade mudou no meio do arraste: outras medidas; se ele não está mais nela, acabou. */
  function medir() {
    if (!atual) return;
    const lista = moveis();
    atual.de = lista.findIndex(m => m.el === atual!.el);
    if (atual.de < 0) return terminar();
    atual.caixas = lista.map(m => m.el.getBoundingClientRect());
    queda = null;
    linha.hidden = true;
    apontar();
  }

  /** O botão do mouse desceu no cabeçalho: vira arraste depois de alguns pixels. */
  function segurar(id: string, el: HTMLElement, cabeca: HTMLElement, e: PointerEvent) {
    if (e.button || !e.isPrimary || (e.target as Element).closest('button')) return;
    if (!moveis().some(m => m.id === id)) return;
    const ouvidos = new AbortController();
    const ouvir = <K extends 'pointermove' | 'pointerup' | 'pointercancel' | 'keydown' | 'blur'>(
      tipo: K,
      fazer: (ev: WindowEventMap[K]) => unknown,
    ) => window.addEventListener(tipo, fazer, { capture: true, signal: ouvidos.signal });
    const engolir = (c: Event) => c.stopPropagation(); // o clique que o navegador manda depois de soltar
    let comecou = false; // e, depois do Esc, não recomeça com o botão ainda apertado
    const largar = (para?: number) => {
      ouvidos.abort();
      setTimeout(() => window.removeEventListener('click', engolir, true));
      terminar(para);
    };
    ouvir('pointermove', m => {
      if (!(m.buttons & 1)) return largar(); // soltou onde a janela não viu
      if (!comecou && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) >= LIMIAR) {
        comecou = true;
        cabeca.setPointerCapture(e.pointerId);
        window.addEventListener('click', engolir, true);
        el.classList.add('arrastando');
        atual = { el, id, de: 0, caixas: [], x: m.clientX, y: m.clientY };
        medir();
      } else if (atual) {
        Object.assign(atual, { x: m.clientX, y: m.clientY });
        apontar();
      }
    });
    ouvir('pointerup', () => largar(queda?.para));
    ouvir('pointercancel', () => largar());
    ouvir('blur', b => b.target === window && largar()); // o do terminal, que perde o teclado no clique, também passa aqui
    ouvir('keydown', k => {
      if (k.key !== 'Escape' || !atual) return;
      k.preventDefault();
      k.stopPropagation(); // no terminal, o Esc interromperia a IA
      terminar();
    });
  }
  return { segurar, medir };
}
