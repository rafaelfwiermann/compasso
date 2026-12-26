// Uma página sem Electron: guarda o que o lado principal mandou e deixa o teste falar como a tela.
import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import type { ParaMain, ParaRenderer } from '../comum/ipc';
import { Pagina } from '../main/pagina';

export function paginaFalsa() {
  const mandados: { canal: string; a: unknown[] }[] = [];
  const ipc = new EventEmitter();
  const wc = Object.assign(new EventEmitter(), {
    ipc,
    isDestroyed: () => false,
    setWindowOpenHandler: () => {},
    executeJavaScript: async () => {},
    loadFile: async () => void wc.emit('did-finish-load'),
    send: (canal: string, ...a: unknown[]) => void (mandados.push({ canal, a }), wc.emit('mandou', canal, ...a)),
  });
  const pagina = new Pagina(wc as unknown as WebContents);
  return {
    pagina,
    /** A tela manda uma mensagem. */
    tela: <C extends keyof ParaMain>(canal: C, ...a: ParaMain[C]) => void ipc.emit(canal, {}, ...a),
    aoMandar: (f: (canal: string, ...a: unknown[]) => void) => void wc.on('mandou', f),
    de: <C extends keyof ParaRenderer>(canal: C) =>
      mandados.filter(m => m.canal === canal).map(m => m.a as ParaRenderer[C]),
  };
}
