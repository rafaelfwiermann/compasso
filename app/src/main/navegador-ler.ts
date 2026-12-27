// O que o agente lê de uma página: a árvore de acessibilidade do Chromium escrita em texto curto, com um código (e12) em tudo
// o que se clica ou preenche. Senha nunca sai (navegador-segredos.ts). Sem Electron: o Chromium entra pela função Cdp.
import { codigoDe, doQuadro, type Quadro, type Quadros } from './navegador-quadros';
import { Recusa } from './navegador-pedidos';
import { MUITOS_NOS, pertoDaTela } from './navegador-perto';
import type { Instantaneo, Segredos } from './navegador-segredos';
import { verificaRobo } from './navegador-sites';

/** Um comando ao Chromium (Chrome DevTools Protocol), já com prazo e cancelamento. quadro: o de outro site; 0: a página. */
export type Cdp = <T = unknown>(metodo: string, params?: object, quadro?: number) => Promise<T>;

/** Depois do corte, nada mais sai: quem engole o erro de um comando (navegador-agir.ts) mandaria o seguinte, um clique. */
export const comCorte =
  (manda: Cdp, sinal: AbortSignal): Cdp =>
  <T>(metodo: string, params?: object, quadro?: number) => {
    sinal.throwIfAborted();
    return manda<T>(metodo, params, quadro);
  };

interface NoAx {
  nodeId: string;
  parentId?: string;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  value?: { value?: string | number };
  properties?: { name: string; value?: { value?: unknown } }[];
  childIds?: string[];
  backendDOMNodeId?: number;
}
/** A árvore de um documento; a de cada quadro vem à parte, pelo nó do iframe. */
export interface Arvore {
  nos: Map<string, NoAx>;
  raiz?: NoAx;
  /** O site do quadro, se é outro. */
  site?: string;
}

export const PADRAO_LETRAS = 12_000;
const MAX_LETRAS = 40_000; // o Claude Code corta a resposta de ferramenta em 25 mil tokens
const MAX_VALOR = 200;
const MAX_CLICAVEL = 80; // acima disto, quem ouve o clique é uma caixa em volta de muita coisa
const MAX_OPCOES = 12;
const MAX_NOS = 300_000; // com os textos: uns 100 mil elementos. O instantâneo passa de 20 MB, e quem o recebe é o processo principal
/** O que a página tem escrito, à vista ou não: procurar nisto uma senha já para o processo principal por segundos. */
export const MAX_ESCRITO = 10_000_000;
const MAX_QUADROS = 30; // de outro site; anúncio abre dezenas

/** O que ganha código, e como se chama. */
const DE_USO: Record<string, string> = {
  button: 'botão',
  link: 'link',
  textbox: 'campo',
  searchbox: 'campo',
  spinbutton: 'campo de número',
  slider: 'controle deslizante',
  checkbox: 'caixa',
  radio: 'opção',
  switch: 'chave',
  combobox: 'lista',
  listbox: 'lista',
  option: 'opção da lista',
  menuitem: 'item de menu',
  menuitemcheckbox: 'item de menu',
  menuitemradio: 'item de menu',
  tab: 'aba',
  treeitem: 'item',
  Date: 'data',
  DateTime: 'data e hora',
  InputTime: 'hora',
  ColorWell: 'cor',
  DisclosureTriangle: 'abre e fecha',
};
/** Quebram a linha antes e depois. */
const BLOCO = new Set(
  (
    'heading paragraph listitem list row table grid form main navigation region dialog alertdialog alert status group ' +
    'article banner contentinfo complementary LabelText generic figure blockquote pre Section tabpanel menu tablist radiogroup'
  ).split(' '),
);

const juntar = (s: unknown) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** O que há na página num instante, com os quadros de outro site. */
export interface Vista {
  principal: Instantaneo;
  /** Por nó do iframe. Sem foto: não respondeu, ou é o que pergunta se quem usa é gente (robo). */
  quadros: { q: Quadro; dono: number; robo: boolean; foto?: Instantaneo }[];
}

const MUITO_GRANDE =
  'a página é grande demais para o navegador do compasso. Procure uma versão menor dela: um filtro, uma busca ou menos itens por página';
function conferirEscrito(textos: Iterable<string>): void {
  let letras = 0;
  for (const t of textos) letras += t.length;
  if (letras > MAX_ESCRITO) throw new Recusa(MUITO_GRANDE);
}

