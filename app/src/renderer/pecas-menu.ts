// O menu em cascata das peças. Script comum (sem import), antes de pecas.js, que o entrega como Pecas.menu; os
// estilos ficam em pecas.css.

type ItemMenu =
  | { titulo: string }
  | 'divisa'
  | {
      texto: string;
      icone?: NomeIcone;
      /** texto curto à direita; função quando é um nó, montado a cada desenho do nível */
      nota?: string | (() => Node);
      /** explicação ao passar o mouse */
      dica?: string;
      marcado?: boolean;
      fazer?: () => void;
      /** o botão acabou de ser posto: para o item que se completa depois (pausa.ts) */
      aoDesenhar?: (b: HTMLButtonElement) => void;
      /** abre outro nível no mesmo painel, com "voltar" no alto */
      filhos?: ItemMenu[] | (() => ItemMenu[]);
    };

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- quem usa é o pecas.js
const PecasMenu = (() => {
  /** Onde o menu cabe: embaixo da âncora; em cima se só lá houver mais espaço. Nunca sai da janela. */
  function posicaoMenu(
    ancora: { left: number; top: number; bottom: number },
    largura: number,
    altura: number,
    tela: { largura: number; altura: number },
  ) {
    const folga = 8;
    const vao = 4;
    const abaixo = tela.altura - ancora.bottom - vao - folga;
    const acima = ancora.top - vao - folga;
    const praCima = altura > abaixo && acima > abaixo;
    const alturaMax = Math.max(praCima ? acima : abaixo, 0);
    return {
      left: Math.max(folga, Math.min(ancora.left, tela.largura - folga - largura)),
      top: praCima ? ancora.top - vao - Math.min(altura, alturaMax) : ancora.bottom + vao,
      alturaMax,
    };
  }

  let menuAberto: { ancora: HTMLElement; fechar: (devolverFoco?: boolean) => void } | null = null;

  /**
   * Menu em cascata preso à âncora. Setas, Home, End, Enter, Esc (volta um nível; no primeiro, fecha) e clique fora.
   * Chamar de novo na mesma âncora fecha. Devolve a função que fecha.
   */
  function menu(ancora: HTMLElement, itens: ItemMenu[]): () => void {
    const { h, icone } = Pecas; // aqui dentro: pecas.js carrega depois deste arquivo
    const jaEstava = menuAberto?.ancora === ancora;
    menuAberto?.fechar();
    if (jaEstava) return () => {};

    const painel = h('div', { class: 'p-menu', role: 'menu', popover: 'manual', tabindex: '-1' });
    // um nível por submenu aberto; de: o item do nível de cima que o abriu
    const niveis: { itens: ItemMenu[]; nome: string; de: number }[] = [{ itens, nome: '', de: 0 }];
    // no botão partido ("Nova missão" e a seta), o menu alinha com o começo dos dois
    const medir = () => {
      const { top, bottom } = ancora.getBoundingClientRect();
      return { top, bottom, left: (ancora.closest('[data-menu-comeco]') ?? ancora).getBoundingClientRect().left };
    };
    let caixa = medir();
    let aberto = true;

    const botoes = () => [...painel.querySelectorAll<HTMLButtonElement>('button')];
    const doNivel = () => botoes().filter(b => !b.dataset.volta);

    function posicionar() {
      if (ancora.isConnected) caixa = medir();
      painel.style.maxHeight = 'none';
      const p = posicaoMenu(caixa, painel.offsetWidth, painel.offsetHeight, {
        largura: innerWidth,
        altura: innerHeight,
      });
      painel.style.left = `${p.left}px`;
      painel.style.top = `${p.top}px`;
      painel.style.maxHeight = `${p.alturaMax}px`;
    }

    function desenhar(foco: number) {
      const nivel = niveis[niveis.length - 1];
      const caminho = niveis
        .slice(1)
        .map(n => n.nome)
        .join(' · ');
      const coluna = nivel.itens.some(i => typeof i === 'object' && 'texto' in i && i.icone);
      let indice = 0;
      painel.replaceChildren();
      if (caminho)
        painel.append(
          h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              tabindex: '-1',
              class: 'p-menu-item p-menu-volta',
              'data-volta': '1',
              'aria-label': `Voltar de ${caminho}`,
              onclick: voltar,
            },
            icone('volta', 14),
            h('span', { class: 'p-menu-texto' }, caminho),
          ),
          h('div', { class: 'p-divisa', role: 'separator' }),
        );
      for (const item of nivel.itens) {
        if (item === 'divisa') painel.append(h('div', { class: 'p-divisa', role: 'separator' }));
        else if (!('texto' in item))
          painel.append(h('div', { class: 'p-menu-titulo', role: 'presentation' }, item.titulo));
        else {
          const i = indice++;
          const marca = item.marcado !== undefined;
          painel.append(
            h(
              'button',
              {
                type: 'button',
                class: 'p-menu-item',
                role: marca ? 'menuitemradio' : 'menuitem',
                tabindex: '-1',
                title: item.dica,
                'aria-checked': marca ? String(item.marcado) : null,
                'aria-haspopup': item.filhos ? 'menu' : null,
                // aria-disabled, e não disabled: o teclado chega nele e o motivo é lido
                onclick: (ev: Event) =>
                  (ev.currentTarget as Element).getAttribute('aria-disabled') !== 'true' && ativar(item, i),
              },
              coluna && h('span', { class: 'p-menu-icone' }, item.icone && icone(item.icone, 16)),
              h('span', { class: 'p-menu-texto' }, item.texto),
              item.nota &&
                h('span', { class: 'p-menu-nota' }, typeof item.nota === 'function' ? item.nota() : item.nota),
              item.marcado && icone('entregou', 14),
              item.filhos && icone('seta', 14, 'p-menu-seta'),
            ),
          );
        }
      }
      painel.setAttribute('aria-label', caminho || ancora.getAttribute('aria-label') || ancora.textContent || 'Menu');
      const desenhados = botoes().filter(b => !b.dataset.volta);
      nivel.itens
        .filter(i => typeof i === 'object' && 'texto' in i)
        .forEach((i, n) => (i as Extract<ItemMenu, { texto: string }>).aoDesenhar?.(desenhados[n]));
      posicionar();
      painel.scrollTop = 0;
      (doNivel()[foco] ?? botoes()[0] ?? painel).focus();
    }

    function ativar(item: Exclude<ItemMenu, 'divisa' | { titulo: string }>, de: number) {
      if (item.filhos) {
        const filhos = typeof item.filhos === 'function' ? item.filhos() : item.filhos;
        niveis.push({ itens: filhos, nome: item.texto, de });
        desenhar(0);
      } else {
        // fecha antes: o foco já está na âncora quando a ação abre uma janela
        fechar();
        item.fazer?.();
      }
    }

    function voltar() {
      if (niveis.length > 1) desenhar(niveis.pop()!.de);
    }

    function fechar(devolverFoco = true) {
      if (!aberto) return;
      aberto = false;
      menuAberto = null;
      removeEventListener('pointerdown', fora, true);
      removeEventListener('resize', redimensionou);
      painel.remove();
      ancora.setAttribute('aria-expanded', 'false');
      if (devolverFoco && ancora.isConnected) ancora.focus({ preventScroll: true });
    }

    const redimensionou = () => fechar();

    function fora(ev: PointerEvent) {
      const alvo = ev.target as Node;
      if (painel.contains(alvo) || ancora.contains(alvo)) return;
      const casa = painel.parentElement;
      fechar(false);
      // clique em lugar sem foco: ele volta à âncora; em outro controle, fica no controle
      addEventListener(
        'pointerup',
        () => {
          const f = document.activeElement;
          if ((!f || f === document.body || f === casa) && ancora.isConnected) ancora.focus({ preventScroll: true });
        },
        { once: true },
      );
    }

    painel.addEventListener('keydown', ev => {
      if (ev.key === 'Tab') return fechar(); // o Tab segue da âncora
      const todos = botoes();
      const i = todos.indexOf(document.activeElement as HTMLButtonElement);
      const ir = (n: number) => todos[(n + todos.length) % todos.length]?.focus();
      if (ev.key === 'ArrowDown') ir(i + 1);
      else if (ev.key === 'ArrowUp') ir(i < 0 ? -1 : i - 1);
      else if (ev.key === 'Home') ir(0);
      else if (ev.key === 'End') ir(-1);
      else if (ev.key === 'ArrowRight') {
        if (todos[i]?.getAttribute('aria-haspopup')) todos[i].click();
      } else if (ev.key === 'ArrowLeft') voltar();
      else if (ev.key === 'Escape') {
        if (niveis.length > 1) voltar();
        else fechar();
      } else if (ev.key === 'Enter' || ev.key === ' ') {
        ev.stopPropagation();
        return; // o clique é o do próprio botão
      } else return;
      // preventDefault também segura o Esc da janela em volta
      ev.preventDefault();
      ev.stopPropagation();
    });
    painel.addEventListener('p-menu-mudou', posicionar);
    painel.addEventListener('pointermove', ev => {
      const b = (ev.target as HTMLElement).closest('button');
      if (b && b !== document.activeElement) b.focus({ preventScroll: true });
    });
    painel.addEventListener('focusout', ev => {
      const para = ev.relatedTarget;
      // o clique na âncora passa o foco para ela antes de chamar menu() de novo: quem fecha é a chamada
      if (para instanceof Node && !painel.contains(para) && !ancora.contains(para)) fechar(false);
    });

    // dentro de uma janela modal, só o que é filho dela responde
    (ancora.closest('dialog') ?? document.body).append(painel);
    painel.showPopover();
    ancora.setAttribute('aria-haspopup', 'menu');
    ancora.setAttribute('aria-expanded', 'true');
    addEventListener('pointerdown', fora, true);
    addEventListener('resize', redimensionou);
    menuAberto = { ancora, fechar };
    desenhar(0);
    return () => fechar();
  }

  return { menu, posicaoMenu };
})();
