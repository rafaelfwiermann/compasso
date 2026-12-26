// Quem lê os arquivos que o dono abre dentro do compasso: confere o caminho, o tipo e o tamanho, decodifica e vigia. A página
// nunca lê sozinha, e nada aqui escreve no disco. Sem Electron aqui (test/arquivos.test.ts).
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Achado, Codificacao, FichaArquivo } from '../comum/arquivos';
import type { Mandar, Receber } from './pagina';
import { abrirFora, comFora, marcaDe, type AbreFora } from './programas';

const win = path.win32;
export const MAX_LEITURA = 2 * 1024 * 1024;
export const MAX_LINHAS = 50_000;
/** Pela extensão nem se lê: não é texto, e um PDF começa parecendo um. O resto se decide pelo conteúdo. */
const NAO_TEXTO =
  /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|pdf|zip|7z|rar|gz|exe|dll|msi|docx?|xlsx?|pptx?|od[tsp]|mp[34]|wav|avi|mkv|mov)$/i;

const deRede = (p: string) => /^[\\/]{2}/.test(p);
/** O projeto na rede lê o que é dele. */
const sob = (p: string, raiz: string) =>
  deRede(raiz) && win.resolve(p).toLowerCase().startsWith(win.join(raiz, '\\').toLowerCase());

/** Por que este caminho não se abre; '' se pode tentar. Nada aqui toca no disco nem na rede. */
export function recusa(caminho: string, redeLiberada: boolean): string {
  if (/^[\\/]{2}[?.]([\\/]|$)/.test(caminho)) return 'Este tipo de caminho não abre aqui.';
  // só procurar num servidor já entrega a senha de rede a ele
  if (deRede(caminho) && !redeLiberada) return 'Arquivo na rede: arraste o arquivo para o compasso para ler.';
  if (!deRede(caminho) && !/^[a-z]:[\\/]/i.test(caminho)) return 'Só abro caminho completo.';
  const resto = caminho.replace(/^[a-z]:/i, '');
  if (resto.includes(':')) return 'Este caminho aponta para uma parte escondida do arquivo, e não abre aqui.';
  if (resto.split(/[\\/]/).some(p => /^(con|prn|aux|nul|com\d|lpt\d) *(\.[^.]*)?$/i.test(p)))
    return 'Isto é um dispositivo do Windows, e não um arquivo.';
  return '';
}

