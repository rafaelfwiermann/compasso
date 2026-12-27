// Os downloads do navegador do dono: onde guardar e como vão, para o painel dizer. Se pode baixar, quem decide é o
// navegador.ts. Do Electron, só os tipos.
import { app } from 'electron';
import type { DownloadItem } from 'electron';
import * as path from 'path';

export class Baixados {
  private linhas: { nome: string; situacao: string }[] = [];

  constructor(private mudou: () => void) {}

  get textos(): string[] {
    return this.linhas.map(b => `${b.nome}: ${b.situacao}`);
  }

  /** Quem pergunta onde guardar é a janela do Windows; o arquivo nunca abre sozinho. */
  levar(item: DownloadItem, nome: string): void {
    item.setSaveDialogOptions({ title: 'Onde guardar', defaultPath: path.join(app.getPath('downloads'), nome) });
    const linha = { nome, situacao: 'começando' };
    this.linhas = [...this.linhas, linha].slice(-3);
    item.on('updated', (_e, estado) => {
      const [veio, total] = [item.getReceivedBytes(), item.getTotalBytes()];
      linha.situacao =
        estado === 'interrupted' ? 'parou no meio' : total ? `${Math.floor((veio / total) * 100)}%` : 'baixando';
      this.mudou();
    });
    item.once('done', (_e, estado) => {
      linha.nome = path.basename(item.getSavePath()) || nome;
      linha.situacao =
        estado === 'completed' ? 'guardado' : estado === 'cancelled' ? 'cancelado' : 'não terminou de baixar';
      this.mudou();
    });
    this.mudou();
  }
}
