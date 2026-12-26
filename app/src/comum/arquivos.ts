// Os arquivos que o dono lê dentro do compasso: as mensagens entre a tela e o main/arquivos.ts, e a conferência do que chega.

export const MAX_CAMINHO = 1000; // caracteres
export const MAX_ABERTOS = 30; // na lista da lateral
export const MAX_GRUPOS = 500; // trechos procurados num pedido
export const MAX_CANDIDATOS = 24; // jeitos de ler um trecho (o nome com espaço começa em vários lugares)

export type Codificacao = 'UTF-8' | 'UTF-16' | 'Windows-1252';
/** O que o Windows faz se o dono mandar abrir. */
export type Fora = 'abrir' | 'executar';
/** Sem `fora` (lado principal antigo) não há botão. */
interface ParaFora {
  /** Qual arquivo foi mostrado: volta no pedido de executar. */
  marca?: string;
  fora?: Fora;
  /** Executável com a marca do Windows de baixado. */
  internet?: boolean;
}
export type FichaArquivo =
  | (ParaFora & {
      tipo: 'texto';
      caminho: string;
      texto: string;
      codificacao: Codificacao;
      tamanho: number;
      mudou: number; // ms
      cortado: boolean; // só o começo veio
    })
  | (ParaFora & { tipo: 'outro'; caminho: string; tamanho: number; mudou: number })
  | { tipo: 'erro'; caminho: string; motivo: string; sumiu?: boolean };

export interface PedidoAbrir {
  caminho: string;
  /** O dono respondeu "Executar" à pergunta. */
  executar: boolean;
  marca: string;
}
export interface PedidoProcura {
  /** O terminal: o caminho relativo parte da pasta dele. */
  id: string;
  grupos: string[][];
}
/** De cada grupo: o primeiro candidato que é um arquivo. null: nenhum. */
export type Achado = { i: number; caminho: string } | null;

/** Tela -> main. */
export interface ParaMainArquivos {
  'arquivo-procurar': [n: number, pedido: PedidoProcura];
  'arquivo-ler': [n: number, caminho: string];
  /** Só o preload manda, com o caminho de um arquivo que o dono arrastou: é o que libera um arquivo da rede. */
  'arquivo-arrastado': [caminho: string];
  /** Todos os abertos: o que sair da lista deixa de ser vigiado. */
  'arquivo-vigiar': [caminhos: string[]];
  'arquivo-mostrar': [caminho: string];
  /** Só o preload manda, de dentro de um clique ou tecla do dono. */
  'arquivo-abrir': [pedido: PedidoAbrir];
  /** Link de um .md, clicado: só http e https. */
  'arquivo-link': [endereco: string];
}
/** Main -> tela. */
export interface ParaRendererArquivos {
  'arquivo-achados': [n: number, achados: Achado[]];
  'arquivo-lido': [n: number, ficha: FichaArquivo];
  'arquivo-mudou': [caminho: string, existe: boolean];
  /** motivo '': entregue ao Windows. */
  'arquivo-aberto': [caminho: string, motivo: string];
}
/** Opcional como todo método novo da Ponte: a tela pode recarregar com o preload antigo. */
export interface PonteArquivos {
  procurarArquivos?(...a: ParaMainArquivos['arquivo-procurar']): void;
  aoAchados?(f: (...a: ParaRendererArquivos['arquivo-achados']) => void): void;
  lerArquivo?(...a: ParaMainArquivos['arquivo-ler']): void;
  aoArquivo?(f: (...a: ParaRendererArquivos['arquivo-lido']) => void): void;
  vigiarArquivos?(...a: ParaMainArquivos['arquivo-vigiar']): void;
  aoArquivoMudou?(f: (...a: ParaRendererArquivos['arquivo-mudou']) => void): void;
  mostrarNaPasta?(...a: ParaMainArquivos['arquivo-mostrar']): void;
  abrirLink?(...a: ParaMainArquivos['arquivo-link']): void;
  abrirFora?(...a: ParaMainArquivos['arquivo-abrir']): void;
  aoAberto?(f: (...a: ParaRendererArquivos['arquivo-aberto']) => void): void;
  /** O caminho de cada arquivo arrastado do Windows; o que não vem do disco fica de fora. */
  arrastados?(arquivos: File[]): string[];
}

function caminho(v: unknown): string {
  // eslint-disable-next-line no-control-regex
  if (typeof v !== 'string' || !v || v.length > MAX_CAMINHO || /[\x00-\x1f]/.test(v))
    throw new Error('caminho de arquivo invalido');
  return v;
}
function lista<T>(v: unknown, max: number, nome: string, item: (x: unknown) => T): T[] {
  if (!Array.isArray(v) || v.length > max) throw new Error(`${nome} invalido (ate ${max} itens)`);
  return v.map(item);
}
function numero(v: unknown): number {
  if (!Number.isSafeInteger(v) || (v as number) < 1) throw new Error(`n invalido: ${String(v)}`);
  return v as number;
}
function args(a: unknown[], n: number): unknown[] {
  if (a.length !== n) throw new Error(`arquivo: esperava ${n} argumentos, veio ${a.length}`);
  return a;
}

export const validadoresArquivos: { [C in keyof ParaMainArquivos]: (a: unknown[]) => ParaMainArquivos[C] } = {
  'arquivo-procurar': a => {
    const [n, p] = args(a, 2);
    const { id, grupos } = (p ?? {}) as Partial<PedidoProcura>;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/i.test(id)) throw new Error('id de sessao invalido');
    const grupo = (g: unknown) => lista(g, MAX_CANDIDATOS, 'candidatos', caminho);
    return [numero(n), { id, grupos: lista(grupos, MAX_GRUPOS, 'grupos', grupo) }];
  },
  'arquivo-ler': a => {
    const [n, c] = args(a, 2);
    return [numero(n), caminho(c)];
  },
  'arquivo-arrastado': a => [caminho(args(a, 1)[0])],
  'arquivo-vigiar': a => [lista(args(a, 1)[0], MAX_ABERTOS, 'abertos', caminho)],
  'arquivo-mostrar': a => [caminho(args(a, 1)[0])],
  'arquivo-abrir': a => {
    const { caminho: c, executar, marca } = (args(a, 1)[0] ?? {}) as Partial<PedidoAbrir>;
    if (typeof executar !== 'boolean' || typeof marca !== 'string' || marca.length > 100)
      throw new Error('pedido de abrir invalido');
    return [{ caminho: caminho(c), executar, marca }];
  },
  'arquivo-link': a => {
    const [e] = args(a, 1);
    const url = typeof e === 'string' && e.length <= 2000 && URL.canParse(e) ? new URL(e) : null;
    if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error('link invalido: so http e https');
    return [url.href];
  },
};