export async function olhar(cdp: Cdp, quadros: Pick<Quadros, 'lista' | 'dono'>, sinal?: AbortSignal): Promise<Vista> {
  const foto = async (n: number) => {
    const s = await cdp<Instantaneo>('DOMSnapshot.captureSnapshot', { computedStyles: [] }, n);
    conferirEscrito(s.strings);
    return s;
  };
  // quem conta é o Chromium: a página não tem como mentir, nem esconder os nós na sombra ou num quadro
  const demais = async (n: number) => (await cdp<{ nodes: number }>('Memory.getDOMCounters', {}, n)).nodes > MAX_NOS;
  if (await demais(0)) {
    await cdp('HeapProfiler.collectGarbage'); // os da página de antes ainda contam
    if (await demais(0)) throw new Recusa(MUITO_GRANDE);
  }
  const principal = await foto(0);
  const outros = quadros.lista().map(async (q, i) => {
    const robo = verificaRobo(q.url);
    const dono = await doQuadro(quadros.dono(q), sinal);
    const pode = !robo && dono && i < MAX_QUADROS && (await doQuadro(demais(q.n), sinal)) === false;
    return { q, dono, robo, foto: pode ? await doQuadro(foto(q.n), sinal) : undefined };
  });
  return { principal, quadros: (await Promise.all(outros)).flatMap(x => (x.dono ? { ...x, dono: x.dono } : [])) };
}

export interface Pagina {
  principal: Arvore;
  /** Por nó do iframe. */
  quadros: Map<number, Arvore>;
  /** Tem coisa demais: veio só o que está na tela e perto dela. */
  parcial?: boolean;
  /** Os iframes que perguntam se quem usa é gente. */
  robos?: Set<number>;
  /** Têm quem ouça o clique, sem ser botão nem link: comum em sistema feito com div. */
  clicaveis: Set<number>;
}

async function arvore(cdp: Cdp, quadro: number, frameId?: string): Promise<Arvore> {
  const { nodes } = await cdp<{ nodes: NoAx[] }>('Accessibility.getFullAXTree', frameId ? { frameId } : {}, quadro);
  conferirEscrito(nodes.map(n => String(n.name?.value ?? ''))); // o nome de um botão pode repetir a página inteira
  return { nos: new Map(nodes.map(n => [n.nodeId, n])), raiz: nodes[0] };
}

/** Só os ramos destes nós, como se fossem a página. */
async function ramos(cdp: Cdp, dos: number[]): Promise<Arvore> {
  const partes = await Promise.all(
    dos.map(backendNodeId =>
      cdp<{ nodes: NoAx[] }>('Accessibility.queryAXTree', { backendNodeId }).catch(() => ({ nodes: [] })),
    ),
  );
  const nos = new Map(partes.flatMap(p => p.nodes).map(n => [n.nodeId, n]));
  const soltos = [...nos.values()].filter(n => !nos.has(n.parentId ?? ''));
  return { nos, raiz: { nodeId: '', childIds: soltos.map(n => n.nodeId) } };
}

/** Lê tudo de uma vez; a vista já passou pelos segredos. no: só interessa esta parte. */
export async function trazer(cdp: Cdp, v: Vista, no?: number, sinal?: AbortSignal): Promise<Pagina> {
  const quadros = new Map<number, Arvore>();
  const clicaveis = new Set<number>();
  let parcial = false;
  const deUm = (doc: Instantaneo['documents'][number], n: number, frameId?: string) => {
    if (doc.nodes.nodeName.length <= MUITOS_NOS) return arvore(cdp, n, frameId);
    parcial = no === undefined;
    return ramos(cdp, no === undefined ? pertoDaTela(doc) : [no]);
  };
  async function deUma(s: Instantaneo, n: number): Promise<void> {
    for (const { nodes } of s.documents) {
      const nome = (i: number) => (s.strings[nodes.nodeName[i]] ?? '').toUpperCase();
      for (const i of nodes.isClickable?.index ?? [])
        if (nome(i) !== 'HTML' && nome(i) !== 'BODY') clicaveis.add(nodes.backendNodeId[i]);
      for (const [k, i] of (nodes.contentDocumentIndex?.index ?? []).entries()) {
        const doc = s.documents[nodes.contentDocumentIndex!.value[k]];
        const frameId = doc && s.strings[doc.frameId];
        if (frameId) quadros.set(nodes.backendNodeId[i], await deUm(doc, n, frameId));
      }
    }
  }
  await deUma(v.principal, 0);
  const deFora = v.quadros.map(async ({ q, dono, foto }) => {
    if (!foto) return;
    await doQuadro(deUma(foto, q.n), sinal);
    const a = await doQuadro(deUm(foto.documents[0], q.n), sinal);
    if (a) quadros.set(dono, { ...a, site: URL.parse(q.url)?.host });
  });
  await Promise.all(deFora);
  const robos = new Set(v.quadros.filter(x => x.robo).map(x => x.dono));
  const principal = await deUm(v.principal.documents[0], 0);
  return { principal, quadros, robos, clicaveis, parcial };
}

