// As senhas que uma aba de agente já viu, para não saírem dela: nem depois de "mostrar senha", nem escritas em outro lugar da
// página, nem na foto. O Chromium só esconde o campo enquanto ele é de senha; aqui se lembra qual foi e o que tinha. O valor
// fica só na memória, enquanto a aba existe. Sem Electron.

/** O que se usa do DOMSnapshot.captureSnapshot do Chromium: tudo são índices de strings. */
export interface Instantaneo {
  strings: string[];
  documents: {
    frameId: number;
    nodes: {
      parentIndex: number[];
      backendNodeId: number[];
      nodeName: number[];
      nodeValue: number[];
      attributes: number[][];
      inputValue?: { index: number[]; value: number[] };
      textValue?: { index: number[]; value: number[] };
      isClickable?: { index: number[] };
      contentDocumentIndex?: { index: number[]; value: number[] };
    };
  }[];
}

const COBERTA = '•••';
/** Mais curta que isto, a senha apareceria por acaso dentro de outras palavras: só o campo é coberto. */
const MIN = 4;

export class Segredos {
  private campos = new Set<number>();
  private valores = new Set<string>();

  /** Chamado antes de cada ação e de cada leitura: a senha é conhecida antes de alguém clicar em "mostrar". */
  observar(s: Instantaneo): void {
    for (const { nodes } of s.documents) {
      const valor = new Map(nodes.inputValue?.index.map((i, k) => [i, s.strings[nodes.inputValue!.value[k]]]));
      nodes.attributes.forEach((a, i) => {
        const no = nodes.backendNodeId[i];
        for (let k = 0; k + 1 < a.length; k += 2)
          if (s.strings[a[k]].toLowerCase() === 'type' && s.strings[a[k + 1]].toLowerCase() === 'password')
            this.campos.add(no);
        if (this.campos.has(no)) this.guardar(valor.get(i) ?? '');
      });
    }
  }

  guardar(valor: string): void {
    if (valor.trim().length >= MIN) this.valores.add(valor);
  }

  eCampo(no: number): boolean {
    return this.campos.has(no);
  }

  /** Página nova: os números dos nós recomeçam. O que já se sabe que é senha continua valendo. */
  paginaNova(): void {
    this.campos.clear();
  }

  limpar(texto: string): string {
    const formas = [...this.valores].flatMap(v => [
      v,
      v.trim().replace(/\s+/g, ' '), // como a leitura de acessibilidade o escreve
      encodeURIComponent(v),
      encodeURIComponent(v).replace(/%20/g, '+'),
      JSON.stringify(v).slice(1, -1),
    ]);
    for (const f of [...new Set(formas)].sort((a, b) => b.length - a.length)) texto = texto.replaceAll(f, COBERTA);
    return texto;
  }

  /** Limpa e só então corta: um pedaço da senha na borda do corte não seria reconhecido. */
  curto(texto: string, max: number): string {
    const limpo = this.limpar(texto);
    return limpo.length > max ? `${limpo.slice(0, max)}…` : limpo;
  }

  /** Os nós que a foto cobre: os campos e tudo o que mostra uma senha. */
  aCobrir(s: Instantaneo): number[] {
    const nos = new Set<number>();
    for (const { nodes } of s.documents) {
      const mostra = (i: number, texto: string | undefined) => {
        if (texto && this.limpar(texto) !== texto) nos.add(nodes.backendNodeId[i]);
      };
      nodes.backendNodeId.forEach(no => this.campos.has(no) && nos.add(no));
      nodes.nodeValue.forEach((v, i) => mostra(i, s.strings[v]));
      for (const de of [nodes.inputValue, nodes.textValue])
        de?.index.forEach((i, k) => mostra(i, s.strings[de.value[k]]));
    }
    return [...nos];
  }
}
