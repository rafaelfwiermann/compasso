// As paletas (ver tema.css) e a aparência guardada. Script comum, carregado no <head>: a paleta vale no primeiro quadro.

type Paleta = 'preto' | 'vivo' | 'quente';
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

/** Cores do xterm.js de cada paleta; background é o mesmo de --fundo. */
const TEMAS: Record<Paleta, import('@xterm/xterm').ITheme> = {
  preto: {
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
  },
  vivo: {
    background: '#000000',
    foreground: '#ffffff',
    cursor: '#ff7a3d',
    cursorAccent: '#000000',
    selectionBackground: '#6b2e12',
    scrollbarSliderBackground: '#74747f80',
    scrollbarSliderHoverBackground: '#74747f',
    scrollbarSliderActiveBackground: '#b0b0ba',
    black: '#2c2c33',
    red: '#ff619c',
    green: '#2ee67a',
    yellow: '#ffd000',
    blue: '#4da6ff',
    magenta: '#e879f9',
    cyan: '#22d3c5',
    white: '#e4e4ea',
    brightBlack: '#90909c',
    brightRed: '#ff7a9b',
    brightGreen: '#7dffac',
    brightYellow: '#ffe566',
    brightBlue: '#8cc8ff',
    brightMagenta: '#f3a8ff',
    brightCyan: '#6ff5e8',
    brightWhite: '#ffffff',
  },
  quente: {
    background: '#040201',
    foreground: '#fbf3ea',
    cursor: '#e8825a',
    cursorAccent: '#040201',
    selectionBackground: '#52301d',
    scrollbarSliderBackground: '#7d685980',
    scrollbarSliderHoverBackground: '#7d6859',
    scrollbarSliderActiveBackground: '#b3a293',
    black: '#31231b',
    red: '#ff6c93',
    green: '#9ccb72',
    yellow: '#f5b23e',
    blue: '#8fb0d6',
    magenta: '#d497b8',
    cyan: '#7fc2b0',
    white: '#e3d8cc',
    brightBlack: '#9c8b7c',
    brightRed: '#ff9aa4',
    brightGreen: '#bbe096',
    brightYellow: '#ffd083',
    brightBlue: '#b0cdee',
    brightMagenta: '#e8b6d2',
    brightCyan: '#a3ddcd',
    brightWhite: '#fff9f2',
  },
};

/** O que está guardado, conferido: paleta desconhecida ou letra fora de 12 a 18 voltam ao padrão. Pura. */
function lerAparencia(paleta: string | null, letra: string | null): Aparencia {
  const n = Number(letra);
  return {
    paleta: paleta !== null && Object.hasOwn(TEMAS, paleta) ? (paleta as Paleta) : 'preto',
    letra: Number.isInteger(n) && n >= LETRA_MIN && n <= LETRA_MAX ? n : 13,
  };
}

const aparencia = lerAparencia(window.localStorage.getItem(CHAVE_PALETA), window.localStorage.getItem(CHAVE_LETRA));
document.documentElement.dataset.cores = aparencia.paleta;
