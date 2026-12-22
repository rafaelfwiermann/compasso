// Formatação pequena para texto que vem de fora (a conversa; depois, arquivos .md): lê o markdown que o Claude usa e
// cria os elementos um a um, nunca HTML. Link e imagem viram texto, e nada é buscado. O que não fecha ou não se
// reconhece aparece como foi escrito. Script comum (sem import), carregado depois de pecas.js; estilos em conversa.css.

type Trecho = string | { t: 'code'; texto: string } | { t: 'strong' | 'em'; filhos: Trecho[] };
interface ItemLista {
  trechos: Trecho[];
  /** Listas do 2º nível e blocos de código dentro do item. */
  filhos: Bloco[];
}
type Bloco =
  | { t: 'p'; trechos: Trecho[] }
  | { t: 'titulo'; nivel: number; trechos: Trecho[] }
  | { t: 'codigo'; texto: string }
  | { t: 'lista'; inicio: number | null; itens: ItemLista[] } // inicio null: sem número
  | { t: 'tabela'; topo: Trecho[][]; linhas: Trecho[][][] };

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a conversa.js
const Marcacao = (() => {
  const LINK = /(!?)\[([^[\]\n]{0,300})\]\(([^()\s]{1,2000})\)/y;
  const letra = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  const branco = (c: string | undefined) => !c || /\s/.test(c);

  /** Código, negrito, itálico, link e imagem dentro de um texto. */
  function trechos(s: string, nivel = 0): Trecho[] {
    const saida: Trecho[] = [];
    let solto = '';
    const por = (t: Trecho) => {
      if (solto) saida.push(solto);
      solto = '';
      saida.push(t);
    };
    // marca que já se procurou até o fim sem achar: procurar de novo a cada abertura faria um texto grande travar a tela
    const semFim = new Set<string>();
    const fecha = (marca: string, de: number, vale: (j: number) => boolean) => {
      if (semFim.has(marca)) return -1;
      for (let j = s.indexOf(marca, de); j >= 0; j = s.indexOf(marca, j + 1)) if (vale(j)) return j;
      semFim.add(marca);
      return -1;
    };
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === '\\' && '*_`|[]'.includes(s[i + 1] || ' ')) {
        solto += s[i + 1];
        i += 2;
        continue;
      }
      if (c === '`') {
        let n = 1;
        while (s[i + n] === '`') n++;
        const marca = '`'.repeat(n);
        const fim = fecha(marca, i + n, j => s[j - 1] !== '`' && s[j + n] !== '`');
        if (fim > 0) {
          const dentro = s.slice(i + n, fim);
          por({ t: 'code', texto: /^ .*[^ ].* $/s.test(dentro) ? dentro.slice(1, -1) : dentro });
          i = fim + n;
        } else {
          solto += marca;
          i += n;
        }
        continue;
      }
      if (c === '[' || (c === '!' && s[i + 1] === '[')) {
        LINK.lastIndex = i;
        const m = LINK.exec(s);
        if (m) {
          solto += m[1] ? '1 imagem' : !m[2] || m[2] === m[3] ? m[3] : `${m[2]} (${m[3]})`;
          i += m[0].length;
          continue;
        }
      }
      if ((c === '*' || c === '_') && nivel < 4) {
        let n = 1;
        while (n < 3 && s[i + n] === c) n++;
        const marca = c.repeat(n);
        // no meio de palavra não vale: nome_de_arquivo e 2*3*4 ficam como estão
        const abre = !branco(s[i + n]) && s[i + n] !== c && !letra(s[i - 1]);
        const fim = abre
          ? fecha(marca, i + n + 1, j => !branco(s[j - 1]) && s[j - 1] !== c && s[j + n] !== c && !letra(s[j + n]))
          : -1;
        if (fim > 0) {
          const filhos = trechos(s.slice(i + n, fim), nivel + 1);
          por(n === 1 ? { t: 'em', filhos } : { t: 'strong', filhos: n === 2 ? filhos : [{ t: 'em', filhos }] });
          i = fim + n;
        } else {
          solto += marca;
          i += n;
        }
        continue;
      }
      solto += c;
      i++;
    }
    if (solto) saida.push(solto);
    return saida;
  }

  const CERCA = /^(\s*)(`{3,}|~{3,})[^`]*$/;
  const TITULO = /^(#{1,6})\s+(\S.*)$/;
  const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(\S.*)$/;
  const recuo = (l: string) => l.length - l.trimStart().length;

  function celulas(linha: string): string[] {
    const partes = linha.trim().split(/(?<!\\)\|/);
    if (!partes[0].trim()) partes.shift();
    if (partes.length && !partes[partes.length - 1].trim()) partes.pop();
    return partes.map(p => p.trim());
  }
  const ehTabela = (linhas: string[], i: number) => {
    if (!linhas[i].includes('|') || !linhas[i + 1]?.includes('-')) return false;
    const divisa = celulas(linhas[i + 1]);
    return divisa.every(c => /^:?-+:?$/.test(c)) && divisa.length === celulas(linhas[i]).length;
  };

  /** O bloco de código que começa em i e a linha depois dele; null se ele não fecha. */
  function cerca(linhas: string[], i: number): [Bloco, number] | null {
    const [, margem, marca] = CERCA.exec(linhas[i])!;
    for (let f = i + 1; f < linhas.length; f++) {
      const t = linhas[f].trim();
      if (t.length < marca.length || t !== marca[0].repeat(t.length)) continue;
      const texto = linhas.slice(i + 1, f).map(l => l.slice(Math.min(margem.length, recuo(l))));
      return [{ t: 'codigo', texto: texto.join('\n') }, f + 1];
    }
    return null;
  }

  /** Dois níveis: o que estiver mais fundo fica no segundo. */
  function lista(linhas: string[], i: number): [Bloco, number] {
    const base = recuo(linhas[i]);
    const nova = (numero: string | undefined) => ({
      t: 'lista' as const,
      inicio: numero ? Number(numero) : null,
      itens: [] as ItemLista[],
    });
    const raiz = nova(ITEM.exec(linhas[i])![2]);
    let texto: string[] = [];
    let atual: ItemLista | undefined;
    const fechar = () => {
      if (atual) atual.trechos = trechos(texto.join('\n'));
    };
    for (; i < linhas.length; i++) {
      const l = linhas[i];
      if (!l.trim()) {
        // linha em branco só separa itens; o que vem sem recuo já é outro bloco
        const seguinte = linhas[i + 1] ?? '';
        if (!ITEM.test(seguinte) && recuo(seguinte) <= base) break;
        continue;
      }
      const m = ITEM.exec(l);
      const fundo = recuo(l) >= base + 2;
      if (atual && !fundo && (!m || !!m[2] !== (raiz.inicio !== null))) break;
      if (atual && fundo && CERCA.test(l)) {
        const c = cerca(linhas, i);
        if (c) {
          raiz.itens[raiz.itens.length - 1].filhos.push(c[0]);
          i = c[1] - 1;
          continue;
        }
      }
      if (!m) {
        texto.push(l.trim());
        continue;
      }
      fechar();
      atual = { trechos: [], filhos: [] };
      texto = [m[3]];
      if (!fundo || !raiz.itens.length) raiz.itens.push(atual);
      else {
        const { filhos } = raiz.itens[raiz.itens.length - 1];
        const ultima = filhos[filhos.length - 1];
        if (ultima?.t === 'lista' && (ultima.inicio !== null) === !!m[2]) ultima.itens.push(atual);
        else filhos.push({ ...nova(m[2]), itens: [atual] });
      }
    }
    fechar();
    return [raiz, i];
  }

  /** O texto em blocos. Pura. */
  function ler(texto: string): Bloco[] {
    const linhas = texto.replace(/\r\n?/g, '\n').split('\n');
    const blocos: Bloco[] = [];
    let p: string[] = [];
    const fecharP = () => {
      if (p.length) blocos.push({ t: 'p', trechos: trechos(p.join('\n')) });
      p = [];
    };
    for (let i = 0; i < linhas.length;) {
      const l = linhas[i];
      const titulo = TITULO.exec(l);
      if (!l.trim()) {
        fecharP();
        i++;
      } else if (CERCA.test(l)) {
        fecharP();
        const c = cerca(linhas, i);
        // não fechou: o resto pode ser código, e formatá-lo o estragaria
        if (!c) return [...blocos, { t: 'p', trechos: [linhas.slice(i).join('\n')] }];
        blocos.push(c[0]);
        i = c[1];
      } else if (titulo) {
        fecharP();
        blocos.push({ t: 'titulo', nivel: titulo[1].length, trechos: trechos(titulo[2].trim()) });
        i++;
      } else if (ITEM.test(l)) {
        fecharP();
        const [bloco, depois] = lista(linhas, i);
        blocos.push(bloco);
        i = depois;
      } else if (ehTabela(linhas, i)) {
        fecharP();
        const topo = celulas(l);
        const corpo: string[][] = [];
        for (i += 2; i < linhas.length && linhas[i].includes('|'); i++) {
          const c = celulas(linhas[i]);
          // célula a mais junta na última: nada do que foi escrito some
          if (c.length > topo.length) c.push(c.splice(topo.length - 1).join(' | '));
          corpo.push(topo.map((_, k) => c[k] ?? ''));
        }
        blocos.push({
          t: 'tabela',
          topo: topo.map(c => trechos(c)),
          linhas: corpo.map(l => l.map(c => trechos(c))),
        });
      } else {
        p.push(l);
        i++;
      }
    }
    fecharP();
    return blocos;
  }

  const { h } = Pecas;
  const nos = (ts: Trecho[]): (Node | string)[] =>
    ts.map(t =>
      typeof t === 'string' ? t : t.t === 'code' ? h('code', null, t.texto) : h(t.t, null, ...nos(t.filhos)),
    );
  function no(b: Bloco): HTMLElement {
    switch (b.t) {
      case 'p':
        return h('p', null, ...nos(b.trechos));
      case 'titulo':
        return h(b.nivel < 3 ? 'h3' : 'h4', null, ...nos(b.trechos));
      case 'codigo':
        return h('pre', null, h('code', null, b.texto));
      case 'lista':
        return h(
          b.inicio === null ? 'ul' : 'ol',
          b.inicio === null ? null : { start: String(b.inicio) },
          b.itens.map(i => h('li', null, ...nos(i.trechos), i.filhos.map(no))),
        );
      case 'tabela':
        return h(
          'div',
          { class: 'marcacao-tabela' },
          h(
            'table',
            null,
            h('thead', null, h('tr', null, ...b.topo.map(c => h('th', { scope: 'col' }, ...nos(c))))),
            h('tbody', null, ...b.linhas.map(l => h('tr', null, ...l.map(c => h('td', null, ...nos(c)))))),
          ),
        );
    }
  }

  /** O texto formatado, dentro de uma caixa. Se a leitura falhar, o texto cru. */
  function montar(texto: string): HTMLElement {
    try {
      return h('div', { class: 'marcacao' }, ler(texto).map(no));
    } catch (e) {
      console.error(`marcação: ${(e as Error).message}`);
      return h('div', { class: 'marcacao' }, h('p', null, texto));
    }
  }

  return { ler, montar };
})();
