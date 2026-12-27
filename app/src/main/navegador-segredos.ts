// As senhas que uma aba de agente já viu, para não saírem dela: nem depois de "mostrar senha", nem escritas em outro lugar da
// página, nem na foto. O Chromium só esconde o campo enquanto ele é de senha; aqui se lembra qual foi e o que tinha. O valor
// fica só na memória, enquanto a aba existe. O que veio do cofre o agente nunca soube, e se procura também disfarçado
// (navegador-formas.ts). Sem Electron.
import { type Procurado, procurado, trechos } from './navegador-formas';

/** O que se usa do DOMSnapshot.captureSnapshot do Chromium: tudo são índices de strings. */
export interface Instantaneo {
  strings: string[];
  documents: {
    frameId: number;
    scrollOffsetY?: number;
    /** Onde cada nó está, em pontos da página: x, y, largura e altura. */
    layout?: { nodeIndex: number[]; bounds: number[][]; text?: number[] };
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
  private valores: Set<string>;
  /** Os do cofre. */
  private cofre: Map<string, Procurado>;
  /** Os campos que o cofre preencheu: o agente não escreve neles nem os lê, letra por letra que seja. */
  private preenchidos = new Set<number>();
  /** O que o dono digitou em cada campo de senha enquanto estava no controle: o de agora, e se ainda crescia. */
  private digitado: Map<string, { valor: string; subindo: boolean }>;

  /** daAba: os da página que abriu esta. As senhas são as mesmas; os campos, cada uma tem os seus. */
  constructor(daAba?: Segredos) {
    this.valores = daAba?.valores ?? new Set();
    this.cofre = daAba?.cofre ?? new Map();
    this.digitado = daAba?.digitado ?? new Map();
  }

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
      // o código repartido, um algarismo por campo: cada campo, sozinho, não diz nada
      for (const i of this.repartidos([...valor])) this.campos.add(nodes.backendNodeId[i]);
    }
  }

  /** Antes de o cofre preencher o campo: a partir daqui o valor não sai desta aba. */
  doCofre(no: number, valor: string): void {
    this.campos.add(no);
    this.preenchidos.add(no);
    if (!this.cofre.has(valor)) this.cofre.set(valor, procurado(valor));
  }

  /** O cofre já preencheu algo nesta aba. */
  get usouCofre(): boolean {
    return this.cofre.size > 0;
  }

  preenchido(no: number): boolean {
    return this.preenchidos.has(no);
  }

  /** Os nós que, emendados com os vizinhos, mostram um valor do cofre. */
  private repartidos(partes: [no: number, texto: string][]): Set<number> {
    if (!this.usouCofre) return new Set();
    const comeco: number[] = [];
    let tudo = '';
    for (const [, texto] of partes) {
      comeco.push(tudo.length);
      tudo += texto;
    }
    const achados = trechos(tudo, this.cofre.values());
    const mostra = ([, texto]: [number, string], k: number) =>
      !!texto && achados.some(([a, b]) => comeco[k] < b && comeco[k] + texto.length > a);
    return new Set(partes.filter(mostra).map(([no]) => no));
  }

  guardar(valor: string): void {
    if (valor.trim().length >= MIN) this.valores.add(valor);
  }

  /**
   * Cada mudança de um campo de senha em que o dono mexe. Vale o de agora, o entregue (Enter, ou saiu do campo) e, quando
   * ele apaga ou troca, o que havia antes: pode já ter sido enviado. O meio da digitação não fica, para "senh" não sair
   * coberto pela página toda.
   */
  digitando(campo: string, valor: string, entregue = false): void {
    if (entregue) this.guardar(valor);
    const antes = this.digitado.get(campo);
    if (antes?.valor === valor) return;
    const subindo = !antes || valor.startsWith(antes.valor);
    if (!subindo && antes.subindo) this.guardar(antes.valor);
    this.digitado.set(campo, { valor, subindo });
  }

  eCampo(no: number): boolean {
    return this.campos.has(no);
  }

  /** Página nova: os números dos nós recomeçam. O que já se sabe que é senha continua valendo. */
  paginaNova(): void {
    this.campos.clear();
    this.preenchidos.clear();
  }

  limpar(texto: string): string {
    for (const [a, b] of trechos(texto, this.cofre.values()).reverse())
      texto = texto.slice(0, a) + COBERTA + texto.slice(b);
    return this.limparDigitadas(texto);
  }

  /** Só as que alguém digitou aqui, sem as do cofre. */
  private limparDigitadas(texto: string): string {
    const agora = [...this.digitado.values()].map(d => d.valor).filter(v => v.trim().length >= MIN);
    const formas = [...this.valores, ...agora].flatMap(v => [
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
    for (const { nodes, layout } of s.documents) {
      const mostra = (i: number, texto: string | undefined) => {
        if (texto && this.limparDigitadas(texto) !== texto) nos.add(nodes.backendNodeId[i]);
      };
      const textos = nodes.nodeValue.map((v, i): [number, string] => [i, s.strings[v] ?? '']);
      nodes.backendNodeId.forEach(no => this.campos.has(no) && nos.add(no));
      nodes.nodeValue.forEach((v, i) => mostra(i, s.strings[v]));
      for (const de of [nodes.inputValue, nodes.textValue])
        de?.index.forEach((i, k) => {
          mostra(i, s.strings[de.value[k]]);
          textos.push([i, s.strings[de.value[k]]]);
        });
      // o que está desenhado, na ordem da página: letra por letra em pedaços, e o que vem do CSS ou de um atributo
      const desenhado = layout?.nodeIndex.map((i, k): [number, string] => [i, s.strings[layout.text?.[k] ?? -1] ?? '']);
      for (const partes of [textos, desenhado ?? []])
        for (const i of this.repartidos(partes)) nos.add(nodes.backendNodeId[i]);
    }
    return [...nos];
  }
}
