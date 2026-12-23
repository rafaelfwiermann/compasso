// Imagem colada ou arrastada no terminal: o que a tela manda ao lado principal e os limites.

export interface ImagemColada {
  /** O nome do arquivo de origem, só para o nome do guardado e para as mensagens. */
  nome: string;
  dados: Uint8Array;
}

// config-imagem.ts diz os dois ao dono, e a tela (renderer/imagens.ts) corta pelos mesmos números
export const MAX_IMAGENS = 10;
export const MAX_BYTES = 20 * 1024 * 1024;

/** A tela manda até um item e um byte acima do limite: é assim que o lado principal vê o excesso e explica ao dono. */
export function imagensColadas(v: unknown): ImagemColada[] {
  const boa = (i: unknown) =>
    typeof i === 'object' &&
    !!i &&
    Object.keys(i).every(k => k === 'nome' || k === 'dados') &&
    typeof (i as ImagemColada).nome === 'string' &&
    (i as ImagemColada).nome.length <= 1000 &&
    (i as ImagemColada).dados instanceof Uint8Array &&
    (i as ImagemColada).dados.length <= MAX_BYTES + 1;
  if (!Array.isArray(v) || !v.length || v.length > MAX_IMAGENS + 1 || !v.every(boa))
    throw new Error('imagens invalidas');
  return v as ImagemColada[];
}
