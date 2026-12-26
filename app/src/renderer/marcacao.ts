// Formatação pequena para texto que vem de fora (a conversa e os arquivos .md): lê o markdown que o Claude usa e cria os
// elementos um a um, nunca HTML. Nada é buscado. Na conversa, link e imagem viram texto; num arquivo (leitor.ts), quem
// chama diz o que são link, título e caixa de marcar, e valem também a citação e a linha de divisa. O que não fecha ou não
// se reconhece aparece como foi escrito. Script comum (sem import), depois de pecas.js; estilos em conversa.css.

/** O que só o leitor de arquivos sabe desenhar. */
interface ExtrasMarcacao {
  link(imagem: boolean, texto: string, href: string): Node;
  titulo(nivel: number, nos: (Node | string)[]): HTMLElement;
  tarefa(feita: boolean): Node;
}
type Trecho =
  | string
  | { t: 'code'; texto: string }
  | { t: 'strong' | 'em'; filhos: Trecho[] }
  | { t: 'link'; imagem: boolean; texto: string; href: string };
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
  | { t: 'tabela'; topo: Trecho[][]; linhas: Trecho[][][] }
  | { t: 'citacao'; blocos: Bloco[] }
  | { t: 'divisa' };

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é a conversa.js
const Marcacao = (() => {
  const LINK = /(!?)\[([^[\]\n]{0,300})\]\(([^()\s]{1,2000})\)/y;
  const letra = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  const branco = (c: string | undefined) => !c || /\s/.test(c);
  // lendo um arquivo (e não a conversa); muda só dentro de ler()
  let arquivo = false;
  const CITACAO = /^ {0,3}> ?/;
  const DIVISA = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;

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
    // onde começa cada grupo de crases, por tamanho: procurar o fecho de cada tamanho varreria o texto inteiro
    let crases: Map<number, number[]> | undefined;
    const fechaCrases = (n: number, de: number) => {
      if (!crases) {
        crases = new Map();
        // de trás para a frente: o próximo de cada tamanho fica no fim da lista
        for (const m of [...s.matchAll(/`+/g)].reverse()) {
          if (!crases.has(m[0].length)) crases.set(m[0].length, []);
          crases.get(m[0].length)!.push(m.index);
        }
      }
      const onde = crases.get(n) ?? [];
      while (onde.length && onde[onde.length - 1] < de) onde.pop();
      return onde[onde.length - 1] ?? -1;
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
        const fim = fechaCrases(n, i + n);
        if (fim > 0) {
          const dentro = s.slice(i + n, fim);
          // um espaço de cada lado é só folga; sem expressão com `.*`, que volta atrás num texto grande
          const folga = dentro.startsWith(' ') && dentro.endsWith(' ') && /[^ ]/.test(dentro);
          por({ t: 'code', texto: folga ? dentro.slice(1, -1) : dentro });
          i = fim + n;
        } else {
          solto += s.slice(i, i + n);
          i += n;
        }
        continue;
      }
      if (c === '[' || (c === '!' && s[i + 1] === '[')) {
        LINK.lastIndex = i;
        const m = LINK.exec(s);
        if (m) {
          if (arquivo) por({ t: 'link', imagem: !!m[1], texto: m[2], href: m[3] });
          else solto += m[1] ? '1 imagem' : !m[2] || m[2] === m[3] ? m[3] : `${m[2]} (${m[3]})`;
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

  // o (?!…) pega a marca inteira de uma vez: sem ele, muitos `~` e uma crase fazem a expressão voltar atrás
  const CERCA = /^(\s*)(`{3,}(?!`)|~{3,}(?!~))[^`]*$/;
  const FECHO = /^(?:`{3,}|~{3,})$/;
  // medido: 20 mil células desenham em até 0,6 s no pior formato; 200 linhas × 10 colunas são 2 mil
  const TETO_TABELA = 20_000;
  // somadas todas as tabelas de um texto, senão muitas pequenas travam do mesmo jeito
  const TETO_TEXTO = 50_000;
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

  /** De cada linha até o fim, o maior fecho de cada sinal: sem isto, cada cerca que não fecha leria o texto todo. */
  function maioresFechos(linhas: string[]): Record<string, number>[] {
    let maior: Record<string, number> = { '`': 0, '~': 0 };
    const de = new Array<Record<string, number>>(linhas.length + 1);
    de[linhas.length] = maior;
    for (let i = linhas.length - 1; i >= 0; i--) {
      const t = linhas[i].trim();
      if (FECHO.test(t) && t.length > maior[t[0]]) maior = { ...maior, [t[0]]: t.length };
      de[i] = maior;
    }
    return de;
  }

  /** O bloco de código que começa em i e a linha depois dele; null se ele não fecha. */
  function cerca(linhas: string[], i: number, fechos: Record<string, number>[]): [Bloco, number] | null {
    const [, margem, marca] = CERCA.exec(linhas[i])!;
    if (fechos[i + 1][marca[0]] < marca.length) return null;
    for (let f = i + 1; f < linhas.length; f++) {
      const t = linhas[f].trim();
      if (t.length < marca.length || t !== marca[0].repeat(t.length)) continue;
      const texto = linhas.slice(i + 1, f).map(l => l.slice(Math.min(margem.length, recuo(l))));
      return [{ t: 'codigo', texto: texto.join('\n') }, f + 1];
    }
    return null;
  }

  /** Dois níveis: o que estiver mais fundo fica no segundo. */
  function lista(linhas: string[], i: number, fechos: Record<string, number>[]): [Bloco, number] {
    const base = recuo(linhas[i]);
    const nova = (numero: string | undefined) => ({
      t: 'lista' as const,
      inicio: numero ? Number(numero) : null,
      itens: [] as ItemLista[],
    });
    const raiz = nova(ITEM.exec(linhas[i])![2]);
    let texto: string[] = [];
    let atual: ItemLista | undefined;
    let recuoAtual = 0;
    // onde entra o texto que está sendo juntado: o item, ou um parágrafo depois de um bloco dele
    let destino: { trechos: Trecho[] } | undefined;
    let depoisDeBloco = false;
    const fechar = () => {
      if (destino) destino.trechos = trechos(texto.join('\n'));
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
        const c = cerca(linhas, i, fechos);
        if (c) {
          raiz.itens[raiz.itens.length - 1].filhos.push(c[0]);
          depoisDeBloco = true;
          i = c[1] - 1;
          continue;
        }
      }
      if (!m) {
        const cima = raiz.itens[raiz.itens.length - 1];
        // depois de linha em branco e sem o recuo do item de dentro, o texto é do item de cima
        const saiu = atual !== cima && !linhas[i - 1].trim() && recuo(l) <= recuoAtual;
        // o que vem depois de um bloco sai depois dele, e não junto do texto de antes
        if (depoisDeBloco || saiu) {
          fechar();
          const p = { t: 'p' as const, trechos: [] };
          cima.filhos.push(p);
          destino = p;
          atual = cima;
          texto = [];
          depoisDeBloco = false;
        }
        texto.push(l.trim());
        continue;
      }
      fechar();
      atual = { trechos: [], filhos: [] };
      destino = atual;
      recuoAtual = recuo(l);
      depoisDeBloco = false;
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

  /** O texto em blocos. Pura. doArquivo: ver o alto. */
  function ler(texto: string, doArquivo = false, citacoes = 0): Bloco[] {
    arquivo = doArquivo;
    const linhas = texto.replace(/\r\n?/g, '\n').split('\n');
    const blocos: Bloco[] = [];
    let p: string[] = [];
    let celulasLivres = TETO_TEXTO;
    const fechos = maioresFechos(linhas);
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
        const c = cerca(linhas, i, fechos);
        // não fechou: o resto pode ser código, e formatá-lo o estragaria
        if (!c) return [...blocos, { t: 'p', trechos: [linhas.slice(i).join('\n')] }];
        blocos.push(c[0]);
        i = c[1];
      } else if (titulo) {
        fecharP();
        blocos.push({ t: 'titulo', nivel: titulo[1].length, trechos: trechos(titulo[2].trim()) });
        i++;
      } else if (doArquivo && citacoes < 3 && CITACAO.test(l)) {
        fecharP();
        let fim = i + 1;
        while (fim < linhas.length && CITACAO.test(linhas[fim])) fim++;
        const dentro = linhas.slice(i, fim).map(c => c.replace(CITACAO, ''));
        blocos.push({ t: 'citacao', blocos: ler(dentro.join('\n'), true, citacoes + 1) });
        i = fim;
      } else if (doArquivo && DIVISA.test(l)) {
        fecharP();
        blocos.push({ t: 'divisa' });
        i++;
      } else if (ITEM.test(l)) {
        fecharP();
        const [bloco, depois] = lista(linhas, i, fechos);
        blocos.push(bloco);
        i = depois;
      } else if (ehTabela(linhas, i)) {
        fecharP();
        const topo = celulas(l);
        let fim = i + 2;
        while (fim < linhas.length && linhas[fim].includes('|')) fim++;
        // contadas antes de criar: a linha curta é completada, e poucos KB virariam um milhão de células
        const total = topo.length * (fim - i - 1);
        if (total > Math.min(TETO_TABELA, celulasLivres)) {
          blocos.push({ t: 'p', trechos: [linhas.slice(i, fim).join('\n')] });
        } else {
          celulasLivres -= total;
          const corpo = linhas.slice(i + 2, fim).map(linha => {
            const c = celulas(linha);
            // célula a mais junta na última: nada do que foi escrito some
            if (c.length > topo.length) c.push(c.splice(topo.length - 1).join(' | '));
            return topo.map((_, k) => c[k] ?? '');
          });
          blocos.push({
            t: 'tabela',
            topo: topo.map(c => trechos(c)),
            linhas: corpo.map(l => l.map(c => trechos(c))),
          });
        }
        i = fim;
      } else {
        p.push(l);
        i++;
      }
    }
    fecharP();
    return blocos;
  }

  const { h } = Pecas;
  const nos = (ts: Trecho[], x?: ExtrasMarcacao): (Node | string)[] =>
    ts.map(t =>
      typeof t === 'string'
        ? t
        : t.t === 'code'
          ? h('code', null, t.texto)
          : t.t === 'link'
            ? x!.link(t.imagem, t.texto, t.href)
            : h(t.t, null, ...nos(t.filhos, x)),
    );
  function item(i: ItemLista, x?: ExtrasMarcacao): HTMLElement {
    const [primeiro, ...resto] = i.trechos;
    const tarefa = x && typeof primeiro === 'string' ? /^\[([ xX])\]\s+/.exec(primeiro) : null;
    const trechosDele = tarefa ? [(primeiro as string).slice(tarefa[0].length), ...resto] : i.trechos;
    return h(
      'li',
      tarefa ? { class: 'md-tarefa' } : null,
      ...(tarefa ? [x!.tarefa(tarefa[1] !== ' ')] : []),
      ...nos(trechosDele, x),
      i.filhos.map(b => no(b, x)),
    );
  }
  function no(b: Bloco, x?: ExtrasMarcacao): HTMLElement {
    switch (b.t) {
      case 'p':
        return h('p', null, ...nos(b.trechos, x));
      case 'titulo':
        return x ? x.titulo(b.nivel, nos(b.trechos, x)) : h(b.nivel < 3 ? 'h3' : 'h4', null, ...nos(b.trechos));
      case 'citacao':
        return h('blockquote', null, ...b.blocos.map(c => no(c, x)));
      case 'divisa':
        return h('hr');
      case 'codigo':
        return h('pre', null, h('code', null, b.texto));
      case 'lista':
        return h(
          b.inicio === null ? 'ul' : 'ol',
          b.inicio === null ? null : { start: String(b.inicio) },
          b.itens.map(i => item(i, x)),
        );
      case 'tabela':
        return h(
          'div',
          { class: 'marcacao-tabela' },
          h(
            'table',
            null,
            h('thead', null, h('tr', null, ...b.topo.map(c => h('th', { scope: 'col' }, ...nos(c, x))))),
            h('tbody', null, ...b.linhas.map(l => h('tr', null, ...l.map(c => h('td', null, ...nos(c, x)))))),
          ),
        );
    }
  }

  /** O texto formatado, dentro de uma caixa. Se a leitura falhar, o texto cru. extras: é um arquivo. */
  function montar(texto: string, extras?: ExtrasMarcacao): HTMLElement {
    try {
      return h(
        'div',
        { class: 'marcacao' },
        ler(texto, !!extras).map(b => no(b, extras)),
      );
    } catch (e) {
      console.error(`marcação: ${(e as Error).message}`);
      return h('div', { class: 'marcacao' }, h('p', null, texto));
    }
  }

  return { ler, montar };
})();
