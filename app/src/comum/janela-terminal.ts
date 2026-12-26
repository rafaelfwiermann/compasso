// O terminal numa janela própria: as mensagens que o levam para ela e o trazem de volta, entre as telas e o main/janelas.ts.

/** abrir: leva para uma janela dele. trazer: devolve à grade. mostrar: a janela dele vem à frente. */
export type AcaoJanela = 'abrir' | 'trazer' | 'mostrar';

/** Tela -> main. */
export interface ParaMainJanela {
  'terminal-janela': [id: string, acao: AcaoJanela];
}
/** Main -> tela do projeto. */
export interface ParaRendererJanela {
  /** Como 'aba-abrir', mas o terminal está numa janela própria: aqui fica só o lugar dele. */
  'aba-fora': [id: string, titulo: string, missao: number];
  /** O terminal voltou a pedido do dono: a tela vai até ele, com o teclado. */
  'aba-ir': [id: string];
}
/** Opcional como todo método novo da Ponte: a tela pode recarregar com o preload antigo. */
export interface PonteJanela {
  terminalJanela?(...a: ParaMainJanela['terminal-janela']): void;
  aoFora?(f: (...a: ParaRendererJanela['aba-fora']) => void): void;
  aoIr?(f: (...a: ParaRendererJanela['aba-ir']) => void): void;
}

const ACOES: readonly unknown[] = ['abrir', 'trazer', 'mostrar'] satisfies AcaoJanela[];
/** Lança Error com a causa. */
export function acaoJanela(v: unknown): AcaoJanela {
  if (!ACOES.includes(v)) throw new Error(`acao da janela invalida: ${String(v)}`);
  return v as AcaoJanela;
}
