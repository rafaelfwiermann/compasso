// As paletas (ver tema.css) e a aparência guardada. Script comum, carregado no <head>: a paleta vale no primeiro quadro.

type Paleta = 'preto' | 'grafite' | 'claro';
interface Aparencia {
  paleta: Paleta;
  letra: number; // tamanho da letra dos terminais
}

const LETRA_MIN = 12;
const LETRA_MAX = 18;
const CHAVE_PALETA = 'compasso.paleta';
const CHAVE_LETRA = 'compasso.letra';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const TERMINAL_BASE: import('@xterm/xterm').ITerminalOptions = {
  fontFamily: "'Cascadia Mono', Consolas, monospace",
  lineHeight: 1.0, // acima de 1 abre frestas nas molduras do Claude Code
  // sem isto, crescer com o cursor na última linha puxa linhas do histórico, e o ConPTY escreve por cima delas. Sem o
  // buildNumber de propósito: só mudaria algo no Windows 10, onde desligaria a requebra das linhas ao mudar a largura
  windowsPty: { backend: 'conpty' },
};

/** De que paleta são os terminais de cada uma: no Claro eles seguem pretos. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o config.js
const TERMINAL_DE: Record<Paleta, Paleta> = { preto: 'preto', grafite: 'grafite', claro: 'preto' };

const TERMINAL_PRETO: import('@xterm/xterm').ITheme = {
  background: '#000000',
  foreground: '#f2f2f2',
  cursor: '#d97757',
  cursorAccent: '#000000',
  selectionBackground: '#4a2c20',
  scrollbarSliderBackground: '#6e6e6e80',
  scrollbarSliderHoverBackground: '#6e6e6e',
  scrollbarSliderActiveBackground: '#a3a3a3',
  black: '#2a2a2a',
  red: '#ff6492',
  green: '#86c96a',
  yellow: '#e6b455',
  blue: '#74a9e0',
  magenta: '#c98fd0',
  cyan: '#5fc4b8',
  white: '#d6d6d6',
  brightBlack: '#8c8c8c',
  brightRed: '#ff97a9',
  brightGreen: '#ade092',
  brightYellow: '#ffd27f',
  brightBlue: '#9cc6f5',
  brightMagenta: '#e3b2e8',
  brightCyan: '#8fe0d6',
  brightWhite: '#ffffff',
};

/**
 * O que a busca destaca (busca.ts), cinza para não disputar com o amarelo de quem chama. É mais contorno que fundo: a letra
 * apagada do Claude Code sumiria num cinza mais claro. Os terminais são escuros nas três paletas.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o busca.js
const BUSCA_CORES = {
  matchBackground: '#2c2c2c',
  matchBorder: '#7a7a7a',
  matchOverviewRuler: '#7a7a7a',
  activeMatchBackground: '#2c2c2c',
  activeMatchBorder: '#ffffff',
  activeMatchColorOverviewRuler: '#ffffff',
};

/** Cores do xterm.js de cada paleta; background é o mesmo de --terminal. */
const TEMAS: Record<Paleta, import('@xterm/xterm').ITheme> = {
  preto: TERMINAL_PRETO,
  grafite: {
    background: '#202020',
    foreground: '#eeeeee',
    cursor: '#e08562',
    cursorAccent: '#202020',
    selectionBackground: '#5e3d30',
    scrollbarSliderBackground: '#8f8f8f80',
    scrollbarSliderHoverBackground: '#8f8f8f',
    scrollbarSliderActiveBackground: '#c2c2c2',
    black: '#404040',
    red: '#ff7ba0',
    green: '#8fd073',
    yellow: '#eabc62',
    blue: '#86b6e8',
    magenta: '#d29ed9',
    cyan: '#6fcdc1',
    white: '#d8d8d8',
    brightBlack: '#a0a0a0',
    brightRed: '#ffa3b3',
    brightGreen: '#b4e49b',
    brightYellow: '#ffd78c',
    brightBlue: '#a9cef7',
    brightMagenta: '#e7baec',
    brightCyan: '#9ae5dc',
    brightWhite: '#ffffff',
  },
  claro: TERMINAL_PRETO,
};

/** O que está guardado, conferido: paleta desconhecida ou letra fora de 12 a 18 voltam ao padrão. Quem tinha Vivo ou
 * Quente, que saíram, fica no Grafite. Pura. */
function lerAparencia(paleta: string | null, letra: string | null): Aparencia {
  const n = Number(letra);
  if (paleta === 'vivo' || paleta === 'quente') paleta = 'grafite';
  return {
    paleta: paleta !== null && Object.hasOwn(TEMAS, paleta) ? (paleta as Paleta) : 'preto',
    letra: Number.isInteger(n) && n >= LETRA_MIN && n <= LETRA_MAX ? n : 13,
  };
}

const aparencia = lerAparencia(window.localStorage.getItem(CHAVE_PALETA), window.localStorage.getItem(CHAVE_LETRA));
document.documentElement.dataset.cores = aparencia.paleta;

/** Os botões da janela e o fundo dela são do main: recebem as cores da paleta. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa são o renderer.js, o janela-terminal.js e o home-pagina.js
function pintarJanela(ponte: Pick<import('../comum/ipc').Ponte, 'coresJanela'>) {
  const cor = (nome: string) => window.getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
  ponte.coresJanela(cor('--moldura'), cor('--texto-suave')); // --moldura: a barra segue num tom só por trás deles
}
