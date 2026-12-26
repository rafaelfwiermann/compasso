// Recarga da interface: pelo F5 do dono e, rodando do codigo-fonte, quando um arquivo muda. A pagina recarrega, os
// processos seguem no main: a Tela guarda o que repor. Sem Electron aqui: testado em node puro (test/recarga.test.ts).
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { Config, EstadoTela, ParaRenderer } from '../comum/ipc';

/** So o F5 puro reorganiza a tela; com Ctrl, Shift, Alt ou Windows a tecla vai ao programa de dentro. */
export const ehF5 = (
  t: { type: string; key: string } & Partial<Record<'control' | 'shift' | 'alt' | 'meta', boolean>>,
) => t.type === 'keyDown' && t.key === 'F5' && !t.control && !t.shift && !t.alt && !t.meta;

/** A configuração f5_reorganiza: sem o campo (servidor antigo) vale ligada; sem resposta, o que já valia. */
export const f5Ligado = (c: Config | null, antes: boolean) => (c ? c.f5_reorganiza !== false : antes);

type Mandar = <C extends keyof ParaRenderer>(canal: C, ...a: ParaRenderer[C]) => void;

/** Saida gerada num mesmo tamanho de terminal. cols 0: antes de o processo abrir. */
export interface Trecho {
  cols: number;
  rows: number;
  dados: string;
}

interface Aba {
  titulo: string;
  missao: number;
  trechos: Trecho[];
  /** Soma dos dados dos trechos. */
  total: number;
  /** Modos do terminal (CSI ? n h/l) que estavam no trecho descartado da saida. */
  modos: Map<string, string>;
  /** Pagina nova ainda sem a saida: o que chega so e guardado, senao sairia em dobro. */
  presa: boolean;
  /** Reposicao a caminho: o que chegou depois dela, para mandar quando a pagina confirmar. */
  fila?: (() => void)[];
  /** Codigo de saida do processo. */
  saiu?: number;
}

