// Imagem colada ou arrastada num terminal: confere, grava na pasta de prints que o servidor informar e devolve o texto a
// colar na linha. A tela nunca diz onde gravar. Sem Electron aqui: testado em node puro (test/imagens.test.ts).
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { MAX_BYTES, MAX_IMAGENS, type ImagemColada } from '../comum/imagens';
import type { AvulsoTela, ParaRenderer, TipoAvulso } from '../comum/ipc';
import { SEM_RESPOSTA, semSegredo } from './falhas';
import { semResposta } from './pedido';
import type { Servidor } from './servidor';

/** O tipo real, pelos primeiros bytes, já como extensão; '' se não é imagem que os programas leem. */
export function tipoImagem(b: Uint8Array): '' | 'png' | 'jpg' | 'gif' | 'webp' {
  const t = Buffer.from(b.subarray(0, 12)).toString('latin1');
  if (t.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (t.startsWith('\xff\xd8\xff')) return 'jpg';
  if (/^GIF8[79]a/.test(t)) return 'gif';
  if (/^RIFF[\s\S]{4}WEBP/.test(t)) return 'webp';
  return '';
}

/** 2026-12-23-143015-tela-de-acao: a data, e o nome de origem sem espaço nem acento. O print colado vem como "image.png". */
export function nomeGuardado(origem: string, quando: Date): string {
  const d = (n: number) => String(n).padStart(2, '0');
  const dia = `${quando.getFullYear()}-${d(quando.getMonth() + 1)}-${d(quando.getDate())}`;
  const hora = `${d(quando.getHours())}${d(quando.getMinutes())}${d(quando.getSeconds())}`;
  const nome = origem
    .replace(/\.[^.]*$/, '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-|-$/g, '');
  return `${dia}-${hora}-${!nome || nome === 'image' ? 'imagem' : nome}`;
}

/**
 * O caminho como cada programa o reconhece numa colagem. Claude Code, Codex e Antigravity: como o Windows Terminal escreve o
 * arquivo arrastado, entre aspas se há espaço. PowerShell: aspas simples, que não trocam "$" (as curvas também fecham).
 */
export function citar(tipo: TipoAvulso, caminho: string): string {
  if (tipo !== 'terminal') return /\s/.test(caminho) ? `"${caminho}"` : caminho;
  return /^[\w:\\.-]+$/.test(caminho) ? caminho : `'${caminho.replace(/['‘’‚‛]/g, '$&$&')}'`;
}

/**
 * O que colar, na ordem, sem Enter; o espaço separa do que vier depois. Numa colagem só, porque em várias o Claude Code
 * numera primeiro a imagem que carrega antes. O Codex é a exceção: só reconhece um caminho por colagem.
 */
export function colagens(tipo: TipoAvulso, caminhos: string[]): string[] {
  const citados = caminhos.map(c => `${citar(tipo, c)} `);
  return tipo === 'codex' || !citados.length ? citados : [citados.join('')];
}

/** O que dizer quando o disco recusa. */
function motivoDoDisco(e: NodeJS.ErrnoException, pasta: string): string {
  if (e.code === 'ENOSPC')
    return 'O disco está sem espaço, e a imagem não foi guardada. Libere espaço e tente de novo.';
  if (['EACCES', 'EPERM', 'EROFS'].includes(e.code ?? ''))
    return `O Windows não deixou gravar em ${pasta}. Confira a permissão da pasta e tente de novo.`;
  return `Não guardei a imagem em ${pasta}: ${semSegredo(e.message)}`;
}

/** Grava inteiro num temporário e renomeia. */
async function gravar(pasta: string, nome: string, ext: string, dados: Uint8Array, escrever: typeof escreverArquivo) {
  await fs.promises.mkdir(pasta, { recursive: true });
  const temporario = path.join(pasta, `.${randomUUID()}.tmp`);
  try {
    await escrever(temporario, dados);
    // sem await entre conferir e renomear: o rename do Windows troca o arquivo que já existe
    let destino = path.join(pasta, `${nome}.${ext}`);
    for (let n = 2; fs.existsSync(destino); n++) destino = path.join(pasta, `${nome}-${n}.${ext}`);
    fs.renameSync(temporario, destino);
    return destino;
  } catch (e) {
    await fs.promises.rm(temporario, { force: true }).catch(() => {}); // vale o erro da gravação
    throw e;
  }
}
const escreverArquivo = (arquivo: string, dados: Uint8Array): Promise<void> => fs.promises.writeFile(arquivo, dados);

/** Guarda as que servem. erro: por que alguma não entrou; '' se entraram todas. */
export async function guardar(
  pasta: string,
  imagens: ImagemColada[],
  { agora = () => new Date(), escrever = escreverArquivo } = {},
): Promise<{ caminhos: string[]; erro: string }> {
  if (imagens.length > MAX_IMAGENS)
    return { caminhos: [], erro: `São até ${MAX_IMAGENS} imagens por vez. Nenhuma foi guardada: mande menos.` };
  const caminhos: string[] = [];
  const erros: string[] = [];
  for (const { nome, dados } of imagens) {
    const ext = tipoImagem(dados);
    const quem = nome.length > 60 ? `${nome.slice(0, 59)}…` : nome;
    if (!ext) erros.push(`"${quem}" não é uma imagem PNG, JPG, GIF ou WebP.`);
    else if (dados.length > MAX_BYTES)
      erros.push(`"${quem}" passa de ${MAX_BYTES / 1024 / 1024} MB. Diminua a imagem e tente de novo.`);
    else
      try {
        caminhos.push(await gravar(pasta, nomeGuardado(nome, agora()), ext, dados, escrever));
      } catch (e) {
        erros.push(motivoDoDisco(e as Error, pasta));
        break; // o disco recusaria as outras também
      }
  }
  const outras = imagens.length - caminhos.length - 1;
  const mais = outras > 0 ? ` Mais ${outras} não ${outras > 1 ? 'entraram' : 'entrou'}.` : '';
  return { caminhos, erro: erros.length ? erros[0] + mais : '' };
}

interface Opcoes {
  servidor: Pick<Servidor, 'pedir' | 'alvo' | 'ws'>;
  /** undefined: o terminal é de um agente. */
  avulso(id: string): Pick<AvulsoTela, 'tipo' | 'missao'> | undefined;
  responder(...a: ParaRenderer['imagens-guardadas']): void;
}

/** Recebe o 'imagens-guardar' da tela. Um pedido por vez, para os caminhos saírem na ordem em que o dono colou. */
export function imagens({ servidor, avulso, responder }: Opcoes) {
  let fila = Promise.resolve();
  async function atender(id: string, lista: ImagemColada[]): Promise<void> {
    try {
      const solto = avulso(id);
      const dono = solto ? `missao=${solto.missao}` : `agente=${servidor.alvo(id).agente}`;
      const rota = `/api/prints?ws=${encodeURIComponent(servidor.ws())}&${dono}`;
      const { pasta } = await servidor.pedir<{ pasta: string }>(rota, undefined, 5000);
      const { caminhos, erro } = await guardar(pasta, lista);
      responder(id, colagens(solto?.tipo ?? 'claude', caminhos), erro);
    } catch (e) {
      const motivo = semResposta(e as Error) ? SEM_RESPOSTA : semSegredo((e as Error).message);
      responder(id, [], `A imagem não foi guardada. ${motivo}`);
    }
  }
  return (id: string, lista: ImagemColada[]): Promise<void> => (fila = fila.then(() => atender(id, lista)));
}
