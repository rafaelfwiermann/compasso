// O que toda janela do compasso tem igual: a barra sem moldura do Windows, os botões e o fundo nas cores da paleta, que
// ficam guardadas para a próxima já abrir certa.
import { app, type BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { validar, type ParaMain } from '../comum/ipc';
import { PREFERENCIAS } from './pagina';

const ALTURA_TITULO = 39; // --barra (tema.css) menos a linha de baixo, que passa por baixo dos botões
const arquivoCores = () => path.join(app.getPath('userData'), 'janela-cores.json');

/** Cores do fundo e dos botões da janela: quem manda é a paleta da tela. */
export function coresGuardadas(): ParaMain['janela-cores'] {
  try {
    return validar('janela-cores', JSON.parse(fs.readFileSync(arquivoCores(), 'utf8')));
  } catch {
    return ['#131313', '#a3a3a3']; // --moldura e --texto-suave da paleta preta, padrão (tema.css)
  }
}
export function guardarCores(...cores: ParaMain['janela-cores']): void {
  fs.writeFileSync(arquivoCores(), JSON.stringify(cores));
}

const botoes = (fundo: string, simbolos: string) => ({ color: fundo, symbolColor: simbolos, height: ALTURA_TITULO });

export function opcoesDaJanela(): BrowserWindowConstructorOptions {
  const [fundo, simbolos] = coresGuardadas();
  return {
    backgroundColor: fundo,
    titleBarStyle: 'hidden',
    titleBarOverlay: botoes(fundo, simbolos),
    title: 'compasso',
    webPreferences: PREFERENCIAS,
  };
}

export function pintar(win: BrowserWindow, ...[fundo, simbolos]: ParaMain['janela-cores']): void {
  win.setBackgroundColor(fundo);
  win.setTitleBarOverlay(botoes(fundo, simbolos));
}