/* eslint-disable no-control-regex */
const MODO = /\x1b\[\?([\d;]+)([hl])/g;
// O que não se repete: perguntas ao terminal (DA, DSR, XTVERSION, DECRQM, cor), que o xterm responderia de novo dentro do
// processo, e a cópia de um programa (OSC 52), que tomaria o lugar do que o dono copiou depois.
const SO_UMA_VEZ =
  /\x1b\]52;[^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[?>=]?[\d;]*(?:c|n|\$p)|\x1b\[>[\d;]*q|\x1b\]\d+;(?:\d+;)?\?(?:\x07|\x1b\\)/g;
/* eslint-enable no-control-regex */

/** O que a página mostra e ninguém repete: a última de cada uma volta depois de ela carregar. */
const SITUACAO: readonly string[] = [
  'estado',
  'falhas',
  'uso',
  'projetos',
  'abas',
  'primeira',
] satisfies (keyof ParaRenderer)[];

/** Fica entre o main e a pagina: repassa as mensagens e guarda o necessario para repor a tela depois da recarga. */
export class Tela {
  private abas = new Map<string, Aba>(); // na ordem de abertura: o orquestrador primeiro
  private situacao = new Map<keyof ParaRenderer, unknown[]>();
  private carregando = false;
  constructor(
    private mandar: Mandar,
    private executar: (script: string) => Promise<unknown>, // roda na pagina
    private limite = 2 * 1024 * 1024, // caracteres por sessao
  ) {}

  enviar: Mandar = (canal, ...a) => {
    const [x, y, z] = a as unknown[];
    let presa = false;
    if (canal === 'estado') this.esquecerFechados(x as EstadoTela);
    if (SITUACAO.includes(canal)) this.situacao.set(canal, a);
    else if (canal === 'aba-abrir')
      // id reaberto: entra no lugar da aba velha, sem a saída dela
      this.abas.set(x as string, {
        titulo: y as string,
        missao: z as number,
        trechos: [{ cols: 0, rows: 0, dados: '' }],
        total: 0,
        modos: new Map(),
        presa: this.carregando, // criada durante a recarga: a página ainda não a tem
      });
    else {
      const id = x as string;
      const aba = this.abas.get(id);
      if (aba && aba.saiu === undefined) {
        if (canal === 'pty-dados') {
          this.guardar(aba, y as string);
          presa = aba.presa;
          aba.fila?.push(() => this.mandar(canal, ...a));
        } else if (canal === 'pty-saiu') {
          if (!this.carregando) this.soltar(id, aba); // saiu antes de a pagina nova pedir: a saida vai na frente
          aba.saiu = y as number;
          presa = !!aba.fila;
          aba.fila?.push(() => this.mandar(canal, ...a));
        }
      }
    }
    if (!this.carregando && !presa) this.mandar(canal, ...a);
  };

  // O painel de agente fechado sai da tela; o de quem so saiu continua, e a recarga o devolve com a saida.
  private esquecerFechados(e: EstadoTela): void {
    for (const m of e.missoes)
      for (const a of m.agentes) if (a.fechado && this.abas.get(a.id)?.saiu !== undefined) this.abas.delete(a.id);
  }

  /** O painel do id foi fechado: a recarga não o repõe. */
  tirar(id: string): void {
    this.abas.delete(id);
  }

  /** O pty do id abriu ou mudou de tamanho: o que vier depois foi desenhado para ele. */
  tamanho(id: string, cols: number, rows: number): void {
    const a = this.abas.get(id);
    if (!a || a.saiu !== undefined) return;
    const t = a.trechos[a.trechos.length - 1];
    if (t.cols === cols && t.rows === rows) return;
    if (t.dados) a.trechos.push({ cols, rows, dados: '' });
    else Object.assign(t, { cols, rows });
  }

  /** A pagina ainda nao recebeu a saida do id: quem acerta o tamanho e a reposicao, nao o pedido dela. */
  presa(id: string): boolean {
    return !!this.abas.get(id)?.presa;
  }

  /** Antes de recarregar a pagina. */
  prender(): void {
    this.carregando = true;
    for (const a of this.abas.values()) {
      a.presa = true;
      a.fila = undefined; // reposicao para a pagina velha: nada dela vale mais
    }
  }

  /** Pagina carregada: repoe as abas e o ultimo estado. Sem prender() antes, nao faz nada. */
  repor(): void {
    if (!this.carregando) return;
    this.carregando = false;
    for (const [id, a] of this.abas) this.mandar('aba-abrir', id, a.titulo, a.missao);
    this.repetir();
  }

  /** O que foi mandado antes de a página ouvir se perdeu. */
  repetir(): void {
    for (const [canal, a] of this.situacao) this.mandar(canal, ...(a as ParaRenderer[typeof canal]));
  }

  /** 'pty-abrir' da pagina. true: ja atendido, nao abrir processo. */
  abrir(id: string, vivo: boolean): boolean {
    if (this.carregando) return true; // resto da pagina velha
    const a = this.abas.get(id);
    if (!a) return false;
    this.soltar(id, a);
    return a.saiu !== undefined || vivo;
  }

  private soltar(id: string, a: Aba): void {
    if (!a.presa || a.fila) return;
    const { saiu } = a; // saiu com a pagina fora: o aviso vai depois da saida
    const fila: (() => void)[] = (a.fila = saiu === undefined ? [] : [() => this.mandar('pty-saiu', id, saiu)]);
    const modos = [...a.modos].map(([n, v]) => `\x1b[?${n}${v}`).join('');
    const trechos = a.trechos.map((t, i) => ({ ...t, dados: (i ? '' : modos) + t.dados.replace(SO_UMA_VEZ, '') }));
    // executeJavaScript e send nao chegam na ordem em que sao chamados: o resto espera a confirmacao da pagina
    const seguir = (falha?: Error) => {
      if (a.fila !== fila) return; // recarregou de novo no meio
      a.fila = undefined;
      a.presa = false;
      if (falha) {
        console.error(`[recarga] ${id}: ${falha.message}`); // sem os tamanhos, mas sem perder a saida
        this.mandar('pty-dados', id, trechos.map(t => t.dados).join(''));
      }
      for (const mandar of fila) mandar();
    };
    this.executar(scriptRepor(id, trechos)).then(() => seguir(), seguir);
  }

  // Passou do limite: corta para 3/4 dele (nao copia o buffer inteiro a cada lote), de preferencia num fim de linha.
  private guardar(a: Aba, d: string): void {
    a.trechos[a.trechos.length - 1].dados += d;
    a.total += d.length;
    if (a.total <= this.limite) return;
    let sobra = a.total - Math.floor((this.limite * 3) / 4);
    const descartar = (s: string) => {
      for (const m of s.matchAll(MODO)) for (const n of m[1].split(';')) a.modos.set(n, m[2]);
      a.total -= s.length;
      sobra -= s.length;
    };
    while (a.trechos.length > 1 && a.trechos[0].dados.length <= sobra) descartar(a.trechos.shift()!.dados);
    if (sobra <= 0) return;
    const t = a.trechos[0];
    let corte = sobra;
    const nl = t.dados.indexOf('\n', corte);
    if (nl >= 0 && nl < t.dados.length - 1) corte = nl + 1;
    descartar(t.dados.slice(0, corte));
    t.dados = t.dados.slice(corte);
  }
}

/**
 * Roda na pagina: repoe a saida redimensionando o xterm como a tela viva fez (repassada num tamanho so, o que o ConPTY
 * posicionou em outro cai no lugar errado), com a mesma emenda do historico (renderer/emenda.ts). No fim, ajustar() leva
 * o terminal ao tamanho do painel e avisa o pty; painel oculto fica no tamanho do pty.
 * Usa o `abas` de renderer/renderer.ts. A promessa devolvida diz ao main quando mandar o resto.
 */
export const scriptRepor = (id: string, trechos: Trecho[]) => `(async () => {
const aba = abas.get(${JSON.stringify(id)});
await aba.emenda.repor(${JSON.stringify(trechos)});
aba.ajustar();
})()`;

/** Vigia as pastas e entrega os arquivos de tela mudados, uma rajada por vez. Devolve como parar. */
export function vigiar(dirs: string[], aoMudar: (arquivos: string[]) => unknown, juntarMs = 200): () => void {
  const mudados = new Set<string>();
  let t: NodeJS.Timeout | undefined;
  let fila: Promise<unknown> = Promise.resolve();
  const despejar = () => {
    const arquivos = [...mudados];
    mudados.clear();
    fila = fila.then(() => aoMudar(arquivos)).catch((e: Error) => console.error(`[recarga] ${e.message}`));
  };
  const vigias = dirs.map(dir =>
    fs
      .watch(dir, { recursive: true }, (_evento, nome) => {
        if (!nome || !/\.(ts|html|css)$/i.test(nome)) return; // temporarios de editor
        mudados.add(path.join(dir, nome));
        clearTimeout(t);
        t = setTimeout(despejar, juntarMs);
      })
      .on('error', e => console.error(`[recarga] ${dir}: ${e.message}`)),
  );
  return () => {
    clearTimeout(t);
    for (const v of vigias) v.close();
  };
}

// O tsc do projeto, num processo a parte para nao travar os terminais. Com erro, nao emite nada.
function compilar(appDir: string): Promise<void> {
  return new Promise((ok, erro) => {
    execFile(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', appDir, '--noEmitOnError'],
      { cwd: appDir, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 120000 },
      (e, stdout, stderr) => (e ? erro(new Error(`compilacao falhou:\n${stdout || stderr || e.message}`)) : ok()),
    );
  });
}

export interface Pagina {
  trocarCss(nomes: string[]): unknown;
  recarregar(): unknown;
}

/** So CSS: copia e troca a folha na pagina. Qualquer outra mudanca: compila, copia HTML/CSS e recarrega. */
export async function aplicar(appDir: string, arquivos: string[], pagina: Pagina): Promise<void> {
  const origem = path.join(appDir, 'src', 'renderer');
  const soCss = arquivos.every(f => /\.css$/i.test(f));
  if (!soCss) await compilar(appDir);
  const nomes = soCss ? arquivos.map(f => path.basename(f)) : fs.readdirSync(origem);
  for (const n of nomes)
    if (/\.(html|css)$/i.test(n) && fs.existsSync(path.join(origem, n)))
      fs.copyFileSync(path.join(origem, n), path.join(appDir, 'dist', 'renderer', n));
  await (soCss ? pagina.trocarCss(nomes) : pagina.recarregar());
}

/** Roda na pagina: poe a folha nova ao lado da velha e tira a velha quando a nova carregar (sem piscar). */
export const scriptTrocarCss = (
  nomes: string[],
) => `for (const l of document.querySelectorAll('link[rel=stylesheet]')) {
  const u = new URL(l.href);
  if (!${JSON.stringify(nomes)}.includes(u.pathname.split('/').pop())) continue;
  const n = l.cloneNode();
  u.search = Date.now();
  n.href = u.href;
  n.onload = () => l.remove();
  l.after(n);
}`;
