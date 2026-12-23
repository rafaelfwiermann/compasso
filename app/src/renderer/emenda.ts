// Emenda do histórico quando o terminal muda de altura. O Claude Code redesenha a tela com as últimas linhas da conversa:
// ao crescer, repete as que já estavam no histórico; ao encolher, pula as que ainda não foram para ele. Aqui se guarda o
// fim da conversa antes da mudança e, depois do redesenho, se tira o que sobrou e se repõe o que faltou.
// Script comum (sem import), carregado antes do renderer.js.

const EMENDA_HISTORICO = 120; // linhas do histórico guardadas: mais do que um painel pode crescer
const EMENDA_MS = 1500; // o redesenho chega em ~30 ms; depois disto, tela igual ao que passou é coincidência
const EMENDA_JUNTO_MS = 300; // mudanças mais próximas que isto são uma só (arrastar a borda da janela)
const EMENDA_MINIMO = 2; // linhas com texto que provam onde a tela recomeçou
const EMENDA_QUADROS = 8; // ao repor a saída não há relógio: confere os primeiros quadros depois de cada tamanho
const EMENDA_OSC = 7077; // só nosso: muda a altura no meio de uma escrita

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
function linhaComCores(linha: import('@xterm/xterm').IBufferLine): string {
  let saida = '';
  let sgr = '';
  let vazio = ''; // espaços sem cor: só entram se vier algo depois
  let c: Celula | undefined; // uma só para a linha toda: criar uma por letra pesa ao arrastar a janela
  for (let i = 0; i < linha.length; i++) {
    c = linha.getCell(i, c)!;
    if (!c.getWidth()) continue; // segunda metade de um caractere largo
    const novo = sgrDaCelula(c);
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
  return `${saida}\x1b[m`;
}

/** Toda escrita e mudança de tamanho do terminal passam por aqui. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem chama é o renderer.js
function criarEmenda(term: import('@xterm/xterm').Terminal, agora = () => performance.now()) {
  interface Guardado {
    antes?: import('@xterm/xterm').IMarker; // a linha logo acima do trecho; sem ela, o trecho vem do começo
    textos: string[];
    cores: (string | undefined)[]; // as do histórico só são lidas se a linha sair dele: ler todas pesa ao arrastar
  }
  let guardados: Guardado[] = []; // o de antes da primeira de várias mudanças seguidas e, se houver, um mais novo
  let mudou = 0; // quando foi a última mudança
  let conferido = false; // a tela já bateu com um deles depois dela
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

  function guardar(): Guardado[] {
    const b = term.buffer.active;
    if (b.type === 'alternate') return []; // tela cheia (vim): não há histórico
    const de = Math.max(0, b.baseY - EMENDA_HISTORICO);
    const linhas = ler(de, b.baseY + term.rows);
    const textos = linhas.map(texto);
    if (textos.filter(Boolean).length < EMENDA_MINIMO) return []; // acabou de abrir: nada a comparar
    const antes = de ? term.registerMarker(de - 1 - b.baseY - b.cursorY) : undefined;
    return [{ antes, textos, cores: linhas.map((l, i) => (de + i < b.baseY ? undefined : linhaComCores(l))) }];
  }
  function esquecer() {
    for (const g of guardados) g.antes?.dispose();
    guardados = [];
  }
  function mudar(cols: number, rows: number) {
    if (pedido?.cols === cols && pedido.rows === rows) pedido = undefined; // outro pode já estar na fila
    if (cols === term.cols && rows === term.rows) return;
    if (cols !== term.cols) {
      // shortcut: com outra largura o texto quebra em outro lugar e não dá para comparar linha a linha; trocar por uma
      // comparação sem as quebras se a repetição ao mudar a largura incomodar
      esquecer();
    } else {
      const passou = hora() - mudou;
      if (passou > EMENDA_MS || (conferido && passou > EMENDA_JUNTO_MS)) esquecer();
      // no meio de várias seguidas a tela pode estar pela metade: o mais novo só serve se o primeiro já não alcança
      if (!guardados.length || conferido) {
        guardados.splice(1).forEach(g => g.antes?.dispose());
        guardados.push(...guardar());
      }
      mudou = hora();
      conferido = false;
    }
    term.resize(cols, rows);
  }
  /** Antes de uma linha sair do histórico: ela pode ter de voltar se o terminal encolher. */
  function guardarCores(n: number, linha: import('@xterm/xterm').IBufferLine) {
    for (const g of guardados) {
      const i = n - (g.antes ? g.antes.line + 1 : 0);
      if (g.textos[i] === texto(linha)) g.cores[i] ??= linhaComCores(linha);
    }
  }
  function conferir() {
    const b = term.buffer.active;
    // com mais coisa na fila a escrita daqui não seria a próxima; na última coluna, mover o cursor muda a quebra
    if (!guardados.length || naFila || b.type === 'alternate' || b.cursorX === term.cols) return;
    if (hora() - mudou > EMENDA_MS) return esquecer();
    const tela = ler(b.baseY, b.baseY + term.rows).map(texto);
    for (const g of guardados) {
      const de = g.antes ? g.antes.line + 1 : 0;
      if (g.antes?.isDisposed || de > b.baseY) continue; // o histórico foi limpo
      const historico = ler(de, b.baseY);
      const plano = planejarEmenda(g.textos, historico.map(texto), tela);
      if (!plano) continue;
      conferido = true;
      for (let i = historico.length - plano.tirar; i < historico.length; i++) guardarCores(de + i, historico[i]);
      const novas = [
        ...g.textos.slice(...plano.por).map((t, i) => g.cores[plano.por[0] + i] ?? t),
        ...plano.sobras.map(i => linhaComCores(historico[i])),
      ];
      if (plano.tirar || novas.length) trocar(plano.tirar, novas);
      return;
    }
  }
  /** Troca as últimas linhas do histórico, sem mexer na tela. Uma escrita só: nada do processo entra no meio. */
  function trocar(tirar: number, novas: string[]) {
    const b = term.buffer.active;
    const { rows } = term;
    const altura = (n: number, puxar = 0) => `\x1b]${EMENDA_OSC};${n};${puxar}\x07`;
    const lendo = b.viewportY < b.baseY ? b.viewportY : undefined; // o dono rolou para cima: fica onde está
    trocando = true;
    const depois = () => {
      trocando = false; // aqui, e não na promessa: ela só se cumpre depois do que já está na fila
      if (lendo !== undefined) term.scrollToLine(lendo);
      conferir();
    };
    void enfileirar(
      // com o cursor na última linha, crescer traz linhas do histórico e encolher as devolve
      `\x1b7\x1b[m\x1b[${rows}H${altura(rows + tirar, 1)}\x1b[H${tirar ? `\x1b[${tirar}M` : ''}` +
        `${altura(rows + novas.length)}\x1b[H${novas.length ? `\x1b[${novas.length}L` : ''}` +
        novas.map((l, i) => `\x1b[${i + 1}H${l}`).join('') +
        `\x1b[${rows + novas.length}H${altura(rows)}\x1b8\x1b[${b.cursorY + 1};${b.cursorX + 1}H`,
      depois,
    );
  }
  term.parser.registerOscHandler(EMENDA_OSC, dado => {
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
  const escrever = (dados: string) => enfileirar(dados, conferir);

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
    async repor(trechos: { cols: number; rows: number; dados: string }[]) {
      repondo = true;
      for (const t of trechos) {
        adiantado += EMENDA_JUNTO_MS + 1; // o tempo entre os trechos não foi guardado: cada um conta como separado
        if (t.cols) redimensionar(t.cols, t.rows);
        const quadros = t.dados.split(/(?<=\x1b\[\?25h)/); // eslint-disable-line no-control-regex
        for (const q of quadros.splice(0, EMENDA_QUADROS)) await escrever(q);
        if (!quadros.length) continue;
        esquecer();
        await escrever(quadros.join(''));
      }
      repondo = false;
    },
    repondo: () => repondo,
  };
}
