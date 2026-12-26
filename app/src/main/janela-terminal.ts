// A janela do Windows de um terminal que saiu da grade: onde abre, o lugar lembrado e o fechar. O que vai dentro dela e a
// volta do terminal são do janelas.ts.
import { BrowserWindow, screen, type BrowserWindowConstructorOptions } from 'electron';
import * as fs from 'fs';
import { aplicarIcone } from './icone';
import { lugarDaJanela, type JanelaAberta } from './janelas';
import { pintar } from './moldura';
import { Pagina } from './pagina';

const abertas = new Set<BrowserWindow>();

function ler(arquivo: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch {
    return undefined; // primeira vez, ou estragado: abre no meio da tela principal
  }
}

/** arquivo: onde fica o lugar da última. aparencia: o que toda janela do compasso tem igual. */
export function abrirJanelaTerminal(
  arquivo: string,
  aparencia: BrowserWindowConstructorOptions,
  fechou: () => void,
): JanelaAberta {
  const principal = screen.getPrimaryDisplay();
  const telas = [principal, ...screen.getAllDisplays().filter(t => t.id !== principal.id)].map(t => t.workArea);
  const { maximizada, ...lugar } = lugarDaJanela(
    ler(arquivo),
    telas,
    [...abertas].map(w => w.getNormalBounds()),
  );
  const win = new BrowserWindow({ ...aparencia, ...lugar, minWidth: 560, minHeight: 300 }); // menos que isso corta "Trazer de volta" de quem chama
  abertas.add(win);
  aplicarIcone(win);
  win.setBounds(lugar); // numa tela com outra escala, o tamanho dado na criação sai na escala da principal
  if (maximizada) win.maximize();

  const guardar = () => {
    try {
      fs.writeFileSync(arquivo, JSON.stringify({ ...win.getNormalBounds(), maximizada: win.isMaximized() }));
    } catch (e) {
      console.error(`[janela] não guardei o lugar: ${(e as Error).message}`); // só vale para a próxima abrir ali
    }
  };
  win.on('close', guardar);
  win.on('closed', () => {
    abertas.delete(win);
    fechou();
  });
  const pagina = new Pagina(win.webContents);
  pagina.wc.on('render-process-gone', () => win.destroy()); // sem página não há "Trazer de volta": o terminal volta já
  pagina.receber('janela-cores', (...cores) => pintar(win, ...cores));
  return {
    pagina,
    mostrar: () => {
      if (win.isMinimized()) win.restore();
      win.focus();
    },
    fechar: () => {
      if (win.isDestroyed()) return;
      guardar();
      win.destroy();
    },
  };
}
