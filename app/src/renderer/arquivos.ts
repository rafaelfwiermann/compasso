// Os arquivos abertos: a lista no pé da lateral (lembrada por projeto, só os caminhos), abrir, fechar e voltar, onde o
// leitor cai na tela, o arrasto do Windows e "Arquivos citados". Os terminais não mudam de tamanho: o leitor vai por cima.
// Script comum (sem import), depois de caminhos.js e leitor.js; estilos em leitor.css.

/** Um lugar na largura da tela. */
interface Faixa {
  de: number;
  ate: number;
}

/** O que os arquivos usam da tela. */
interface TelaArquivos {
  ponte: import('../comum/ipc').Ponte;
  abas: Map<string, Aba>;
  paineis: Pick<ReturnType<typeof Paineis.criar>, 'quadro' | 'mostrar'>;
  avisar(mensagem: string, ms?: number, tom?: 'erro'): void;
  /** O terminal ativo. */
  ativo(): string;
  /** O teclado onde o dono escreve (terminal ou conversa). */
  focar(): void;
  /** O que está coberto mudou. */
  mudou(): void;
  /** A lista dos abertos mudou. */
  listou?(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o renderer.js
const Arquivos = (() => {
  const MINIMO = 480; // px: menos que isto, o texto e os botões do leitor apertam
  const MAX_ABERTOS = 30; // o de comum/arquivos.ts
  const CHAVE = 'compasso.arquivos';
  const CHAVE_LENDO = 'compasso.lendo';
  const REABRIR = 'Para abrir arquivos aqui, feche e abra o compasso.';
  const REDE = 'Caminho de rede não abre pelo terminal: arraste o arquivo para o compasso.';
  /** O que o leitor pode cobrir. Coberto fica inerte: o teclado não vai ao que não se vê. */
  const COBRIVEIS =
    '.quadro, #fora, #conversa > *, #lado-topo, #lado-missao, #lado-arquivos, #lado-codigo, #inicio > *, #mapa > *';

  /**
   * O menor lugar ao lado, de cima a baixo, que não encosta no terminal de onde o dono veio; no empate, o da direita.
   * null: não há (um terminal só, ou janela estreita), e o leitor cobre tudo. Pura.
   */
  function lugarAoLado(terminais: (Faixa & { id: string })[], origem: string, area: Faixa, minimo: number) {
    const o = terminais.find(t => t.id === origem);
    const x = [...new Set([area, ...terminais].flatMap(t => [t.de, t.ate]))].sort((a, b) => a - b);
    let melhor: Faixa | null = null;
    for (const de of x)
      for (const ate of x) {
        if (!o || ate - de < minimo || (de < o.ate - 2 && ate > o.de + 2)) continue;
        const sobra = melhor ? ate - de - (melhor.ate - melhor.de) : -Infinity;
        if (sobra < -2 || (sobra < 2 && ate > melhor!.ate)) melhor = { de, ate };
      }
    return melhor;
  }

  /** As listas guardadas, por projeto; guardado estragado: nenhuma. Pura. */
  function lerGuardados(guardado: string | null): Record<string, string[]> {
    try {
      const o: unknown = JSON.parse(guardado ?? '{}');
      if (typeof o !== 'object' || !o || Array.isArray(o)) return {};
      return Object.fromEntries(
        Object.entries(o).filter(([, l]) => Array.isArray(l) && l.every(c => typeof c === 'string')),
      ) as Record<string, string[]>;
    } catch {
      return {};
    }
  }

  const hora = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function criar(tela: TelaArquivos) {
    const { h, icone, botao } = Pecas;
    const { ponte, avisar } = tela;
    const corpo = document.getElementById('corpo')!;
    const lateral = document.getElementById('lateral')!;
    const caixa = document.getElementById('leitor')!;
    const lista = h('section', { class: 'arquivos', 'aria-label': 'Arquivos abertos', hidden: true });
    lateral.append(lista);
    const pedirLer = PedidosNumerados.criar<string, Ficha>(ponte.lerArquivo, ponte.aoArquivo, 20000);
    const pedirProcura = PedidosNumerados.criar<import('../comum/arquivos').PedidoProcura, AchadoCaminho[]>(
      ponte.procurarArquivos,
      ponte.aoAchados,
      10000,
    );

    let abertos: ArquivoAberto[] = [];
    let lendo: ArquivoAberto | null = null;
    let projeto = '';
    let origem = '';
    let cheio = false;
    let podeAoLado = false;
    const cobertos = new Set<HTMLElement>();

    const achar = (caminho: string) => abertos.find(a => a.caminho.toLowerCase() === caminho.toLowerCase());

    const leitor = Leitor.criar(caixa, {
      voltar,
      fechar: () => lendo && fechar(lendo),
      ampliar,
      abrir: caminho => abrir(caminho),
      web: endereco => (ponte.abrirLink ? ponte.abrirLink(endereco) : avisar(REABRIR, 8000, 'erro')),
      mostrarNaPasta: () => lendo && ponte.mostrarNaPasta?.(lendo.caminho),
      abrirFora: (executar, marca) => lendo && ponte.abrirFora?.({ caminho: lendo.caminho, executar, marca }),
      copiar: (texto, dito) =>
        void copiarConferido(texto).then(ok =>
          ok ? avisar(dito, 2500) : avisar('Não copiei: o Windows não liberou a área de transferência.', 8000, 'erro'),
        ),
      redesenhar: desenhar,
      avisar: m => avisar(m, 8000, 'erro'),
    });

    function guardar() {
      if (projeto) {
        const todos = lerGuardados(window.localStorage.getItem(CHAVE)); // outra janela pode ter mudado as dela
        window.localStorage.setItem(CHAVE, JSON.stringify({ ...todos, [projeto]: abertos.map(a => a.caminho) }));
      }
      window.sessionStorage.setItem(CHAVE_LENDO, lendo?.caminho ?? '');
    }
    const vigiar = () => ponte.vigiarArquivos?.(abertos.map(a => a.caminho));

    // ---------- a lista
    function desenharLista() {
      lista.hidden = !abertos.length;
      const rolagem = lista.querySelector('.arquivos-rolo')?.scrollTop ?? 0;
      redesenhar(lista, () =>
        lista.replaceChildren(
          h(
            'div',
            { class: 'secao' },
            h('h2', { class: 'rotulo' }, 'Arquivos ', h('span', { class: 'quantos' }, String(abertos.length))),
            abertos.length > 1 &&
              h(
                'button',
                {
                  type: 'button',
                  class: 'botao-icone',
                  title: 'Fechar todos os arquivos',
                  'aria-label': 'Fechar todos os arquivos',
                  'data-k': 'fechar-todos',
                  onclick: fecharTodos,
                },
                icone('fechar', 12),
              ),
          ),
          h(
            'div',
            { class: 'arquivos-rolo' },
            abertos.map(a => {
              const nome = Leitor.nomeDe(a.caminho);
              const apoio = a.sumiu ? 'não existe mais' : Leitor.pastaCurta(a.caminho, projeto);
              return h(
                'div',
                { class: 'avulso-linha' },
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'agente',
                    'data-k': `arq ${a.caminho}`,
                    title: a.caminho,
                    'aria-current': lendo === a ? 'true' : null,
                    onclick: () => abrir(a.caminho),
                  },
                  icone('arquivo', 14),
                  h('span', { class: 'nome' }, nome),
                  h('span', { class: 'embaixo' }, apoio),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'botao-icone avulso-fechar',
                    title: `Fechar ${nome}`,
                    'aria-label': `Fechar ${nome}`,
                    'data-k': `x ${a.caminho}`,
                    onclick: () => fechar(a),
                  },
                  icone('fechar', 12),
                ),
              );
            }),
          ),
        ),
      );
      const rolo = lista.querySelector('.arquivos-rolo');
      if (rolo) rolo.scrollTop = rolagem;
      tela.listou?.();
    }
    lista.addEventListener('keydown', e => {
      const linhas = [...lista.querySelectorAll<HTMLElement>('.agente')];
      const i = linhas.indexOf(document.activeElement as HTMLElement);
      const passo = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (i < 0 || (!passo && e.key !== 'Delete')) return;
      e.preventDefault();
      if (passo) linhas[i + passo]?.focus();
      else fechar(abertos[i]);
    });

    // ---------- onde o leitor cai
    function sobrepoe(el: Element): boolean {
      if (!lendo || !el.getClientRects().length) return false;
      const a = el.getBoundingClientRect();
      const b = caixa.getBoundingClientRect();
      return a.left < b.right - 2 && a.right > b.left + 2;
    }
    /** Os terminais e o mais que ficou por baixo não recebem o teclado. */
    function cobrir() {
      for (const el of cobertos) el.inert = false;
      cobertos.clear();
      if (!lendo) return;
      for (const el of corpo.querySelectorAll<HTMLElement>(COBRIVEIS))
        if (sobrepoe(el)) {
          el.inert = true;
          cobertos.add(el);
        }
    }
    function posicionar() {
      if (!lendo) return;
      const base = corpo.getBoundingClientRect();
      const area = { de: lateral.getBoundingClientRect().right - base.left, ate: base.width };
      const terminais = [...tela.abas.keys()].flatMap(id => {
        const q = tela.paineis.quadro(id);
        if (!q?.getClientRects().length) return [];
        const r = q.getBoundingClientRect();
        return [{ id, de: r.left - base.left, ate: r.right - base.left }];
      });
      const lado = lugarAoLado(terminais, origem, area, MINIMO);
      podeAoLado = !!lado;
      const lugar = (!cheio && lado) || area;
      caixa.style.left = `${lugar.de}px`;
      caixa.style.width = `${lugar.ate - lugar.de}px`;
      cobrir();
    }
    /** O lugar, o miolo e a lista. */
    function desenhar() {
      if (lendo) {
        caixa.hidden = false;
        posicionar();
        const conversa = corpo.querySelector<HTMLElement>('#conversa')?.hidden === false;
        leitor.desenhar(lendo, { projeto, cheio, podeAoLado, conversa });
      }
      desenharLista();
    }
    const recolocar = () => {
      if (!lendo) return;
      const antes = podeAoLado;
      posicionar();
      if (antes !== podeAoLado) desenhar();
      tela.mudou();
    };
    if (window.ResizeObserver) {
      const olhar = new window.ResizeObserver(recolocar);
      for (const el of [corpo, lateral, document.getElementById('paineis')!]) olhar.observe(el);
    }
    document.getElementById('paineis')!.addEventListener('grade', recolocar);

    // ---------- abrir, ler, fechar
    async function ler(a: ArquivoAberto) {
      const ficha = await pedirLer(a.caminho);
      if (!abertos.includes(a)) return; // fechado enquanto lia
      if (!ficha) a.motivo = REABRIR;
      else if (ficha.tipo === 'erro')
        Object.assign(a, { motivo: ficha.motivo, sumiu: !!ficha.sumiu, confirma: undefined });
      else {
        const mudou = a.ficha && (a.ficha.mudou !== ficha.mudou || a.ficha.tamanho !== ficha.tamanho);
        if (mudou) a.mudou = hora();
        if (!a.ficha || mudou || a.ficha.marca !== ficha.marca || a.ficha.fora !== ficha.fora) a.ficha = ficha;
        if (a.confirma !== undefined && a.confirma !== ficha.marca) {
          a.confirma = undefined;
          a.recusa = 'O arquivo mudou enquanto você decidia, e não foi executado. Confira de novo antes.';
        }
        Object.assign(a, { motivo: undefined, sumiu: false, lido: hora() });
      }
      desenhar();
    }

    /** Abre para ler, ou volta a ele. de: o terminal que citou. */
    function abrir(caminho: string, { linha, de }: { linha?: number; de?: string } = {}) {
      let a = achar(caminho);
      if (!a) {
        abertos.push((a = { caminho }));
        if (abertos.length > MAX_ABERTOS) abertos.shift();
        vigiar();
      }
      if (lendo && lendo !== a) leitor.largar();
      if (de || !lendo) origem = de || tela.ativo();
      if (linha) Object.assign(a, { linha, cru: undefined });
      lendo = a;
      desenhar();
      tela.mudou();
      guardar();
      leitor.focar();
      void ler(a);
    }

    /** Tira da frente; o arquivo fica na lista. Sem levar o teclado a lugar nenhum. */
    function sair() {
      if (!lendo) return;
      leitor.largar();
      lendo = null;
      caixa.hidden = true;
      cobrir();
      guardar();
      desenharLista();
      tela.mudou();
    }
    /** O teclado de volta ao terminal de onde se veio. */
    function devolver() {
      if (tela.paineis.quadro(origem)?.getClientRects().length) tela.paineis.mostrar(origem);
      tela.focar();
    }
    function voltar() {
      sair();
      devolver();
    }
    function ampliar() {
      if (!lendo || !podeAoLado) return;
      cheio = !cheio;
      desenhar();
      tela.mudou();
    }
    function fechar(a: ArquivoAberto) {
      const i = abertos.indexOf(a);
      if (i < 0) return;
      const naLista = lista.contains(document.activeElement);
      const aFrente = lendo === a;
      abertos.splice(i, 1);
      vigiar();
      if (aFrente) sair();
      else {
        guardar();
        desenharLista();
      }
      // quem fechou pela lista segue nela, na vizinha
      const vizinha = lista.querySelectorAll<HTMLElement>('.agente')[Math.min(i, abertos.length - 1)];
      if (naLista && vizinha) vizinha.focus();
      else if (naLista || aFrente) devolver();
    }
    function fecharTodos() {
      abertos = [];
      vigiar();
      sair();
      guardar();
      desenharLista();
      devolver();
    }

    /** O terminal está atrás do arquivo ou fora da tela. */
    function inalcancavel(id: string): boolean {
      const q = tela.paineis.quadro(id);
      return !q?.getClientRects().length || sobrepoe(q);
    }
    // o renderer.js registra os atalhos dele depois: com um arquivo aberto, o F6 passa pelo leitor, e o que é do leitor fica nele
    document.addEventListener(
      'keydown',
      e => {
        if (!lendo || e.altKey || document.querySelector('dialog[open]')) return;
        const aqui = caixa.contains(document.activeElement);
        const f6 = e.key === 'F6' && !e.ctrlKey && !e.shiftKey;
        if (aqui && e.ctrlKey && e.shiftKey && e.key === 'Enter') ampliar();
        else if (aqui && e.ctrlKey && e.code === 'KeyF') leitor.buscar();
        else if (!f6) return;
        else if (aqui) lista.querySelector<HTMLElement>('[aria-current]')?.focus();
        else if (!lateral.contains(document.activeElement) || inalcancavel(tela.ativo())) leitor.focar();
        else return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );

    ponte.aoAberto?.((caminho, motivo) => {
      const a = achar(caminho);
      if (!motivo)
        return avisar(
          `Pedi ao Windows para ${a?.ficha?.fora === 'executar' ? 'executar' : 'abrir'} ${Leitor.nomeDe(caminho)}.`,
          4000,
        );
      if (!a || a !== lendo) return avisar(motivo, 8000, 'erro');
      a.recusa = motivo;
      desenhar();
      void ler(a); // sumiu ou mudou: a tela acompanha
    });
    ponte.aoArquivoMudou?.((caminho, existe) => {
      const a = achar(caminho);
      if (!a) return;
      a.sumiu = !existe;
      if (a === lendo && existe) void ler(a);
      else desenhar();
    });
    // pasta de rede nem sempre avisa
    window.addEventListener('focus', () => lendo && void ler(lendo));

    // ---------- arrastar do Windows: no leitor, na lateral ou na conversa. No terminal, a imagem segue para o agente
    const comArquivos = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const zonaDe = (e: DragEvent) => (e.target as Element).closest<HTMLElement>('#leitor, #lateral, #conversa');
    const alvo = h(
      'div',
      { class: 'solta-alvo', hidden: true },
      h(
        'p',
        null,
        h('b', null, 'Solte para ler aqui'),
        h('span', null, 'Imagem solta num terminal vai para o agente, como hoje.'),
      ),
    );
    corpo.append(alvo);
    const marcar = (zona: HTMLElement | null) => {
      alvo.hidden = !zona;
      if (!zona) return;
      const base = corpo.getBoundingClientRect();
      const r = zona.getBoundingClientRect();
      Object.assign(alvo.style, {
        left: `${r.left - base.left}px`,
        top: `${r.top - base.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    };
    corpo.addEventListener('dragover', e => {
      if (!comArquivos(e)) return;
      const zona = zonaDe(e);
      marcar(zona);
      if (!zona) return;
      e.preventDefault(); // sem isto o navegador não entrega o drop
      e.dataTransfer!.dropEffect = 'copy';
    });
    corpo.addEventListener('dragleave', e => !e.relatedTarget && marcar(null));
    corpo.addEventListener('drop', e => {
      marcar(null);
      if (!comArquivos(e) || !zonaDe(e)) return;
      e.preventDefault();
      if (!ponte.arrastados) return avisar(REABRIR, 8000, 'erro');
      const caminhos = ponte.arrastados([...e.dataTransfer!.files]);
      // o primeiro fica à frente
      for (const c of caminhos.slice(0, MAX_ABERTOS).reverse()) abrir(c);
    });

    // ---------- "Arquivos citados"
    const procurar = async (id: string, grupos: string[][]) => pedirProcura({ id, grupos });

    async function citados(id: string) {
      const term = tela.abas.get(id)?.term;
      if (!term) return;
      const trechos = Caminhos.doHistorico(term.buffer.active, term.cols, 500);
      const grupos = trechos.map(t => t.candidatos.map(c => c.texto));
      const achados = grupos.length ? await procurar(id, grupos) : [];
      if (!achados) return avisar(REABRIR, 8000, 'erro');
      const unicos = new Map<string, { caminho: string; linha?: number }>();
      achados.forEach((a, i) => {
        if (a && !unicos.has(a.caminho.toLowerCase()) && unicos.size < MAX_ABERTOS)
          unicos.set(a.caminho.toLowerCase(), { caminho: a.caminho, linha: trechos[i].linha });
      });
      let escolhido: (() => void) | undefined;
      const itens = [...unicos.values()].map(({ caminho, linha }) =>
        botao(
          [
            h('span', null, `${Leitor.nomeDe(caminho)}${linha ? `:${linha}` : ''}`),
            h('span', { class: 'p-suave' }, Leitor.pastaCurta(caminho, projeto)),
          ],
          () => {
            escolhido = () => abrir(caminho, { linha, de: id });
            janela.close();
          },
          '',
          { title: caminho },
          'arquivo',
        ),
      );
      const vazio = 'Nenhum arquivo deste computador foi citado neste terminal ainda.';
      const janela = Pecas.janela(
        'Arquivos citados',
        itens.length ? h('div', { class: 'citados' }, itens) : h('p', null, vazio),
        [],
        { 'data-cancelar': 'Fechar' },
      );
      // depois de a janela devolver o foco a quem a abriu
      janela.addEventListener('close', () => escolhido?.());
    }

    return {
      /** Os da lista da lateral, para a aba Arquivos. */
      abertos: () => abertos.map(({ caminho, sumiu }) => ({ caminho, sumiu: !!sumiu })),
      abrir,
      procurar,
      /** O teclado num aberto da lista da lateral. false: não há nenhum. */
      focarLista(): boolean {
        const a = lista.querySelector<HTMLElement>('[aria-current]') ?? lista.querySelector<HTMLElement>('.agente');
        a?.focus();
        return !!a;
      },
      ligarTerminal(id: string, term: import('@xterm/xterm').Terminal) {
        Caminhos.ligar(term, {
          procurar: grupos => procurar(id, grupos),
          abrir: (caminho, linha) => abrir(caminho, { linha, de: id }),
          rede: () => avisar(REDE, 8000),
        });
      },
      citados: (id: string) => void citados(id),
      /** O projeto da tela: na primeira vez, volta a lista guardada e, depois de um F5, o que se lia. */
      projeto(caminho: string) {
        if (projeto === caminho || !caminho) return;
        projeto = caminho;
        const guardados = lerGuardados(window.localStorage.getItem(CHAVE))[caminho] ?? [];
        abertos = guardados.slice(-MAX_ABERTOS).map(c => ({ caminho: c }));
        const era = window.sessionStorage.getItem(CHAVE_LENDO);
        vigiar();
        desenharLista();
        if (era && achar(era)) abrir(era);
      },
      sair,
      /** Vai-se a um terminal: se ele não está ao lado do arquivo, o arquivo sai da frente. */
      descobrir(id: string) {
        if (lendo && inalcancavel(id)) sair();
      },
      cobre(id: string): boolean {
        const q = tela.paineis.quadro(id);
        return !!q && sobrepoe(q);
      },
    };
  }

  return { criar, lugarAoLado, lerGuardados };
})();
