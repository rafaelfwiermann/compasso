// Icone do compasso na janela, no Alt+Tab e na barra de tarefas (o app roda pelo electron.exe, que tem o dele).
import { BrowserWindow } from 'electron';
import * as path from 'path';

// de dist/main (ou src/main) para app/recursos: o build nao copia nada
export const caminhoIcone = path.join(__dirname, '..', '..', 'recursos', 'icone.ico');

export function aplicarIcone(win: BrowserWindow): void {
  win.setIcon(caminhoIcone);
  win.setAppDetails({ appId: 'rlz.compasso', appIconPath: caminhoIcone, appIconIndex: 0 });
}
