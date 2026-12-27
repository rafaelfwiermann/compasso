// Um node.exe no lugar de um programa (claude, codex, agy): elo de uma cópia só. Cada cópia nova custa 1 a 3 s na primeira
// execução (o antivírus a confere); o elo de uma já conferida, milésimos. A cópia fica no %TEMP% de uma rodada para a outra.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

function copia(): string {
  // o elo do próprio node.exe instalado não serve: gravar por ele estragaria o Node do computador
  const tamanho = fs.statSync(process.execPath).size;
  const alvo = path.join(os.tmpdir(), `compasso-teste-node-${process.versions.node}-${tamanho}.exe`);
  const inteira = () => fs.statSync(alvo, { throwIfNoEntry: false })?.size === tamanho;
  if (inteira()) return alvo;
  const minha = `${alvo}.${process.pid}`;
  fs.copyFileSync(process.execPath, minha);
  try {
    fs.renameSync(minha, alvo);
  } catch (e) {
    fs.rmSync(minha);
    if (!inteira()) throw e; // outro arquivo de teste não chegou antes: o erro é de verdade
  }
  return alvo;
}

/**
 * Põe o node.exe de mentira em destino. O que já estiver lá é apagado, nunca gravado por cima: pode ser outro elo, e a
 * gravação alcançaria a cópia de todos. Quem for trocar o arquivo depois também apaga antes.
 */
export function nodeFalso(destino: string): void {
  fs.rmSync(destino, { force: true });
  fs.linkSync(copia(), destino);
}
