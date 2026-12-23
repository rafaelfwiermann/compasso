// A conta da grade dos painéis: quantos cabem legíveis na área, em quantas colunas, e onde fica cada um; com o orquestrador
// no meio dos outros ou fixado na lateral. Só funções puras: quem aplica na página é paineis.ts. Script comum (sem import),
// antes de paineis.js.

const MAX_COLUNAS = 4;
const MAX_A_VISTA = 12; // painéis, contando o orquestrador

/** Quem roda e não coube na grade, por ordem de chegada. Pura. */
const foraDaTela = (a: Arranjo) => a.ids.filter(id => id !== a.orq && !a.vista.includes(id) && !a.mortos.includes(id));

interface Area {
  largura: number; // px
  altura: number; // px
  letra: number; // a dos terminais
}

/** Valores de grid-template e, na ordem dos painéis, de grid-column e grid-row. */
interface Grade {
  colunas: string;
  linhas: string;
  celulas: { coluna: string; linha: string }[];
}

// px de um painel que não viram texto: barra de rolagem e recuo do xterm; cabeçalho e recuo. Fora: a linha e o fio dela.
// shortcut: a célula vem do tamanho da letra (conferida com escala de 100%); noutra escala do Windows pode variar, e aí
// medir a do xterm.
const SOBRA_LARGURA = 20;
const SOBRA_ALTURA = 30;
const ALTURA_FORA = 27;

/** Colunas para n painéis: entre as que deixam 50x12 de texto, a mais perto de 72x24; no empate, menos filas. Pura. */
function colunasPara(n: number, { largura, altura, letra }: Area, maxColunas: number) {
  const larguraLetra = letra * 0.5858; // Cascadia Mono; com 13, 7.615 x 15
  const alturaLetra = Math.round(letra * 1.163);
  let melhor = { colunas: 1, cabe: false, nota: -1 };
  for (let c = 1; c <= Math.min(maxColunas, n); c++) {
    const texto = Math.max(0, Math.floor(((largura - c + 1) / c - SOBRA_LARGURA) / larguraLetra));
    const linhas = Math.max(0, Math.floor(((altura + 1) / Math.ceil(n / c) - 1 - SOBRA_ALTURA) / alturaLetra));
    const cabe = texto >= 50 && linhas >= 12;
    const nota = Math.min(texto / 72, 1) * Math.min(linhas / 24, 1);
    if (+cabe > +melhor.cabe || (cabe === melhor.cabe && nota >= melhor.nota)) melhor = { colunas: c, cabe, nota };
  }
  return melhor;
}

/**
 * A grade de n painéis na área: colunas, filas, quantos ficam à vista e quantos caberiam (cabem). Se nem um cabe
 * legível, um fica assim mesmo. Pura.
 */
function caberPaineis(n: number, area: Area, maxColunas = MAX_COLUNAS, maxAVista = MAX_A_VISTA) {
  const semFora = { ...area, altura: area.altura - ALTURA_FORA };
  const limite = (onde: Area) => {
    let k = maxAVista;
    while (k > 1 && !colunasPara(k, onde, maxColunas).cabe) k--;
    return k;
  };
  let cabem = limite(area);
  if (n > cabem) cabem = limite(semFora); // a linha "Fora da tela" come altura
  const aVista = Math.min(n, cabem);
  const { colunas } = colunasPara(aVista, n > aVista ? semFora : area, maxColunas);
  return { colunas, filas: Math.ceil(aVista / colunas) || 1, aVista, cabem };
}

/**
 * Valores de grid-template e grid-column/row para n painéis em até `colunas`, por linha. A última fila incompleta divide
 * a largura toda. fora: há a linha "Fora da tela" embaixo. Pura.
 */
