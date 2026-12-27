// Acha num texto um segredo do cofre escrito de outro jeito: com espaço ou traço no meio, maiúsculo, ao contrário, em base64,
// hexadecimal, codificado de endereço, de HTML ou de JSON. O agente nunca digitou esse valor: não pode aprendê-lo da página.
// Não acha o que a página embaralha por conta própria nem o resumo (hash) dele. Puro.

/** O texto sem o que se põe no meio para separar, e de onde veio cada letra que ficou. */
interface Enxuto {
  texto: string;
  de: number[];
}
interface Jeito {
  fica: RegExp;
  /** O que cada letra comum vira, já pronto: a página inteira passa por aqui a cada leitura e foto. */
  comum: string[];
}
const jeito = (fica: RegExp): Jeito => ({
  fica,
  comum: Array.from({ length: 128 }, (_, i) => String.fromCharCode(i).toLowerCase()).map(c => (fica.test(c) ? c : '')),
});
const VISIVEL = jeito(/[^\s\p{C}\p{M}]/u);
const LETRA = jeito(/[\p{L}\p{N}]/u);

function enxugar(texto: string, { fica, comum }: Jeito): Enxuto {
  let saida = '';
  const de: number[] = [];
  for (let i = 0; i < texto.length; i++) {
    const n = texto.charCodeAt(i);
    if (n < 128) {
      if (!comum[n]) continue;
      saida += comum[n];
      de.push(i);
      continue;
    }
    // "Ｓ" e "ê" também: a página pode trocar a letra pela parecida
    const c = String.fromCodePoint(texto.codePointAt(i)!);
    for (const x of c.normalize('NFKD').toLowerCase())
      if (fica.test(x)) {
        saida += x;
        for (let k = 0; k < x.length; k++) de.push(i);
      }
    i += c.length - 1;
  }
  return { texto: saida, de };
}

/** O miolo do base64 que não depende do que vem antes nem depois: "usuario:senha" também o tem. */
function base64(b: Buffer): string[] {
  return [0, 1, 2].map(antes => {
    const s = Buffer.concat([Buffer.alloc(antes), b]).toString('base64');
    return s.slice(Math.ceil((antes * 8) / 6), Math.floor(((antes + b.length) * 8) / 6));
  });
}

function escritas(v: string): string[] {
  const url = encodeURIComponent(v);
  const letras = [...v];
  const html: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const [utf8, utf16] = [Buffer.from(v, 'utf8'), Buffer.from(v, 'utf16le')];
  const codigos = letras.map(c => c.codePointAt(0)!);
  return [
    [...letras].reverse().join(''),
    url,
    encodeURIComponent(url),
    JSON.stringify(v).slice(1, -1),
    v.replace(/[&<>"']/g, c => html[c]),
    v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`),
    ...[utf8, utf16, Buffer.from(url)].flatMap(base64),
    utf8.toString('hex'),
    utf16.toString('hex'),
    codigos.join(''), // &#83;&#51; e 83,51
    codigos.map(c => `x${c.toString(16)}`).join(''), // &#x53; e \x53
    codigos.map(c => `u${c.toString(16).padStart(4, '0')}`).join(''), // \u0053
  ];
}

const MIN = 4;
const MIN_ESCRITA = 6; // mais curta, uma forma codificada apareceria por acaso

/** O que procurar, já enxuto dos dois jeitos. */
export interface Procurado {
  visivel: string[];
  letra: string[];
}

export function procurado(valor: string): Procurado {
  const formas = (como: Jeito) => {
    const eu = enxugar(valor, como).texto;
    const outras = escritas(valor).map(e => enxugar(e, como).texto);
    return [...new Set([...(eu.length >= MIN ? [eu] : []), ...outras.filter(e => e.length >= MIN_ESCRITA)])];
  };
  return { visivel: formas(VISIVEL), letra: formas(LETRA) };
}

/** Os trechos do texto que são o segredo, em ordem e sem se cruzar: [começo, fim). */
export function trechos(texto: string, quais: Iterable<Procurado>): [number, number][] {
  const lista = [...quais];
  if (!lista.length || !texto) return [];
  const achados: [number, number][] = [];
  for (const [como, qual] of [
    [VISIVEL, 'visivel'],
    [LETRA, 'letra'],
  ] as const) {
    const e = enxugar(texto, como);
    for (const forma of new Set(lista.flatMap(p => p[qual])))
      for (let i = e.texto.indexOf(forma); i >= 0; i = e.texto.indexOf(forma, i + 1)) {
        const ultima = e.de[i + forma.length - 1];
        achados.push([e.de[i], ultima + (texto.codePointAt(ultima)! > 0xffff ? 2 : 1)]);
      }
  }
  const juntos: [number, number][] = [];
  for (const [a, b] of achados.sort((x, y) => x[0] - y[0] || y[1] - x[1])) {
    const antes = juntos.at(-1);
    if (antes && a <= antes[1]) antes[1] = Math.max(antes[1], b);
    else juntos.push([a, b]);
  }
  return juntos;
}