/** O primeiro de cada grupo que é um arquivo, partindo das bases na ordem. Caminho de rede escrito não é procurado. */
export async function procurar(grupos: string[][], bases: (string | undefined)[], raiz: string): Promise<Achado[]> {
  const vistos = new Map<string, Promise<boolean>>();
  const ehArquivo = (p: string) => {
    let r = vistos.get(p);
    if (!r)
      vistos.set(
        p,
        (r = fs.promises.stat(p).then(
          i => i.isFile(),
          () => false,
        )),
      );
    return r;
  };
  const onde = bases.filter((b, i): b is string => !!b && bases.indexOf(b) === i);
  async function um(candidato: string): Promise<string> {
    if (deRede(candidato)) return '';
    const c = candidato.replace(/^~(?=[\\/])/, os.homedir()).replace(/^\/([a-z])\//i, '$1:/'); // e o /c/ do Git Bash
    const tentar = /^[a-z]:/i.test(c) ? [win.resolve(c)] : onde.map(b => win.resolve(b, c));
    for (const p of tentar) if (!recusa(p, sob(p, raiz)) && (await ehArquivo(p))) return p;
    return '';
  }
  const achados: Achado[] = [];
  for (const grupo of grupos) {
    let achado: Achado = null;
    for (let i = 0; i < grupo.length && !achado; i++) {
      const caminho = await um(grupo[i]);
      if (caminho) achado = { i, caminho };
    }
    achados.push(achado);
  }
  return achados;
}

/** null: não é texto. cortado: os bytes acabam no meio do arquivo. */
export function decodificar(b: Buffer, cortado: boolean): { texto: string; codificacao: Codificacao } | null {
  const utf16 = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : '';
  if (utf16) return { texto: new TextDecoder(utf16).decode(b.subarray(0, b.length & ~1)), codificacao: 'UTF-16' };
  if (b.subarray(0, 8192).includes(0)) return null;
  if (cortado) {
    // no fim de uma linha; sem nenhuma, antes da última letra: meio caractere faria o UTF-8 parecer 1252
    let fim = b.lastIndexOf(10) + 1;
    if (!fim) {
      fim = b.length;
      while (fim > 0 && (b[fim - 1] & 0xc0) === 0x80) fim--;
      if (fim && b[fim - 1] >= 0xc0) fim--;
    }
    b = b.subarray(0, fim);
  }
  try {
    return { texto: new TextDecoder('utf-8', { fatal: true }).decode(b), codificacao: 'UTF-8' };
  } catch {
    return { texto: new TextDecoder('windows-1252').decode(b), codificacao: 'Windows-1252' };
  }
}

function motivo(e: NodeJS.ErrnoException): string {
  if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return 'Este arquivo não existe mais.';
  if (e.code === 'EACCES' || e.code === 'EPERM') return 'O Windows não deixou ler este arquivo. Confira a permissão.';
  if (e.code === 'EBUSY') return 'Outro programa está prendendo este arquivo. Feche-o lá e tente de novo.';
  return `Não consegui ler este arquivo (${e.code ?? e.message}).`;
}

export async function ler(caminho: string, redeLiberada: boolean): Promise<FichaArquivo> {
  const nao = recusa(caminho, redeLiberada);
  if (nao) return { tipo: 'erro', caminho, motivo: nao };
  const p = win.resolve(caminho);
  try {
    const info = await fs.promises.stat(p);
    if (!info.isFile()) return { tipo: 'erro', caminho: p, motivo: 'Isto não é um arquivo que se leia.' };
    const base = { caminho: p, tamanho: info.size, mudou: info.mtimeMs, marca: marcaDe(info) };
    if (NAO_TEXTO.test(p.replace(/[ .]+$/, ''))) return { tipo: 'outro', ...base };
    const quanto = Math.min(info.size, MAX_LEITURA);
    const buffer = Buffer.alloc(quanto);
    const arquivo = await fs.promises.open(p, 'r');
    let lidos = 0;
    try {
      while (lidos < quanto) {
        const { bytesRead } = await arquivo.read(buffer, lidos, quanto - lidos, lidos);
        if (!bytesRead) break; // encolheu enquanto se lia
        lidos += bytesRead;
      }
    } finally {
      await arquivo.close();
    }
    let cortado = info.size > MAX_LEITURA;
    const d = decodificar(buffer.subarray(0, lidos), cortado);
    if (!d) return { tipo: 'outro', ...base };
    const linhas = d.texto.split('\n', MAX_LINHAS + 1);
    if (linhas.length > MAX_LINHAS && linhas[MAX_LINHAS] !== '') {
      d.texto = linhas.slice(0, MAX_LINHAS).join('\n');
      cortado = true;
    }
    return { tipo: 'texto', ...base, ...d, cortado };
  } catch (e) {
    const erro = e as NodeJS.ErrnoException;
    const sumiu = erro.code === 'ENOENT' || erro.code === 'ENOTDIR';
    return { tipo: 'erro', caminho: p, motivo: motivo(erro), sumiu };
  }
}

/**
 * Vigia os abertos: avisa quando um muda, some ou volta. Por consulta de data e tamanho, que vê também a troca por outro
 * arquivo, o apagar e criar de novo e a pasta de rede, sem segurar o arquivo de ninguém.
 */
export function vigia(avisar: (caminho: string, existe: boolean) => void, intervalo = 1000) {
  const vistos = new Map<string, fs.StatsListener>();
  return (caminhos: string[]): void => {
    for (const [c, ouvir] of vistos)
      if (!caminhos.includes(c)) {
        fs.unwatchFile(c, ouvir);
        vistos.delete(c);
      }
    for (const c of caminhos) {
      if (vistos.has(c)) continue;
      // o Node chama na hora se o arquivo não existe
      const ouvir: fs.StatsListener = agora => avisar(c, agora.nlink > 0);
      vistos.set(c, ouvir);
      fs.watchFile(c, { interval: intervalo }, ouvir);
    }
  };
}

/** O que só o Electron faz. */
export interface Windows extends Partial<AbreFora> {
  mostrarNaPasta(caminho: string): void;
  abrirPagina(endereco: string): void;
}
interface Opcoes {
  receber: Receber;
  enviar: Mandar;
  /** As pastas de onde parte um caminho relativo daquele terminal, da primeira à última. */
  bases(id: string): (string | undefined)[];
  /** A pasta do projeto. */
  raiz: string;
  windows?: Windows;
  intervalo?: number;
}

/** Liga os pedidos de uma página. parar(): deixa de vigiar. */
export function ligarArquivos({ receber, enviar, bases, raiz, windows, intervalo }: Opcoes) {
  const arrastados = new Set<string>();
  const chave = (p: string) => win.resolve(p).toLowerCase();
  const liberada = (p: string) => sob(p, raiz) || arrastados.has(chave(p));
  const vigiar = vigia((c, existe) => enviar('arquivo-mudou', c, existe), intervalo);
  receber('arquivo-procurar', (n, { id, grupos }) => {
    void procurar(grupos, bases(id), raiz).then(achados => enviar('arquivo-achados', n, achados));
  });
  receber('arquivo-arrastado', c => void arrastados.add(chave(c)));
  receber('arquivo-ler', (n, c) => {
    void ler(c, liberada(c))
      .then(f => comFora(f, windows?.programaDe))
      .then(ficha => enviar('arquivo-lido', n, ficha));
  });
  receber('arquivo-abrir', pedido => {
    const { abrir, programaDe } = windows ?? {};
    const nao = recusa(pedido.caminho, liberada(pedido.caminho));
    if (nao || !abrir || !programaDe) return enviar('arquivo-aberto', pedido.caminho, nao || 'Não dá para abrir aqui.');
    void abrirFora(pedido, { abrir, programaDe })
      .catch((e: NodeJS.ErrnoException) => motivo(e))
      .then(m => enviar('arquivo-aberto', pedido.caminho, m));
  });
  receber('arquivo-vigiar', lista => vigiar(lista.filter(c => !recusa(c, liberada(c)))));
  receber('arquivo-mostrar', c => {
    if (!recusa(c, liberada(c))) windows?.mostrarNaPasta(win.resolve(c));
  });
  receber('arquivo-link', endereco => windows?.abrirPagina(endereco));
  return { parar: () => vigiar([]) };
}
