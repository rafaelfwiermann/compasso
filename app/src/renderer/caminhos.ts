// Os caminhos de arquivo no texto de um terminal: juntar as linhas quebradas, separar o que pode ser um caminho e deixar o
// Ctrl+clique abrir o que existe (quem diz se existe é o main/arquivos.ts). Script comum (sem import), antes de terminal.js.

interface TrechoCaminho {
  /** Do nome mais comprido ao mais curto: com espaço no nome, não dá para saber onde ele começa. */
  candidatos: { de: number; texto: string }[];
  /** Onde termina, com o ":42". */
  ate: number;
  linha?: number;
}
type AchadoCaminho = import('../comum/arquivos').Achado;
/** O que se usa do buffer do xterm. */
interface BufferLido {
  length: number;
  getLine(
    y: number,
  ): { isWrapped: boolean; getCell(x: number): { getWidth(): number; getChars(): string } | undefined } | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o terminal.js e o arquivos.js
const Caminhos = (() => {
  const URL_ = /\b[a-z][a-z0-9+.-]+:\/\/[^\s"'<>]*/gi;
  const REDE = /(?<![^\s([{<"'`=|])(?:\\\\|\/\/)[\p{L}\p{N}_.$-]+[\\/][^\s"'<>|()]*/gu;
  // com ao menos uma letra: "1.5" não é extensão. ".min" de "a.min.js" não termina nada
  const EXTENSAO = /\.(?=[\p{N}_]{0,14}\p{L})[\p{L}\p{N}_]{1,15}(?![\p{L}\p{N}_\\/]|\.[\p{L}\p{N}_])/gu;
  const COMECO = /[\s([{<"'`=,;|@]/;
  // ":42:7", "#L42", "(42,7)" e o '", line 42' do Python
  const NUMERO =
    /^(?::(\d{1,7})(?:[:-]\d{1,7})?(?!\d)|#L(\d{1,7})(?:-L?\d+)?|\((\d{1,7})(?:,\s?\d{1,7})?\)|"?, line (\d{1,7}))/;
  const MAX_TRECHOS = 40; // por linha
  const MAX_CANDIDATOS = 24; // o de comum/arquivos.ts
  const MAX_LINHAS_JUNTAS = 10; // um caminho não passa disto

  /**
   * O que numa linha pode ser caminho de arquivo, e o que é de rede (que não se procura). emendas: onde linhaInteira colou
   * duas linhas sem saber se o nome foi cortado ali ou se havia um espaço: valem as duas leituras. Pura.
   */
  function achar(
    texto: string,
    emendas: number[] = [],
  ): { trechos: TrechoCaminho[]; rede: { de: number; ate: number }[] } {
    const rede: { de: number; ate: number }[] = [];
    // '|' não entra em nome: o que se apaga não emenda dois pedaços
    const limpo = texto
      .replace(URL_, m => '|'.repeat(m.length))
      .replace(REDE, (m, de: number) => {
        rede.push({ de, ate: de + m.replace(/[.,;:!?]+$/, '').length });
        return '|'.repeat(m.length);
      });
    const fins = new Set<number>();
    // o nome pode acabar na emenda: o que vem antes dela se lê também sozinho
    for (const parte of [limpo, ...emendas.map(p => limpo.slice(0, p))]) {
      for (const m of parte.matchAll(EXTENSAO)) fins.add(m.index + m[0].length);
      // sem extensão, só com pasta na frente
      for (const m of parte.matchAll(/[^\s|]*[\\/][^\s|]*/g)) {
        const palavra = m[0].replace(/[.,;:!?)\]}'"`\\/]+$/, '').replace(/(:\d+){1,2}$/, '');
        if (/[\\/]/.test(palavra)) fins.add(m.index + palavra.length);
      }
    }
    const comecos: number[] = [];
    for (let i = 0; i < limpo.length; i++)
      if (!/\s/.test(limpo[i]) && (i === 0 || COMECO.test(limpo[i - 1]) || emendas.includes(i))) comecos.push(i);
    const trechos: TrechoCaminho[] = [];
    for (const fim of [...fins].sort((a, b) => a - b).slice(0, MAX_TRECHOS)) {
      const candidatos = comecos
        .filter(de => de < fim && fim - de <= 260)
        .map(de => ({ de, texto: limpo.slice(de, fim) }))
        .filter(
          c =>
            !/[<>"|?*\t]| {2}|^\s|\s$/.test(c.texto) &&
            /^(?:[a-z]:)?[^:]*$/i.test(c.texto) && // ':' só o da unidade
            c.texto.split(' ').length <= 8,
        )
        .flatMap(c => [
          c,
          ...emendas
            .filter(p => p > c.de && p < fim)
            .map(p => ({ de: c.de, texto: `${c.texto.slice(0, p - c.de)} ${c.texto.slice(p - c.de)}` })),
        ])
        .slice(-MAX_CANDIDATOS);
      if (!candidatos.length) continue;
      const numero = NUMERO.exec(limpo.slice(fim, fim + 30));
      const linha = Number(numero?.slice(1).find(Boolean)) || undefined;
      trechos.push({ candidatos, ate: fim + (numero?.[0].length ?? 0), linha });
    }
    return { trechos, rede };
  }

  /** Uma linha do terminal, letra a letra, com a célula de cada uma. */
  function linhaDaTela(buffer: BufferLido, y: number, cols: number): { texto: string; celulas: [number, number][] } {
    const linha = buffer.getLine(y);
    let texto = '';
    const celulas: [number, number][] = [];
    for (let x = 0; x < cols; x++) {
      const celula = linha?.getCell(x);
      if (!celula || celula.getWidth() === 0) continue; // a segunda metade de uma letra larga
      for (const c of (celula.getChars() || ' ').split('')) {
        texto += c;
        celulas.push([x, y]);
      }
    }
    return { texto, celulas };
  }

  /** Ela continua a de cima: pela largura, ou quebrada pelo próprio programa, que recua a continuação. */
  function continua(buffer: BufferLido, y: number, cols: number): boolean {
    const linha = buffer.getLine(y);
    if (y <= 0 || !linha) return false;
    if (linha.isWrapped) return true;
    const aqui = linhaDaTela(buffer, y, cols).texto;
    const palavra = /^ {2,}(\S+)/.exec(aqui)?.[1];
    const cima = linhaDaTela(buffer, y - 1, cols).texto.trimEnd().length;
    // a primeira palavra daqui não cabia lá em cima
    return !!palavra && cima > 0 && cima + 1 + palavra.length > cols - 3;
  }

  /** A linha inteira em que y está, juntando as quebras. */
  function linhaInteira(buffer: BufferLido, y: number, cols: number) {
    let de = y;
    while (y - de < MAX_LINHAS_JUNTAS && continua(buffer, de, cols)) de--;
    let { texto, celulas } = linhaDaTela(buffer, de, cols);
    let ate = de;
    const emendas: number[] = [];
    while (ate - de < MAX_LINHAS_JUNTAS && ate + 1 < buffer.length && continua(buffer, ate + 1, cols)) {
      const proxima = linhaDaTela(buffer, ++ate, cols);
      let pula = 0;
      if (!buffer.getLine(ate)!.isWrapped) {
        const fim = texto.trimEnd().length;
        const [coluna] = celulas[fim - 1];
        texto = texto.slice(0, fim);
        celulas = celulas.slice(0, fim);
        pula = proxima.texto.length - proxima.texto.trimStart().length;
        // um nome só se corta na borda; antes dela, a quebra foi num espaço
        if (coluna < cols - 3) {
          texto += ' ';
          celulas.push(celulas[fim - 1]);
        } else emendas.push(texto.length);
      }
      texto += proxima.texto.slice(pula);
      celulas = celulas.concat(proxima.celulas.slice(pula));
    }
    return { texto: texto.trimEnd(), celulas, emendas, de, ate };
  }

  /** Os trechos do terminal, do mais novo para o mais velho, para "Arquivos citados". */
  function doHistorico(buffer: BufferLido, cols: number, max: number): TrechoCaminho[] {
    const trechos: TrechoCaminho[] = [];
    for (let y = buffer.length - 1; y >= 0 && trechos.length < max;) {
      const linha = linhaInteira(buffer, y, cols);
      trechos.push(...achar(linha.texto, linha.emendas).trechos.reverse());
      y = Math.min(linha.de, y) - 1;
    }
    return trechos.slice(0, max);
  }

  interface Acoes {
    procurar(grupos: string[][]): Promise<AchadoCaminho[] | null>;
    abrir(caminho: string, linha?: number): void;
    /** Ctrl+clique num caminho de rede. */
    rede(): void;
  }

  /** O sublinhado aparece com o mouse em cima, no que existe; o clique só vale com Ctrl. */
  function ligar(term: import('@xterm/xterm').Terminal, acoes: Acoes): void {
    term.registerLinkProvider({
      provideLinks(n, responder) {
        const linha = linhaInteira(term.buffer.active, n - 1, term.cols);
        const { trechos, rede } = achar(linha.texto, linha.emendas);
        if (!trechos.length && !rede.length) return responder(undefined);
        const grupos = trechos.map(t => t.candidatos.map(c => c.texto));
        void (trechos.length ? acoes.procurar(grupos) : Promise.resolve([])).then(achados => {
          const links = rede.map(r => ({ ...r, abrir: acoes.rede }));
          for (const [i, achado] of (achados ?? []).entries()) {
            const t = trechos[i];
            if (achado)
              links.push({
                de: t.candidatos[achado.i].de,
                ate: t.ate,
                abrir: () => acoes.abrir(achado.caminho, t.linha),
              });
          }
          // o mais comprido primeiro: um pedaço dele não vira outro link por cima
          links.sort((a, b) => b.ate - b.de - (a.ate - a.de));
          const usados: typeof links = [];
          for (const l of links) if (!usados.some(u => l.de < u.ate && u.de < l.ate)) usados.push(l);
          responder(
            usados.flatMap(({ de, ate, abrir }) => {
              const [x1, y1] = linha.celulas[de];
              const [x2, y2] = linha.celulas[Math.min(ate, linha.celulas.length) - 1];
              if (n - 1 < y1 || n - 1 > y2) return [];
              return [
                {
                  range: { start: { x: x1 + 1, y: y1 + 1 }, end: { x: x2 + 1, y: y2 + 1 } },
                  text: linha.texto.slice(de, ate),
                  activate(e: MouseEvent) {
                    // depois do clique, que leva o teclado ao terminal
                    if (e.ctrlKey && !term.hasSelection()) setTimeout(abrir);
                  },
                  hover: () => term.element?.setAttribute('title', 'Ctrl+clique para abrir'),
                  leave: () => term.element?.removeAttribute('title'),
                },
              ];
            }),
          );
        });
      },
    });
  }

  return { achar, linhaInteira, doHistorico, ligar };
})();
