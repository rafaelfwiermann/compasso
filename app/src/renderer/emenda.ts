// Emenda do histórico quando o terminal muda de tamanho. O Claude Code redesenha a tela com as últimas linhas da conversa:
// ao caber mais texto, repete o que já estava no histórico; ao caber menos, pula o que ainda não foi para ele. Aqui se
// guarda o fim da conversa antes da mudança e, depois do redesenho, se tira o que sobrou e se repõe o que faltou.
// Com a mesma largura se compara linha a linha; com outra, o texto corrido, porque as quebras mudam de lugar.
// Script comum (sem import), carregado antes do renderer.js.

const EMENDA_HISTORICO = 120; // linhas do histórico guardadas: mais do que um painel pode crescer
const EMENDA_HISTORICO_LARGURA = 400; // ao alargar, cada linha da tela traz de volta várias das estreitas
const EMENDA_MS = 1500; // o redesenho chega em ~30 ms; depois disto, tela igual ao que passou é coincidência
const EMENDA_JUNTO_MS = 300; // mudanças mais próximas que isto são uma só (arrastar a borda da janela)
const EMENDA_MINIMO = 2; // linhas com texto que provam onde a tela recomeçou
const EMENDA_QUADROS = 8; // ao repor sem os lotes (lado principal antigo): confere os primeiros quadros de cada tamanho
const EMENDA_AMOSTRA = 12; // linhas que, juntas, dizem que o texto é o mesmo
const EMENDA_OSC = 7077; // só nosso: muda a altura, ou avisa do redesenho, no meio de uma escrita
const EMENDA_ALTO = '\x1b[H'; // o redesenho começa no alto da tela; o resto é texto novo
const EMENDA_SGR = /\x1b\[[\d;]*m|[^]/gu; // eslint-disable-line no-control-regex -- cada cor ou letra de uma linha

/**
 * Compara a conversa guardada com o histórico (do mesmo começo) e a tela de agora. Pura.
 * tirar: linhas do fim do histórico; no lugar entram o trecho [de, ate) da conversa e, das tiradas, as sobras (posições no
 * histórico): texto que não está em nenhum outro lugar nunca sai. null: não dá para saber.
 */
function planejarEmenda(
  conversa: string[],
  historico: string[],
  tela: string[],
): { tirar: number; por: [number, number]; sobras: number[] } | null {
  let inicio = -1; // a linha da conversa que está no topo da tela
  let melhor = 0;
  for (let p = 0; p < conversa.length; p++) {
    let n = 0;
    let comTexto = 0;
    while (n < tela.length && p + n < conversa.length && tela[n] === conversa[p + n]) if (tela[n++]) comTexto++;
    if (comTexto < EMENDA_MINIMO) continue;
    // empate (texto que se repete): o que menos muda
    const perto = Math.abs(p - historico.length) < Math.abs(inicio - historico.length);
    if (n > melhor || (n === melhor && perto)) [inicio, melhor] = [p, n];
  }
  if (inicio < 0) return null;
  let iguais = 0;
  while (iguais < historico.length && iguais < inicio && historico[iguais] === conversa[iguais]) iguais++;
  const ficam = new Set(['', ...conversa.slice(0, inicio), ...tela]);
  const sobras = historico.flatMap((l, i) => (i < iguais || ficam.has(l) ? [] : [i]));
  // já está certo, com as sobras no fim
  if (iguais === inicio && sobras.length === historico.length - iguais) return { tirar: 0, por: [0, 0], sobras: [] };
  return { tirar: historico.length - iguais, por: [iguais, inicio], sobras };
}

/** O texto que a largura não muda: sem espaços, quebras nem molduras. */
const semQuebras = (l: string) => l.replace(/[\s\u2500-\u259f]/g, '');
/** Para comparar duas linhas; na que só tem moldura, o desenho sem o comprimento. */
const chaveDaLinha = (l: string) => semQuebras(l) || l.replace(/\s/g, '').replace(/(.)\1+/g, '$1');
const palavrasDaLinha = (l: string) =>
  l
    .split(/[\s\u2500-\u259f]+/)
    .map(p => p.replace(/:$/, '')) // tabela estreita vira "título: valor"
    .filter(Boolean);

const MOLDURA = /^\s*[\u2500-\u257f]/;
/** As palavras de cada tabela: com outra largura, as mesmas ficam em outras linhas dela. */
function palavrasDasTabelas(linhas: string[]): Set<string>[] {
  const tabelas: Set<string>[] = [];
  linhas.forEach((l, i) => {
    if (!MOLDURA.test(l)) return;
    if (!i || !MOLDURA.test(linhas[i - 1])) tabelas.push(new Set());
    for (const p of palavrasDaLinha(l)) tabelas[tabelas.length - 1].add(p);
  });
  return tabelas;
}

/** O maior trecho da tela, começando em começo de linha, que está na conversa corrida. */
function maiorTrecho(corrida: string, tela: string[]): { linha: number; em: number } | null {
  let achado = null as { linha: number; em: number } | null;
  let melhor = 0;
  for (let j = 0; j < tela.length; j++) {
    if (!tela[j]) continue;
    const resto = tela.slice(j).filter(Boolean);
    if (resto.length < EMENDA_MINIMO) break;
    const prova = resto.slice(0, EMENDA_MINIMO).join('');
    const texto = resto.join('');
    let daqui = 0;
    for (let em = corrida.indexOf(prova); em >= 0; em = corrida.indexOf(prova, em + 1)) {
      let n = prova.length;
      while (n < texto.length && corrida[em + n] === texto[n]) n++;
      daqui = Math.max(daqui, n);
      // empate (texto que se repete): o mais embaixo, que tira menos do histórico
      if (n > melhor || (n === melhor && achado?.linha === j)) [achado, melhor] = [{ linha: j, em }, n];
    }
    // o que este trecho já cobre não precisa ser procurado de novo
    for (daqui -= tela[j].length; daqui > 0 && j + 1 < tela.length; daqui -= tela[j].length) j++;
  }
  return achado;
}

/**
 * Onde a tela começa na conversa: antes dela ficam `ate` linhas inteiras e as primeiras `letras` letras da seguinte.
 * estranhas: linhas do alto da tela que não estão na conversa. null: não dá para saber.
 */
function inicioDaTela(conversa: string[], tela: string[]): { ate: number; letras: number; estranhas: number } | null {
  const textos = conversa.map(semQuebras);
  const naTela = tela.map(semQuebras);
  // de baixo para cima, porque uma tabela muda de desenho e parte o texto em trechos
  let corrida = textos.join('');
  let acima = naTela;
  for (let t = maiorTrecho(corrida, acima); t; t = maiorTrecho(corrida, acima)) {
    corrida = corrida.slice(0, t.em);
    acima = acima.slice(0, t.linha);
  }
  if (acima === naTela) return null;
  let ate = 0;
  let letras = corrida.length;
  while (ate < textos.length - 1 && letras >= textos[ate].length) letras -= textos[ate++].length;
  // Acima do primeiro trecho achado: uma linha só, ou tabela com outro desenho. Vale palavra por palavra.
  let soltas = tela.slice(0, acima.length).flatMap(palavrasDaLinha);
  for (let i = ate - 1; !letras && soltas.length && i >= 0; i--) {
    if (!textos[i]) continue;
    const resto = [...soltas];
    const coberta = palavrasDaLinha(conversa[i]).every(p => {
      const onde = resto.indexOf(p);
      if (onde >= 0) resto.splice(onde, 1);
      return onde >= 0;
    });
    if (!coberta) break;
    [ate, soltas] = [i, resto];
  }
  // linhas vazias e molduras no alto da tela
  if (!letras && !soltas.length)
    for (let k = naTela.findIndex(Boolean) - 1; k >= 0 && ate > 0; k--, ate--)
      if (textos[ate - 1] || chaveDaLinha(conversa[ate - 1]) !== chaveDaLinha(tela[k])) break;
  return { ate, letras, estranhas: acima.filter(Boolean).length };
}

/**
 * As linhas do histórico, da posição `de` em diante, que têm de continuar nele: só sai a que está, junto com uma vizinha,
 * no que fica ou na tela. Sozinha, pode ser texto que o trabalho repete mesmo.
 */
function sobrasDaLargura(historico: string[], de: number, ficam: string[], tela: string[]): number[] {
  const lugar = [...ficam, ...tela].map(semQuebras).join('');
  const tabelas = palavrasDasTabelas([...ficam, ...tela]);
  const linhas = historico.flatMap((l, i) => {
    const texto = semQuebras(l);
    if (!texto) return [];
    // a de tabela mudou de desenho: basta que as palavras dela estejam todas numa tabela de lá
    return [{ i, texto, tabela: MOLDURA.test(l) && tabelas.some(t => palavrasDaLinha(l).every(p => t.has(p))) }];
  });
  return linhas.flatMap(({ i, texto, tabela }, k) => {
    if (i < de || tabela) return [];
    const [acima, abaixo] = [linhas[k - 1], linhas[k + 1]];
    const juntas =
      (acima && lugar.includes(acima.tabela ? texto : acima.texto + texto)) ||
      (abaixo && lugar.includes(abaixo.tabela ? texto : texto + abaixo.texto));
    return juntas ? [] : [i];
  });
}

/**
 * O mesmo que planejarEmenda, quando a largura mudou. conversa e historico vêm em linhas inteiras (sem as quebras do
 * terminal); tela, como está. Das linhas do histórico ficam as primeiras `ficam`; no lugar das outras entram as da conversa
 * [ficam, ate), as sobras e as primeiras `letras` letras da linha `ate`, que continua na tela. Pura.
 */
function planejarLargura(
  conversa: string[],
  historico: string[],
  tela: string[],
): { ficam: number; ate: number; letras: number; sobras: number[]; estranhas: number } | null {
  const inicio = inicioDaTela(conversa, tela);
  if (!inicio) return null;
  const { ate, letras, estranhas } = inicio;
  let ficam = 0;
  while (ficam < historico.length && ficam < ate && chaveDaLinha(historico[ficam]) === chaveDaLinha(conversa[ficam]))
    ficam++;
  const pedaco = semQuebras(conversa[ate] ?? '').slice(0, letras);
  const certas = ficam === ate && pedaco && semQuebras(historico[ficam] ?? '') === pedaco ? ficam + 1 : ficam;
  const sobras = sobrasDaLargura(historico, certas, [...conversa.slice(0, ate), pedaco], tela);
  // já está certo, com as sobras no fim
  if (certas === ate + (pedaco ? 1 : 0) && sobras.length === historico.length - certas)
    return { ficam: historico.length, ate: 0, letras: 0, sobras: [], estranhas };
  return { ficam, ate, letras, sobras, estranhas };
}

type Celula = import('@xterm/xterm').IBufferCell;
/** Os parâmetros SGR da célula; '' = sem cor nem estilo. */
function sgrDaCelula(c: Celula): string {
  if (c.isAttributeDefault()) return '';
  const cor = (base: number, rgb: boolean, paleta: boolean, n: number) =>
    rgb ? `;${base};2;${n >> 16};${(n >> 8) & 255};${n & 255}` : paleta ? `;${base};5;${n}` : '';
  const estilos = [
    ...[c.isBold(), c.isDim(), c.isItalic(), c.isUnderline(), c.isBlink()],
    ...[0, c.isInverse(), c.isInvisible(), c.isStrikethrough()],
  ];
  return (
    estilos.map((e, n) => (e ? `;${n + 1}` : '')).join('') +
    cor(38, c.isFgRGB(), c.isFgPalette(), c.getFgColor()) +
    cor(48, c.isBgRGB(), c.isBgPalette(), c.getBgColor())
  );
}

/** A linha do terminal como texto com as cores (sequências SGR). Link do OSC 8 vira texto comum. */
function linhaComCores(linha: import('@xterm/xterm').IBufferLine, continua = false): string {
  let saida = '';
  let sgr = '';
  let vazio = ''; // espaços sem cor: só entram se vier algo depois
  let c: Celula | undefined; // uma só para a linha toda: criar uma por letra pesa ao arrastar a janela
  for (let i = 0; i < linha.length; i++) {
    c = linha.getCell(i, c)!;
    if (!c.getWidth()) continue; // segunda metade de um caractere largo
    const novo = sgrDaCelula(c);
    if (continua && i === linha.length - 1 && !c.getChars()) break; // o caractere largo que não coube foi para a outra
    const letra = c.getChars() || ' ';
    if (letra === ' ' && !novo) {
      vazio += (sgr ? '\x1b[m' : '') + ' ';
      sgr = '';
      continue;
    }
    saida += vazio + (novo === sgr ? '' : `\x1b[0${novo}m`) + letra;
    vazio = '';
    sgr = novo;
  }
  return `${saida}${continua ? vazio : ''}\x1b[m`;
}

/** O começo de uma linha com cores, até ter tantas letras (sem contar espaços e molduras). */
function comecoComCores(cores: string, letras: number): string {
  for (const p of cores.matchAll(EMENDA_SGR)) {
    if (letras <= 0) return `${cores.slice(0, p.index)}\x1b[m`;
    if (p[0][0] !== '\x1b') letras -= semQuebras(p[0]).length;
  }
  return cores;
}

/**
 * O que saiu logo depois de uma mudança de tamanho, partido no fim de cada lote com um redesenho, e o resto. É onde a emenda
 * confere, como na tela viva: mais adiante o histórico já teria linhas novas, e ela as tomaria por sobra. Os lotes sem
 * redesenho vão juntos, porque o xterm faz uma pausa a cada escrita. Pura.
 */
function separarLotes({ dados, lotes }: { dados: string; lotes?: number[] }): { logo: string[]; resto: string } {
  if (!lotes) {
    const quadros = dados.split(/(?<=\x1b\[\?25h)/); // eslint-disable-line no-control-regex
    return { logo: quadros.slice(0, EMENDA_QUADROS), resto: quadros.slice(EMENDA_QUADROS).join('') };
  }
  let de = 0;
  const logo = [''];
  for (const n of lotes) {
    if (logo[logo.length - 1].includes(EMENDA_ALTO)) logo.push('');
    logo[logo.length - 1] += dados.slice(de, (de += n));
  }
  return { logo, resto: dados.slice(de) };
}

/** Toda escrita e mudança de tamanho do terminal passam por aqui. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
function criarEmenda(term: import('@xterm/xterm').Terminal, agora = () => performance.now()) {
  interface Guardado {
    antes?: import('@xterm/xterm').IMarker; // a linha inteira logo acima do trecho; sem ela, o trecho vem do começo
    requebrado?: boolean; // a largura mudou depois: as linhas do terminal são outras
    textos: string[];
    continua: boolean[]; // a linha segue na de baixo: o terminal a quebrou
    cores: (string | undefined)[]; // as do histórico só são lidas se a linha sair dele: ler todas pesa ao arrastar
  }
  let guardados: Guardado[] = []; // o de antes da primeira de várias mudanças seguidas e, se houver, um mais novo
  let mudou = 0; // quando foi a última mudança
  let conferido = false; // a tela bateu com um deles depois dela
  let redesenho = false; // chegou um redesenho da tela, ainda não conferido
  let naFila = 0;
  let trocando = false;
  let repondo = false;
  let adiantado = 0;
  const hora = () => agora() + adiantado;
  let pedido: { cols: number; rows: number } | undefined;

  const ler = (de: number, ate: number) => {
    const b = term.buffer.active;
    return Array.from({ length: ate - de }, (_, i) => b.getLine(de + i)!);
  };
  const texto = (l: import('@xterm/xterm').IBufferLine) => l.translateToString(true).trimEnd();
  const quebrada = (y: number) => !!term.buffer.active.getLine(y)?.isWrapped;
  /** A primeira linha, de y para cima, que não é continuação. */
  const comeco = (y: number) => {
    while (y > 0 && quebrada(y)) y--;
    return y;
  };
  const comecoDoTrecho = (g: Guardado) => {
    let y = g.antes ? g.antes.line + 1 : 0;
    while (g.antes && quebrada(y)) y++;
    return y;
  };
  /** As linhas do terminal juntas nas linhas inteiras de que são pedaços: [de, ate) de cada uma. */
  const inteiras = (continua: boolean[]) => {
    const grupos: [number, number][] = [];
    continua.forEach((_, i) => (i && continua[i - 1] ? grupos[grupos.length - 1][1]++ : grupos.push([i, i + 1])));
    return grupos;
  };

  function guardar(historico: number): Guardado[] {
    const b = term.buffer.active;
    const de = comeco(Math.max(0, b.baseY - historico));
    const linhas = ler(de, b.baseY + term.rows);
    const textos = linhas.map(texto);
    if (textos.filter(Boolean).length < EMENDA_MINIMO) return []; // acabou de abrir: nada a comparar
    const antes = de ? marcar(comeco(de - 1)) : undefined;
    const continua = linhas.map((_, i) => quebrada(de + i + 1));
    const cores = linhas.map((l, i) => (de + i < b.baseY ? undefined : linhaComCores(l, continua[i])));
    return [{ antes, textos, continua, cores }];
  }
  function guardarMaisNovo(historico: number) {
    guardados.splice(1).forEach(g => g.antes?.dispose());
    // logo depois de mudar a largura, a tela ainda tem as quebras antigas, e o redesenho traz as novas
    guardados.push(...guardar(historico).map(g => ({ ...g, requebrado: guardados[0]?.requebrado })));
  }
  function esquecer() {
    for (const g of guardados) g.antes?.dispose();
    guardados = [];
  }
  function mudar(cols: number, rows: number) {
    if (pedido?.cols === cols && pedido.rows === rows) pedido = undefined; // outro pode já estar na fila
    if (cols === term.cols && rows === term.rows) return;
    if (term.buffer.active.type === 'alternate') {
      esquecer(); // tela cheia (vim): não há histórico
      return term.resize(cols, rows);
    }
    const passou = hora() - mudou;
    if (passou > EMENDA_MS || (conferido && passou > EMENDA_JUNTO_MS)) esquecer();
    // no meio de várias seguidas a tela pode estar pela metade: o mais novo só serve se o primeiro já não alcança
    if (!guardados.length || conferido)
      guardarMaisNovo(cols === term.cols ? EMENDA_HISTORICO : EMENDA_HISTORICO_LARGURA);
    mudou = hora();
    conferido = false;
    if (cols === term.cols) return term.resize(cols, rows);
    // o terminal refaz as quebras, e as linhas deixam de estar onde estavam: as cores têm de ser lidas antes
    for (const g of guardados) {
      g.requebrado = true;
      const de = comecoDoTrecho(g);
      const ate = Math.min(term.buffer.active.length, de + g.textos.length);
      if (!g.antes?.isDisposed) ler(de, Math.max(de, ate)).forEach((l, i) => guardarCores(de + i, l));
    }
    const voltar = lugarDoDono();
    const comMarca = guardados.filter(g => g.antes && !g.antes.isDisposed);
    const foram = requebrar(cols, rows, [...comMarca.map(g => g.antes!.line), ...voltar.linhas]);
    comMarca.forEach((g, i) => {
      g.antes!.dispose(); // se a linha não foi achada, fica assim: conferir pula este
      if (foram[i] !== undefined) g.antes = marcar(foram[i]);
    });
    voltar.por(foram.slice(comMarca.length));
  }
  const marcar = (y: number) => {
    const b = term.buffer.active;
    return term.registerMarker(y - b.baseY - b.cursorY);
  };
  /**
   * Muda a largura e diz onde foi parar cada uma das linhas (começos de linha inteira). Com o histórico cheio, o xterm erra
   * a conta dos marcadores ao estreitar: vale o texto dela e das seguintes.
   */
  function requebrar(cols: number, rows: number, ys: (number | undefined)[]): (number | undefined)[] {
    const b = term.buffer.active;
    const lerInteiras = (de: number, ate: number) => {
      const linhas = ler(de, ate);
      const grupos = inteiras(linhas.map((_, i) => quebrada(de + i + 1)));
      return grupos.map(([i, f]) => ({ y: de + i, chave: chaveDaLinha(linhas.slice(i, f).map(texto).join('')) }));
    };
    const amostra = (linhas: { chave: string }[]) =>
      linhas
        .slice(0, EMENDA_AMOSTRA)
        .map(l => l.chave)
        .join('\n')
        .trimEnd();
    const naLinha = (y: number) => {
      let fim = y;
      for (let n = 0; n < EMENDA_AMOSTRA && fim < b.length; n++)
        do fim++;
        while (quebrada(fim));
      return amostra(lerInteiras(y, fim));
    };
    const antes = ys.map(y => (y === undefined ? undefined : { marca: marcar(y), amostra: naLinha(y) }));
    term.resize(cols, rows);
    let todas: ReturnType<typeof lerInteiras> | undefined;
    return antes.map(a => {
      if (!a) return undefined;
      const { marca, amostra: procurada } = a;
      const y = marca.isDisposed ? -1 : marca.line;
      marca.dispose();
      if (y >= 0 && naLinha(y) === procurada) return y;
      todas ??= lerInteiras(0, b.length);
      for (let i = todas.length - 1; i >= 0; i--)
        if (procurada.startsWith(todas[i].chave) && amostra(todas.slice(i, i + EMENDA_AMOSTRA)) === procurada)
          return todas[i].y;
      return undefined;
    });
  }
  /** A rolagem e a seleção: as linhas em que estão e como pô-las no mesmo texto, depois de as linhas mudarem de lugar. */
  function lugarDoDono() {
    const b = term.buffer.active;
    const { cols } = term;
    const s = term.getSelectionPosition();
    const pontos = [b.viewportY < b.baseY ? { x: 0, y: b.viewportY } : undefined, s?.start, s?.end];
    const linhas = pontos.map(p => p && comeco(p.y));
    const selecionado = term.getSelection();
    return {
      linhas,
      por(foram: (number | undefined)[]) {
        const [topo, de, ate] = pontos.map((p, i) => {
          const y = foram[i];
          if (!p || y === undefined) return undefined;
          const n = (p.y - linhas[i]!) * cols + p.x;
          return { y: y + Math.floor(n / term.cols), x: n % term.cols };
        });
        const alvo = topo?.y ?? pontos[0]?.y;
        if (alvo !== undefined) {
          term.scrollLines(-1e6); // o xterm rola a partir da barra, atrasada ao mudar de tamanho: no topo ela fica em dia
          term.scrollToLine(alvo);
        }
        if (!s) return;
        if (de && ate) term.select(de.x, de.y, (ate.y - de.y) * term.cols + ate.x - de.x);
        if (term.getSelection() !== selecionado) term.clearSelection(); // melhor nenhuma que a de outro texto
      },
    };
  }
  /** Antes de uma linha sair do histórico: ela pode ter de voltar se o terminal encolher. */
  function guardarCores(n: number, linha: import('@xterm/xterm').IBufferLine) {
    for (const g of guardados) {
      const i = n - comecoDoTrecho(g);
      if (g.textos[i] === texto(linha)) g.cores[i] ??= linhaComCores(linha, g.continua[i]);
    }
  }
  function conferir() {
    const b = term.buffer.active;
    // com mais coisa na fila a escrita daqui não seria a próxima; na última coluna, mover o cursor muda a quebra
    if (!redesenho || !guardados.length || naFila || b.type === 'alternate' || b.cursorX === term.cols) return;
    if (hora() - mudou > EMENDA_MS) return esquecer();
    redesenho = false;
    const tela = ler(b.baseY, b.baseY + term.rows).map(texto);
    let melhor: { tirar: number; novas: string[]; estranhas: number } | undefined;
    for (const g of guardados) {
      const de = comecoDoTrecho(g);
      if (g.antes?.isDisposed || de > b.baseY) continue; // o histórico foi limpo
      const historico = ler(de, b.baseY);
      const troca = (!g.requebrado && trocaDaAltura(g, historico, tela, de)) || trocaDaLargura(g, historico, tela, de);
      // empate: o mais antigo, que é de antes de tudo; se a tela já passou dele, o mais novo
      if (troca && (!melhor || troca.estranhas < melhor.estranhas + Math.sign(melhor.estranhas))) melhor = troca;
    }
    conferido = !!melhor;
    if (!melhor) return;
    if (melhor.tirar || melhor.novas.length) trocar(melhor.tirar, melhor.novas);
  }
  type Linhas = import('@xterm/xterm').IBufferLine[];
  function trocaDaAltura(g: Guardado, historico: Linhas, tela: string[], de: number) {
    const plano = planejarEmenda(g.textos, historico.map(texto), tela);
    if (!plano) return null;
    for (let i = historico.length - plano.tirar; i < historico.length; i++) guardarCores(de + i, historico[i]);
    const novas: string[] = [];
    const [de0, ate] = plano.por;
    for (let i = de0; i < ate; i++) {
      const linha = g.cores[i] ?? g.textos[i];
      if (i > de0 && g.continua[i - 1]) novas[novas.length - 1] += linha;
      else novas.push(linha);
    }
    novas.push(...plano.sobras.map(i => linhaComCores(historico[i])));
    return { tirar: plano.tirar, novas, estranhas: 0 };
  }
  function trocaDaLargura(g: Guardado, historico: Linhas, tela: string[], de: number) {
    const juntar = (partes: string[], grupos: [number, number][]) =>
      grupos.map(([i, f]) => partes.slice(i, f).join(''));
    const conversa = inteiras(g.continua);
    const grupos = inteiras(historico.map((_, i) => !!historico[i + 1]?.isWrapped));
    const plano = planejarLargura(juntar(g.textos, conversa), juntar(historico.map(texto), grupos), tela);
    if (!plano) return null;
    const fica = grupos[plano.ficam]?.[0] ?? historico.length;
    for (let i = fica; i < historico.length; i++) guardarCores(de + i, historico[i]);
    const linha = (i: number) => {
      const [de0, ate] = conversa[i];
      return g.textos
        .slice(de0, ate)
        .map((t, k) => g.cores[de0 + k] ?? t)
        .join('');
    };
    const novas: string[] = [];
    for (let i = plano.ficam; i < plano.ate; i++) novas.push(linha(i));
    for (const [i, f] of plano.sobras.map(k => grupos[k]))
      novas.push(
        historico
          .slice(i, f)
          .map((l, k) => linhaComCores(l, i + k < f - 1))
          .join(''),
      );
    if (plano.letras) novas.push(comecoComCores(linha(plano.ate), plano.letras));
    return { tirar: historico.length - fica, novas, estranhas: plano.estranhas };
  }
  /**
   * Troca as últimas linhas do histórico por novas (cada uma pode ocupar várias do terminal), sem mexer na tela. Uma
   * escrita só: nada do processo entra no meio.
   */
  function trocar(tirar: number, novas: string[]) {
    const b = term.buffer.active;
    const { rows } = term;
    const altura = (n: number, puxar = 0) => `\x1b]${EMENDA_OSC};${n};${puxar}\x07`;
    const voltar = lugarDoDono();
    const marcas = voltar.linhas.map(y => (y === undefined ? undefined : marcar(y)));
    trocando = true;
    const depois = () => {
      trocando = false; // aqui, e não na promessa: ela só se cumpre depois do que já está na fila
      voltar.por(marcas.map(m => (m && !m.isDisposed ? m.line : undefined)));
      marcas.forEach(m => m?.dispose());
      conferir();
    };
    void enfileirar(
      // com o cursor na última linha, crescer traz linhas do histórico
      `\x1b7\x1b[m\x1b[${rows}H${altura(rows + tirar, 1)}\x1b[H${tirar ? `\x1b[${tirar}M` : ''}` +
        // as novas são escritas numa região de duas linhas acima da tela: o que sai por cima dela vai para o histórico, e
        // o terminal faz as quebras. No fim, o \n que desce para a tela diz que ela não é continuação do histórico
        `${altura(rows + 2)}\x1b[H\x1b[2L\x1b[1;2r\x1b[H${novas.map(l => `${l}\r\n`).join('')}${novas.length ? '\n' : ''}` +
        `\x1b[r\x1b[2H\n\x1b[H\x1b[2M${altura(rows)}\x1b8\x1b[${b.cursorY + 1};${b.cursorX + 1}H`,
      depois,
    );
  }
  term.parser.registerOscHandler(EMENDA_OSC, dado => {
    if (dado === 'alto') {
      // o que chegou desde a mudança ainda está à vista, e este redesenho pode pular
      if (!redesenho && conferido && guardados.length && term.buffer.active.type !== 'alternate')
        guardarMaisNovo(EMENDA_HISTORICO);
      redesenho = true;
      return true;
    }
    if (!trocando) return true; // veio do processo, não daqui
    const [rows, puxar] = dado.split(';').map(Number);
    const { windowsPty } = term.options;
    if (puxar) term.options.windowsPty = {}; // com ele ligado, crescer só põe linhas vazias embaixo
    term.resize(term.cols, rows);
    term.options.windowsPty = windowsPty;
    return true;
  });

  const enfileirar = (dados: string, depois: () => void) =>
    new Promise<void>(ok => {
      naFila++;
      term.write(dados, () => {
        naFila--;
        depois();
        ok();
      });
    });
  const escrever = (dados: string) =>
    enfileirar(
      pedido || guardados.length ? dados.replaceAll(EMENDA_ALTO, `\x1b]${EMENDA_OSC};alto\x07${EMENDA_ALTO}`) : dados,
      conferir,
    );

  /** Na ordem da fila: o que o processo já mandou foi desenhado para o tamanho de antes. */
  function redimensionar(cols: number, rows: number) {
    pedido = { cols, rows };
    if (!naFila) mudar(cols, rows);
    else void enfileirar('', () => mudar(cols, rows));
  }
  return {
    escrever,
    redimensionar,
    /** O último pedido, mesmo ainda na fila. */
    tamanho: () => pedido ?? { cols: term.cols, rows: term.rows },
    /** Repõe a saída guardada pelo main, cada trecho no tamanho em que saiu. */
    async repor(trechos: { cols: number; rows: number; dados: string; lotes?: number[] }[]) {
      repondo = true;
      for (const t of trechos) {
        adiantado += EMENDA_JUNTO_MS + 1; // o tempo entre os trechos não foi guardado: cada um conta como separado
        if (t.cols) redimensionar(t.cols, t.rows);
        const { logo, resto } = separarLotes(t);
        for (const q of logo) await escrever(q);
        if (!resto) continue;
        esquecer();
        await escrever(resto);
      }
      repondo = false;
    },
    repondo: () => repondo,
  };
}
