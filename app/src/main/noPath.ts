// Procurar um programa no PATH, para o Claude, as outras IAs, o PowerShell e o que o servidor mandar abrir. Olha as
// pastas em vez de usar o where.exe: a saída dele vem na página de código do console e estraga o acento.
import * as fs from 'fs';
import * as path from 'path';

export function ehArquivo(f: string): boolean {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
}

// O atalho da Microsoft Store (WindowsApps) abre, mas o stat falha nele: só o lstat o vê.
function estaLa(f: string): boolean {
  try {
    return !fs.lstatSync(f).isDirectory();
  } catch {
    return false;
  }
}

/**
 * O que há no PATH com esses nomes, na ordem das pastas e, em cada uma, na dos nomes. Traz também o atalho da Store:
 * quem precisa de arquivo de verdade filtra com ehArquivo.
 */
export function noPath(env: NodeJS.ProcessEnv, nomes: string[]): string[] {
  const chave = Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? '';
  return (env[chave] ?? '')
    .split(';')
    .map(item => item.replace(/"/g, '').trim())
    .filter(pasta => path.isAbsolute(pasta)) // relativa dependeria da pasta atual, onde pode haver um programa plantado
    .flatMap(pasta => nomes.map(n => path.join(pasta, n)))
    .filter(estaLa);
}
