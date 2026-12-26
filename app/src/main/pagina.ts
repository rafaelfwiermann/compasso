// Uma página do app (a Home ou a de um projeto): o que ela pode fazer, as mensagens dela e a recarga. As mensagens vêm do
// canal da própria página, então cada uma só fala do que foi ligado a ela. Do Electron, só os tipos: a página de verdade
// vem de fora (test/projeto.test.ts usa uma de mentira).
import type { WebContents, WebPreferences } from 'electron';
import * as path from 'path';
import { validar, type ParaMain, type ParaRenderer } from '../comum/ipc';
import { ehF5, Tela } from './recarga';

export const PREFERENCIAS: WebPreferences = {
  preload: path.join(__dirname, '..', 'preload', 'index.js'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  backgroundThrottling: false,
};

export type Mandar = <C extends keyof ParaRenderer>(canal: C, ...a: ParaRenderer[C]) => void;
export type Receber = <C extends keyof ParaMain>(canal: C, f: (...a: ParaMain[C]) => void) => void;

export class Pagina {
  /** Tudo para a página passa por ela, que guarda o necessário para repor após a recarga. */
  readonly tela: Tela;
  private recarregando?: Promise<void>;

  constructor(readonly wc: WebContents) {
    this.tela = new Tela(
      (canal, ...a) => {
        if (!wc.isDestroyed()) wc.send(canal, ...a);
      },
      script => this.rodar(script),
    );
    wc.on('will-navigate', e => e.preventDefault()); // a página é local e fixa
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('did-finish-load', () => this.tela.repor()); // só depois de recarregar() há o que repor
    wc.on('console-message', e => {
      if (e.level === 'error' || e.level === 'warning')
        console.error(`[renderer] ${e.message} (${e.sourceId}:${e.lineNumber})`);
    });
    this.receber('tela-reorganizar', () => void this.recarregar());
  }

  readonly enviar: Mandar = (canal, ...a) => this.tela.enviar(canal, ...a);

  /** Argumentos validados; mensagem inválida é descartada com log. */
  readonly receber: Receber = (canal, f) => {
    this.wc.ipc.on(canal, (_e, ...args: unknown[]) => {
      try {
        f(...validar(canal, args));
      } catch (err) {
        console.error(`[ipc] ${(err as Error).message}`);
      }
    });
  };

  async rodar(script: string): Promise<void> {
    if (!this.wc.isDestroyed()) await this.wc.executeJavaScript(script);
  }

  async carregar(nome: string): Promise<void> {
    await this.wc.loadFile(path.join(__dirname, '..', 'renderer', nome));
    this.tela.repetir();
  }

  /** Uma recarga por vez: quem pede no meio dela espera a mesma. */
  recarregar(): Promise<void> {
    return (this.recarregando ??= new Promise<void>(ok => {
      if (this.wc.isDestroyed()) return ok();
      this.tela.prender();
      this.wc.once('did-stop-loading', () => ok());
      this.wc.reload();
    }).finally(() => (this.recarregando = undefined)));
  }

  /** O F5 vai para a tela, que decide (janela aberta) e pede a recarga; desligado, para o programa de dentro. */
  ouvirF5(ligado: () => boolean): void {
    this.wc.on('before-input-event', (e, tecla) => {
      if (!ligado() || !ehF5(tecla)) return;
      e.preventDefault();
      if (!tecla.isAutoRepeat) this.enviar('f5');
    });
  }
}