function gradePaineis(n: number, colunas: number, fora = false): Grade {
  const porFila = Math.min(colunas, n) || 1;
  const filas = Math.ceil(n / porFila) || 1;
  const naUltima = n % porFila || porFila;
  const trilhas = naUltima === porFila ? porFila : porFila * naUltima; // divide pelas duas
  return {
    colunas: `repeat(${trilhas}, minmax(0, 1fr))`,
    linhas: `repeat(${filas}, minmax(0, 1fr))${fora ? ' auto' : ''}`,
    celulas: Array.from({ length: n }, (_, i) => {
      const ultima = i >= n - naUltima;
      const vao = trilhas / (ultima ? naUltima : porFila);
      const posicao = ultima ? i - (n - naUltima) : i % porFila;
      return { coluna: `${1 + posicao * vao} / span ${vao}`, linha: String(Math.floor(i / porFila) + 1) };
    }),
  };
}

/**
 * O orquestrador numa coluna à esquerda, de cima a baixo, da largura de uma coluna da grade com todos (no mínimo duas), e
 * os ajudantes em grade no resto, com a linha "Fora da tela" só embaixo deles. null: alguém ficaria apertado. Pura.
 */
function montarFixado(a: Arranjo, area: Area, maxColunas: number, maxAVista: number) {
  const ajudantes = a.vista.length + foraDaTela(a).length;
  if (!ajudantes) return { arranjo: a, ids: [a.orq!], fora: [], fixado: true, grade: gradePaineis(1, 1) };
  const divisoes = Math.max(2, caberPaineis(1 + ajudantes, area, maxColunas, maxAVista).colunas);
  const largura = (area.largura - divisoes + 1) / divisoes;
  const resto = { ...area, largura: area.largura - largura - 1 };
  const arranjo = arranjarPaineis(a, 'vagas', caberPaineis(ajudantes, resto, maxColunas - 1, maxAVista - 1).cabem);
  const fora = foraDaTela(arranjo);
  const altura = area.altura - (fora.length ? ALTURA_FORA : 0);
  const { colunas, cabe } = colunasPara(arranjo.vista.length, { ...resto, altura }, maxColunas - 1);
  if (!cabe || !colunasPara(1, { ...area, largura }, 1).cabe) return null;
  const g = gradePaineis(arranjo.vista.length, colunas, fora.length > 0);
  const celulas = g.celulas.map(c => ({ ...c, coluna: c.coluna.replace(/^\d+/, n => String(Number(n) + 1)) }));
  return {
    arranjo,
    ids: [a.orq!, ...arranjo.vista],
    fora,
    fixado: true,
    grade: {
      colunas: `calc((100% - ${divisoes - 1}px) / ${divisoes}) ${g.colunas}`,
      linhas: g.linhas,
      celulas: [{ coluna: '1', linha: '1 / -1' }, ...celulas],
    },
  };
}

/**
 * Do arranjo e da área: quem fica à vista (ids, na ordem da grade, o orquestrador primeiro), o arranjo ajustado ao que
 * cabe e a grade. fixar: o orquestrador na lateral, se couber (fixado). Pura.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a paineis.js
function montarPaineis(
  a: Arranjo,
  area: Area,
  fixar = false,
  maxColunas = MAX_COLUNAS,
  maxAVista = MAX_A_VISTA,
): { arranjo: Arranjo; ids: string[]; fora: string[]; fixado: boolean; grade: Grade } {
  const orq = a.semOrq ? null : a.orq;
  const naLateral = fixar && orq !== null && montarFixado(a, area, maxColunas, maxAVista);
  if (naLateral) return naLateral;
  const doOrq = orq === null ? 0 : 1;
  const n = doOrq + a.vista.length + foraDaTela(a).length;
  const { cabem } = caberPaineis(n, area, maxColunas, maxAVista);
  const arranjo = arranjarPaineis(a, 'vagas', cabem - doOrq);
  const ids = orq === null ? arranjo.vista : [orq, ...arranjo.vista];
  const fora = foraDaTela(arranjo);
  const altura = area.altura - (fora.length ? ALTURA_FORA : 0);
  // conta de novo com quem ficou: quem não pode sair passa do que cabe
  const { colunas } = colunasPara(ids.length, { ...area, altura }, maxColunas);
  return { arranjo, ids, fora, fixado: false, grade: gradePaineis(ids.length, colunas, fora.length > 0) };
}
