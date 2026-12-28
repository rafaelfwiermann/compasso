// Um terminal: o xterm de uma sessão ConPTY, com a cópia, o Ctrl+V, a saída, o ajuste ao tamanho do painel e a primeira
// abertura. O que muda na tela quando ele chega fica no renderer.js. Script comum (sem import): xterm e addons vem por
// <script> UMD; a aparência, copiar e emenda, dos scripts carregados antes deste.
declare const Terminal: typeof import('@xterm/xterm').Terminal;
declare const FitAddon: typeof import('@xterm/addon-fit');
declare const Unicode11Addon: typeof import('@xterm/addon-unicode11');

interface Aba {
  term: import('@xterm/xterm').Terminal;
  emenda: ReturnType<typeof criarEmenda>;
  saiu: number | null;
  /** Está numa janela própria: aqui há só o lugar dele (em-janela.ts). */
  fora?: true;
  /** O dono pausou (pausa.ts): a saída do processo é esperada. semTerminal: aqui há só a placa, ou quem espera (fila.ts). */
  pausado?: boolean;
  semTerminal?: boolean;
  copiar: ReturnType<typeof ligarCopia>;
  tamanho: ResizeObserver;
  ajustar: () => void;
}

/** O que o terminal usa da tela. */
interface TelaTerminal {
  ponte: import('../comum/ipc').Ponte;
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'proximo' | 'saiu'>;
  avisar(mensagem: string, ms?: number): void;
  sincronizar(): void;
  /** Sem ele (tela "Vamos começar"), a imagem colada é sempre do programa. */
  imagens?: ReturnType<typeof Imagens.criar>;
  /** Sem ele (janela separada), caminho no texto não vira link. */
  arquivos?: Pick<ReturnType<typeof Arquivos.criar>, 'ligarTerminal'>;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Terminais = {
  /**
   * Cria o terminal de ID dentro de el e o põe em abas. Devolve a primeira abertura, que o renderer chama depois de
   * arrumar a tela; medir: quem chama decide em que tamanho o ajustar() vale.
   */
  criar(ID: string, el: HTMLElement, tela: TelaTerminal) {
    const { ponte, abas, paineis, avisar, sincronizar, imagens, arquivos } = tela;
    const term = new Terminal({
      ...TERMINAL_BASE,
      fontSize: aparencia.letra,
      theme: TEMAS[aparencia.paleta],
      allowProposedApi: true,
      scrollback: 5000,
      cursorBlink: false,
      // sem isto, o xterm pergunta em inglês e abre uma janela que o main nega; aqui só chega http e https
      linkHandler: {
        activate: (_e, uri) => {
          if (term.hasSelection()) return; // selecionou o texto do link: é ele que se copia
          const endereco = new URL(uri).href; // letra que imita outra ou inverte o texto aparece como é
          void copiar(endereco).then(ok =>
            avisar(ok ? `Endereço do link copiado: ${endereco}` : `Não copiei o endereço do link: ${endereco}`, 8000),
          );
        },
      },
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon.Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(el);
    arquivos?.ligarTerminal(ID, term);
    const copiar = ligarCopia(term, el, () => avisar('copiado', 1500));
    const emenda = criarEmenda(term);
    const tamanho = new ResizeObserver(() => ajustar());
    const aba: Aba = { term, emenda, saiu: null, copiar, tamanho, ajustar: () => responder() };
    abas.set(ID, aba);

    // Ctrl+V: o xterm.js mandaria ^V cru ao PTY; devolvendo false o navegador faz o colar nativo (evento paste, com
    // bracketed paste). Clipboard so com imagem: imagens.ts guarda e cola o caminho; na opção antiga,
    // manda Alt+V, a tecla do Claude Code no Windows para ler a imagem.
    // Ctrl+Tab (com Shift volta) troca de painel, como no Windows Terminal.
    term.attachCustomKeyEventHandler(e => {
      if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        if (e.type === 'keydown') paineis.proximo(e.shiftKey ? -1 : 1);
        return false;
      }
      return !(e.ctrlKey && !e.altKey && !e.shiftKey && (e.code === 'KeyV' || e.key === 'v'));
    });
    el.addEventListener(
      'paste',
      e => {
        const dt = e.clipboardData;
        if (dt && !dt.getData('text/plain') && [...dt.items].some(i => i.type.startsWith('image/'))) {
          e.preventDefault();
          e.stopPropagation();
          if (!imagens?.colar(ID, [...dt.files])) ponte.escrever(ID, '\x1bv');
        }
      },
      true,
    );
    imagens?.aceitar(ID, el);
    term.onData(d => ponte.escrever(ID, d));
    term.onBinary(d => ponte.escrever(ID, d));
    ponte.aoDados(ID, d => {
      if (!respondeu) responder();
      void emenda.escrever(d);
    });
    ponte.aoSair(ID, c => {
      aba.saiu = c;
      if (!aba.pausado) void emenda.escrever(`\r\n[processo saiu: ${c}]\r\n`);
      paineis.saiu(ID);
      sincronizar(); // na lateral, quem já entregou passa para os encerrados
    });

    // Painel sem layout mede 0x0: so ajusta quando visivel, senao o PTY encolheria para 1 coluna.
    let respondeu = false; // antes disso, na recarga, os painéis ainda estão chegando e a largura é outra a cada um
    let mandado = ''; // o último tamanho pedido ao processo: a reposição muda o terminal sem passar por aqui
    const ajustar = () => {
      if (!el.offsetParent || emenda.repondo()) return; // a reposição ajusta no fim
      const cabe = fit.proposeDimensions();
      if (!cabe || isNaN(cabe.cols) || isNaN(cabe.rows)) return;
      const { cols, rows } = emenda.tamanho();
      const mudou = cabe.cols !== cols || cabe.rows !== rows;
      if (mudou) emenda.redimensionar(cabe.cols, cabe.rows);
      const quer = `${cabe.cols}x${cabe.rows}`;
      if (!respondeu || (!mudou && quer === mandado)) return;
      mandado = quer;
      ponte.redimensionar(ID, cabe.cols, cabe.rows);
    };
    const responder = () => {
      respondeu = true;
      ajustar();
    };
    tamanho.observe(el);

    // fora da tela abre em 80x24 (o padrao do xterm) e o ResizeObserver ajusta quando aparecer
    return (medir: (ajustar: () => void) => void) => {
      requestAnimationFrame(() => {
        if (abas.get(ID) !== aba) return; // removido ou trocado antes do primeiro quadro
        medir(ajustar);
        mandado = `${term.cols}x${term.rows}`;
        ponte.abrir(ID, term.cols, term.rows);
      });
    };
  },

  /** O lugar na grade de quem não tem terminal (o pausado, quem espera na fila): o resto da tela o trata como um que saiu. */
  semTerminal(abas: Map<string, Aba>, id: string, lugar: HTMLElement, focar: () => void): Aba {
    const term = { element: lugar, options: {}, focus: focar, dispose() {}, scrollToBottom() {} };
    const aba = { term, saiu: 0, semTerminal: true, tamanho: new ResizeObserver(() => {}), ajustar() {} };
    abas.set(id, aba as Partial<Record<keyof Aba, unknown>> as Aba);
    return abas.get(id)!;
  },

  /** A paleta e a letra de agora, em todos. */
  vestir(abas: Map<string, Aba>): void {
    for (const { term, ajustar } of abas.values()) {
      term.options.theme = TEMAS[aparencia.paleta];
      term.options.fontSize = aparencia.letra;
      ajustar(); // a letra muda sem o painel mudar de tamanho: o ResizeObserver não avisa
    }
  },

  /** Mudou o terminal ativo: ele leva o teclado? Sem o dono pedir, só se o teclado estava solto ou em outro terminal. */
  levaTeclado: (pedido: boolean, foco: Element | null) => pedido || !foco || !!foco.matches('body, .xterm *'),

  /** Ganchos do autoteste (lidos pelo main via executeJavaScript), sempre sobre o painel ativo. */
  ganchos(ativo: () => Aba | undefined) {
    Object.assign(window, {
      __app: {
        dump(n = 200) {
          const b = ativo()?.term.buffer.active,
            out: string[] = [];
          if (b)
            for (let i = Math.max(0, b.length - n); i < b.length; i++) out.push(b.getLine(i)!.translateToString(true));
          return out.join('\n');
        },
        info: () => ({ cols: ativo()?.term.cols ?? 0, rows: ativo()?.term.rows ?? 0, saiu: ativo()?.saiu ?? null }),
        cores() {
          // celulas com cor de frente RGB (truecolor) e de paleta no buffer
          const b = ativo()!.term.buffer.active,
            k = { rgb: 0, paleta: 0 };
          for (let i = 0; i < b.length; i++) {
            const l = b.getLine(i)!;
            for (let j = 0; j < l.length; j++) {
              const x = l.getCell(j)!;
              if (x.isFgRGB()) k.rgb++;
              else if (x.isFgPalette()) k.paleta++;
            }
          }
          return k;
        },
        focar: () => ativo()?.term.focus(),
        colar: (s: string) => ativo()?.term.paste(s),
      },
    });
  },
};