export interface Pedido {
  /** Só o que se clica ou preenche, e os títulos. */
  soAcoes?: boolean;
  /** Só esta parte. */
  no?: number;
}

/** A página em texto e os códigos que apareceram. Pura. */
export function escrever(p: Pagina, segredos: Segredos, o: Pedido = {}): { linhas: string[]; refs: number[] } {
  const linhas: string[] = [];
  const refs: number[] = [];
  let linha = '';
  const quebrar = () => {
    if (linha.trim()) linhas.push(linha.trim());
    linha = '';
  };
  const por = (s: string) => {
    linha += `${linha && !linha.endsWith(' ') ? ' ' : ''}${s}`;
    if (o.soAcoes) quebrar();
  };
  const filhos = (a: Arvore, n: NoAx) => (n.childIds ?? []).flatMap(id => a.nos.get(id) ?? []);
  const papel = (n: NoAx) => (n.ignored ? '' : (n.role?.value ?? ''));
  const prop = (n: NoAx, nome: string) => n.properties?.find(x => x.name === nome)?.value?.value;
  const alguem = (a: Arvore, n: NoAx, f: (x: NoAx) => boolean): boolean =>
    filhos(a, n).some(x => f(x) || alguem(a, x, f));
  /** O texto do ramo, até passar do que cabe num clicável: um dentro do outro, o de baixo seria lido uma vez para cada um. */
  const textoDe = (a: Arvore, n: NoAx): string => {
    let t = '';
    alguem(a, { nodeId: '', childIds: [n.nodeId] }, x => {
      if (papel(x) === 'StaticText') t = juntar(`${t} ${String(x.name?.value ?? '').slice(0, 1000)}`);
      return t.length > MAX_CLICAVEL;
    });
    return t;
  };

  function deUso(a: Arvore, n: NoAx, tipo: string): void {
    const no = n.backendDOMNodeId!;
    refs.push(no);
    const senha = segredos.eCampo(no);
    const nome = juntar(n.name?.value);
    let s = `[${codigoDe(no)}] ${senha ? 'campo de senha' : tipo}${nome ? ` "${segredos.curto(nome, MAX_VALOR)}"` : ''}`;
    const valor = juntar(n.value?.value);
    if (senha) s += valor ? ' = •••' : ' (vazio)';
    else if (valor && valor !== nome) s += ` = "${segredos.curto(valor, MAX_VALOR)}"`;
    const marcado = prop(n, 'checked');
    if (marcado !== undefined) s += marcado === 'true' || marcado === true ? ' (marcado)' : ' (desmarcado)';
    if (prop(n, 'selected') === true) s += ' (escolhido)';
    if (prop(n, 'expanded') !== undefined) s += prop(n, 'expanded') ? ' (aberto)' : ' (fechado)';
    if (prop(n, 'disabled')) s += ' (desligado)';
    if (prop(n, 'readonly')) s += ' (só leitura)';
    const invalido = prop(n, 'invalid');
    if (invalido && invalido !== 'false') s += ' (inválido)';
    if (papel(n) === 'combobox') {
      const opcoes: string[] = [];
      alguem(a, n, x => {
        if (papel(x) === 'option') opcoes.push(juntar(x.name?.value));
        return false;
      });
      const mais = opcoes.length > MAX_OPCOES ? ` e mais ${opcoes.length - MAX_OPCOES}` : '';
      if (opcoes.length) s += ` {${opcoes.slice(0, MAX_OPCOES).join('; ')}${mais}}`;
    }
    por(s);
  }

  function ver(a: Arvore, n: NoAx, noRotulo: string[]): void {
    const r = papel(n);
    const no = n.backendDOMNodeId;
    const tipo = DE_USO[r];
    if (tipo && no) {
      deUso(a, n, tipo);
      if (r === 'listbox' || r === 'treeitem') for (const f of filhos(a, n)) ver(a, f, noRotulo);
      return;
    }
    if (r === 'StaticText') {
      const t = juntar(n.name?.value);
      if (!o.soAcoes && t && !noRotulo.includes(t)) por(t); // o nome do campo já traz o rótulo
      return;
    }
    if (r === 'Iframe') {
      quebrar();
      const dentro = p.quadros.get(no ?? 0);
      const nome = juntar(n.name?.value);
      const robo = p.robos?.has(no ?? 0);
      const porque = robo
        ? ' (pergunta se quem usa é gente: não mexa nele. Se travar o que você quer, chame o dono, que pode assumir a aba)'
        : ' (de outro endereço: não deu para ler)';
      const site = dentro?.site ? ` de ${dentro.site}` : '';
      por(`quadro${nome ? ` "${segredos.curto(nome, MAX_VALOR)}"` : ''}${site}${dentro ? ':' : porque}`);
      quebrar();
      if (dentro?.raiz) ver(dentro, dentro.raiz, []);
      return quebrar();
    }
    if (no && p.clicaveis.has(no) && !alguem(a, n, x => !!DE_USO[papel(x)] || papel(x) === 'Iframe')) {
      const t = textoDe(a, n) || juntar(n.name?.value);
      if (t.length <= MAX_CLICAVEL) {
        refs.push(no);
        por(`[${codigoDe(no)}] clicável${t ? ` "${t}"` : ' (sem texto)'}`);
        return;
      }
    }
    if (r === 'heading') {
      quebrar();
      const t = juntar(n.name?.value);
      const comUso = alguem(a, n, x => !!DE_USO[papel(x)]);
      if (t && !comUso) {
        por(`${'#'.repeat(Math.min(6, Number(prop(n, 'level')) || 1))} ${t}`);
        return quebrar();
      }
    }
    if ((r === 'image' || r === 'img') && !o.soAcoes) {
      const t = juntar(n.name?.value);
      if (t) por(`(imagem "${segredos.curto(t, MAX_VALOR)}")`);
      return;
    }
    const celula = /^(cell|gridcell|columnheader|rowheader)$/.test(r);
    if (celula && linha.trim() && !o.soAcoes) linha += ' |';
    if (BLOCO.has(r)) quebrar();
    if ((r === 'dialog' || r === 'alertdialog') && !o.soAcoes) {
      por(`janela "${juntar(n.name?.value)}":`);
      quebrar();
    }
    const rotulo: string[] = [];
    if (r === 'LabelText')
      alguem(a, n, x => {
        if (DE_USO[papel(x)]) rotulo.push(juntar(x.name?.value));
        return false;
      });
    for (const f of filhos(a, n)) ver(a, f, r === 'LabelText' ? rotulo : noRotulo);
    if (BLOCO.has(r)) quebrar();
  }

  if (p.parcial)
    linhas.push(
      '[a página é muito grande: aqui está só o que aparece na tela e perto dela. Use o passo rolar e leia de novo para ver o resto]',
    );
  if (o.no === undefined) {
    if (p.principal.raiz) ver(p.principal, p.principal.raiz, []);
  } else
    for (const a of [p.principal, ...p.quadros.values()])
      for (const n of a.nos.values())
        if (n.backendDOMNodeId === o.no && papel(n) !== 'InlineTextBox') {
          ver(a, n, []);
          quebrar();
        }
  quebrar();
  // juntas: o que a página reparte em várias linhas também sai coberto, antes de o corte por tamanho dividir a leitura
  return { linhas: segredos.limpar(linhas.join('\n')).split('\n'), refs };
}

/** Corta numa linha inteira, dizendo quanto ficou de fora. Pura. */
export function caber(linhas: string[], max = PADRAO_LETRAS): string {
  const teto = Math.min(MAX_LETRAS, Math.max(200, max));
  let usado = 0;
  let i = 0;
  while (i < linhas.length && usado + linhas[i].length + 1 <= teto) usado += linhas[i++].length + 1;
  if (i === linhas.length) return linhas.join('\n');
  const cabe = i ? linhas.slice(0, i) : [linhas[0].slice(0, teto)];
  const fora = linhas.join('\n').length - cabe.join('\n').length;
  return `${cabe.join('\n')}\n[cortado: faltam ${fora} letras. Leia com ref, com modo acoes ou com um max maior]`;
}
